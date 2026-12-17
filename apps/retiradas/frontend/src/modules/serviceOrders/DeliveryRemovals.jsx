import {useEffect,useState,useRef} from "react";
import {History,Search,Undo2,MinusCircle,ChevronLeft,ChevronRight,X} from "lucide-react";
import {requestVpsApi} from "../../services/vpsApiClient";
import "./orderAudit.css";
import "./deliveryRemovals.css";

const api="/delivery-removals";
const format=value=>new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
const number=n=>Number(n).toLocaleString("pt-BR");
function Totals({event}){
 return <div className="rem-totals">
  <span>Dia <b>{number(event.before_day)} → {number(event.after_day)}</b></span>
  <span>Mês <b>{number(event.before_month)} → {number(event.after_month)}</b></span>
 </div>;
}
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
 return <dialog className="oa-detail" ref={ref} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
  <button aria-label="Fechar" disabled={busy} onClick={close}><X size={16}/></button>
  <h2>{row.removed?"Restaurar entrega":"Remover da contagem"}</h2>
  <p>({row.client_code}) {row.client_name}<br/>O.S. {row.number} · {format(row.closed_at)}</p>
  <p>Apenas esta entrega será {row.removed?"somada":"descontada"}. A O.S. original será preservada.</p>
  <form onSubmit={submit}>
   <label>Motivo obrigatório<textarea required rows={4} minLength={5} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   {error&&<p role="alert">{error}</p>}
   <button disabled={reason.trim().length<5||busy} className={row.removed?"ok":"issue"}>{busy?"Salvando…":row.removed?"Confirmar restauração":"Confirmar remoção"}</button>
  </form>
 </dialog>;
}
export default function DeliveryRemovals(){
 const [input,setInput]=useState(""),[filter,setFilter]=useState({q:"",history:true,page:1});
 const [selection,select]=useState(null),[result,setResult]=useState(null),[event,saved]=useState(null);
 function change(fields){setResult(null);setFilter(old=>({...old,page:1,...fields}));}
 useEffect(()=>{
  let active=true;
  const params=new URLSearchParams({...filter,history:filter.history?"1":"0"});
  requestVpsApi(api+"?"+params).then(data=>{if(active)setResult(data);}).catch(e=>{if(active)setResult({error:e.message});});
  return ()=>{active=false;};
 },[filter]);
 const history=filter.history;
 return <main className="oa rem">
  <header><div><h1>Remoção de entregas</h1><p>Ordens de serviço · Ajustes na contagem de retiradas</p></div>
   <button onClick={()=>{setInput("");change({q:"",history:true});}}><History size={17}/> Histórico geral</button></header>
  <form className="oa-tools" onSubmit={e=>{e.preventDefault();saved(null);change({q:input.trim(),history:false});}}>
   <label>Cliente ou ordem de serviço<input type="search" placeholder="Código do cliente, nome ou número da O.S." maxLength={100} value={input} onChange={e=>setInput(e.target.value)}/></label>
   <button disabled={input.trim().length<2} aria-pressed="true"><Search size={17}/> Buscar fechamentos</button>
   <button type="button" onClick={()=>change({q:input.trim(),history:true})}>Filtrar histórico</button>
  </form>
  {event&&<section role="status"><strong>O.S. {event.number} · Entrega {event.removed?"removida":"restaurada"}</strong>
   <Totals event={event}/>{event.refreshPending&&<p>Alteração registrada. Atualização do painel pendente.</p>}</section>}
  <article><h2>{history?"Histórico de ajustes":"Fechamentos"} {filter.q&&" · "+filter.q}</h2>
   {!result?<p>Consultando…</p>:result.error?<p role="alert">{result.error}</p>:!result.items.length?<p>{history?"Nenhum ajuste registrado.":"Nenhuma O.S. finalizada encontrada."}</p>:<>
    <div className="oa-table"><table><thead><tr><th>Cliente / cidade</th><th>O.S. / fechamento</th><th>{history?"Alteração / responsável":"Responsável / canal"}</th>
     {history&&<th>Motivo</th>}<th>{history?"Antes e depois":"Contagem"}</th></tr></thead>
     <tbody>{result.items.map(r=><tr key={r.id||r.number}>
      <td><b>({r.client_code}) {r.client_name}</b><small>{r.city}</small></td>
      <td>{r.number}<small>{format(r.closed_at)}</small></td>
      {history?<><td><b>{r.removed?"Remoção":"Restauração"}</b><small>{r.actor_name} · {format(r.created_at)}</small></td><td>{r.reason}</td><td><Totals event={r}/></td></>:
       <><td>{r.technician||"Não informado"}<small>{r.channel}</small></td>
        <td><button className={r.removed?"ok":"issue"} onClick={()=>select(r)}>{r.removed?<><Undo2 size={16}/>Restaurar</>:<><MinusCircle size={16}/>Remover</>}</button></td></>}
     </tr>)}</tbody></table></div>
    <footer><button aria-label="Anterior" disabled={filter.page===1} onClick={()=>change({page:filter.page-1})}><ChevronLeft size={16}/></button>
     {filter.page} de {Math.ceil(result.total/20)}
     <button aria-label="Próxima" disabled={filter.page*20>=result.total} onClick={()=>change({page:filter.page+1})}><ChevronRight size={16}/></button></footer>
   </>}
  </article>
  {selection&&<Confirmation row={selection} close={()=>select(null)} saved={e=>{select(null);saved(e);change({history:true,q:e.number});}}/>}
 </main>;
}
