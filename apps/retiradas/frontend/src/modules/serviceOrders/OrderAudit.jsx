import {useState,useEffect,useRef} from "react";
import {ChevronLeft,ChevronRight,Download,RefreshCw,X,Camera,ClipboardCheck,MinusCircle} from "lucide-react";
import {useAuthContext} from "../../context/AuthContext";
import {hasAnyPermission} from "../../constants/roles";
import {requestVpsApi} from "../../services/vpsApiClient";
import "./orderAudit.css";

const endpoint="/equipment-recovery/audit";
const labels={total:"Fechadas",ok:"OK",issue:"Revisar",waiting:"Na fila",error:"Falha de consulta"};
const fmt=n=>n.toLocaleString("pt-BR");
const percent=(n,d)=>d?(100*n/d).toLocaleString("pt-BR",{maximumFractionDigits:2})+"%":"–";
const date=t=>t?new Date(t).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):"–";

function RemoveReview({rows,close,done}){
 const ref=useRef(null);
 const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{ref.current.showModal();},[]);
 async function submit(event){
  event.preventDefault();
  if(busy)return;
  setBusy(true);
  try{
   const items=rows.map(({number,version,source_id,closed_at})=>({number,version,source_id,closed_at}));
   done(await requestVpsApi(endpoint+"/remove",{method:"POST",body:JSON.stringify({items,reason})}));
  }catch(e){setError(e.message);setBusy(false);}
 }
 return <dialog ref={ref} className="oa-detail oa-remove" aria-label="Remover da contagem" onCancel={e=>busy?e.preventDefault():close()}>
  <form onSubmit={submit}>
   <h2>Remover da contagem · {rows.length} O.S.</h2>
   <p>As entregas serão descontadas dos respectivos dias e horários. A auditoria ficará como OK · Removida da contagem.</p>
   <ul>{rows.map(r=><li key={r.number}><b>({r.code}) {r.client}</b><small>{r.number} · {r.closing} · {r.city}</small></li>)}</ul>
   <label>Motivo da remoção<textarea value={reason} onChange={e=>setReason(e.target.value)} required minLength={5} maxLength={500} disabled={busy}/></label>
   {error&&<p role="alert">{error}</p>}
   <footer><button type="button" onClick={close} disabled={busy}>Cancelar</button>
   <button type="submit" className="oa-danger" disabled={busy||reason.trim().length<5}>{busy?"Removendo…":"Confirmar remoção"}</button></footer>
  </form>
 </dialog>;
}
function Detail({row,close,confirmed}){
 const [reason,setReason]=useState(""),[busy,setBusy]=useState(false),[failure,setFailure]=useState("");
 async function confirmOrder(event){
  event.preventDefault();
  if(busy)return;
  setBusy(true);
  try{
   const {number,source_id,closed_at}=row;
   const confirmation=await requestVpsApi(endpoint+"/confirm",{method:"POST",body:JSON.stringify({number,source_id,closed_at,reason})});
   confirmed({...row,confirmation,level:"ok",status:"OK · Manual"});
  }catch(error){setFailure(error.message);}
  finally{setBusy(false);}
 }
 const dialog=useRef(null);
 const [photos,setPhotos]=useState(null);
 const [message,setMessage]=useState("");
 useEffect(()=>{dialog.current.showModal();},[]);
 async function openPhotos(){
  setMessage("Consultando fotos…");
  try{
   const {urls}=await requestVpsApi(endpoint+"/photos?number="+encodeURIComponent(row.number));
   setPhotos(urls);
   setMessage(urls.some(Boolean)?"":"Fotos indisponíveis para visualização.");
  }catch{setMessage("Não foi possível carregar as fotos. Tente novamente.");}
 }
 const e=row.evidence;
 return <dialog className="oa-detail" ref={dialog} onClose={close} aria-label="Evidências da ordem">
  <button aria-label="Fechar" onClick={close}><X size={18}/></button>
  <strong>O.S. {row.number}</strong><h2>{row.client}</h2>
  <p>{row.tech} · {row.closing} · {row.city}</p>
  <b>{row.status}</b>
  {row.confirmation?<p>{row.removal?"Removida":"Confirmada"} por {row.confirmation.actor} · {date(row.confirmation.at)}<br/>{row.confirmation.reason}</p>:
   row.level!=="ok"&&<details><summary>Confirmar manualmente</summary><form onSubmit={confirmOrder}>
    <label>Motivo da confirmação<textarea rows={3} required minLength={5} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} style={{display:"block",width:"100%",padding:10,border:"1px solid #c1d2e5",borderRadius:6,marginBlock:10}}/></label>
    {failure&&<p role="alert">{failure}</p>}
    <button type="submit" disabled={busy||reason.trim().length<5} className="ok">{busy?"Registrando…":"Confirmar retirada"}</button>
   </form></details>}
  <h3>Relato de fechamento</h3><blockquote>{e?e.text||"Sem relato":row.status}</blockquote>
  {e&&<><p>{e.photos} fotos · {e.attachments} anexos · Assinatura {e.signed?"registrada":"não registrada"}</p>
   {e.photos>0&&<button onClick={openPhotos}><Camera size={16}/> Consultar fotos</button>}
   <p role="status">{message}</p>
   {photos?.map((url,i)=>url&&<a key={url} href={url} target="_blank" rel="noreferrer">Abrir foto {i+1} no HubSoft</a>)}</>}
  <h3>Movimentações de devolução</h3>
  {row.moves.length?row.moves.map((m,i)=><p key={i}>#{m.id} · {date(m.date)}<br/>{m.product} · {m.serial||"Sem série"}</p>):"Sem movimentação vinculada"}
  <h3>Conciliação</h3><p>MAC da ordem: {row.macs||"Não informado"}<br/>CAD: {row.exact?"Todos os MACs coincidem":"Sem confirmação exata de todos os itens"}</p>
  <small>Consulta ao HubSoft: {date(row.checked)}</small>
 </dialog>;
}
export default function OrderAudit(){
 const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
 const [filters,setFilters]=useState({from:today.slice(0,8)+"01",to:today,q:"",level:"",tech:"",page:1});
 const [revision,setRevision]=useState(0),[response,setResponse]=useState(null),[detail,setDetail]=useState(null);
 const params=new URLSearchParams(filters).toString();
 const {currentUser}=useAuthContext();
 const canRemove=hasAnyPermission(currentUser,["manage_metas","destaque.metas.manage"]);
 const [picked,setPicked]=useState([]),[removing,setRemoving]=useState(null),[notice,setNotice]=useState("");
 function change(fields){setPicked([]);setNotice("");setFilters(old=>({...old,page:1,...fields}));}
 function refresh(){setPicked([]);setRevision(v=>v+1);}
 useEffect(()=>{const id=setInterval(refresh,1800000);return ()=>clearInterval(id);},[]);
 useEffect(()=>{
  let active=true;
  const timer=setTimeout(()=>requestVpsApi(endpoint+"?"+params)
   .then(data=>{if(active)setResponse({params,revision,data,at:Date.now()});})
   .catch(()=>{if(active)setResponse({params,revision,error:"Consulta indisponível. Confira o período e tente novamente."});}),350);
  return ()=>{active=false;clearTimeout(timer);};
 },[params,revision]);
 const result=response?.params===params&&response.revision===revision?response:null;
 const data=result?.data,c=data?.counts;
 const eligible=canRemove?data?.items.filter(r=>r.level==="issue")||[]:[];
 const selected=eligible.filter(r=>picked.includes(r.number));
 const pct=c?.total?100*c.ok/c.total:null;
 const tier=value=>value>95?"Retiradas OK":value>=85?"Em acompanhamento":value>=70?"Atenção":"Crítico";
 const ceiling=c?.total?100*(c.ok+c.waiting+c.error)/c.total:0;
 const band=pct===null?"Sem dados":tier(pct)===tier(ceiling)?tier(pct):"Em apuração";
 return <main className="oa">
  <header><div><h1>Auditoria de retiradas</h1><p>Fechamentos · Atualização a cada 30 min {data&&" · "+date(result.at)}</p></div>
   <button onClick={refresh} aria-label="Atualizar"><RefreshCw size={16}/></button>
   {!!data?.total&&<a href={"/api"+endpoint+"?"+params+"&download=1"}><Download size={17}/>Exportar XLSX</a>}</header>
  <div className="oa-tools">
   <label>De<input type="date" value={filters.from} onChange={e=>change({from:e.target.value})}/></label>
   <label>Até<input type="date" value={filters.to} onChange={e=>change({to:e.target.value})}/></label>
   <button onClick={()=>change({from:today.slice(0,4)+"-01-01",to:today})}>Ano atual</button>
   <label>Pesquisar<input type="search" placeholder="O.S., cliente, cidade ou MAC" value={filters.q} onChange={e=>change({q:e.target.value})}/></label>
   <label>Técnico<select value={filters.tech} onChange={e=>change({tech:e.target.value})}><option value="">Todos os técnicos</option>
    {[...new Set([filters.tech,...(data?.ranking||[]).map(r=>r.tech)])].filter(Boolean).sort((a,b)=>a.localeCompare(b,"pt-BR")).map(t=><option key={t}>{t}</option>)}</select></label>
  </div>
  {!data?<p role="status">{result?.error||"Consultando fechamentos…"}</p>:<>
   <section className="oa-overview">
    <div className="oa-score" data-band={band}><ClipboardCheck size={21}/><strong>{percent(c.ok,c.total)}</strong>{band}</div>
    {Object.entries(labels).map(([k,label])=><button key={k} aria-pressed={k===(filters.level||"total")} onClick={()=>change({level:k==="total"?"":k})}>{label}<strong>{fmt(c[k])}</strong></button>)}
   </section>
   <p><b>{fmt(c.ok+c.issue)} de {fmt(c.total)} verificadas.</b> Meta: mais de 95% das O.S. fechadas com foto, devolução vinculada ou confirmação manual.</p>
   <div className="oa-main">
    <aside><h2>Inconsistências por técnico</h2><p>Para revisar / verificadas</p>
     {data.ranking.map(t=><button key={t.tech} aria-pressed={filters.tech===t.tech} onClick={()=>change({tech:filters.tech===t.tech?"":t.tech,level:"issue"})}>
      <b>{t.tech}</b><span>{t.issue} / {t.issue+t.ok} · {percent(t.issue,t.issue+t.ok)}</span>
      <progress max={t.issue+t.ok||1} value={t.issue}/></button>)}</aside>
    <article><h2>{labels[filters.level||"total"]} · {fmt(data.total)}</h2>
     {notice&&<output>{notice}</output>}
     {!!eligible.length&&<div className="oa-bulk">
      <label><input type="checkbox" checked={selected.length===eligible.length} onChange={e=>setPicked(e.target.checked?eligible.map(r=>r.number):[])}/>Revisar nesta página ({selected.length}/{eligible.length})</label>
      <button type="button" className="oa-danger" disabled={!selected.length} onClick={()=>setRemoving(selected)}><MinusCircle size={16}/>Remover da contagem ({selected.length})</button>
     </div>}
     <div className="oa-table"><table><thead><tr>{!!eligible.length&&<th>Selecionar</th>}{["Ordem / fechamento","Cliente / técnico","Fotos","Movimentos","Resultado"].map(x=><th key={x}>{x}</th>)}</tr></thead>
     <tbody>{data.items.map(r=><tr key={r.number}>
      {!!eligible.length&&<td>{r.level==="issue"&&<input type="checkbox" aria-label={"Selecionar O.S. "+r.number} checked={picked.includes(r.number)} onChange={e=>setPicked(e.target.checked?[...picked,r.number]:picked.filter(n=>n!==r.number))}/>}</td>}
      <td><button onClick={()=>setDetail(r)}>{r.number}</button><small>{r.closing}</small></td>
      <td><b>({r.code}) {r.client}</b><small>{r.tech} · {r.city}</small></td>
      <td>{r.evidence?.photos??"–"}</td><td>{r.moves.length}</td>
      <td><button className={r.level} onClick={()=>setDetail(r)}>{r.status}</button></td></tr>)}</tbody></table></div>
     {!data.total?<p>Sem ordens neste filtro.</p>:<footer>
      <button aria-label="Anterior" disabled={filters.page===1} onClick={()=>change({page:filters.page-1})}><ChevronLeft size={17}/></button>
      {filters.page} de {Math.ceil(data.total/30)}
      <button aria-label="Próxima" disabled={filters.page*30>=data.total} onClick={()=>change({page:filters.page+1})}><ChevronRight size={17}/></button></footer>}
    </article>
   </div></>}
   {removing&&<RemoveReview rows={removing} close={()=>setRemoving(null)} done={({events,refreshPending})=>{
    setRemoving(null);change({});refresh();
    setNotice(events.length+" O.S. removida(s) da contagem. Histórico salvo em Remoção."+(refreshPending?" Atualização do painel pendente.":""));
   }}/>}
   {detail&&<Detail row={detail} confirmed={row=>{setDetail(row);change({});refresh();}} close={()=>setDetail(null)}/>}
 </main>;
}
