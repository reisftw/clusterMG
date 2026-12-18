const {test}=require("node:test");
const assert=require("node:assert/strict");
const {verify}=require("./verified");
const {summarize}=require("./macAudit");

test("Vínculo em revisão continua pesquisável mas não entra nas entregas",()=>{
 const row={number:"123",stage:"Fechada",service:"99",review_mac:"ABC123456789"};
 const result=summarize([row],{q:"AB:C1:23:45:67:89"});
 assert.equal(result.rows[0].service,"99");
 assert.equal(result.rows[0].state,"Revisar vínculo");
 assert.equal(result.rows[0].links,0);
 assert.equal(result.rows[0].mac,"");
});

test("Pesquisa MAC com separadores e distingue comodato de devolução",()=>{
 const serial="7CC38566AB4C";
 const row={stage:"Aberta",serial,candidate:serial,number:"001",day:"2026-12-18"};
 for(const q of ["7c:c3:85:66:ab:4c","7CC3.8566.AB4C","7CC38566AB4C"]){
  const result=summarize([row],{q});
  assert.equal(result.rows[0].state,"Identificada");
  assert.match(result.rows[0].note,/contrato/);
  assert.equal(result.rows[0].links,0);
 }
});
test("Movimento precisa de uma única O.S., cliente de origem e contrato",async()=>{
 const source={id_cliente:10,id_cliente_servico:20};
 const m={id_movimento_estoque:1,id_ordem_servico:30,origem:source};
 const product={controle_patrimonial:true,id_movimento_estoque_produto:1,id_produto:2};
 const request=async path=>path.endsWith("patrimonios")
  ?{itens:{data:[{id_produto:2,mac:"B8:F0:B9:35:DA:68"}]}}
  :{movimento_estoque:m,produtos:{lista:[product]}};
 const rows=[];
 const db={query:async(_,args)=>{assert.deepEqual(args,[30,20,10]);return {rows};}};
 assert.deepEqual(await verify(db,request,1),[]);
 rows.push({os_number:"001"});
 const [proof]=await verify(db,request,1);
 assert.equal(proof.serial,"B8F0B935DA68");
 assert.equal(proof.number,"001");
 rows.push({os_number:"002"});
 assert.deepEqual(await verify(db,request,1),[]);
 await assert.rejects(verify(db,request,2),/divergente/);
 delete m.origem;
 assert.deepEqual(await verify(db,request,1),[]);
});
