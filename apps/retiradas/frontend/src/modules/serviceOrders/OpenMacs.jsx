import {useState} from "react";
import {FileSpreadsheet, ScanSearch, CheckCircle2} from "lucide-react";
import {requestVpsApi} from "../../services/vpsApiClient";

const labels={open:"O.S. aptas",existing:"MAC já cadastrado ou em uso",conflicts:"Conflitos",invalid:"Identificação inválida ou ausente",ignored:"Fora dos status abertos",unmatched:"Sem correspondência segura",duplicate:"Linhas repetidas"};
export default function OpenMacs(){
 const [file,select]=useState(null),[report,setReport]=useState(null),[busy,wait]=useState(false),[error,warn]=useState("");
 async function send(){
  wait(true);warn("");
  try{
   let response;
   const size=4*1024*1024;
   for(let offset=0;offset<file.size;offset+=size){
    const params=new URLSearchParams({offset,total:file.size});
    if(response?.upload)params.set("upload",response.upload);
    if(report?.token)params.set("confirm",report.token);
    const body=new FormData();
    body.append("file",file.slice(offset,offset+size),file.name);
    response=await requestVpsApi("/equipment-inventory/cad/macs?"+params,{method:"POST",body});
   }
   if(!response?.token)throw Error("Não foi possível conferir o relatório.");
   setReport(response);
  }catch(e){warn(e.message||"Falha ao importar. Confira a base e gere outra prévia.");setReport(null);}
  finally{wait(false);}
 }
 return <section className="mx-auto max-w-3xl space-y-5 p-4 text-slate-900 dark:text-slate-100">
  <header><h1 className="text-2xl font-bold">Atualizar MACs de O.S. abertas</h1>
   <p className="mt-2 text-sm">Somente ordens pendentes ou aguardando agendamento, sem MAC e com cliente confirmado.</p></header>
  <div className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 dark:bg-slate-900">
   <label className="block font-semibold"><span className="mb-3 flex items-center gap-2"><FileSpreadsheet size={20}/>Relatório do HubSoft · XLSX ou ZIP até 50 MB</span>
    <input className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:p-3 file:text-blue-700" type="file" disabled={busy} accept=".zip,.xlsx" onChange={e=>{
     const chosen=e.target.files[0];select(chosen);setReport(null);warn(chosen&&(!chosen.size||chosen.size>50*1024*1024)?"Arquivo vazio ou acima de 50 MB.":"");
    }}/></label>
   {report&&<div aria-live="polite"><h2 className="flex items-center gap-2 font-bold">{report.applied?<><CheckCircle2 size={18}/>Atualização concluída</>:"Prévia da importação"}</h2>
    <dl className="mt-2 divide-y">{Object.entries(labels).map(([key,label])=><div key={key} className="flex justify-between gap-4 py-2 text-sm"><dt>{key==="open"&&report.applied?"O.S. atualizadas":label}</dt><dd className="font-bold tabular-nums">{report[key].toLocaleString("pt-BR")}</dd></div>)}</dl></div>}
   {error&&<p role="alert" className="text-red-600">{error}</p>}
   {!report?.applied&&<button className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-3 font-semibold text-white disabled:opacity-50" disabled={busy||!file?.size||file.size>50*1024*1024||report?.open===0} onClick={send}>
    <ScanSearch size={18}/>{busy?"Processando…":report?"Confirmar atualização":"Conferir relatório"}</button>}
  </div>
 </section>;
}
