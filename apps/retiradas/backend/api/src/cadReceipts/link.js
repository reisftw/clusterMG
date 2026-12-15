const {mac}=require("./parse");
// Pair only isolated withdrawal/receipt runs. Dates have day precision in Sao Paulo.
function pair(events){
 if(events.length===2&&events[0].kind===1&&events[1].kind===0){
  return [{item:events[1].key,receipt:events[0].key,reason:"Recebido antes da baixa"}];
 }
 const runs=[];
 for(const e of events){
  if(!runs.length||runs.at(-1)[0].kind!==e.kind)runs.push([]);
  runs.at(-1).push(e);
 }
 return decisionsFor(runs);
}
function decisionsFor(runs){
 const result=[];
 for(const [index,group] of runs.entries()){
  if(group[0].kind!==0)continue;
  const arrivals=runs[index+1]||[];
  const unique=group.length===1&&arrivals.length===1&&!(index===1&&runs[0][0].kind===1);
  for(const order of group)result.push({item:order.key,receipt:unique?arrivals[0].key:null,
   reason:!unique&&arrivals.length?"Ciclo ambíguo":null});
 }
 return result;
}
const source=`with closed as (
 select os_number as number,closed_at as closed, jsonb_build_object('name',raw_snapshot#>>'{rawExcerpt,cliente_nome}',
 'code',raw_snapshot#>>'{rawExcerpt,codigo_cliente}','tech',technician_name,'channel',production_channel,
 'city',city_name,'product',equipment_value_product_name,'technology',equipment_type) info
 from equipment_recovery_snapshots where closed_at<=now() and os_number<>'' and closed_at>='2026-01-01 00:00-03'
), ids as (
 select os_numero as number,serie as raw from movimentacoes_estoque where os_numero<>'' and serie<>''
 union all select c.os,i->>'serial' from cad_mac_checks c cross join lateral jsonb_array_elements(c.items) i where i->>'field'<>'contrato'
 union all select s.os_number,m.serie from equipment_recovery_movement_allocations a join equipment_recovery_snapshots s on s.id=a.recovery_id
 join movimentacoes_estoque m on m.id=a.movement_id where nullif(m.os_numero,'') is null
 union all select num_os,mac_addr from ordens_servico where mac_addr<>''
 union all select num_os,jsonb_array_elements_text(macs_equipamento) from ordens_servico where jsonb_typeof(macs_equipamento)='array'
 union all select d.service_order_number,i.mac from store_deliveries d join store_delivery_items i on i.delivery_id=d.id where d.confirmed_at is not null
)
select number,closed,info,array_remove(array_agg(distinct raw),null) as ids from closed left join ids using(number)
group by number,closed,info`;
function expand(order){
 const unique=new Set(order.ids.map(mac));
 if(!unique.size)unique.add(null);
 return Array.from(unique,serial=>({item:order.number+":"+(serial||"?"),serial,number:order.number,closed:order.closed,info:order.info}));
}
async function stage(db,table,rows){
 if(!["incoming","pending_orders","decisions"].includes(table))throw new Error("Tabela inválida");
 for(let i=0;i<rows.length;i+=1000){
  await db.query("insert into "+table+" select * from jsonb_populate_recordset(null::"+table+",$1)",[JSON.stringify(rows.slice(i,i+1000))]);
 }
}
async function refreshOrders(db){
 const {rows}=await db.query(source);
 if(!rows.length)throw new Error("Base de ordens indisponível");
 await db.query("create temporary table pending_orders(item text primary key,serial text,number text,closed timestamptz,info jsonb) on commit drop");
 await stage(db,"pending_orders",rows.flatMap(expand));
 await db.query(`insert into affected select distinct o.serial from cad_orders o left join pending_orders p using(item)
 where p.item is null or p.closed<>o.closed;
 insert into affected select distinct p.serial from pending_orders p left join cad_orders o using(item) where o.item is null;
 insert into cad_link_history(item,previous) select item,receipt from cad_orders where receipt is not null and item not in(select item from pending_orders);
 delete from cad_orders where item not in(select item from pending_orders);
 insert into cad_orders(item,serial,number,closed,info) select * from pending_orders
 on conflict(item) do update set closed=excluded.closed,info=excluded.info
 where (cad_orders.closed,cad_orders.info) is distinct from (excluded.closed,excluded.info)`);
}
async function reconcile(db,batch){
 const {rows}=await db.query(`select * from (
 select serial,item as key,(closed at time zone 'America/Sao_Paulo')::date as day,0 as kind from cad_orders where serial in(select serial from affected)
 union all select serial,id::text,received,1 from cad_receipts where serial in(select serial from affected)
 ) e order by serial,day,kind,key`);
 const byMac=new Map();
 for(const row of rows){
  if(!byMac.has(row.serial))byMac.set(row.serial,[]);
  byMac.get(row.serial).push(row);
 }
 await db.query("create temporary table decisions(item text primary key,receipt bigint,reason text) on commit drop");
 await stage(db,"decisions",Array.from(byMac.values()).flatMap(pair));
 const updated=await db.query(`insert into cad_link_history(item,previous,current_receipt,batch)
 select o.item,o.receipt,d.receipt,$1 from cad_orders o join decisions d using(item)
 where o.receipt is distinct from d.receipt returning current_receipt`,[batch]);
 await db.query(`update cad_orders o set receipt=null from decisions d where o.item=d.item and o.receipt is distinct from d.receipt and o.receipt is not null;
 update cad_orders o set receipt=d.receipt,reason=d.reason from decisions d where o.item=d.item and (o.receipt,o.reason) is distinct from (d.receipt,d.reason)`);
 return updated.rows.filter(r=>r.current_receipt).length;
}
module.exports={stage,refreshOrders,reconcile,pair,expand};
