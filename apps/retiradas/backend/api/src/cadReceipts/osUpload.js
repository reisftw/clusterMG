const {fork}=require("node:child_process");
const {rm}=require("node:fs/promises");
const {dirname}=require("node:path");
const db=require("../db");
const {processReport}=require("./osReport");

function parse(file){
 return new Promise((resolve,reject)=>{
  const worker=fork(require.resolve("./osReport"),[],{env:{NODE_ENV:"production"},stdio:["ignore","ignore","ignore","ipc"],execArgv:["--max-old-space-size=640"]});
  const timeout=setTimeout(()=>worker.kill(),60000);
  worker.once("error",reject);
  worker.once("exit",()=>{clearTimeout(timeout);reject(Error("Falha de leitura"));});
  worker.once("message",result=>{worker.kill();resolve(result);});
  worker.send({path:file.path,archive:/\.zip$/i.test(file.originalname)});
 });
}

module.exports=async function upload(req,res,next){
 const file=req.file;
 let client;
 try{
  const actor=req.user?.id||req.user?.email;
  if(!actor)return res.sendStatus(403);
  const report=await parse(file);
  if(report.error)return res.status(400).json({error:"Confira o relatório do HubSoft, os cabeçalhos e o formato ZIP ou XLSX."});
  client=await db.connect();
  await client.query("begin isolation level serializable");
  const result=await processReport(client,report,String(actor),req.query.confirm);
  await client.query(req.query.confirm?"commit":"rollback");
  res.json({...result,applied:Boolean(req.query.confirm)});
 }catch(error){
  if(client)await client.query("rollback").catch(()=>{});
  if(error.status===409||["40001","55P03"].includes(error.code))return res.status(409).json({error:"Base alterada ou ocupada. Gere outra prévia."});
  next(error);
 }finally{
  if(client)client.release();
  await rm(dirname(file.path),{recursive:true,force:true}).catch(()=>{});
 }
};
