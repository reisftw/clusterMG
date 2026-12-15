const {inflateRawSync}=require("node:zlib");
const sheets=["CAD Betim","CAD Campo Belo","CAD Samonte","CAD Patrocínio","CAD Uberlândia"];
const clean=x=>String(x??"").trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/\s+/g," ");
function mac(raw){
 const value=String(raw??"").trim().replace(/[:.\s-]/g,"").toUpperCase();
 return /^[A-F0-9]{12}$/.test(value)&&!["000000000000","FFFFFFFFFFFF"].includes(value)?value:null;
}
function date(value,epoch=false){
 if(typeof value==="number" && value>=30000 && value<80000){
  return new Date((Math.floor(value)-(epoch?24107:25569))*86400000).toISOString().slice(0,10);
 }
 const v=String(value??"").trim().split(/[T ]/)[0];
 const parts=v.split(/[./-]/);
 if(parts.length!==3)return null;
 if(parts[0].length!==4)parts.reverse();
 const iso=parts.map(x=>x.padStart(2,"0")).join("-");
 return /^\d{4}-\d\d-\d\d$/.test(iso)&&Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString().startsWith(iso)?iso:null;
}
function check(ok){if(!ok)throw Error("Arquivo XLSX incompatível ou acima do limite");}
// Validate actual decompressed sizes before handing the package to the workbook reader.
function guard(b){
 const end=b.lastIndexOf(Buffer.from([80,75,5,6]));
 check(end>=0&&end+22<=b.length&&b.readUInt32LE(0)===0x04034b50);
 let p=b.readUInt32LE(end+16),remaining=256*1024*1024;
 const names=new Set();
 const count=b.readUInt16LE(end+10);
 check(count>0&&count<=1500);
 for(let j=0;j<count;j++){
  check(b.readUInt32LE(p)===0x02014b50);
  const len=b.readUInt16LE(p+28),name=b.toString("utf8",p+46,p+46+len);
  const offset=b.readUInt32LE(p+42),size=b.readUInt32LE(p+24),method=b.readUInt16LE(p+10);
  check(!names.has(name)&&!/(?:\.\.|\\|^\/|vbaProject|externalLinks|embeddings|activeX|\.bin$)/i.test(name));
  names.add(name);
  check(size<=remaining&&size<=100*1024*1024&&[0,8].includes(method)&&b.readUInt32LE(offset)===0x04034b50);
  const start=offset+30+b.readUInt16LE(offset+26),at=start+b.readUInt16LE(offset+28);
  check(b.toString("utf8",offset+30,start)===name&&method===b.readUInt16LE(offset+8));
  const part=b.subarray(at,at+b.readUInt32LE(p+20));
  const data=method===8?inflateRawSync(part,{maxOutputLength:size+1}):part;
  check(data.length===size&&!data.includes("<!DOCTYPE"));
  remaining-=size;
  p+=46+len+b.readUInt16LE(p+30)+b.readUInt16LE(p+32);
 }
 check(names.has("xl/workbook.xml")&&names.has("[Content_Types].xml"));
}
function parse(buffer){
 guard(buffer);
 const X=require("xlsx");
 const names=X.read(buffer,{type:"buffer",bookSheets:true}).SheetNames;
 const selected=sheets.map(cad=>{
  const matches=names.filter(x=>clean(x)===clean(cad));
  if(matches.length!==1)throw Error("Aba ausente ou repetida: "+cad);
  return matches[0];
 });
 const w=X.read(buffer,{type:"buffer",dense:true,sheets:selected,cellHTML:false,cellFormula:true,cellText:true});
 const today=new Date().toLocaleDateString("sv-SE",{timeZone:"America/Sao_Paulo"});
 const rows=[],issues=[],seen=new Map();
 let duplicates=0,total=0;
 for(const [idx,name] of selected.entries()){
  const cad=sheets[idx],sheet=w.Sheets[name]["!data"]||w.Sheets[name],header=Array.from(sheet[0]||[],c=>clean(c?.v));
  const col=idx===1?3:1;
  if(header[col]!=="MAC"||header.indexOf("MAC")!==header.lastIndexOf("MAC")||!(header[0]==="DATA"||idx===1&&header[0]==="F"))throw Error("Confira Data e MAC em "+cad);
  const count=rows.length;
  for(let i=1;i<sheet.length;i++){
   const cells=sheet[i];
   if(!cells||!cells.slice(0,10).some(c=>c?.v!=null&&c.v!==""))continue;
   if(++total>200000)throw Error("Acima de 200 mil linhas");
   const get=j=>String(cells[j]?.v??"").trim().slice(0,1500);
   const raw=get(col),serial=mac(raw),day=date(cells[0]?.v,w.Workbook?.WBProps?.date1904);
   const source={cad,line:i+1,raw,rawDate:get(0)};
   if(!serial||!day||day>today||day<"2000-01-01"||cells[0]?.f||cells[col]?.f){
    issues.push({...source,error:!serial?"MAC inválido":cells[col]?.f||cells[0]?.f?"Fórmula na identificação":"Data inválida"});
    continue;
   }
   const metadata={};
   for(const [n,label] of header.entries())if(n&&label&&n!==col&&n<18)metadata[label]=get(n);
   const item={...source,serial,day,metadata};
   const key=[cad,serial,day].join("|");
   const signature=JSON.stringify(metadata);
   if(seen.has(key)){
    duplicates++;
    if(seen.get(key)!==signature)issues.push({...source,error:"Duplicado com informações divergentes",metadata});
   }else{
    seen.set(key,signature);
    rows.push(item);
   }
  }
  if(rows.length===count)throw Error("Nenhum recebimento válido em "+cad);
 }
 return {rows,issues,duplicates,total,sheets};
}
module.exports={parse,mac,date};
if(require.main===module){
 process.on("message",file=>{
  try{process.send(parse(require("node:fs").readFileSync(file)));}
  catch(e){process.send({error:e.message.slice(0,130)});}
 });
}
