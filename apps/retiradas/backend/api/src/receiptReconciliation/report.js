const db=require("../db");

// O movimento existe mesmo quando ainda nao foi possivel vincular uma O.S.
const playground=`with movements as (
 select * from receipt_custody where moved_at >= $1 and moved_at < $2
), equipment as (
 select distinct on (serial) serial,state,technology
 from movements order by serial,moved_at desc,note_id desc
), prices as (
 select k as scope_value,coalesce(max(unit_value),fallback) as price
 from (values ('AX',210),('AC',150),('FAST',105),('BRIDGE',105)) defaults(k,fallback)
 left join patrimonial_policies on active and scope_type='TECHNOLOGY' and unit_value>0 and scope_value=k
 group by k,fallback
)
select (select count(*) from movements) as movements,count(*) as equipment,
 (select count(*) from movements where rejected) as rejected,
 count(*) filter(where state='stock') as stock,sum(price) filter(where state='stock') as stock_amount,
 count(*) filter(where state='analysis') as analysis,count(*) filter(where state='review') as review,
 count(*) filter(where state='no_transfer') as untouched,count(*) filter(where state='other_transfer') as other,
 count(*)-count(price) as unpriced,sum(price) as amount
 from equipment left join prices on scope_value=technology`;

const query=`with filtered as materialized (
 select case_key,closed_at,details as d,details->>'state' as state,
 (details->>'value')::numeric as amount,coalesce(nullif(details->>'tech',''),'Sem técnico') as technician
 from receipt_cases
 where closed_at >= $1 and closed_at < $2
 and ($3='' or position(lower($3) in lower(concat_ws(' ',details->>'name',details->>'number',
 details->>'code',details->>'serial',details->>'product',details->>'tech',details->>'city')))>0)
 and ($4='' or details->>'channel'=$4)
 and ($5='' or coalesce(nullif(details->>'tech',''),'Sem técnico')=$5)
), chosen as (
 select * from filtered where $6='' or state=$6
), teams as (
 select technician,count(*) filter(where state='bag') as pending,
 count(*) filter(where state='stock') as stock,count(*) filter(where state='analysis') as analysis,
 count(*) filter(where state in ('stock','analysis','bag')) as collected,
 sum(amount) filter(where state='bag') as amount
 from filtered where d->>'channel'<>'LOJA' group by technician
)
select count(distinct d->>'orderKey') as orders,
 count(*) filter(where state='stock') as stock,
 count(*) filter(where state='analysis') as analysis,
 count(*) filter(where state='bag') as bag,
 count(*) filter(where state='review') as review,
 count(*) filter(where state='unknown') as unknown,
 count(*) filter(where state='waiting') as waiting,
 count(*) filter(where state in ('stock','analysis','bag') and amount is null) as unpriced,
 sum(amount) filter(where state='stock') as received_value,
 sum(amount) filter(where state='bag') as pending_value,
 sum(amount) filter(where state in ('stock','analysis','bag')) as collected_value,
 sum(amount) filter(where state='bag' and (d#>>'{timeline,0,at}')::timestamptz < now()-$8::int*interval '1 day') as late_value,
 avg(extract(epoch from ((d->>'received')::timestamptz-(d#>>'{timeline,0,at}')::timestamptz))/86400)
 filter(where state='stock') as days,
 (select count(*) from chosen) as total,
 (select jsonb_agg(d order by closed_at desc,case_key) from
 (select * from chosen order by closed_at desc,case_key limit 25 offset $7) page) as items,
 (select jsonb_agg(teams order by pending desc,technician) from teams) as teams,
 (select jsonb_object_agg(job,state) from receipt_runs) as jobs
 from filtered`;

module.exports=async function report(req,res,next){
 try {
  const {from,to,search="",channel="",tech="",state=""}=req.query;
  const start=Date.parse(from+"T00:00:00-03:00");
  const end=Date.parse(to+"T00:00:00-03:00")+86400000;
  if(!(start<end) || ![search,channel,tech,state].every(v=>typeof v==="string" && v.length<=256)){
   return res.status(400).json({error:"Revise os filtros e o período."});
  }
  const page=Math.min(100000,Math.max(1,Number.parseInt(req.query.page,10)||1));
  const days=Math.min(365,Math.max(1,Number.parseInt(req.query.days,10)||7));
  const official=await require("../cadReceipts/service").active();
  const statement=official?query.replace("from receipt_cases","from cad_cases")
   .replace("count(*) filter(where state='bag') as pending","count(*) filter(where state<>'stock') as pending")
   .replace(/avg\(extract[^\n]+/,"avg((d->>'days')::numeric)"):query;
  const result=await db.query(statement,[new Date(start),new Date(end),search.trim(),channel,tech,state,(page-1)*25,days]);
  if(official){
   const latest=await db.query("select max(finished) as updated from cad_imports where status in ('Concluído','Com inconsistências')");
   result.rows[0].official=true;
   result.rows[0].arrivals=(await db.query(`select count(*) total,count(distinct r.serial) macs,count(*) filter(where o.item is null) unlinked
   from cad_receipts r left join cad_orders o on o.receipt=r.id where r.received between $1 and $2`,[from,to])).rows[0];
   result.rows[0].jobs={history:{done:true},projection:{at:latest.rows[0].updated}};
  }else if(!search.trim() && !channel && !tech && !state){
   result.rows[0].playground=(await db.query(playground,[new Date(start),new Date(end)])).rows[0];
  }
  res.set("Cache-Control","private, no-store");
  return res.json(result.rows[0]);
 }catch(error){return next(error);}
};
