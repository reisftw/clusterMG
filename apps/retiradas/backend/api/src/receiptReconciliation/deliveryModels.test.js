const test=require("node:test");
const assert=require("node:assert/strict");
const {associate}=require("./deliveryModels");
const order={key:"os:1",client:"3",code:"5",closed:"2026-12-14T13:00:00Z"};
const row={tipo_prefixo:"retirada",hora_movimento:"10:01:00",id:7,origem:{models:{cliente:{id_cliente:3,codigo_cliente:5}}},
 produtos_tooltip:"ONT AX3000 (QTD: 1 UN), ROTEADOR AC (QTD: 2 UN), CÂMERA IP (QTD: 1 UN), CONECTOR (QTD: 2 UN)"};
test("soma quatro aparelhos, sem insumo ou página repetida",()=>{
 const [r]=associate([order],[row,row,{...row,id:8,tipo_prefixo:"transferencia"}]);
 assert.deepEqual(r.items.map(i=>i.units),[1,2,1]);
});
test("retirada direta do cliente em loja ignora metragem e conserva os roteadores",()=>{
 const delivery={...order,key:"loja:123"};
 const direct={...row,tipo_prefixo:"retorno_estoque",produtos_tooltip:"CABO DROP (QTD: 60 MT), ROTEADOR AX (QTD: 2 UN)"};
 const [result]=associate([delivery],[direct,{...direct,id:8,origem:{}}]);
 assert.deepEqual(result.items,[{product:"ROTEADOR AX",units:2,technology:"AX",movement:"7",movementType:"Retorno ao estoque"}]);
});
test("sem entrega ou com duas candidatas não atribui equipamento",()=>{
 assert.deepEqual(associate([], [row]),[]);
 assert.equal(associate([order,{...order,key:"os:2"}],[row])[0].items.length,0);
 assert.equal(associate([{...order,code:"6"}],[row])[0].items.length,0);
});
