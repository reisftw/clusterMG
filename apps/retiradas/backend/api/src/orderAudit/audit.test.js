const test=require("node:test");
const assert=require("node:assert/strict");
const {classify,inspect}=require("./evidence");
const {summarize,workbook}=require("./report");
const row={tech:"Equipe",number:"014326267000543197",source_id:"4",moves:[],evidence:{text:"Retirado equipamento do cliente",photos:1}};
test("Foto verificada dispensa estoque e relato",()=>{
 assert.equal(classify(row),"Foto em verificação");
 const unique={...row,evidence:{text:"",photos:1,hashes:["a".repeat(32)]}};
 assert.equal(classify(unique),"Evidência suficiente");
 assert.equal(classify({...unique,exact:true,conflicts:[{}]}),"Foto semelhante em outra O.S.");
 assert.equal(classify({...row,evidence:{text:"",photos:1,hashes:[null]}}),"Foto em verificação");
 assert.equal(classify({...row,moves:[{}],evidence:{text:"Cliente ausente"}}),"Relato conflitante");
});
test("Compara em ambos os sentidos, sem confundir fotos da mesma ordem",async()=>{
 const {fingerprint,matches}=require("./photos");
 const sharp=require("sharp");
 const raw=Buffer.from(Array.from({length:256*256},(_,i)=>Math.round(120+50*Math.sin(i/256/20)+50*Math.cos(i%256/16))));
 const source=sharp(raw,{raw:{width:256,height:256,channels:1}});
 const first=await fingerprint(await source.clone().png().toBuffer());
 const resized=await fingerprint(await source.clone().resize(125).jpeg({quality:65}).toBuffer());
 const found=matches([{number:"1",hashes:[first,first]},{number:"2",hashes:[resized]},{number:"3",hashes:["f".repeat(32)]}]);
 assert.equal(found.get("1")[0].other,"2");
 assert.equal(found.get("2")[0].other,"1");
 assert.equal(found.size,2);
});
test("Não associa anexos de outra ordem",()=>{
 assert.throws(()=>inspect(row,{id_ordem_servico:4,numero_ordem_servico:"999",status:"finalizado",anexos:[]}));
});
test("Falha e fila não são inconsistências e XLSX mantém a O.S.",()=>{
 const data=summarize([{...row,conflicts:[{}]},{...row,evidence:null},{...row,failed:true,tech:"Outro"}],{level:"issue"});
 assert.deepEqual(data.counts,{total:3,issue:1,waiting:1,error:1,ok:0});
 assert.equal(data.ranking[0].issue,1);
 assert.equal(data.items.length,1);
 assert.equal(require("xlsx").read(workbook(data)).Sheets.Ordens.A2.v,row.number);
});
