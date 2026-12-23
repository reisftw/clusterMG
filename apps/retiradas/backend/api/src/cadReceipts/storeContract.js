const {mac}=require("./parse");
const {contractMacs}=require("./discover");

// Contract ownership alone does not prove a return. Require one unclaimed CAD receipt.
async function saveContract(db,row,device){
 const serial=mac(device.serial);
 if(!serial||/^(.)\1+$/.test(serial)||!row.number.startsWith("loja:")||!row.code||!row.service)return false;
 const {rows}=await db.query(`select id::text
  from cad_receipts where serial=$1`,[serial]);
 if(rows.length!==1)return false;
 const item={field:"contrato_cad",serial,product:device.product,service:row.service,
  code:row.code,day:row.day,receipt:rows[0].id};
 const result=await db.query(`insert into cad_mac_checks(os,source_id,items,status,checked)
 select $1,$2,$3::jsonb,'Contrato confirmado no CAD',now()
 from counted_cad_orders o join cad_receipts r on r.id=$4 and r.serial=$5
 where o.number=$1 and o.serial is null and o.receipt is null and o.info->>'service'=$2 and o.info->>'code'=$6
 and (o.closed at time zone 'America/Sao_Paulo')::date=$7::date and abs(r.received-$7::date)<=14
 and (select count(*) from cad_orders z where z.number=$1)=1
 and not exists(select from cad_mac_checks other where other.os like 'contrato:loja:%'
  and other.checked>=now()-interval '7 days' and split_part(other.source_id,':',1)<>$2
  and other.items @> jsonb_build_array(jsonb_build_object('candidate',$5::text)))
 and not exists(select from cad_orders z where z.receipt=r.id or z.serial=r.serial
  or z.info#>>'{osReport,mac}'=r.serial or z.info#>>'{osReport,phy}'=r.serial
  or (z.info->>'service'=$2 and z.number<>$1 and abs((z.closed at time zone 'America/Sao_Paulo')::date-r.received)<=14))
 and not exists(select from cad_mac_checks c where (c.os like 'loja:%' or c.os like 'saida:%')
  and (c.items @> jsonb_build_array(jsonb_build_object('serial',$5::text)) or (c.os='saida:'||$1 and c.items<>'[]'::jsonb)))
 on conflict(os) do nothing`,[row.number,row.service,JSON.stringify([item]),item.receipt,serial,row.code,row.day]);
 return result.rowCount===1;
}
// Keep contract-only candidates outside the withdrawal keys. A failed API call
// must leave the previous successful observation and its original timestamp intact.
async function remember(db,row,devices,checked=new Date()){
 const items=[...new Map(devices.map(d=>[mac(d.serial),d])).entries()]
  .filter(([serial])=>serial&&!/^(.)\1+$/.test(serial))
  .map(([serial,d])=>({field:"contrato",candidate:serial,product:d.product}));
 await db.query(`insert into cad_mac_checks(os,source_id,items,status,checked)
 values('contrato:'||$1,$2,$3::jsonb,$4,$5)
 on conflict(os) do update set source_id=excluded.source_id,items=excluded.items,
 status=excluded.status,checked=excluded.checked where cad_mac_checks.checked<excluded.checked
 and (excluded.items<>'[]'::jsonb or cad_mac_checks.items='[]'::jsonb or cad_mac_checks.source_id<>excluded.source_id)`,
 [row.number,[row.service,row.code,row.day].join(":"),JSON.stringify(items),
 items.length?"Só no contrato":"Contrato sem MAC",checked]);
 return items.map(({candidate,product})=>({serial:candidate,product}));
}
async function checkContract(db,row,request){
 if(!/^\d+$/.test(row.service)||!row.client||!row.code||!row.number.startsWith("loja:"))return false;
 const items=await remember(db,row,await contractMacs(row,request));
 return items.length===1&&saveContract(db,row,items[0]);
}

async function onImport(db){
 // Do not wait for the next weekly retry or perform network I/O in the upload transaction.
 const queued=await db.query(`update cad_mac_checks c set retry_at=now()
 where c.os like 'saida:loja:%' and c.items='[]'::jsonb and (c.retry_at is null or c.retry_at>now())
 and exists(select from counted_cad_orders o where 'saida:'||o.number=c.os and o.serial is null and o.receipt is null)`);
 const candidates=await db.query(`select distinct o.number,o.info->>'service' service,o.info->>'code' code,
 (o.closed at time zone 'America/Sao_Paulo')::date::text as day,c.items#>>'{0,candidate}' serial,c.items#>>'{0,product}' product
 from counted_cad_orders o join cad_mac_checks c on c.os='contrato:'||o.number
 and c.source_id=(o.info->>'service')||':'||(o.info->>'code')||':'||(o.closed at time zone 'America/Sao_Paulo')::date::text
 join cad_receipts r on r.serial=c.items#>>'{0,candidate}'
 where o.number like 'loja:%' and o.serial is null and o.receipt is null and jsonb_array_length(c.items)=1
 and c.checked>=now()-interval '7 days' and abs(r.received-(o.closed at time zone 'America/Sao_Paulo')::date)<=14`);
 let confirmed=0;
 for(const row of candidates.rows)if(await saveContract(db,row,row))confirmed++;
 return {storeQueued:queued.rowCount,storeConfirmed:confirmed};
}
module.exports={saveContract,checkContract,remember,onImport};
