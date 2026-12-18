const test = require("node:test");
const assert = require("node:assert/strict");
const X = require("xlsx");
const {generate} = require("./macWorkbook");
const {summarize} = require("./macAudit");

test("XLSX inclui todas as páginas sem arredondar protocolos e mantém filtros",async()=>{
	const rows=["Fechada","Aberta","Loja"].flatMap((stage,i)=>Array.from({length:35},(_,n)=>({
		number:(i===2?"loja:":"")+"001234567890123456"+i+n,stage,day:"2026-12-18",
		name:"=teste",code:"00123",regional:n?"Sul":"Norte",serial:n?null:"AABBCCDDEEFF"
	})));
	const filters={stage:"Aberta",regional:"Sul",state:"Sem MAC",page:2};
	assert.equal(summarize(rows,filters).rows.length,4);
	const read=async (f)=>X.read(await generate(summarize(rows,f,true).rows,"2026-01-01","2026-12-18",f.stage));
	const all=await read({});
	assert.equal(all.SheetNames.length,3);
	for (const s of Object.values(all.Sheets))assert.equal(s["!ref"],"A1:Q37");
	const one=await read(filters);
	assert.deepEqual(one.SheetNames,["O.S. abertas"]);
	const sheet=one.Sheets[one.SheetNames[0]];
	assert.equal(sheet["!ref"],"A1:Q36");
	assert.equal(sheet.A3.t,"s");
	assert.equal(sheet.D3.v,"00123");
	assert.equal(sheet.E3.f,undefined);
});
