const test = require("node:test");
const assert = require("node:assert/strict");

process.env.PGPASSWORD ||= "test";
const db = require("../db");
const documents = require("../documents");
const workflow = require("./agendamentoWorkflow");

test("conclusão automática de Aguardando cliente exige evidência, preserva histórico e é idempotente", async t => {
	const row = { id: "a", status: workflow.STATUS.CUSTOMER, os: "0123" };
	const events = [];
	t.mock.method(db, "connect", async () => ({
		release() {},
		async query(sql, values) {
			if (sql.includes("update agendamentos set status")) {
				assert.equal(values[4], true);
				return { rows: [{ ...row, status: values[1] }] };
			}
			if (sql.includes("insert into agendamentos_historico")) events.push(values);
			return { rows: [row] };
		},
	}));
	const user = { uid: "scheduler_agendamentos" };
	const input = { status: workflow.STATUS.COMPLETED, automatic: true, source: "hubsoft_automatico",
		reason: "Sem O.S. aberta", data: { os: row.os, evidence: "no_open_service_order" } };
	for (const patch of [{ automatic: false }, { data: {} }, { data: { ...input.data, os: "999" } }]) {
		await assert.rejects(workflow.transition(row.id, { ...input, ...patch }, user), { statusCode: 409 });
	}
	assert.equal(events.length, 0);
	const result = await workflow.transition(row.id, input, user);
	assert.equal(result.status, workflow.STATUS.COMPLETED);
	row.status = result.status;
	await workflow.transition(row.id, input, user);
	assert.equal(events.length, 1);
	assert.deepEqual(events[0].slice(2, 4), [workflow.STATUS.CUSTOMER, workflow.STATUS.COMPLETED]);
});

test("identificador interno da rotina não pode resolver outro agendamento por chave legada", async t => {
	const row = { id: "a", status: workflow.STATUS.RECONTACT, os: "0123" };
	t.mock.method(db, "connect", async () => ({
		release() {},
		async query(sql, values) {
			if (sql.includes("select * from agendamentos")) {
				assert.equal(sql, "select * from agendamentos where id=$1 for update");
				assert.deepEqual(values, ["a"]);
				return { rows: [row] };
			}
			assert.ok(["begin", "rollback"].includes(sql));
			return { rows: [] };
		},
	}));
	await assert.rejects(workflow.transition(row.id, {
		status: workflow.STATUS.COMPLETED, automatic: true, exactId: true, data: { os: "outra" },
	}, { uid: "scheduler_agendamentos" }), { statusCode: 409 });
});

test("motivo obrigatório e reenvio com versão única", async t => {
	for (const reason of [" ", "Outros", null, {}]) assert.throws(() => workflow.requiredReason(reason), { statusCode: 422 });
	const row = { id: "a", status: workflow.STATUS.SENT, lock_version: 3 };
	const events = [];
	t.mock.method(db, "connect", async () => ({
		release() {},
		async query(sql, values) {
			if (sql.includes("update agendamentos set status")) row.lock_version++;
			if (sql.includes("insert into agendamentos_historico")) events.push(values);
			return { rows: [row] };
		},
	}));
	const send = { status: row.status, reason: "Regional não retornou", resend: true, version: 3 };
	await workflow.transition("a", send, { uid: "id" });
	await assert.rejects(workflow.transition("a", send, {}), { statusCode: 409 });
	await workflow.transition("a", { ...send, resend: false }, {});
	assert.equal(events.length, 1);
	assert.equal(events[0][1], "REENVIO_REGIONAL");
	assert.equal(events[0][8], send.reason);
});

test("ranking separa motivo regional e deduplica O.S.", () => {
	const { ranking } = require("./regionalAttempts");
	const row = { id:"a", os:"001", regional:"Centro", envios_regionais:3 };
	const result = ranking([row, row, { ...row, os:"002", envios_regionais:2, motivo_regional:true },
		{ ...row, regional:"Sul", envios_regionais:1 }]);
	assert.equal(result.length, 2);
	assert.deepEqual(result[0], { regional:"CENTRO", total:2, recontatos:0, reincidentes:2, tres:1, atrasados:0, comMotivoRegional:1 });
	assert.equal(result[1].reincidentes, 0);
});

test("mantém a reincidência no recontato sem inflar a fila nem o atraso", () => {
	const { ranking } = require("./regionalAttempts");
	const item = { id:"a", regional:"Sul", status:"Aguardando recontato", envios_regionais:3, atrasado:true };
	const [row] = ranking([item, item]);
	assert.deepEqual(row, { regional:"SUL", total:1, recontatos:1, reincidentes:1, tres:1, atrasados:0, comMotivoRegional:0 });
});

test("valida transicoes operacionais", () => {
	for (const from of ["Aguardando dia", "Nao recolhido", "Aguardando recontato", "Aguardando cliente"]) {
		assert.doesNotThrow(() => workflow.assertTransition(from, workflow.STATUS.SENT, true));
		if (from !== "Aguardando dia") assert.throws(() => workflow.assertTransition(from, workflow.STATUS.SENT));
	}
	for (const from of workflow.TERMINAL) {
		assert.throws(() => workflow.assertTransition(from, workflow.STATUS.SENT, true));
	}
	assert.doesNotThrow(() => workflow.assertTransition("Nao recolhido", "Aguardando recontato"));
	assert.doesNotThrow(() => workflow.assertTransition("Aguardando dia", "Aguardando recontato"));
	assert.doesNotThrow(() => workflow.assertTransition("Enviado ao tecnico", "Aguardando recontato"));
	assert.doesNotThrow(() => workflow.assertTransition("Aguardando dia", "Concluido"));
	assert.doesNotThrow(() => workflow.assertTransition("Nao recolhido", "Concluido"));
	assert.doesNotThrow(() => workflow.assertTransition("Aguardando recontato", "Aguardando cliente"));
	assert.doesNotThrow(() => workflow.assertTransition("Aguardando cliente", "Aguardando dia"));
	assert.doesNotThrow(() => workflow.assertTransition("Aguardando recontato", "Multa"));
	assert.doesNotThrow(() => workflow.assertTransition("Enviado ao tecnico", "Multa"));
	assert.throws(() => workflow.assertTransition("Concluido", "Aguardando dia"), /Transição inválida/);
	assert.throws(() => workflow.assertTransition("Multa", "Aguardando dia"), /Transição inválida/);
});

test("normaliza somente telefones brasileiros validos", () => {
	assert.equal(workflow.normalizePhone("(31) 99876-5432"), "5531998765432");
	assert.equal(workflow.normalizePhone("+55 31 99876-5432"), "5531998765432");
	assert.equal(workflow.normalizePhone("123"), "");
});

test("prioriza o nome completo do perfil sobre o nome abreviado da sessao", () => {
	assert.equal(
		workflow.actor({
			uid: "pamela",
			displayName: "Pamelasilva",
			profile: { nome: "PAMELA GONCALVES SILVA" },
		}).name,
		"PAMELA GONCALVES SILVA",
	);
});

test("mensagem adapta nome e data sem placeholders", () => {
	const message = workflow.buildWhatsappMessage({ cliente_nome: "Maria Silva", data: "2026-12-05" });
	assert.match(message, /Olá, Maria/);
	assert.match(message, /05\/12\/2026/);
	assert.doesNotMatch(message, /\[[A-Z_]+\]/);
});

test("mensagem configuravel substitui as variaveis suportadas", () => {
	const message = workflow.buildWhatsappMessage(
		{ cliente_nome: "Maria Silva", data: "2026-12-05", os: "123" },
		"Oi {{primeiro_nome}}, data {{data_agendamento}}, O.S. {{os}}.",
	);
	assert.equal(message, "Oi Maria, data 05/12/2026, O.S. 123.");
});

test("mensagem normaliza data completa do banco e nunca exibe Invalid Date", () => {
	const timestamp = workflow.buildWhatsappMessage({
		cliente_nome: "Maria Silva",
		data: "2026-12-05T03:00:00.000Z",
	});
	const invalid = workflow.buildWhatsappMessage({
		cliente_nome: "Maria Silva",
		data: "data-invalida",
	});

	assert.match(timestamp, /05\/12\/2026/);
	assert.match(invalid, /a data combinada/);
	assert.doesNotMatch(invalid, /Invalid Date/);
});

test("transicao por id legado atualiza o id interno do agendamento", async () => {
	const originalConnect = db.connect;
	const queries = [];
	db.connect = async () => ({
		query: async (sql, params = []) => {
			queries.push({ sql, params });
			if (String(sql).includes("select * from agendamentos")) {
				return { rows: [{ id: "internal-123", document_id_original: "wa_123", status: "Aguardando dia" }] };
			}
			if (String(sql).includes("update agendamentos set status")) {
				return { rows: [{ id: "internal-123", status: "Enviado ao tecnico" }] };
			}
			return { rows: [] };
		},
		release: () => {},
	});

	try {
		const item = await workflow.transition(
			"wa_123",
			{ status: "Enviado ao tecnico", reason: "Teste" },
			{ uid: "admin", displayName: "Administrador" },
		);
		const lookup = queries.find(({ sql }) => String(sql).includes("select * from agendamentos"));
		const update = queries.find(({ sql }) => String(sql).includes("update agendamentos set status"));

		assert.deepEqual(lookup.params, ["wa_123", "agendamentos/wa_123"]);
		assert.equal(update.params[0], "internal-123");
		assert.equal(item.status, "Enviado ao tecnico");
	} finally {
		db.connect = originalConnect;
	}
});

test("liberar tratativa remove toda a responsabilidade", async () => {
	const originalConnect = db.connect;
	const queries = [];
	db.connect = async () => ({
		query: async (sql, params = []) => {
			queries.push({ sql: String(sql), params });
			if (String(sql).includes("select * from agendamentos")) {
				return { rows: [{ id: "appointment-1", status: "Aguardando recontato", responsavel_id: "user-1" }] };
			}
			if (String(sql).includes("update agendamentos set responsavel_id=null")) {
				return { rows: [{ id: "appointment-1", responsavel_id: null, responsavel_nome: null, assumido_em: null }] };
			}
			return { rows: [] };
		},
		release: () => {},
	});

	try {
		const item = await workflow.release("appointment-1", { uid: "admin" }, {});
		const update = queries.find(({ sql }) => sql.includes("update agendamentos set responsavel_id=null"));
		assert.ok(update);
		assert.deepEqual(update.params, ["appointment-1"]);
		assert.equal(item.responsavel_id, null);
	} finally {
		db.connect = originalConnect;
	}
});

test("multa encerra e preserva ou atribui o responsavel", async () => {
	const originalConnect = db.connect;
	const originalGetDocument = documents.getDocument;
	const originalUpsertDocument = documents.upsertDocument;
	const queries = [];
	db.connect = async () => ({
		query: async (sql, params = []) => {
			queries.push({ sql: String(sql), params });
			if (String(sql).includes("select * from agendamentos")) {
				return { rows: [{ id: "appointment-2", status: "Aguardando recontato", responsavel_id: null, responsavel_nome: null }] };
			}
			if (String(sql).includes("update agendamentos set status")) {
				return { rows: [{ id: "appointment-2", status: "Multa", responsavel_id: "admin", responsavel_nome: "Administrador" }] };
			}
			return { rows: [] };
		},
		release: () => {},
	});
	documents.getDocument = async () => null;
	documents.upsertDocument = async () => ({});

	try {
		const item = await workflow.transition("appointment-2", { status: "Multa", reason: "Tentativas esgotadas" }, { uid: "admin" });
		const update = queries.find(({ sql }) => sql.includes("update agendamentos set status"));
		assert.match(update.sql, /responsavel_id=case when \$2=\$8 then coalesce\(responsavel_id,\$9\)/);
		assert.equal(update.params[7], "Multa");
		assert.equal(update.params[8], "admin");
		assert.equal(item.responsavel_id, "admin");
	} finally {
		db.connect = originalConnect;
		documents.getDocument = originalGetDocument;
		documents.upsertDocument = originalUpsertDocument;
	}
});
