const test = require("node:test");
const assert = require("node:assert/strict");

process.env.PGPASSWORD ||= "test";
const { __testables } = require("./equipmentInventoryService");

test("depreciates equipment using straight-line annual rate", () => {
	const value = __testables.depreciationValue(1000, 20, "2025-01-01", new Date("2026-01-01"));
	assert.ok(value > 799 && value < 801);
});

test("does not depreciate below zero", () => {
	assert.equal(__testables.depreciationValue(1000, 40, "2020-01-01", new Date("2026-01-01")), 0);
});

test("accepts HubSoft paginated product payload", () => {
	assert.deepEqual(__testables.arrayFrom({ produtos: { data: [{ id: 1 }] } }), [{ id: 1 }]);
});

test("normalizes HubSoft product string and category", () => {
	const item = __testables.normalizeProduct({ produto: "ONT COM WIFI - THINK", categoria: "ONU", controle_patrimonial: true }, { clientId: "1", serviceId: "2", cidade: "Patos de Minas" });
	assert.equal(item.model, "ONT COM WIFI - THINK");
	assert.equal(item.type, "ONU");
	assert.equal(item.regional, "NOROESTE DE MINAS");
});
