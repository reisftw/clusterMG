import {useEffect,useState} from "react";
import {AlertTriangle,ChevronLeft,ChevronRight,Download,RefreshCw,Search} from "lucide-react";
import {useAuthContext} from "../../../context/AuthContext";
import {hasPermission} from "../../../constants/roles";
import {requestVpsApi} from "../../../services/vpsApiClient";
import "./reconciliation.css";

const endpoint="/equipment-inventory/cad/review";
const names={all:"Pendências",different:"Divergências",missing:"Sem MAC",absent:"Não localizado",cycle:"Ciclo ambíguo",accepted:"Conciliados por evidência"};
const fmt=v=>Number(v||0).toLocaleString("pt-BR");
const displayDate=v=>/^\d{4}-\d\d-\d\d$/.test(v)?v.split("-").reverse().join("/"):"Data não validada";
function Comparison({row}){
 const [index,setIndex]=useState(0);
 const entry=row.options?.[index]||row.options?.[0];
 const label=row.kind==="near"?"11 de 12 caracteres":row.kind==="alternate"?"Outro identificador":names[row.kind];
 return <tr>
  <td><b>{row.number}</b><small>{row.closing}</small><span className={"case "+row.kind}>{label}</span></td>
  <td><b>({row.code||"–"}) {row.client||"Nome não informado"}</b><small>{row.city}</small><small>Técnico: {row.tech||"Não informado"}</small></td>
  <td><code>{row.serial||"Sem MAC"}</code><small>{row.model||"Modelo não informado"}</small>
   {row.report&&row.report!==row.serial&&<small>Relatório: {row.report}</small>}
   {row.phy&&<small>Phy Addr: {row.phy}</small>}{row.onu&&row.onu!==row.serial&&<small>Serial ONU: {row.onu}</small>}</td>
  <td>{entry?<><code>{String(entry.stock).split("").map((v,i)=>row.serial?.length===entry.stock.length&&row.serial[i]!==v?<mark key={i}>{v}</mark>:v)}</code>
   <small>{entry.model}</small><small>{entry.city}</small>
   {row.options.length>1&&<select aria-label={"Possíveis entradas "+row.number} value={index} onChange={e=>setIndex(Number(e.target.value))}>{row.options.map((x,i)=><option key={i} value={i}>{i+1} · {x.stock}</option>)}</select>}</>:<small>Sem entrada vinculada</small>}</td>
  <td>{entry?<><b>{entry.cad}</b><small>{displayDate(entry.day)}</small><small>Lote {entry.batch} · Linha {entry.line}</small>
   {Number(row.alternatives)>1&&<small>{fmt(row.alternatives)} possibilidades</small>}</>:"–"}</td>
 </tr>;
}
export default function Reconciliation(){
 const {currentUser}=useAuthContext();
 const manage=["patrimonio.manage","estoque.equipamentos.manage","manage_equipamentos"].some(p=>hasPermission(currentUser,p));
 const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
 const [filters,setFilters]=useState({from:today.slice(0,8)+"01",to:today,kind:"all",q:"",page:1});
 const [data,setData]=useState(null),[error,setError]=useState(""),[revision,refresh]=useState(0);
 const params=new URLSearchParams(filters).toString();
 const change=values=>{
  const next={...filters,page:1,...values};
  if(new URLSearchParams(next).toString()===params)return;
  setError("");
  setData(null);
  setFilters(next);
 };
 useEffect(()=>{
  let active=true;
  const timer=setTimeout(()=>requestVpsApi(endpoint+"?"+params).then(r=>{if(active)setData(r);}).catch(e=>{if(active)setError(e.message);}),300);
  return ()=>{active=false;clearTimeout(timer);};
 },[params,revision]);
 const counts={...data?.counts};
 counts.different=(counts.near||0)+(counts.alternate||0);
 counts.all=counts.different+(counts.absent||0)+(counts.missing||0)+(counts.cycle||0);
 counts.missing=data?.no_mac;
 return <main className="cad-review">
  <header><div><h1>Conciliação</h1><p>O.S. fechadas · Identificação do cliente e recebimento nos CADs</p></div>
   <button title="Atualizar" aria-label="Atualizar" onClick={()=>{setError("");setData(null);refresh(revision+1);}}><RefreshCw size={17}/></button>
   {manage&&data?.total>0&&<a href={"/api"+endpoint+"?"+params+"&download=1"}><Download size={17}/>Exportar XLSX</a>}</header>
  <div className="review-tools">
   <label>Fechamento de<input type="date" value={filters.from} onChange={e=>change({from:e.target.value})}/></label>
   <label>Até<input type="date" value={filters.to} onChange={e=>change({to:e.target.value})}/></label>
   <button onClick={()=>change({from:today.slice(0,4)+"-01-01",to:today})}>Ano atual</button>
   <label className="review-query"><span><Search size={14}/>Pesquisar</span><input type="search" maxLength={100} placeholder="Cliente, técnico, cidade, O.S. ou MAC" value={filters.q} onChange={e=>change({q:e.target.value})}/></label>
  </div>
  <nav aria-label="Situação da conciliação">{Object.entries(names).map(([key,name])=><button key={key} aria-pressed={filters.kind===key} onClick={()=>change({kind:key})}>
   <span>{key==="different"&&<AlertTriangle size={15}/>}{name}</span><strong>{data?fmt(counts[key]):"–"}</strong></button>)}</nav>
  {filters.kind==="different"&&<p role="note">Possíveis correspondências para conferência do estoque. Não contabilizadas como entrega.</p>}
  <section aria-live="polite">{error?<p role="alert">{error}</p>:!data?<p>Conferindo os registros…</p>:!data.total?<p>Nenhum equipamento para estes filtros.</p>:<>
   <div className="review-table"><table><thead><tr>{["O.S. / fechamento","Cliente / técnico","Identificação do cliente","Identificação no estoque","Origem no CAD"].map(t=><th key={t}>{t}</th>)}</tr></thead>
    <tbody>{data.items.map(row=><Comparison key={row.item} row={row}/>)}</tbody></table></div>
   <footer>{fmt(data.total)} itens · Página {filters.page} de {Math.ceil(data.total/30)}
    <button aria-label="Página anterior" onClick={()=>change({page:filters.page-1})} disabled={filters.page===1}><ChevronLeft size={17}/></button>
    <button aria-label="Próxima página" onClick={()=>change({page:filters.page+1})} disabled={filters.page*30>=data.total}><ChevronRight size={17}/></button></footer>
  </>}</section>
 </main>;
}
