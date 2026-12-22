const db={query:(...args)=>require("../db").query(...args)};
const {classify,read}=require("./evidence");
const auditSql=selected=>`with orders as materialized (
 select s.os_number as number,s.os_id::text source_id,s.closed_at,
 to_char(s.closed_at at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') as closing,
 s.raw_snapshot#>>'{rawExcerpt,cliente_nome}' client,s.raw_snapshot#>>'{rawExcerpt,codigo_cliente}' code,
 s.city_name city,coalesce(nullif(trim(s.technician_name),''),'Sem técnico informado') tech,
 a.evidence,a.failed,a.checked,coalesce(last.id,0)::text as version,
 case when last.removed then jsonb_build_object('actor',last.actor_name,'reason',last.reason,'at',last.created_at) end removal,
 case when h.number is not null then jsonb_build_object('actor',h.actor_name,'reason',h.reason,'at',h.created_at) end confirmation
 from equipment_recovery_snapshots s left join service_order_audit a on a.number=s.os_number and a.closed=s.closed_at and a.source_id=s.os_id::text
 and (a.failed or a.evidence->>'rule'='photo-presence-v1')
 left join service_order_confirmations h on h.number=s.os_number and h.source_id=s.os_id::text and h.closed_at=s.closed_at
 left join lateral (select id,removed,actor_name,reason,created_at from delivery_removal_events where number=s.os_number order by id desc limit 1) last on true
 where s.os_number<>'' ${selected?"and s.os_number=any($3::text[])":""} and s.closed_at<=now() and s.closed_at>=($1::date::timestamp at time zone 'America/Sao_Paulo')
 and s.closed_at<(($2::date+1)::timestamp at time zone 'America/Sao_Paulo')
), movements as (
 select m.os_numero,jsonb_agg(jsonb_build_object('id',m.movimento_estoque_id::text,'product',m.produto_nome,'serial',m.serie,'date',m.emitido_em)) moves
 from movimentacoes_estoque m join orders o on o.number=m.os_numero
 where m.tipo_operacao='DEVOLUÇÃO DE COMODATO' group by 1
), receipts as (
 select c.number,bool_and(r.id is not null and r.serial=c.serial and c.serial is not null) exact,
 string_agg(distinct c.serial,', ') macs
 from cad_orders c join orders o using(number) left join cad_receipts r on r.id=c.receipt group by 1
)
select o.*,coalesce(m.moves,'[]') moves,coalesce(r.exact,false) exact,r.macs from orders o
 left join movements m on m.os_numero=o.number left join receipts r using(number) order by o.closed_at desc,o.number`;
const sql=auditSql(false),selectedSql=auditSql(true);
function auditLevel(row,status){
 if(status.startsWith("OK ·"))return "ok";
 if(row.failed)return "error";
 return row.evidence?"issue":"waiting";
}
function summarize(rows,query){
 const ranking=new Map(),items=[];
 const counts={total:0,ok:0,issue:0,waiting:0,error:0};
 const search=String(query.q||"").trim().toLowerCase();
 for(const row of rows){
  if(search&&![row.number,row.code,row.client,row.city,row.macs].some(x=>String(x||"").toLowerCase().includes(search)))continue;
  const status=row.removal?"OK · Removida da contagem":classify(row);
  const level=auditLevel(row,status);

  if(!ranking.has(row.tech))ranking.set(row.tech,{tech:row.tech,total:0,ok:0,issue:0,waiting:0,error:0});
  const tech=ranking.get(row.tech);
  tech.total++;tech[level]++;
  if(query.tech&&row.tech!==query.tech)continue;
  counts.total++;counts[level]++;
  if(!query.level||level===query.level)items.push({...row,confirmation:row.removal||row.confirmation,status,level});
 }
 return {counts,items,ranking:[...ranking.values()].sort((a,b)=>b.issue-a.issue||b.total-a.total||a.tech.localeCompare(b.tech))};
}
function workbook({items,ranking},selected){
 const X=require("xlsx"),book=X.utils.book_new();
 function append(name,headers,rows){
  const sheet=X.utils.aoa_to_sheet([headers,...rows]);
  sheet["!autofilter"]={ref:sheet["!ref"]};
  sheet["!cols"]=headers.map(h=>({wch:h==="Relato"||h==="Movimentos"?60:24}));
  X.utils.book_append_sheet(book,sheet,name);
 }
 append("Ordens",["O.S.","Fechamento","Técnico","Código","Cliente","Cidade","Resultado","Relato","Fotos","Anexos","Assinatura","MAC","CAD exato completo","Movimentos","Consultada em (UTC)","Confirmado por","Justificativa","Confirmação (UTC)"],
 items.map(r=>[String(r.number),r.closing,r.tech,String(r.code||""),r.client,r.city,r.status,r.evidence?.text,r.evidence?.photos,r.evidence?.attachments,r.evidence?yes(r.evidence.signed):"",r.macs,yes(r.exact),r.moves.map(m=>[m.id,m.product,m.serial,m.date].join(" ")).join("; ").slice(0,32000),r.checked?.toISOString(),r.confirmation?.actor,r.confirmation?.reason,r.confirmation?.at]));
 append("Por técnico",["Técnico","Fechadas","Verificadas","Revisar","OK","Na fila","Falha de consulta","% OK"],ranking.filter(t=>!selected||t.tech===selected).map(t=>[t.tech,t.total,t.ok+t.issue,t.issue,t.ok,t.waiting,t.error,Math.round(10000*t.ok/t.total)/100]));
 return X.write(book,{type:"buffer",bookType:"xlsx",compression:true});
}
const yes=v=>v?"Sim":"Não";
const valid=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v);
async function report(req,res,next){
 const {from,to,page="1",download}=req.query;
 res.set("Cache-Control","private, no-store");
 if(!valid(from)||!valid(to)||from>to||!/^\d{1,6}$/.test(page)||+page<1)return res.status(400).json({error:"Confira o período e a página."});
 try{
  const {rows}=await db.query(sql,[from,to]);
  const result=summarize(rows,req.query);
  if(download)return res.attachment("auditoria-"+from+"-"+to+".xlsx").send(workbook(result,req.query.tech));
  const start=(page-1)*30;
  res.json({...result,total:result.items.length,items:result.items.slice(start,start+30)});
 }catch(e){next(e);}
}
async function photos(req,res,next){
 res.set("Cache-Control","private, no-store");
 try{
  const row=(await db.query("select os_number as number,os_id::text source_id from equipment_recovery_snapshots where os_number=$1 and closed_at<=now()",[req.query.number])).rows[0];
  if(!row)return res.sendStatus(404);
  const {images}=await read(row,require("../hubsoftSyncProfiles").requestHubsoft);
  const urls=images.map(f=>/^https:\/\/hubsoft-erp-customer-content\.s3\.sa-east-1\.amazonaws\.com\//.test(f.link)?f.link:null);
  res.json({urls});
 }catch(e){if(e.code?.length===5)return next(e);res.status(502).json({error:"Não foi possível consultar os anexos no HubSoft."});}
}
async function confirm(req,res,next){
 const {number,reason,source_id,closed_at}=req.body||{};
 const user=req.user;
 const actor=user.uid||user.id;
 if(!actor)return res.sendStatus(403);
 if(typeof number!=="string"||!/^\d+$/.test(number)||typeof source_id!=="string"||!/^\d+$/.test(source_id)||!Number.isFinite(Date.parse(closed_at))||typeof reason!=="string"||reason.trim().length<5||reason.trim().length>500)
  return res.status(400).json({error:"Confira a ordem e informe um motivo de 5 a 500 caracteres."});
 try{
  const result=await db.query(`insert into service_order_confirmations(number,source_id,closed_at,actor_id,actor_name,reason)
   select os_number,os_id::text,closed_at,$4,$5,$6 from equipment_recovery_snapshots
   where os_number=$1 and os_id::text=$2 and closed_at=$3 and closed_at<=now()
   on conflict do nothing returning actor_name as actor,reason,created_at as at`,
   [number,source_id,closed_at,actor,user.displayName||user.name||user.nome||user.email||actor,reason.trim()]);
  if(!result.rowCount)return res.status(409).json({error:"O.S. já confirmada ou alterada. Atualize a consulta."});
  res.json(result.rows[0]);
 }catch(error){next(error);}
}
module.exports={confirm,report,photos,summarize,workbook,sql,selectedSql};
