const {mac}=require("./parse");
const clean=v=>String(v||"").trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ");
function identifier(value){
 const v=clean(value).replace(/[.:\s-]/g,"");
 if(!/^[A-Z0-9]{8,20}$/.test(v)||/^(.)\1+$/.test(v))return "";
 // GPON serials may encode the four vendor characters as eight hex digits.
 if(/^[0-9A-F]{16}$/.test(v)){
  const vendor=Buffer.from(v.slice(0,8),"hex").toString("latin1");
  if(/^[A-Z]{4}$/.test(vendor))return vendor+v.slice(8);
 }
 return v;
}
function add(map,key,value){
 if(!key)return;
 if(!map.has(key))map.set(key,[]);
 map.get(key).push(value);
}
function similar(a,b){
 return a.length===12&&b.length===12&&[...a].filter((x,i)=>x!==b[i]).length===1;
}
function sameModel(left,right){
 const parts=name=>clean(name).replace(/\(S\d[\d.]*\)/g,"").split(/[^A-Z0-9-]+/)
  .filter(v=>v.length>=5&&/[A-Z]/.test(v)&&/\d/.test(v)&&!/^(?:AX|AC|BE|WIFI|XPON|GPON|ONT|ONU)\d+$/.test(v));
 const tokens=new Set(parts(left));
 return parts(right).some(v=>tokens.has(v));
}
function regionalEvidence(row,choice,regions,days,kind){
 if(!(days<=7)||!mac(row.serial)||row.report?.mac&&identifier(row.report.mac)!==row.serial)return null;
 const movement=kind==="alternate"&&row.onu===choice.stock&&!row.report?.mac;
 if(!movement&&(kind!=="near"||row.onu&&identifier(row.onu)!==row.serial))return null;
 const region=regions.get(clean(row.city));
 if(!region||region!==regions.get(clean(choice.city))||
  region!==regions.get(clean(choice.cad).replace(/^CAD /,"")))return null;
 const sku=name=>clean(name).match(/\bS\d+(?:\.\d+){3,}\b/)?.[0];
 const a=sku(row.product),b=sku(choice.model);
 if(a&&b&&a!==b)return null;
 const identical=a&&a===b&&clean(row.product)===clean(choice.model);
 if(!identical&&(movement||!sameModel(row.product,choice.model)))return null;
 return {region,days,criterion:movement?"movement-sku":identical?"sku-description":"model",original:row.serial,matched:choice.stock};
}
function evidence(orders,stock,regions=new Map()){
 const ids=new Map(),prefix=new Map(),suffix=new Map(),owners=new Map(),counts=new Map();
 for(const row of stock){
  const v=identifier(row.stock);
  if(!v)continue;
  add(ids,v,row);
  if(mac(v)&&row.id&&!row.used){
   add(prefix,v.slice(0,6),row);
   add(suffix,v.slice(6),row);
  }
 }
 for(const row of orders){
  counts.set(row.number,(counts.get(row.number)||0)+1);
  for(const v of new Set([row.serial,row.report?.phy,row.report?.mac,row.onu]))add(owners,identifier(v),row.item);
 }
 const reverse=new Map(),out=[];
 for(const row of orders){
  if(row.receipt||row.store)continue;
  const single=counts.get(row.number)===1;
  const exact=ids.get(row.serial)||[];
  const hints=single?[row.report?.phy,row.report?.mac,row.onu]:[];
  const secondary=hints.flatMap(v=>ids.get(identifier(v))||[]);
  const serial=row.serial;
  let candidates=exact.length?exact:secondary;
  let kind=exact.length?"cycle":"alternate";
  if(!candidates.length&&serial){
   kind="near";
   candidates=[...prefix.get(serial.slice(0,6))||[],...suffix.get(serial.slice(6))||[]]
    .filter(r=>similar(serial,r.stock)&&!owners.has(r.stock));
  }
  candidates=[...new Set(candidates)];
  if(!candidates.length)continue;
  for(const c of candidates)add(reverse,c.id,row.item);
  out.push({row,kind,candidates,single});
 }
 return out.map(({row,kind,candidates,single})=>{
  const choice=candidates[0];
  const unique=candidates.length===1&&choice.id&&!choice.used&&reverse.get(choice.id)?.length===1&&
   (owners.get(choice.stock)||[]).every(x=>x===row.item)&&(!row.serial||owners.get(row.serial)?.length===1);
  const days=Math.abs(Date.parse(row.day)-Date.parse(choice.day))/86400000;
  const city=clean(row.city),product=clean(row.product).replace(/\s*\(S\d[\d.]*\)$/,"");
  const same=city.length>=3&&city===clean(choice.city)&&sameModel(product,choice.model)&&days<=14;
  const tied=!row.serial||[row.report?.mac,row.report?.phy].includes(row.serial);
  const corroborated=kind==="alternate"?tied&&((!row.serial&&same)||row.onu===choice.stock||(row.serial&&[row.report?.mac,row.report?.phy].includes(choice.stock))):
   kind==="near"&&same&&row.serial===row.report?.mac;
  const regional=unique&&single&&!corroborated&&ids.get(choice.stock)?.length===1&&
   regionalEvidence(row,choice,regions,days,kind);
  const accepted=Boolean(unique&&single&&(corroborated||regional)&&mac(choice.stock));
  return {item:row.item,review:{kind,onu:row.onu||undefined,accepted,...(regional?{regional}:{}),count:candidates.length,options:candidates.map(c=>({
   id:c.id,stock:c.stock,cad:c.cad,day:c.day,line:c.line,model:c.model,city:c.city,batch:c.batch
  }))}};
 });
}

async function compare(db,batch=null){
 const orders=(await db.query("select o.item,o.number,o.serial,o.receipt,o.info->'osReport' report,o.info->>'city' city,o.info->>'product' product,(o.closed at time zone 'America/Sao_Paulo')::date::text as day, o.number like 'loja:%' store,m.onu from cad_orders o left join (select os_numero,min(serie) onu from movimentacoes_estoque where os_numero<>'' and serie<>'' group by os_numero having count(distinct serie)=1) m on m.os_numero=o.number order by o.item")).rows;
 const stock=(await db.query("select r.id::text,r.serial stock,r.cad,r.received::text as day,r.source->>'line' line,r.source#>>'{metadata,DESCRICAO}' model,r.source#>>'{metadata,CIDADE ORIGEM}' city,r.batch, o.item is not null used from cad_receipts r left join cad_orders o on r.id=o.receipt union all select null,source->>'raw',source->>'cad',source->>'rawDate',source->>'line',null,null,batch,true from cad_issues where batch=(select max(id) from cad_imports where status in ('Conciliando','Concluído','Com inconsistências')) and source->>'error'='MAC inválido' order by 2,1")).rows;
 const regions=new Map();
 const cities=await db.query("select c.nome,c.regional_id from regional_cidades c join regionais r on r.id=c.regional_id where r.ativo");
 for(const city of cities.rows){
  const name=clean(city.nome);
  if(name)regions.set(name,regions.has(name)&&regions.get(name)!==city.regional_id?null:city.regional_id);
 }
 const matches=evidence(orders,stock,regions);
 await db.query("create temporary table review_rows(item text primary key,review jsonb) on commit drop");
 for(let i=0;i<matches.length;i+=1000)await db.query("insert into review_rows select * from jsonb_populate_recordset(null::review_rows,$1)",[JSON.stringify(matches.slice(i,i+1000))]);
 await db.query("update cad_orders o set info=info-'comparison' where receipt is null and info?'comparison' and not exists(select from review_rows r where r.item=o.item)");
 const changes=await db.query("update cad_orders o set info=jsonb_set(info,'{comparison}',r.review),receipt=case when (r.review->>'accepted')::boolean then (r.review#>>'{options,0,id}')::bigint end from review_rows r where o.item=r.item and o.receipt is null and o.info->'comparison' is distinct from r.review returning o.item,o.receipt");
 const approved=changes.rows.filter(x=>x.receipt);
 if(approved.length)await db.query("insert into cad_link_history(item,current_receipt,batch) select item,receipt,$1 from jsonb_to_recordset($2) a(item text,receipt bigint)",[batch,JSON.stringify(approved)]);
 await db.query("drop table pg_temp.review_rows");
 return approved.length;
}
module.exports={identifier,evidence,compare,sameModel};
