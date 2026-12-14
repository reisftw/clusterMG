const day = 86400000;
const norm = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
const serialKey = value => norm(value).replaceAll(" ","");

function parseNote(note) {
 const type = Number(note.tipo_operacao?.id);
 const client = note.parceiro?.nome_razaosocial || note.observacao?.match(/Cliente:\s*([^\n|]+)/i)?.[1]?.trim();
 const tech = note.observacao?.match(/Técnico:\s*([^\n]+)/i)?.[1]?.trim();
 return (note.itens || []).flatMap(item => {
  const serial = serialKey(item.serie);
  const product = item.produto?.descricao || "";
  if (serial.length < 6 || /^0+$/.test(serial)) return [];
  if (type===7 && !/\b(ONT|ONU|GPON|XPON|EPON|ROTEADOR|ROUTER|UNIFI)\b/.test(norm(product))) return [];
  const from=item.estoque_local_origem;
  const to=item.estoque_local_destino;
  return [{id:String(note.id),type,serial,product,client,tech,at:note.criado_em,issued:note.emitido_em,
   status:note.status,situation:note.situacao,from:from?.descricao,to:to?.descricao,
   origin:from?.prefixo,destination:to?.prefixo,originId:from?.id,destinationId:to?.id,
   correction:/CORRIGIR MOV|ESTORNO|CORRECAO DE MOV/.test(norm(note.observacao))}];
 });
}

function valid(event) {
 return !event.correction && event.status==="transmitido" && event.situation!=="cancelada";
}

function trace(start,history) {
 const timeline=[start];
 let state="review";
 let received=null;
 let location=start.destinationId;
 if (start.correction || start.status==="cancelado") return {timeline,state,received};
 if (valid(start) && start.destination==="tecnico") state="bag";
 if (valid(start) && start.destination==="estoque") {
  state="stock";
  received=start.at;
 }
 for(const event of history) {
  if (event.serial!==start.serial || event.id===start.id || Date.parse(event.at)<Date.parse(start.at)) continue;
  if (event.type===6 || event.type===7) break;
  if (event.type!==4) continue;
  timeline.push(event);
  if (!valid(event) || !location || event.originId!==location) continue;
  location=event.destinationId;
  if (event.destination==="estoque") {
   state="stock";
   received=event.at;
   break;
  }
  if(event.destination==="teste") state="analysis";
  else if(event.destination==="tecnico") state="bag";
  else state="review";
 }
 return {timeline,state,received};
}

function indexBy(rows,key) {
 const map = new Map();
 for(const row of rows) {
  const id=key(row);
  if (!id) continue;
  if (!map.has(id)) map.set(id,[]);
  map.get(id).push(row);
 }
 return map;
}

function reconcile(orders,events,links,prices) {
 const histories=indexBy(events,e=>e.serial);
 const byName=indexBy(orders,o=>norm(o.name));
 const byNumber=new Map(orders.map(o=>[o.key,o]));
 const pairs=new Map(links.map(l=>[l.note+":"+l.serial,l.number]));
 const assigned=new Set();
 const result=[];
 for(const event of events) {
  if(event.type!==7) continue;
  const nearby=(byName.get(norm(event.client))||[]).filter(o=>Math.abs(Date.parse(o.closed)-Date.parse(event.at))<=day*3);
  const linked=byNumber.get("os:"+pairs.get(event.id+":"+event.serial));
  const order=nearby.length===1 ? nearby[0] : linked;
  if(!order) continue;
  const sameTech=norm(order.tech) && norm(order.tech)===norm(event.tech);
  const verified=nearby.length===1 && (!linked || linked===order) && (sameTech || linked===order || order.serials?.includes(event.serial));
  const evidence=trace(event,histories.get(event.serial));
  if(!verified) evidence.state="review";
  const key=order.key+":"+event.serial;
  if(assigned.has(key)) continue;
  assigned.add(key);
  order.found=true;
  const model=norm(event.product);
  const technology=model.match(/\b(AX|AC|FAST)(?=\d|\b)/)?.[1];
  const value=prices[technology] || null;
  result.push({...order,...evidence,key,orderKey:order.key,serial:event.serial,product:event.product,
   value,technology,received:verified?evidence.received:null,
   reason:verified?"Cliente e data compatíveis com vínculo de O.S., técnico ou série":"Vínculo insuficiente ou conflitante"});
 }
 for(const order of orders) {
  if(!order.found) result.push({...order,orderKey:order.key,state:order.name?"waiting":"unknown",timeline:[]});
 }
 return result;
}
module.exports={parseNote,reconcile,serialKey,trace};
