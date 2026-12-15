const {test}=require("node:test");
const assert=require("node:assert/strict");
const {consult}=require("./discover");
const order={os_id:"70",os_number:"0021",service:"5",day:"2026-01-02",missing:true};
const client={query:async sql=>({rows:sql.includes("delivery_models_daily")?[{mid:"110"}]:[{serie:"00ABCDEF1212"}]})};
function request(id,service){
 return async path=>{
  if(path.includes("ordem_servico"))return {ordem_servico:{id_ordem_servico:70,numero_ordem_servico:"0021",id_cliente_servico:5}};
  if(path.includes("movimento_estoque"))return {movimento_estoque:{id_ordem_servico:id,origem:{id_cliente_servico:service}}};
  return {produtos:{total:1,data:[{id_vinculo:5,controle_patrimonial:true,mac:"00ABCDEF1313"}]}};
 };
}
test("Movimento exige ordem e serviço correspondentes",async()=>{
 assert.deepEqual(await consult(order,client,request(70,5)),[{serial:"00ABCDEF1212",mid:"110",field:"movimento"}]);
});
test("Outra ordem ou outro serviço: só identificação pelo contrato",async()=>{
 for(const read of [request(71,5),request(70,6)]){
  assert.deepEqual(await consult(order,client,read),[{serial:"00ABCDEF1313",field:"contrato"}]);
 }
});
test("Vínculo divergente interrompe consulta",async()=>{
 await assert.rejects(consult({...order,os_number:"0022"},client,request(70,5)));
});
