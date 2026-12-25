const test = require("node:test");
const assert = require("node:assert/strict");
process.env.PGPASSWORD ||= "test";
const db = require("../db");
const { createReadCache } = require("./readCache");

test("preserva usuário, regional e papel; limita filtros e une leituras concorrentes", async () => {
	const cache = createReadCache(2, 60000, "test");
	let calls = 0;
	const read = (uid, regional, role = "A", filter = "1") =>
		db.runWithRequestContext({ uid, role, regional }, () => cache.read(filter, async () => ++calls));
	assert.deepEqual(await Promise.all(Array.from({ length: 30 }, () => read("a", "BH"))), Array(30).fill(1));
	assert.equal(await read("b", "BH"), 2);
	assert.equal(await read("b", "MG"), 3);
	assert.equal(await read("a", "BH"), 4);
	assert.equal(await read("a", "BH", "B"), 5);
	assert.equal(await read("a", "BH", "B", "2"), 6);
	assert.equal(await read("", "BH"), 7);
	assert.equal(await read("", "BH"), 8);
});

test("uma leitura anterior à atualização não repõe o cache e uma falha não vira sucesso", async (t) => {
	const cache = createReadCache(4, 60000, "test");
	let finish;
	const old = cache.read("", () => new Promise(resolve => { finish = resolve; }));
	await Promise.resolve();
	cache.clear();
	assert.equal(await cache.read("", async () => "novo"), "novo");
	finish("anterior");
	await old;
	assert.equal(await cache.read("", async () => "não chamado"), "novo");
	const future = Date.now() + 200000;
	t.mock.method(Date, "now", () => future);
	await assert.rejects(cache.read("", async () => { throw new Error("indisponível"); }), /indisponível/);
	assert.equal(await cache.read("", async () => "recuperado"), "recuperado");
});
