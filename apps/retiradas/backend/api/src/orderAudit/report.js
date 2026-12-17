const db={query:(...args)=>require("../db").query(...args)};
const {classify,read}=require("./evidence");
const sql=`with orders as materialized (
 select s.os_number as number,s.os_id::text source_id,s.closed_at,
 to_char(s.closed_at at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') as closing,
 s.raw_snapshot#>>'{rawExcerpt,cliente_nome}' client,s.raw_snapshot#>>'{rawExcerpt,codigo_cliente}' code,
 s.city_name city,coalesce(nullif(trim(s.technician_name),''),'Sem técnico informado') tech,
 a.evidence,a.failed,a.checked
 from equipment_recovery_snapshots s left join service_order_audit a on a.number=s.os_number and a.closed=s.closed_at and a.source_id=s.os_id::text
 where s.os_number<>'' and s.closed_at<=now() and s.closed_at>=($1::date::timestamp at time zone 'America/Sao_Paulo')
 and s.closed_at<(($2::date+1)::timestamp at time zone 'America/Sao_Paulo')
), movements as (
 select m.os_numero,jsonb_agg(jsonb_build_object('id',m.movimento_estoque_id::text,'product',m.produto_nome,'serial',m.serie,'date',m.emitido_em)) moves
 from movimentacoes_estoque m join orders o on o.number=m.os_numero
 where m.tipo_operacao='DEVOLUÇÃO DE COMODATO' group by 1
), receipts as (
 select c.number,bool_and(r.id is not null and r.serial=c.serial and c.serial is not null) exact,
 string_agg(distinct c.serial,', ') macs
 from cad_orders c join orders o using(number) left join cad_receipts r on r.id=c.receipt group by 1
)
select o.*,coalesce(m.moves,'[]') moves,coalesce(r.exact,false) exact,r.macs from orders o
 left join movements m on m.os_numero=o.number left join receipts r using(number) order by o.closed_at desc,o.number`;
function summarize(rows,query){
 const ranking=new Map(),items=[];
 const counts={total:0,ok:0,issue:0,waiting:0,error:0};
 const search=String(query.q||"").trim().toLowerCase();
 for(const row of rows){
  if(search&&![row.number,row.code,row.client,row.city,row.macs].some(x=>String(x||"").toLowerCase().includes(search)))continue;
  const status=classify(row);
  let level="issue";
  if(row.failed)level="error";
  else if(!row.evidence||status==="Foto em verificação")level="waiting";
  else if(status==="Evidência suficiente")level="ok";
  if(!ranking.has(row.tech))ranking.set(row.tech,{tech:row.tech,total:0,ok:0,issue:0,waiting:0,error:0});
  const tech=ranking.get(row.tech);
  tech.total++;tech[level]++;
  if(query.tech&&row.tech!==query.tech)continue;
  counts.total++;counts[level]++;
  if(!query.level||level===query.level)items.push({...row,evidence:row.evidence?{...row.evidence,hashes:undefined}:null,status,level});
 }
 return {counts,items,ranking:[...ranking.values()].sort((a,b)=>b.issue-a.issue||b.total-a.total||a.tech.localeCompare(b.tech))};
}
function workbook({items,ranking},selected){
 const X=require("xlsx"),book=X.utils.book_new();
 function append(name,headers,rows){
  const sheet=X.utils.aoa_to_sheet([headers,...rows]);
  sheet["!autofilter"]={ref:sheet["!ref"]};
  sheet["!cols"]=headers.map(h=>({wch:h==="Relato"||h==="Movimentos"?60:24}));
  X.utils.book_append_sheet(book,sheet,name);
 }
 append("Ordens",["O.S.","Fechamento","Técnico","Código","Cliente","Cidade","Resultado","Relato","Fotos","Anexos","Assinatura","MAC","CAD exato completo","Movimentos","Consultada em (UTC)","Comparar fotos entre O.S."],
 items.map(r=>[String(r.number),r.closing,r.tech,String(r.code||""),r.client,r.city,r.status,r.evidence?.text,r.evidence?.photos,r.evidence?.attachments,r.evidence?yes(r.evidence.signed):"",r.macs,yes(r.exact),r.moves.map(m=>[m.id,m.product,m.serial,m.date].join(" ")).join("; ").slice(0,32000),r.checked?.toISOString(),(r.conflicts||[]).map(c=>"Foto "+c.photo+" / O.S. "+c.other+" foto "+c.otherPhoto).join("; ")]));
 append("Por técnico",["Técnico","Fechadas","Verificadas","Revisar","Evidência suficiente","Na fila","Falha de consulta","% suficiente do total"],ranking.filter(t=>!selected||t.tech===selected).map(t=>[t.tech,t.total,t.ok+t.issue,t.issue,t.ok,t.waiting,t.error,Math.round(10000*t.ok/t.total)/100]));
 return X.write(book,{type:"buffer",bookType:"xlsx",compression:true});
}
const yes=v=>v?"Sim":"Não";
const valid=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v);
async function report(req,res,next){
 const {from,to,page="1",download}=req.query;
 res.set("Cache-Control","private, no-store");
 if(!valid(from)||!valid(to)||from>to||!/^\d{1,6}$/.test(page)||+page<1)return res.status(400).json({error:"Confira o período e a página."});
 try{
  const {rows}=await db.query(sql,[from,to]);
  await require("./photos").compare(db,rows);
  const result=summarize(rows,req.query);
  if(download)return res.attachment("auditoria-"+from+"-"+to+".xlsx").send(workbook(result,req.query.tech));
  const start=(page-1)*30;
  res.json({...result,total:result.items.length,items:result.items.slice(start,start+30)});
 }catch(e){next(e);}
}
async function photos(req,res,next){
 res.set("Cache-Control","private, no-store");
 try{
  const row=(await db.query("select os_number as number,os_id::text source_id from equipment_recovery_snapshots where os_number=$1 and closed_at<=now()",[req.query.number])).rows[0];
  if(!row)return res.sendStatus(404);
  const {images}=await read(row,require("../hubsoftSyncProfiles").requestHubsoft);
  const urls=images.map(f=>/^https:\/\/hubsoft-erp-customer-content\.s3\.sa-east-1\.amazonaws\.com\//.test(f.link)?f.link:null);
  res.json({urls});
 }catch(e){if(e.code?.length===5)return next(e);res.status(502).json({error:"Não foi possível consultar os anexos no HubSoft."});}
}
module.exports={report,photos,summarize,workbook,sql};
