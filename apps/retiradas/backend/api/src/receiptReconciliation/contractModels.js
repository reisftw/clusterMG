function candidate(product,quantity,parse){
 if(typeof product!=="string" || !Number.isSafeInteger(quantity) || quantity<1)return [];
 return parse({produtos_tooltip:product+" (QTD: "+quantity+" UN)"});
}

async function lookup(service,request,parse){
 const items=[];
 const seen=new Set();
 for(let page=1;page<=50;page++){
  const body={perPage:100,page,tipo_vinculo:"produto_cliente_servico",id_vinculo:Number(service),busca:null,filtros:null};
  const {produtos:p}=await request("/api/v1/estoque/produto/vinculo/index",{method:"POST",body});
  if(!Array.isArray(p?.data)||!Number.isInteger(Number(p.total)))throw Error("Resposta incompleta do contrato");
  for(const row of p.data){
   if(!row.id || seen.has(row.id) || (row.id_vinculo!=null && String(row.id_vinculo)!==service))throw Error("Vínculo inconsistente");
   seen.add(row.id);
   if(row.status==="Comodato" && row.unidade_medida?.includes("(UN)")){
    items.push(...candidate(row.produto,Number(row.quantidade),parse));
   }
  }
  if(seen.size===Number(p.total))return {items,empty:!seen.size};
  if(!p.data.length)break;
 }
 throw Error("Paginação incompleta do contrato");
}

async function inspectContracts(rows,records,db,request,parse,context){
 const deliveries=new Map(rows.map(d=>[d.key,d]));
 const missing=records.filter(r=>!r.items.length);
 if(!missing.length)return;
 const {rows:assets}=await db.query(
  "select client_code,service_id::text as service,model_name,entry_date from patrimonial_assets where eligible and service_id::text=any($1::text[])",
  [missing.map(r=>deliveries.get(r.key).service).filter(Boolean)]);
 const counts=new Map();
 for(const d of rows)counts.set(d.service,(counts.get(d.service)||0)+1);
 for(const record of missing){
  const d=deliveries.get(record.key);
  if(!d.code || !d.client || !/^[1-9]\d*$/.test(d.service) || !Number.isSafeInteger(Number(d.service))){
   record.reason="Contrato não identificado";
   continue;
  }
  const local=assets.filter(a=>a.service===d.service && a.client_code===d.code &&
   (!a.entry_date || Date.parse(a.entry_date)<=Date.parse(d.closed)))
   .flatMap(a=>candidate(a.model_name,1,parse));
  let result;
  try{
   if(context){
    const moves=await require("./deliveryHistory").history(d,context,request,parse);
    if(moves.size){
     record.items=Array.from(moves.values()).flatMap(move=>move.items);
     record.matched=true;
     continue;
    }
   }
   if(counts.get(d.service)>1){
   record.reason="Mais de uma entrega no contrato no mesmo dia";
   continue;
  }
   result=await lookup(d.service,request,parse);
  }catch(error){
   console.error("[delivery-contract]",record.key,error.code||error.name,error.statusCode);
   record.retry=true;
   continue;
  }
  const {items:remote,empty}=result;
  record.contract={service:d.service,code:d.code,client:d.client,source:remote.length?"HubSoft":"Carteira",items:remote.length?remote:local};
  if(!record.contract.items.length)record.reason=empty?"Contrato sem produtos vinculados":"Produtos vinculados sem modelo reconhecido";
 }
}
module.exports={inspectContracts,lookup};
