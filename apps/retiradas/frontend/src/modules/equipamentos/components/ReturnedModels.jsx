import ModalShell from "../../../components/ui/ModalShell";
import ClassificationList from "./ClassificationList";
import {useEffect,useState} from "react";
import {Boxes,RefreshCw,ChevronLeft,ChevronRight} from "lucide-react";
import {requestVpsApi} from "../../../services/vpsApiClient";
const zone="America/Sao_Paulo";
const day=()=>new Date().toLocaleDateString("sv-SE",{timeZone:zone});
const fmt=n=>n.toLocaleString("pt-BR");
const stamp=t=>new Date(t).toLocaleString("pt-BR",{timeZone:zone,dateStyle:"short",timeStyle:"short"});
const field="rounded-lg border border-slate-200 bg-white p-2 text-sm min-w-0";
const button="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold disabled:opacity-40 hover:bg-blue-50";

function Clients({type,region,from,to,close}){
 const [page,setPage]=useState(1);
 const [data,setData]=useState(null);
 useEffect(()=>{
  let active=true;
  const params=new URLSearchParams({type,region,from,to,page});
  requestVpsApi("/equipment-inventory/returned-models?"+params)
   .then(result=>{if(active)setData({...result,page});})
   .catch(()=>{if(active)setData({error:true,page});});
  return ()=>{active=false;};
 },[type,region,from,to,page]);
 return <ModalShell contentClassName="eq-dialog" bodyClassName="eq-body" headerClassName="eq-dialog-head" title={type+" · "+(region||"Todas as regionais")} onClose={close} size="2xl">
 {data?.page!==page?<p>Consultando entregas...</p>:data.error?<p>Erro ao consultar clientes.</p>:<>
 <div className="max-h-[60vh] overflow-auto divide-y">{data.rows.map(r=><div className="py-3 break-words text-sm" key={r.key+":"+r.ordinality}>
 <strong>({r.code||"Sem código"}) {r.name||"Nome não informado"}</strong>
 <p>{r.units} × {r.product}</p><p>{r.city} · {r.regional} · {stamp(r.closed)}</p>
 <p className="text-xs text-blue-700">{r.key.replace("loja:","Atendimento ").replace("os:","O.S. ")} · {r.inferred?"Contrato via "+r.inferred:r.manual?"Classificação manual":r.movement?r.movementType+" #"+r.movement:"Retirada registrada"}</p>
 </div>)}</div>
 <footer className="flex items-center gap-3 mt-3"><button type="button" className={button} disabled={page===1} onClick={()=>setPage(page-1)}>Anterior</button>{page} / {Math.max(1,Math.ceil(data.total/25))}<button type="button" className={button} disabled={page*25>=data.total} onClick={()=>setPage(page+1)}>Próxima</button></footer></>}
 </ModalShell>;
}

export default function ReturnedModels(){
 const [mode,modeSet]=useState("Hoje");
 const [dates,setDates]=useState([day(),day()]);
 const [tick,refresh]=useState(0);
 const [result,save]=useState(null);
 const [category,choose]=useState("");
 const [term,search]=useState("");
 const [page,go]=useState(1);
 const today=day();
 const yesterday=new Date(Date.parse(today+"T12:00:00Z")-86400000).toISOString().slice(0,10);
 const ranges={"Hoje":[today,today],"Ontem":[yesterday,yesterday],"Mês atual":[today.slice(0,8)+"01",today],"Período":dates};
 const [from,to]=ranges[mode];
 const [region,setRegion]=useState("");
 const [detail,setDetail]=useState("");
 const key=from+":"+to+":"+region;
 const valid=from && to && from<=to && Date.parse(to)-Date.parse(from)<366*86400000;
 useEffect(()=>{
  const id=setInterval(()=>refresh(i=>i+1),1800000);
  return ()=>clearInterval(id);
 },[]);
 useEffect(()=>{
  if(!valid)return;
  let active=true;
  requestVpsApi("/equipment-inventory/returned-models?"+new URLSearchParams({from,to,region})).then(data=>{
   if(active)save({key,...data});
  }).catch(()=>{if(active)save({key,error:true});});
  return ()=>{active=false;};
 },[from,to,key,tick,valid,region]);
 const data=result?.key===key?result:null;
 const all=data?.items||[];
 const groups=new Map();
 for(const item of all)groups.set(item.category,(groups.get(item.category)||0)+item.units);
 const list=all.filter(r=>(!category||r.category===category) && (r.product+" "+(r.technology||"")).toLowerCase().includes(term.trim().toLowerCase()));
 const sum=k=>list.reduce((n,r)=>n+r[k],0);
 const total=sum("units");
 const pages=Math.max(1,Math.ceil(list.length/15));
 const current=Math.min(page,pages);
 function reset(){choose("");search("");go(1);}
 return <main className="eq-space eq-models space-y-5">
 <header className="flex flex-wrap items-center justify-between gap-3">
 <div><div className="flex items-center gap-2 text-xs font-bold uppercase text-blue-600"><Boxes size={18}/>Equipamentos · HubSoft</div>
 <h1 className="mt-1 text-2xl font-bold">Modelos retirados</h1>
 <p className="text-sm text-slate-500">O.S. finalizadas e entregas em loja por data de fechamento</p></div>
 <div className="flex items-center gap-3 text-xs text-slate-500">{data?.updatedAt&&"Atualizado em "+stamp(data.updatedAt)} · A cada 30 min
 <button className={button} title="Atualizar consulta" onClick={()=>refresh(i=>i+1)}><RefreshCw size={16}/></button></div></header>
 <div className="flex flex-wrap items-center gap-2">{Object.keys(ranges).map(x=><button key={x} aria-pressed={mode===x} className={button+(mode===x?" bg-blue-600 text-white hover:text-blue-800":" bg-white")} onClick={()=>{modeSet(x);reset();}}>{x}</button>)}
 {[from,to].map((date,i)=><label key={i?"fim":"inicio"} className="text-sm">{i?"Até ":"De "}<input type="date" min="2026-01-01" max={today} className={field} value={date} onChange={e=>{setDates(i?[from,e.target.value]:[e.target.value,to]);modeSet("Período");reset();}}/></label>)}</div>
 {!valid?<p>Selecione um período de até 366 dias.</p>:!data?<p>Consultando devoluções…</p>:data.error?<p role="alert">Não foi possível consultar as devoluções. Tente novamente.</p>:<>
 {data.inferred>0&&<p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Em {fmt(data.inferred)} entregas, o modelo veio do contrato. O vínculo identifica o aparelho, mas não confirma a saída física.</p>}
 {(data.empty_contracts>0||data.unknown_products>0)&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Sem produtos no contrato: <b>{fmt(data.empty_contracts)}</b> · Produtos sem modelo reconhecido: <b>{fmt(data.unknown_products)}</b></p>}
 {data.pending>0&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{fmt(data.pending)} entregas aguardam leitura dos itens no HubSoft.</p>}
 <div className="grid gap-3 sm:grid-cols-3">{[["Aparelhos identificados",total,"text-blue-700"],["Entregas do período",data.deliveries,"text-slate-900"],["Sem modelo identificado",data.deliveries-data.identified-data.pending,"text-amber-700"]].map(([label,n,color])=><div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm" key={label}><p className="text-sm font-medium text-slate-500">{label}</p><strong className={"text-3xl "+color}>{fmt(n)}</strong></div>)}</div>
 <section className="rounded-lg border bg-white p-4"><h2 className="font-bold mb-3">Entregas por regional</h2>
 <div className="flex flex-wrap gap-2">{[{regional:""},...(data.regions||[])].map(r=><button type="button" key={r.regional} aria-pressed={region===r.regional} className={button+(region===r.regional?" bg-blue-50 text-blue-700":"")} onClick={()=>{setRegion(r.regional);reset();}}>{r.regional||"Todas"}{r.regional&&<span className="block text-xs">{fmt(r.deliveries)} entregas · {fmt(r.units)} aparelhos</span>}</button>)}</div></section>
 {detail&&<Clients type={detail} region={region} from={from} to={to} close={()=>setDetail("")}/>}
 <ClassificationList region={region} key={key} from={from} to={to} onSaved={()=>refresh(i=>i+1)} pending={data.pending} missing={data.deliveries-data.identified-data.pending}/>
 <div className="flex flex-wrap gap-2">{[["",all.reduce((n,r)=>n+r.units,0)],...groups].map(([name,n])=><button key={name} className={button+(category===name?" bg-blue-50 text-blue-700":" bg-white")} onClick={()=>{choose(name);setDetail(name);go(1);}}>{name||"Todos"} · {fmt(n)}</button>)}</div>
 <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
 <header className="flex flex-wrap items-center justify-between gap-2 p-4"><h2 className="font-bold">Distribuição por modelo</h2><input type="search" aria-label="Pesquisar modelo ou tecnologia" placeholder="Modelo ou tecnologia" className={field} value={term} onChange={e=>{search(e.target.value);go(1);}}/></header>
 {list.slice((current-1)*15,current*15).map(r=><div key={r.category+":"+r.product+":"+r.technology} className="grid items-center gap-3 border-t border-slate-100 px-4 py-3 md:grid-cols-[2fr_1fr]">
 <div className="min-w-0 break-words text-sm"><strong>{r.product}</strong><p className="text-xs text-slate-500">{r.category} · {r.technology||"Sem classificação"} · Última retirada: {stamp(r.latest)}</p></div>
 <div><div className="flex justify-between text-sm"><b className="text-blue-700">{fmt(r.units)} equipamentos</b><span>{fmt(r.deliveries)} entregas</span></div><div className="mt-2 h-1.5 rounded bg-slate-100"><div className="h-full rounded bg-blue-600" style={{width:100*r.units/Math.max(1,total)+"%"}}/></div></div></div>)}
 {!list.length&&<p className="p-5">Nenhum modelo encontrado.</p>}
 <footer className="flex items-center justify-end gap-3 border-t p-3 text-sm"><button className={button} title="Anterior" disabled={current<=1} onClick={()=>go(current-1)}><ChevronLeft size={16}/></button>{current} de {pages}<button title="Próxima" className={button} disabled={current>=pages} onClick={()=>go(current+1)}><ChevronRight size={16}/></button></footer>
 </section></>}
 </main>;
}
import "./equipment-workspace.css";
