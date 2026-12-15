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
 const pattern=/\b(?:[a-f\d]{2}[:-]){5}[a-f\d]{2}\b|\b[a-f\d]{4}\.[a-f\d]{4}\.[a-f\d]{4}\b|\b[a-f\d]{12}\b/gi;
 for(const match of description.matchAll(pattern)){
  const serial=mac(match[0]);
  const before=description.slice(Math.max(0,match.index-40),match.index);
  if(!serial||values.has(serial)||/\b(?:novo|instalad[oa]|troca|não retirado)\b/i.test(before))continue;
  if(/(?:\bMAC|\bONU|\bONT|\bROTEADOR)\s*[:#=-]?\s*$/i.test(before)||(/[A-F]/.test(serial)&&/\d/.test(serial)&&/[.:-]/.test(match[0]))){
   values.set(serial,"descricao_fechamento");
  }
 }
 return Array.from(values,([serial,field])=>({serial,field}));
}
async function discover(client,request){
 const {rows}=await client.query(`select s.os_number,s.os_id,s.raw_snapshot#>>'{rawExcerpt,id_cliente_servico}' service
 from equipment_recovery_snapshots s left join cad_mac_checks c on c.os=s.os_number
 where s.os_id is not null and s.closed_at between '2026-01-01 00:00-03' and now()
 and (c.os is null or c.source_id<>s.os_id::text or c.retry_at<=now())
 order by exists(select from cad_orders o where o.number=s.os_number and o.serial is null) desc,
 c.checked nulls first,s.closed_at desc limit 12`);
 let failed=0;
 for(const row of rows){
  let items=[],status="Consultado";
  try{
   if(!/^\d+$/.test(row.os_id))throw Error("ID");
   const {ordem_servico:o}=await request("/api/v1/ordem_servico/"+row.os_id);
   if(String(o.id_ordem_servico)!==String(row.os_id)||String(o.numero_ordem_servico)!==row.os_number||
    (row.service&&String(o.id_cliente_servico)!==row.service))throw Error("Vínculo divergente");
   items=extract(o);
   if(!items.length)status="Sem MAC documentado";
  }catch{
   failed++;
   status="Revisar consulta";
  }
  await client.query(`insert into cad_mac_checks(os,source_id,checked,items,status,retry_at)
   values($1,$2,now(),$3,$4,case when $4='Revisar consulta' then now()+interval '1 hour'
   when $4='Sem MAC documentado' then now()+interval '7 days' end)
   on conflict(os) do update set source_id=excluded.source_id,checked=now(),status=excluded.status,
   items=case when excluded.status='Revisar consulta' and cad_mac_checks.source_id=excluded.source_id then cad_mac_checks.items else excluded.items end,
   retry_at=excluded.retry_at`,[row.os_number,row.os_id,JSON.stringify(items),status]);
  if(failed>=2)break;
 }
}
module.exports={extract,discover};
