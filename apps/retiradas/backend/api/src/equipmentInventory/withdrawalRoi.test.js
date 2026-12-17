const test=require("node:test");
const assert=require("node:assert/strict");
const calc=require("./withdrawalRoi");
test("Custo por retirada, não por equipamento",()=>{
 const {costs,roi}=calc(2,220,3);
 assert.equal(costs.value,110);
 assert.equal(roi.value,100);
 assert.equal(calc(1,27.5,1).roi.value,-50);
 assert.equal(calc(1,55,1).roi.value,0);
 assert.equal(calc(0,0,0).roi.value,null);
 assert.equal(calc(2,0,0).roi.value,null);
});
