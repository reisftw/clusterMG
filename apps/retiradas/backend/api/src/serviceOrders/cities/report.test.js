const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildReport } = require("./report");
function fixture() {
	const cities = ["A", "B"].map((city) => ({
		city,
		region: "1",
		name: "R",
		uf: "MG",
	}));
	return {
		month: "2027-01",
		churnMonth: "2026-12",
		cities,
		sync: { last_synced_at: "2027-01-01", total_records: 1000 },
		churn: cities.map((c, i) => ({ ...c, quantity: i ? 900 : 100 })),
		meta: {
			sempre: [{ dia: 1, totalDia: 450, loja: 50 }],
			onnet: [{ dia: 1, totalDia: 100, loja: 0 }],
		},
		records: [
			["A", "store", 50, 50],
			["A", "field", 50, 500],
			["B", "field", 450, 500],
		].map(([city, source, quantity, unique_rows]) => ({
			day: "2027-01-01",
			city,
			source,
			quantity,
			unique_rows,
		})),
		events: [
			{ kind: "target", scope_key: "global", value: 90 },
			{ kind: "target", scope_key: "r:1", value: 95 },
		],
	};
}
test("loja fica separada das recuperações, taxas e séries diárias", () => {
	const data = buildReport(fixture(), "2027-01-01");
	assert.equal(data.storeTotal, 50);
	assert.equal(data.cities[0].production, 50);
	assert.equal(data.overall.daily["2027-01-01"], 500);
	assert.equal(data.regions[0].daily["2027-01-01"], 500);
	assert.equal(data.overall.rate, 50);
	assert.equal(data.regions[0].rate, 50);
	assert.equal(data.overall.target, 90);
	assert.equal(data.cities[0].target, 95);
	assert.equal(data.missingProduction, 0);
});
test("base FTTH exclui demais cancelamentos sem invalidar a carga", () => {
	const f = fixture();
	f.sync.total_records = 4577;
	f.churn = [
		{ city: "A", region: "1", quantity: 3106, synced: 3258 },
		{ city: "B", region: "1", quantity: 1292, synced: 1319 },
	];
	const result = buildReport(f, "2027-01-01");
	assert.equal(result.overall.churn, 4398);
	assert.equal(result.overall.production, 500);
});
test("a produção oficial não é truncada pelo número de registros únicos", () => {
	const f = fixture();
	f.meta.sempre[0].totalDia++;
	f.records[1].applied = 501;
	const result = buildReport(f, "2027-01-01");
	assert.equal(result.overall.production, 501);
	assert.equal(result.missingProduction, 1);
	assert.equal(result.cities[0].production, 50);
});
test("não atribui homônimos sem vínculo inequívoco", () => {
	const f = fixture();
	f.cities.push({ city: "A", region: "2", name: "L", uf: "SP" });
	const data = buildReport(f, "2027-01-01");
	assert.equal(data.missingProduction, 50);
	assert.equal(data.missingChurn, 0);
});
test("não mistura lotes incompletos e não presume churn zero", () => {
	const f = fixture();
	f.records.pop();
	f.sync = null;
	const data = buildReport(f, "2027-01-01");
	assert.equal(data.missingProduction, 500);
	assert.equal(data.overall.rate, null);
	assert.equal(data.overall.churn, null);
});
test("usuário com consulta não pode gravar ou baixar sem permissão", async (t) => {
	const express = require("express");
	const router = require("./router");
	const app = express();
	const allow = (req, res, next) => next();
	const can = (_user, id) => id.endsWith(".view");
	app.use(
		express.json(),
		router({
			requireAuthenticated: allow,
			requireCsrfToken: allow,
			requireAnyPermission: (ids) => (req, res, next) =>
				ids.some((id) => can(null, id)) ? next() : res.sendStatus(403),
			hasPermission: can,
		}),
	);
	const server = app.listen(0, "127.0.0.1");
	await new Promise((resolve) => server.once("listening", resolve));
	t.after(() => server.close());
	const base = "http://127.0.0.1:" + server.address().port;
	assert.equal(
		(await fetch(base + "/configuracoes", { method: "POST" })).status,
		403,
	);
	assert.equal(
		(await fetch(base + "/relatorios?month=2026-01&export=pdf")).status,
		403,
	);
});
