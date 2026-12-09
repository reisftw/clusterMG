const db = require("./db");
const hub = require("./hubsoftSyncProfiles");

const INTERVAL_MS = 30 * 60 * 1000;
const UPGRADE_TYPE_ID = 65;
const WITHDRAWAL_REVIEW_REASON = "O.S. de upgrade determinou retirada e o contrato ainda possui mais de um equipamento de rede";
let running = null;

function clean(value) { return String(value ?? "").trim(); }
function normalize(value) {
	return clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
}
function today() {
	return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function daysAgo(days) {
	const date = new Date();
	date.setUTCDate(date.getUTCDate() - days);
	return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
function rowsOf(payload) { return payload?.ordens_servico?.data || []; }
function valueAfterLabels(source, labels) {
	for (const line of clean(source).split(/\r?\n/)) {
		const separator = line.indexOf(":");
		if (separator < 0) continue;
		const label = normalize(line.slice(0, separator)).replace(/\s+/g, " ");
		if (labels.includes(label)) return line.slice(separator + 1).trim() || null;
	}
	return null;
}
function parsePlans(text) {
	const source = clean(text);
	const oldPlan = valueAfterLabels(source, ["PLANO ANTIGO", "ALTERACAO DE"]);
	const newPlan = valueAfterLabels(source, ["PLANO NOVO", "PLANO ATUAL", "PARA"]);
	return { oldPlan, newPlan };
}
function candidateReason(order) {
	const opening = clean(order.descricao_abertura || order.descricao_servico);
	const closing = normalize(order.descricao_fechamento);
	const { oldPlan, newPlan } = parsePlans(opening);
	const oldHasExtra = /SEGUNDO PONTO|2.? PONTO|PONTO ADICIONAL|MESH/.test(normalize(oldPlan));
	const newHasExtra = /SEGUNDO PONTO|2.? PONTO|PONTO ADICIONAL|MESH/.test(normalize(newPlan));
	if (oldHasExtra && !newHasExtra) return "Plano deixou de incluir segundo ponto ou equipamento adicional";
	const closingMentionsExtra = /SEGUNDO PONTO|PONTO ADICIONAL|MESH/.test(closing);
	if (newPlan && closingMentionsExtra && !newHasExtra) return "Fechamento técnico registrou segundo ponto ausente do plano atual";
	const withdrawalRequested = /RETIRAR\s*:\s*(SIM|S|YES)/.test(normalize(opening));
	if (newPlan && withdrawalRequested && !newHasExtra) return WITHDRAWAL_REVIEW_REASON;
	return null;
}
function isClosed(order) {
	const status = normalize(order.status);
	return Boolean(order.data_termino_executado) && ["FINALIZADO", "CONCLUIDO", "FECHADO"].some((item) => status.includes(item));
}
function equipmentName(item) {
	return clean(item?.produto?.descricao || item?.produto?.nome || item?.produto || item?.imagem_label || item?.descricao || item?.nome || item?.display);
}
function isNetworkEquipment(item) {
	return /\b(ONT|ONU|ROTEADOR|MESH|CAMERA|PONTO)\b/.test(normalize(equipmentName(item)));
}
async function currentEquipment(session, serviceId) {
	if (!serviceId) return [];
	const response = await hub.automationRequest(session, "/api/v1/estoque/produto/vinculo/index", {
		method: "POST", body: { perPage: 100, page: 1, tipo_vinculo: "produto_cliente_servico", id_vinculo: serviceId, busca: null, filtros: null },
	});
	const rows = Array.isArray(response) ? response : response?.produtos?.data || response?.data?.data || response?.data || [];
	return rows.filter(isNetworkEquipment).map((item) => ({
		name: equipmentName(item),
		serial: clean(item.numero_serie || item.mac || item.patrimonio || item.serial),
		productId: item.id_produto || item.produto?.id_produto || null,
	}));
}
async function fetchUpgradeOrders(session, startDate, endDate) {
	const metadata = await hub.automationRequest(session, "/api/v1/ordem_servico/create");
	const type = (metadata.tipos_ordem_servico || []).find((item) => Number(item.id_tipo_ordem_servico || item.id) === UPGRADE_TYPE_ID);
	if (!type) throw new Error("Tipo UPGRADE COM VISITA TECNICA nao encontrado no HubSoft.");
	const orders = [];
	let page = 1; let lastPage = 1;
	do {
		const response = await hub.automationRequest(session, `/api/v1/ordem_servico/consultar/paginado/1000?page=${page}`, {
			method: "POST", body: { data_inicio: `${startDate}T00:00:00.000-03:00`, data_fim: `${endDate}T23:59:59.999-03:00`, tipo_data: "data_cadastro", tipo_ordem_servicos: [type], pagina: page, itens_por_pagina: 1000 },
		});
		orders.push(...rowsOf(response));
		lastPage = Number(response?.ordens_servico?.last_page || 1);
		page += 1;
	} while (page <= lastPage);
	return orders;
}
async function fetchWithdrawalOrders(session, startDate, endDate) {
	const metadata = await hub.automationRequest(session, "/api/v1/ordem_servico/create");
	const types = (metadata.tipos_ordem_servico || []).filter((item) => /RETIRADA|CANCELAMENTO/.test(normalize(item.descricao || item.nome || item.display)));
	if (!types.length) return [];
	const orders = []; let page = 1; let lastPage = 1;
	do {
		const response = await hub.automationRequest(session, `/api/v1/ordem_servico/consultar/paginado/1000?page=${page}`, {
			method: "POST", body: { data_inicio: `${startDate}T00:00:00.000-03:00`, data_fim: `${endDate}T23:59:59.999-03:00`, tipo_data: "data_cadastro", tipo_ordem_servicos: types, pagina: page, itens_por_pagina: 1000 },
		});
		orders.push(...rowsOf(response)); lastPage = Number(response?.ordens_servico?.last_page || 1); page += 1;
	} while (page <= lastPage);
	return orders;
}
function clientKey(order) {
	const service = order?.cliente_servico || {};
	const client = service.cliente || {};
	return clean(client.codigo_cliente || service.id_cliente || client.id_cliente);
}
function latestCandidatePerService(items) {
	const latest = new Map();
	for (const item of items) {
		const order = item.order;
		const key = clean(order?.cliente_servico?.id_cliente_servico || clientKey(order) || order?.id_ordem_servico);
		const timestamp = new Date(order?.data_termino_executado || order?.data_cadastro || 0).getTime();
		const previous = latest.get(key);
		if (!previous || timestamp > previous.timestamp) latest.set(key, { item, timestamp });
	}
	return [...latest.values()].map(({ item }) => item);
}
async function mapLimit(items, limit, worker) {
	let cursor = 0;
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (cursor < items.length) {
			const index = cursor; cursor += 1;
			await worker(items[index]);
		}
	}));
}
async function run({ startDate = `${today().slice(0, 4)}-01-01`, endDate = today() } = {}) {
	if (running) return running;
	running = (async () => {
		const runResult = await db.query("insert into upgrade_equipment_runs(status, range_start, range_end) values('RUNNING',$1,$2) returning id", [startDate, endDate]);
		const runId = runResult.rows[0].id;
		try {
			const session = await hub.createAutomationSession();
			const fullScan = startDate === `${endDate.slice(0, 4)}-01-01`;
			const [orders, withdrawalOrders] = await Promise.all([fetchUpgradeOrders(session, startDate, endDate), fetchWithdrawalOrders(session, startDate, endDate)]);
			const withdrawalsByClient = new Map();
			for (const order of withdrawalOrders) {
				const key = clientKey(order); if (!key) continue;
				if (!withdrawalsByClient.has(key)) withdrawalsByClient.set(key, []);
				withdrawalsByClient.get(key).push(order);
			}
			const candidates = latestCandidatePerService(orders.filter(isClosed).map((order) => ({ order, reason: candidateReason(order) })).filter((item) => item.reason));
			let findings = 0;
			if (fullScan) await db.query("update upgrade_equipment_findings set status='RESOLVED', resolved_at=now() where status='PENDING'");
			const withdrawalKeys = [...withdrawalsByClient.keys()];
			if (withdrawalKeys.length) await db.query("update upgrade_equipment_findings set status='WITHDRAWAL_FOUND', resolved_at=now(), last_seen_at=now() where status='PENDING' and (client_code=any($1::text[]) or client_id::text=any($1::text[]))", [withdrawalKeys]);
			await mapLimit(candidates, 8, async ({ order, reason }) => {
				const service = order.cliente_servico || {};
				const client = service.cliente || {};
				const upgradeAt = new Date(order.data_termino_executado || order.data_cadastro).getTime();
				const withdrawal = (withdrawalsByClient.get(clientKey(order)) || []).find((item) => new Date(item.data_cadastro).getTime() >= upgradeAt - 7 * 86_400_000);
				const equipment = await currentEquipment(session, service.id_cliente_servico).catch(() => []);
				if (reason === WITHDRAWAL_REVIEW_REASON && equipment.length < 2) return;
				const plans = parsePlans(order.descricao_abertura || order.descricao_servico);
				await db.query(`insert into upgrade_equipment_findings
					(upgrade_order_id,upgrade_order_number,upgrade_finished_at,client_id,client_code,client_name,service_id,city,old_plan,new_plan,reason,equipment,withdrawal_order_number,evidence,last_seen_at)
					values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb,now())
					on conflict(upgrade_order_id) do update set equipment=excluded.equipment, reason=excluded.reason, withdrawal_order_number=excluded.withdrawal_order_number, evidence=excluded.evidence, status='PENDING', resolved_at=null, last_seen_at=now()`, [
					order.id_ordem_servico, order.numero_ordem_servico, order.data_termino_executado, client.id_cliente, client.codigo_cliente,
					client.nome_razaosocial || "Cliente sem nome", service.id_cliente_servico, service.endereco_instalacao?.cidade || null,
					plans.oldPlan, plans.newPlan, reason, JSON.stringify(equipment), withdrawal?.numero_ordem_servico || null, JSON.stringify({ opening: clean(order.descricao_abertura).slice(0, 2000), closing: clean(order.descricao_fechamento).slice(0, 2000) }),
				]);
				findings += 1;
			});
			await db.query("update upgrade_equipment_runs set status='COMPLETE',orders_scanned=$2,candidates=$3,findings=$4,finished_at=now() where id=$1", [runId, orders.length, candidates.length, findings]);
			return { runId, ordersScanned: orders.length, candidates: candidates.length, findings };
		} catch (error) {
			await db.query("update upgrade_equipment_runs set status='FAILED',error_message=$2,finished_at=now() where id=$1", [runId, clean(error.message).slice(0, 1000)]).catch(() => {});
			throw error;
		}
	})().finally(() => { running = null; });
	return running;
}
async function runIfDue() {
	const result = await db.query("select finished_at from upgrade_equipment_runs where status='COMPLETE' order by finished_at desc limit 1");
	const last = result.rows[0]?.finished_at ? new Date(result.rows[0].finished_at).getTime() : 0;
	if (Date.now() - last < INTERVAL_MS) return null;
	return run(last ? { startDate: daysAgo(7), endDate: today() } : undefined);
}
async function list({ page = 1, limit = 25, search = "" } = {}) {
	const safePage = Math.max(1, Number(page) || 1); const safeLimit = Math.min(100, Math.max(10, Number(limit) || 25));
	const query = clean(search); const where = query ? "where client_name ilike $1 or client_code ilike $1 or upgrade_order_number ilike $1" : "";
	const params = query ? [`%${query}%`] : [];
	const statusWhere = query ? `${where} and status='PENDING'` : "where status='PENDING'";
	const count = await db.query(`select count(*)::int as total from upgrade_equipment_findings ${statusWhere}`, params);
	const items = await db.query(`select * from upgrade_equipment_findings ${statusWhere} order by upgrade_finished_at desc nulls last limit $${params.length + 1} offset $${params.length + 2}`, [...params, safeLimit, (safePage - 1) * safeLimit]);
	const latest = await db.query("select * from upgrade_equipment_runs order by started_at desc limit 1");
	return { items: items.rows, total: count.rows[0].total, page: safePage, limit: safeLimit, lastRun: latest.rows[0] || null, nextRunAt: latest.rows[0]?.finished_at ? new Date(new Date(latest.rows[0].finished_at).getTime() + INTERVAL_MS).toISOString() : null };
}

module.exports = { candidateReason, equipmentName, latestCandidatePerService, list, run, runIfDue };
