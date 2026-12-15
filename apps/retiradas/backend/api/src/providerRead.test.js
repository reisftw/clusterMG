const test=require("node:test");
const assert=require("node:assert/strict");
const {readGuard}=require("./providerRead");
const timeout=()=>{throw Object.assign(new TypeError("fetch failed"),{cause:{code:"UND_ERR_CONNECT_TIMEOUT"}});};
test("circuito abre e permite prova de recuperação",async()=>{
 let now=0;
 const read=readGuard("equipment",{clock:()=>now});
 for(let i=0;i<3;i++)await assert.rejects(read(timeout),{statusCode:504});
 await assert.rejects(read(()=>true),{statusCode:503});
 now=16000;
 assert.equal(await read(()=>42),42);
});
test("consolida chamadas simultâneas e repete uma leitura rápida, não o POST local",async()=>{
 const read=readGuard("orders",{sleep:async()=>{}});
 let calls=0;
 const lookup=()=>{if(++calls===1)throw Object.assign(new Error(),{statusCode:502});return 7;};
 assert.deepEqual(await Promise.all([read(lookup,"x"),read(lookup,"x")]),[7,7]);
 assert.equal(calls,2);
});
test("não repete 4xx nem mascara falhas internas",async()=>{
 const read=readGuard("history");
 for(const statusCode of [401,403,404,409,429,500]){
  const failure=Object.assign(new Error(),{statusCode});
  await assert.rejects(read(()=>{throw failure;}),e=>e===failure);
 }
});
test("disponibilidade e carga das consultas de leitura",async()=>{
 const read=readGuard("load");
 let calls=0;
 await Promise.all(Array.from({length:1000},(_,i)=>read(()=>++calls,String(i%10))));
 assert.equal(calls,10);
});
