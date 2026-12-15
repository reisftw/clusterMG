const test=require("node:test");
const assert=require("node:assert/strict");
const {consult}=require("./discover");
test("Consulta movimentos sem referência local e descarta outra OS ou contrato",async()=>{
 const row={os_number:"012",os_id:"5",service:"20",missing:true};
 const client={query:async()=>({rows:[]})};
 const request=async(path,{body}={})=>{
  if(path.endsWith("/ordem_servico/5"))return {ordem_servico:{numero_ordem_servico:"012",id_ordem_servico:5,id_cliente_servico:20,cliente_servico:{id_cliente:14}}};
  if(path.endsWith("/index")){
   assert.equal(body.cliente.id_cliente,14);
   return {movimentos_estoque:{data:[{data_movimento:"2026-02-12"}]}};
  }
  if(path.endsWith("/detalhes"))return {movimentos:{data:[1,2,3].map(id=>({id,prefixo:"retirada"}))}};
  const id=Number(path.split("/").pop());
  return {movimento_estoque:{id_ordem_servico:id===2?6:5,origem:{id_cliente_servico:id===3?30:20}},
   produtos:{lista:[{mac_address:"00ABCDEF121"+id}]}};
 };
 assert.deepEqual(await consult(row,client,request),[{serial:"00ABCDEF1211",mid:"1",field:"movimento"}]);
});
