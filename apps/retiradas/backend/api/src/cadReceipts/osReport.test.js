const test=require("node:test");
const assert=require("node:assert/strict");
const {read,classify}=require("./osReport");
const X=require("xlsx");
test("Um segundo recebimento não desfaz o vínculo da única O.S.",()=>{
 const {pair}=require("./link");
 const order={kind:0,key:"OS",previous:"9",day:"2026-01-01"};
 const receipts=["9","10"].map(key=>({kind:1,key,day:"2026-01-02"}));
 assert.equal(pair([order,...receipts])[0].receipt,"9");
 assert.equal(pair([order,{...order,key:"OS2"},...receipts])[0].receipt,null);
});
const base={number:"014326001000039897",code:"414007",status:"pendente",serial:"544B5422D5A1"};
test("Relatório mantém o zero da O.S., ignora FF e não interpreta PHY como MAC",()=>{
 const book=X.utils.book_new();
 X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([
  ["status","numero_ordem_servico","codigo_cliente","phy_addr","mac_addr"],
  ["pendente",base.number,base.code,"TK095422D5A0","54:4B:54:22:D5:A1"],
  ["pendente","014326001000039898",base.code,"54:4B:54:22:D5:A1","FF:FF:FF:FF:FF:FF"]
 ]),"OS");
 const result=classify(read(X.write(book,{type:"buffer",bookType:"xlsx"}),false).rows,false);
 assert.deepEqual(result.valid,[{...base,phy:"TK095422D5A0",open:true}]);
 assert.equal(result.stats.invalid,1);
});
test("Não mistura clientes, números repetidos e MACs compartilhados",()=>{
 assert.equal(classify([base,base],false).valid.length,1);
 assert.equal(classify([base,{...base,code:"42"}],false).valid.length,0);
 assert.equal(classify([base,{...base,number:"014326001000039899"}],false).valid.length,0);
});
test("Importação semanal exclui encerradas e identificadores truncados",()=>{
 const done={...base,status:"finalizado"};
 assert.equal(classify([done],false).valid.length,0);
 assert.equal(classify([done],true).valid.length,1);
 assert.equal(classify([{...base,number:"1.43E+16"}],false).valid.length,0);
});
