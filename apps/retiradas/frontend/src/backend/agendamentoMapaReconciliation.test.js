import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(path.join(process.cwd(), "apps/retiradas/backend/package.json"));
const reconciliationPath = require.resolve(
	"./api/src/agendamentoMapaReconciliation.js",
);
const dbPath = require.resolve("./api/src/db.js");
const documentsPath = require.resolve("./api/src/documents.js");
const agendamentosRepositoryPath = require.resolve(
	"./api/src/agendamentosRepository.js",
);
const notificationsPath = require.resolve("./api/src/notificationsService.js");
const hubsoftPath = require.resolve("./api/src/hubsoftIntegration.js");
const workflowPath = require.resolve("./api/src/agendamentos/agendamentoWorkflow.js");

function clearModules() {
	delete require.cache[reconciliationPath];
	delete require.cache[dbPath];
	delete require.cache[documentsPath];
	delete require.cache[agendamentosRepositoryPath];
	delete require.cache[notificationsPath];
	delete require.cache[hubsoftPath];
	delete require.cache[workflowPath];
}

function setMock(modulePath, exports) {
	require.cache[modulePath] = {
		id: modulePath,
		filename: modulePath,
		loaded: true,
		exports,
	};
}

// Fase F (docs/TECHNICAL-AUDIT.md, achado #9): a reconciliacao agora abre
// uma transacao (db.connect()) por registro pra agrupar
// saveAppointment+recordAppointmentLog atomicamente — precisa de um mock
// de db.js (nao existia antes, porque o arquivo so usava
// agendamentosRepository/documents/notificationsService).
function makeDbMock() {
	const query = vi.fn(async () => ({ rows: [] }));
	return {
		query,
		connect: vi.fn(async () => ({
			query: vi.fn(async (text) => {
				const sql = String(typeof text === "string" ? text : "").toLowerCase();
				if (sql === "begin" || sql === "commit" || sql === "rollback") return { rows: [] };
				return query(text);
			}),
			release: vi.fn(),
		})),
	};
}

function loadReconciliation({ documents, agendamentosRepository, notifications, db, hubsoft, workflow }) {
	clearModules();
	setMock(dbPath, db || makeDbMock());
	setMock(documentsPath, documents);
	setMock(agendamentosRepositoryPath, agendamentosRepository);
	setMock(notificationsPath, notifications);
	setMock(hubsoftPath, hubsoft || { searchOrdensServico: vi.fn(async () => ({})) });
	setMock(workflowPath, workflow || { transition: vi.fn(async () => ({})) });
	return require("./api/src/agendamentoMapaReconciliation.js");
}

describe("agendamentoMapaReconciliation", () => {
	afterEach(() => {
		clearModules();
		vi.restoreAllMocks();
	});

	it("le agendamentos pelo repositorio de dominio e mantem ordens no legado", async () => {
		const documents = {
			listAllDocuments: vi.fn(async (collectionPath) => {
				expect(collectionPath).toBe("ordens_abertas");
				return [
					{
						documentId: "os-1",
						data: {
							codigo_cliente: "456",
							nome_cliente: "Cliente ainda no mapa",
							num_os: "OS-456",
						},
					},
				];
			}),
		};
		const agendamentosRepository = {
			listAllAppointmentDocuments: vi.fn(async () => [
				{
					documentId: "ag-123",
					data: {
						codigo_cliente: "123",
						cliente_nome: "Cliente recolhido",
						data: "2026-08-01",
						status: "Aguardando dia",
					},
				},
				{
					documentId: "ag-456",
					data: {
						codigo_cliente: "456",
						cliente_nome: "Cliente ainda no mapa",
						data: "2026-08-01",
						status: "Aguardando dia",
					},
				},
			]),
			deleteAppointmentLogsByType: vi.fn(async () => 0),
			recordAppointmentLog: vi.fn(async () => ({})),
			saveAppointment: vi.fn(async () => ({})),
		};
		const notifications = {
			createNotification: vi.fn(async () => ({})),
			notificationExists: vi.fn(async () => false),
		};
		const { reconcileAppointmentsWithMapa } = loadReconciliation({
			documents,
			agendamentosRepository,
			notifications,
		});

		const summary = await reconcileAppointmentsWithMapa({
			monthsBack: null,
			reason: "teste",
			user: { uid: "admin-1", nome: "Admin", role: "admin" },
		});

		expect(documents.listAllDocuments).toHaveBeenCalledTimes(1);
		expect(documents.listAllDocuments).toHaveBeenCalledWith("ordens_abertas");
		expect(
			agendamentosRepository.listAllAppointmentDocuments,
		).toHaveBeenCalledTimes(1);
		expect(agendamentosRepository.saveAppointment).toHaveBeenCalledTimes(2);
		expect(agendamentosRepository.saveAppointment.mock.calls[0][1].status).toBe(
			"Concluido",
		);
		expect(agendamentosRepository.saveAppointment.mock.calls[1][1].status).toBe(
			"Nao recolhido",
		);
		expect(agendamentosRepository.recordAppointmentLog).toHaveBeenCalledTimes(2);
		expect(notifications.createNotification).toHaveBeenCalledTimes(1);
		expect(summary).toMatchObject({
			checked: 2,
			recolhidos: 1,
			naoRecolhidos: 1,
			mapOrders: 1,
		});
	});

	it("agrupa atualizacao do agendamento + log da reconciliacao numa transacao (Fase F)", async () => {
		const documents = { listAllDocuments: vi.fn(async () => []) };
		const agendamentosRepository = {
			listAllAppointmentDocuments: vi.fn(async () => [
				{
					documentId: "ag-1",
					data: {
						codigo_cliente: "1",
						cliente_nome: "Cliente",
						data: "2026-08-01",
						status: "Aguardando dia",
					},
				},
			]),
			deleteAppointmentLogsByType: vi.fn(async () => 0),
			recordAppointmentLog: vi.fn(async () => ({})),
			saveAppointment: vi.fn(async () => ({})),
		};
		const notifications = {
			createNotification: vi.fn(async () => ({})),
			notificationExists: vi.fn(async () => false),
		};
		const dbClientQuery = vi.fn(async (text) => {
			const sql = String(typeof text === "string" ? text : "").toLowerCase();
			if (["begin", "commit", "rollback"].includes(sql)) return { rows: [] };
			return { rows: [] };
		});
		const release = vi.fn();
		const db = {
			query: vi.fn(async () => ({ rows: [] })),
			connect: vi.fn(async () => ({ query: dbClientQuery, release })),
		};

		const { reconcileAppointmentsWithMapa } = loadReconciliation({
			documents,
			agendamentosRepository,
			notifications,
			db,
		});

		await reconcileAppointmentsWithMapa({ reason: "teste" });

		expect(db.connect).toHaveBeenCalledTimes(1);
		expect(dbClientQuery.mock.calls.map((call) => String(call[0]).toLowerCase())).toEqual([
			"begin",
			"commit",
		]);
		expect(release).toHaveBeenCalledTimes(1);
		// saveAppointment/recordAppointmentLog recebem o MESMO client da
		// transacao (segundo argumento de options), nao um client diferente.
		const [, , saveOptions] = agendamentosRepository.saveAppointment.mock.calls[0];
		expect(saveOptions?.client?.query).toBe(dbClientQuery);
		const [, logOptions] = agendamentosRepository.recordAppointmentLog.mock.calls[0];
		expect(logOptions?.client?.query).toBe(dbClientQuery);
	});

	it("reverte a transacao (rollback) se a gravacao do log falhar", async () => {
		const documents = { listAllDocuments: vi.fn(async () => []) };
		const agendamentosRepository = {
			listAllAppointmentDocuments: vi.fn(async () => [
				{
					documentId: "ag-1",
					data: {
						codigo_cliente: "1",
						cliente_nome: "Cliente",
						data: "2026-08-01",
						status: "Aguardando dia",
					},
				},
			]),
			deleteAppointmentLogsByType: vi.fn(async () => 0),
			recordAppointmentLog: vi.fn(async () => {
				throw new Error("falha simulada ao gravar log");
			}),
			saveAppointment: vi.fn(async () => ({})),
		};
		const notifications = {
			createNotification: vi.fn(async () => ({})),
			notificationExists: vi.fn(async () => false),
		};
		const dbClientQuery = vi.fn(async () => ({ rows: [] }));
		const release = vi.fn();
		const db = {
			query: vi.fn(async () => ({ rows: [] })),
			connect: vi.fn(async () => ({ query: dbClientQuery, release })),
		};

		const { reconcileAppointmentsWithMapa } = loadReconciliation({
			documents,
			agendamentosRepository,
			notifications,
			db,
		});

		await expect(
			reconcileAppointmentsWithMapa({ reason: "teste" }),
		).rejects.toThrow("falha simulada ao gravar log");

		expect(dbClientQuery.mock.calls.map((call) => String(call[0]).toLowerCase())).toEqual([
			"begin",
			"rollback",
		]);
		expect(release).toHaveBeenCalledTimes(1);
	});

	it("conclui com evidencia, envia vencidos sem recolhimento para recontato e preserva datas futuras", async () => {
		const documents = {
			listAllDocuments: vi.fn(async () => [
				{
					documentId: "os-ainda-aberta",
					data: {
						num_os: "014326006170948629",
						codigo_cliente: "456",
					},
				},
			]),
		};
		const agendamentosRepository = {
			listAllAppointmentDocuments: vi.fn(async () => [
				{
					documentId: "ag-fechada",
					data: {
						os: "014326004000534921",
						codigo_cliente: "123",
						data: "2026-08-01",
						status: "Enviado ao tecnico",
					},
				},
				{
					documentId: "ag-aberta",
					data: {
						os: "014326006170948629",
						codigo_cliente: "456",
						data: "2026-08-01",
						status: "Enviado ao tecnico",
					},
				},
				{
					documentId: "ag-aguardando-dia",
					data: {
						os: "014326006170948630",
						codigo_cliente: "457",
						data: "2025-12-20",
						status: "Aguardando dia",
					},
				},
				{
					documentId: "ag-recontato",
					data: {
						os: "014326006170948631",
						codigo_cliente: "458",
						data: "2026-08-01",
						status: "Aguardando recontato",
					},
				},
				{
					documentId: "ag-futuro",
					data: {
						os: "014326006170948632",
						codigo_cliente: "459",
						data: "2027-01-10",
						status: "Aguardando dia",
					},
				},
			]),
			deleteAppointmentLogsByType: vi.fn(async () => 0),
			recordAppointmentLog: vi.fn(async () => ({})),
			saveAppointment: vi.fn(async () => ({})),
		};
		const notifications = {
			createNotification: vi.fn(async () => ({})),
			notificationExists: vi.fn(async () => false),
		};
		const hubsoft = {
			searchOrdensServico: vi.fn(async ({ termo_busca }) => termo_busca === "014326004000534921"
				? { ordens_servico: [{ numero_os: termo_busca, status: "Finalizado", tipo_ordem_servico: "Retirada FTTH", equipamento_retirado: true }] }
				: { ordens_servico: [{ numero_os: termo_busca, status: "Pendente", tipo_ordem_servico: "Retirada FTTH" }] }),
		};
		const workflow = { transition: vi.fn(async () => ({})) };
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			documents,
			agendamentosRepository,
			notifications,
			hubsoft,
			workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({
			reason: "teste",
		});

		expect(workflow.transition).toHaveBeenCalledTimes(3);
		expect(workflow.transition.mock.calls[0][0]).toBe("ag-fechada");
		expect(workflow.transition.mock.calls[0][1]).toMatchObject({
			status: "Concluido",
			automatic: true,
			source: "hubsoft_automatico",
		});
		expect(workflow.transition.mock.calls.slice(1).map((call) => [call[0], call[1].status])).toEqual([
			["ag-aberta", "Aguardando recontato"],
			["ag-aguardando-dia", "Aguardando recontato"],
		]);
		expect(workflow.transition.mock.calls.some((call) => call[0] === "ag-futuro")).toBe(false);
		expect(agendamentosRepository.saveAppointment).not.toHaveBeenCalled();
		expect(agendamentosRepository.recordAppointmentLog).not.toHaveBeenCalled();
		expect(agendamentosRepository.deleteAppointmentLogsByType).not.toHaveBeenCalled();
		expect(summary).toMatchObject({
			checked: 4,
			concluidos: 1,
			aindaAbertos: 3,
			recontatos: 2,
			mapOrders: 1,
		});
	});

	it("usa a ultima sincronizacao do HubSoft quando a API online esta indisponivel", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => { throw new Error("indisponivel"); }) };
		const db = makeDbMock();
		db.query.mockResolvedValueOnce({ rows: [{
			hubsoft_number: "014326004000534921",
			source_status: "Finalizado",
			source_type: "Retirada FTTH",
			raw_excerpt: {},
		}] });
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db,
			documents: { listAllDocuments: vi.fn(async () => []) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [{
				documentId: "ag-sincronizada",
				data: { database_id: "id-real", os: "014326004000534921", data: "2026-08-01", status: "Enviado ao tecnico" },
			}]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_fallback" });

		expect(hubsoft.searchOrdensServico).not.toHaveBeenCalled();
		expect(workflow.transition).toHaveBeenCalledWith("id-real", expect.objectContaining({
			status: "Concluido",
			source: "hubsoft_automatico",
		}), expect.any(Object));
		expect(summary).toMatchObject({ checked: 1, concluidos: 1, recontatos: 0 });
	});

	it("conclui quando a consulta online confirma que a O.S. nao existe mais", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => ({ ordens_servico: [] })) };
		const db = makeDbMock();
		db.query.mockResolvedValueOnce({ rows: [] });
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db,
			documents: { listAllDocuments: vi.fn(async () => []) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [{
				documentId: "ag-sem-os",
				data: { database_id: "id-sem-os", os: "014326004000534999", data: "2026-08-01", status: "Nao recolhido" },
			}]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_sem_os" });

		expect(workflow.transition).toHaveBeenCalledWith("id-sem-os", expect.objectContaining({
			status: "Concluido",
			reason: expect.stringContaining("não possui mais O.S. aberta"),
		}), expect.any(Object));
		expect(summary).toMatchObject({ checked: 1, concluidos: 1, recontatos: 0 });
	});

	it("usa o mapa de O.S. abertas quando a consulta online esta indisponivel", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => { throw new Error("indisponivel"); }) };
		const db = makeDbMock();
		db.query.mockResolvedValueOnce({ rows: [] });
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db,
			documents: { listAllDocuments: vi.fn(async () => [{
				documentId: "map-aberta",
				data: { num_os: "014326004000534921", codigo_cliente: "123" },
			}]) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [
			{
				documentId: "ag-aberta-mapa",
				data: { database_id: "id-aberta", os: "014326004000534921", codigo_cliente: "123", data: "2026-08-01", status: "Nao recolhido" },
			},
			{
				documentId: "ag-sem-os-mapa",
				data: { database_id: "id-sem-os", os: "014326004000534999", codigo_cliente: "999", data: "2026-08-01", status: "Nao recolhido" },
			},
		]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_mapa" });

		expect(workflow.transition.mock.calls.map((call) => [call[0], call[1].status])).toEqual([
			["id-aberta", "Aguardando recontato"],
			["id-sem-os", "Concluido"],
		]);
		expect(summary).toMatchObject({ checked: 2, concluidos: 1, recontatos: 1 });
	});

	it("revalida recontatos e processa aguardando dia na data atual", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => ({ ordens_servico: [] })) };
		const db = makeDbMock();
		db.query.mockResolvedValueOnce({ rows: [] });
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db,
			documents: { listAllDocuments: vi.fn(async () => []) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [
			{
				documentId: "ag-recontato-fechado",
				data: { database_id: "id-recontato", os: "014326004000535001", data: "2026-12-05", status: "Aguardando recontato" },
			},
			{
				documentId: "ag-hoje-fechado",
				data: { database_id: "id-hoje", os: "014326004000535002", data: "2026-12-06", status: "Aguardando dia" },
			},
		]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_revalidacao" });

		expect(workflow.transition.mock.calls.map((call) => [call[0], call[1].status])).toEqual([
			["id-recontato", "Concluido"],
			["id-hoje", "Concluido"],
		]);
		expect(summary).toMatchObject({ checked: 2, concluidos: 2, recontatos: 0 });
	});

	it("revalida aguardando cliente sem retirar o status enquanto a O.S. estiver aberta", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => ({
			ordens_servico: [{ numero_os: "014326004000535003", status: "Pendente", tipo_ordem_servico: "Retirada" }],
		})) };
		const db = makeDbMock();
		db.query.mockResolvedValueOnce({ rows: [] });
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db,
			documents: { listAllDocuments: vi.fn(async () => []) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [{
				documentId: "ag-aguardando-cliente",
				data: { database_id: "id-cliente", os: "014326004000535003", data: "2026-12-05", status: "Aguardando cliente" },
			}]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_aguardando_cliente" });

		expect(workflow.transition).not.toHaveBeenCalled();
		expect(summary).toMatchObject({ checked: 1, concluidos: 0, aindaAbertos: 1, recontatos: 0 });
	});

	it("mantem o agendamento de hoje quando a O.S. continua aberta", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => ({
			ordens_servico: [{ numero_os: "014326004000535006", status: "Pendente", tipo_ordem_servico: "Retirada" }],
		})) };
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db: makeDbMock(),
			documents: { listAllDocuments: vi.fn(async () => []) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [
				{
					documentId: "ag-hoje-aberta",
					data: { database_id: "id-hoje-aberta", os: "014326004000535006", data: "2026-12-06", status: "Aguardando dia" },
				},
				{
					documentId: "ag-hoje-recontato",
					data: { database_id: "id-hoje-recontato", os: "014326004000535006", data: "2026-12-06", status: "Aguardando recontato" },
				},
			]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_hoje_aberta" });

		expect(workflow.transition).toHaveBeenCalledOnce();
		expect(workflow.transition).toHaveBeenCalledWith("id-hoje-recontato", expect.objectContaining({
			status: "Aguardando dia",
			reason: expect.stringContaining("ainda não venceu"),
		}), expect.any(Object));
		expect(summary).toMatchObject({ checked: 2, concluidos: 0, aindaAbertos: 2, recontatos: 0, restauradosPrazo: 1 });
	});

	it("conclui por devolucao ao estoque mesmo quando a O.S. ainda aparece aberta", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => ({
			ordens_servico: [{ numero_os: "014326004000535004", status: "Pendente", tipo_ordem_servico: "Retirada" }],
		})) };
		const db = makeDbMock();
		db.query.mockImplementation(async (sql) => String(sql).includes("movimentacoes_estoque")
			? { rows: [{ id: "mov-1", os_numero: "014326004000535004", parceiro_nome: "CLIENTE DEVOLVIDO", emitido_em: "2026-12-05T15:00:00Z", observacao_raw: "Operacao: Retorno ao Estoque tipo: entrada" }] }
			: { rows: [] });
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db,
			documents: { listAllDocuments: vi.fn(async () => []) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [
				{
					documentId: "ag-devolvido",
					data: { database_id: "id-devolvido", os: "014326004000535004", cliente_nome: "CLIENTE DEVOLVIDO", data: "2026-12-05", status: "Aguardando recontato" },
				},
				{
					documentId: "ag-ja-entregue",
					data: { database_id: "id-ja-entregue", os: "014326004000535004", cliente_nome: "CLIENTE DEVOLVIDO", data: "2026-12-05", status: "Entregue" },
				},
			]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_devolucao" });

		expect(hubsoft.searchOrdensServico).not.toHaveBeenCalled();
		expect(workflow.transition).toHaveBeenCalledWith("id-devolvido", expect.objectContaining({
			status: "Concluido",
			source: "playground_automatico",
			reason: expect.stringContaining("devolução ao estoque"),
		}), expect.any(Object));
		expect(summary).toMatchObject({ checked: 1, concluidos: 1, recontatos: 0 });
		expect(summary.skipped).toMatchObject({ status_nao_elegivel: 1 });
	});

	it("ignora movimentacao de estoque anterior ao agendamento", async () => {
		const workflow = { transition: vi.fn(async () => ({})) };
		const hubsoft = { searchOrdensServico: vi.fn(async () => ({
			ordens_servico: [{ numero_os: "014326004000535005", status: "Pendente", tipo_ordem_servico: "Retirada" }],
		})) };
		const db = makeDbMock();
		db.query.mockImplementation(async (sql) => String(sql).includes("movimentacoes_estoque")
			? { rows: [{ id: "mov-antigo", os_numero: "014326004000535005", parceiro_nome: "CLIENTE", emitido_em: "2026-10-01T15:00:00Z", observacao_raw: "Operacao: Retorno ao Estoque tipo: entrada" }] }
			: { rows: [] });
		const { reconcileSentTechnicianAppointmentsWithMapa } = loadReconciliation({
			db,
			documents: { listAllDocuments: vi.fn(async () => []) },
			agendamentosRepository: { listAllAppointmentDocuments: vi.fn(async () => [{
				documentId: "ag-atual",
				data: { database_id: "id-atual", os: "014326004000535005", cliente_nome: "CLIENTE", data: "2026-12-05", status: "Aguardando recontato" },
			}]) },
			notifications: {}, hubsoft, workflow,
		});

		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason: "teste_movimento_antigo" });

		expect(hubsoft.searchOrdensServico).toHaveBeenCalled();
		expect(workflow.transition).not.toHaveBeenCalled();
		expect(summary).toMatchObject({ checked: 1, concluidos: 0, aindaAbertos: 1 });
	});
});
