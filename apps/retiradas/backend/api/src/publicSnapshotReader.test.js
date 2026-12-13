const test = require("node:test");
const assert = require("node:assert/strict");
const createReader = require("./publicSnapshotReader");
const { readStaleWhileRevalidate } = require("./staleWhileRevalidateCache");

test("invalidação separa gerações e a conclusão antiga não remove a nova", async () => {
	const done = [];
	const read = createReader(() => new Promise((resolve) => done.push(resolve)));
	const get = (generation) => read("dashboard", { compact: true, generation });
	const old = get(1);
	const current = get(2);
	await Promise.resolve();
	done[0]("old");
	await old;
	assert.equal(get(2), current);
	done[1]("current");
	assert.equal(await current, "current");
});

test("reconstrução antiga não substitui resumo novo após invalidação", async () => {
	const cache = {};
	let finish;
	const old = readStaleWhileRevalidate(cache, () => new Promise((resolve) => { finish = resolve; }), 5000);
	await Promise.resolve();
	cache.pending = null;
	await readStaleWhileRevalidate(cache, () => "current", 5000);
	finish("old");
	await old;
	assert.equal(cache.data, "current");
});

for (const size of [5, 10, 25, 50]) {
	test(`dashboard: ${size} leituras concorrentes por formato`, async () => {
		let calls = 0;
		const read = createReader(async (_, { compact }) => {
			calls++;
			return compact;
		});
		const batch = Array.from({ length: size }, () => read("dashboard", { compact: true }));
		const full = read("dashboard", { compact: false });
		assert.deepEqual(await Promise.all(batch), Array(size).fill(true));
		assert.equal(await full, false);
		assert.equal(calls, 2);
	});
}

test("falha compartilhada permite nova tentativa", async () => {
	let calls = 0;
	const read = createReader(async () => {
		if (++calls === 1) throw new Error("offline");
		return "ok";
	});
	const get = () => read("dashboard", { compact: true });
	await Promise.all([assert.rejects(get(), /offline/), assert.rejects(get(), /offline/)]);
	assert.equal(await get(), "ok");
});
