const db=require("../db");
const {requestSempreRaw}=require("../sempreIntegration");
const {parseNote,reconcile,serialKey,custody}=require("./match");
const start=Date.parse("2026-01-01T03:00:00Z");
const day=86400000;
const halfHour=1800000;
const iso=time=>new Date(time).toISOString();

async function checkpoint(job,state) {
 await db.query(`insert into receipt_runs(job,state) values($1,$2)
 on conflict(job) do update set state=excluded.state,touched_at=now()`,[job,state]);
}

async function read(job) {
 return (await db.query("select state from receipt_runs where job=$1",[job])).rows[0]?.state;
}

async function pageOfNotes(begin,end,page,field) {
 const params=new URLSearchParams({limit:"500",page:String(page),"filter.tipo_operacao.id":"$in:4,6,7",sortBy:"id:ASC"});
 // O Playground interpreta os limites em hora local e pode devolver o dia inteiro.
 params.append("filter."+field,"$gte:"+iso(begin-4*3600000));
 params.append("filter."+field,"$lt:"+iso(end+4*3600000));
 const result=await requestSempreRaw("/nota?"+params,{timeoutMs:90000});
 if(!Array.isArray(result?.data) || !Number.isInteger(result.meta?.totalPages) ||
 Number(result.meta.currentPage)!==page || (!result.data.length && result.meta.totalItems>0)) throw new Error("Página incompleta");
 const rows=result.data.filter(note=>{
  const stamp=Date.parse(note[field]);
  if(!Number.isFinite(stamp) || stamp<begin-day || stamp>end+day) throw new Error("Filtro de datas inválido");
  return stamp>=begin && stamp<end;
 }).map(note=>{
  return {id:note.id,created:note.criado_em,entries:parseNote(note),updated:note.atualizado_em};
 });
 await db.query(`insert into receipt_notes(note_id,created_at,entries)
 select id,created,entries from jsonb_to_recordset($1::jsonb) as x(id bigint,created timestamptz,entries jsonb)
 on conflict(note_id) do update set entries=excluded.entries where receipt_notes.entries is distinct from excluded.entries`,
 [JSON.stringify(rows)]);
 return Math.max(1,result.meta.totalPages);
}

const sources=`with cases as (
 select 'os:'||os_number as key,os_number as number,closed_at as closed,
 raw_snapshot#>>'{rawExcerpt,cliente_nome}' as name,raw_snapshot#>>'{rawExcerpt,codigo_cliente}' as code,
 technician_name as tech,city_name as city,production_channel as channel
 from equipment_recovery_snapshots where closed_at >= $1 and closed_at <= now() and os_number<>''
 union all
 (select distinct on (hubsoft_number) 'loja:'||hubsoft_number,hubsoft_number,source_date,
 raw_excerpt->>'cliente_nome',raw_excerpt->>'codigo_cliente',null,source_city,'LOJA'
 from hubsoft_sync_records where active and profile in ('LOJA','META_AUDIT_STORE')
 and source_status='RESOLVIDO' and source_type='ENTREGA DE EQUIPAMENTO EM LOJA'
 and hubsoft_number<>'' and source_date >= $1 and source_date<=now() order by hubsoft_number,updated_at desc)
 )
 select c.*,a.serials from cases c left join (
 select client_code,array_agg(upper(regexp_replace(mac,'[^a-zA-Z0-9]','','g'))) serials
 from store_deliveries d join store_delivery_items i on d.id=i.delivery_id where d.confirmed_at is not null
 group by client_code) a on a.client_code=c.code`;

async function project() {
 const orders=(await db.query(sources,[iso(start)])).rows;
 if(!orders.length) throw new Error("Base indisponível");
 const links=(await db.query("select nota_id as note, serie,os_numero as number from movimentacoes_estoque where os_numero<>'' and nota_id not in ('0','')")).rows;
 for(const link of links) link.serial=serialKey(link.serie);
 const prices={};
 for(const rule of (await db.query("select scope_value,unit_value from patrimonial_policies where active and scope_type='TECHNOLOGY'")).rows) prices[rule.scope_value]=Number(rule.unit_value);
 const events=[];
 let cursor=0;
 for(;;) {
  const batch=(await db.query("select note_id,entries from receipt_notes where note_id>$1 order by note_id limit 2500",[cursor])).rows;
  if(!batch.length) break;
  for(const row of batch) events.push(...row.entries);
  cursor=batch.at(-1).note_id;
 }
 events.sort((a,b)=>a.at.localeCompare(b.at)||Number(a.id)-Number(b.id));
 const cases=reconcile(orders,events,links,prices);
 const receipts=custody(events,orders);
 const client=await db.connect();
 try {
  await client.query("begin");
  await client.query("create temporary table next_custody (like receipt_custody) on commit drop");
  for(let i=0;i<receipts.length;i+=1000) {
   await client.query("insert into next_custody select * from jsonb_populate_recordset(null::receipt_custody,$1::jsonb)",[JSON.stringify(receipts.slice(i,i+1000))]);
  }
  await client.query(`insert into receipt_custody as c select * from next_custody on conflict(note_id,serial)
   do update set state=excluded.state, received_at=excluded.received_at, product=excluded.product,moved_at=excluded.moved_at,rejected=excluded.rejected,
   technology=excluded.technology
   where c.* is distinct from excluded.*`);
  await client.query("delete from receipt_custody c where not exists(select 1 from next_custody n where n.note_id=c.note_id and n.serial=c.serial)");
  await client.query("create temporary table next_receipts (like receipt_cases) on commit drop");
  for(let i=0;i<cases.length;i+=750) {
   await client.query(`insert into next_receipts select x->>'key',(x->>'closed')::timestamptz,x-'serials'-'found'
    from jsonb_array_elements($1::jsonb) x`,[JSON.stringify(cases.slice(i,i+750))]);
  }
  await client.query(`insert into receipt_cases select * from next_receipts on conflict(case_key)
   do update set details=excluded.details,closed_at=excluded.closed_at where receipt_cases.details is distinct from excluded.details`);
  await client.query("delete from receipt_cases c where not exists (select 1 from next_receipts n where n.case_key=c.case_key)");
  await client.query("commit");
 }catch(error){
  await client.query("rollback");
  throw error;
 }finally{client.release();}
 await checkpoint("projection",{at:Date.now(),count:cases.length});
}

async function history() {
 let state=await read("history");
 if(state?.windowVersion!==3) state={end:Date.now(),page:1,windowVersion:3};
 while(state.end>start) {
  const begin=Math.max(start,state.end-7*day);
  const pages=await pageOfNotes(begin,state.end,state.page,"criado_em");
  state=state.page>=pages ? {end:begin,page:1,windowVersion:3} : {...state,page:state.page+1,pages};
  await checkpoint("history",state);
  await new Promise(resolve=>setTimeout(resolve,350));
 }
 if(!state.done){
  if(!await locked("projection",project)) return;
  await checkpoint("history",{...state,done:true});
 }
}

async function recent() {
 const previous=await read("recent");
 if(previous?.models && previous.at>Date.now()-halfHour) return;
 const end=Date.now();
 const begin=(previous?.at || end-day)-2*halfHour;
 let pages=1;
 for(let page=1;page<=pages;page++) pages=await pageOfNotes(begin,end,page,"criado_em");
 if(!await locked("projection",project)) return;
 await checkpoint("recent",{at:end,custody:true,models:true});
}

const running=new Set();
async function locked(job,execute) {
 if(running.has(job)) return false;
 running.add(job);
 let client;
 try{
  client=await db.connect();
  const {rows}=await client.query("select pg_try_advisory_lock(hashtext($1)) as ok",["receipt:"+job]);
  if(!rows[0].ok) return false;
  try{
   await require("../metrics").observeOperation({kind:"job",name:"receipt_reconciliation",stage:job},execute);
   return true;
  }
  finally{await client.query("select pg_advisory_unlock(hashtext($1))",["receipt:"+job]);}
 } finally {client?.release();running.delete(job);}
}
function startWorker() {
 let previous=0;
 async function tick(){
  void locked("order-audit",()=>require("../orderAudit/evidence").collect(db,require("../hubsoftSyncProfiles").requestHubsoft))
   .catch(e=>console.error("[order-audit]",e.code||e.name));
  const cad=require("../cadReceipts/service");
  if(await cad.active()){
   void locked("cad-review",()=>require("../cadReceipts/verified").reviewNext(db,require("../hubsoftSyncProfiles").requestHubsoft))
    .catch(e=>console.error("[CAD] Revisão de movimento",e.code||e.name));
   void locked("cad-exits",()=>require("../cadReceipts/exits").scan(db,require("../hubsoftSyncProfiles").requestHubsoft))
    .catch(e=>console.error("[CAD] Saídas",e.code||e.name));
   void locked("cad-macs",()=>require("../cadReceipts/discover").discover(db,require("../hubsoftSyncProfiles").requestHubsoft)).catch(e=>console.error("[CAD] MAC",e.code||e.name));
   if(Date.now()-previous>=halfHour && await locked("cad",cad.refresh))previous=Date.now();
   return;
  }
  for(const [job,handler] of Object.entries({recent,history})){
   locked(job,handler).catch(error=>console.error("[receipt]",job,error.code || error.name,error.statusCode,error.stack?.split("\n")[1]?.trim()));
  }
 }
 const check=()=>tick().catch(e=>console.error("[CAD]",e.code||e.name));
 const timer=setInterval(check,60000);
 timer.unref();
 setTimeout(check,12000).unref();
 return timer;
}
module.exports={startWorker};
