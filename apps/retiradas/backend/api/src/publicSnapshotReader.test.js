const test = require("node:test");
const assert = require("node:assert/strict");
const createReader = require("./publicSnapshotReader");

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
