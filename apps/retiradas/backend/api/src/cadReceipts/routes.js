const db=require("../db");
const multer=require("multer");
const {upload}=require("./service");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {mkdtemp,rm,appendFile}=require("node:fs/promises");
const {randomUUID}=require("node:crypto");
const parts=new Map();
const receive=multer({storage:multer.memoryStorage(),limits:{fileSize:4*1024*1024+1,files:1,fields:0,parts:2},
 fileFilter:(_,file,cb)=>cb(null,/\.xlsx$/i.test(file.originalname))}).single("file");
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
const source=`with orders as (
 select *,bool_and(receipt is not null) over(partition by number) as complete,
 bool_or(receipt is not null) over(partition by number) as linked from cad_orders
), listing as (
 select r.id,r.batch,r.cad,coalesce(r.serial,o.serial) mac,(select string_agg(i->>'serial',', ') from jsonb_array_elements(c.items) i where i->>'field'='contrato') contract_mac,r.received::text received,
 coalesce(r.source#>>'{metadata,DESCRICAO}',o.info->>'product') model,r.source#>>'{metadata,STATUS}' condition,
 coalesce(r.source#>>'{metadata,CIDADE ORIGEM}',o.info->>'city') city,
 o.number,o.info->>'tech' technician,(o.closed at time zone 'America/Sao_Paulo')::date::text closed,
 case when o.reason is null then r.received-(o.closed at time zone 'America/Sao_Paulo')::date end days,
 case when r.id is null then 'Aguardando confirmação' else 'Recebido em estoque' end logistics,
 case when o.item is null then 'Sem correspondência' when o.serial is null then 'Sem MAC'
 when linked and not complete then 'Parcial' when complete then 'Conciliado'
 when o.reason is not null then 'Revisão' else 'Pendente' end state,coalesce(o.reason,case when o.serial is null and o.item is not null then coalesce(c.status,'Aguardando leitura no HubSoft') end) reason,
 r.source->>'line' as line
 from cad_receipts r full join orders o on o.receipt=r.id left join cad_mac_checks c on c.os=o.number
)`;
const issues=`with listing as (select id,batch,source->>'cad' cad,source->>'line' line,source->>'raw' mac,
 source->>'rawDate' received,source->>'error' reason from cad_issues)`;
const allowed=["mac","cad","city","model","condition","logistics","state","number","batch","from","to","technician"];
function filters(query){
 const args=[],conditions=[];
 for(const key of allowed){
  if(!query[key]||query.issues&&!["mac","cad","batch"].includes(key))continue;
  args.push(String(query[key]).trim().slice(0,150));
  const param="$"+args.length;
  if(key==="from"||key==="to")conditions.push("received"+(key==="from"?">=":"<=")+param);
  else if(["batch","cad","logistics","state"].includes(key))conditions.push(key+"::text="+param);
  else conditions.push("position(lower("+param+") in lower("+key+"))>0");
 }
 return {args,sql:(query.issues?issues:source)+"select * from listing "+(conditions.length?"where "+conditions.join(" and "):"")+" order by id desc nulls last,mac,received"};
}
function escapeCell(value){
 const s=String(value??"").replaceAll('"','""');
 return '"'+(/^[=+@-]/.test(s.trimStart())||s.codePointAt(0)<32?"'":"")+s+'"';
}
async function list(req,res,next){
 try{
  const {args,sql}=filters(req.query);
  res.set("Cache-Control","private, no-store");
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
  const result=await db.query(`select count(*) total,count(distinct serial) distinct_macs,
  (select count(receipt) from cad_orders) matched,(select count(*) from cad_orders where receipt is null) pending,
  (select count(*) from (select number from cad_orders group by number having count(receipt) between 1 and count(*)-1) p) partial,
  (select jsonb_object_agg(cad,n) from (select cad,count(*) n from cad_receipts group by cad) c) distribution,
  (select count(*) from cad_issues) issues,
  (select max(finished) from cad_imports where status in ('Concluído','Com inconsistências')) updated
  from cad_receipts`);
  const runs=await db.query("select id,actor,filename,started,finished,status,result from cad_imports order by id desc limit 100");
  res.set("Cache-Control","private, no-store").json({...result.rows[0],runs:runs.rows});
 }catch(e){next(e);}
}
module.exports=function registerCadRoutes(router,auth,csrf,view,manage){
 router.get("/cad/summary",auth,view,summary);
 router.get("/cad",auth,view,(req,res,next)=>req.query.download||req.query.issues?manage(req,res,next):next(),list);
 router.post("/cad",auth,csrf,manage,acceptFile,upload);
};
