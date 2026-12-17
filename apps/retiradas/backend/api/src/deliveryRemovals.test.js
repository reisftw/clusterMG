const test=require("node:test");
const assert=require("node:assert/strict");
const {validate,checkDelta,apply}=require("./deliveryRemovals");
const input={number:"014326000000000001",reason:"Entrega incorreta",removed:true,version:"0"};
test("Preserva zeros e exige O.S. e motivo",()=>{
 assert.equal(validate(input).number,input.number);
 for(const bad of [{number:123},{reason:"    "},{removed:"false"},{version:null}])
  assert.throws(()=>validate({...input,...bad}),{publicStatus:400});
});
test("Remoção e restauração não descontam loja nem duas ordens",()=>{
 const before={day:54,month:2248,store:11},after={day:53,month:2247,store:11};
 checkDelta(before,after,true);
 checkDelta(after,before,false);
 for(const change of [{store:10},{day:52},{month:2248}])
  assert.throws(()=>checkDelta(before,{...after,...change},true),{publicStatus:409});
});
test("Versão antiga ou remoção duplicada não grava",async()=>{
 for(const row of [{removed:true,version:"0"},{removed:false,version:"2"}]){
  const c={query:async sql=>{assert.match(sql,/^select/);return {rows:[row]};}};
  await assert.rejects(apply(c,input,{uid:"test"}),{publicStatus:409});
 }
});
