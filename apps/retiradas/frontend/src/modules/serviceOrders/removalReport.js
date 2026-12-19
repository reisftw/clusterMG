import {jsPDF} from "jspdf";
import {autoTable} from "jspdf-autotable";

const date=(value,withTime=false)=>new Date(value).toLocaleString("pt-BR",{
 timeZone:"America/Sao_Paulo",dateStyle:"short",...(withTime?{timeStyle:"short"}:{})
});
const navy="#0B2445";
export function removalReport(items,month,query){
 const doc=new jsPDF({orientation:"landscape",unit:"mm",format:"a4"});
 const removed=items.filter(i=>i.removed).length;
 const issued=date(Date.now(),true);
 doc.setProperties({title:"REVO | Histórico de ajustes · "+month});
 autoTable(doc,{
  margin:{top:44,left:12,right:12,bottom:16},theme:"plain",rowPageBreak:"avoid",
  styles:{fontSize:9,cellPadding:2.4,textColor:navy,overflow:"linebreak",valign:"middle"},
  headStyles:{fillColor:navy,textColor:"#ffffff",fontStyle:"bold"},
  alternateRowStyles:{fillColor:"#F2F6FB"},
  columnStyles:{0:{cellWidth:46},1:{cellWidth:60},2:{cellWidth:43},3:{cellWidth:86},4:{cellWidth:38}},
  head:[["Ajuste / responsável","Cliente / cidade","O.S. / dia da meta","Motivo","Antes / depois"]],
  body:items.map(i=>[
   [i.removed?"Remoção":"Restauração",date(i.created_at,true),i.actor_name].join("\n"),
   "("+i.client_code+") "+i.client_name+"\n"+i.city,
   i.number+"\n"+date(i.closed_at),i.reason,
   "Dia: "+i.before_day+" / "+i.after_day+"\nMês: "+i.before_month+" / "+i.after_month
  ]),
  willDrawPage(){
   doc.setFillColor(navy).rect(0,0,297,21,"F");
   doc.setFillColor("#FF8500").rect(12,7,1.5,7,"F");
   doc.setTextColor("#FFFFFF").setFont("helvetica","bold").setFontSize(15);
   doc.text("REVO   |   Histórico de ajustes de entregas",17,12.5);
   doc.setFontSize(12).text(month,285,12.5,{align:"right"});
   doc.setTextColor(navy).setFontSize(11);
   doc.text("Remoções: "+removed+"       Restaurações: "+(items.length-removed)+"       Total de ajustes: "+items.length,12,29);
   doc.setFont("helvetica","normal").setFontSize(9);
   doc.text("Período pela data do ajuste · Horário de Brasília"+(query?" · Filtro: "+query:""),12,37,{maxWidth:273});
  }
 });
 const total=doc.getNumberOfPages();
 for(let page=1;page<=total;page++){
  doc.setPage(page).setFontSize(8).setTextColor("#445777");
  doc.text("Uso interno · Emitido em "+issued,12,203);
  doc.text("Página "+page+" de "+total,285,203,{align:"right"});
 }
 return doc;
}
