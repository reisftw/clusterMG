const db=require("../db");
const multer=require("multer");
const {upload}=require("./service");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {mkdtemp,rm,appendFile}=require("node:fs/promises");
const {randomUUID}=require("node:crypto");
const parts=new Map();
const receive=multer({storage:multer.memoryStorage(),limits:{fileSize:4*1024*1024+1,files:1,fields:0,parts:2},
 fileFilter:(req,file,cb)=>cb(null,(req.path.endsWith("/macs")?/\.(xlsx|zip)$/i:/\.xlsx$/i).test(file.originalname))}).single("file");
function discard(part){
 parts.delete(part.id);
 clearTimeout(part.timer);
 return rm(part.directory,{recursive:true,force:true}).catch(()=>{});
}
async function nextFile(actor,req){
 if(!actor||parts.size>=3||!Number.isInteger(Number(req.query.total)))return null;
 const total=Number(req.query.total);
 if(total<=0||total>50*1024*1024)return null;
 const directory=await mkdtemp(join(tmpdir(),"revo-cad-"));
 const part={actor,directory,total,id:randomUUID(),size:0,name:req.file.originalname};
 part.timer=setTimeout(()=>void discard(part),300000);
 part.timer.unref();
 parts.set(part.id,part);
 return part;
}
async function assemble(req,res,next){
 const actor=req.user?.id||req.user?.email;
 const part=req.query.upload?parts.get(req.query.upload):await nextFile(actor,req);
 if(!part||part.actor!==actor||part.busy||part.size!==Number(req.query.offset)||part.name!==req.file.originalname){
  return res.status(409).json({error:"Envio interrompido ou fora de ordem. Selecione o arquivo novamente."});
 }
 part.busy=true;
 const data=req.file.buffer;
 if(data.length!==Math.min(4*1024*1024,part.total-part.size)){
  await discard(part);
  return res.status(400).json({error:"Tamanho da parte inválido."});
 }
 const path=join(part.directory,"base.xlsx");
 try{
  await appendFile(path,data,{mode:0o600});
  part.size+=data.length;
 }catch(error){await discard(part);throw error;}
 finally{part.busy=false;}
 if(part.size<part.total)return res.status(202).json({upload:part.id});
 parts.delete(part.id);
 clearTimeout(part.timer);
 req.file.path=path;
 next();
}
function acceptFile(req,res,next){
 receive(req,res,error=>{
  if(error||!req.file)return res.status(400).json({error:"Parte XLSX inválida."});
  assemble(req,res,next).catch(next);
 });
}
const source=`with regions as (
 select lower(trim(c.nome)) city,min(r.nome) regional from regional_cidades c
 join regionais r on r.id=c.regional_id and r.ativo
 group by 1 having count(distinct r.nome)=1
), orders as (
 select *,bool_and(receipt is not null) over(partition by number) as complete,
 bool_or(receipt is not null) over(partition by number) as linked from counted_cad_orders
), listing as (
 select o.item, o.info->>'channel' channel,o.complete,o.linked, (o.serial is not null or nullif(trim(o.info->>'product'),'') is not null) as eligible,
 coalesce(g.regional,'Sem regional') regional, o.info->>'name' client, r.id,r.batch,r.cad,coalesce(r.serial,o.serial) mac,(select string_agg(distinct coalesce(i->>'candidate',i->>'serial'),', ') from jsonb_array_elements(coalesce(c.items,'[]'::jsonb)||coalesce(a.items,'[]'::jsonb)||coalesce(k.items,'[]'::jsonb)) i where i->>'field'='contrato' and coalesce(i->>'candidate',i->>'serial') is distinct from o.serial) contract_mac,r.received::text received,
 coalesce(case when c.items#>>'{0,serial}'=o.serial then nullif(trim(c.items#>>'{0,product}'),'') end,
 nullif(trim(o.info->>'product'),''),r.source#>>'{metadata,DESCRICAO}') model,r.source#>>'{metadata,STATUS}' condition,
 o.info->>'city' city,
 o.number,o.info->>'tech' technician,(o.closed at time zone 'America/Sao_Paulo')::date::text closed,
 case when o.reason is null then r.received-(o.closed at time zone 'America/Sao_Paulo')::date end days,
 case when r.id is null then 'Aguardando confirmação' else 'Recebido em estoque' end logistics,
 case when o.serial is null then 'Sem MAC'
 when linked and not complete then 'Parcial' when complete then 'Conciliado'
 when o.reason is not null then 'Revisão' else 'Pendente' end state,coalesce(o.reason,case when o.serial is not null and r.id is null then case when exists(select 1 from cad_receipts other where other.serial=o.serial) then 'MAC com outro ciclo de retirada' else 'MAC ausente da planilha' end when o.serial is null and o.item is not null then coalesce(c.status,'Aguardando leitura no HubSoft') end) reason,
 r.source->>'line' as line
 from orders o left join cad_receipts r on o.receipt=r.id and (r.serial=o.serial or (o.info#>>'{comparison,accepted}'='true' and o.info#>>'{comparison,options,0,id}'=r.id::text and o.info#>>'{comparison,options,0,stock}'=r.serial))
 left join regions g on g.city=lower(trim(o.info->>'city')) left join cad_mac_checks c on c.os=o.number
 left join cad_mac_checks k on k.os='contrato:'||o.number and o.serial is null
 and k.source_id=(o.info->>'service')||':'||(o.info->>'code')||':'||(o.closed at time zone 'America/Sao_Paulo')::date::text
 left join cad_mac_checks a on a.os='aberta:'||o.number and a.source_id=(o.info->>'oid')||':'||(o.info->>'service')
)`;
const issues=`with listing as (select id,batch,source->>'cad' cad,source->>'line' line,source->>'raw' mac,
 source->>'rawDate' received,source->>'error' reason,source#>>'{metadata,OBSERVACAO}' note
 from cad_issues)`;
const complementary="reason in ('Duplicado com informações divergentes','Alteração de dados complementares')";
const allowed=["regional","mac","cad","city","model","condition","logistics","state","number","batch","from","to","technician"];
function filters(query){
 const args=[],conditions=[];
 if(query.issues&&!query.batch)conditions.push("batch=(select max(id) from cad_imports where status in ('Concluído','Com inconsistências'))");
 if(query.issues&&query.invalid==="1")conditions.push("reason='MAC inválido'");
 if(query.issues)conditions.push(query.notes==="1"?complementary:"not ("+complementary+")");
 for(const key of allowed){
  if(!query[key]||query.issues&&!["mac","cad","batch"].includes(key))continue;
  args.push(String(query[key]).trim().slice(0,150));
  const param="$"+args.length;
  if(key==="from"||key==="to")conditions.push("closed"+(key==="from"?">=":"<=")+param);
  else if(key==="mac")conditions.push("position(upper(regexp_replace("+param+",'[:.[:space:]-]','','g')) in mac)>0");
  else if(["regional","city","technician","batch","cad","logistics","state"].includes(key))conditions.push(key+"::text="+param);
  else conditions.push("position(lower("+param+") in lower("+key+"))>0");
 }
 const byOrder=!query.issues&&["orders","stores"].includes(query.scope);
 if(byOrder)conditions.push(query.scope==="stores"?"channel='LOJA'":"channel is distinct from 'LOJA'");
 if(!query.issues&&!byOrder&&query.scope!=="summary")conditions.push("eligible");
 const where=conditions.length?"where "+conditions.join(" and "):"";
 const sort=query.issues?"id desc":"closed desc,number,item";
 const base=byOrder?source.replace("listing as (","items as (")+
  ", listing as (select distinct on (number) *,case when complete then 'Conciliada' when linked then 'Parcial' when not eligible then 'Sem equipamento identificado' else 'Sem confirmação' end as order_state from items "+where+" order by number,item)":query.issues?issues:source;
 return {args,where,sql:base+"select * from listing "+(byOrder?"":where)+" order by "+sort};
}
function escapeCell(value){
 const s=String(value??"").replaceAll('"','""');
 return '"'+(/^[=+@-]/.test(s.trimStart())||s.codePointAt(0)<32?"'":"")+s+'"';
}
async function list(req,res,next){
 try{
  const {args,sql}=filters(req.query);
  res.set("Cache-Control","private, no-store");
  if(req.query.issues){
   const {describe,workbook}=require("./issueReport");
   if(req.query.download==="xlsx"){
    const rows=(await db.query(sql,args)).rows.map(describe);
    return res.attachment("REVO-inconsistencias-CAD.xlsx").send(workbook(rows));
   }
   if(!req.query.download){
    const start=Math.max(0,Number.parseInt(req.query.page,10)-1||0)*30;
    const pageSql=sql.replace("select * from listing","select *,count(*) over()::int as total,count(*) filter(where reason='MAC inválido') over()::int as invalid_count from listing");
    const {rows}=await db.query(pageSql+" limit 30 offset $"+(args.length+1),[...args,start]);
    return res.json({items:rows.map(describe),total:rows[0]?.total||0,invalid:rows[0]?.invalid_count||0});
   }
  }
  if(req.query.download){
   const client=await db.connect();
   try{
    await client.query("begin read only");
    await client.query("declare cad_cursor no scroll cursor for "+sql,args);
    res.attachment("recebimentos.csv").type("text/csv").write("\uFEFF");
    let first=true;
    while(!res.destroyed){
     const result=await client.query("fetch 1000 from cad_cursor");
     if(first)res.write(result.fields.map(f=>f.name).join(";")+"\r\n");
     first=false;
     if(!result.rowCount)break;
     res.write(result.rows.map(row=>Object.values(row).map(escapeCell).join(";")+"\r\n").join(""));
    }
    res.end();
   }finally{await client.query("rollback");client.release();}
   return;
  }
  const offset=Math.max(0,Number.parseInt(req.query.page,10)-1||0)*30;
  const result=await db.query(sql.replace("select * from listing","select *,count(*) over()::int as total from listing")+" limit 30 offset $"+(args.length+1),[...args,offset]);
  res.json({items:result.rows,total:result.rows[0]?.total||0});
 }catch(e){next(e);}
}
async function summary(req,res,next){
 try{
  const {args,where}=filters({...req.query,scope:"summary",issues:false,logistics:"",state:""});
  const result=await db.query(source+`, selected as materialized (
   select * from listing ${where}
  ), per_order as (
   select number, bool_and(complete) complete, bool_or(linked) linked,
    bool_or(mac is not null) identified from selected where channel is distinct from 'LOJA' group by number
  )
  select count(*) filter(where eligible)::int total,count(id)::int matched,
   count(*) filter(where eligible and id is null)::int pending,
   count(*) filter(where eligible and mac is null)::int invalid,
   count(*) filter(where id is null and mac is not null and reason='MAC ausente da planilha')::int absent,
   count(*) filter(where id is null and mac is not null and reason<>'MAC ausente da planilha')::int disputed,
   (select max(received)::text from cad_receipts) last_receipt,
   round(avg(days),1) days,
   count(distinct number) filter(where channel='LOJA')::int stores,
   count(distinct number) filter(where not eligible)::int missing,
   (select count(*)::int from per_order) orders,
   (select count(*)::int from per_order where complete) complete,
   (select count(*)::int from per_order where linked and not complete) partial,
   (select count(*)::int from per_order where not linked) unconfirmed,
   (select count(*)::int from per_order where not identified) unidentified,
   (select jsonb_object_agg(cad,n) from (select coalesce(nullif(cad,''),'Sem CAD') cad,count(*) n from selected where id is not null group by 1) counts) distribution,
   (select array_agg(distinct regional order by regional) from listing) regions,
   (select array_agg(distinct city order by city) from listing where city is not null) cities,
   (select array_agg(distinct technician order by technician) from listing where technician is not null) technicians,
   (select max(finished) from cad_imports where status in ('Concluído','Com inconsistências')) updated
  from selected`,args);
  res.set("Cache-Control","private, no-store").json(result.rows[0]);
 }catch(e){next(e);}
}
async function history(req,res,next){
 try{
  const runs=await db.query(`select id,actor,filename,started,finished,status,result,
   (select count(*)::int from counted_cad_orders o join cad_receipts r on r.id=o.receipt and (r.serial=o.serial or (o.info#>>'{comparison,accepted}'='true' and o.info#>>'{comparison,options,0,id}'=r.id::text and o.info#>>'{comparison,options,0,stock}'=r.serial))) as accumulated
   from cad_imports order by id desc limit 100`);
  res.set("Cache-Control","private, no-store").json(runs.rows);
 }catch(e){next(e);}
}
module.exports=function registerCadRoutes(router,auth,csrf,view,manage){
 router.get("/cad/mac-audit",auth,view,(req,res,next)=>req.query.download?manage(req,res,next):next(),require("./macAudit").audit);
 router.get("/cad/review",auth,view,(req,res,next)=>req.query.download?manage(req,res,next):next(),require("./review"));
 router.get("/cad/summary",auth,view,summary);
 router.get("/cad/history",auth,view,manage,history);
 router.get("/cad",auth,view,(req,res,next)=>req.query.download||req.query.issues?manage(req,res,next):next(),list);
 router.post("/cad/macs",auth,csrf,manage,acceptFile,require("./osUpload"));
 router.post("/cad",auth,csrf,manage,acceptFile,upload);
};
