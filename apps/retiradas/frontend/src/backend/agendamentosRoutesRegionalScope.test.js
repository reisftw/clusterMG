// Testes de rota do IDOR/escopo regional (Fase A) e do DTO/validação
// centralizada (Fase C) — docs/TECHNICAL-AUDIT.md, achados #3 e #20 — em
// vps/api/src/agendamentos/routes/agendamentosRoutes.js: PUT/DELETE por
// :id verificam que o agendamento pertence à regional do usuário
// autenticado (quando o papel é escopado), e POST/PUT agora validam o
// corpo via AgendamentoWriteDTO (campos obrigatórios, enums, anti mass
// assignment).
//
// `createAgendamentosRouter` recebe os middlewares de auth/permissão/CSRF
// por injeção de dependência (fábrica) — não precisamos mockar `auth.js`
// inteiro, só o `agendamentosRepository` (required direto dentro do
// arquivo da rota).
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(path.join(process.cwd(), "apps/retiradas/backend/package.json"));
const express = require("express");
const routesDir = path.join(process.cwd(), "apps/retiradas/backend/api/src/agendamentos/routes");
const repoPath = require.resolve(
	path.join(process.cwd(), "apps/retiradas/backend/api/src/agendamentosRepository.js"),
);
const auditLogPath = require.resolve(path.join(process.cwd(), "apps/retiradas/backend/api/src/auditLog.js"));
const reconciliationPath = require.resolve(
	path.join(process.cwd(), "apps/retiradas/backend/api/src/agendamentoMapaReconciliation.js"),
);
const routesPath = require.resolve(path.join(routesDir, "agendamentosRoutes.js"));

let repoMock;
let auditLogMock;
let reconciliationMock;

function setRepoMock() {
	repoMock = {
		listAppointments: vi.fn(async () => []),
		listAppointmentLogs: vi.fn(async () => []),
		createAppointment: vi.fn(async (payload) => ({ id: "novo-1", ...payload })),
		getAppointment: vi.fn(async () => null),
		updateAppointment: vi.fn(async (id, patch) => ({ id, ...patch })),
		deleteAppointment: vi.fn(async () => 1),
	};
	require.cache[repoPath] = {
		id: repoPath,
		filename: repoPath,
		loaded: true,
		exports: repoMock,
	};
	// auditLog.js exige vps/api/src/db.js no topo, que lanca erro sincrono
	// se nenhuma env var de conexao estiver definida (ver db.js:4-8) — mock
	// pra nao precisar de Postgres real so pra testar a rota.
	auditLogMock = {
		recordAuditLog: vi.fn(async () => undefined),
		calculateChangedFields: vi.fn((before, after) => {
			const beforeKeys = before && typeof before === "object" ? Object.keys(before) : [];
			const afterKeys = after && typeof after === "object" ? Object.keys(after) : [];
			const changed = new Set();
			for (const key of new Set([...beforeKeys, ...afterKeys])) {
				if (JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key])) changed.add(key);
			}
			return Array.from(changed);
		}),
	};
	require.cache[auditLogPath] = {
		id: auditLogPath,
		filename: auditLogPath,
		loaded: true,
		exports: auditLogMock,
	};
	reconciliationMock = {
		getCompletedAppointmentsWorkerStatus: vi.fn(async () => ({
			active: true,
			lastAutomaticRun: "2026-10-17T12:00:00.000Z",
		})),
		runCompletedAppointmentsReconciliation: vi.fn(async () => ({
			checked: 8,
			concluidos: 2,
			aindaAbertos: 6,
		})),
	};
	require.cache[reconciliationPath] = {
		id: reconciliationPath,
		filename: reconciliationPath,
		loaded: true,
		exports: reconciliationMock,
	};
	delete require.cache[routesPath];
}

function fakeUser(role, regional, extra = {}) {
	return { role, regional, profile: { role, regional }, ...extra };
}

// Payload válido mínimo, batendo com o formulário real
// (src/modules/agendamentos/components/AgendamentoModal.jsx).
function validPayload(overrides = {}) {
	return {
		tecnico_nome: "João Técnico",
		codigo_cliente: "12345",
		cliente_nome: "Cliente Teste",
		cidade: "Uberlândia",
		data: "2026-09-10",
		turno: "Manha",
		hora: "09:00",
		status: "Aguardando dia",
		observacao: "",
		...overrides,
	};
}

function buildApp(user) {
	const createAgendamentosRouter = require(routesPath);
	const app = express();
	app.use(express.json());
	app.use((req, _res, next) => {
		req.user = user;
		next();
	});
	const router = createAgendamentosRouter({
		requireAuthenticated: (_req, _res, next) => next(),
		requireAnyPermission: () => (_req, _res, next) => next(),
		requireCsrfToken: (_req, _res, next) => next(),
	});
	app.use("/api/agendamentos", router);
	app.use((error, _req, res, _next) => {
		const status = error.statusCode || 500;
		const body = { error: error.statusCode ? error.message : "Erro interno." };
		if (error.code === "VALIDATION_ERROR" && error.fields) {
			body.code = error.code;
			body.fields = error.fields;
		}
		res.status(status).json(body);
	});
	return app;
}

describe("IDOR + DTO: PUT/DELETE/POST /api/agendamentos — escopo regional e validação", () => {
	beforeEach(() => {
		setRepoMock();
	});

	afterEach(() => {
		delete require.cache[repoPath];
		delete require.cache[auditLogPath];
		delete require.cache[reconciliationPath];
		delete require.cache[routesPath];
	});

	it("supervisor autorizado + agendamento da própria regional → 200 OK", async () => {
		repoMock.getAppointment.mockResolvedValue({
			id: "ag-1",
			regional: "Metropolitana SUB2",
		});
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/ag-1")
			.send(validPayload({ observacao: "Atualização de cadastro" }));
		expect(response.status).toBe(200);
		expect(repoMock.updateAppointment).toHaveBeenCalled();
	});

	it("supervisor autorizado + agendamento de OUTRA regional → 403", async () => {
		repoMock.getAppointment.mockResolvedValue({
			id: "ag-1",
			regional: "Interior SUB1",
		});
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/ag-1")
			.send(validPayload());
		expect(response.status).toBe(403);
		expect(repoMock.updateAppointment).not.toHaveBeenCalled();
	});

	it("troca manual do :id na URL para um agendamento de outra regional → 403 (não 200)", async () => {
		repoMock.getAppointment.mockImplementation(async (id) =>
			id === "ag-de-outra-regional"
				? { id, regional: "Interior SUB1" }
				: { id, regional: "Metropolitana SUB2" },
		);
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		// o supervisor teria acesso ao "seu" agendamento...
		const own = await request(app)
			.put("/api/agendamentos/ag-propria")
			.send(validPayload());
		expect(own.status).toBe(200);
		// ...mas trocando o ID na URL pra um de outra regional, é bloqueado.
		const other = await request(app)
			.put("/api/agendamentos/ag-de-outra-regional")
			.send(validPayload());
		expect(other.status).toBe(403);
	});

	it("admin acessa/altera agendamento de qualquer regional → 200", async () => {
		repoMock.getAppointment.mockResolvedValue({
			id: "ag-1",
			regional: "Interior SUB1",
		});
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/ag-1")
			.send(validPayload());
		expect(response.status).toBe(200);
	});

	it("papel de gestão global (backoffice_retirada) não é restringido por regional", async () => {
		repoMock.getAppointment.mockResolvedValue({
			id: "ag-1",
			regional: "Interior SUB1",
		});
		const app = buildApp(fakeUser("backoffice_retirada", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/ag-1")
			.send(validPayload());
		expect(response.status).toBe(200);
	});

	it("agendamento inexistente → 404 (antes de checar escopo)", async () => {
		repoMock.getAppointment.mockResolvedValue(null);
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/nao-existe")
			.send(validPayload());
		expect(response.status).toBe(404);
	});

	it("DELETE de agendamento de outra regional → 403, nunca chega a deletar", async () => {
		repoMock.getAppointment.mockResolvedValue({
			id: "ag-1",
			regional: "Interior SUB1",
		});
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		const response = await request(app).delete("/api/agendamentos/ag-1");
		expect(response.status).toBe(403);
		expect(repoMock.deleteAppointment).not.toHaveBeenCalled();
	});

	it("DELETE de agendamento inexistente → 404", async () => {
		repoMock.getAppointment.mockResolvedValue(null);
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		const response = await request(app).delete("/api/agendamentos/nao-existe");
		expect(response.status).toBe(404);
	});

	it("DELETE com :id de formato inválido → 400 (nunca chega a buscar/deletar)", async () => {
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		const response = await request(app).delete(
			"/api/agendamentos/" + encodeURIComponent("id; drop table x;"),
		);
		expect(response.status).toBe(400);
		expect(repoMock.getAppointment).not.toHaveBeenCalled();
	});

	it("POST cria agendamento — regional do body é ignorada e forçada para a do supervisor", async () => {
		const app = buildApp(fakeUser("supervisor", "Metropolitana SUB2"));
		const response = await request(app)
			.post("/api/agendamentos")
			.send(validPayload({ regional: "Interior SUB1" }));
		expect(response.status).toBe(200);
		expect(repoMock.createAppointment).toHaveBeenCalledWith(
			expect.objectContaining({ regional: "Metropolitana SUB2" }),
		);
	});

	it("POST cria agendamento — admin mantém a regional enviada no body", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.post("/api/agendamentos")
			.send(validPayload({ regional: "Interior SUB1" }));
		expect(response.status).toBe(200);
		expect(repoMock.createAppointment).toHaveBeenCalledWith(
			expect.objectContaining({ regional: "Interior SUB1" }),
		);
	});

	it("usuário sem a permissão de manage → 403 (middleware de permissão, antes de qualquer checagem de escopo)", async () => {
		const createAgendamentosRouter = require(routesPath);
		const app = express();
		app.use(express.json());
		app.use((req, _res, next) => {
			req.user = fakeUser("supervisor", "Metropolitana SUB2");
			next();
		});
		const router = createAgendamentosRouter({
			requireAuthenticated: (_req, _res, next) => next(),
			requireAnyPermission: () => (_req, res) =>
				res.status(403).json({ error: "Permissao insuficiente." }),
			requireCsrfToken: (_req, _res, next) => next(),
		});
		app.use("/api/agendamentos", router);
		app.use((error, _req, res, _next) => {
			res.status(error.statusCode || 500).json({ error: error.message });
		});
		const response = await request(app)
			.put("/api/agendamentos/ag-1")
			.send(validPayload());
		expect(response.status).toBe(403);
		expect(repoMock.getAppointment).not.toHaveBeenCalled();
	});
});

describe("Auditoria (Fase D — docs/TECHNICAL-AUDIT.md, achado #5)", () => {
	beforeEach(() => {
		setRepoMock();
	});

	afterEach(() => {
		delete require.cache[repoPath];
		delete require.cache[auditLogPath];
		delete require.cache[reconciliationPath];
		delete require.cache[routesPath];
	});

	it("POST registra auditoria de criação", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app).post("/api/agendamentos").send(validPayload());
		expect(response.status).toBe(200);
		expect(auditLogMock.recordAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ action: "create", module: "agendamentos", entity: "agendamentos" }),
		);
	});

	it("PUT não altera status fora do fluxo com justificativa", async () => {
		repoMock.getAppointment.mockResolvedValue({ id: "ag-1", regional: "Metropolitana SUB2", status: "Aguardando dia" });
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const result = await request(app).put("/api/agendamentos/ag-1").send(validPayload({ status: "Concluido" }));
		expect(result.status).toBe(409);
		expect(repoMock.updateAppointment).not.toHaveBeenCalled();
	});

	it("PUT registra auditoria de atualização com before/after", async () => {
		repoMock.getAppointment.mockResolvedValue({
			id: "ag-1",
			regional: "Metropolitana SUB2",
			status: "Aguardando dia",
		});
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/ag-1")
			.send(validPayload({ observacao: "Atualização de cadastro" }));
		expect(response.status).toBe(200);
		expect(auditLogMock.recordAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ action: "update", recordId: "ag-1" }),
		);
	});

	it("PUT sem nenhum campo alterado NÃO registra auditoria (mesmo padrão já usado em usuários)", async () => {
		const existing = { id: "ag-1", regional: "Metropolitana SUB2", ...validPayload() };
		repoMock.getAppointment.mockResolvedValue(existing);
		repoMock.updateAppointment.mockResolvedValue(existing);
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/ag-1")
			.send(validPayload());
		expect(response.status).toBe(200);
		expect(auditLogMock.recordAuditLog).not.toHaveBeenCalled();
	});

	it("DELETE registra auditoria de exclusão com o registro removido", async () => {
		const existing = { id: "ag-1", regional: "Metropolitana SUB2" };
		repoMock.getAppointment.mockResolvedValue(existing);
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app).delete("/api/agendamentos/ag-1");
		expect(response.status).toBe(200);
		expect(auditLogMock.recordAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ action: "delete", recordId: "ag-1", beforeData: existing }),
		);
	});
});

describe("Varredura de agendamentos concluídos pelo mapa", () => {
	beforeEach(() => {
		setRepoMock();
	});

	afterEach(() => {
		delete require.cache[repoPath];
		delete require.cache[auditLogPath];
		delete require.cache[reconciliationPath];
		delete require.cache[routesPath];
	});

	it("expõe a última verificação automática", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app).get(
			"/api/agendamentos/reconciliacao/status",
		);
		expect(response.status).toBe(200);
		expect(response.body.status.lastAutomaticRun).toBe(
			"2026-10-17T12:00:00.000Z",
		);
	});

	it("permite executar uma varredura manual e registra a auditoria", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app).post(
			"/api/agendamentos/reconciliacao/executar",
		);
		expect(response.status).toBe(200);
		expect(response.body.summary).toEqual(
			expect.objectContaining({ checked: 8, concluidos: 2, aindaAbertos: 6 }),
		);
		expect(
			reconciliationMock.runCompletedAppointmentsReconciliation,
		).toHaveBeenCalledWith({ reason: "execucao_manual", source: "manual" });
		expect(auditLogMock.recordAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				action: "execute",
				module: "agendamentos",
				entity: "agendamento_reconciliacao",
			}),
		);
	});
});

describe("DTO: AgendamentoWriteDTO aplicado em POST/PUT /api/agendamentos", () => {
	beforeEach(() => {
		setRepoMock();
	});

	afterEach(() => {
		delete require.cache[repoPath];
		delete require.cache[auditLogPath];
		delete require.cache[reconciliationPath];
		delete require.cache[routesPath];
	});

	it("payload válido é aceito", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app).post("/api/agendamentos").send(validPayload());
		expect(response.status).toBe(200);
	});

	it("campo obrigatório ausente (tecnico_nome) → 400 VALIDATION_ERROR", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const payload = validPayload();
		delete payload.tecnico_nome;
		const response = await request(app).post("/api/agendamentos").send(payload);
		expect(response.status).toBe(400);
		expect(response.body.code).toBe("VALIDATION_ERROR");
		expect(response.body.fields.tecnico_nome).toBeTruthy();
	});

	it("codigo_cliente com letras (deve ser só números) → 400", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.post("/api/agendamentos")
			.send(validPayload({ codigo_cliente: "abc123" }));
		expect(response.status).toBe(400);
		expect(response.body.fields.codigo_cliente).toBeTruthy();
	});

	it("data em formato errado (não AAAA-MM-DD) → 400", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.post("/api/agendamentos")
			.send(validPayload({ data: "10/09/2026" }));
		expect(response.status).toBe(400);
		expect(response.body.fields.data).toBeTruthy();
	});

	it("status fora do enum → 400", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.post("/api/agendamentos")
			.send(validPayload({ status: "Status Inventado" }));
		expect(response.status).toBe(400);
		expect(response.body.fields.status).toBeTruthy();
	});

	it("campo desconhecido no corpo (tentativa de mass assignment) → 400, nunca chega ao repository", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.post("/api/agendamentos")
			.send(validPayload({ isAdmin: true, empresaId: "outra-empresa" }));
		expect(response.status).toBe(400);
		expect(response.body.fields.isAdmin).toBeTruthy();
		expect(response.body.fields.empresaId).toBeTruthy();
		expect(repoMock.createAppointment).not.toHaveBeenCalled();
	});

	it("criado_em/atualizado_em (ISO datetime, mandados pelo frontend) são aceitos", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.post("/api/agendamentos")
			.send(validPayload({ criado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() }));
		expect(response.status).toBe(200);
	});

	it("metadados antigos do frontend são aceitos, ignorados e sobrescritos pelo usuário autenticado", async () => {
		const app = buildApp(
			fakeUser("admin", "Metropolitana SUB2", {
				uid: "user-real",
				displayName: "Usuario Real",
				email: "real@example.com",
			}),
		);
		const response = await request(app)
			.post("/api/agendamentos")
			.send(
				validPayload({
					atendente_id: "fake",
					atendente_nome: "Nome Falso",
					agendado_por_id: "fake",
					agendado_por_nome: "Nome Falso",
					criado_por_id: "fake",
					criado_por_nome: "Nome Falso",
					atualizado_por_id: "fake",
					atualizado_por_nome: "Nome Falso",
				}),
			);
		expect(response.status).toBe(200);
		expect(repoMock.createAppointment).toHaveBeenCalledWith(
			expect.objectContaining({
				atendente_id: "user-real",
				atendente_nome: "Usuario Real",
				agendado_por_id: "user-real",
				agendado_por_nome: "Usuario Real",
				criado_por_id: "user-real",
				criado_por_nome: "Usuario Real",
			}),
		);
		expect(repoMock.createAppointment).toHaveBeenCalledWith(
			expect.not.objectContaining({
				atualizado_por_id: "fake",
				atualizado_por_nome: "Nome Falso",
			}),
		);
	});

	it("PUT com :id de formato inválido → 400 (nunca chega a buscar o agendamento)", async () => {
		const app = buildApp(fakeUser("admin", "Metropolitana SUB2"));
		const response = await request(app)
			.put("/api/agendamentos/" + encodeURIComponent("id com espaço"))
			.send(validPayload());
		expect(response.status).toBe(400);
		expect(repoMock.getAppointment).not.toHaveBeenCalled();
	});
});
