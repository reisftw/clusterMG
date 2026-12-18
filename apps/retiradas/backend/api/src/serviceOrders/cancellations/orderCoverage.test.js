const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, fetchOrders, normalize } = require("./orderCoverage");
const base = { code: "35", contract: "19", cancelled: "2026-11-19", evidence: [] };
const order = { code: "35", contract: "19", kind: "ports", number: "001", opened: "2026-11-19" };
test("Atendimento de loja sem ordem e contrato de outro cliente não comprovam abertura", () => {
	const data = summarize(
		[{ ...base, evidence: [{ kind: "store", number: "998" }] }],
		[
			{ ...order, code: "40" },
			{ ...order, contract: "20" },
		],
	);
	assert.equal(data.counts.store, 1);
	assert.equal(data.counts.missing, 1);
	assert.deepEqual(data.items[0].numbers, []);
});
test("Não duplica cancelamentos ao finalizar e mudar para liberação", () => {
	const data = summarize(
		[
			{
				...base,
				evidence: [
					{ number: "001", kind: "registered" },
					{ number: "002", kind: "closed" },
				],
			},
		],
		[order, order],
	);
	assert.equal(data.counts.ports, 1);
	assert.equal(data.counts.matched, 1);
	assert.deepEqual(data.items[0].numbers, ["001", "002"]);
});
test("Ordem anterior isolada fica sinalizada para revisão", () => {
	const data = summarize([base], [{ ...order, opened: "2026-11-18" }]);
	assert.equal(data.counts.missing, 1);
	assert.equal(data.counts.earlier, 1);
});
test("Mantém finalizada e verifica cadastro de outro mês", () => {
	assert.equal(
		normalize({ id_tipo_ordem_servico: 5, numero_ordem_servico: "010", status: "finalizado" }).kind,
		"closed",
	);
	assert.equal(summarize([base], [{ ...order, opened: "2026-12-02" }]).counts.matched, 1);
});
test("Não aceita retorno paginado incompleto", async () => {
	const metadata = {
		tipos_ordem_servico: [5, 1487, 1488, 1490, 1493, 1495, 1496].map((id) => ({
			id_tipo_ordem_servico: id,
		})),
	};
	await assert.rejects(
		fetchOrders(
			"2026-11",
			async (path) =>
				path.endsWith("create")
					? metadata
					: { ordens_servico: { data: [], total: 2, current_page: 1, last_page: 1 } },
			() => {},
		),
		/incompleta/,
	);
});
