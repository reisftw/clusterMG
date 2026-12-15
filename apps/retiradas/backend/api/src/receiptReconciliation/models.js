const db=require("../db");
const {sources}=require("./deliveryModels");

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
  const {rows}=await db.query(`with deliveries as (${sources}), matched as (
    select d.key,d.closed,m.record->'items' items,c.refreshed_at
    from deliveries d left join delivery_models_daily c on c.day=(d.closed at time zone 'America/Sao_Paulo')::date
    left join lateral jsonb_array_elements(c.records) m(record) on m.record->>'key'=d.key
   ), by_model as (
    select i->>'product' product,i->>'technology' technology,sum((i->>'units')::int)::int units,
    count(distinct key)::int deliveries,max(closed) latest
    from matched cross join lateral jsonb_array_elements(items) i group by 1,2
   ) select count(*)::int as deliveries,count(*) filter(where jsonb_array_length(items)>0)::int identified,
   count(*) filter(where items is null)::int pending,max(refreshed_at) updated,
   (select jsonb_agg(by_model order by units desc,product) from by_model) items from matched`,[new Date(a),new Date(b)]);
  const data=rows[0];
  res.set("Cache-Control","private, no-store");
  res.json({...data,updatedAt:data.updated,items:(data.items||[]).map(r=>({...r,category:category(r.product||"")}))});
 }catch(error){next(error);}
};
