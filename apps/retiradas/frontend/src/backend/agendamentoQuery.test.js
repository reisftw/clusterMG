import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const require = createRequire(path.join(process.cwd(), "apps/retiradas/backend/package.json"));
const queryPath = require.resolve("./api/src/agendamentos/agendamentoQuery.js");
const dbPath = require.resolve("./api/src/db.js");
const scopePath = require.resolve("./api/src/security/regionalScope.js");

function mockModule(modulePath, exports) {
	require.cache[modulePath] = { id: modulePath, filename: modulePath, loaded: true, exports };
}

afterEach(() => {
	delete require.cache[queryPath];
	delete require.cache[dbPath];
	delete require.cache[scopePath];
});

it("separa pendentes das filas de recontato", async () => {
	const query = vi.fn(async (sql) => {
		if (String(sql).includes("distinct tecnico_nome")) return { rows: [] };
		if (String(sql).includes("count(*)::int total")) return { rows: [{ total: 0 }] };
		if (String(sql).includes("from agendamentos") && String(sql).includes("order by")) return { rows: [] };
		return { rows: [{ pendentes: 24, recontatos: 112 }] };
	});
	mockModule(dbPath, { query });
	mockModule(scopePath, { getUserRegional: vi.fn(() => "") });
	const agendamentoQuery = require("./api/src/agendamentos/agendamentoQuery.js");

	await agendamentoQuery.list({ period: "pending" });
	const summary = await agendamentoQuery.summary();
	const sql = query.mock.calls.map(([statement]) => String(statement)).join("\n");

	expect(sql).toContain("status in ('Aguardando dia','Enviado ao tecnico','Nao recolhido')");
	expect(sql).not.toContain("status not in ('Entregue','Concluido','Cancelado')");
	expect(summary).toMatchObject({ pendentes: 24, recontatos: 112 });
});

it("combina minhas responsabilidades com recontatos e multas", async () => {
	const query = vi.fn(async (sql) => {
		if (String(sql).includes("distinct tecnico_nome")) return { rows: [] };
		if (String(sql).includes("count(*)::int total")) return { rows: [{ total: 0 }] };
		return { rows: [] };
	});
	mockModule(dbPath, { query });
	mockModule(scopePath, { getUserRegional: vi.fn(() => "") });
	const agendamentoQuery = require("./api/src/agendamentos/agendamentoQuery.js");

	await agendamentoQuery.list({ period: "recontacts", mine: "1" }, { uid: "user-1", email: "user@sempre.net.br" });
	await agendamentoQuery.list({ period: "fines" }, { uid: "user-1" });
	const sql = query.mock.calls.map(([statement]) => String(statement)).join("\n");

	expect(sql).toContain("status='Aguardando recontato'");
	expect(sql).toContain("responsavel_id = any(");
	expect(sql).toContain("or responsavel_id is null");
	expect(sql).toContain("status='Multa'");
});

it("soma recontatos sem responsável ao resumo pessoal", async () => {
	const query = vi.fn(async (sql) => {
		if (String(sql).includes("responsavel_id is null")) return { rows: [{ total: 4 }] };
		return { rows: [{ recontatos: 3 }] };
	});
	mockModule(dbPath, { query });
	mockModule(scopePath, { getUserRegional: vi.fn(() => "") });
	const agendamentoQuery = require("./api/src/agendamentos/agendamentoQuery.js");

	const summary = await agendamentoQuery.summary({ uid: "user-1" }, { mine: true });

	expect(summary.recontatos).toBe(7);
});
