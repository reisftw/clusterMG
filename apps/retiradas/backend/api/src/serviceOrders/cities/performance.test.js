const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregate, metrics, periods } = require("./performance");

test("soma as recuperações sem loja na cidade da execução, mesmo com abertura anterior", () => {
	const events = ["AA", "LOJA", "RETIRADA", "REGIONAL"].map((channel) => ({
		channel,
		cityId: "MG1",
		openedAt: "2026-08-01",
		productionDay: "2026-12-31",
	}));
	const result = aggregate(
		"2026-12",
		[
			...events,
			{ ...events[0], productionDay: "2027-01-01" },
			{ ...events[0], productionDay: null },
			{ ...events[0], cityId: null },
		],
		["MG1", "SP1"],
	);
	assert.deepEqual(
		[...result.totals],
		[
			["MG1", 3],
			["SP1", 0],
		],
	);
	assert.deepEqual(result.quality, {
		missingCity: 1,
		missingExecution: 1,
		unclassified: 0,
	});
});
test("competência e denominador", () => {
	assert.equal(periods("2027-01").churnMonth, "2026-12");
	assert.equal(periods("2028-03").churnMonth, "2028-02");
	assert.throws(() => periods("2026-13"));
	assert.equal(metrics({ production: 230, churn: 200 }).rate, 115);
	assert.equal(
		metrics({ production: 20, churn: 0 }).basis,
		"Sem base de cálculo",
	);
	assert.equal(
		metrics({ production: 20, churn: null }).basis,
		"Base indisponível",
	);
});
test("ritmo e projeção", () => {
	const result = metrics({
		production: 6,
		churn: 11,
		target: 90,
		elapsed: 2,
		remaining: 3,
	});
	assert.equal(result.required, 10);
	assert.equal(result.dailyRequired, 2);
	assert.equal(result.projection, 15);
});
