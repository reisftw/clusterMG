const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_URL ||= "postgres://test:test@127.0.0.1:5432/test";

const {
	__testables: { classifyServiceOrderState, getAutomaticEligibility },
} = require("./agendamentoMapaReconciliation");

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
