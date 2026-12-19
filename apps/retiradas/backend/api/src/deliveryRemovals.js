const monthNames="Janeiro Fevereiro Marco Abril Maio Junho Julho Agosto Setembro Outubro Novembro Dezembro".split(" ");
const searchSql=`select s.os_number as number,s.closed_at,s.production_channel as channel,s.technician_name as technician,s.city_name as city,
 s.raw_snapshot#>>'{rawExcerpt,codigo_cliente}' as client_code,s.raw_snapshot#>>'{rawExcerpt,cliente_nome}' as client_name,
 (s.closed_at at time zone 'America/Sao_Paulo')::date::text as day,
 coalesce(last.removed,false) removed,coalesce(last.id,0)::text version
 from equipment_recovery_snapshots s
 left join lateral (select id,removed from delivery_removal_events e where e.number=s.os_number order by id desc limit 1) last on true
 where s.closed_at<=now() and s.os_number<>''`;
async function serialize(db,task){
 const c=await db.connect();
 try{
  await c.query("select pg_advisory_lock(12640157)");
  try{return await task(c);}
  finally{await c.query("select pg_advisory_unlock(12640157)");}
 }finally{c.release();}
}
function deny(message,status=409){throw Object.assign(new Error(message),{publicStatus:status});}
function validate(body){
 const {number,removed,version,reason}=body||{};
 if(typeof number!=="string"||!/^\d{1,30}$/.test(number)||typeof removed!=="boolean"||typeof version!=="string"||!/^\d+$/.test(version))deny("Selecione uma O.S. válida.",400);
 if(typeof reason!=="string"||reason.trim().length<5||reason.trim().length>500)deny("Informe um motivo de 5 a 500 caracteres.",400);
 return {number,removed,version,reason:reason.trim()};
}
function totals(doc,index){
 const combined=doc?.onnetSempre;
 const day=combined?.rawDays?.[index];
 if(!day||day.dia!=index+1||!Number.isInteger(+day.totalDia)||!Number.isInteger(+combined.totalOS))deny("Totais indisponíveis para esta data.");
 return {day:+day.totalDia,month:+combined.totalOS,store:+day.loja||0};
}
function checkDelta(before,after,removed){
 const delta=removed?-1:1;
 if(after.day!==before.day+delta||after.month!==before.month+delta||before.store!==after.store||after.day<0||after.month<0)
  deny("Os números do dia não conferem com a base. Nada foi alterado.");
}
async function apply(c,input,user){
 const {number,removed,reason,version}=validate(input);
 const row=(await c.query(searchSql+" and s.os_number=$1",[number])).rows[0];
 if(!row||row.version!==version||row.removed===removed)deny("O fechamento foi atualizado. Pesquise novamente.");
 const [year,month,day]=row.day.split("-").map(Number);
 const path=require("./monthlyDocuments").path("metas",monthNames[month-1],year);
 const docs=new Map();
 const store={
  async getDocument(key){return (await c.query("select data from app_documents where path=$1 for update",[key])).rows[0];},
  async upsertDocument(record){docs.set(record.path,record);}
 };
 const doc=(await store.getDocument(path))?.data;
 const before=totals(doc,day-1);
 const records=(await c.query(`select distinct on (hubsoft_number) * from hubsoft_sync_records
  where active and source_status='finalizado' and profile in ('META_D0','META_D_MINUS_ONE','META_AUDIT_DAILY')
  and source_date>=($1::date::timestamp at time zone 'America/Sao_Paulo')
  and source_date<(($1::date+1)::timestamp at time zone 'America/Sao_Paulo')
  order by hubsoft_number,updated_at desc,id desc`,[row.day])).rows;
 if(!records.some(r=>r.hubsoft_number===number&&String(r.raw_excerpt.codigo_cliente)===row.client_code))
  deny("Não foi possível confirmar o cliente e a O.S. na base de fechamentos.");
 const actor=user.uid||user.id;
 if(!actor)deny("Usuário não identificado.",403);
 const delta=removed?-1:1;
 const event=(await c.query(`insert into delivery_removal_events(number,removed,reason,actor_id,actor_name,client_code,client_name,closed_at,channel,city,before_day,after_day,before_month,after_month)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *`,
 [number,removed,reason,actor,user.displayName||user.name||user.nome||user.email||actor,row.client_code,row.client_name||"",row.closed_at,row.channel||"",row.city||"",before.day,before.day+delta,before.month,before.month+delta])).rows[0];
 await require("./operationalImports").applyHubsoftDay({profile:"META_D0",date:row.day,records,user,quiet:true,reader:c,store,adjustment:true});
 const after=totals(docs.get(path)?.data,day-1);
 checkDelta(before,after,removed);
 for(const record of docs.values()){
  await c.query(`insert into app_documents(path,collection_path,document_id,parent_path,data) values($1,$2,$3,$4,$5)
   on conflict(path) do update set data=excluded.data`,[record.path,record.collectionPath,record.documentId,record.parentPath||null,record.data]);
 }
 return {event,docs};
}
async function adjust(input,user){
 return serialize(require("./db"),async c=>{
  await c.query("begin isolation level repeatable read");
  let result;
  try{result=await apply(c,input,user);await c.query("commit");}
  catch(error){await c.query("rollback");throw error;}
  try{
   for(const record of result.docs.values())require("./documents").notifyCommitted(record);
   await require("./operationalImports").refreshDashboardSnapshot();
  }catch(error){
   console.error("[delivery-removal] snapshot",error.code||error.name);
   return {...result.event,refreshPending:true};
  }
  return result.event;
 });
}
function listing(query){
 const q=String(query.q||"").trim().slice(0,100);
 const history=query.history==="1";
 const page=Math.min(100000,Math.max(1,Number.parseInt(query.page,10)||1));
 if(!history&&q.length<2)deny("Informe pelo menos dois caracteres.",400);
 const values=[q];
 let sql=searchSql;
 if(history){
  const month=query.month??new Date().toLocaleDateString("sv-SE",{timeZone:"America/Sao_Paulo"}).slice(0,7);
  if(typeof month!=="string"||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))deny("Informe um mês válido.",400);
  values.push(month+"-01");
  sql=`select id,number,client_code,client_name,city,closed_at,created_at,removed,actor_name,reason,
   before_day,after_day,before_month,after_month from delivery_removal_events
   where created_at>=($2::date::timestamp at time zone 'America/Sao_Paulo')
   and created_at<(($2::date+interval '1 month') at time zone 'America/Sao_Paulo')`;
 }
 const all=history&&query.report==="1";
 const limit=all?"":" limit 20 offset $"+values.push((page-1)*20);
 return {text:`select *,count(*) over()::int as total from (${sql}) list
  where $1='' or number=$1 or client_code=$1 or position(lower($1) in lower(client_name))>0
  order by ${history?"created_at desc,id desc":"closed_at desc,number"}${limit}`,values};
}
function router(auth,manage,csrf){
 const routes=require("express").Router();
 routes.use(auth,manage);
 routes.get("/",async(req,res,next)=>{
  try{
   const {text,values}=listing(req.query);
   const result=await require("./db").query(text,values);
   res.set("Cache-Control","private, no-store").json({items:result.rows,total:result.rows[0]?.total||0});
  }catch(err){
   if(err.publicStatus)return res.status(err.publicStatus).json({error:err.message});
   next(err);
  }
 });
 routes.post("/",csrf,async(req,res,next)=>{
  try{res.json(await adjust(req.body,req.user));}
  catch(err){
   if(err.publicStatus)return res.status(err.publicStatus).json({error:err.message});
   next(err);
  }
 });
 return routes;
}
module.exports={serialize,adjust,apply,router,validate,checkDelta,totals,searchSql,listing};
