const X=require("xlsx");
const {date,sheets}=require("./parse");
function describe(row){
 const invalid=row.reason==="MAC inválido";
 const raw=String(row.mac||"").replace(/[:.\s-]/g,"");
 let reason=row.reason;
 if(invalid){
  let detail="valor reservado";
  if(!raw)detail="campo vazio";
  else if(/[^a-f0-9]/i.test(raw))detail="caractere fora de 0–9 e A–F";
  else if(raw.length!==12)detail=raw.length+" caracteres em vez de 12";
  reason+=": "+detail+". Conferir a etiqueta do equipamento.";
 }
 const value=String(row.received||"");
 const received=date(/^\d+(\.\d+)?$/.test(value)?Number(value):value)||value;
 return {...row,received,invalid,reason:row.note?reason+" | CAD: "+row.note:reason};
}
function workbook(rows){
 const book=X.utils.book_new();
 for(const cad of sheets){
  const group=rows.filter(r=>r.cad===cad).sort((a,b)=>a.line-b.line);
  const sheet=X.utils.aoa_to_sheet([
   ["REVO   /   LOGÍSTICA      •      "+cad],
   ["Carga "+(rows[0]?.batch||"—")+"     |     "+group.length+" registros     |     "+group.filter(r=>r.invalid).length+" linhas com MAC inválido"],
   ["CAD","Linha","Entrada","MAC informado","Observação / ação do estoque"],
   ...group.map(r=>[cad,+r.line,/^\d{4}-\d{2}-\d{2}$/.test(r.received)?r.received.split("-").reverse().join("/"):r.received,String(r.mac||"Não preenchido"),r.reason])
  ]);
  sheet["!cols"]=[22,10,16,27,69].map(wch=>({wch}));
  sheet["!merges"]=["A1:E1","A2:E2"].map(s=>X.utils.decode_range(s));
  sheet["!rows"]=Array.from({length:group.length+3},(_,i)=>({hpt:i===0?35:i<3?26:44}));
  sheet["!autofilter"]={ref:"A3:E"+(group.length+3)};
  X.utils.book_append_sheet(book,sheet,cad);
 }
 return style(X.write(book,{bookType:"xlsx",type:"buffer"}));
}
// SheetJS CE writes the workbook and escapes all text. Apply styles only to generated cell tags.
function style(bytes){
 const zip=X.CFB.read(bytes,{type:"buffer"});
 const colors=["102749","EAF1FE","1556CB","FFFFFF","F2F6FC"];
 const fonts=["<sz val='16'/><b/><color rgb='FFFFFFFF'/>","<b/><color rgb='FF123A76'/>","<b/><color rgb='FFFFFFFF'/>","<color rgb='FF173457'/>"];
 const replace=(file,xml)=>{file.content=Buffer.from(xml);file.size=file.content.length;};
 replace(zip.FileIndex.find(f=>f.name==="styles.xml"),`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
 <fonts count="4">${fonts.map(f=>"<font><name val='Calibri'/>"+f+"</font>").join("")}</fonts>
 <fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
 ${colors.map(c=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+c+'"/></patternFill></fill>').join("")}</fills>
 <borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
 <cellXfs count="6"><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0"/>${colors.map((_,i)=>'<xf numFmtId="0" fontId="'+Math.min(i,3)+'" fillId="'+(2+i)+'" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="center" horizontal="left" indent="1" wrapText="1"/></xf>').join("")}</cellXfs>
 <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
 for(const file of zip.FileIndex.filter(f=>/^sheet\d+\.xml$/.test(f.name))){
  replace(file,file.content.toString().replace(/<c r="([A-E])(\d+)"/g,(_,col,n)=>'<c r="'+col+n+'" s="'+(n<=3?n:4+n%2)+'"')
   .replace(/<sheetViews>.*?<\/sheetViews>/s,'<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'));
 }
 return X.CFB.write(zip,{type:"buffer",fileType:"zip",compression:true});
}
module.exports={describe,workbook};
