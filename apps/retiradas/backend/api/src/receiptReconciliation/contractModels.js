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

function modelKey(name){
 return name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase()
  .replace(/\(INATIVO\)/g,"").replace(/[^A-Z0-9]/g,"");
}

async function identify(group,request,parse,assets){
 const pending=group.filter(x=>!x.record.items.length);
 if(!pending.length)return;
 if(pending.length!==1 || pending[0].record.retry){
  for(const {record} of pending)record.reason="Mais de uma entrega no contrato no mesmo dia";
  return;
 }
 const [{d,record}]=pending;
 const used=new Set(group.flatMap(x=>x.record.items.map(i=>modelKey(i.product))));
 const {items:remote,empty}=await lookup(d.service,request,parse);
 const local=assets.filter(a=>a.service===d.service && a.client_code===d.code &&
   (!a.entry_date || Date.parse(a.entry_date)<=Date.parse(d.closed)))
   .flatMap(a=>candidate(a.model_name,1,parse));
 const available=remote.length?remote:local;
 const items=available.filter(i=>!used.has(modelKey(i.product)));
 record.contract={service:d.service,code:d.code,client:d.client,source:remote.length?"HubSoft":"Carteira",items};
 if(items.length)return;
 if(available.length)record.reason="Modelo já identificado em outra entrega do contrato";
 else record.reason=empty?"Contrato sem produtos vinculados":"Produtos vinculados sem modelo reconhecido";
}

function failed(record,error){
 console.error("[delivery-contract]",record.key,error.code||error.name,error.statusCode);
 record.retry=true;
}

async function inspectContracts(rows,records,db,request,parse,context){
 const deliveries=new Map(rows.map(d=>[d.key,d]));
 const groups=new Map();
 for(const record of records){
  const d=deliveries.get(record.key);
  if(!d.code || !d.client || !/^[1-9]\d*$/.test(d.service) || !Number.isSafeInteger(Number(d.service))){
   if(!record.items.length)record.reason="Contrato não identificado";
   continue;
  }
  const key=JSON.stringify([d.client,d.code,d.service]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push({d,record});
 }
 const missing=records.filter(r=>!r.items.length);
 if(!missing.length)return;
 const {rows:assets}=await db.query(
  "select client_code,service_id::text as service,model_name,entry_date from patrimonial_assets where eligible and service_id::text=any($1::text[])",
  [missing.map(r=>deliveries.get(r.key).service).filter(Boolean)]);
 if(context)for(const record of missing){
  if(record.reason)continue;
  try{
   const moves=await require("./deliveryHistory").history(deliveries.get(record.key),context,request,parse);
   if(moves.size){
    record.items=Array.from(moves.values()).flatMap(move=>move.items);
    record.matched=true;
   }
  }catch(error){failed(record,error);}
 }
 for(const group of groups.values()){
  try{await identify(group,request,parse,assets);}
  catch(error){for(const {record} of group)if(!record.items.length)failed(record,error);}
 }
}
module.exports={inspectContracts,lookup};
