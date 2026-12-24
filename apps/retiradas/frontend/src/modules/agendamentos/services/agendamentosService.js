import { COLLECTIONS } from "../../../constants/dataCollections";
import { emitRealtimeUpdate } from "../../../services/realtimeEvents";
import { requestVpsApi } from "../../../services/vpsApiClient";

function emitAgendamentoUpsert(id, data) {
	emitRealtimeUpdate("acompanhamento", {
		action: "upsert",
		collectionPath: COLLECTIONS.AGENDAMENTOS,
		documentId: id || "",
		eventType: "agendamento_upsert",
		data: data || {},
	});
}

const AGENDAMENTO_WRITE_FIELDS = [
	"tecnico_nome",
	"codigo_cliente",
	"cliente_nome",
	"contrato",
	"os",
	"telefone",
	"cidade",
	"data",
	"turno",
	"hora",
	"status",
	"observacao",
	"regional",
	"criado_em",
	"atualizado_em",
];

function buildAgendamentoWritePayload(dados = {}) {
	return AGENDAMENTO_WRITE_FIELDS.reduce((payload, field) => {
		if (dados[field] !== undefined) payload[field] = dados[field];
		return payload;
	}, {});
}

export const buscarAgendamentosDominio = async ({
	max = 10000,
	startDate = "",
	endDate = "",
	forDashboard = false,
} = {}) => {
	const params = new URLSearchParams({ max: String(max) });
	if (forDashboard) params.set("view", "acompanhamento");
	if (startDate) params.set("startDate", startDate);
	if (endDate) params.set("endDate", endDate);
	const response = await requestVpsApi(`/agendamentos?${params.toString()}`);
	return response.items || [];
};

export const buscarAgendamentos = async () =>
	(await buscarAgendamentosDominio()).sort((a, b) =>
		String(a.data || "").localeCompare(String(b.data || "")),
	);

export const buscarAgendamentosPaginados = async (filters = {}) => {
	const params = new URLSearchParams();
	Object.entries(filters).forEach(([key, value]) => {
		if (value !== undefined && value !== null && value !== "" && value !== "todos") params.set(key, String(value));
	});
	return requestVpsApi(`/agendamentos?${params.toString()}`);
};

export const buscarResumoAgendamentos = async ({ mine = false } = {}) =>
	(await requestVpsApi(`/agendamentos/resumo${mine ? "?mine=1" : ""}`)).summary || {};

export const buscarMetricasAgendamentos = async () =>
	(await requestVpsApi("/agendamentos/metricas")).metrics || {};

export const buscarHistoricoAgendamento = async (id) =>
	(await requestVpsApi(`/agendamentos/${encodeURIComponent(id)}/historico`)).items || [];

export const buscarHistoricoGeralAgendamentos = async (filters = {}) => {
	const params = new URLSearchParams();
	Object.entries(filters).forEach(([key, value]) => {
		if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
	});
	return requestVpsApi(`/agendamentos/historico-geral?${params.toString()}`);
};

export const buscarStatusDespachosBackoffice = (keys) =>
	requestVpsApi("/agendamentos/despachos/backoffice/status", { method: "POST", body: JSON.stringify({ keys }) });

export const atualizarStatusDespachoBackoffice = (dispatchKey, payload) =>
	requestVpsApi(`/agendamentos/despachos/backoffice/${encodeURIComponent(dispatchKey)}`, { method: "PUT", body: JSON.stringify(payload) });

export const buscarHistoricoDespachosBackoffice = (filters = {}) => {
	const params = new URLSearchParams(filters);
	return requestVpsApi(`/agendamentos/despachos/backoffice/historico?${params.toString()}`);
};

const postAction = (id, action, body = {}) =>
	requestVpsApi(`/agendamentos/${encodeURIComponent(id)}/${action}`, {
		method: "POST",
		body: JSON.stringify(body),
	});

export const assumirTratativa = (id) => postAction(id, "assumir");
export const liberarTratativa = (id, data) => postAction(id, "liberar", data);
export const abrirWhatsappAgendamento = (id, data) => postAction(id, "whatsapp", data);
export const registrarContatoAgendamento = (id, data) => postAction(id, "contatos", data);
export const reagendarAgendamento = (id, data) => postAction(id, "reagendar", data);
export const transicionarAgendamento = (id, data) => postAction(id, "transicao", data);

export const buscarAgendamentosTecnicoDashboard = async () => {
	const response = await requestVpsApi("/dashboard/technician/appointments");
	return response?.items || [];
};

export const buscarLogsAgendamentos = async ({ max = 3000 } = {}) => {
	const params = new URLSearchParams({ max: String(max) });
	const response = await requestVpsApi(`/agendamentos/logs?${params.toString()}`);
	return response.items || [];
};

export const buscarStatusVerificacaoAgendamentos = async () => {
	const response = await requestVpsApi("/agendamentos/reconciliacao/status");
	return response.status || null;
};

export const executarVerificacaoAgendamentos = async () =>
	requestVpsApi("/agendamentos/reconciliacao/executar", {
		method: "POST",
	});

export const executarVerificacaoAnualAgendamentos = async () =>
	requestVpsApi("/agendamentos/reconciliacao/ano/executar", {
		method: "POST",
	});

export const buscarConfiguracaoRecontato = () =>
	requestVpsApi("/agendamentos/configuracao/recontato");

export const salvarConfiguracaoRecontato = (message) =>
	requestVpsApi("/agendamentos/configuracao/recontato", {
		method: "PUT",
		body: JSON.stringify({ message }),
	});

function getMatchData(slice) {
	if (slice?.data?.resumo) return slice.data;
	if (slice?.resumo) return slice;
	return null;
}

export const buscarResumoMatchAtual = async () => {
	const response = await requestVpsApi("/public/dashboard?detail=match");
	const matchOS = getMatchData(response?.matchOS);
	const agentesMatchOS = getMatchData(
		response?.agentesMatchOS || response?.matchAgentes,
	);

	return {
		totalMatches: Number(matchOS?.resumo?.totalMatches || 0),
		totalCidades: Number(matchOS?.resumo?.totalCidades || 0),
		totalRetiradasRelacionadas: Number(
			matchOS?.resumo?.totalRetiradasRelacionadas || 0,
		),
		totalAgentesMatches: Number(agentesMatchOS?.resumo?.totalMatches || 0),
		updatedAt:
			matchOS?.meta?.generatedAt ||
			matchOS?.meta?.data ||
			response?.generatedAt ||
			null,
	};
};

export const buscarClienteAgendamentoPorCodigo = async (codigo) => {
	const normalized = String(codigo || "").replace(/\D/g, "");
	if (!normalized) return null;
	const response = await requestVpsApi(
		`/agendamentos/clientes/${encodeURIComponent(normalized)}`,
	);
	return response?.cliente || null;
};

export const criarAgendamento = async (dados) => {
	const now = new Date().toISOString();
	const data = buildAgendamentoWritePayload({
		...dados,
		criado_em: now,
		atualizado_em: now,
	});
	const response = await requestVpsApi("/agendamentos", {
		method: "POST",
		body: JSON.stringify(data),
	});
	const result = response.item || { id: response.id };
	emitAgendamentoUpsert(result?.id, data);
	return result;
};

export const atualizarAgendamento = async (id, dados) => {
	const data = buildAgendamentoWritePayload({
		...dados,
		atualizado_em: new Date().toISOString(),
	});
	const response = await requestVpsApi(`/agendamentos/${encodeURIComponent(id)}`, {
		method: "PUT",
		body: JSON.stringify(data),
	});
	const result = response.item || { id: response.id || id };
	emitAgendamentoUpsert(id, data);
	return result;
};

export const excluirAgendamento = async (id) => {
	await requestVpsApi(`/agendamentos/${encodeURIComponent(id)}`, {
		method: "DELETE",
	});
	emitRealtimeUpdate("acompanhamento", {
		collectionPath: COLLECTIONS.AGENDAMENTOS,
		documentId: id,
	});
};
