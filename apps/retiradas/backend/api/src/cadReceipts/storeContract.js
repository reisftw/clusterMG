const {sameModel}=require("./comparison");
const {mac}=require("./parse");
const {contractMacs}=require("./discover");

// Contract ownership alone does not prove a return. Require one unclaimed CAD receipt.
async function saveContract(db,row,device){
 const serial=mac(device.serial);
 if(!serial||!row.number.startsWith("loja:")||!row.code||!row.service)return false;
 const {rows}=await db.query(`select id::text,source#>>'{metadata,DESCRICAO}' model
  from cad_receipts where serial=$1`,[serial]);
 if(rows.length!==1||!sameModel(device.product,rows[0].model))return false;
 const item={field:"contrato_cad",serial,product:device.product,service:row.service,
  code:row.code,day:row.day,receipt:rows[0].id};
 const result=await db.query(`insert into cad_mac_checks(os,source_id,items,status,checked)
 select $1,$2,$3::jsonb,'Contrato confirmado no CAD',now()
 from counted_cad_orders o join cad_receipts r on r.id=$4 and r.serial=$5
 where o.number=$1 and o.serial is null and o.info->>'service'=$2 and o.info->>'code'=$6
 and (o.closed at time zone 'America/Sao_Paulo')::date=$7::date and abs(r.received-$7::date)<=14
 and (select count(*) from cad_orders z where z.number=$1)=1
 and not exists(select from cad_orders z where z.receipt=r.id or z.serial=r.serial
  or z.info#>>'{osReport,mac}'=r.serial or z.info#>>'{osReport,phy}'=r.serial
  or (z.info->>'service'=$2 and z.number<>$1 and abs((z.closed at time zone 'America/Sao_Paulo')::date-r.received)<=14))
 and not exists(select from cad_mac_checks c where (c.os like 'loja:%' or c.os like 'saida:%')
  and (c.items @> jsonb_build_array(jsonb_build_object('serial',$5::text)) or (c.os='saida:'||$1 and c.items<>'[]'::jsonb)))
 on conflict(os) do nothing`,[row.number,row.service,JSON.stringify([item]),item.receipt,serial,row.code,row.day]);
 return result.rowCount===1;
}
async function checkContract(db,row,request){
 if(!/^\d+$/.test(row.service)||!row.client)return false;
 const devices=await contractMacs(row,request);
 const distinct=new Map(devices.map(d=>[d.serial,d]));
 return distinct.size===1&&saveContract(db,row,devices[0]);
}
module.exports={saveContract,checkContract};
