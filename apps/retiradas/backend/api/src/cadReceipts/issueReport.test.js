const {test}=require("node:test");
const assert=require("node:assert/strict");
const X=require("xlsx");
const {describe,workbook}=require("./issueReport");
const {sheets}=require("./parse");

test("Exporta todas as abas, preserva linhas, datas, zeros e texto literal",()=>{
 const input={cad:sheets[1],batch:11,received:"46297",reason:"MAC inválido",note:"Conferir caixa"};
 const report=X.read(workbook([{...input,line:81,mac:"=1+1"},{...input,line:5,mac:"000ABC"}].map(describe)));
 assert.deepEqual(report.SheetNames,sheets);
 const sheet=report.Sheets[sheets[1]];
 assert.equal(sheet.B4.v,5);
 assert.equal(sheet.C4.v,"02/10/2026");
 assert.equal(sheet.D4.v,"000ABC");
 assert.match(sheet.E4.v,/Conferir caixa/);
 assert.equal(sheet.D5.v,"=1+1");
 assert.equal(sheet.D5.f,undefined);
 assert.equal(sheet["!autofilter"].ref,"A3:E5");
});
test("Distingue MAC vazio, inválido, reservado e erro de data",()=>{
 const row={reason:"MAC inválido"};
 assert.match(describe(row).reason,/vazio/);
 assert.match(describe({...row,mac:"00GH"}).reason,/caractere/);
 assert.match(describe({...row,mac:"FFFFFFFFFFFF"}).reason,/reservado/);
 assert.equal(describe({reason:"Data inválida"}).invalid,false);
});
