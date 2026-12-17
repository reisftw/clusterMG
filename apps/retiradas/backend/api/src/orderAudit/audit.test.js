const test=require("node:test");
const assert=require("node:assert/strict");
const {classify,inspect}=require("./evidence");
const {summarize,workbook}=require("./report");
const row={tech:"Equipe",number:"014326267000543197",source_id:"4",moves:[],evidence:{text:"Retirado equipamento do cliente",photos:1}};
test("Foto basta mesmo com relato conflitante, sem assinatura e sem movimento",()=>{
 const item={...row,conflicts:[{}],evidence:{photos:1,text:"Cliente ausente",hashes:[null]}};
 assert.equal(classify(item),"OK · Com foto");
 assert.equal(summarize([item],{}).counts.ok,1);
 assert.equal(classify({...row,exact:true,evidence:{signed:true,photos:0}}),"Revisar · Sem foto ou devolução");
});
test("Usa apenas os metadados do anexo",()=>{
 const order={id_ordem_servico:4,numero_ordem_servico:row.number,status:"finalizado",anexos_count:2,anexos:[{extensao:"JPG"}]};
 assert.equal(inspect(row,order).evidence.photos,1);
 assert.throws(()=>inspect(row,{...order,anexos:[]}));
});
test("Não associa anexos de outra ordem",()=>{
 assert.throws(()=>inspect(row,{id_ordem_servico:4,numero_ordem_servico:"999",status:"finalizado",anexos:[]}));
});
test("Falha e fila não são inconsistências e XLSX mantém a O.S.",()=>{
 const data=summarize([{...row,evidence:{photos:0}},{...row,evidence:null},{...row,failed:true,tech:"Outro"}],{level:"issue"});
 assert.deepEqual(data.counts,{total:3,issue:1,waiting:1,error:1,ok:0});
 assert.equal(data.ranking[0].issue,1);
 assert.equal(data.items.length,1);
 assert.equal(require("xlsx").read(workbook(data)).Sheets.Ordens.A2.v,row.number);
});
test("Movimento ou confirmação manual independem da foto, inclusive em falha de leitura",()=>{
 const item={...row,failed:true,evidence:null};
 const batch=summarize([{...item,moves:[{id:"1"}]},{...item,confirmation:{actor:"Supervisão",reason:"Conferido"}}],{});
 assert.equal(batch.counts.ok,2);
 assert.equal(batch.ranking[0].issue,0);
 assert.equal(batch.items[1].status,"OK · Manual");
 assert.equal(require("xlsx").read(workbook(batch)).Sheets.Ordens.P3.v,"Supervisão");
});
