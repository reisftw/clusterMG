import {useEffect,useState,useRef} from "react";
import {FileDown,History,Search,Undo2,MinusCircle,ChevronLeft,ChevronRight,X} from "lucide-react";
import {requestVpsApi} from "../../services/vpsApiClient";
import "./orderAudit.css";
import "./deliveryRemovals.css";

const api="/delivery-removals";
const monthKey=(value=new Date())=>new Date(value).toLocaleDateString("sv-SE",{timeZone:"America/Sao_Paulo"}).slice(0,7);
const monthLabel=month=>new Date(month+"-01T12:00:00Z").toLocaleDateString("pt-BR",{month:"long",year:"numeric",timeZone:"America/Sao_Paulo"});
const format=value=>new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
const number=n=>Number(n).toLocaleString("pt-BR");
function Totals({event}){
 return <div className="rem-totals">
  <span>Dia <b>{number(event.before_day)} → {number(event.after_day)}</b></span>
  <span>Mês <b>{number(event.before_month)} → {number(event.after_month)}</b></span>
 </div>;
}
const countedDay=value=>new Date(value).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo",weekday:"long",day:"2-digit",month:"2-digit",year:"numeric"});
function Confirmation({row,close,saved}){
 const ref=useRef(null);
 const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{ref.current.showModal();},[]);
 async function submit(e){
  e.preventDefault();
  if(busy)return;
  setBusy(true);
  try{
   const event=await requestVpsApi(api,{method:"POST",body:JSON.stringify({number:row.number,removed:!row.removed,version:row.version,reason})});
   saved(event);
  }catch(err){setError(err.message);setBusy(false);}
 }
 const action=row.removed?"Confirmar restauração":"Confirmar remoção";
 return <dialog className="oa-detail" ref={ref} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
  <button aria-label="Fechar" disabled={busy} onClick={close}><X size={16}/></button>
  <h2>{row.removed?"Restaurar entrega":"Remover da contagem"}</h2>
  <p>({row.client_code}) {row.client_name}<br/>O.S. {row.number}</p>
  <p><strong>{row.city} · {countedDay(row.closed_at)}</strong><br/>{row.removed?"Somar":"Descontar"} 1 entrega na meta deste dia. A O.S. original será preservada.</p>
  <form onSubmit={submit}>
   <label>Motivo obrigatório<textarea required rows={4} minLength={5} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   {error&&<p role="alert">{error}</p>}
   <button type="submit" disabled={reason.trim().length<5||busy} className={row.removed?"ok":"issue"}>{busy?"Salvando…":action}</button>
  </form>
 </dialog>;
}
function Results({result,filter,change,setSelection}){
 const {history}=filter;
 if(!result)return <p>Consultando…</p>;
 if(result.error)return <p role="alert">{result.error}</p>;
 if(!result.items.length)return <p>{history?"Nenhum ajuste registrado.":"Nenhuma O.S. finalizada encontrada."}</p>;
 return <>
    <div className="oa-table"><table><thead><tr><th>Cliente / cidade</th><th>O.S. / dia da meta</th><th>{history?"Alteração / responsável":"Responsável / canal"}</th>
     {history&&<th>Motivo</th>}<th>{history?"Antes e depois":"Contagem"}</th></tr></thead>
     <tbody>{result.items.map(r=><tr key={r.id||r.number}>
      <td><b>({r.client_code}) {r.client_name}</b><small>{r.city}</small></td>
      <td>{r.number}<small>{countedDay(r.closed_at)}</small></td>
      {history?<><td><b>{r.removed?"Remoção":"Restauração"}</b><small>{r.actor_name} · {format(r.created_at)}</small></td><td>{r.reason}</td><td><Totals event={r}/></td></>:
       <><td>{r.technician||"Não informado"}<small>{r.channel}</small></td>
        <td><button className={r.removed?"ok":"issue"} onClick={()=>setSelection(r)}>{r.removed?<><Undo2 size={16}/>Restaurar</>:<><MinusCircle size={16}/>Remover</>}</button></td></>}
     </tr>)}</tbody></table></div>
    <footer><button aria-label="Anterior" disabled={filter.page===1} onClick={()=>change({page:filter.page-1})}><ChevronLeft size={16}/></button>
     {filter.page} de {Math.ceil(result.total/20)}
     <button aria-label="Próxima" disabled={filter.page*20>=result.total} onClick={()=>change({page:filter.page+1})}><ChevronRight size={16}/></button></footer>
   </>;
}
export default function DeliveryRemovals(){
 const [input,setInput]=useState(""),[filter,setFilter]=useState(()=>({q:"",history:true,page:1,month:monthKey()}));
 const [exporting,setExporting]=useState(false),[pdfError,setPdfError]=useState("");
 const [selection,setSelection]=useState(null),[result,setResult]=useState(null),[event,setEvent]=useState(null);
 function change(fields){setResult(null);setPdfError("");setFilter(old=>({...old,page:1,...fields}));}
 async function download(){
  setExporting(true);setPdfError("");
  try{
   const params=new URLSearchParams({history:"1",report:"1",month:filter.month,q:filter.q});
   const {items,total}=await requestVpsApi(api+"?"+params);
   if(!items.length||items.length!==total||items.some(r=>monthKey(r.created_at)!==filter.month))throw Error("Histórico incompleto");
   const {removalReport}=await import("./removalReport");
   removalReport(items,monthLabel(filter.month),filter.q).save("REVO-remocoes-"+filter.month+".pdf");
  }catch{setPdfError("Não foi possível gerar o PDF completo. Atualize o histórico e tente novamente.");}
  finally{setExporting(false);}
 }
 useEffect(()=>{
  let active=true;
  const params=new URLSearchParams({...filter,history:filter.history?"1":"0"});
  requestVpsApi(api+"?"+params).then(data=>{if(active)setResult(data);}).catch(e=>{if(active)setResult({error:e.message});});
  return ()=>{active=false;};
 },[filter]);
 const history=filter.history;
 return <main className="oa rem">
  <header><div><h1>Remoção de entregas</h1><p>Ordens de serviço · Ajustes na contagem de retiradas</p></div>
   <button onClick={()=>{setInput("");setEvent(null);change({q:"",history:true});}}><History size={17}/> Histórico mensal</button></header>
  <form className="oa-tools" onSubmit={e=>{e.preventDefault();setEvent(null);change({q:input.trim(),history:false});}}>
   <label>Cliente ou ordem de serviço<input type="search" placeholder="Código do cliente, nome ou número da O.S." maxLength={100} value={input} onChange={e=>setInput(e.target.value)}/></label>
   <button type="submit" disabled={input.trim().length<2} aria-pressed="true"><Search size={17}/> Buscar fechamentos</button>
   <button type="button" onClick={()=>{setEvent(null);change({q:input.trim(),history:true});}}>Filtrar histórico</button>
  </form>
  {event&&<section><output><strong>O.S. {event.number} · Entrega {event.removed?"removida":"restaurada"}</strong></output>
   <Totals event={event}/>{event.refreshPending&&<p>Alteração registrada. Atualização do painel pendente.</p>}</section>}
  <article><div className="rem-heading"><h2>{history?"Histórico de ajustes · "+monthLabel(filter.month):"Fechamentos"} {filter.q&&" · "+filter.q}</h2>
   {history&&<div className="rem-period">
    <label>Mês do ajuste<input type="month" min="2000-01" max="2099-12" value={filter.month} disabled={exporting}
     onChange={e=>{if(e.target.validity.valid&&e.target.value){setEvent(null);change({month:e.target.value});}}}/></label>
    <button type="button" disabled={exporting||!result?.total} onClick={download}><FileDown size={17}/>{exporting?"Gerando…":"Exportar PDF"}</button>
   </div>}</div>
   {history&&result?.total>0&&<p>{number(result.total)} {result.total===1?"ajuste registrado":"ajustes registrados"}</p>}
   {pdfError&&<p role="alert">{pdfError}</p>}
   <Results result={result} filter={filter} change={change} setSelection={setSelection}/>
  </article>
  {selection&&<Confirmation row={selection} close={()=>setSelection(null)} saved={e=>{setSelection(null);setEvent(e);setInput("");change({history:true,q:"",month:monthKey(e.created_at)});}}/>}
 </main>;
}
