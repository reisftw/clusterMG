const {mac}=require("./parse");
function extract(order){
 const values=new Map();
 for(const device of order.equipamentos||[]){
  for(const field of ["mac","mac_addr","mac_address","endereco_mac"]){
   const serial=mac(device[field]);
   if(serial)values.set(serial,"equipamentos");
  }
 }
 const description=String(order.descricao_fechamento||"");
 const patterns=[/\b(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}\b/gi,/\b[a-f0-9]{4}\.[a-f0-9]{4}\.[a-f0-9]{4}\b/gi,/\b[a-f0-9]{12}\b/gi];
 const matches=patterns.flatMap(pattern=>Array.from(description.matchAll(pattern)));
 for(const match of matches){
  const serial=mac(match[0]);
  const before=description.slice(Math.max(0,match.index-40),match.index);
  if(!serial||values.has(serial)||/\b(?:novo|instalad[oa]|troca|não retirado)\b/i.test(before))continue;
  if(/\b(?:MAC|ONU|ONT|ROTEADOR)$/i.test(before.trimEnd().replace(/[:#=-]$/,"").trimEnd())||(/[A-F]/.test(serial)&&/\d/.test(serial)&&/[.:-]/.test(match[0]))){
   values.set(serial,"descricao_fechamento");
  }
 }
 return Array.from(values,([serial,field])=>({serial,field}));
}
async function movementIds(order,request){
 const id=order.cliente_servico?.id_cliente||order.cliente_servico?.cliente?.id_cliente||order.id_cliente;
 if(!id)return [];
 const base={cliente:{id_cliente:id},tipo_data:"data_movimento",order_by:"data_movimento",order_by_key:"DESC",
  data_inicio:String(order.data_cadastro||"2026-01-01").slice(0,10)+" 00:00:00",
  data_fim:new Date().toISOString().slice(0,10)+" 23:59:59",busca_cliente:"nome_razaosocial"};
 async function list(action,key,date){
  const entries=[];
  for(let page=1;page<=100;page++){
   const payload=await request("/api/v1/estoque/movimento_estoque/"+action,{method:"POST",body:{...base,page,porPagina:100,data_movimento:date}});
   const p=payload[key];
   if(!Array.isArray(p?.data))throw new Error("Movimentos indisponíveis");
   entries.push(...p.data);
   if(page>=Number(p.last_page||1)&&!(entries.length<Number(p.total)))return entries;
   if(!p.data.length)break;
  }
  throw new Error("Movimentos incompletos");
 }
 const ids=[];
 for(const date of await list("index","movimentos_estoque",null)){
  if(!date.data_movimento)throw new Error("Data ausente");
  for(const m of await list("detalhes","movimentos",date.data_movimento)){
   const mid=String(m.id||m.id_movimento_estoque);
   const type=m.tipo_prefixo||m.prefixo;
   if(/^\d+$/.test(mid)&&(/^(retirada|retorno_estoque|devolucao_comodato|entrada)$/i.test(type)||
    (m.tipo_movimento==="saida"&&!["cliente_comodato","cliente_venda","locacao"].includes(type))))ids.push(mid);
  }
 }
 return ids;
}
async function movementMacs(row,client,request,order){
 const {rows}=await client.query(`select distinct i->>'movement' mid
 from delivery_models_daily d cross join lateral jsonb_array_elements(d.records) r
 cross join lateral jsonb_array_elements(r->'items') i
 where d.day=$1 and r->>'key'='os:'||$2 and i->>'movement' ~ '^[0-9]+$'`,[row.day,row.os_number]);
 const result=[];
 for(const mid of new Set([...rows.map(r=>r.mid),...await movementIds(order,request)])){
  const details=await request("/api/v1/estoque/movimento_estoque/"+mid);
  const m=details.movimento_estoque;
  if(!row.service||String(m.id_ordem_servico)!==String(row.os_id)||String(m.origem?.id_cliente_servico)!==row.service)continue;
  const linked=await client.query("select distinct serie from movimentacoes_estoque where movimento_estoque_id::text=$1 and (coalesce(os_numero,'')='' or os_numero=$2)",[mid,row.os_number]);
  const devices=linked.rows.map(x=>({mac:x.serie})).concat(details.produtos?.lista||[]);
  for(const item of extract({equipamentos:devices}))result.push({...item,field:"movimento",mid});
  for(const i of (details.produtos?.lista||[]).filter(p=>row.open?p.controle_patrimonial:deviceProduct(p))){
   if(!i.id_movimento_estoque_produto)continue;
   const found=await serials(request,"movimento_estoque/produto",{id_movimento_estoque_produto:i.id_movimento_estoque_produto},i,"movimento");
   result.push(...found.map(x=>({...x,mid})));
  }
 }
 return result;
}
function deviceProduct(i){
 return i.controle_patrimonial&&/\b(ONT|ONU|GPON|EPON|XPON|ROTEADOR|ROUTER|CAMERA|SWITCH|MODEM|MESH|UNIFI|ACCESS POINT|REPETIDOR)\b/i.test(i.produto)
 &&!/(FONTE|CABO|CONECTOR|SUPORTE|ADAPTADOR)\b/i.test(i.produto);
}
async function serials(request,path,body,product,field){
 const {itens}=await request("/api/v1/estoque/"+path+"/patrimonios",{method:"POST",body:{...body,porPagina:100,page:1}});
 if(!Array.isArray(itens?.data)||itens.data.length<Number(itens.total))throw new Error("Patrimônios incompletos");
 return extract({equipamentos:itens.data.filter(d=>String(d.id_produto)===String(product.id_produto))})
  .map(x=>({...x,field,product:product.produto}));
}
async function contractMacs(row,request){
 if(!row.service)return [];
 const body={perPage:100,page:1,tipo_vinculo:"produto_cliente_servico",id_vinculo:Number(row.service),busca:null,filtros:null};
 const {produtos:p}=await request("/api/v1/estoque/produto/vinculo/index",{method:"POST",body});
 if(!Array.isArray(p?.data)||p.data.length<Number(p.total))throw new Error("Contrato incompleto");
 const items=[];
 for(const i of p.data.filter(i=>i.controle_patrimonial)){
  const direct=extract({equipamentos:[i]});
  if(direct.length&&String(i.id_vinculo)===row.service){
   items.push(...direct.map(x=>({...x,field:"contrato",...(i.produto?{product:i.produto}:{})})));
   continue;
  }
  // Open orders need the contract's actual MAC, even for unrecognized model labels.
  if(!i.id_produto||(!row.open&&!deviceProduct(i)))continue;
  const result=await serials(request,"produto/vinculo",{tipo_vinculo:body.tipo_vinculo,id_vinculo:body.id_vinculo,
   id_produto:i.id_produto,id_produto_item_status:i.id_produto_item_status,id_local_estoque:i.id_local_estoque},i,"contrato");
  items.push(...result);
 }
 return items;
}
async function consult(row,client,request){
 if(!/^\d+$/.test(row.os_id))throw new Error("ID");
 const {ordem_servico:o}=await request("/api/v1/ordem_servico/"+row.os_id);
 if(String(o.id_ordem_servico)!==String(row.os_id)||String(o.numero_ordem_servico)!==row.os_number||
  (row.service&&String(o.id_cliente_servico)!==row.service))throw new Error("Vínculo divergente");
 const items=extract(o);
 if(row.missing)items.push(...await movementMacs(row,client,request,o));
 if(row.missing&&(row.open||!items.length))items.push(...await contractMacs(row,request));
 if(row.open){
  const valid=items.filter(i=>!/^(.)\1+$/.test(i.serial));
  return [...new Map(valid.reverse().map(i=>[i.serial,i])).values()].reverse();
 }
 return [...new Map(items.map(i=>[i.serial,i])).values()];
}
async function discover(client,request){
 const {rows}=await client.query(`select s.os_number,s.os_id,(s.closed_at at time zone 'America/Sao_Paulo')::date::text as day,
 exists(select from cad_orders x where x.number=s.os_number and x.serial is null) missing,s.raw_snapshot#>>'{rawExcerpt,id_cliente_servico}' service
 from equipment_recovery_snapshots s left join cad_mac_checks c on c.os=s.os_number
 where s.os_id is not null and s.closed_at between '2026-01-01 00:00-03' and now()
 and (c.os is null or c.source_id<>s.os_id::text or c.retry_at<=now() or c.status='Sem MAC documentado')
 order by exists(select from cad_orders o where o.number=s.os_number and o.serial is null) desc,
 c.checked nulls first,s.closed_at desc limit 12`);
 const open=await client.query(`select a.*,true as missing from (
 select distinct on (hubsoft_number) hubsoft_number os_number,hubsoft_id::text os_id,raw_excerpt->>'id_cliente_servico' service
 from hubsoft_sync_records where active and profile in ('MAPA','MATCH') and source_status in ('aguardando_agendamento','pendente')
 and source_type like any(array['RETIRADA%','CANCELAMENTO%']) and hubsoft_number<>''
 and raw_excerpt->>'id_cliente_servico' ~ '^[0-9]+$' and hubsoft_id is not null order by hubsoft_number,updated_at desc) a
 left join cad_mac_checks c on c.os='aberta:'||a.os_number and c.source_id=a.os_id||':'||a.service
 where c.os is null or c.retry_at<=now() or (c.status='Aberta sem MAC' and c.retry_at is null)
 order by c.checked nulls last,a.os_number limit 4`);
 rows.push(...open.rows.map(r=>({...r,open:true})));

 let failed=0;
 for(const row of rows){
  let items=[],status="Consultado";
  try{
   items=await consult(row,client,request);
   if(items[0]?.field==="contrato")status="Só no contrato";
   if(!items.length)status="Sem MAC após movimentos";
   if(row.open)status=items.length?"Aberta com MAC":"Aberta sem MAC";
  }catch{
   failed++;
   status="Revisar consulta";
  }
  await client.query(`insert into cad_mac_checks(os,source_id,checked,items,status,retry_at)
   values($1,$2,now(),$3,$4,case when $4='Revisar consulta' then now()+interval '1 hour'
   when $4 in ('Sem MAC após movimentos','Só no contrato','Aberta sem MAC') then now()+interval '7 days' end)
   on conflict(os) do update set source_id=excluded.source_id,checked=now(),status=excluded.status,
   items=case when cad_mac_checks.source_id=excluded.source_id then excluded.items||coalesce((
    select jsonb_agg(old) from jsonb_array_elements(cad_mac_checks.items) old
    where not exists(select from jsonb_array_elements(excluded.items) fresh
      where fresh->>'serial'=old->>'serial' and (fresh->>'field'<>'contrato' or old->>'field'='contrato'))
   ),'[]'::jsonb) else excluded.items end,
   retry_at=excluded.retry_at`,[row.open?"aberta:"+row.os_number:row.os_number,row.open?row.os_id+":"+row.service:row.os_id,JSON.stringify(items),status]);
  if(failed>=2)break;
 }
}
module.exports={extract,discover,consult,movementIds,serials,contractMacs};
