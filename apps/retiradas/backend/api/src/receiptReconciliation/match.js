const rules=require("../equipmentInventory/modelRules");
function classify(product){
 const name=String(product||"").toUpperCase();
 const explicit=/\b(AX|AC|FAST)(?=\d|\b)/.exec(name)?.[1];
 if(explicit) return explicit;
 const known=rules.find(rule=>rule.pattern.test(name));
 if(known) return known.technology;
 if(/\b(BRIDGE|RE880|HG8310M|HG8010H|INTELBRAS 110B?|[GX]?EPON 1G|XPON 1GE)\b/.test(name)) return "BRIDGE";
 if(/\b(301K|WR849N|N300|DIR-610)\b/.test(name)) return "FAST";
 if(/\bWI-?FI\s*6\b/.test(name)) return "AX";
 if(/\bWI-?FI\s*(5|1200MBPS)\b/.test(name)) return "AC";
 return null;
}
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
  if (type===7 && !/\b(ONT|ONU|GPON|XPON|EPON|ROTEADOR|ROUTER|UNIFI|CAMERA|CAMERAS|WEBCAM|SWITCH|MODEM|REPETIDOR|ACCESS POINT|MESH)\b/.test(norm(product))) return [];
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

function returned(e) {
 return e.type===7 && !e.correction && e.situation!=="cancelada" &&
  (valid(e) || (e.client && e.situation==="digitada" && ["rejeitado","aguardando_intervencao_manual","em_fila","em_transmissao"].includes(e.status)));
}
function direct(e){
 return e.destination==="estoque" || (!e.destinationId && !e.destination && /\b(?:ESTOQUE RETORNO|RET LOJA)\b/.test(norm(e.from)));
}
function trace(start,history) {
 const timeline=[start];
 let state="review";
 let received=null;
 let location=start.destinationId;
 if (!returned(start)) return {timeline,state,received};
 if (start.destination==="tecnico") state="bag";
 if (direct(start)) {
  if(!start.to) timeline[0]={...start,to:"Estoque de retorno da loja"};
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

function storeEvidence(event,byName){
 if(event.type!==7 || event.origin!=="estoque" || event.destinationId || event.destination || event.tech || direct(event)) return event;
 const nearby=(byName.get(norm(event.client))||[]).filter(o=>Math.abs(Date.parse(o.closed)-Date.parse(event.at))<=1800000);
 if(nearby.length!==1 || nearby[0].channel!=="LOJA" || !nearby[0].code) return event;
 return {...event,destination:"estoque",to:"Estoque de retorno da loja",attendance:nearby[0].number};
}
function reconcile(orders,events,links,prices) {
 const histories=indexBy(events,e=>e.serial);
 const byName=indexBy(orders,o=>norm(o.name));
 const byNumber=new Map(orders.map(o=>[o.key,o]));
 const pairs=new Map(links.map(l=>[l.note+":"+l.serial,l.number]));
 const assigned=new Set();
 const result=[];
 for(const raw of events) {
  if(!returned(raw)) continue;
  const event=storeEvidence(raw,byName);
  const nearby=(byName.get(norm(event.client))||[]).filter(o=>Math.abs(Date.parse(o.closed)-Date.parse(event.at))<=day*3);
  const prior=byNumber.get("os:"+pairs.get(event.id+":"+event.serial));
  const linked=nearby.includes(prior)?prior:null;
  const close=nearby.filter(o=>Math.abs(Date.parse(o.closed)-Date.parse(event.at))<=1800000 &&
   (o.channel==="LOJA" ? direct(event) : norm(o.tech) && norm(o.tech)===norm(event.tech)));
  const order=close.length===1 ? close[0] : linked || (nearby.length===1 ? nearby[0] : prior);
  if(!order) continue;
  const sameTech=norm(order.tech) && norm(order.tech)===norm(event.tech);
  const verified=(!linked || linked===order) && (close.length===1 ||
   (nearby.length===1 && (sameTech || linked===order || order.serials?.includes(event.serial))));
  const evidence=trace(event,histories.get(event.serial));
  if(!verified) evidence.state="review";
  const key=order.key+":"+event.serial;
  if(assigned.has(key)) continue;
  assigned.add(key);
  order.found=true;
  const technology=classify(event.product);
  const value=prices[technology] || ({AX:210,AC:150,FAST:105,BRIDGE:105})[technology] || null;
  result.push({...order,...evidence,key,orderKey:order.key,serial:event.serial,product:event.product,
   value,technology,received:verified?evidence.received:null,
   reason:verified?"Cliente e data compatíveis com O.S., técnico, série ou retorno em loja":"Vínculo insuficiente ou conflitante"});
 }
 for(const order of orders) {
  if(!order.found) result.push({...order,orderKey:order.key,state:order.name?"waiting":"unknown",timeline:[]});
 }
 return result;
}
function custody(events,orders=[]) {
 const stores=indexBy(orders,o=>norm(o.name));
 const histories=indexBy(events,e=>e.serial);
 const rows=new Map();
 for(const raw of events){
  if(!returned(raw) || !raw.client) continue;
  const event=storeEvidence(raw,stores);
  const {state,timeline,received}=trace(event,histories.get(event.serial));
  const status=state==="bag" ? (timeline.length===1?"no_transfer":"other_transfer") : state;
  rows.set(event.id+":"+event.serial,{note_id:event.id,serial:event.serial,moved_at:event.at,
   product:event.product,technology:classify(event.product),state:status,received_at:received,rejected:event.status==="rejeitado"});
 }
 return [...rows.values()];
}
module.exports={parseNote,reconcile,serialKey,trace,custody,classify};
