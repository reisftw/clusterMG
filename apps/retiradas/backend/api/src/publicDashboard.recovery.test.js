const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL ||= "postgres://test:test@127.0.0.1:5432/test";
const { __testables } = require("./publicDashboard");

test("combina recuperacoes tecnicas e de loja no card mensal", () => {
	assert.deepEqual(
		__testables.combineRecoveredMetrics(
			{ total: 279, fast: 52, ac: 89, ax: 138, value: 47790 },
			{ total: 105, fast: 23, ac: 34, ax: 48, value: 17595 },
			387,
		),
		{ total: 387, fast: 75, ac: 123, ax: 186, unclassified: 3, value: 65385 },
	);
});
