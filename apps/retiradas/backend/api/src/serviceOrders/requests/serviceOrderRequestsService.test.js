const { test } = require("node:test");
const assert = require("node:assert/strict");

const dbPath = require.resolve("../../db");
const hubsoftPath = require.resolve("../../hubsoftSyncProfiles");
const realtimePath = require.resolve("../../realtime");
const semprePath = require.resolve("../../sempreIntegration");

require.cache[dbPath] = {
	id: dbPath,
	filename: dbPath,
	loaded: true,
	exports: {},
};
require.cache[hubsoftPath] = {
	id: hubsoftPath,
	filename: hubsoftPath,
	loaded: true,
	exports: {},
};
require.cache[realtimePath] = {
	id: realtimePath,
	filename: realtimePath,
	loaded: true,
	exports: { broadcastRealtime() {} },
};
require.cache[semprePath] = {
	id: semprePath,
	filename: semprePath,
	loaded: true,
	exports: {},
};

const { __testables } = require("./serviceOrderRequestsService");

const metadata = {
	tipos_ordem_servico: [
		{ id_tipo_ordem_servico: 100, descricao: "RETIRADA FTTH" },
		{ id_tipo_ordem_servico: 1487, descricao: "CANCELAMENTO FTTH" },
	],
};

test("resposta inválida não equivale a cliente sem O.S.", async () => {
	const hubsoft = require(hubsoftPath);
	hubsoft.automationRequest = async () => ({ raw: "unexpected" });
	await assert.rejects(__testables.queryOpenOrders({}, "/read", {}), { statusCode: 502 });
	hubsoft.automationRequest = async () => ({ ordens_servico: { data: [] } });
	assert.deepEqual(await __testables.queryOpenOrders({}, "/read", {}), { ordens_servico: { data: [] } });
});

test("metadados: não guarda erro e recupera 502 transitório sem duplicar a fila", async () => {
	const hubsoft = require(hubsoftPath);
	hubsoft.automationRequest = async () => ({});
	await assert.rejects(__testables.getAutomationMetadata({}), { statusCode: 502 });
	let calls = 0;
	hubsoft.automationRequest = async (_, path, options) => {
		assert.equal(path, "/api/v1/ordem_servico/create");
		assert.equal(options.method, "GET");
		assert.equal(options.retryTransient, false);
		if (++calls === 1) throw Object.assign(new Error("offline"), { statusCode: 502 });
		return metadata;
	};
	const values = await Promise.all(Array.from({length:30}, () => __testables.getAutomationMetadata({})));
	assert.ok(values.every(value => value === metadata));
	assert.equal(calls, 2);
});

test("busca considera o tipo original e o tipo final da efetivacao", () => {
	const types = __testables.candidateOrderTypes(metadata, "RETIRADA FTTH");
	assert.deepEqual(
		types.map((item) => item.id_tipo_ordem_servico),
		[100, 1487],
	);
});

test("busca nao duplica o tipo quando a OS ja foi efetivada", () => {
	const types = __testables.candidateOrderTypes(metadata, "CANCELAMENTO FTTH");
	assert.deepEqual(
		types.map((item) => item.id_tipo_ordem_servico),
		[1487],
	);
});
