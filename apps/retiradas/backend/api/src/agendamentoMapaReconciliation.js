const db = require("./db");
const agendamentosRepository = require("./agendamentosRepository");
const documents = require("./documents");
const notifications = require("./notificationsService");

const APPOINTMENTS_COLLECTION = "agendamentos";
const MAP_COLLECTION = "ordens_abertas";
const STATUS_WAITING = "Aguardando dia";
const STATUS_SENT_TO_TECHNICIAN = "Enviado ao tecnico";
const STATUS_COLLECTED = "Concluido";
const STATUS_NOT_COLLECTED = "Nao recolhido";
const STATUS_RECONTACT = "Aguardando recontato";
const STATUS_WAITING_CUSTOMER = "Aguardando cliente";
const AUTOMATIC_STATUSES = new Set([STATUS_WAITING, STATUS_SENT_TO_TECHNICIAN, STATUS_NOT_COLLECTED, STATUS_RECONTACT, STATUS_WAITING_CUSTOMER]);
const COMPLETED_APPOINTMENTS_INTERVAL_MS = 30 * 60 * 1000;
const RECONCILIATION_STATUS_PATH = "agendamento_reconciliacao/status";

let completedAppointmentsWorkerTimer = null;
let completedAppointmentsInitialRunTimer = null;
let completedAppointmentsWorkerRunning = false;
let completedAppointmentsYearQueued = false;
let completedAppointmentsLastRun = null;
let completedAppointmentsLastError = "";

function nowIso() {
	return new Date().toISOString();
}

function normalizeText(value) {
	return String(value || "")
		.trim()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

function normalizeCode(value) {
	return String(value || "")
		.replace(/\D+/g, "")
		.trim();
}

function normalizeServiceOrder(value) {
	return String(value || "")
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, "")
		.replace(/^OS/, "")
		.trim();
}

function firstText(data = {}, fields = []) {
	for (const field of fields) {
		const value = data[field];
		if (value !== undefined && value !== null && String(value).trim())
			return String(value).trim();
	}
	return "";
}

function toDateKey(value) {
	const text = String(value || "").trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
	const parsed = new Date(text);
	if (Number.isNaN(parsed.getTime())) return "";
	return parsed.toISOString().slice(0, 10);
}

function currentDateKey() {
	const formatter = new Intl.DateTimeFormat("en-CA", {
		timeZone: "America/Sao_Paulo",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	});
	return formatter.format(new Date());
}

function minDateByMonthsBack(monthsBack) {
	if (monthsBack === null || monthsBack === undefined) return "";
	const parsed = Number(monthsBack);
	if (!Number.isFinite(parsed) || parsed < 0) return "";
	const today = new Date(`${currentDateKey()}T12:00:00Z`);
	today.setUTCMonth(today.getUTCMonth() - Math.trunc(parsed), 1);
	return today.toISOString().slice(0, 10);
}

function isWaitingAppointment(data = {}) {
	return (
		normalizeText(data.status || STATUS_WAITING) ===
		normalizeText(STATUS_WAITING)
	);
}

function buildOrderIndexes(orders = []) {
	const codes = new Set();
	const names = new Set();
	const serviceOrders = new Set();
	const byCode = new Map();
	const byName = new Map();
	const byServiceOrder = new Map();

	orders.forEach((record) => {
		const data = record.data || record || {};
		const code = normalizeCode(
			firstText(data, [
				"codigo_cliente",
				"codigo",
				"cod_cliente",
				"id_cliente",
			]),
		);
		const name = normalizeText(
			firstText(data, [
				"nome_cliente",
				"cliente_nome",
				"cliente",
				"nome_razaosocial",
				"assinante",
			]),
		);
		const serviceOrder = normalizeServiceOrder(
			firstText(data, [
				"num_os",
				"numero_os",
				"os",
				"ordem_servico",
				"ordem_de_servico",
			]),
		);
		if (code) {
			codes.add(code);
			if (!byCode.has(code)) byCode.set(code, data);
		}
		if (name) {
			names.add(name);
			if (!byName.has(name)) byName.set(name, data);
		}
		if (serviceOrder) {
			serviceOrders.add(serviceOrder);
			if (!byServiceOrder.has(serviceOrder))
				byServiceOrder.set(serviceOrder, data);
		}
	});

	return { codes, names, serviceOrders, byCode, byName, byServiceOrder };
}

function findMatchingOrder(appointment = {}, indexes) {
	const serviceOrder = normalizeServiceOrder(
		firstText(appointment, [
			"os",
			"num_os",
			"numero_os",
			"ordem_servico",
			"ordem_de_servico",
		]),
	);
	const code = normalizeCode(
		firstText(appointment, [
			"codigo_cliente",
			"codigo",
			"cod_cliente",
			"id_cliente",
		]),
	);
	const name = normalizeText(
		firstText(appointment, ["cliente_nome", "nome_cliente", "cliente", "nome"]),
	);

	if (serviceOrder && indexes.serviceOrders.has(serviceOrder)) {
		return {
			matched: true,
			reason: "os",
			order: indexes.byServiceOrder.get(serviceOrder) || null,
		};
	}
	if (code && indexes.codes.has(code)) {
		return {
			matched: true,
			reason: "codigo_cliente",
			order: indexes.byCode.get(code) || null,
		};
	}
	if (name && indexes.names.has(name)) {
		return {
			matched: true,
			reason: "nome_cliente",
			order: indexes.byName.get(name) || null,
		};
	}
	return { matched: false, reason: "", order: null };
}

async function listCollection(collectionPath) {
	if (collectionPath === APPOINTMENTS_COLLECTION) {
		return agendamentosRepository.listAllAppointmentDocuments();
	}
	return documents.listAllDocuments(collectionPath);
}

function shouldEvaluateAppointment(data = {}, { today, minDate }) {
	const dateKey = toDateKey(
		data.data || data.data_agendamento || data.agendamento_data,
	);
	if (!dateKey) return { ok: false, reason: "sem_data" };
	if (dateKey >= today) return { ok: false, reason: "ainda_no_prazo" };
	if (minDate && dateKey < minDate)
		return { ok: false, reason: "fora_do_periodo" };
	if (!isWaitingAppointment(data))
		return { ok: false, reason: "status_nao_elegivel" };
	return { ok: true, dateKey };
}

function actorUser(user = {}, fallbackName = "Sistema") {
	return {
		uid: user.uid || user.id || "sistema",
		nome: user.profile?.nome || user.nome || user.displayName || fallbackName,
		email: user.email || "",
		role: user.role || user.profile?.role || "",
	};
}

async function notifyNotCollected({ appointment, documentId, match, user }) {
	const clientName =
		firstText(appointment, [
			"cliente_nome",
			"nome_cliente",
			"cliente",
			"nome",
		]) || "Cliente";
	const code = firstText(appointment, [
		"codigo_cliente",
		"codigo",
		"cod_cliente",
	]);
	const date = firstText(appointment, ["data", "data_agendamento"]);
	const time = firstText(appointment, ["hora", "horario"]);
	const dedupeDate = date || "sem-data";
	const dedupeKey = `agendamento-nao-recolhido-${documentId}-${dedupeDate}`;
	if (await notifications.notificationExists(dedupeKey)) return;

	await notifications.createNotification({
		type: "agendamento_nao_recolhido_mapa",
		title: "Agendamento nao recolhido",
		message: `${clientName}${code ? ` (${code})` : ""} ainda aparece no mapa de O.S. apos o agendamento${date ? ` de ${date}` : ""}.`,
		targetPath: "/agendamentos",
		severity: "warning",
		user: actorUser(user),
		targets: { roles: ["admin", "backoffice_retirada"] },
		dedupeKey,
		meta: {
			agendamentoId: documentId,
			codigoCliente: code,
			clienteNome: clientName,
			data: date,
			hora: time,
			matchReason: match.reason,
			os: firstText(match.order || {}, ["num_os", "os", "numero_os"]),
		},
	});
}

async function updateAppointment(record, nextData, { client } = {}) {
	await agendamentosRepository.saveAppointment(record.documentId, nextData, { client });
}

async function clearPreviousReconciliationLogs() {
	await agendamentosRepository.deleteAppointmentLogsByType("verificacao_mapa");
}

async function saveReconciliationLog({
	record,
	before,
	after,
	match,
	reason,
	checkedAt,
	client,
}) {
	const id = `mapa_${checkedAt.replace(/\D/g, "")}_${record.documentId}`;
	await agendamentosRepository.recordAppointmentLog(
		{
			tipo: "verificacao_mapa",
			origem: reason,
			agendamento_id: record.documentId,
			codigo_cliente: firstText(before, [
				"codigo_cliente",
				"codigo",
				"cod_cliente",
			]),
			cliente_nome: firstText(before, [
				"cliente_nome",
				"nome_cliente",
				"cliente",
				"nome",
			]),
			cidade: firstText(before, ["cidade"]),
			data_agendamento: firstText(before, ["data", "data_agendamento"]),
			hora: firstText(before, ["hora", "horario"]),
			status_anterior: before.status || STATUS_WAITING,
			status_novo: after.status,
			resultado: match.matched ? "nao_recolhido" : "recolhido",
			motivo: match.matched
				? "Cliente ainda aparece no mapa de O.S."
				: "Cliente nao localizado no mapa de O.S.",
			criterio: match.reason || "codigo_cliente_nome",
			os_encontrada: firstText(match.order || {}, [
				"num_os",
				"os",
				"numero_os",
			]),
			criado_em: checkedAt,
		},
		{ id, client },
	);
}

async function reconcileAppointmentsWithMapa({
	user = {},
	monthsBack = null,
	reason = "mapa_import",
} = {}) {
	const [orders, appointments] = await Promise.all([
		listCollection(MAP_COLLECTION),
		listCollection(APPOINTMENTS_COLLECTION),
	]);
	const indexes = buildOrderIndexes(orders);
	const today = currentDateKey();
	const minDate = minDateByMonthsBack(monthsBack);
	const checkedAt = nowIso();
	await clearPreviousReconciliationLogs();

	const summary = {
		ok: true,
		reason,
		checkedAt,
		today,
		minDate: minDate || null,
		mapOrders: orders.length,
		checked: 0,
		recolhidos: 0,
		naoRecolhidos: 0,
		skipped: {},
		updated: [],
	};

	for (const record of appointments) {
		const data = record.data || {};
		const eligibility = shouldEvaluateAppointment(data, { today, minDate });
		if (!eligibility.ok) {
			summary.skipped[eligibility.reason] =
				(summary.skipped[eligibility.reason] || 0) + 1;
			continue;
		}

		summary.checked += 1;
		const match = findMatchingOrder(data, indexes);
		const nextStatus = match.matched ? STATUS_NOT_COLLECTED : STATUS_COLLECTED;
		const nextData = {
			...data,
			status: nextStatus,
			verificacao_mapa: {
				status: match.matched ? "ainda_no_mapa" : "nao_encontrado_no_mapa",
				verificado_em: checkedAt,
				origem: reason,
				criterio: match.reason || "codigo_cliente_nome",
				os_encontrada: firstText(match.order || {}, [
					"num_os",
					"os",
					"numero_os",
				]),
			},
			atualizado_em: checkedAt,
		};

		if (match.matched) {
			nextData.motivo_nao_recolhido = "Cliente ainda aparece no mapa de O.S.";
			nextData.nao_recolhido_em = checkedAt;
			summary.naoRecolhidos += 1;
		} else {
			nextData.recolhido_em = checkedAt;
			nextData.motivo_recolhido = "Cliente nao localizado no mapa de O.S.";
			summary.recolhidos += 1;
		}

		// Fase F (docs/TECHNICAL-AUDIT.md, achado #9): atualizar o
		// agendamento e gravar o log da reconciliacao agora sao atomicos —
		// antes eram duas escritas separadas sem transacao; se o processo
		// falhasse entre as duas, o agendamento ficava com o status novo mas
		// sem o log correspondente daquela verificacao.
		const client = await db.connect();
		try {
			await client.query("begin");
			await updateAppointment(record, nextData, { client });
			await saveReconciliationLog({
				record,
				before: data,
				after: nextData,
				match,
				reason,
				checkedAt,
				client,
			});
			await client.query("commit");
		} catch (error) {
			await client.query("rollback").catch(() => {});
			throw error;
		} finally {
			client.release();
		}
		if (match.matched)
			await notifyNotCollected({
				appointment: nextData,
				documentId: record.documentId,
				match,
				user,
			});

		summary.updated.push({
			id: record.documentId,
			status: nextStatus,
			codigoCliente: firstText(data, [
				"codigo_cliente",
				"codigo",
				"cod_cliente",
			]),
			clienteNome: firstText(data, [
				"cliente_nome",
				"nome_cliente",
				"cliente",
				"nome",
			]),
		});
	}

	return summary;
}

function getAutomaticEligibility(data, { startDate = "" }) {
	const date = toDateKey(data.data || data.data_agendamento);
	if (!date) return { ok: false, reason: "sem_data" };
	if (startDate && date < startDate) return { ok: false, reason: "antes_do_periodo" };
	if (!AUTOMATIC_STATUSES.has(data.status)) return { ok: false, reason: "status_nao_elegivel" };
	return { ok: true };
}

function flattenObjects(payload) {
	const objects = [];
	const visit = (value) => {
		if (!value || typeof value !== "object") return;
		if (Array.isArray(value)) {
			value.forEach(visit);
			return;
		}
		objects.push(value);
		Object.values(value).forEach(visit);
	};
	visit(payload);
	return objects;
}

function findCompletionEvidence(payload, serviceOrder) {
	const normalizedOs = normalizeServiceOrder(serviceOrder);
	return flattenObjects(payload)
		.filter((item) => {
			const itemOs = normalizeServiceOrder(firstText(item, ["os", "numero_os", "id_ordem_servico", "numero"]));
			return !normalizedOs || !itemOs || itemOs === normalizedOs;
		})
		.find((item) => {
			const status = normalizeText(firstText(item, ["status", "source_status", "status_ordem_servico", "situacao", "descricao_status"]));
			const type = normalizeText(firstText(item, ["tipo", "source_type", "tipo_ordem_servico", "descricao", "servico"]));
			const removed = item.equipamento_retirado === true || item.retirada_equipamento === true || item.recolhido === true;
			return /finaliz|conclu|encerr|baixad/.test(status) && (removed || /retir|cancelamento|recolh/.test(type));
		});
}

function findServiceOrderCandidates(payload, serviceOrder) {
	const normalizedOs = normalizeServiceOrder(serviceOrder);
	return flattenObjects(payload).filter((item) => {
		const itemOs = normalizeServiceOrder(firstText(item, ["os", "numero_os", "num_os", "id_ordem_servico", "numero"]));
		const status = firstText(item, ["status", "source_status", "status_ordem_servico", "situacao", "descricao_status"]);
		const type = firstText(item, ["tipo", "source_type", "tipo_ordem_servico", "descricao", "servico"]);
		if (!itemOs && !status && !type) return false;
		return !normalizedOs || !itemOs || itemOs === normalizedOs;
	});
}

function classifyServiceOrderState(payload, serviceOrder, { onlineResponse = false } = {}) {
	if (findCompletionEvidence(payload, serviceOrder)) return { state: "completed", reason: "evidence" };
	const candidates = findServiceOrderCandidates(payload, serviceOrder);
	const hasOpenOrder = candidates.some((item) => {
		const status = normalizeText(firstText(item, ["status", "source_status", "status_ordem_servico", "situacao", "descricao_status"]));
		const type = normalizeText(firstText(item, ["tipo", "source_type", "tipo_ordem_servico", "descricao", "servico"]));
		const withdrawalType = !type || (/retir|cancelamento|recolh/.test(type) && !/liberacao de portas/.test(type));
		return withdrawalType && status && !/finaliz|conclu|encerr|baixad|cancelad/.test(status);
	});
	if (hasOpenOrder) return { state: "open", reason: "open_service_order" };
	if (onlineResponse) return { state: "completed", reason: "no_open_service_order" };
	return { state: "unknown", reason: "inconclusive_sync" };
}

async function loadSynchronizedHubsoftOrders(appointments) {
	const numbers = [...new Set(appointments.map((record) => firstText(record.data || {}, ["os", "num_os", "numero_os"])).filter(Boolean))];
	if (!numbers.length) return new Map();
	try {
		const result = await db.query(
			`select distinct on (hubsoft_number)
			 hubsoft_number,hubsoft_id,active,source_status,source_type,raw_excerpt,updated_at
			 from hubsoft_sync_records
			 where entity_type='order' and hubsoft_number=any($1::text[])
			 order by hubsoft_number,active desc,updated_at desc`,
			[numbers],
		);
		return new Map(result.rows.map((row) => [normalizeServiceOrder(row.hubsoft_number), row]));
	} catch (error) {
		if (error?.code !== "42P01") console.warn("[agendamentoMapaReconciliation] Falha ao ler O.S. sincronizadas:", error?.message || error);
		return new Map();
	}
}

async function loadStockReturnEvidence(appointments) {
	const serviceOrders = [...new Set(appointments
		.map((record) => normalizeServiceOrder(firstText(record.data || {}, ["os", "num_os", "numero_os"])))
		.filter(Boolean))];
	const customerNames = [...new Set(appointments
		.map((record) => normalizeText(firstText(record.data || {}, ["cliente_nome", "nome_cliente", "cliente", "nome"])))
		.filter(Boolean))];
	if (!serviceOrders.length && !customerNames.length) return [];
	try {
		const result = await db.query(
			`select id,os_numero,parceiro_nome,emitido_em,observacao_raw,movimento_estoque_id,nota_id
			   from movimentacoes_estoque
			  where (
			    regexp_replace(upper(coalesce(os_numero,'')), '[^A-Z0-9]', '', 'g') = any($1::text[])
			    or trim(lower(regexp_replace(translate(regexp_replace(coalesce(parceiro_nome,''), '^\\s*\\([0-9]+\\)\\s*', ''),
			      'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇáàãâäéèêëíìîïóòõôöúùûüç',
			      'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'), '[^A-Za-z0-9]+', ' ', 'g'))) = any($2::text[])
			  )
			    and (
			      lower(translate(coalesce(observacao_raw,''),'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇ','AAAAAEEEEIIIIOOOOOUUUUC')) like '%operacao: retorno ao estoque%'
			      or (
			        lower(translate(coalesce(observacao_raw,''),'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇ','AAAAAEEEEIIIIOOOOOUUUUC')) like '%tipo: entrada%'
			        and lower(translate(coalesce(observacao_raw,''),'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇ','AAAAAEEEEIIIIOOOOOUUUUC')) not like '%destino: tecnico:%'
			      )
			    )
			  order by emitido_em desc nulls last`,
			[serviceOrders, customerNames],
		);
		return result.rows;
	} catch (error) {
		if (error?.code !== "42P01") console.warn("[agendamentoMapaReconciliation] Falha ao ler devolucoes ao estoque:", error?.message || error);
		return [];
	}
}

function findStockReturnEvidence(data, movements = []) {
	if (!AUTOMATIC_STATUSES.has(data.status)) return undefined;
	const serviceOrder = normalizeServiceOrder(firstText(data, ["os", "num_os", "numero_os"]));
	const customerName = normalizeText(firstText(data, ["cliente_nome", "nome_cliente", "cliente", "nome"]));
	const lowerBound = new Date(firstText(data, ["criado_em", "criadoEm", "data", "data_agendamento"]));
	return movements.find((movement) => {
		const occurredAt = new Date(movement.emitido_em);
		if (Number.isNaN(occurredAt.getTime()) || (!Number.isNaN(lowerBound.getTime()) && occurredAt < lowerBound)) return false;
		const movementOrder = normalizeServiceOrder(movement.os_numero);
		if (serviceOrder && movementOrder) return serviceOrder === movementOrder;
		return Boolean(customerName && customerName === normalizeText(movement.parceiro_nome).replace(/^\d+\s+/, ""));
	});
}

async function mapWithConcurrency(items, concurrency, mapper) {
	const results = new Array(items.length);
	let nextIndex = 0;
	async function worker() {
		const index = nextIndex;
		nextIndex += 1;
		if (index >= items.length) return;
		results[index] = await mapper(items[index]);
		return worker();
	}
	await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
	return results;
}

function buildOpenMapOrderIndex(orders) {
	const serviceOrders = new Set();
	const customers = new Set();
	for (const record of orders) {
		const data = record.data || record;
		const serviceOrder = normalizeServiceOrder(firstText(data, ["os", "num_os", "numero_os"]));
		const customer = normalizeText(firstText(data, ["codigo_cliente", "cliente_codigo", "cod_cliente"]));
		if (serviceOrder) serviceOrders.add(serviceOrder);
		if (customer) customers.add(customer);
	}
	return { serviceOrders, customers };
}

function hasOpenMapOrder(index, data) {
	const serviceOrder = normalizeServiceOrder(firstText(data, ["os", "num_os", "numero_os"]));
	const customer = normalizeText(firstText(data, ["codigo_cliente", "cliente_codigo", "cod_cliente"]));
	return Boolean(
		(serviceOrder && index.serviceOrders.has(serviceOrder)) ||
		(customer && index.customers.has(customer)),
	);
}

function shouldPreserveOpenAppointment(data, today) {
	const appointmentDate = toDateKey(data.data || data.data_agendamento);
	const alreadyWaitingForCustomer = [STATUS_RECONTACT, STATUS_WAITING_CUSTOMER].includes(data.status);
	return alreadyWaitingForCustomer || appointmentDate >= today;
}

async function readOrderState(data, context) {
	const number = normalizeServiceOrder(data.os);
	const synced = context.synchronizedOrders.get(number);
	if (synced?.active && synced.source_status) {
		return classifyServiceOrderState(synced, number);
	}
	// An inactive snapshot can locate an order, but cannot prove its current status.
	try {
		if (number && /^\d+$/.test(synced?.hubsoft_id || "")) {
			const response = await context.requestHubsoft("/api/v1/ordem_servico/" + synced.hubsoft_id, {
				signal: AbortSignal.timeout(15000), retryTransient: false,
			});
			const order = response?.ordem_servico;
			if (normalizeServiceOrder(order?.numero_ordem_servico) !== number ||
				String(order?.id_ordem_servico) !== String(synced.hubsoft_id) || !normalizeText(order.status)) {
				return { state: "unknown" };
			}
			const type = order.tipo_ordem_servico?.descricao ||
				(typeof order.tipo_ordem_servico === "string" && order.tipo_ordem_servico) || synced.source_type;
			return classifyServiceOrderState({ numero_os: number, status: order.status, tipo: type }, number, { onlineResponse: true });
		}
		const payload = await context.hubsoftIntegration.searchOrdensServico({
			busca: data.os ? "numero_ordem_servico" : "codigo_cliente",
			termo_busca: data.os || data.codigo_cliente,
			limit: 20,
			exibir_atendimento: true,
		});
		const list = [payload?.ordens_servico, payload?.ordem_servico, payload?.data?.ordens_servico,
			payload?.data?.ordem_servico, payload?.data?.data, payload?.data, payload?.results, payload].find(Array.isArray);
		if (!list || payload?.sucesso === false || payload?.error || payload?.erro) return { state: "unknown" };
		const orders = list.filter(item => !number || normalizeServiceOrder(firstText(item,
			["numero_ordem_servico", "os", "numero_os", "num_os", "numero"])) === number);
		if (list.length && !orders.length) return { state: "unknown" };
		const rows = orders.map(item => ({
			status: firstText(item, ["status", "source_status", "situacao", "descricao_status"]) || item?.ordem_servico_status?.descricao,
			tipo: item?.tipo_ordem_servico?.descricao || firstText(item, ["tipo", "source_type", "tipo_ordem_servico"]),
			equipamento_retirado: item?.equipamento_retirado,
		}));
		if (rows.some(row => !row.status)) return { state: "unknown" };
		if (!number && rows.some(row => classifyServiceOrderState(row, "").state === "open")) {
			return { state: "open" };
		}
		return classifyServiceOrderState(rows, number, { onlineResponse: true });
	} catch {
		// A failed lookup must never be treated as an empty, successful response.
		return hasOpenMapOrder(context.openMapOrderIndex, data) ? { state: "open" } : { state: "unknown" };
	}
}

async function reconcileAutomaticAppointment(record, context) {
	const data = record.data || {};
	const appointmentId = data.database_id || record.documentId;
	const exactId = Boolean(data.database_id);
	const stockReturn = findStockReturnEvidence(data, context.stockReturnMovements);
	if (stockReturn) {
		await context.workflow.transition(appointmentId, {
			status: STATUS_COLLECTED,
			reason: "Conclusão automática: devolução ao estoque confirmada pelo Playground.",
			source: "playground_automatico",
			exactId,
			automatic: true,
			data: {
				os: data.os || "",
				checkedAt: context.checkedAt,
				movementId: stockReturn.movimento_estoque_id || stockReturn.nota_id || stockReturn.id,
			},
		}, { uid: "scheduler_agendamentos", nome: "Conciliação HubSoft" });
		return { kind: "completed", checked: true, updated: { id: appointmentId, status: STATUS_COLLECTED, os: data.os || "" } };
	}
	const eligibility = getAutomaticEligibility(data, context);
	if (!eligibility.ok) return { kind: "skipped", reason: eligibility.reason };
	const orderState = await readOrderState(data, context);
	if (orderState.state === "unknown") {
		return { kind: "skipped", reason: "hubsoft_inconclusivo", checked: true };
	}
	if (orderState.state === "open") {
		if (shouldPreserveOpenAppointment(data, context.today)) {
			return { kind: "open", checked: true };
		}
		await context.workflow.transition(appointmentId, {
			status: STATUS_RECONTACT,
			reason: "O.S. ainda aberta no HubSoft após a data agendada.",
			source: "hubsoft_automatico",
			exactId,
			automatic: true,
			data: { os: data.os || "", checkedAt: context.checkedAt },
		}, { uid: "scheduler_agendamentos", nome: "Conciliação HubSoft" });
		return { kind: "recontact", checked: true, updated: { id: appointmentId, status: STATUS_RECONTACT, os: data.os || "" } };
	}
	await context.workflow.transition(appointmentId, {
		status: STATUS_COLLECTED,
		reason: orderState.reason === "no_open_service_order"
			? "Conclusão automática: cliente não possui mais O.S. aberta no HubSoft."
			: "Conclusão confirmada por evidência do HubSoft.",
		source: "hubsoft_automatico",
		exactId,
		automatic: true,
		data: { os: data.os || "", checkedAt: context.checkedAt, evidence: orderState.reason },
	}, { uid: "scheduler_agendamentos", nome: "Conciliação HubSoft" });
	return {
		kind: "completed",
		checked: true,
		updated: { id: appointmentId, status: STATUS_COLLECTED, os: firstText(data, ["os", "num_os", "numero_os"]) },
	};
}

async function reconcileSentTechnicianAppointmentsWithMapa({
	reason = "scheduler_horario",
	startDate = "",
} = {}) {
	const hubsoftIntegration = require("./hubsoftIntegration");
	const workflow = require("./agendamentos/agendamentoWorkflow");
	const { requestHubsoft } = require("./hubsoftSyncProfiles");
	const appointments = await listCollection(APPOINTMENTS_COLLECTION);
	const orders = await listCollection(MAP_COLLECTION);
	const openMapOrderIndex = buildOpenMapOrderIndex(orders);
	const synchronizedOrders = await loadSynchronizedHubsoftOrders(appointments);
	const stockReturnMovements = await loadStockReturnEvidence(appointments);
	const checkedAt = nowIso();
	const today = currentDateKey();
	const summary = {
		ok: true,
		reason,
		checkedAt,
		today,
		mapOrders: orders.length,
		checked: 0,
		concluidos: 0,
		aindaAbertos: 0,
		recontatos: 0,
		skipped: {},
		updated: [],
	};

	const results = await mapWithConcurrency(appointments, 3, async (record) => {
		try {
			return await reconcileAutomaticAppointment(record, {
				hubsoftIntegration,
				requestHubsoft,
				workflow,
				today,
				startDate,
				checkedAt,
				synchronizedOrders,
				stockReturnMovements,
				openMapOrderIndex,
			});
		} catch (error) {
			console.warn("[agendamentoMapaReconciliation] Agendamento ignorado:", error?.message || error);
			return { kind: "skipped", reason: "falha_na_transicao", checked: true };
		}
	});
	results.forEach((result) => {
		if (result.checked) summary.checked += 1;
		if (result.kind === "open") summary.aindaAbertos += 1;
		if (result.kind === "recontact") {
			summary.aindaAbertos += 1;
			summary.recontatos += 1;
			summary.updated.push(result.updated);
		}
		if (result.kind === "completed") {
			summary.concluidos += 1;
			summary.updated.push(result.updated);
		}
		if (result.kind === "skipped") summary.skipped[result.reason] = (summary.skipped[result.reason] || 0) + 1;
	});

	return summary;
}

async function runCompletedAppointmentsReconciliation({
	reason = "scheduler_horario",
	source = "automatico",
	startDate = "",
} = {}) {
	if (completedAppointmentsWorkerRunning) {
		return { ok: true, skipped: "em_execucao" };
	}
	completedAppointmentsWorkerRunning = true;
	completedAppointmentsLastRun = nowIso();
	completedAppointmentsLastError = "";
	let lockClient = null;
	let lockAcquired = false;
	try {
		lockClient = await db.connect();
		const lockResult = await lockClient.query("select pg_try_advisory_lock($1) acquired", [2026120501]);
		lockAcquired = lockResult.rows[0]?.acquired === true;
		if (!lockAcquired) return { ok: true, skipped: "em_execucao_em_outra_instancia" };
		const summary = await reconcileSentTechnicianAppointmentsWithMapa({ reason, startDate });
		await saveCompletedAppointmentsWorkerStatus({ summary, source });
		console.log(
			`[agendamentoMapaReconciliation] Verificacao de 30 minutos concluida: ${summary.concluidos} agendamento(s) concluidos.`,
		);
		return summary;
	} catch (error) {
		completedAppointmentsLastError =
			error?.message || "Falha na verificacao horaria de agendamentos.";
		await saveCompletedAppointmentsWorkerStatus({
			error: completedAppointmentsLastError,
			source,
		});
		console.error(
			"[agendamentoMapaReconciliation] Falha na verificacao horaria:",
			error,
		);
		throw error;
	} finally {
		if (lockAcquired) await lockClient?.query("select pg_advisory_unlock($1)", [2026120501]).catch(() => {});
		lockClient?.release();
		completedAppointmentsWorkerRunning = false;
	}
}

function startYearReconciliation() {
	if (completedAppointmentsWorkerRunning || completedAppointmentsYearQueued) return { started: false, reason: "em_execucao" };
	const year = Number(currentDateKey().slice(0, 4));
	const startDate = `${year}-01-01`;
	completedAppointmentsYearQueued = true;
	setImmediate(() => {
		completedAppointmentsYearQueued = false;
		runCompletedAppointmentsReconciliation({
			reason: "varredura_anual_forcada",
			source: "manual_anual",
			startDate,
		}).catch(() => {});
	});
	return { started: true, startDate };
}

async function saveCompletedAppointmentsWorkerStatus({
	summary = null,
	error = "",
	source = "automatico",
} = {}) {
	const existing = await documents.getDocument(RECONCILIATION_STATUS_PATH).catch(
		() => null,
	);
	const previousData = existing?.data || {};
	const lastRun = completedAppointmentsLastRun || nowIso();
	await documents
		.upsertDocument(
			{
				path: RECONCILIATION_STATUS_PATH,
				collectionPath: "agendamento_reconciliacao",
				documentId: "status",
				parentPath: null,
				data: {
					...previousData,
					lastRun,
					lastAutomaticRun:
						source === "automatico"
							? lastRun
							: previousData.lastAutomaticRun || null,
					lastSource: source,
					lastError: error,
					summary,
				},
			},
			{ audit: false, broadcast: false, normalized: false },
		)
		.catch((saveError) => {
			console.warn(
				"[agendamentoMapaReconciliation] Falha ao registrar o status da rotina:",
				saveError?.message || saveError,
			);
		});
}

function startCompletedAppointmentsWorker() {
	if (completedAppointmentsWorkerTimer) return;
	completedAppointmentsWorkerTimer = setInterval(() => {
		runCompletedAppointmentsReconciliation().catch(() => {});
	}, COMPLETED_APPOINTMENTS_INTERVAL_MS);
	completedAppointmentsWorkerTimer.unref?.();
	completedAppointmentsInitialRunTimer = setTimeout(() => {
		completedAppointmentsInitialRunTimer = null;
		runCompletedAppointmentsReconciliation().catch(() => {});
	}, 60 * 1000);
	completedAppointmentsInitialRunTimer.unref?.();
	console.log(
		"[agendamentoMapaReconciliation] Rotina de 30 minutos de conclusao automatica iniciada.",
	);
}

function stopCompletedAppointmentsWorker() {
	if (completedAppointmentsWorkerTimer) {
		clearInterval(completedAppointmentsWorkerTimer);
	}
	if (completedAppointmentsInitialRunTimer) {
		clearTimeout(completedAppointmentsInitialRunTimer);
	}
	completedAppointmentsWorkerTimer = null;
	completedAppointmentsInitialRunTimer = null;
	completedAppointmentsWorkerRunning = false;
}

async function getCompletedAppointmentsWorkerStatus() {
	const persisted = await documents.getDocument(RECONCILIATION_STATUS_PATH).catch(
		() => null,
	);
	const data = persisted?.data || {};
	return {
		active: Boolean(completedAppointmentsWorkerTimer),
		running: completedAppointmentsWorkerRunning || completedAppointmentsYearQueued,
		lastRun: data.lastRun || completedAppointmentsLastRun,
		lastAutomaticRun: data.lastAutomaticRun || null,
		lastError: completedAppointmentsLastError || data.lastError || "",
		summary: data.summary || null,
		intervalMs: COMPLETED_APPOINTMENTS_INTERVAL_MS,
	};
}

module.exports = {
	reconcileAppointmentsWithMapa,
	reconcileSentTechnicianAppointmentsWithMapa,
	runCompletedAppointmentsReconciliation,
	startYearReconciliation,
	startCompletedAppointmentsWorker,
	stopCompletedAppointmentsWorker,
	getCompletedAppointmentsWorkerStatus,
	__testables: { classifyServiceOrderState, getAutomaticEligibility, reconcileAutomaticAppointment },
};
