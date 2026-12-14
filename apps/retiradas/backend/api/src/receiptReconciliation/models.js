const db=require("../db");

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
  const {rows}=await db.query(`with ranked as (
    select product,technology,state,moved_at,serial,row_number() over(partition by serial order by moved_at desc,note_id desc) as position
    from receipt_custody where moved_at >= $1 and moved_at < $2
   ) select product,technology,count(*)::int as movements,count(*) filter(where position=1)::int as units,
   count(*) filter(where position=1 and state='stock')::int as stock,
   max(moved_at) as latest from ranked group by product,technology order by units desc,product`,[new Date(a),new Date(b)]);
  const jobs=(await db.query("select jsonb_object_agg(job,state) jobs from receipt_runs")).rows[0].jobs;
  res.set("Cache-Control","private, no-store");
  res.json({updatedAt:jobs?.projection?.at,complete:!!jobs?.history?.done,items:rows.map(r=>({...r,category:category(r.product||"")}))});
 }catch(error){next(error);}
};
