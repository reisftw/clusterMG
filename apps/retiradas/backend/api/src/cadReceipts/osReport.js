const {guard,mac}=require("./parse");
const {createHash}=require("node:crypto");
const fs=require("node:fs");
const digest=data=>createHash("sha256").update(data).digest("hex");
function read(buffer,archive){
 const books=archive?guard(buffer,true):[buffer];
 const result=[];
 for(const book of books){
  guard(book);
  const workbook=require("xlsx").read(book,{dense:true,type:"buffer",cellHTML:false,cellFormula:true});
  for(const name of workbook.SheetNames){
   const sheet=workbook.Sheets[name];
   const rows=sheet["!data"]||sheet;
   const labels=Array.from(rows[0]||[],c=>String(c?.v??"").trim().toLowerCase());
   const cols=["numero_ordem_servico","codigo_cliente","status","mac_addr"].map(k=>{
    if(labels.indexOf(k)<0||labels.indexOf(k)!==labels.lastIndexOf(k))throw Error("Colunas inválidas");
    return labels.indexOf(k);
   });
   for(const cells of rows.slice(1)){
    if(!cells)continue;
    if(result.length>=100000)throw Error("Limite de linhas");
    const [number,code,status,raw]=cols.map(j=>cells[j]?.f?"":String(cells[j]?.v??"").trim());
    if(!number||number==="-")continue;
    const phyCell=cells[labels.indexOf("phy_addr")];
    const phy=!phyCell?.f&&require("./comparison").identifier(phyCell?.v);
    result.push({number,code,status,serial:mac(raw),...(phy?{phy}:{})});
   }
  }
 }
 if(!result.length)throw Error("Sem ordens");
 return {rows:result,digest:digest(buffer)};
}
function classify(rows,closed){
 const byNumber=new Map(),owners=new Map();
 const stats={invalid:0,duplicate:0,ignored:0,conflicts:0};
 for(const row of rows){
  const {number,serial}=row;
  if(serial){
   if(!owners.has(serial))owners.set(serial,new Set());
   owners.get(serial).add(number);
  }
  if(!byNumber.has(number))byNumber.set(number,row);
  else if(JSON.stringify(byNumber.get(number))!==JSON.stringify(row))byNumber.set(number,null);
  else stats.duplicate++;
 }
 const valid=[];
 for(const r of byNumber.values()){
  if(!r){stats.conflicts++;continue;}
  const open=["aguardando_agendamento","pendente"].includes(r.status);
  if(!open&&(!closed||r.status!=="finalizado"))stats.ignored++;
  else if(!r.serial||!/^\d{18}$/.test(r.number)||!/^\d+$/.test(r.code))stats.invalid++;
  else if(owners.get(r.serial).size>1)stats.conflicts++;
  else valid.push({...r,open});
 }
 return {stats,valid};
}
// The existing worker owns this cache. Never replace a non-empty observation.
async function processReport(db,report,actor,confirm,closed=false){
 const {stats,valid}=classify(report.rows,closed);
 const result=await db.query("select pg_try_advisory_xact_lock(12640150) ok");
 if(!result.rows[0].ok)throw Object.assign(Error("Conciliação em andamento"),{status:409});
 await db.query("set local lock_timeout='4s'");
 await db.query("create temporary table candidates on commit drop as select * from jsonb_to_recordset($1) as r(number text,code text,serial text,open boolean)",[JSON.stringify(valid)]);
 await db.query("analyze candidates");
 const {rows}=await db.query("select * from ("+eligible+") x order by os");
 const token=digest(JSON.stringify([actor,report.digest,rows]));
 const summary={...stats,existing:rows.filter(r=>r.used).length,unmatched:valid.length-rows.length,token};
 const ready=rows.filter(r=>!r.used);
 summary.open=ready.filter(r=>r.open).length;
 summary.closed=ready.length-summary.open;
 if(confirm){
  if(confirm!==token)throw Object.assign(Error("Prévia desatualizada"),{status:409});
  const phys=new Map(valid.map(r=>[r.number,r.phy]));
  const input=ready.map(r=>({...r,phy:phys.get(r.os.replace(/^aberta:/,""))}));
  const changed=await db.query(update,[JSON.stringify(input),actor,report.digest]);
  if(changed.rowCount!==ready.length)throw Object.assign(Error("Base alterada"),{status:409});
 }
 return summary;
}
const eligible= `with source as (
 select distinct h.hubsoft_number n,h.hubsoft_id::text||':'||(h.raw_excerpt->>'id_cliente_servico') src,
 h.raw_excerpt->>'codigo_cliente' code,true as opened
 from hubsoft_sync_records h
 where h.active and h.profile in ('MAPA','MATCH') and h.source_status in ('aguardando_agendamento','pendente')
 and h.source_type like any(array['RETIRADA%','CANCELAMENTO%'])
 and h.raw_excerpt->>'id_cliente_servico' ~ '^[0-9]+$'
 union all
 select distinct number,info->>'oid',info->>'code',false from cad_orders where number not like 'loja:%'
), unique_source as (
 select n,min(src) src,min(code) code,bool_or(opened) opened from source group by n having count(*)=1
), occupied as materialized (
 select serial from cad_orders where serial is not null
 union select upper(i->>'serial') from cad_mac_checks cross join lateral jsonb_array_elements(items) i
 where os not like 'contrato:loja:%'
 union select upper(regexp_replace(v,'[^a-fA-F0-9]','','g')) from ordens_servico o
 cross join lateral jsonb_array_elements_text(jsonb_build_array(o.mac_addr)||coalesce(o.macs_equipamento,'[]'::jsonb)) v
)
select c.os,c.source_id,r.code,r.serial,r.open,
 (c.items is distinct from '[]'::jsonb or exists(select from occupied where serial=r.serial)
 or exists(select from cad_orders where number=r.number and serial is not null)
 or exists(select from ordens_servico where num_os=r.number and
 (nullif(mac_addr,'') is not null or coalesce(macs_equipamento,'[]'::jsonb)<>'[]'::jsonb))) used
from candidates r join unique_source s on s.n=r.number and r.open=s.opened and r.code=s.code
join cad_mac_checks c on c.os=(case when r.open then 'aberta:' else '' end)||r.number and c.source_id=s.src
where not r.open or exists(select from ordens_servico where source_collection='ordens_abertas' and num_os=r.number and codigo_cliente::text=r.code)`;
const update=`update cad_mac_checks c set items=jsonb_build_array(jsonb_build_object(
 'field','relatorio_os','serial',v.serial,'phy',v.phy,'code',v.code,'actor',$2::text,'digest',$3::text)),
 checked=now(),retry_at=null,status=case when v.open then 'Aberta com MAC' else 'Consultado' end
 from jsonb_to_recordset($1) v(os text,source_id text,code text,serial text,open boolean,phy text)
 where c.os=v.os and c.source_id=v.source_id and c.items='[]'::jsonb`;
module.exports={read,classify,processReport};
if(require.main===module)process.on("message",({path,archive})=>{
 try{process.send(read(fs.readFileSync(path),archive));}
 catch{process.send({error:true});}
});
