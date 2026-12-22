const test=require('node:test');
const assert=require('node:assert/strict');
const {identifier,sameModel,evidence}=require('./comparison');
const order={item:"1",number:"014326001000039897",serial:"544B5422D5A1",report:{mac:"544B5422D5A1"},product:"ONU INTELBRAS HG6145F3",city:"Betim",day:"2026-12-12"};
const stock={id:"2",stock:"544B5422D5A2",model:"ONT GPON INTELBRAS HG6145F3",city:"BETIM",day:"2026-12-11"};
test("regional exige modelo, origem, sede do CAD e vínculo único",()=>{
 const regions=new Map([["BETIM","a"],["IGARAPE","a"],["JUATUBA","a"],["PRATA","b"]]);
 const os={...order,report:null,city:"Juatuba"};
 const cad={...stock,cad:"CAD Betim",city:"Igarapé"};
 const check=(change={},other=[])=>evidence([os],[{...cad,...change},...other],regions)[0]?.review;
 assert.equal(check().regional.matched,cad.stock);
 assert.equal(check().accepted,true);
 for(const change of [{city:"Prata"},{city:""},{cad:"CAD Prata"},{model:"ONT AX3000"},{day:"2026-12-04"}]){
  assert.equal(check(change).accepted,false);
 }
 assert.equal(check({},[{...cad,id:"4",used:true}]).accepted,false);
 assert.equal(evidence([os,{...os,item:"3",number:"3"}],[cad],regions)[0].review.accepted,false);
 const product="ONU THINK AC (S1.09.003.5)";
 assert.equal(evidence([{...os,product}],[{...cad,model:product}],regions)[0].review.accepted,true);
 const movement={...os,product,onu:"123456ABCDEF"};
 const received={...cad,model:product,stock:movement.onu};
 assert.equal(evidence([movement],[received],regions)[0].review.regional.criterion,"movement-sku");
 assert.equal(evidence([movement],[{...received,model:"OUTRO"}],regions)[0].review.accepted,false);
});
test("normaliza o fornecedor GPON sem converter o serial em MAC",()=>{
 assert.equal(identifier('4857544301234567'),'HWTC01234567');
 assert.equal(identifier('FF:FF:FF:FF:FF:FF'),'');
 assert.equal(sameModel('ONT AX3000','ONT AX3000'),false);
});
test("semelhança só conta quando há evidência adicional",()=>{
 assert.equal(evidence([order],[stock])[0].review.accepted,true);
 for(const change of [{city:'Outra'},{model:'AX3000'},{day:'2026-10-01'},{id:null}]){
  assert.ok(!evidence([order],[{...stock,...change}])[0]?.review.accepted);
 }
 assert.ok(!evidence([order],[{...stock,used:true}]).length);
 assert.ok(!evidence([order,{...order,item:'2',number:'2'}],[stock]).some(e=>e.review.accepted));
 assert.equal(evidence([order],[stock,{...stock,id:'3'}])[0].review.accepted,false);
});
test("Phy Addr exige associação ao mesmo aparelho",()=>{
 const good={...order,report:{mac:order.serial,phy:stock.stock}};
 assert.equal(evidence([good],[stock])[0].review.kind,'alternate');
 assert.equal(evidence([good],[stock])[0].review.accepted,true);
 assert.equal(evidence([{...good,report:{phy:stock.stock}}],[stock])[0].review.accepted,false);
});
test("um recebimento já vinculado ou disputado não pode ser reaproveitado",()=>{
 assert.equal(evidence([order],[{...stock,stock:order.serial,used:true}])[0].review.accepted,false);
 assert.equal(evidence([{...order,store:true}],[stock]).length,0);
 assert.equal(evidence([{...order,receipt:"3"}],[stock]).length,0);
});
