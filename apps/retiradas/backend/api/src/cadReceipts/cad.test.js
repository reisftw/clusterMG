const {test}=require("node:test");
const assert=require("node:assert/strict");
const {mac,date,parse}=require("./parse");
const {pair,expand}=require("./link");
const {extract}=require("./discover");
const X=require("xlsx");
const serial="00AABBCCDDEE";
for(const v of ["00:AA:BB:CC:DD:EE","00-aa-bb-cc-dd-ee",serial,"00AA.BBCC.DDEE"]){
 test("MAC "+v,()=>assert.equal(mac(v),serial));
}
for(const v of ["000000000000","ABC","ZZZZZZZZZZZZ","FFFFFFFFFFFF"]){
 test("Ignora "+v,()=>assert.equal(mac(v),null));
}
test("Datas reais",()=>{
 assert.equal(date("31/02/2026"),null);
 assert.equal(date("01/12/2026"),"2026-12-01");
 assert.equal(date(46023),"2026-01-01");
});
const o={kind:0,key:"1"},r={kind:1,key:"2"};
test("Mesmo MAC em dois ciclos",()=>assert.deepEqual(pair([o,r,{...o,key:"3"},{...r,key:"4"}]).map(x=>x.receipt),["2","4"]));
test("Recebimento anterior isolado é sinalizado",()=>assert.equal(pair([r,o])[0].reason,"Recebido antes da baixa"));
test("Mais de uma entrada possível",()=>assert.equal(pair([o,r,r])[0].receipt,null));
test("Mais de uma ordem possível",()=>assert.ok(pair([o,o,r]).every(x=>!x.receipt)));
test("Entrada sem ordem",()=>assert.deepEqual(pair([r]),[]));
test("Vários itens sem duplicar",()=>assert.equal(expand({ids:[serial,serial,"0123456789AB"]}).length,2));
test("MAC documentado e não protocolo",()=>{
 const result=extract({descricao_fechamento:"protocolo 123456789012 MAC: "+serial});
 assert.deepEqual(result,[{serial,field:"descricao_fechamento"}]);
});
test("Arquivo inválido",()=>assert.throws(()=>parse(Buffer.from("errado"))));
function file(missing=false){
 const w=X.utils.book_new();
 for(const name of ["CAD Betim","CAD Campo Belo","CAD Samonte","CAD Patrocínio","CAD Uberlândia","Base"]){
  if(missing&&name==="CAD Betim")continue;
  const campo=name==="CAD Campo Belo";
  const row=campo?["01/01/2026","A","ONT",serial]:["01/01/2026",serial];
  X.utils.book_append_sheet(w,X.utils.aoa_to_sheet([campo?["F","Código","Descrição","MAC"]:["DATA","MAC"],row,row,["32/01/2026",serial]]),name);
 }
 return X.write(w,{type:"buffer",bookType:"xlsx"});
}
test("Cinco CADs, sem aba auxiliar",()=>{
 const data=parse(file());
 assert.equal(data.rows.length,5);
 assert.equal(data.duplicates,5);
 assert.equal(data.issues.length,5);
});
test("Aba ausente",()=>assert.throws(()=>parse(file(true))));
