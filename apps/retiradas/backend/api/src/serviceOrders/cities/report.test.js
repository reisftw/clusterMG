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
test("auditoria completa posterior substitui o lote divergente sem somar duas vezes", () => {
	const f = fixture();
	const audit = f.records.slice(1).map(item => ({ ...item, audited: true, applied: 500 }));
	f.records[1].quantity = 49;
	for (const item of f.records) item.unique_rows = 499;
	f.records.push(...audit);
	assert.equal(buildReport(f, f.month).missingProduction, 0);
});
test("regional confirmada pelo código e município sem cadastro ficam separados", () => {
	const f = fixture();
	f.cities.push({ city: "A", region: "2", name: "Outro", uf: "MG" });
	Object.assign(f.records[1], { code: "12", channel: "REGIONAL", owner: "R" });
	f.records[2].city = "Outra";
	const report = buildReport(f, f.month);
	assert.equal(report.cities[0].production, 50);
	assert.equal(report.regions.find(r => r.name === "Sem regional").production, 450);
});
test("preserva canais verificados e não rateia divergência entre cidades", () => {
	const f = fixture();
	Object.assign(f.meta.sempre[0], { agente: 50, equipe: 350 });
	f.meta.onnet[0].equipe = 100;
	f.meta.technicians = [{ name: "T", daily: [450] }];
	f.records[1].channel = "AA";
	Object.assign(f.records[2], { channel: "RETIRADA", owner: "T", quantity: 451 });
	f.records.push({ ...f.records[2], city: "A", quantity: 1 });
	for (const item of f.records) item.unique_rows = 502;
	assert.equal(buildReport(f, f.month).missingProduction, 450);
});
test("fechamento histórico de março só desconta OUTROS quando o responsável confere", () => {
	const f = fixture();
	f.month = "2026-03";
	f.churnMonth = "2026-02";
	f.meta.sempre = [{ dia: 1, totalDia: 5, loja: 1, agente: 1, regionais: 3 }];
	f.meta.onnet = [];
	f.meta.regionais = [{ name: "R", daily: [3] }];
	f.records = [
		{ city: "A", channel: "REGIONAL", quantity: 3, other_orders: 2 },
		{ city: "B", channel: "REGIONAL", quantity: 2, other_orders: 0 },
		{ city: "B", channel: "AA", quantity: 1, other_orders: 1 },
	].map(item => ({ ...item, day: "2026-03-01", audited: true, owner: "R",
		source: "field", unique_rows: 6, applied: 6 }));
	const read = () => buildReport(f, "2026-12-13");
	assert.deepEqual(read().cities.map(c => c.production), [1, 3]);
	assert.equal(read().missingProduction, 0);
	f.records[0].other_orders = 1;
	assert.equal(read().missingProduction, 3);
	f.records[0].other_orders = 2;
	f.month = "2026-04";
	for (const item of f.records) item.day = "2026-04-01";
	assert.equal(read().missingProduction, 3);
});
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
