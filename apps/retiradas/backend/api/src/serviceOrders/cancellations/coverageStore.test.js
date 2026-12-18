const test=require("node:test");
const assert=require("node:assert/strict");
process.env.DATABASE_URL ||= "postgres://localhost/test";
const db=require("../../db");
const {coverage,tick}=require("./orderCoverage");

test("competência completa é reutilizada; atualização incompleta preserva o último resultado",async t=>{
	const report={state:"complete",items:[{code:"001"}]};
	let failed=false;
	t.mock.method(db,"query",async sql=>{
		assert.match(sql,/select c.report/);
		return {rows:[{report,due:false,failed}]};
	});
	const read=()=>coverage({query:{competencia:"2026-01"}},{set(){},json:r=>r},assert.fail);
	assert.deepEqual(await read(),report);
	failed=true;
	assert.deepEqual(await read(),{...report,state:"partial"});
});
test("leituras concorrentes não iniciam outra busca durante a reserva",async t=>{
	let attempts=0;
	t.mock.method(db,"query",async sql=>{
		if(sql.includes("insert into ftth_order_coverage")){
			attempts++;
			await new Promise(resolve=>setImmediate(resolve));
			return {rowCount:0};
		}
		assert.match(sql,/interval '1 hour'/);
		return {rows:[{competencia:"2026-12"}]};
	});
	await Promise.all([tick(),tick()]);
	assert.equal(attempts,1);
});
