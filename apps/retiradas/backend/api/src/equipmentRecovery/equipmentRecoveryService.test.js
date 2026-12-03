const test = require("node:test");
const assert = require("node:assert/strict");

process.env.PGPASSWORD ||= "test";
const { _private } = require("./equipmentRecoveryService");

test("treats a reconciled commodity return from Playground as warehouse delivery", () => {
	assert.equal(
		_private.movementCustody({
			tipo_operacao: "DEVOLUÇÃO DE COMODATO",
			observacao_raw: "Operacao: Retirada Destino: Técnico: SUB 03 | DENIS COSTA",
			raw_payload: { item: { estoque_local_destino: { prefixo: "tecnico" } } },
		}),
		"WAREHOUSE",
	);
});

test("keeps an ordinary withdrawal in technician custody", () => {
	assert.equal(
		_private.movementCustody({
			tipo_operacao: "RETIRADA",
			observacao_raw: "Operacao: Retirada Destino: Técnico: SUB 03 | DENIS COSTA",
			raw_payload: { item: { estoque_local_destino: { prefixo: "tecnico" } } },
		}),
		"TECHNICIAN_BAG",
	);
});
