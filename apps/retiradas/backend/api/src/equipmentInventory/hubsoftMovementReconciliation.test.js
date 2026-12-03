const test = require("node:test");
const assert = require("node:assert/strict");

process.env.PGPASSWORD ||= "test";
const { __testables } = require("./hubsoftMovementReconciliation");

test("normalizes HubSoft withdrawal as technician custody and ignores consumables", () => {
	const movement = __testables.normalizeMovement({
		movimento_estoque: {
			id_movimento_estoque: 2513207, codigo_movimento: "abc", id_ordem_servico: 3404739,
			data_movimento: "2026-11-28 12:55:11", plataforma: "APP",
			vinculo_origem_display: "cliente", vinculo_destino_display: "Ak Engenharia 12",
			tipo_vinculo_origem_display: "Cliente", tipo_vinculo_destino_display: "Usuário",
			tipo_movimento_estoque: { prefixo: "retirada", nome: "Retirada" }, usuario_cadastro: { name: "Ak Engenharia 12" },
			origem: { id_cliente_servico: 1034046, cliente: { id_cliente: 558714, codigo_cliente: 538253, nome_razaosocial: "Maria" } },
		},
		produtos: { lista: [
			{ id_movimento_estoque_produto: 1, id_produto: 10, produto: "ONU HUAWEI EG8145V5", quantidade: "1 UN" },
			{ id_movimento_estoque_produto: 2, id_produto: 11, produto: "CONECTOR OPTICO APC", quantidade: "2 UN" },
		] },
	});
	assert.equal(movement.eventType, "RECOVERED_TECHNICIAN");
	assert.equal(movement.serviceOrderId, "3404739");
	assert.equal(movement.technicianName, "Ak Engenharia 12");
	assert.equal(movement.occurredAt, "2026-11-28T12:55:11-03:00");
	assert.equal(movement.products[0].networkAsset, true);
	assert.equal(movement.products[1].networkAsset, false);
});

test("preserves HubSoft local time when the source omits its timezone", () => {
	assert.equal(__testables.hubsoftDateTime("28/11/2026 12:55:11"), "2026-11-28T12:55:11-03:00");
	assert.equal(__testables.hubsoftDateTime("2026-11-28T15:55:11Z"), "2026-11-28T15:55:11Z");
});

test("classifies return to company stock as warehouse custody", () => {
	assert.equal(__testables.movementEventType({ movimento_estoque: {
		tipo_vinculo_destino_display: "Local de Estoque", tipo_movimento_estoque: { prefixo: "retorno_estoque" },
	} }), "RECOVERED_STORE");
});
