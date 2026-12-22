const {mac}=require("./parse");
const {sameModel}=require("./comparison");
const normalize=value=>String(value||"").trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase();
const sku=value=>value.match(/\bS\d+(?:\.\d+){3,}\b/)?.[0];
const family=value=>value.match(/\b(ONT|ONU|ROTEADOR|CAMERA)\b/)?.[0];

// A device can pass through several CADs. Attribute only its first evidenced receipt.
function firstReceipt(order,entries){
 if(!mac(order.serial)||/^(.)\1+$/.test(order.serial))return null;
 const candidates=entries.map(entry=>({
  entry,days:(Date.parse(entry.day)-Date.parse(order.day))/86400000
 })).filter(x=>x.days>=-14&&x.days<=90);
 if(!candidates.length)return null;
 const [{entry,days},next]=candidates;
 if(next&&(next.days===days||days<0))return null;
 const product=normalize(order.product),model=normalize(entry.product);
 if(sku(product)&&sku(model)&&sku(product)!==sku(model))return null;
 if(family(product)&&family(model)&&family(product)!==family(model))return null;
 const city=normalize(order.city);
 const local=city.length>2&&city===normalize(entry.city);
 const match=(sku(product)&&sku(product)===sku(model))||sameModel(product,model);
 if(days<0?!(local&&match):!(local||match))return null;
 return {item:order.key,receipt:entry.key,reason:days<0?"Recebido antes da baixa":null};
}
// Pair only isolated withdrawal/receipt runs. Dates have day precision in Sao Paulo.
function pair(events){
 // A repeat receipt for the sole order cannot invalidate its existing evidence.
 const orders=events.filter(e=>e.kind===0);
 if(orders.length===1&&!orders[0].previous&&events.length>2){
  const decision=firstReceipt(orders[0],events.filter(e=>e.kind===1));
  if(decision)return [decision];
 }
 if(orders.length===1&&orders[0].previous){
  const prior=events.find(e=>e.kind===1&&e.key===orders[0].previous);
  if(prior)return [{item:orders[0].key,receipt:prior.key,reason:prior.day<orders[0].day?"Recebido antes da baixa":null}];
 }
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
const source=`with models as materialized (
 select distinct on (rec->>'key') rec->>'key' k, rec->'items' items
 from delivery_models_daily d cross join lateral jsonb_array_elements(d.records) rec
 where d.day>='2026-01-01' order by rec->>'key',d.day desc
), devices as materialized (
 select k,i->>'movement' mid,i->>'product' product,
 case when i->>'units' ~ '^[1-9][0-9]?$' then (i->>'units')::int else 1 end units
 from models cross join lateral jsonb_array_elements(items) i where nullif(i->>'product','') is not null
), counts as materialized (
 select k,jsonb_agg(jsonb_build_object('product',product,'units',units)) products from devices group by k
), unique_moves as materialized (
 select mid,min(k) k,min(product) product from devices group by mid having count(distinct k)=1 and count(distinct product)=1
), closed as materialized (
 select os_number as number,closed_at as closed, jsonb_build_object('name',raw_snapshot#>>'{rawExcerpt,cliente_nome}',
 'code',raw_snapshot#>>'{rawExcerpt,codigo_cliente}','tech',technician_name,'channel',production_channel,
 'service',raw_snapshot#>>'{rawExcerpt,id_cliente_servico}','oid',os_id::text,'city',city_name,'product',equipment_value_product_name,'technology',equipment_type) info
 from equipment_recovery_snapshots where closed_at<=now() and os_number<>'' and closed_at>='2026-01-01 00:00-03'
 union all
 (select distinct on (hubsoft_number) 'loja:'||hubsoft_number,source_date,
 jsonb_build_object('name',raw_excerpt->>'cliente_nome','code',raw_excerpt->>'codigo_cliente',
 'tech',production_owner_name,'channel','LOJA','city',source_city,'service',raw_excerpt->>'id_cliente_servico')
 from hubsoft_sync_records where active and profile in ('LOJA','META_AUDIT_STORE')
 and source_status='RESOLVIDO' and source_type='ENTREGA DE EQUIPAMENTO EM LOJA' and hubsoft_number<>''
 and source_date between '2026-01-01 00:00-03' and now() order by hubsoft_number,updated_at desc)
), verified as materialized (
 select i->>'number' as number,i->>'serial' as serial,i->>'mid' as mid
 from cad_mac_checks c cross join lateral jsonb_array_elements(c.items) i
 join equipment_recovery_snapshots s on s.os_number=i->>'number' and s.os_id::text=i->>'oid'
 and s.raw_snapshot#>>'{rawExcerpt,id_cliente_servico}'=i->>'service'
 and s.raw_snapshot#>>'{rawExcerpt,id_cliente}'=i->>'client'
 where c.os='mov:'||(i->>'mid') and c.os like 'mov:%'
), movements as materialized (
 select m.movimento_estoque_id,m.os_numero,m.serie,m.produto_nome,m.id
 from movimentacoes_estoque m where not exists(select from cad_mac_checks r
 where r.os='mov:'||m.movimento_estoque_id and r.status='Revisar vínculo' and m.os_collection='equipment_recovery_snapshots')
 and not exists(select from verified v where v.mid=m.movimento_estoque_id::text
 and v.serial=upper(regexp_replace(m.serie,'[.[:space:]:-]','','g')))
), ids as materialized (
 select number,serial as raw from verified
 union all
 select case when d.k like 'loja:%' then d.k else substr(d.k,4) end as number,m.serie as raw
 from unique_moves d join movements m on m.movimento_estoque_id::text=d.mid
 where nullif(m.os_numero,'') is null and d.mid ~ '^[1-9][0-9]*$'
 and upper(trim(m.produto_nome))=upper(trim(d.product))
 union all
 select os_numero as number,serie as raw from movements where os_numero<>'' and serie<>''
 union all select c.os,i->>'serial' from cad_mac_checks c cross join lateral jsonb_array_elements(c.items) i where i->>'field' not in ('contrato','contrato_cad') and c.os not like 'aberta:%'
 union all select d.number,i->>'serial' from closed d join cad_mac_checks c on c.os=d.number
 cross join lateral jsonb_array_elements(c.items) i
 join cad_receipts r on r.id::text=i->>'receipt' and r.serial=i->>'serial'
 where d.number like 'loja:%' and i->>'field'='contrato_cad'
 and d.info->>'service'=i->>'service' and d.info->>'code'=i->>'code'
 and (d.closed at time zone 'America/Sao_Paulo')::date::text=i->>'day'
 union all
 select d.number,i->>'serial' from closed d
 join cad_mac_checks c on c.os='saida:'||d.number
 and c.source_id=coalesce(d.info->>'oid',d.number)
 cross join lateral jsonb_array_elements(c.items) i
 where i->>'field' in ('movimento','relatorio_os') and i->>'day'=(d.closed at time zone 'America/Sao_Paulo')::date::text
 and (i->>'service'=d.info->>'service' or (d.info->>'service' is null and i->>'verifiedOid'=d.info->>'oid'))
 and (i->>'code'=d.info->>'code' or (d.info->>'code' is null and i->>'verifiedOid'=d.info->>'oid'))
 union all select s.os_number,i->>'serial' from equipment_recovery_snapshots s
 join cad_mac_checks c on c.os='aberta:'||s.os_number and c.source_id=s.os_id::text||':'||(s.raw_snapshot#>>'{rawExcerpt,id_cliente_servico}')
 cross join lateral jsonb_array_elements(c.items) i where i->>'field'='movimento'
 or (i->>'field'='relatorio_os' and i->>'code'=s.raw_snapshot#>>'{rawExcerpt,codigo_cliente}')
 union all select s.os_number,m.serie from equipment_recovery_movement_allocations a join equipment_recovery_snapshots s on s.id=a.recovery_id
 join movements m on m.id=a.movement_id where nullif(m.os_numero,'') is null and a.match_type in ('ORDER_NUMBER','CLIENT_NAME_WINDOW')
 union all select num_os,mac_addr from ordens_servico where mac_addr<>'' and not coalesce(source_payload?'mac_hubsoft',false)
 union all select num_os,jsonb_array_elements_text(macs_equipamento) from ordens_servico where jsonb_typeof(macs_equipamento)='array'
 union all select d.service_order_number,i.mac from store_deliveries d join store_delivery_items i on i.delivery_id=d.id where d.confirmed_at is not null
)
select c.number,c.closed,c.info,array_remove(array_agg(distinct raw),null) as ids,
 coalesce(d.products,'[]'::jsonb) products
 from closed c left join ids on ids.number=c.number
 left join counts d
 on d.k=case when c.info->>'channel'='LOJA' then c.number else 'os:'||c.number end
 group by c.number,c.closed,c.info,d.products`;
function expand(order){
 const unique=new Set(order.ids.map(mac));
 const serials=[...unique].filter(Boolean);
 const products=(order.products||[]).flatMap(p=>Array(p.units).fill(p.product));
 const count=Math.max(1,serials.length+(unique.has(null)?1:0),products.length);
 return Array.from({length:count},(_,i)=>{
  const serial=serials[i]||null;
  const product=products.length&&(!serials.length||new Set(products).size===1)?products[i]:order.info?.product;
  const info={...order.info,product:product||order.info?.product,expected:products.length};
  return {item:order.number+":"+(serial||"?"+(i-serials.length||"")),serial,number:order.number,closed:order.closed,info};
 });
}
async function stage(db,table,rows){
 if(!["incoming","pending_orders","decisions"].includes(table))throw new Error("Tabela inválida");
 for(let i=0;i<rows.length;i+=1000){
  await db.query("insert into "+table+" select * from jsonb_populate_recordset(null::"+table+",$1)",[JSON.stringify(rows.slice(i,i+1000))]);
 }
}
async function refreshOrders(db){
 await db.query(require("./verified").fillOpen);
 // Keep historical joins set-based only for this source query.
 const {rows:[previous]}=await db.query("show enable_nestloop");
 await db.query("set local enable_nestloop=off");
 const {rows}=await db.query(source);
 if(previous.enable_nestloop==="on")await db.query("set local enable_nestloop=on");
 if(!rows.length)throw new Error("Base de ordens indisponível");
 await db.query("create temporary table pending_orders(item text primary key,serial text,number text,closed timestamptz,info jsonb) on commit drop");
 await stage(db,"pending_orders",rows.flatMap(expand));
 await db.query(`update pending_orders p set info=p.info || jsonb_strip_nulls(jsonb_build_object(
 'osReport',o.info->'osReport','comparison',o.info->'comparison'))
 from cad_orders o where o.item=p.item and o.info->>'code'=p.info->>'code'
 and (o.info?'osReport' or o.info?'comparison');
 update pending_orders p set info=jsonb_set(p.info,'{osReport}',jsonb_build_object('mac',c.items#>>'{0,serial}','phy',c.items#>>'{0,phy}'))
 from cad_mac_checks c where c.os='aberta:'||p.number and c.items#>>'{0,field}'='relatorio_os'
 and c.source_id=(p.info->>'oid')||':'||(p.info->>'service') and c.items#>>'{0,code}'=p.info->>'code' and not p.info?'osReport';
 insert into affected select distinct o.serial from cad_orders o left join pending_orders p using(item)
 where p.item is null or p.closed<>o.closed;
 insert into affected select distinct p.serial from pending_orders p left join cad_orders o using(item) where o.item is null;
 insert into cad_link_history(item,previous) select item,receipt from cad_orders where receipt is not null and item not in(select item from pending_orders);
 delete from cad_orders where item not in(select item from pending_orders);
 insert into cad_orders(item,serial,number,closed,info) select * from pending_orders
 on conflict(item) do update set closed=excluded.closed,info=excluded.info
 where (cad_orders.closed,cad_orders.info) is distinct from (excluded.closed,excluded.info)`);
}
async function reconcile(db,batch){
 // An exact O.S. claim always takes precedence over secondary evidence.
 await db.query(`create temporary table superseded on commit drop as
 select o.item,o.receipt,r.serial from cad_orders o join cad_receipts r on r.id=o.receipt
 where o.info#>>'{comparison,accepted}'='true' and (
 exists(select from cad_orders d where d.serial=r.serial)
 or exists(select from cad_receipts d where d.serial=o.serial)
 or exists(select from cad_receipts d where d.serial=r.serial and d.id<>r.id)
 or exists(select from cad_orders d where d.number=o.number and d.item<>o.item))`);
 await db.query("insert into cad_link_history(item,previous,batch) select item,receipt,$1 from superseded",[batch]);
 await db.query("insert into affected select serial from superseded; update cad_orders set receipt=null,info=info-'comparison' where item in(select item from superseded)");

 const {rows}=await db.query(`select * from (
 select serial,item as key,(closed at time zone 'America/Sao_Paulo')::date::text as day,0 as kind,receipt::text as previous,
 info->>'city' city,info->>'product' product from cad_orders where serial in(select serial from affected)
 union all select serial,id::text,received::text,1,null::text,source#>>'{metadata,CIDADE ORIGEM}',source#>>'{metadata,DESCRICAO}'
 from cad_receipts where serial in(select serial from affected)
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
 const additional=await require("./comparison").compare(db,batch);
 return updated.rows.filter(r=>r.current_receipt).length+additional;
}
module.exports={stage,refreshOrders,reconcile,pair,expand};
