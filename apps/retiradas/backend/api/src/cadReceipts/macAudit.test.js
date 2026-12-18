const { test } = require("node:test"),
	assert = require("node:assert/strict");
const { summarize, TYPES } = require("./macAudit");
test("Seis tipos de retirada e atendimento separado; não confunde contrato com retirada", () => {
	assert.equal(new Set(TYPES).size, 6);
	const base = { code: "1", day: "2026-01-02", stage: "Fechada", number: "001" };
	const rows = [
		{ ...base, candidate: "ABC" },
		{ ...base, number: "002", serial: "001", cad: "Betim" },
		{ ...base, number: "002", serial: "002" },
		{ ...base, number: "loja:002", stage: "Loja" },
		{ ...base, number: "003", serial: "003", locations: "Betim" },
	];
	const r = summarize(rows, { stage: "Fechada" });
	assert.equal(r.total, 3);
	assert.equal(r.clients, 1);
	assert.equal(r.counts["Sem MAC"], 1);
	assert.equal(r.counts.Parcial, 1);
	assert.equal(r.counts["Revisar vínculo"], 1);
	assert.equal(summarize(rows, { state: "Sem MAC", q: "ABC" }).matched, 1);
});
