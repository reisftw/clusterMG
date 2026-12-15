import { useEffect, useState } from "react";
import { Box, CheckCircle2, CircleHelp, Clock3, ClipboardCheck, Search, TriangleAlert, Truck, Warehouse, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import ModalShell from "../../../components/ui/ModalShell";
import { requestVpsApi } from "../../../services/vpsApiClient";
import "./receipts.css";

const stages={
 stock:["Recebidos no estoque",Warehouse,"#008263"],
 analysis:["Em análise",ClipboardCheck,"#6851bc"],
 bag:["Na bolsa técnica",Truck,"#b35c01"],
 review:["Divergências",TriangleAlert,"#bf3540"],
 waiting:["Aguardando confirmação",Clock3,"#235eca"],
 unknown:["Sem identificação",CircleHelp,"#52627a"],
};
const translations={transmitido:"Transmitida",rejeitado:"Rejeitada",cancelado:"Cancelada",em_fila:"Na fila",aguardando_intervencao_manual:"Aguardando revisão"};
const number=value=>Number(value).toLocaleString("pt-BR");
const money=value=>value==null?"—":Number(value).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const date=value=>{if(typeof value==="string"&&value.length===10){return value.split("-").reverse().join("/");}
 return value?new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"}):"—";};
const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
const reference=item=>(item.channel==="LOJA"?"Atendimento ":"O.S. ")+item.number;

function Evidence({item,close}) {
 return <ModalShell title={reference(item)} onClose={close} size="2xl" contentClassName="rc-modal">
  <div className="rc-evidence">
   <h3>{item.name || "Cliente não identificado"} · {item.code}</h3>
   <p>{item.city} · {item.tech || "Sem técnico vinculado"}</p>
   <strong>{stages[item.state][0]}</strong>
   <p>{item.product} {item.serial} · {money(item.value)}</p>
   <p>{item.reason}</p>
   <h4>Fechamento · {date(item.closed)}</h4>
   {item.timeline.map(note=><section key={note.id}>
    <h4>{note.type===7?"Devolução de comodato":"Transferência"} · Nota {note.id}</h4>
    <p>{note.from || "Origem não informada"} → {note.to || "Destino não informado"}</p>
    {note.type===7 && note.to==="Estoque de retorno da loja" && <small>Entrega em loja · recebida no estoque</small>}
    <p>{translations[note.status] || "Situação não confirmada"} {note.correction && "· Correção de movimento"}</p>
    <small>Registro: {date(note.at)} · Emissão: {date(note.issued)}</small>
   </section>)}
   {item.cad?<p>Planilha oficial · {item.cad} · {date(item.received)} · {item.condition} {item.days!=null && " · "+item.days+" dias"}</p>:!item.timeline.length && <p>Nenhuma nota vinculada com segurança.</p>}
  </div>
 </ModalShell>;
}

function CadTotals({data}){
 return <section className="rc-values"><h3>Entradas físicas · por data de recebimento</h3>
 <dl><div><dt>Recebimentos nos CADs</dt><dd>{number(data.arrivals.total)}</dd></div>
 <div><dt>MACs distintos</dt><dd>{number(data.arrivals.macs)}</dd></div>
 <div><dt>Sem O.S. vinculada</dt><dd>{number(data.arrivals.unlinked)}</dd></div>
 <div><dt>Prazo médio das baixas conciliadas</dt><dd>{data.days==null?"—":Number(data.days).toLocaleString("pt-BR",{maximumFractionDigits:1})+" dias"}</dd></div></dl>
 <small>Entradas de todos os CADs no período. A lista de O.S. usa a data de fechamento. Entradas anteriores à baixa não entram no prazo médio.</small></section>;
}

function Balances({data,days}) {
 const identified=Number(data.stock)+Number(data.bag)+Number(data.analysis);
 const metrics=[
  ["Retirados conciliados · "+number(identified),money(data.collected_value)],
  ["Recebidos no estoque · "+number(data.stock),money(data.received_value)],
  ["Na bolsa técnica · "+number(data.bag),money(data.pending_value)],
  ["Em bolsa há mais de "+days+" dias",money(data.late_value)],
  ["Recebidos / identificados",identified?(100*data.stock/identified).toLocaleString("pt-BR",{maximumFractionDigits:1})+"%":"—"],
  ["Tempo médio até o estoque",data.days==null?"—":Number(data.days).toFixed(1).replace(".",",")+" dias"],
 ];
 return <section className="rc-values"><dl>{metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
 <small>Estimativa pelas tecnologias precificadas · {number(data.unpriced)} sem preço · análise não conta como estoque.</small></section>;
}

function Teams({teams,choose}) {
 return <details className="rc-list"><summary>Custódia por técnico · {teams.length}</summary>
 <div className="rc-scroll"><table><thead><tr>{["Técnico","Retirados","Estoque","Análise","Em bolsa","Valor em bolsa"].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{teams.map(row=><tr key={row.technician}><td><button type="button" onClick={()=>choose(row.technician)}>{row.technician}</button></td><td>{row.collected}</td><td>{row.stock}</td><td>{row.analysis}</td><td>{row.pending}</td><td>{money(row.amount)}</td></tr>)}</tbody></table></div></details>;
}

function Cases({data,page,change,select}){
 return <section className="rc-list">
 <header><h2>Registros · {number(data.total)}</h2>
 <div><button type="button" title="Página anterior" disabled={page<=1} onClick={()=>change(page-1)}><ChevronLeft size={18}/></button>
 {page} / {Math.max(1,Math.ceil(data.total/25))}
 <button type="button" title="Próxima página" disabled={page*25>=data.total} onClick={()=>change(page+1)}><ChevronRight size={18}/></button></div></header>
 {(data.items || []).map(item=><button className="rc-case" key={item.key} type="button" onClick={()=>select(item)}>
 <span><b>{item.name || "Sem identificação"}</b>{reference(item)} · {date(item.closed)}</span>
 <span><b>{item.product || "Sem equipamento vinculado"}</b>{item.serial}</span>
 <span><b>{item.tech || "Sem técnico vinculado"}</b>{item.city}</span>
 <strong style={{color:stages[item.state][2]}}>{stages[item.state][0]}<small>{date(item.received)}</small></strong>
 <b>{money(item.value)}</b><ChevronRight size={16}/>
 </button>)}
 {!data.items && <p>Nenhum registro para estes filtros.</p>}
 </section>;
}

function Physical({endpoint}) {
 const [filters,setFilters]=useState(()=>({from:today().slice(0,8)+"01",to:today(),days:7,page:1,state:"",channel:"",tech:"",search:""}));
 const [item,setItem]=useState(null);
 const [tick,refresh]=useState(0);
 const [data,setData]=useState(null);
 const [failed,setFailed]=useState(false);
 function update(patch){setFilters(old=>({...old,page:1,...patch}));}
 useEffect(()=>{
  let active=true;
  const timer=setTimeout(()=>{
   setData(null);
   setFailed(false);
   requestVpsApi("/"+endpoint+"/receipts?"+new URLSearchParams(filters)).then(result=>{
    if(active)setData(result);
   }).catch(()=>{if(active)setFailed(true);});
  },300);
  return ()=>{active=false;clearTimeout(timer);};
 },[filters,tick,endpoint]);
 useEffect(()=>{
  const timer=setInterval(()=>refresh(x=>x+1),data?.jobs?.history?.done?1800000:60000);
  return ()=>clearInterval(timer);
 },[data]);
 const history=data?.jobs?.history;
 return <>
 <div className="rc-filters">
 <label>Fechamento de<input type="date" min="2026-01-01" value={filters.from} onChange={e=>update({from:e.target.value})}/></label>
 <label>Até<input type="date" value={filters.to} onChange={e=>update({to:e.target.value})}/></label>
 <button type="button" onClick={()=>update({from:"2026-01-01",to:today()})}>Desde janeiro de 2026</button>
 <label>Canal<select value={filters.channel} onChange={e=>update({channel:e.target.value,tech:""})}>
 <option value="">Todos</option><option value="RETIRADA">Retirada</option><option value="REGIONAL">Regional</option><option value="AA">Agente autorizado</option><option value="LOJA">Loja</option></select></label>
 <label>Prazo em bolsa<select value={filters.days} onChange={e=>update({days:e.target.value})}>{[1,3,7,15,30].map(n=><option key={n} value={n}>{n} dias</option>)}</select></label>
 <label className="rc-query"><span><Search size={14}/> Pesquisa</span><input type="search" placeholder="Cliente, O.S., MAC ou técnico" value={filters.search} onChange={e=>update({search:e.target.value})}/></label>
 <button type="button" title="Atualizar consulta" onClick={()=>refresh(x=>x+1)}><RefreshCw size={17}/></button>
 </div>
 {filters.tech && <button type="button" className="rc-reset" onClick={()=>update({tech:"",state:""})}>{filters.tech} · Limpar técnico</button>}
 {failed && <p role="alert">Não foi possível consultar o período. Revise as datas ou atualize a consulta.</p>}
 {!data && !failed && <p role="status">Consultando a conciliação…</p>}
 {data && <>
 <p className="rc-context">{data.official?"Planilha oficial dos CADs · Última importação:":"Última consolidação:"} {date(data.jobs?.projection?.at)}</p>
 {!history?.done && <p className="rc-progress">Histórico parcial · {history?.end?"Processando períodos anteriores a "+date(history.end):"Preparando a primeira carga"}</p>}
 {data.jobs?.projection && <>
 <div className="rc-stage">
 <button type="button" aria-pressed={!filters.state} onClick={()=>update({state:""})}><Box size={18}/>{data.official?"O.S. fechadas":"O.S. e atendimentos"}<b>{number(data.orders)}</b></button>
 {Object.entries(stages).filter(([k])=>!data.official||!["analysis","bag"].includes(k)).map(([key,[label,Icon,color]])=><button key={key} type="button" style={{"--mark":color}} aria-pressed={filters.state===key} onClick={()=>update({state:filters.state===key?"":key})}><Icon size={18}/>{label}<b>{number(data[key])}</b></button>)}
 </div>
 {data.playground && <section className="rc-values">
 <h3>Playground · Entregas por devolução de comodato</h3>
 <dl>
 <div><dt>Movimentos no período</dt><dd>{number(data.playground.movements)}</dd></div>
 <div><dt>Entregues · séries únicas</dt><dd>{number(data.playground.equipment)}</dd></div>
 <div><dt>Transmissões rejeitadas</dt><dd>{number(data.playground.rejected)}</dd></div>
 <div><dt>Valor identificado</dt><dd>{money(data.playground.amount)}</dd></div>
 <div><dt>Com preço</dt><dd>{number(data.playground.equipment-data.playground.unpriced)}</dd></div>
 <div><dt>Sem preço</dt><dd>{number(data.playground.unpriced)}</dd></div>
 <div><dt>Em estoque de retorno</dt><dd>{number(data.playground.stock)}</dd></div>
 <div><dt>Valor recebido estimado</dt><dd>{money(data.playground.stock_amount)}</dd></div>
 <div><dt>Em análise</dt><dd>{number(data.playground.analysis)}</dd></div>
 <div><dt>Sem transferência</dt><dd>{number(data.playground.untouched)}</dd></div>
 <div><dt>Outros movimentos</dt><dd>{number(data.playground.other)}</dd></div>
 <div><dt>Para revisão</dt><dd>{number(data.playground.review)}</dd></div>
 </dl>
 <small>Por data do movimento. A devolução conta uma vez por série, mesmo com transmissão rejeitada. A entrada no estoque é uma etapa da mesma entrega.</small>
 </section>}
 {data.official?<CadTotals data={data}/>:<Balances data={data} days={filters.days}/>}
 {!data.official&&<Teams teams={data.teams || []} choose={tech=>update({tech,state:data.official?"waiting" :"bag"})}/>}
 <Cases data={data} page={filters.page} change={page=>update({page})} select={setItem}/>
 </>}
 </>}
 {item && <Evidence item={item} close={()=>setItem(null)}/>}
 </>;
}

export default function ReceiptCenter({children,recovery=false}){
 const [physical,setPhysical]=useState(true);
 return <div className="rc-page">
 <header className="rc-header"><div><small>Patrimônio · Logística</small><h1>{recovery?"Recuperação de ativos":"Central de conciliação"}</h1></div>
 <nav><a href="/estoque/recebimentos">Recebimentos em Estoque</a><button type="button" aria-pressed={physical} onClick={()=>setPhysical(true)}>Recebimento físico</button>
 <button type="button" aria-pressed={!physical} onClick={()=>setPhysical(false)}>{recovery?"Produção e estimativas":"Movimentações e relatórios"}</button></nav></header>
 {physical?<Physical endpoint={recovery?"equipment-recovery":"movimentacoes"}/>:<div className="rc-operation"><p className="rc-progress">Visão operacional. Vínculos de O.S. e notas de comodato não comprovam entrada no estoque.</p>{children}</div>}
 </div>;
}
