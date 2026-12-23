const { movementIds, serials } = require("./discover");

// Read each order once, independently of how many device slots it has.
const pending = `with missing as (
 select number, max(info->>'oid') oid,max(info->>'code') code,max(info->>'service') service,
 (max(closed) at time zone 'America/Sao_Paulo')::date::text as day
 from counted_cad_orders where closed>='2026-01-01 00:00-03' and closed<=now()
 group by number having count(serial)=0 and count(receipt)=0
), queue as (
 select m.*,c.checked from missing m left join cad_mac_checks c on c.os='saida:'||m.number
 where (c.os is null or c.retry_at<=now())
 and not exists(select from cad_mac_checks linked where linked.os=m.number
  and linked.items#>>'{0,field}'='contrato_cad' and linked.source_id=m.service
  and linked.items#>>'{0,code}'=m.code and linked.items#>>'{0,day}'=m.day)
 order by c.checked nulls first,m.day desc,m.number limit 5
)
select q.*,coalesce(s.raw_snapshot#>>'{rawExcerpt,id_cliente}',l.client) client
from queue q
left join equipment_recovery_snapshots s on s.os_number=q.number
left join lateral (
 select h.raw_excerpt->>'id_cliente' client from hubsoft_sync_records h
 where q.number like 'loja:%' and h.hubsoft_number=substr(q.number,6)
 and h.profile in ('LOJA','META_AUDIT_STORE') and h.active
 and h.raw_excerpt->>'id_cliente_servico'=q.service and h.raw_excerpt->>'codigo_cliente'=q.code
 order by h.updated_at desc limit 1
) l on true`;

async function lookup(row, request) {
 const store=row.number.startsWith("loja:");
 let {client,service}=row;
 let verifiedOid;
 if(!store&&(!client||!service||!row.code)){
  if(!/^\d+$/.test(row.oid))return [];
  const {ordem_servico:o}=await request("/api/v1/ordem_servico/"+row.oid);
  if(String(o.numero_ordem_servico)!==row.number||String(o.id_ordem_servico)!==row.oid||
   (service&&String(o.id_cliente_servico)!==service))throw Error("Ordem divergente");
  client=String(o.cliente_servico?.id_cliente||o.cliente_servico?.cliente?.id_cliente||o.id_cliente);
  service=String(o.id_cliente_servico);
  verifiedOid=row.oid;
 }
 if(!/^[1-9]\d*$/.test(client)||!/^\d+$/.test(service)||(!store&&!row.oid))return [];
 const start=new Date(row.day+"T00:00:00Z");
 if(store)start.setUTCDate(start.getUTCDate()-1);
 else start.setUTCMonth(0,1);
 if(!store)start.setUTCDate(start.getUTCDate()-31);
 const ids=await movementIds({id_cliente:Number(client),data_cadastro:start.toISOString()},request);
 const found=new Map();
 for(const mid of new Set(ids)){
  const data=await request("/api/v1/estoque/movimento_estoque/"+mid);
  const m=data.movimento_estoque;
  if(String(m.origem?.id_cliente_servico)!==service||String(m.origem?.id_cliente)!==String(client))continue;
  if(store ? (m.id_ordem_servico||String(m.data_movimento).slice(0,10)!==row.day)
   : String(m.id_ordem_servico)!==row.oid)continue;
  if(!Array.isArray(data.produtos?.lista))throw Error("Produtos incompletos");
  for(const product of data.produtos.lista){
   const id=product.id_movimento_estoque_produto;
   if(!product.controle_patrimonial||!id||!product.id_produto)continue;
   const items=await serials(request,"movimento_estoque/produto",{id_movimento_estoque_produto:id},product,"movimento");
   for(const item of items){
    if(!/^(.)\1+$/.test(item.serial))found.set(item.serial,{...item,mid,service,verifiedOid,code:row.code,day:row.day});
   }
  }
 }
 return [...found.values()];
}

// The projection consumes only exclusive evidence. A matching contract alone is not a return.
const persist=`insert into cad_mac_checks(os,source_id,items,status,checked,retry_at)
 select 'saida:'||$1,$2,$3::jsonb,$4,now(),now()+$5::int*interval '1 minute'
 where not exists(select from cad_orders o where o.serial is not null and
 (o.number=$1 or o.serial in(select i->>'serial' from jsonb_array_elements($3::jsonb) i)))
 and not exists(select from cad_mac_checks c where c.os like 'saida:%' and c.os<>'saida:'||$1
 and exists(select from jsonb_array_elements(c.items) a join jsonb_array_elements($3::jsonb) b
 on a->>'serial'=b->>'serial' or a->>'mid'=b->>'mid'))
 on conflict(os) do update set items=excluded.items,status=excluded.status,checked=now(),
 retry_at=excluded.retry_at,source_id=excluded.source_id where cad_mac_checks.items='[]'::jsonb`;

async function scan(db,request){
 const {rows}=await db.query(pending);
 for(const row of rows){
  let items;
  try{
   items=await lookup(row,request);
   if(!items.length&&row.number.startsWith("loja:")&&
    await require("./storeContract").checkContract(db,row,request))continue;
   if(items.length&&row.number.startsWith("loja:")){
    const result=await db.query(`select count(distinct number)::int n from cad_orders
     where info->>'service'=$1 and (closed at time zone 'America/Sao_Paulo')::date=$2`,[row.service,row.day]);
    if(result.rows[0].n!==1)items=[];
   }
  }catch(error){
   await db.query(persist,[row.number,row.oid||row.number,"[]","Revisar consulta",60]);
   throw error;
  }
  const args=[row.number,row.oid||row.number,JSON.stringify(items)];
  const saved=await db.query(persist,[...args,items.length?"Saída identificada":"Sem MAC na saída",items.length?null:10080]);
  if(!saved.rowCount&&items.length)await db.query(persist,[...args.slice(0,2),"[]","Revisar vínculo",10080]);
 }
}
module.exports={lookup,scan};
