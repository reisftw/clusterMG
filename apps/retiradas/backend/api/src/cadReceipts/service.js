const db=require("../db");
const {fork}=require("node:child_process");
const fs=require("node:fs/promises");
const {createHash}=require("node:crypto");
const {stage,refreshOrders,reconcile}=require("./link");
async function cleanup(file){
 await fs.unlink(file).catch(()=>{});
 const dir=require("node:path").dirname(file);
 if(require("node:path").basename(dir).startsWith("revo-cad-"))await fs.rmdir(dir).catch(()=>{});
}
function parseFile(path){
 return new Promise((resolve,reject)=>{
  const child=fork(require.resolve("./parse"),[],{execArgv:["--max-old-space-size=1024"],env:{NODE_ENV:"production"},stdio:["ignore","ignore","ignore","ipc"]});
  const timer=setTimeout(()=>child.kill(),150000);
  child.once("error",reject);
  child.once("exit",()=>{clearTimeout(timer);reject(new Error("Falha de leitura"));});
  child.once("message",data=>{child.kill();if(data.error)reject(new Error("Conteúdo ou cabeçalhos inválidos"));else resolve(data);});
  child.send(path);
 });
}
async function save(client,id,data){
 await client.query("create temporary table incoming(cad text,line int,raw text,\"rawDate\" text,serial text,day date,metadata jsonb) on commit drop");
 await stage(client,"incoming",data.rows);
 const changes=await client.query(`insert into cad_issues(batch,source)
 select $1,to_jsonb(i)||jsonb_build_object('error','Alteração de dados complementares','original',r.id)
 from incoming i join cad_receipts r on i.serial=r.serial and i.day=r.received and i.cad=r.cad
 where r.source->'metadata' is distinct from i.metadata`,[id]);
 for(let i=0;i<data.issues.length;i+=1000)await client.query("insert into cad_issues(batch,source) select $1,value from jsonb_array_elements($2::jsonb)",[id,JSON.stringify(data.issues.slice(i,i+1000))]);
 const added=await client.query(`insert into cad_receipts(batch,cad,serial,received,source)
 select $1,i.cad,i.serial,i.day,to_jsonb(i) from incoming i
 on conflict(serial,received,cad) do nothing returning cad`,[id]);
 await client.query("insert into affected select distinct serial from cad_receipts where batch=$1",[id]);
 const distribution=Object.fromEntries(data.sheets.map(s=>[s,0]));
 for(const row of added.rows)distribution[row.cad]++;
 return {distribution,total:data.total,valid:data.rows.length,added:added.rowCount,existing:data.rows.length-added.rowCount,
  duplicates:data.duplicates,issues:data.issues.length+changes.rowCount,changes:changes.rowCount};
}
async function project(client,id,data){
 await client.query("begin");
 await client.query("create temporary table affected(serial text) on commit drop");
 const stats=data?await save(client,id,data):{};
 if(data)Object.assign(stats,await require("./storeContract").onImport(client));
 await refreshOrders(client);
 stats.matched=await reconcile(client,id);
 if(id){
  stats.unlinked=(await client.query("select count(*) from cad_receipts r left join cad_orders o on o.receipt=r.id where r.batch=$1 and o.item is null",[id])).rows[0].count;
  await client.query("update cad_imports set finished=clock_timestamp(),status=$2,result=$3 where id=$1",[id,stats.issues?"Com inconsistências":"Concluído",stats]);
 }
 await client.query("commit");
}
async function run(client,id,file){
 try{
  const data=await parseFile(file);
  await client.query("update cad_imports set status='Conciliando' where id=$1",[id]);
  await project(client,id,data);
 }catch(e){
  await client.query("rollback");
  console.error("[CAD]",id,e.code||e.name);
  await client.query("update cad_imports set status='Falha',finished=now(),result=$2 where id=$1",[id,{error:e.code?"Erro de persistência": "Verifique as cinco abas, os cabeçalhos e o formato XLSX."}]);
 }finally{
  await unlock(client);
  await cleanup(file);
 }
}
async function lock(){
 const client=await db.connect();
 try{
  if((await client.query("select pg_try_advisory_lock(12640150) as ok")).rows[0].ok)return client;
  client.release();
  return null;
 }catch(error){client.release(error);throw error;}
}
async function unlock(client){
 try{await client.query("select pg_advisory_unlock(12640150)");}
 catch(error){client.release(error);return;}
 client.release();
}
async function upload(req,res,next){
 const file=req.file;
 if(!file)return res.status(400).json({error:"Selecione o XLSX."});
 let client,started=false;
 try{
  client=await lock();
  if(!client)return res.status(409).json({error:"Processamento em andamento. Tente novamente em instantes."});
  const actor=req.user?.id||req.user?.email;
  if(!actor)return res.sendStatus(403);
  const digest=createHash("sha256").update(await fs.readFile(file.path)).digest("hex");
  await client.query("update cad_imports set status='Interrompido',finished=now() where finished is null");
  const prev=await client.query("select result from cad_imports where digest=$1 and status in ('Concluído','Com inconsistências') order by id desc limit 1",[digest]);
  const same=prev.rowCount>0;
  const stats=same?{...prev.rows[0].result,existing:prev.rows[0].result.valid,added:0,distribution:{},matched:0,changes:0,issues:0,unlinked:0}:{};
  const {rows}=await client.query(`insert into cad_imports(actor,filename,digest,status,finished,result)
  values($1,$2,$3,$4,case when $5 then now() end,$6) returning id`,[actor,file.originalname.slice(0,200),digest,same?"Já importado":"Lendo planilha",same,stats]);
  if(!same){
   started=true;
   run(client,rows[0].id,file.path).catch(e=>console.error("[CAD]",e.code||e.name));
  }
  res.status(same?200:202).json(rows[0]);
 }catch(error){next(error);}
 finally{if(!started){if(client){await unlock(client);}
 await cleanup(file.path);}}
}
async function active(){
 return (await db.query("select exists(select from cad_imports where status in ('Concluído','Com inconsistências')) as ok")).rows[0].ok;
}
async function refresh(){
 const client=await lock();
 if(!client)return;
 try{await project(client,null,null);}
 catch(error){await client.query("rollback");throw error;}
 finally{await unlock(client);}
}
module.exports={active,refresh,upload,save};
