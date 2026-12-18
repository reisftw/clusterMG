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
	assert.equal(data.counts.review, 1);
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
	assert.equal(data.counts.review, 1);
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
const { resolveHistory, historyFor } = require("./orderCoverage");
test("Só ausência confirmada entra em Sem O.S.", async () => {
	const item = { ...base, numbers: [], customer_id: 123 };
	const open = {
		numero_ordem_servico: "001",
		cliente_servico: { cliente: { codigo_cliente: "35" } },
		id_cliente_servico: "19",
		data_cadastro: "2026-11-10",
		id_tipo_ordem_servico: 1490,
	};
	const response = async () => ({
		status: "success",
		ordens_servico: { current_page: 1, last_page: 1, data: [open], total: 1 },
	});
	const orders = await historyFor(item, response, "2026-12-18");
	const found = resolveHistory(item, orders, [
		{ number: "001", contract: "19", kind: "registered" },
	]);
	assert.match(found.reason, /liberação de portas/);
	assert.equal(found.kind, "review");
	assert.equal(resolveHistory(item, [], []).kind, "missing");
	assert.equal(resolveHistory(item, [], [{ number: "004", contract: "99" }]).kind, "review");
	assert.equal(resolveHistory(item, [], [{ number: "009", contract: "19" }]).kind, "review");
	await assert.rejects(historyFor({ ...item, code: "1" }, response, "2026-12-18"));
});
test("Não trata resposta vazia ou parcial como ausência confirmada", async () => {
	for (const total of [0, 5])
		await assert.rejects(
			historyFor(
				{ ...base, customer_id: 5 },
				async () => ({
					status: "success",
					ordens_servico: { current_page: 1, last_page: 1, data: [], total },
				}),
				"2026-12-18",
			),
		);
});
test("Distingue limpeza, ausência operacional e ordem genérica do atendimento", async () => {
	const { checkClient } = require("./orderCoverage");
	const c = { ...base, customer_id: 123, numbers: [] };
	const request = async (path) => {
		const page = { current_page: 1, last_page: 1, total: 1 };
		return path.includes("/atendimento/")
			? {
					status: "success",
					atendimentos: {
						...page,
						data: [
							{
								id_atendimento: 2,
								id_cliente_servico: 19,
								tipo_atendimento: { descricao: "CANCELAMENTO" },
								ordem_servico_count: 1,
								protocolo: "1234",
							},
						],
					},
				}
			: {
					status: "success",
					ordens_servico: {
						...page,
						data: [
							{
								id_atendimento: 2,
								numero_ordem_servico: "001",
								id_tipo_ordem_servico: 500,
								id_cliente_servico: 19,
								cliente_servico: { cliente: { codigo_cliente: "35" } },
							},
						],
					},
				};
	};
	const [linked, clean, missing] = await checkClient(
		c,
		[c, { ...c, cleanup: true, contract: "20" }, { ...c, contract: "21" }],
		[],
		request,
		"2026-12-18",
	);
	assert.deepEqual(linked.numbers, ["001"]);
	assert.equal(linked.kind, "review");
	assert.match(linked.reason, /1234/);
	assert.equal(clean.kind, "cleanup");
	assert.equal(missing.kind, "missing");
	await assert.rejects(
		checkClient(
			c,
			[c],
			[],
			async (p) => (p.includes("/atendimento/") ? { status: "error" } : request(p)),
			"2026-12-18",
		),
	);
});
