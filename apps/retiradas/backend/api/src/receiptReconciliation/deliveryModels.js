const {classify}=require("./match");
const zone="America/Sao_Paulo";
const dayOf=t=>new Date(t).toLocaleDateString("sv-SE",{timeZone:zone});

const sources=`select 'os:'||os_number as key, closed_at as closed,
 raw_snapshot#>>'{rawExcerpt,id_cliente}' as client,raw_snapshot#>>'{rawExcerpt,codigo_cliente}' as code,
 raw_snapshot#>>'{rawExcerpt,cliente_nome}' as name,city_name as city,os_id::text as "orderId",raw_snapshot#>>'{rawExcerpt,id_cliente_servico}' as service
 from equipment_recovery_snapshots where closed_at >= $1 and closed_at < $2 and os_number<>''
 union all
 (select distinct on(hubsoft_number) 'loja:'||hubsoft_number,source_date,
 raw_excerpt->>'id_cliente',raw_excerpt->>'codigo_cliente',raw_excerpt->>'cliente_nome',source_city,null,raw_excerpt->>'id_cliente_servico'
 from hubsoft_sync_records where active and profile in ('LOJA','META_AUDIT_STORE')
 and source_status='RESOLVIDO' and source_type='ENTREGA DE EQUIPAMENTO EM LOJA'
 and hubsoft_number<>'' and source_date >= $1 and source_date < $2
 order by hubsoft_number,updated_at desc)`;

function products(row){
 const value=String(row.produtos_tooltip||row.produtos_tag||"").replaceAll("<b>","").replaceAll("</b>","");
 const items=[];
 let start=0;
 for(const match of value.matchAll(/\(QTD:\s*([\d.,]+)\s*([A-Z]+)\)/gi)){
  const product=value.slice(start,match.index).trim().replace(/^,\s*/,"");
  start=match.index+match[0].length;
  if(match[2].toUpperCase()!=="UN" || !Number.isSafeInteger(Number(match[1])) || Number(match[1])<1)continue;
  const name=product.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase();
  if(!/\b(ONT|ONU|GPON|EPON|XPON|ROTEADOR|ROUTER|CAMERAS?|WEBCAM|SWITCH|MODEM|MESH|UNIFI|ACCESS POINT|REPETIDOR)\b/.test(name))continue;
  if(/^(FONTE|CABO|CONECTOR|CORDAO|SUPORTE|PTO|ADAPTADOR)\b/.test(name))continue;
  items.push({product,units:Number(match[1]),technology:classify(product)});
 }
 return items;
}

function associate(deliveries,rows){
 const results=new Map(deliveries.map(d=>[d.key,{key:d.key,closed:d.closed,items:[]}]));
 const seen=new Set();
 for(const row of rows){
  const client=row.origem?.models?.cliente;
  if(!["retirada","retorno_estoque","devolucao_comodato"].includes(row.tipo_prefixo) || !client?.id_cliente || !row.id || seen.has(row.id))continue;
  const candidates=deliveries.filter(d=>d.client===String(client.id_cliente) && d.code===String(client.codigo_cliente));
  if(!candidates.length)continue;
  const at=Date.parse(dayOf(candidates[0].closed)+"T"+row.hora_movimento+"-03:00");
  const near=candidates.filter(d=>Math.abs(Date.parse(d.closed)-at)<=1800000);
  const eligible=candidates.length===1?candidates:near;
  const selected=eligible.length===1?eligible[0]:null;
  if(!selected){
   for(const c of candidates)results.get(c.key).ambiguous=true;
   continue;
  }
  seen.add(row.id);
  results.get(selected.key).matched=true;
  results.get(selected.key).items.push(...require("./deliveryHistory").withMovement(products(row),row));
 }
 return [...results.values()];
}

async function sync(day){
 const db=require("../db");
 const {requestHubsoft}=require("../hubsoftSyncProfiles");
 const start=Date.parse(day+"T00:00:00-03:00");
 const {rows}=await db.query(sources,[new Date(start),new Date(start+86400000)]);
 const entries=[];
 for(let page=1;rows.length;page++){
  const body={tipo_data:"data_movimento",order_by:"data_movimento",order_by_key:"DESC",
   data_inicio:day+" 00:00:00",data_fim:day+" 23:59:59",data_movimento:day,
   busca_cliente:"nome_razaosocial",porPagina:500,page};
  const {movimentos:m}=await requestHubsoft("/api/v1/estoque/movimento_estoque/detalhes",{method:"POST",body});
  if(!Array.isArray(m?.data)||!Number.isInteger(Number(m.last_page))||(!m.data.length && m.total>0))throw Error("Página incompleta");
  entries.push(...m.data);
  if(page>=Number(m.last_page))break;
 }
 const records=associate(rows,entries);
 if(records.some(r=>!r.items.length)){
  const context=await db.query(sources,[new Date(start-172800000),new Date(start+259200000)]);
  await require("./contractModels").inspectContracts(rows,records,db,requestHubsoft,products,context.rows);
 }
 await db.query(`insert into delivery_models_daily(day,records,parser_version) values($1,$2::jsonb,5)
 on conflict(day) do update set records=excluded.records,parser_version=5,refreshed_at=now()`,[day,JSON.stringify(records)]);
}

async function run(){
 const db=require("../db");
 const client=await db.connect();
 try{
  if(!(await client.query("select pg_try_advisory_lock(12640146) as ok")).rows[0].ok)return;
  try{
   const {rows}=await client.query(`with days as (select (now() at time zone 'America/Sao_Paulo')::date as today)
    select to_char(today-i,'YYYY-MM-DD') as day from days cross join lateral generate_series(0,today-date '2026-01-01') i
    left join delivery_models_daily d on d.day=today-i
    where (d.day is null or d.parser_version<5 or
     (d.records @> '[{"retry":true}]'::jsonb and d.refreshed_at<now()-interval '30 minutes') or (i<=1 and d.refreshed_at<now()-interval '30 minutes'))
    order by (i<=1) desc, coalesce(d.parser_version=5,false), i limit 1`);
   if(rows.length)await sync(rows[0].day);
  }finally{await client.query("select pg_advisory_unlock(12640146)");}
 }finally{client.release();}
}
function startWorker(){
 let active=false;
 async function tick(){
  if(active)return;
  active=true;
  try{await run();}catch(e){console.error("[delivery-models]",e.code||e.name,e.statusCode);}
  finally{active=false;}
 }
 setTimeout(tick,5000).unref();
 return setInterval(tick,30000).unref();
}
module.exports={sources,associate,products,startWorker};
