import {useEffect,useState} from "react";
import {Download,UploadCloud,Warehouse,RefreshCw} from "lucide-react";
import {useAuthContext} from "../../../context/AuthContext";
import {hasPermission} from "../../../constants/roles";
import {requestVpsApi} from "../../../services/vpsApiClient";

const base="/equipment-inventory/cad";
const btn="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold disabled:opacity-50";
const field="min-w-0 rounded-lg border border-slate-200 bg-white p-2 text-sm";
const fmt=n=>Number(n||0).toLocaleString("pt-BR");
const stamp=x=>x?new Date(x).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):"Sem importação";
const columns={mac:"MAC",contract_mac:"MAC apenas no contrato",model:"Modelo",logistics:"Recebimento",cad:"CAD",received:"Entrada",condition:"Condição",number:"O.S.",closed:"Retirada",technician:"Técnico",city:"Cidade",days:"Dias",state:"Conciliação",reason:"Observação",batch:"Carga",line:"Linha"};
function History({runs,select}){
 return <div className="grid gap-2">{runs.map(r=><details className="bg-white rounded-lg border p-4 text-sm" key={r.id}>
 <summary className="cursor-pointer break-words font-semibold">#{r.id} · {r.status} · {stamp(r.started)} · {r.filename}</summary>
 <p className="my-3">Responsável: {r.actor} · {r.finished?Math.round((Date.parse(r.finished)-Date.parse(r.started))/1000)+" s":"Processando"}</p>
 <p>{r.result.error}</p>
 <div className="flex flex-wrap gap-4">{Object.entries({total:"Lidas",valid:"Válidas distintas",added:"Novas",existing:"Existentes",duplicates:"Repetidas",issues:"Inconsistências",changes:"Alterações",matched:"Conciliações",unlinked:"Novas sem vínculo",...Object.fromEntries(Object.keys(r.result.distribution||{}).map(c=>[c,c]))}).map(([k,v])=><span key={k}>{v}: <b>{fmt(r.result[k]??r.result.distribution?.[k])}</b></span>)}</div>
 <button type="button" className={btn+" mt-3"} onClick={()=>select(r.id)}>Ver registros novos</button>
 </details>)}</div>;
}
export default function CadReceipts(){
 const {currentUser}=useAuthContext();
 const manage=["estoque.equipamentos.manage","patrimonio.manage","manage_equipamentos"].some(p=>hasPermission(currentUser,p));
 const [tab,setTab]=useState("Recebimentos");
 const [filters,setFilters]=useState({});
 const [page,setPage]=useState(1);
 const [summary,setSummary]=useState({});
 const [result,setResult]=useState(null);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const [tick,setTick]=useState(0);
 const refresh=()=>setTick(t=>t+1);
 const latest=summary.runs?.[0];
 const running=latest&&!latest.finished;
 const uploadLabel=running?latest.status:"Importar planilha · XLSX";
 const issues=tab==="Inconsistências";
 const history=tab==="Importações";
 const query=new URLSearchParams({...filters,page,...(issues?{issues:1}:{})}).toString();
 useEffect(()=>{
  let active=true;
  requestVpsApi(base+"/summary").then(r=>{if(active)setSummary(r);}).catch(e=>{if(active)setError(e.message);});
  const timer=setTimeout(refresh,running?3500:60000);
  return ()=>{active=false;clearTimeout(timer);};
 },[tick,running]);
 useEffect(()=>{
  if(history)return;
  let active=true;
  setResult(null);
  const timer=setTimeout(()=>requestVpsApi(base+"?"+query).then(r=>{if(active)setResult(r);}).catch(e=>{if(active)setError(e.message);}),250);
  return ()=>{active=false;clearTimeout(timer);};
 },[query,history,summary.updated,tick]);
 function change(k,v){setPage(1);setFilters(f=>({...f,[k]:v}));}
 function open(name,filter={}){setTab(name);setFilters(filter);setPage(1);setError("");}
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
   open("Importações");refresh();
  }
  catch(e){setError(e.message);}
  finally{setBusy(false);}
 }
 const headings=Object.keys(columns).filter(k=>!issues||["cad","line","mac","received","reason","batch"].includes(k));
 return <main className="mx-auto max-w-screen-2xl min-w-0 space-y-4 p-3 text-slate-900 md:p-6">
 <header className="flex flex-wrap items-center justify-between gap-4">
 <div><div className="flex items-center gap-2 text-sm font-bold text-blue-700"><Warehouse size={18}/>Logística · CADs</div>
 <h1 className="text-2xl font-bold">Recebimentos em Estoque</h1><p className="text-sm text-slate-600">Planilha oficial · Última atualização: {stamp(summary.updated)}</p></div>
 <div className="flex flex-wrap gap-2"><button type="button" className={btn} title="Atualizar" onClick={refresh}><RefreshCw size={16}/></button>
 {manage&&<label className={btn+" cursor-pointer bg-blue-700 text-white"} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void send(e.dataTransfer.files[0]);}}>
 <UploadCloud size={18}/>{busy?"Enviando "+progress+"%":uploadLabel}
 <input className="sr-only" type="file" accept=".xlsx" disabled={busy||running} onChange={e=>{void send(e.target.files[0]);e.target.value="";}}/></label>}</div></header>
 {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
 <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
 {Object.entries({"Recebimentos":summary.total,"MACs distintos":summary.distinct_macs,"Itens conciliados":summary.matched,"Entradas sem O.S.":summary.total-summary.matched,"Itens aguardando confirmação":summary.pending,"O.S. parciais":summary.partial,"Inconsistências":summary.issues,"Novos na última carga":summary.runs?.find(r=>r.finished&&r.result.added!=null)?.result.added}).map(([label,n])=><div key={label} className="rounded-lg border bg-white p-4 shadow-sm"><p className="text-sm text-slate-600">{label}</p><strong className="text-2xl text-blue-800">{summary.total==null?"…":fmt(n)}</strong></div>)}
 </section>
 <div className="flex flex-wrap gap-2">{Object.entries(summary.distribution||{}).map(([cad,n])=><button type="button" className={btn+" bg-white"} key={cad} onClick={()=>open("Recebimentos",{cad})}>{cad} · {fmt(n)}</button>)}</div>
 <nav className="flex flex-wrap gap-2">{["Recebimentos","Importações",...(manage?["Inconsistências"]:[])].map(t=><button type="button" key={t} className={btn+(t===tab?" bg-blue-100 text-blue-800":" bg-white")} onClick={()=>open(t)}>{t}</button>)}
 {manage&&!history&&<a className={btn+" ml-auto bg-white"} href={"/api"+base+"?"+query+"&download=1"}><Download size={16}/>CSV</a>}</nav>
 {history?<History runs={summary.runs||[]} select={batch=>open("Recebimentos",{batch})}/>:<>
 <section className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
 {(issues?["mac","batch"]:["mac","number","city","technician","model","condition","batch","from","to"]).map(k=><label key={k} className="grid gap-1 text-xs">{columns[k]||(k==="from"?"Entrada desde":"Entrada até")}<input className={field} type={["from","to"].includes(k)?"date":"search"} value={filters[k]||""} onChange={e=>change(k,e.target.value)}/></label>)}
 {Object.entries({cad:Object.keys(summary.distribution||{}),...(!issues?{logistics:["Recebido em estoque","Aguardando confirmação"],state:["Conciliado","Parcial","Sem correspondência","Revisão","Pendente","Sem MAC"]}:{})}).map(([k,opts])=><label key={k} className="grid gap-1 text-xs">{columns[k]}<select className={field} value={filters[k]||""} onChange={e=>change(k,e.target.value)}><option value="">Todos</option>{opts.map(v=><option key={v}>{v}</option>)}</select></label>)}
 <button type="button" className={btn+" self-end bg-white"} onClick={()=>open(tab)}>Limpar filtros</button></section>
 <div className="overflow-x-auto rounded-lg border bg-white"><table className="w-full whitespace-nowrap text-left text-sm"><thead className="bg-slate-100"><tr>{headings.map(k=><th key={k} className="p-3">{columns[k]}</th>)}</tr></thead>
 <tbody>{result?.items.map(r=><tr className="border-t hover:bg-blue-50" key={r.id||r.number+":"+r.mac}>{headings.map(k=><td className="p-3" key={k}>{r[k]??"—"}</td>)}</tr>)}</tbody></table>
 {!result?.items.length&&<p className="p-5">{result?"Nenhum registro encontrado.":"Consultando…"}</p>}</div>
 <footer className="flex flex-wrap items-center justify-end gap-3 text-sm">{fmt(result?.total)} registros
 <button type="button" className={btn} disabled={page===1} onClick={()=>setPage(page-1)}>Anterior</button>{page}
 <button type="button" className={btn} disabled={!result||page*30>=result.total} onClick={()=>setPage(page+1)}>Próxima</button></footer></>}
 </main>;
}
