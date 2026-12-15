const db=require("../db");
const {sources}=require("./deliveryModels");
const categories=["ONT","ONU","ROTEADOR","CÂMERA","SWITCH","UNIFI","MODEM","OUTRO"];
const technologies=["AX","AC","FAST","BRIDGE","OUTRA","NAO_IDENTIFICADO"];

const base=`with deliveries as (${sources}), cached as materialized (
 select r->>'key' k,r,day,refreshed_at from delivery_models_daily
 cross join lateral jsonb_array_elements(records) r
 where day between ($1::timestamptz at time zone 'America/Sao_Paulo')::date and (($2::timestamptz-interval '1 second') at time zone 'America/Sao_Paulo')::date
), regions as (
 select translate(upper(trim(rc.nome)),'ÁÀÃÂÉÊÍÓÔÕÚÇ','AAAAEEIOOOUC') citykey,min(r.nome) regional
 from regional_cidades rc join regionais r on r.id=rc.regional_id where r.ativo
 group by 1 having count(distinct r.id)=1
), matched as (
 select d.*,coalesce(g.regional,'Regional a verificar') regional,c.refreshed_at,coalesce(m.id,0)::text as revision,
 case when jsonb_array_length(m.items)>0 then m.items
 when c.r->>'retry'='true' then null
 when jsonb_array_length(c.r->'items')>0 then c.r->'items'
 else coalesce(v.contract->'items',c.r->'items') end items,
 case when coalesce(jsonb_array_length(m.items),0)=0 and jsonb_array_length(c.r->'items')=0
 and jsonb_array_length(v.contract->'items')>0 then v.contract->>'source' end inferred,
 coalesce(jsonb_array_length(m.items)>0,false) as manual,
 case when c.r->>'retry'='true' then 'Erro de consulta. Nova tentativa programada.' when c.k is null then 'Aguardando consulta'
 when c.r->>'reason' is not null then c.r->>'reason'
 when c.r->>'matched'='true' then 'Saída sem aparelho reconhecido'
 when c.r->>'ambiguous'='true' then 'Mais de uma entrega possível'
 when d.client is null or d.code is null then 'Cadastro incompleto'
 else 'Sem retirada vinculada' end reason
 from deliveries d left join regions g on g.citykey=translate(upper(trim(d.city)),'ÁÀÃÂÉÊÍÓÔÕÚÇ','AAAAEEIOOOUC')
 left join cached c on c.k=d.key and c.day=(d.closed at time zone 'America/Sao_Paulo')::date
 left join lateral (select c.r->'contract' as contract
 where c.r#>>'{contract,code}'=d.code and c.r#>>'{contract,client}'=d.client
 and c.r#>>'{contract,service}'=d.service) v on true
 left join lateral (select id,items from delivery_classifications
 where delivery_key=d.key and client_code=d.code order by id desc limit 1) m on true
)`;
function period(from,to){
 const start=Date.parse(from+"T00:00:00-03:00");
 const end=Date.parse(to+"T00:00:00-03:00")+86400000;
 if(!(start>=Date.parse("2026-01-01T03:00Z")&&end>start&&end-start<=366*86400000))return null;
 return [new Date(start),new Date(end)];
}
async function list(req,res,next){
 try{
  const {from,to,search="",mode="missing",page}=req.query;
  const dates=period(from,to);
  if(!dates)return res.status(400).json({error:"Período inválido."});
  const offset=Math.max(0,(Number.parseInt(page,10)||1)-1)*20;
  const {rows}=await db.query(base+`
   select key,name,code,closed,city,reason,inferred,items,revision,count(*) over()::int as total from matched
   where case $3::text when 'contract' then inferred is not null when 'manual' then manual when 'pending' then items is null else jsonb_array_length(items)=0 end
   and ($6::text='' or regional=$6) and position(lower($4) in lower(concat_ws(' ',key,name,code,city)))>0
   order by closed desc,key limit 20 offset $5`,[...dates,mode,String(search).slice(0,150),offset,String(req.query.region||"")]);
  res.set("Cache-Control","private, no-store");
  res.json({rows,total:rows[0]?.total||0,categories,technologies});
 }catch(error){next(error);}
}
function clean(item){
 if(!categories.includes(item?.category)||!technologies.includes(item.technology))return null;
 if(!Number.isInteger(item.units)||item.units<1||item.units>100)return null;
 const product=String(item.product||"").trim()||item.category+" · modelo não informado";
 if(product.length>180)return null;
 return {category:item.category,technology:item.technology,units:item.units,product};
}
async function save(req,res,next){
 const {key,code,closed,revision,items}=req.body||{};
 const actor=req.user?.uid||req.user?.id||req.user?.email;
 if(!actor)return res.status(403).json({error:"Operador não identificado."});
 if(!code||!key||!Number.isFinite(Date.parse(closed))||!Array.isArray(items)||items.length>30||!items.every(clean))return res.status(400).json({error:"Revise a entrega e os equipamentos."});
 const t=Date.parse(closed);
 const client=await db.connect().catch(next);
 if(!client)return;
 try{
  await client.query("begin");
  await client.query("select pg_advisory_xact_lock(hashtext($1))",["delivery:"+key]);
  const result=await client.query(base+`
   insert into delivery_classifications(delivery_key,client_code,items,operator_id)
   select key,code,$6::jsonb,$7 from matched where key=$3 and code=$4 and revision=$5
   and (manual or inferred is not null or jsonb_array_length(items)=0)`,
   [new Date(t-1000),new Date(t+1000),key,code,String(revision),JSON.stringify(items.map(clean)),actor]);
  await client.query("commit");
  if(!result.rowCount)return res.status(409).json({error:"Entrega alterada. Atualize a lista antes de salvar."});
  res.json({ok:true});
 }catch(error){await client.query("rollback");next(error);}
 finally{client.release();}
}
module.exports={list,save,base,period,clean};
