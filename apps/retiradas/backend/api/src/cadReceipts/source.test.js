const {test}=require("node:test");
const assert=require("node:assert/strict");
const {consult}=require("./discover");
test("Aberta consulta todos os patrimônios do contrato sem exigir modelo conhecido",async()=>{
 const read=async(path,opts)=>{
  if(path.endsWith("/index"))return {produtos:{total:2,data:[
   {id_produto:9,produto:"RADIO RECEPTOR",controle_patrimonial:true},
   {id_produto:8,produto:"ROTEDOR",controle_patrimonial:true}
  ]}};
  if(path.endsWith("/patrimonios")){
   assert.equal(opts.body.id_vinculo,5);
   const id=opts.body.id_produto;
   return {itens:{total:2,data:[
    {id_produto:id,mac_address:id===9?"AB:CD:EF:12:34:56":"BC:DE:FA:23:45:67"},
    {id_produto:id,mac_address:"Nenhum",numero_serie:"802A11223344"}
   ]}};
  }
  return request(70,5)(path);
 };
 const found=await consult({...order,open:true},client,read);
 assert.deepEqual(found.map(i=>[i.serial,i.field]),[
  ["00ABCDEF1212","movimento"],["ABCDEF123456","contrato"],["BCDEFA234567","contrato"]
 ]);
});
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
test("Patrimônio por contrato e produto, sem confundir vínculo e serviço",async()=>{
 const fetch=async(path,opts)=>{
  if(path.endsWith("/index"))return {produtos:{total:1,data:[{id_vinculo:81,id_produto:9,produto:"ONT GPON",controle_patrimonial:true}]}};
  if(path.endsWith("/patrimonios")){
   assert.equal(opts.body.id_vinculo,5);
   assert.equal(opts.body.id_produto,9);
   return {itens:{total:2,data:[{id_produto:9,mac_address:"00:AB:CD:EF:12:12"},{id_produto:7,mac_address:"00:AB:CD:EF:12:13"}]}};
  }
  return request(71,5)(path);
 };
 assert.deepEqual(await consult(order,client,fetch),[{serial:"00ABCDEF1212",field:"contrato",product:"ONT GPON"}]);
});
test("Quantidades sem MAC preservam os itens pendentes",()=>{
 const items=require("./link").expand({number:"loja:10",ids:["001122334455"],products:[{product:"ONU",units:3}]});
 assert.equal(items.length,3);
 assert.equal(new Set(items.map(i=>i.item)).size,3);
 assert.equal(items.filter(i=>!i.serial).length,2);
});
