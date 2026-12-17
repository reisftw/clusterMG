const db=require("../db");
const labels={missing:"Sem MAC",absent:"Não localizado",near:"Divergência de MAC",alternate:"Identificador alternativo",cycle:"Ciclo ambíguo",accepted:"Conciliado por evidência"};
const select=`with pending as materialized (
 select item,number,info->>'code' code,info->>'name' client,info->>'city' city,info->>'product' model,
 info->>'tech' tech,serial,info#>>'{comparison,onu}' onu,info#>>'{osReport,phy}' phy,info#>>'{osReport,mac}' report,
 to_char(closed at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') closing,closed,
 info#>'{comparison,options}' options,info#>>'{comparison,count}' alternatives,
 case when receipt is not null then 'accepted' when info#>>'{comparison,kind}' is not null then info#>>'{comparison,kind}'
 when serial is null then 'missing' when exists(select from cad_receipts r where r.serial=o.serial) then 'cycle' else 'absent' end kind
 from counted_cad_orders o where number not like 'loja:%' and (receipt is null or info#>>'{comparison,accepted}'='true')
 and closed >= ($1::date::timestamp at time zone 'America/Sao_Paulo') and closed < (($2::date+1)::timestamp at time zone 'America/Sao_Paulo')
 and ($3='' or position(lower($3) in lower(concat_ws(' ',number,serial,info#>>'{comparison,onu}',info->>'tech',info->>'code',info->>'city',info->>'name',info#>>'{osReport,phy}',info#>>'{osReport,mac}',info#>>'{comparison,options}')))>0)
), selected as (select * from pending where case $4 when 'all' then kind<>'accepted' when 'missing' then serial is null and kind<>'accepted' when 'different' then kind in ('alternate','near') else kind=$4 end)`;
function sheet(rows){
 const X=require("xlsx");
 const book=X.utils.book_new();
 const cells=[["Situação","O.S.","Código","Cliente","Cidade","Técnico","Fechamento","Equipamento","MAC da O.S.","MAC no relatório","Phy Addr","Identificação no CAD","Modelo no CAD","Cidade no CAD","CAD","Data no CAD","Lote","Linha","Alternativas","Identificador do item","Opção","Contar item","Serial ONU"]];
 for(const r of rows){
  for(const [i,option] of (r.options?.length?r.options:[{}]).entries()){
   cells.push([labels[r.kind],r.number,r.code,r.client,r.city,r.tech,r.closing,r.model,r.serial,r.report,r.phy,option.stock,option.model,option.city,option.cad,option.day,option.batch,option.line,r.alternatives,r.item,i+1].map(v=>String(v??"")).concat(i===0?1:0,String(r.onu||"")));
  }
 }
 const ws=X.utils.aoa_to_sheet(cells);
 ws["!cols"]=[26,23,12,40,22,36,22,44,19,20,21,24,42,24,21,16,10,10,14,38,10,14,22].map(wch=>({wch}));
 ws["!autofilter"]={ref:ws["!ref"]};
 X.utils.book_append_sheet(book,ws,"Conciliação");
 return X.write(book,{type:"buffer",bookType:"xlsx",compression:true});
}
function valid(date){
 return /^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().startsWith(date);
}
async function review(req,res,next){
 const {from,to,kind="all",q="",page="1",download}=req.query;
 if(!valid(from)||!valid(to)||from>to||typeof q!=="string"||q.length>100||!/^\d{1,6}$/.test(page)||!["all","different",...Object.keys(labels)].includes(kind))return res.status(400).json({error:"Confira o período e os filtros."});
 const args=[from,to,q.trim().replace(/^([a-f0-9]{2}:){5}[a-f0-9]{2}$/i,v=>v.replaceAll(":","")),kind];
 res.set("Cache-Control","private, no-store");
 try{
  if(download){
   const result=await db.query(select+" select * from selected order by closed desc,item",args);
   return res.attachment("conciliacao-"+from+"-"+to+".xlsx").send(sheet(result.rows));
  }
  const sql=select+` select (select count(*)::int from selected) total,
   (select count(*)::int from pending where serial is null and kind<>'accepted') no_mac,
   (select jsonb_object_agg(kind,n) from (select kind,count(*)::int n from pending group by kind) counts) counts,
   (select jsonb_agg(r) from (select * from selected order by closed desc,item limit 30 offset $5) r) items`;
  res.json((await db.query(sql,[...args,Math.max(0,Number(page)-1)*30])).rows[0]);
 }catch(error){next(error);}
}
module.exports=review;
module.exports.sheet=sheet;
