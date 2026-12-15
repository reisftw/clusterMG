const {test}=require("node:test");
const assert=require("node:assert/strict");
const {inspectContracts,lookup}=require("./contractModels");
const {products}=require("./deliveryModels");
const row={key:"loja:1",code:"123",client:"456",service:"974684"};
const item={id:1,id_vinculo:null,status:"Comodato",produto:"ONU HUAWEI EG8145V5 X6 - ONNETPATROCINIO (INATIVO)",quantidade:1,unidade_medida:"Unitário - (UN)"};
const api=data=>async()=>({produtos:{total:data.length,data}});
const db={query:async()=>({rows:[]})};
test("Loja mantém contrato, origem e unidades sem inventar uma saída",async()=>{
 const record={key:row.key,items:[]};
 await inspectContracts([row],[record],db,api([item,{...item,id:2,produto:"ROTEADOR AX",quantidade:2}]),products);
 assert.equal(record.contract.service,row.service);
 assert.equal(record.contract.source,"HubSoft");
 assert.deepEqual(record.contract.items.map(i=>i.units),[1,2]);
 assert.deepEqual(record.items,[]);
});
test("Contrato vazio e insumos são estados distintos",async()=>{
 const a=await lookup(row.service,api([]),products);
 const b=await lookup(row.service,api([{...item,produto:"CABO ONU"}]),products);
 assert.equal(a.empty,true);
 assert.equal(b.empty,false);
 assert.deepEqual(b.items,[]);
});
test("Vínculo de outro contrato não entra",async()=>{
 await assert.rejects(lookup(row.service,api([{...item,id_vinculo:23}]),products));
});
test("Saída existente não gera nova consulta",async()=>{
 await inspectContracts([row],[{key:row.key,items:[item]}],null,null,products);
});
test("Mesmo contrato em duas entregas não duplica o aparelho",async()=>{
 const rows=[row,{...row,key:"os:2"}];
 const records=rows.map(d=>({key:d.key,items:[]}));
 await inspectContracts(rows,records,db,api([item]),products);
 assert.ok(records.every(r=>!r.contract && r.reason.includes("Mais de uma")));
});
test("Falha de contrato não interrompe as outras entregas",async()=>{
 const rows=[row,{...row,key:"os:2",service:"12"}];
 const records=rows.map(d=>({key:d.key,items:[]}));
 const request=async(_,options)=>options.body.id_vinculo===12?api([item])():null;
 await inspectContracts(rows,records,db,request,products);
 assert.equal(records[0].retry,true);
 assert.equal(records[1].contract.items.length,1);
});
