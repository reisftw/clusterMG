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
  const {rows}=await db.query(base+`, by_model as (
    select i->>'product' product,i->>'technology' technology,i->>'category' category,
    sum((i->>'units')::int)::int units,count(distinct key)::int deliveries,max(closed) latest
    from matched cross join lateral jsonb_array_elements(items) i group by 1,2,3
   ) select count(*)::int as deliveries,count(*) filter(where jsonb_array_length(items)>0)::int identified,
   count(*) filter(where items is null)::int pending,max(refreshed_at) updated,
   (select jsonb_agg(by_model order by units desc,product) from by_model) items from matched`,[new Date(a),new Date(b)]);
  const data=rows[0];
  const items=data.items||[];
  const keys=items.map(r=>createHash("sha1").update(r.product).digest("hex").slice(0,20));
  const values=await db.query("select source_key,manual_category,manual_technology from patrimonial_model_values where source_key=any($1::text[])",[keys]);
  const catalog=new Map(values.rows.map(v=>[v.source_key,v]));
  res.set("Cache-Control","private, no-store");
  res.json({...data,updatedAt:data.updated,items:items.map((r,index)=>{
   const rule=catalog.get(keys[index]);
   if(r.category)return r;
   return {...r,category:rule?.manual_category||category(r.product||""),technology:rule?.manual_technology||r.technology};
  })});
 }catch(error){next(error);}
};
