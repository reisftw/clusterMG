const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_URL ||= "postgres://test:test@127.0.0.1:5432/test";

const {
	__testables: { classifyServiceOrderState, getAutomaticEligibility, reconcileAutomaticAppointment },
} = require("./agendamentoMapaReconciliation");

test("aguardando cliente: histórico só localiza a O.S., nunca confirma a baixa", async () => {
	const data = { data: "2026-12-09", status: "Aguardando cliente", os: "0123" };
	const calls = [];
	const context = {
		today: "2026-12-25",
		openMapOrderIndex: { serviceOrders: new Set(), customers: new Set() },
		synchronizedOrders: new Map([["0123", { active: false, hubsoft_id: "99", source_type: "RETIRADA FTTH" }]]),
		workflow: { transition: async (...args) => calls.push(args) },
	};
	const run = () => reconcileAutomaticAppointment({ data, documentId: "example" }, context);
	const order = { id_ordem_servico: 99, numero_ordem_servico: "0123", status: "pendente" };
	context.requestHubsoft = async () => { throw new Error("502"); };
	assert.equal((await run()).reason, "hubsoft_inconclusivo");
	context.requestHubsoft = async () => ({ ordem_servico: { ...order, numero_ordem_servico: "other", status: "finalizado" } });
	assert.equal((await run()).reason, "hubsoft_inconclusivo");
	context.requestHubsoft = async () => ({ ordem_servico: order });
	assert.equal((await run()).kind, "open");
	assert.equal(calls.length, 0);
	order.status = "finalizado";
	assert.equal((await run()).kind, "completed");
	assert.equal(calls[0][1].data.evidence, "evidence");
});

test("sem mapa, falha da integração não equivale a uma lista vazia válida", async () => {
	const context = {
		synchronizedOrders: new Map(),
		openMapOrderIndex: { serviceOrders: new Set(), customers: new Set() },
		workflow: { transition: async () => {} },
		hubsoftIntegration: { searchOrdensServico: async () => { throw new Error("timeout"); } },
	};
	const run = () => reconcileAutomaticAppointment({
		data: { data: "2026-12-09", status: "Aguardando cliente", os: "0123" },
	}, context);
	assert.equal((await run()).reason, "hubsoft_inconclusivo");
	context.hubsoftIntegration.searchOrdensServico = async () => ({ erro: true, data: [] });
	assert.equal((await run()).reason, "hubsoft_inconclusivo");
	context.hubsoftIntegration.searchOrdensServico = async () => ({ ordens_servico: [] });
	assert.equal((await run()).kind, "completed");
});

test("mantem agendamento quando existe retirada aberta", () => {
	const result = classifyServiceOrderState({
		numero_os: "014326341100716872",
		tipo: "RETIRADA FTTH",
		status: "AGUARDANDO AGENDAMENTO",
	}, "014326341100716872", { onlineResponse: true });

	assert.equal(result.state, "open");
});

test("conclui agendamento quando a O.S. virou Liberacao de Portas", () => {
	const result = classifyServiceOrderState({
		numero_os: "014326341100716872",
		tipo: "LIBERACAO DE PORTAS",
		status: "AGUARDANDO AGENDAMENTO",
	}, "014326341100716872", { onlineResponse: true });

	assert.deepEqual(result, {
		state: "completed",
		reason: "no_open_service_order",
	});
});

test("verifica agendamentos futuros para nao enviar O.S. ja resolvida", () => {
	const result = getAutomaticEligibility({
		data: "2026-12-12",
		status: "Aguardando dia",
	}, { today: "2026-12-11" });

	assert.deepEqual(result, { ok: true });
});
