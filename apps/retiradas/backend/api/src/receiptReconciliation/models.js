const db=require("../db");
const {base}=require("./resolveModels");
const {createHash}=require("node:crypto");

function category(product){
 const name=product.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase();
 const categories=[
  [/\b(CAMERAS?|WEBCAM)\b/,"Câmeras"],[/\bONT\b/,"ONT"],[/\bONU\b/,"ONU"],
  [/\b(ROTEADOR|ROUTER)\b/,"Roteadores"],[/\bSWITCH\b/,"Switches"],
  [/\b(UNIFI|ACCESS POINT|MESH|REPETIDOR)\b/,"Rede Wi-Fi"],[/\bMODEM\b/,"Modems"]
 ];
 return categories.find(([pattern])=>pattern.test(name))?.[1] || "Outros";
}

module.exports=async function models(req,res,next){
 try{
  const {from,to}=req.query;
  const a=Date.parse(from+"T00:00:00-03:00");
  const b=Date.parse(to+"T00:00:00-03:00")+86400000;
  if(!(a>=Date.parse("2026-01-01T03:00Z") && b>a && b-a<=366*86400000)) return res.status(400).json({error:"Selecione até 366 dias."});
  const {rows}=await db.query(base+`, scoped as (select * from matched where $3::text='' or regional=$3),
   totals as (select regional,count(*)::int deliveries,
   sum(coalesce((select sum((i->>'units')::int) from jsonb_array_elements(items) i),0))::int units from matched group by regional),
   by_model as (
    select i->>'product' product,i->>'technology' technology,i->>'category' category,
    sum((i->>'units')::int)::int units,count(distinct key)::int deliveries,max(closed) latest
    from scoped cross join lateral jsonb_array_elements(items) i group by 1,2,3
   ) select count(*)::int as deliveries,count(*) filter(where inferred is not null)::int inferred,count(*) filter(where jsonb_array_length(items)>0)::int identified,
   count(*) filter(where reason='Contrato sem produtos vinculados' and jsonb_array_length(items)=0)::int empty_contracts,
   count(*) filter(where reason='Produtos vinculados sem modelo reconhecido' and jsonb_array_length(items)=0)::int unknown_products,
   count(*) filter(where items is null)::int pending,max(refreshed_at) updated,
   (select jsonb_agg(by_model order by units desc,product) from by_model) items,(select jsonb_agg(totals order by units desc) from totals) regions from scoped`,[new Date(a),new Date(b),String(req.query.region||"")]);
  const data=rows[0];
  const items=data.items||[];
  const keys=items.map(r=>createHash("sha1").update(r.product).digest("hex").slice(0,20));
  const values=await db.query("select source_key,manual_category,manual_technology from patrimonial_model_values where source_key=any($1::text[])",[keys]);
  const catalog=new Map(values.rows.map(v=>[v.source_key,v]));
  res.set("Cache-Control","private, no-store");
  const classified=items.map((r,index)=>{
   const rule=catalog.get(keys[index]);
   if(r.category)return r;
   return {...r,category:rule?.manual_category||category(r.product||""),technology:rule?.manual_technology||r.technology};
  });
  if(req.query.type){
   const subset=classified.filter(r=>r.category===req.query.type);
   const page=Math.max(1,Number.parseInt(req.query.page,10)||1);
   const details=await db.query(base+`
    select key,code,name,city,regional,closed,inferred,manual,ordinality,i->>'movement' movement,i->>'movementType' as "movementType",i->>'product' product,(i->>'units')::int units,count(*) over()::int total
    from matched cross join lateral jsonb_array_elements(items) with ordinality as item(i,ordinality)
    where ($3::text='' or regional=$3) and exists(select from jsonb_to_recordset($4::jsonb) f(product text,category text,technology text)
    where f.product=i->>'product' and f.category is not distinct from (i->>'category') and f.technology is not distinct from (i->>'technology'))
    order by closed desc,key,product,ordinality limit 25 offset $5`,[new Date(a),new Date(b),String(req.query.region||""),JSON.stringify(items.filter((_,i)=>subset.includes(classified[i]))),(page-1)*25]);
   return res.json({rows:details.rows,total:details.rows[0]?.total||0});
  }
  res.json({...data,updatedAt:data.updated,items:classified});
 }catch(error){next(error);}
};
