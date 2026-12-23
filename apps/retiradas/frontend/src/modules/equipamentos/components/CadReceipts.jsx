import {useEffect,useState} from "react";
import {Download,UploadCloud,RefreshCw,ClipboardCheck,Package,PackageCheck,Clock3,ChevronLeft,ChevronRight} from "lucide-react";
import {useAuthContext} from "../../../context/AuthContext";
import {hasPermission} from "../../../constants/roles";
import {requestVpsApi} from "../../../services/vpsApiClient";

const base="/equipment-inventory/cad";
const btn="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold disabled:opacity-50";
const fmt=n=>Number(n||0).toLocaleString("pt-BR");
const stamp=x=>x?new Date(x).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):"Sem importação";
import "./withdrawals.css";
const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date());
const defaults={from:today.slice(0,8)+"01",to:today};
const columns={channel:"Canal",order_state:"Conciliação",number:"O.S. / atendimento",mac:"MAC",model:"Equipamento",logistics:"Situação",closed:"Fechamento",received:"Entrada",cad:"CAD",days:"Prazo",technician:"Técnico",city:"Cidade",regional:"Regional",condition:"Condição",state:"Conciliação",reason:"Observação",contract_mac:"MAC só no contrato",batch:"Carga",line:"Linha"};
const names=["CAD Betim","CAD Campo Belo","CAD Samonte","CAD Patrocínio","CAD Uberlândia"];
const pct=(n,d)=>d?(100*n/d).toLocaleString("pt-BR",{maximumFractionDigits:1})+"%":"—";
const tabs=[["total","Todos",""],["matched","Entregues","Recebido em estoque"],["pending","Não conciliados","Aguardando confirmação"]];
function Charts({s,choose}){
 const entries=Object.entries({...Object.fromEntries(names.map(k=>[k,0])),...s.distribution});
 const max=Math.max(1,...entries.map(([,n])=>n));
 const cards=[
 [ClipboardCheck,"Ordens de retirada fechadas","orders","Ordens distintas no período"],
 [Package,"Equipamentos retirados","total","Vinculados às ordens fechadas"],
 [PackageCheck,"Equipamentos entregues","matched","Conciliados com o estoque"],
 [Clock3,"Não conciliados","pending","Sem recebimento conciliado"]];
 return <>
 <div className="wr-cards">{cards.map(([Icon,title,k,note])=><button key={k} onClick={()=>choose(k)}>
 <Icon size={20}/><span>{title}</span><strong>{fmt(s[k])}</strong><small>{note}</small></button>)}</div>
 <div className="wr-plots">
 <section><h2>Entrega dos equipamentos retirados</h2>
 <div className="wr-share">
 <button className="wr-ring" onClick={()=>choose("matched")} aria-label="Detalhar entregues" style={{background:s.total?"conic-gradient(var(--ok) "+100*s.matched/s.total+"%, var(--wait) 0)":"var(--line)"}}>
 <span><strong>{pct(s.matched,s.total)}</strong>Entregues</span></button>
 <div>{[tabs[1],tabs[2],tabs[0]].map(([k,label])=><button key={k} onClick={()=>choose(k)}><span>{k==="total"?"Total retirado":label}</span><b>{fmt(s[k])}</b></button>)}</div>
 </div><small>Prazo médio de entrega: {s.days==null?"—":Number(s.days).toLocaleString("pt-BR")+" dias"}</small>
 </section>
 <section><h2>Entregas por CAD</h2>{entries.map(([cad,n])=><button className="wr-bar" key={cad} onClick={()=>choose("matched",cad)} disabled={!n}><span>{cad}</span><b>{fmt(n)}</b><i><i style={{width:100*n/max+"%"}}/></i></button>)}</section>
 </div>
 <button className="wr-store inline-flex items-center gap-2 font-semibold text-blue-600" onClick={()=>choose("stores")}>Entregas em loja · {fmt(s.stores)} atendimentos</button>
 <p><strong>{fmt(Number(s.orders)+Number(s.stores))} entregas</strong> · {fmt(s.orders)} O.S. e {fmt(s.stores)} em loja · Último recebimento na planilha: {s.last_receipt?.split("-").reverse().join("/") || "Sem data"}</p>
 <p>Não conciliados: {fmt(s.invalid)} sem MAC · {fmt(s.absent)} com MAC fora da planilha · {fmt(s.disputed)} com ciclos a revisar</p>
 <details><summary>Conciliação das O.S. · {pct(s.complete,s.orders)} integrais · {fmt(s.partial)} parciais · {fmt(s.unconfirmed)} sem confirmação</summary>
 <p>{fmt(s.complete)} integrais · {fmt(s.unidentified)} O.S. sem MAC identificado · {fmt(s.invalid)} itens pendentes sem MAC válido · {fmt(s.missing)} registros sem equipamento identificado.</p></details>
 </>;
}
function cell(row,k){
 const v=row[k];
 if(k==="channel")return v==="LOJA"?"Loja":v==="AA"?"Agente":v==="REGIONAL"?"Regional":"Retirada";
 if(k==="number")return v.replace(/^loja:/,"Loja ");
 if(k==="logistics")return <span className={row.id?"wr-ok":"wr-wait"}>{row.id?"Entregue":row.mac?(row.reason||"Aguardando confirmação"):"Pendente · sem MAC"}</span>;
 if(k==="days"&&v!=null)return v+" d";
 if(["closed","received"].includes(k)&&/^\d{4}-\d{2}-\d{2}$/.test(v))return v.split("-").reverse().join("/");
 return v||"—";
}
function History({runs,select}){
 return <div className="grid gap-2">{runs.map(r=><details className="bg-white rounded-lg border p-4 text-sm" key={r.id}>
 <summary className="cursor-pointer break-words font-semibold">#{r.id} · {r.status} · {stamp(r.started)} · {r.filename}</summary>
 <p className="my-3">Responsável: {r.actor} · {r.finished?Math.round((Date.parse(r.finished)-Date.parse(r.started))/1000)+" s":"Processando"}</p>
 <p>{r.result.error}</p>
 {r.result.storeQueued!=null&&r.status!=="Já importado"&&<p className="my-2">Loja: {fmt(r.result.storeConfirmed)} confirmados por contrato nesta carga · {fmt(r.result.storeQueued)} consultas antecipadas no HubSoft</p>}
 <div className="flex flex-wrap gap-4">{Object.entries({total:"Lidas",valid:"Válidas distintas",added:"Novas",existing:"Existentes",duplicates:"Repetidas",issues:"Inconsistências",changes:"Alterações",matched:"Vínculos gerados neste lote",unlinked:"Novas sem vínculo",...Object.fromEntries(Object.keys(r.result.distribution||{}).map(c=>[c,c]))}).map(([k,v])=><span key={k}>{v}: <b>{fmt(r.result[k]??r.result.distribution?.[k])}</b></span>)}</div>
 <button type="button" className={btn+" mt-3"} onClick={()=>select(r.id)}>Ver itens conciliados da carga</button>
 </details>)}</div>;
}
export default function CadReceipts(){
 const {currentUser}=useAuthContext();
 const manage=["estoque.equipamentos.manage","patrimonio.manage","manage_equipamentos"].some(p=>hasPermission(currentUser,p));
 const [panel,setPanel]=useState("Operação");
 const [filters,setFilters]=useState(defaults);
 const [detail,setDetail]=useState({key:"total",cad:""});
 const [page,setPage]=useState(1);
 const [summary,setSummary]=useState(null);
 const [runs,setRuns]=useState([]);
 const [result,setResult]=useState(null);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const [tick,setTick]=useState(0);
 const refresh=()=>setTick(t=>t+1);
 const running=runs[0]&&!runs[0].finished;
 const notes=panel==="Dados complementares";
 const issues=panel==="Inconsistências"||notes, operation=panel==="Operação", orders=["orders","stores"].includes(detail.key);
 const common=new URLSearchParams(filters).toString();
 const [invalid,setInvalid]=useState(false);
 const query=new URLSearchParams(issues?{issues:1,page,notes:notes?"1":"0",invalid:invalid&&!notes?"1":"0"}:{...filters,page,scope:orders?detail.key:"items",cad:detail.cad,logistics:tabs.find(([k])=>k===detail.key)?.[2]||""}).toString();
 useEffect(()=>{
  let active=true;
  if(manage)requestVpsApi(base+"/history").then(r=>{if(active)setRuns(r);}).catch(e=>{if(active)setError(e.message);});
  const timer=setTimeout(refresh,running?3500:60000);
  return ()=>{active=false;clearTimeout(timer);};
 },[tick,running,manage]);
 useEffect(()=>{
  if(!operation)return;
  let active=true;
  const timer=setTimeout(()=>requestVpsApi(base+"/summary?"+common).then(r=>{if(active)setSummary(r);}).catch(e=>{if(active)setError(e.message);}),250);
  return ()=>{active=false;clearTimeout(timer);};
 },[common,operation,tick]);
 useEffect(()=>{
  if(panel==="Importações")return;
  let active=true;
  setResult(null);
  const timer=setTimeout(()=>requestVpsApi(base+"?"+query).then(r=>{if(active)setResult(r);}).catch(e=>{if(active)setError(e.message);}),250);
  return ()=>{active=false;clearTimeout(timer);};
 },[query,panel,tick]);
 function choose(key,cad=""){
  setDetail({key,cad});setPage(1);
  document.getElementById("wr-list")?.scrollIntoView({block:"start"});
 }
 function change(next){setFilters(next);setPage(1);setDetail({key:"total",cad:""});setError("");}
 async function send(file){
  if(!file||running||busy)return;
  if(!file.size||!/\.xlsx$/i.test(file.name)||file.size>52428800){setError("Selecione um XLSX de até 50 MB.");return;}
  setBusy(true);setError("");
  setProgress(0);
  try{
   const step=4*1024*1024;
   let upload="";
   for(let offset=0;offset<file.size;offset+=step){
    const body=new FormData();
    body.append("file",file.slice(offset,offset+step),file.name);
    const params=new URLSearchParams({offset,total:file.size,upload});
    const response=await requestVpsApi(base+"?"+params,{method:"POST",body});
    upload=response.upload||"";
    setProgress(Math.min(100,Math.round((offset+step)*100/file.size)));
   }
   setPanel("Importações");refresh();
  }
  catch(e){setError(e.message);}
  finally{setBusy(false);}
 }
 const headings=issues?["batch","cad","line","mac","received","reason"]:orders?["number","closed","technician","city","regional","order_state"]:Object.keys(columns);
 return <main className="wr">
 <header><div><h1>Equipamentos</h1><p>Acompanhamento das retiradas e entregas ao estoque.</p></div>
 <div><small>Estoque atualizado em {stamp(summary?.updated)}</small>
 <button className={btn} title="Atualizar" onClick={refresh}><RefreshCw size={16}/></button>
 {manage&&<label className={btn+" wr-upload"} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void send(e.dataTransfer.files[0]);}}>
 <UploadCloud size={17}/>{busy?"Enviando "+progress+"%":running?runs[0].status:"Importar planilha"}
 <input className="sr-only" type="file" accept=".xlsx" disabled={busy||running} onChange={e=>{void send(e.target.files[0]);e.target.value="";}}/></label>}</div></header>
 {manage&&<nav>{["Operação","Importações","Inconsistências","Dados complementares"].map(name=><button key={name} aria-pressed={panel===name} onClick={()=>{setPanel(name);setPage(1);setError("");}}>{name}</button>)}</nav>}
 {error&&<p role="alert">{error}</p>}
 {manage&&runs[0]?.accumulated!=null&&!issues&&<div className="flex flex-wrap gap-x-8 gap-y-2 rounded-lg border bg-white p-4 text-sm text-slate-800">
  <span>Equipamentos conciliados desde 01/01/2026 · O.S. e loja <strong className="ml-2 text-xl text-emerald-700">{fmt(runs[0].accumulated)}</strong></span>
  <span>Novos vínculos na última importação <strong className="ml-2 text-xl">{running?"Processando":fmt(runs[0].result?.matched)}</strong></span>
 </div>}
 {operation&&<>
 <div className="wr-filter">
 {Object.entries({from:"Fechamento de",to:"Até",regional:"Regional",city:"Cidade",technician:"Técnico",number:"O.S.",mac:"MAC"}).map(([k,label])=>{
 const opts={regional:summary?.regions||[],city:summary?.cities||[],technician:summary?.technicians||[]}[k];
 const props={value:filters[k]||"",onChange:e=>change({...filters,[k]:e.target.value})};
 return <label key={k}>{label}{opts?<select {...props}><option value="">Todos</option>{opts.map(v=><option key={v}>{v}</option>)}</select>:<input {...props} type={k==="from"||k==="to"?"date":"search"} placeholder="Pesquisar"/>}</label>;
 })}
 <button className={btn} onClick={()=>change(defaults)}>Limpar</button>
 {filters.batch&&<span>Carga #{filters.batch}</span>}</div>
 {summary?<Charts s={summary} choose={choose}/>:<div className="wr-loading" aria-label="Carregando indicadores"/>}
 </>}
 {panel==="Importações"?<History runs={runs} select={batch=>{change({batch});setPanel("Operação");}}/>:<section id="wr-list">
 <header><h2>{issues?panel:orders?detail.key==="stores"?"Entregas em loja":"Ordens fechadas":"Detalhamento dos equipamentos"}{operation&&detail.cad?" · "+detail.cad:""}</h2>
 {manage&&<a className={btn} href={"/api"+base+"?"+query+"&download="+(issues?"xlsx":"1")}><Download size={16}/>{issues?"Exportar XLSX por CAD":"CSV"}</a>}</header>
 {notes&&<p className="px-4 text-sm">Última carga concluída · Diferenças de plano e descrição não impedem a conciliação. O modelo do HubSoft tem prioridade.</p>}
 {issues&&!notes&&<><p className="px-4 text-sm">Última carga concluída · Contagem por linha da planilha.</p>
 <nav><button aria-pressed={!invalid} onClick={()=>{setInvalid(false);setPage(1);}}>Todas as inconsistências</button>
 <button aria-pressed={invalid} onClick={()=>{setInvalid(true);setPage(1);}}>MAC inválido ({result?fmt(result.invalid):"..."})</button></nav></>}
 {operation&&summary&&<nav>{tabs.map(([k,v])=><button key={k} aria-pressed={detail.key===k&&!detail.cad} onClick={()=>choose(k)}>{v} ({fmt(summary[k])})</button>)}</nav>}
 <div className="wr-scroll"><table><thead><tr>{headings.map(k=><th key={k}>{columns[k]}</th>)}</tr></thead>
 <tbody>{result?.items.map(r=><tr key={r.item||r.id}>{headings.map(k=><td key={k} data-label={columns[k]}>{orders&&k==="number"?<button onClick={()=>change({...filters,number:r.number,mac:""})}>{r.number.replace(/^loja:/,"")}</button>:cell(r,k)}</td>)}</tr>)}</tbody></table></div>
 {!result&&!error&&<div className="wr-loading" aria-label="Consultando"/>}
 {result&&!result.items.length&&<p className="p-5">Nenhum registro encontrado para estes filtros.</p>}
 <footer>{fmt(result?.total)} registros
 <button className={btn} title="Anterior" disabled={page===1} onClick={()=>setPage(page-1)}><ChevronLeft size={16}/></button>{page} de {Math.max(1,Math.ceil((result?.total||0)/30))}
 <button className={btn} title="Próxima" disabled={!result||page*30>=result.total} onClick={()=>setPage(page+1)}><ChevronRight size={16}/></button></footer></section>}
 </main>;
}
