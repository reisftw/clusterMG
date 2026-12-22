const test=require("node:test");
const assert=require("node:assert/strict");
const {validate,checkDelta,apply}=require("./deliveryRemovals");
const {listing}=require("./deliveryRemovals");
test("Histórico e relatório usam o mesmo mês da alteração em São Paulo",()=>{
 const q={history:"1",month:"2026-12",q:"Ana",page:"2"};
 const page=listing(q),report=listing({...q,report:"1"});
 assert.deepEqual(page.values,["Ana","2026-12-01",20]);
 assert.match(page.text,/created_at>=.*America\/Sao_Paulo/);
 assert.match(page.text,/created_at<.*interval '1 month'/);
 assert.equal(report.text,page.text.split(" limit 20")[0]);
 assert.deepEqual(report.values,["Ana","2026-12-01"]);
 assert.throws(()=>listing({...q,month:"2026-13"}),/válido/);
 assert.deepEqual(listing({...q,history:"0",report:"1"}).values,["Ana",20]);
});
const input={number:"014326000000000001",reason:"Entrega incorreta",removed:true,version:"0"};
test("Auditoria: lote exige motivo, versão e fechamentos únicos ainda em revisão",async()=>{
 const {selections,checkReview}=require("./deliveryRemovals");
 const item={...input,source_id:"31",closed_at:"2026-12-13T02:10:00Z"};
 const batch={items:[item],reason:input.reason};
 for(const change of [{items:[]},{items:[item,item]},{reason:" "},{items:Array(31).fill(item)}])
  assert.throws(()=>selections({...batch,...change}),{publicStatus:400});
 const rows=[{...item,evidence:{photos:0},tech:"A"}];
 const db={query:async(sql,args)=>{
  assert.match(sql,/os_number=any/);
  assert.equal(args[0],"2026-12-12");
  return {rows};
 }};
 await checkReview(db,selections(batch));
 rows[0].evidence.photos=1;
 await assert.rejects(checkReview(db,selections(batch)),{publicStatus:409});
 rows[0].evidence.photos=0;
 rows[0].removal={actor:"A",reason:input.reason};
 await assert.rejects(checkReview(db,selections(batch)),{publicStatus:409});
 const result=require("./orderAudit/report").summarize(rows,{level:"ok"});
 assert.equal(result.items[0].status,"OK · Removida da contagem");
 assert.equal(result.items[0].confirmation.reason,input.reason);
});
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
