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

it("preserva filtros regionais, paginação e escopo na consulta de reincidência", async () => {
	const query = vi.fn(async (sql, values) => {
		const indices = [...sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1]));
		expect(Math.max(0, ...indices)).toBe(values.length);
		return { rows: [] };
	});
	mockModule(dbPath, { query });
	mockModule(scopePath, { getUserRegional: () => "Sul" });
	const service = require("./api/src/agendamentos/agendamentoQuery.js");
	await service.list({ period:"all", status:"Enviado ao tecnico", regional:"SUL", minAttempts:"3", overdue:"1", page:2 }, { role:"supervisor" });
	const [sql, values] = query.mock.calls.find(([statement]) => statement.includes("limit $"));
	expect(sql).toContain("interval '24 hours'");
	expect(values).toEqual(["Sul", "Enviado ao tecnico", "SUL", 3, 25, 25]);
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
	expect(sql).not.toContain("or responsavel_id is null");
	expect(sql).toContain("status='Multa'");
});

it("filtra agendamentos sem responsável sem atribuí-los", async () => {
	const query = vi.fn(async (sql) => {
		if (String(sql).includes("distinct tecnico_nome")) return { rows: [] };
		if (String(sql).includes("count(*)::int total")) return { rows: [{ total: 0 }] };
		return { rows: [] };
	});
	mockModule(dbPath, { query });
	mockModule(scopePath, { getUserRegional: vi.fn(() => "") });
	const agendamentoQuery = require("./api/src/agendamentos/agendamentoQuery.js");

	await agendamentoQuery.list({ period: "recontacts", unassigned: "1" }, { uid: "user-1" });
	const sql = query.mock.calls.map(([statement]) => String(statement)).join("\n");

	expect(sql).toContain("status='Aguardando recontato'");
	expect(sql).toContain("responsavel_id is null");
	expect(sql).not.toContain("responsavel_id = any(");
});
