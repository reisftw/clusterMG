const {test}=require("node:test");
const assert=require("node:assert/strict");
const {lookup,scan}=require("./exits");
const row={number:"001",oid:"1",client:"90",service:"42",code:"900",day:"2026-12-18"};
test("Loja: guarda candidatos distintos sem ocupar o MAC ou vincular vários aparelhos por inferência",async()=>{
 const {checkContract}=require("./storeContract");
 let writes=0;
 const shop={...row,number:"loja:1"};
 const db={query:async(sql,args)=>{
  writes++;
  assert.equal(args[1],"42:900:2026-12-18");
  const items=JSON.parse(args[2]);
  assert.deepEqual(items.map(i=>i.candidate),["001122334455","AABBCCDDEEFF"]);
  assert.ok(items.every(i=>!i.serial));
 }};
 const data=["001122334455","AABBCCDDEEFF","001122334455"].map(mac_address=>({controle_patrimonial:true,id_vinculo:42,mac_address}));
 assert.equal(await checkContract(db,shop,async()=>({produtos:{data,total:3}})),false);
 await assert.rejects(checkContract(db,shop,async()=>({produtos:{data,total:4}})),/incompleto/);
 assert.equal(writes,1);
});
test("Loja: carga antecipa consultas e não duplica confirmação de contrato",async()=>{
 const {onImport}=require("./storeContract");
 let linked=false;
 const db={query:async(sql,args)=>{
  if(sql.startsWith("update"))return {rowCount:linked?0:4};
  if(!args)return {rows:[{...row,number:"loja:1",serial:"001122334455"}]};
  if(args.length===1)return {rows:[{id:"7"}]};
  assert.equal(args[4],"001122334455");
  const rowCount=linked?0:1;
  linked=true;
  return {rowCount};
 }};
 assert.deepEqual(await onImport(db),{storeQueued:4,storeConfirmed:1});
 assert.deepEqual(await onImport(db),{storeQueued:0,storeConfirmed:0});
});
test("Loja: MAC exato exige recebimento único, sem depender da descrição do CAD",async()=>{
 const {checkContract}=require("./storeContract");
 const shop={...row,number:"loja:1"};
 const device={controle_patrimonial:true,id_vinculo:42,produto:"ONT HG6145F3",mac_address:"001122334455"};
 const req=async()=>({produtos:{data:[device],total:1}});
 const receipt={id:"19",model:"INTELBRAS HG6145F3"};
 for(const rows of [[],[receipt,receipt]]){
  assert.equal(await checkContract({query:async()=>({rows})},shop,req),false);
 }
 const db={query:async(sql,args)=>{
  if(sql.includes("'contrato:'")){
   assert.equal(JSON.parse(args[2])[0].field,"contrato");
   return {rowCount:1};
  }
  if(args.length===1)return {rows:[{...receipt,model:"ROTEADOR EC220"}]};
  assert.equal(JSON.parse(args[2])[0].product,device.produto);
  assert.equal(JSON.parse(args[2])[0].field,"contrato_cad");
  assert.equal(args[3],"19");
  return {rowCount:1};
 }};
 assert.equal(await checkContract(db,shop,req),true);
});
const move={id_ordem_servico:1,origem:{id_cliente:90,id_cliente_servico:42},data_movimento:row.day};
function api(m=move){
 return async(path,{body}={})=>{
  if(path.endsWith("/index")){
   assert.equal(body.cliente.id_cliente,90);
   return {movimentos_estoque:{data:[{data_movimento:row.day}]}};
  }
  if(path.endsWith("/detalhes"))return {movimentos:{data:[{id:2,tipo_movimento:"saida"}]}};
  if(path.endsWith("/2"))return {movimento_estoque:m,produtos:{lista:[
   {id_movimento_estoque_produto:33,id_produto:7,controle_patrimonial:true,produto:"Terminal óptico"}
  ]}};
  if(path.endsWith("/patrimonios")){
   assert.equal(body.id_movimento_estoque_produto,33);
   return {itens:{total:6,data:["10:22:33:44:55:66","102233445566","102233445577","NENHUM","FFFFFFFFFFFF","000000000000"].map(mac_address=>({id_produto:7,mac_address}))}};
  }
  if(path.endsWith("/ordem_servico/1"))return {ordem_servico:{id_ordem_servico:1,numero_ordem_servico:"001",id_cliente_servico:42,id_cliente:90}};
  throw Error("Consulta inesperada");
 };
}
test("Saídas: lê produtos sem referência local, deduplica aparelhos e recupera contrato ausente",async()=>{
 const items=await lookup({...row,service:null},api());
 assert.deepEqual(items.map(i=>i.serial),["102233445566","102233445577"]);
 assert.equal(items[0].verifiedOid,"1");
 assert.equal(items[0].mid,"2");
});
test("Saídas: nunca aceita outra OS, cliente ou contrato",async()=>{
 for(const m of [{...move,id_ordem_servico:8},{...move,origem:{...move.origem,id_cliente:3}},{...move,origem:{...move.origem,id_cliente_servico:12}}])
  assert.deepEqual(await lookup(row,api(m)),[]);
});
test("Loja: sem OS, exige dia e entrega única",async()=>{
 const shop={...row,number:"loja:1",oid:null},m={...move,id_ordem_servico:null};
 assert.equal((await lookup(shop,api(m))).length,2);
 assert.deepEqual(await lookup(shop,api()),[]);
 assert.deepEqual(await lookup(shop,api({...m,data_movimento:"2026-12-17"})),[]);
 const calls=[];
 await scan({query:async(sql,args)=>{
  if(!args)return {rows:[shop]};
  if(sql.startsWith("select count"))return {rows:[{n:2}]};
  calls.push(args);return {rowCount:1};
 }},api(m));
 assert.equal(calls[0][2],"[]");
});
test("Indisponibilidade não registra ausência de equipamento",async()=>{
 const db={query:async(sql,args)=>{
  if(!args)return {rows:[row]};
  assert.equal(args[3],"Revisar consulta");
 }};
 await assert.rejects(scan(db,async()=>{throw Error("timeout")}),/timeout/);
});
