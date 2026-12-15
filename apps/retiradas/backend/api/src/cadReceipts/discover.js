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
async function movementMacs(row,client,request){
 const {rows}=await client.query(`select distinct i->>'movement' mid
 from delivery_models_daily d cross join lateral jsonb_array_elements(d.records) r
 cross join lateral jsonb_array_elements(r->'items') i
 where d.day=$1 and r->>'key'='os:'||$2 and i->>'movement' ~ '^[0-9]+$'`,[row.day,row.os_number]);
 const result=[];
 for(const {mid} of rows){
  const details=await request("/api/v1/estoque/movimento_estoque/"+mid);
  const m=details.movimento_estoque;
  if(!row.service||String(m.id_ordem_servico)!==String(row.os_id)||String(m.origem?.id_cliente_servico)!==row.service)continue;
  const linked=await client.query("select distinct serie from movimentacoes_estoque where movimento_estoque_id::text=$1 and (coalesce(os_numero,'')='' or os_numero=$2)",[mid,row.os_number]);
  const devices=linked.rows.map(x=>({mac:x.serie})).concat(details.produtos?.lista||[]);
  for(const item of extract({equipamentos:devices}))result.push({...item,field:"movimento",mid});
 }
 return result;
}
async function contractMacs(row,request){
 if(!row.service)return [];
 const body={perPage:100,page:1,tipo_vinculo:"produto_cliente_servico",id_vinculo:Number(row.service),busca:null,filtros:null};
 const {produtos:p}=await request("/api/v1/estoque/produto/vinculo/index",{method:"POST",body});
 if(!Array.isArray(p?.data)||p.data.length<Number(p.total))throw new Error("Contrato incompleto");
 const devices=p.data.filter(d=>d.controle_patrimonial&&(!d.id_vinculo||String(d.id_vinculo)===row.service));
 return extract({equipamentos:devices}).map(i=>({...i,field:"contrato"}));
}
async function consult(row,client,request){
 if(!/^\d+$/.test(row.os_id))throw new Error("ID");
 const {ordem_servico:o}=await request("/api/v1/ordem_servico/"+row.os_id);
 if(String(o.id_ordem_servico)!==String(row.os_id)||String(o.numero_ordem_servico)!==row.os_number||
  (row.service&&String(o.id_cliente_servico)!==row.service))throw new Error("Vínculo divergente");
 const items=extract(o);
 if(row.missing)items.push(...await movementMacs(row,client,request));
 if(!items.length&&row.missing)return contractMacs(row,request);
 return items;
}
async function discover(client,request){
 const {rows}=await client.query(`select s.os_number,s.os_id,(s.closed_at at time zone 'America/Sao_Paulo')::date::text as day,
 exists(select from cad_orders x where x.number=s.os_number and x.serial is null) missing,s.raw_snapshot#>>'{rawExcerpt,id_cliente_servico}' service
 from equipment_recovery_snapshots s left join cad_mac_checks c on c.os=s.os_number
 where s.os_id is not null and s.closed_at between '2026-01-01 00:00-03' and now()
 and (c.os is null or c.source_id<>s.os_id::text or c.retry_at<=now())
 order by exists(select from cad_orders o where o.number=s.os_number and o.serial is null) desc,
 c.checked nulls first,s.closed_at desc limit 12`);
 let failed=0;
 for(const row of rows){
  let items=[],status="Consultado";
  try{
   items=await consult(row,client,request);
   if(items[0]?.field==="contrato")status="Só no contrato";
   if(!items.length)status="Sem MAC documentado";
  }catch{
   failed++;
   status="Revisar consulta";
  }
  await client.query(`insert into cad_mac_checks(os,source_id,checked,items,status,retry_at)
   values($1,$2,now(),$3,$4,case when $4='Revisar consulta' then now()+interval '1 hour'
   when $4 in ('Sem MAC documentado','Só no contrato') then now()+interval '7 days' end)
   on conflict(os) do update set source_id=excluded.source_id,checked=now(),status=excluded.status,
   items=case when excluded.status='Revisar consulta' and cad_mac_checks.source_id=excluded.source_id then cad_mac_checks.items else excluded.items end,
   retry_at=excluded.retry_at`,[row.os_number,row.os_id,JSON.stringify(items),status]);
  if(failed>=2)break;
 }
}
module.exports={extract,discover,consult};
