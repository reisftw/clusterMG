const test=require("node:test");
const assert=require("node:assert/strict");
const {parseNote,reconcile,trace}=require("./match");
const at="2026-12-12T12:00:00Z";
const first={serial:"AABBCCDDEEFF",type:7,id:"1",destinationId:3,destination:"tecnico",at,status:"transmitido",client:"Exemplo",tech:"Equipe",product:"ONT AX3000"};
const transfer={...first,id:"2",type:4,originId:3,destinationId:4,destination:"estoque",at:"2026-12-13T12:00:00Z"};
const order={key:"os:123",name:"Exemplo",closed:at,tech:"Equipe"};
test("transferência precisa ser transmitida, da mesma bolsa e do mesmo MAC",()=>{
 for(const change of [{status:"cancelado"},{status:"rejeitado"},{correction:true},{serial:"AB"},{originId:9}]){
  assert.equal(trace(first,[{...transfer,...change}]).state,"bag");
 }
 assert.equal(trace(first,[transfer]).state,"stock");
 assert.equal(trace(first,[{...transfer,destination:"teste"}]).state,"analysis");
 assert.equal(trace({...first,status:"rejeitado"},[]).state,"review");
});
test("devolução digitada conta mesmo com rejeição e ignora vínculo de outro período",()=>{
 const e={...first,status:"rejeitado",situation:"digitada"};
 const old={...order,key:"os:987",closed:"2026-12-01T12:00:00Z"};
 const out=reconcile([old,{...order}],[e],[{note:"1",number:"987",serial:first.serial}],{AX:210});
 assert.equal(out[0].orderKey,order.key);
 assert.equal(out[0].state,"bag");
 const store={...e,destination:null,destinationId:null,from:"ESTOQUE RETORNO Arcos"};
 assert.equal(reconcile([{...order,channel:"LOJA",tech:null}],[store],[],{})[0].state,"stock");
 assert.equal(trace({...store,from:"IGARAPE | RET.LOJA",status:"transmitido"},[]).state,"stock");
 assert.equal(trace({...store,situation:"cancelada"},[]).state,"review");
});
test("classifica por modelo e preserva tecnologia de ONU sem wifi",()=>{
 const {classify}=require("./match");
 for(const [model,expected] of [["RG1200","AC"],["THINK FD604GWD","AC"],["EG8145X6","AX"],["IWR 3000N","FAST"],["ONU THINK XPON 1GE","BRIDGE"],["ONU desconhecida",null]]) assert.equal(classify(model),expected);
});
test("retorno sem destino exige atendimento unico e proximo",()=>{
 const {custody}=require("./match");
 const e={...first,destination:null,destinationId:null,origin:"estoque",tech:null};
 const store={...order,channel:"LOJA",code:"123",number:"at"};
 assert.equal(custody([e],[store])[0].state,"stock");
 assert.equal(custody([e],[store,store])[0].state,"review");
 assert.equal(custody([e],[])[0].state,"review");
});
test("nova remessa interrompe o ciclo e impede dupla contagem",()=>{
 assert.equal(trace(first,[{...transfer,type:6},transfer]).state,"bag");
 const cases=reconcile([{...order}],[first,first,transfer],[],{AX:210});
 assert.equal(cases.length,1);
 assert.equal(cases[0].value,210);
});
test("nome isolado e vínculo antigo não confirmam estoque",()=>{
 const old={...order,closed:"2026-01-01T00:00:00Z"};
 assert.equal(reconcile([old],[first,transfer],[{number:"123",note:"1",serial:first.serial}],{})[0].state,"review");
 assert.equal(reconcile([{...order,tech:"Outra"}],[first,transfer],[],{})[0].state,"review");
});
test("não depende da emissão fiscal nem aceita insumos",()=>{
 const item={serie:first.serial,produto:{descricao:"ONT AX"}};
 const parsed=parseNote({tipo_operacao:{id:7},id:1,criado_em:at,itens:[item,{...item,produto:{descricao:"FONTE"}}]});
 assert.equal(parsed.length,1);
 assert.equal(parsed[0].at,at);
});
