const test=require("node:test");
const assert=require("node:assert/strict");
const {classify,inspect}=require("./evidence");
const {summarize,workbook}=require("./report");
const row={tech:"Equipe",number:"014326267000543197",source_id:"4",moves:[],evidence:{text:"Retirado equipamento do cliente",photos:1}};
test("O.S. fechada e foto não bastam",()=>{
 assert.equal(classify(row),"Sem movimento ou CAD exato");
 assert.equal(classify({...row,exact:true}),"Evidência suficiente");
 assert.equal(classify({...row,moves:[{}],evidence:{text:"Cliente ausente"}}),"Relato conflitante");
});
test("Não associa anexos de outra ordem",()=>{
 assert.throws(()=>inspect(row,{id_ordem_servico:4,numero_ordem_servico:"999",status:"finalizado",anexos:[]}));
});
test("Falha e fila não são inconsistências e XLSX mantém a O.S.",()=>{
 const data=summarize([row,{...row,evidence:null},{...row,failed:true,tech:"Outro"}],{level:"issue"});
 assert.deepEqual(data.counts,{total:3,issue:1,waiting:1,error:1,ok:0});
 assert.equal(data.ranking[0].issue,1);
 assert.equal(data.items.length,1);
 assert.equal(require("xlsx").read(workbook(data)).Sheets.Ordens.A2.v,row.number);
});
