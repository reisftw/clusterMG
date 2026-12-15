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
test("Retorno no dia seguinte identifica a devolução sem transferência",async()=>{
 const d={...row,closed:"2026-12-01T12:17Z"};
 const record={key:d.key,items:[]};
 const request=async path=>{
  if(path.endsWith("/index"))return {movimentos_estoque:{data:[{data_movimento:"2026-12-02"}]}};
  if(path.endsWith("/detalhes"))return {movimentos:{data:[{id:55,tipo_prefixo:"retorno_estoque",produtos_tag:"ONT ZTE AX3000 (QTD: 1 UN)"}]}};
  return {movimento_estoque:{vinculo_origem:"cliente_servico",id_vinculo_origem:d.service,origem:{id_cliente:d.client}}};
 };
 await inspectContracts([d],[record],db,request,products,[d]);
 assert.equal(record.items[0].movementType,"Retorno ao estoque");
 assert.equal(record.items[0].movement,"55");
 assert.equal(record.contract,undefined);
});
test("Saída não é atribuída à OS errada quando existe atendimento em loja",()=>{
 const loja={...row,closed:"2026-12-01T12:19Z"};
 const os={...loja,key:"os:2",orderId:"1234"};
 const movement={id_ordem_servico:1235,id_vinculo_origem:row.service,origem:{id_cliente:row.client}};
 const {owner}=require("./deliveryHistory");
 assert.equal(owner([loja,os],movement,"2026-12-01"),loja);
 assert.equal(owner([os],movement,"2026-12-01"),null);
});
test("Loja devolveu roteador e o contrato ainda identifica uma ONU distinta",async()=>{
 const os={...row,key:"os:2"};
 const records=[{key:os.key,items:[]},{key:row.key,items:[{product:"ROTEADOR ZTE H3601 PE AX3000",units:1}]}];
 const onu="ONU 05992 - ONU THINK XPON 1GE - SEMPRE (S1.09.004.1)";
 const linked=[{...item,produto:onu},{...item,id:2,produto:"Roteador ZTE H3601 PE AX3000 (INATIVO)"}];
 await inspectContracts([row,os],records,db,api(linked),products);
 assert.deepEqual(records[0].contract.items.map(i=>i.product),[onu]);
 assert.deepEqual(records[0].items,[]);
 assert.equal(records[1].items.length,1);
});
