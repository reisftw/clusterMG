const { test } = require("node:test");
const assert = require("node:assert/strict");
const { consult } = require("./discover");

test("uma leitura por lote de movimentos, mantendo a verificação de O.S. e contrato", async () => {
 const row = { os_number:"011", os_id:"11", service:"22", day:"2026-12-20", missing:true };
 const ids = Array.from({length:20}, (_, i) => String(i+1));
 let queries = 0;
 const db = { query: async (sql, args) => {
  if (++queries === 1) return {rows:ids.map(mid=>({mid}))};
  assert.deepEqual(args,[ids,row.os_number]);
  return {rows:ids.map(mid=>({mid,serie:"AABBCCDDEE"+mid.padStart(2,"0")}))};
 }};
 const items = await consult(row,db,async path=>{
  if (path.includes("/ordem_servico/")) return {ordem_servico:{id_ordem_servico:11,numero_ordem_servico:"011",id_cliente_servico:22}};
  const id=Number(path.split("/").pop());
  return {movimento_estoque:{id_ordem_servico:id===2?99:11,origem:{id_cliente_servico:id===3?99:22}}};
 });
 assert.equal(queries,2);
 assert.equal(items.length,18);
 assert.ok(!items.some(i=>["2","3"].includes(i.mid)));
});
