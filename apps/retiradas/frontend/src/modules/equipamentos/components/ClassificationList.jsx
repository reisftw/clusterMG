import {useEffect,useState} from "react";
import {ChevronLeft,ChevronRight,Trash2,Plus} from "lucide-react";
import {hasPermission} from "../../../constants/roles";
import {useAuthContext} from "../../../context/AuthContext";
import {requestVpsApi} from "../../../services/vpsApiClient";

const field="rounded-lg border border-slate-200 p-2 text-sm bg-white max-w-full min-w-0";
const action="rounded-lg bg-blue-600 text-white px-3 py-2 text-sm font-semibold disabled:opacity-50";
const root="/equipment-inventory/returned-models/";
const empty=()=>({localId:crypto.randomUUID(),category:"",product:"",technology:"",units:1});
function Editor({row,data,done,cancel}){
 const [items,setItems]=useState(row.items?.length?row.items.map(item=>({...item,localId:crypto.randomUUID()})):[empty()]);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 function change(i,p){setItems(old=>old.map((item,j)=>i===j?{...item,...p}:item));}
 async function submit(list){
  setBusy(true);
  try{
   const {key,code,closed,revision}=row;
   await requestVpsApi(root+"classification",{method:"PUT",body:JSON.stringify({key,code,closed,revision,items:list})});
   done();
  }catch(e){setError(e.message||"Erro ao salvar.");setBusy(false);}
 }
 return <form className="mt-3 space-y-3 rounded-lg bg-blue-50 p-3" onSubmit={e=>{e.preventDefault();void submit(items);}}>
 {items.map((item,i)=><div key={item.localId} className="flex flex-wrap items-end gap-2">
 <label>Categoria<select required className={field+" block"} value={item.category} onChange={e=>change(i,{category:e.target.value})}><option value="">Selecione</option>{data.categories.map(x=><option key={x}>{x}</option>)}</select></label>
 <label>Tecnologia<select required className={field+" block"} value={item.technology} onChange={e=>change(i,{technology:e.target.value})}><option value="">Selecione</option>{data.technologies.map(x=><option key={x} value={x}>{x==="NAO_IDENTIFICADO"?"Não identificada":x}</option>)}</select></label>
 <label className="flex-1 min-w-36">Modelo<input className={field+" block w-full"} placeholder="Opcional" maxLength={180} value={item.product} onChange={e=>change(i,{product:e.target.value})}/></label>
 <label>Quantidade<input className={field+" block w-24"} required type="number" min="1" max="100" value={item.units||""} onChange={e=>change(i,{units:Number(e.target.value)})}/></label>
 {items.length>1&&<button type="button" title="Remover aparelho" className={field} onClick={()=>setItems(items.filter((_,j)=>i!==j))}><Trash2 size={16}/></button>}
 </div>)}
 <div className="flex flex-wrap gap-2"><button className={field} type="button" disabled={items.length>=30} onClick={()=>setItems([...items,empty()])}><Plus className="inline" size={16}/> Adicionar aparelho</button>
 <button type="submit" className={action} disabled={busy}>Salvar classificação</button>
 <button className={field} type="button" disabled={busy} onClick={cancel}>Cancelar</button>
 {row.items?.length>0&&<button type="button" className={field} disabled={busy} onClick={()=>{if(window.confirm("Voltar à identificação automática?"))void submit([]);}}>Desfazer classificação</button>}</div>
 {error&&<p role="alert">{error}</p>}</form>;
}
export default function ClassificationList({from,to,region,onSaved,missing,pending}){
 const {currentUser}=useAuthContext();
 const [mode,setMode]=useState("");
 const [term,setTerm]=useState("");
 const [page,setPage]=useState(1);
 const [tick,setTick]=useState(0);
 const [result,setResult]=useState(null);
 const [edit,setEdit]=useState("");
 const query=new URLSearchParams({from,to,region,mode,page,search:term}).toString();
 useEffect(()=>{
  if(!mode)return;
  let active=true;
  const timer=setTimeout(()=>{
   requestVpsApi(root+"pending?"+query).then(data=>{if(active)setResult({query,tick,data});}).catch(()=>{if(active)setResult({query,tick,error:true});});
  },250);
  return ()=>{active=false;clearTimeout(timer);};
 },[query,mode,tick]);
 if(!["estoque.equipamentos.manage","patrimonio.manage","manage_equipamentos"].some(p=>hasPermission(currentUser,p)))return null;
 const ready=result?.query===query&&result.tick===tick;
 const data=ready?result.data:null;
 function done(){setEdit("");setPage(1);setTick(n=>n+1);onSaved();}
 return <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-sm">
 <div className="flex flex-wrap gap-2">{[["missing","Classificar sem modelo · "+missing],["pending","Aguardando consulta · "+pending],["contract","Modelos pelo contrato"],["manual","Classificações manuais"]].map(([k,label])=><button key={k} className={mode===k?action:field} onClick={()=>{setMode(k===mode?"":k);setPage(1);setEdit("");setTerm("");}}>{label}</button>)}</div>
 {mode&&<input className={field+" w-full"} aria-label="Buscar entrega" placeholder="Cliente, código, cidade, O.S. ou atendimento" value={term} onChange={e=>{setTerm(e.target.value);setPage(1);}}/>}
 {mode&&!data&&<p>{ready?"Falha ao consultar a lista.":"Consultando…"}</p>}
 {data?.rows.map(row=><article className="border-t border-slate-100 py-3" key={row.key}>
 <div className="flex flex-wrap justify-between gap-2"><div><strong>({row.code}) {row.name}</strong> · {row.city}
 <p>{row.key.replace("os:","O.S. ").replace("loja:","Atendimento ")} · {new Date(row.closed).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</p>
 <p className="text-slate-500">{row.inferred && "Contrato · "+row.inferred+" · "}{mode==="manual"||row.inferred?row.items.map(i=>i.units+" × "+i.product+" · "+i.technology).join(", "):row.reason}</p></div>
 {mode!=="pending"&&<button className={action} onClick={()=>setEdit(row.key)}>{mode==="manual"?"Editar":"Classificar"}</button>}</div>
 {edit===row.key&&<Editor row={row} data={data} done={done} cancel={()=>setEdit("")}/>}</article>)}
 {data&&<div className="flex items-center justify-end gap-3">{data.total} entregas · Página {page}<button className={field} title="Anterior" disabled={page===1} onClick={()=>setPage(page-1)}><ChevronLeft size={16}/></button><button className={field} title="Próxima" disabled={page*20>=data.total} onClick={()=>setPage(page+1)}><ChevronRight size={16}/></button></div>}
 </section>;
}
