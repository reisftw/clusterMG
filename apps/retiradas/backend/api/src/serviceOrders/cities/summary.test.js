const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { PassThrough } = require("node:stream");
const { readSource } = require("./source");
const { buildReport } = require("./report");
const exportReport = require("./export");

const month = "2027-01";
const day = month + "-01";
const cities = ["A", "B"].map(city => ({ city, region: "1", name: "Sul", uf: "MG" }));
async function sample(options) {
	const queries = [];
	const client = {
		async query(sql) {
			queries.push(sql);
			if (sql.includes("app_documents"))
				return { rows: [{ sempre: [{ dia: 1, totalDia: 570, loja: 20 }] }] };
			if (sql.includes("regional_cidades")) return { rows: cities };
			if (sql.includes("cancellation_competencies"))
				return { rows: [{ last_synced_at: day, total_records: 1000 }] };
			if (sql.includes("cancellation_records"))
				return { rows: cities.map((c,i) => ({ ...c, quantity: i ? 900 : 100 })) };
			if (sql.includes("city_performance_events")) return { rows: [
				{ kind: "target", scope_key: "global", value: 90 },
				{ kind: "target", scope_key: "r:1", value: 95 },
			] };
			if (sql.includes("hubsoft_sync_records"))
				return { rows: cities.map((c,i) => ({ ...c, day, source: "field",
					quantity: i ? 450 : 100, unique_rows: 550 })) };
			assert.match(sql, /maps_order_locations/);
			return { rows: [] };
		},
	};
	const input = await readSource(client, month, options);
	return { queries, input, result: buildReport(input, day) };
}

test("comparativo preserva consolidado e evita mapa, cadastro e lotes históricos", async () => {
	const full = await sample();
	const current = await sample({ withMap: false });
	const previous = await sample({ summaryOnly: true });
	assert.deepEqual([full, current, previous].map(x => x.queries.length), [7, 6, 4]);
	assert.deepEqual(previous.result.overall, full.result.overall);
	assert.deepEqual(current.result, full.result);
	assert.equal(full.result.overall.rate, 55);
	assert.equal(full.result.regions[0].rate, 55);
	assert.equal(full.result.storeTotal, 20);
});

test("meta municipal, herança e correção retroativa sem acúmulo", async () => {
	const { input, result } = await sample();
	const event = { kind: "target", scope_key: result.cities[0].key, value: 85 };
	input.events.push(event);
	const run = () => buildReport(input, day);
	assert.equal(run().cities[0].target, 85);
	assert.equal(run().regions[0].target, 95);
	event.value = null;
	assert.equal(run().cities[0].target, 95);
	input.events[1].value = null;
	assert.equal(run().cities[0].target, 90);
	input.meta.sempre[0].totalDia--;
	input.records[0].quantity--;
	for (const r of input.records) r.unique_rows--;
	assert.equal(run().overall.production, 549);
	assert.equal(run().cities[0].production, 99);
	assert.deepEqual(run(), run());
});

test("relatório Excel corresponde à visão municipal; PDF finaliza", async () => {
	const { result } = await sample();
	const stream = new PassThrough();
	stream.attachment = stream.set = () => stream;
	stream.send = bytes => bytes;
	const xlsx = require("xlsx");
	const file = xlsx.read(exportReport(result, "excel", stream, "1"), { type: "buffer" });
	const rows = xlsx.utils.sheet_to_json(file.Sheets[month], { header: 1 });
	assert.deepEqual(rows.slice(1).map(row => row.slice(1, 6)), [
		["B", 900, 450, 50, 95], ["A", 100, 100, 100, 95],
	]);
	const chunks = [];
	stream.on("data", chunk => chunks.push(chunk));
	const finished = once(stream, "end");
	exportReport(result, "pdf", stream);
	await finished;
	assert.match(Buffer.concat(chunks).toString("latin1"), /^%PDF-[\s\S]*%%EOF\s*$/);
});
