const crypto = require("node:crypto");
const db = require("../db");
const documents = require("../documents");
const { requestHubsoft } = require("../hubsoftSyncProfiles");
const { regionForCity } = require("./equipmentInventoryRegions");

const SNAPSHOT_PATH = "equipment_inventory/snapshot";
const VALUES_COLLECTION = "equipment_inventory_values";
const SNAPSHOT_SCHEMA_VERSION = 3;
const DEFAULT_VALUES = { FAST: 105, AC: 150, AX: 210 };
const DEFAULT_POLICIES = {
	AX: { annualPercent: 15, residualPercent: 20 },
	AC: { annualPercent: 20, residualPercent: 20 },
	FAST: { annualPercent: 25, residualPercent: 10 },
	BRIDGE: { annualPercent: 20, residualPercent: 20 },
	UNIFI: { annualPercent: 15, residualPercent: 20 },
	FONTE: { annualPercent: 25, residualPercent: 10 },
};
const PRIMARY_CATEGORIES = new Set(["ONT", "ONU", "ROTEADOR"]);
const MARKET_REFERENCE = {
	pattern: /THINK.*AC.*2P|ONU THINK AC 2P/i,
	value: 229.9,
	url: "https://lista.mercadolivre.com.br/onu-wifi",
	label: "Referencia de mercado para ONU Wi-Fi Think AC1200",
};

let running = null;
let status = { state: "NEVER_RUN" };
let eventsReconciledAt = 0;
let incrementalRunning = null;
let workerTimer = null;

const text = (...values) => values.find((value) => String(value || "").trim()) || "";
const number = (value) => Number(String(value ?? "").replace(",", ".")) || 0;
const keyFor = (value) => crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 20);
const normalizedAsset = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const assetIdentity = (item) => {
	const identifier = normalizedAsset(item?.mac || item?.serial);
	return identifier ? `asset:${identifier}:${text(item?.serviceId, item?.contractId, "unknown")}` : "";
};

function arrayFrom(payload) {
	if (Array.isArray(payload)) return payload;
	for (const candidate of [payload?.produtos, payload?.produtos?.data, payload?.data, payload?.items]) {
		if (Array.isArray(candidate)) return candidate;
	}
	return [];
}

function depreciationValue(unitValue, annualPercent, entryDate, now = new Date(), residualPercent = 0) {
	const value = Math.max(number(unitValue), 0);
	const rate = Math.min(Math.max(number(annualPercent), 0), 100) / 100;
	const residual = value * Math.min(Math.max(number(residualPercent), 0), 100) / 100;
	const entered = entryDate ? new Date(entryDate) : null;
	if (!entered || Number.isNaN(entered.getTime())) return null;
	if (!rate) return value;
	const months = Math.max((now.getTime() - entered.getTime()) / (365.25 * 86400000 / 12), 0);
	return Math.max(value * (1 - rate * months / 12), residual);
}

function classifyCategory(value) {
	const normalized = String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
	if (/\b(CABO|CONECTOR|CORDAO|PATCH CORD|DROP|PTO|ESTICADOR|ABRACADEIRA|PARAFUSO|BUCHA|FITA|CANALETA|SUPORTE|GRAMPO)\b/.test(normalized)) return "INSUMO";
	if (/\b(UNIFI|UBIQUITI|UAP[- ])\b/.test(normalized)) return "UNIFI";
	if (/\b(ACCESS POINT|AP WIFI)\b/.test(normalized)) return "ACCESS_POINT";
	if (/\bONT\b/.test(normalized)) return "ONT";
	if (/\bONU\b/.test(normalized)) return "ONU";
	if (/\b(ROTEADOR|ROUTER)\b/.test(normalized)) return "ROTEADOR";
	if (/\b(RADIO|CPE)\b/.test(normalized)) return "RADIO_CPE";
	if (/\bSWITCH\b/.test(normalized)) return "SWITCH";
	if (/\b(ROUTERBOARD|MIKROTIK|RB\d{3,})\b/.test(normalized)) return "ROUTERBOARD";
	if (/\b(CONVERSOR DE MIDIA|MEDIA CONVERTER)\b/.test(normalized)) return "CONVERSOR_MIDIA";
	if (/\b(FONTE|POWER SUPPLY|ADAPTADOR DE ENERGIA)\b/.test(normalized)) return "FONTE";
	if (/\b(CAMERA|DVR|NVR|ALARME)\b/.test(normalized)) return "SEGURANCA";
	if (/\b(TV BOX|DECODER|SET TOP BOX)\b/.test(normalized)) return "TV_BOX";
	return "NAO_IDENTIFICADO";
}

function classifyTechnology(value) {
	const normalized = String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
	if (/\b(AX\d*|WIFI ?6|802[.]11AX|EG8041X6|EG8145X6|XX530V|F6600P|F6201B)\b/.test(normalized)) return "AX";
	if (/\b(AC\d*|WIFI ?5|802[.]11AC|5 ?GHZ|DUAL ?BAND)\b/.test(normalized)) return "AC";
	if (/\b(BRIDGE|SEM WIFI)\b/.test(normalized)) return "BRIDGE";
	if (/\b(FAST|WIFI ?4|802[.]11N|N150|N300)\b/.test(normalized)) return "FAST";
	return "NAO_IDENTIFICADO";
}

function normalizeNetworkItem(item) {
	const category = classifyCategory(`${item?.type || ""} ${item?.model || ""}`);
	const technology = classifyTechnology(`${item?.type || ""} ${item?.model || ""}`);
	return {
		...item,
		type: category,
		technology,
		eligible: PRIMARY_CATEGORIES.has(category),
		classificationConfidence: category === "NAO_IDENTIFICADO" || technology === "NAO_IDENTIFICADO" ? "LOW" : "RULE",
	};
}

function defaultConfigFor(item, stored = {}) {
	const defaultValue = DEFAULT_VALUES[item.technology] || 0;
	const policy = DEFAULT_POLICIES[item.technology] || DEFAULT_POLICIES[item.type] || {};
	return {
		unitValue: number(stored.unitValue) > 0 ? number(stored.unitValue) : defaultValue,
		annualDepreciationPercent: stored.annualDepreciationPercent === undefined ? number(policy.annualPercent) : number(stored.annualDepreciationPercent),
		residualPercent: stored.residualPercent === undefined ? number(policy.residualPercent) : number(stored.residualPercent),
		marketValue: number(stored.marketValue),
		marketSourceUrl: text(stored.marketSourceUrl),
		marketLabel: text(stored.marketLabel),
		...(stored.updatedAt ? { updatedAt: stored.updatedAt, updatedBy: stored.updatedBy } : {}),
	};
}

function normalizeProduct(raw, context) {
	const item = raw?.produto_item || raw?.item || raw;
	const product = raw?.produto || raw?.product || raw;
	const model = text(product?.display, product?.descricao, product?.nome, typeof raw?.produto === "string" ? raw.produto : "", raw?.display, raw?.descricao, "Equipamento sem modelo");
	const entryDate = text(raw?.data_aquisicao, item?.data_aquisicao, raw?.data_primeira_instalacao, item?.data_primeira_instalacao, raw?.data_entrada, item?.data_entrada, raw?.created_at, item?.created_at) || null;
	return {
		id: keyFor(`${context.clientId}:${context.serviceId}:${text(item?.id, item?.id_produto_item, item?.mac, item?.serial, model)}`),
		model,
		type: text(product?.tipo?.nome, product?.categoria?.nome, raw?.categoria, raw?.tipo, model.split(" - ")[0]),
		mac: text(item?.mac, item?.mac_address, item?.endereco_mac),
		serial: text(item?.serial, item?.numero_serie, item?.identificador_proprio),
		entryDate,
		entryDateSource: entryDate ? "HUBSOFT" : "UNKNOWN",
		clientId: context.clientId,
		clientCode: context.clientCode,
		clientName: context.clientName,
		company: context.company,
		city: context.city || context.cidade || "Nao informada",
		regional: context.regional && context.regional !== "Sem Regional" ? context.regional : regionForCity(context.city || context.cidade),
		serviceId: context.serviceId,
		service: context.service,
	};
}

async function loadValues() {
	const rows = await documents.listDocuments({ collectionPath: VALUES_COLLECTION, limit: 1000, offset: 0 });
	const legacy = Object.fromEntries(rows.map((row) => [row.documentId, row.data || {}]));
	const result = await db.query(`
		select source_key, unit_value, annual_depreciation_percent, residual_percent,
		       market_value, market_source_url, market_label, effective_from, updated_at, updated_by
		from patrimonial_model_values
	`);
	for (const row of result.rows) {
		legacy[row.source_key] = {
			unitValue: number(row.unit_value),
			annualDepreciationPercent: number(row.annual_depreciation_percent),
			residualPercent: number(row.residual_percent),
			marketValue: number(row.market_value),
			marketSourceUrl: row.market_source_url,
			marketLabel: row.market_label,
			effectiveFrom: row.effective_from,
			updatedAt: row.updated_at,
			updatedBy: row.updated_by,
		};
	}
	return legacy;
}

async function reconcilePatrimonialEvents(values) {
	if (Date.now() - eventsReconciledAt < 60000) return;
	const storeRows = await db.query(`
		select i.id, i.product_name, i.model, i.mac, i.serial, i.service_id, i.contract_id,
		       d.id delivery_id, d.protocol, d.confirmed_at, d.store_snapshot, d.client_code, d.client_name
		from store_delivery_items i
		join store_deliveries d on d.id=i.delivery_id
		where i.reconciliation_status <> 'DIVERGENCE'
	`);
	for (const row of storeRows.rows) {
		const item = normalizeNetworkItem({ model: text(row.model, row.product_name, "Equipamento sem modelo"), type: text(row.product_name, row.model), mac: row.mac, serial: row.serial, serviceId: row.service_id, contractId: row.contract_id });
		const identity = assetIdentity(item);
		if (!identity) continue;
		const config = defaultConfigFor(item, values[keyFor(item.model)] || {});
		await db.query(`
			insert into patrimonial_asset_events
				(event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_by)
			values($1,$2,'RECOVERED_STORE','STORE_DELIVERY',$3,$4,$5,null,$6::jsonb,$7::jsonb,'sistema')
			on conflict(event_key) do nothing
		`, [`store:${row.id}`, identity, row.protocol || row.delivery_id, row.confirmed_at, config.unitValue || null,
			JSON.stringify({ model: item.model, technology: item.technology, category: item.type, ...config }),
			JSON.stringify({ clientCode: row.client_code, clientName: row.client_name, store: row.store_snapshot })]);
	}
	await db.query(`
		insert into patrimonial_asset_events
			(event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_by)
		select 'technical:'||s.id, 'os:'||s.os_id, 'RECOVERED_TECHNICIAN', 'EQUIPMENT_RECOVERY', s.os_id,
		       coalesce(s.movement_at,s.closed_at,s.updated_at), s.equipment_unit_value, s.equipment_unit_value,
		       jsonb_build_object('equipmentType',s.equipment_type,'valueSource',s.equipment_value_source,'productName',s.equipment_value_product_name),
		       jsonb_build_object('osNumber',s.os_number,'technicianId',s.technician_id,'city',s.city_name,'movementId',s.movement_id), 'sistema'
		from equipment_recovery_snapshots s
		where s.return_status='MATCHED'
		on conflict(event_key) do nothing
	`);
	eventsReconciledAt = Date.now();
}

async function recoveredSummary() {
	const result = await db.query(`
		select count(*)::int total,
		       count(*) filter(where event_type='RECOVERED_STORE')::int store_total,
		       count(*) filter(where event_type='RECOVERED_TECHNICIAN')::int technician_total,
		       coalesce(sum(reference_value),0)::numeric reference_value,
		       coalesce(sum(depreciated_value),0)::numeric depreciated_value,
		       max(occurred_at) last_recovery_at
		from patrimonial_asset_events
		where event_type in ('RECOVERED_STORE','RECOVERED_TECHNICIAN')
	`);
	return {
		total: number(result.rows[0]?.total), storeTotal: number(result.rows[0]?.store_total), technicianTotal: number(result.rows[0]?.technician_total),
		referenceValue: number(result.rows[0]?.reference_value), depreciatedValue: number(result.rows[0]?.depreciated_value), lastRecoveryAt: result.rows[0]?.last_recovery_at || null,
	};
}

async function removeRecoveredStoreAssets(snapshot) {
	const result = await db.query("select asset_identity from patrimonial_asset_events where event_type='RECOVERED_STORE'");
	const recovered = new Set(result.rows.map((row) => row.asset_identity));
	if (!recovered.size) return snapshot;
	const groups = (snapshot.groups || []).map((group) => ({ ...group, items: (group.items || []).filter((item) => !recovered.has(assetIdentity(item))) })).filter((group) => group.items.length);
	return rebuildSnapshot({ ...snapshot, groups }, await loadValues());
}

async function openClients() {
	const result = await db.query(`
		with candidates as (
			select *,
				coalesce(source_payload->>'cidade', source_payload#>>'{endereco,cidade}', source_payload#>>'{cliente,endereco,cidade}', cidade) as resolved_city,
				row_number() over (partition by coalesce(source_payload->>'id_cliente_servico', source_payload->>'id_cliente', codigo_cliente) order by data_abertura desc nulls last) as position
			from ordens_servico
			where source_collection = 'ordens_abertas'
			  and coalesce(source_payload->>'id_cliente', source_payload#>>'{cliente,id_cliente}', codigo_cliente) is not null
		)
		select coalesce(c.source_payload->>'id_cliente', c.source_payload#>>'{cliente,id_cliente}', c.codigo_cliente) as "clientId",
			c.source_payload->>'id_cliente_servico' as "serviceId",
			c.codigo_cliente as "clientCode", c.nome_cliente as "clientName", c.empresa,
			coalesce(c.resolved_city, 'Nao informada') as cidade,
			coalesce(nullif(c.regional, 'Sem Regional'), nullif(c.source_payload->>'regional', 'Sem Regional'), r.nome, 'Sem Regional') as regional,
			c.data_abertura as "orderOpenedAt"
		from candidates c
		left join regional_cidades rc on lower(trim(rc.nome)) = lower(trim(c.resolved_city))
		left join regionais r on r.id = rc.regional_id
		where c.position = 1
	`);
	return result.rows;
}

async function mapLimit(items, limit, worker) {
	let cursor = 0;
	const output = [];
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (cursor < items.length) {
			const index = cursor++;
			output[index] = await worker(items[index]);
		}
	}));
	return output.flat();
}

async function fetchClientProducts(client) {
	let services = client.serviceId ? [{ id_cliente_servico: client.serviceId }] : [];
	if (!services.length) {
		const equipment = await requestHubsoft(`/api/v1/cliente/equipamento/${encodeURIComponent(client.clientId)}`);
		services = arrayFrom(equipment?.cliente_servico || equipment?.cliente?.cliente_servico || equipment?.data?.cliente_servico);
	}
	const products = [];
	for (const service of services) {
		const serviceId = service?.id_cliente_servico || service?.id;
		if (!serviceId) continue;
		const response = await requestHubsoft("/api/v1/estoque/produto/vinculo/index", {
			method: "POST",
			body: { perPage: 100, page: 1, tipo_vinculo: "produto_cliente_servico", id_vinculo: serviceId, busca: null, filtros: null },
		});
		for (const raw of arrayFrom(response).filter((item) => item?.controle_patrimonial !== false)) {
			products.push(normalizeProduct(raw, { ...client, serviceId, service: text(service?.servico?.descricao, service?.servico?.nome, service?.descricao) }));
		}
	}
	return products;
}

function aggregate(items, values) {
	const groups = new Map();
	for (const item of items) {
		const key = keyFor(item.model);
		const market = marketSuggestion(item.model);
		const suggested = market ? { marketValue: market.value, marketSourceUrl: market.url, marketLabel: market.label } : {};
		const config = defaultConfigFor(item, { ...suggested, ...(values[key] || {}) });
		const unitValue = number(config.unitValue);
		const currentValue = depreciationValue(unitValue, config.annualDepreciationPercent, item.entryDate, new Date(), config.residualPercent);
		if (!groups.has(key)) groups.set(key, { key, model: item.model, type: item.type, technology: item.technology, quantity: 0, configuredValue: 0, currentValue: 0, items: [], config: { ...config } });
		const group = groups.get(key);
		group.quantity += 1;
		group.configuredValue += unitValue;
		if (currentValue !== null) group.currentValue += currentValue;
		group.items.push({ ...item, unitValue, currentValue, valueSource: values[key]?.unitValue ? "CUSTOM" : unitValue ? `DEFAULT_${item.technology}` : "UNCONFIGURED" });
	}
	const byLocation = (field) => Object.values(items.reduce((acc, item) => {
		const name = item[field] || "Nao informada";
		const market = marketSuggestion(item.model);
		const suggested = market ? { marketValue: market.value, marketSourceUrl: market.url, marketLabel: market.label } : {};
		const config = defaultConfigFor(item, { ...suggested, ...(values[keyFor(item.model)] || {}) });
		acc[name] ||= { name, quantity: 0, configuredValue: 0, currentValue: 0 };
		acc[name].quantity += 1;
		acc[name].configuredValue += number(config.unitValue);
		const currentValue = depreciationValue(config.unitValue, config.annualDepreciationPercent, item.entryDate, new Date(), config.residualPercent);
		if (currentValue !== null) acc[name].currentValue += currentValue;
		return acc;
	}, {})).sort((a, b) => b.currentValue - a.currentValue || b.quantity - a.quantity);
	const summarize = (field) => Object.values(items.reduce((acc, item) => {
		const name = item[field] || "Nao informado";
		const config = defaultConfigFor(item, values[keyFor(item.model)] || {});
		acc[name] ||= { name, quantity: 0, configuredValue: 0, currentValue: 0 };
		acc[name].quantity += 1;
		acc[name].configuredValue += number(config.unitValue);
		const currentValue = depreciationValue(config.unitValue, config.annualDepreciationPercent, item.entryDate, new Date(), config.residualPercent);
		if (currentValue !== null) acc[name].currentValue += currentValue;
		return acc;
	}, {})).sort((a, b) => b.quantity - a.quantity);
	return {
		groups: [...groups.values()].sort((a, b) => b.quantity - a.quantity),
		regionals: byLocation("regional"),
		cities: byLocation("city"),
		categories: summarize("type"),
		technologies: summarize("technology"),
	};
}

function rebuildSnapshot(snapshot, values) {
	const rawItems = (snapshot?.groups || []).flatMap((group) => group.items || []);
	const items = rawItems.map(normalizeNetworkItem).filter(Boolean);
	return {
		...snapshot,
		...aggregate(items, values),
		schemaVersion: SNAPSHOT_SCHEMA_VERSION,
		totalItems: items.filter((item) => item.eligible).length,
		totalSourceItems: items.length,
		excludedItems: items.filter((item) => item.type === "INSUMO").length,
	};
}

async function saveSnapshot(data) {
	await documents.upsertDocument({ path: SNAPSHOT_PATH, collectionPath: "equipment_inventory", documentId: "snapshot", parentPath: null, data }, { audit: false, broadcast: false });
}

async function runSync() {
	status = { state: "RUNNING", startedAt: new Date().toISOString(), processed: 0 };
	const clients = await openClients();
	const failures = [];
	const itemLists = await mapLimit(clients, 4, async (client) => {
		try { return await fetchClientProducts(client); }
		catch (error) { failures.push({ clientId: client.clientId, error: error.message }); return []; }
		finally { status.processed += 1; status.totalClients = clients.length; }
	});
	const values = await loadValues();
	const items = itemLists.map(normalizeNetworkItem);
	const sourceTotalItems = items.length;
	const aggregated = aggregate(items, values);
	const snapshot = { ...aggregated, schemaVersion: SNAPSHOT_SCHEMA_VERSION, totalItems: items.filter((item) => item.eligible).length, totalSourceItems: sourceTotalItems, excludedItems: items.filter((item) => item.type === "INSUMO").length, totalClients: clients.length, failures: failures.slice(0, 100), updatedAt: new Date().toISOString() };
	await saveSnapshot(snapshot);
	status = { state: "COMPLETE", ...snapshot, groups: undefined, regionals: undefined, cities: undefined };
	return snapshot;
}

const clientServiceKey = (item) => `${text(item?.clientId, item?.clientCode)}:${text(item?.serviceId, "client")}`;

async function runIncrementalSync() {
	const row = await documents.getDocument(SNAPSHOT_PATH);
	if (!row?.data?.groups?.length) return null;
	const clients = await openClients();
	const activeKeys = new Set(clients.map(clientServiceKey));
	const existingItems = row.data.groups.flatMap((group) => group.items || []);
	const retainedItems = existingItems.filter((item) => activeKeys.has(clientServiceKey(item)));
	if (existingItems.length && retainedItems.length < existingItems.length * 0.7) {
		throw new Error(`Atualizacao incremental bloqueada: apenas ${retainedItems.length} de ${existingItems.length} itens mantidos.`);
	}
	const existingKeys = new Set(retainedItems.map(clientServiceKey));
	const pendingClients = clients.filter((client) => !existingKeys.has(clientServiceKey(client)));
	const newClients = process.env.EQUIPMENT_INVENTORY_INCREMENTAL_FETCH_ENABLED === "true" ? pendingClients.slice(0, 50) : [];
	const additions = newClients.length ? await mapLimit(newClients, 4, async (client) => {
		try { return await fetchClientProducts(client); }
		catch (_error) { return []; }
	}) : [];
	const items = [...retainedItems, ...additions].map(normalizeNetworkItem);
	const values = await loadValues();
	const snapshot = {
		...row.data,
		...aggregate(items, values),
		schemaVersion: SNAPSHOT_SCHEMA_VERSION,
		totalItems: items.filter((item) => item.eligible).length,
		totalSourceItems: items.length,
		excludedItems: items.filter((item) => item.type === "INSUMO").length,
		totalClients: clients.length,
		updatedAt: new Date().toISOString(),
		incremental: { addedClients: newClients.length, pendingClients: Math.max(pendingClients.length - newClients.length, 0), removedItems: existingItems.length - retainedItems.length, externalFetchEnabled: process.env.EQUIPMENT_INVENTORY_INCREMENTAL_FETCH_ENABLED === "true", finishedAt: new Date().toISOString() },
	};
	await saveSnapshot(snapshot);
	return snapshot;
}

function startIncrementalSync() {
	if (!incrementalRunning) incrementalRunning = runIncrementalSync().catch((error) => {
		console.error("[equipmentInventory] Falha na atualizacao incremental:", error?.message || error);
	}).finally(() => { incrementalRunning = null; });
	return incrementalRunning;
}

function startWorker() {
	if (process.env.EQUIPMENT_INVENTORY_WORKER_ENABLED !== "true" || workerTimer) return;
	void startIncrementalSync();
	workerTimer = setInterval(() => void startIncrementalSync(), 10 * 60 * 1000);
	workerTimer.unref?.();
}

function stopWorker() {
	if (workerTimer) clearInterval(workerTimer);
	workerTimer = null;
}

function startSync() {
	if (!running) running = runSync().catch((error) => { status = { state: "FAILED", error: error.message, finishedAt: new Date().toISOString() }; }).finally(() => { running = null; });
	return status;
}

function filterDashboard(snapshot, query = {}) {
	const search = String(query.search || "").trim().toLowerCase();
	const category = String(query.category || "").trim().toUpperCase();
	const technology = String(query.technology || "").trim().toUpperCase();
	const regional = String(query.regional || "").trim().toLowerCase();
	const city = String(query.city || "").trim().toLowerCase();
	const includeComplementary = String(query.includeComplementary || "false") === "true";
	const page = Math.max(Number.parseInt(query.page, 10) || 1, 1);
	const pageSize = Math.min(Math.max(Number.parseInt(query.pageSize, 10) || 12, 6), 100);
	const filteredGroups = (snapshot.groups || []).map((group) => {
		const items = (group.items || []).filter((item) =>
			(includeComplementary || item.eligible) &&
			(!regional || String(item.regional || "").toLowerCase() === regional) &&
			(!city || String(item.city || "").toLowerCase() === city));
		if (!items.length || (category && group.type !== category) || (technology && group.technology !== technology)) return null;
		if (search && !`${group.model} ${group.type} ${group.technology}`.toLowerCase().includes(search)) return null;
		return {
			...group,
			items,
			quantity: items.length,
			configuredValue: items.reduce((sum, item) => sum + number(item.unitValue), 0),
			currentValue: items.reduce((sum, item) => sum + number(item.currentValue), 0),
		};
	}).filter(Boolean);
	const allItems = filteredGroups.flatMap((group) => group.items);
	const summary = aggregate(allItems, Object.fromEntries(filteredGroups.map((group) => [group.key, group.config || {}])));
	return {
		...snapshot,
		groups: filteredGroups.slice((page - 1) * pageSize, page * pageSize),
		categories: summary.categories,
		technologies: summary.technologies,
		regionals: summary.regionals,
		cities: summary.cities,
		filteredItems: allItems.length,
		filteredConfiguredValue: filteredGroups.reduce((sum, group) => sum + group.configuredValue, 0),
		filteredCurrentValue: filteredGroups.reduce((sum, group) => sum + group.currentValue, 0),
		pagination: { page, pageSize, totalGroups: filteredGroups.length, totalPages: Math.max(Math.ceil(filteredGroups.length / pageSize), 1) },
	};
}

async function dashboard(query = {}) {
	const row = await documents.getDocument(SNAPSHOT_PATH);
	let snapshot = row?.data || { groups: [], regionals: [], cities: [], categories: [], technologies: [], totalItems: 0 };
	const values = await loadValues();
	if (snapshot.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
		snapshot = rebuildSnapshot(snapshot, values);
		await saveSnapshot(snapshot);
	}
	await reconcilePatrimonialEvents(values);
	const pendingSnapshot = await removeRecoveredStoreAssets(snapshot);
	return { ...filterDashboard(pendingSnapshot, query), recovered: await recoveredSummary(), sync: status };
}

async function saveValue(key, input, user) {
	const data = {
		unitValue: Math.max(number(input.unitValue), 0),
		annualDepreciationPercent: Math.min(Math.max(number(input.annualDepreciationPercent), 0), 100),
		residualPercent: Math.min(Math.max(number(input.residualPercent), 0), 100),
		marketValue: Math.max(number(input.marketValue), 0),
		marketSourceUrl: text(input.marketSourceUrl),
		marketLabel: text(input.marketLabel),
		effectiveFrom: input.effectiveFrom || new Date().toISOString(),
		updatedAt: new Date().toISOString(), updatedBy: user?.email || user?.uid || "sistema",
	};
	const client = await db.connect();
	try {
		await client.query("begin");
		const previous = await client.query("select to_jsonb(v) as data from patrimonial_model_values v where source_key=$1 for update", [key]);
		await client.query(`
			insert into patrimonial_model_values
				(source_key, unit_value, annual_depreciation_percent, residual_percent, market_value,
				 market_source_url, market_label, effective_from, updated_at, updated_by)
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
			on conflict (source_key) do update set
				unit_value=excluded.unit_value,
				annual_depreciation_percent=excluded.annual_depreciation_percent,
				residual_percent=excluded.residual_percent,
				market_value=excluded.market_value,
				market_source_url=excluded.market_source_url,
				market_label=excluded.market_label,
				effective_from=excluded.effective_from,
				updated_at=excluded.updated_at,
				updated_by=excluded.updated_by
		`, [key, data.unitValue, data.annualDepreciationPercent, data.residualPercent, data.marketValue, data.marketSourceUrl, data.marketLabel, data.effectiveFrom, data.updatedAt, data.updatedBy]);
		await client.query(`
			insert into patrimonial_value_history
				(source_key, previous_value, current_value, effective_from, changed_by, reason)
			values ($1,$2::jsonb,$3::jsonb,$4,$5,$6)
		`, [key, JSON.stringify(previous.rows[0]?.data || {}), JSON.stringify(data), data.effectiveFrom, data.updatedBy, text(input.reason)]);
		await client.query("commit");
	} catch (error) {
		await client.query("rollback").catch(() => {});
		throw error;
	} finally {
		client.release();
	}
	await documents.upsertDocument({ path: `${VALUES_COLLECTION}/${key}`, collectionPath: VALUES_COLLECTION, documentId: key, parentPath: null, data });
	const snapshotRow = await documents.getDocument(SNAPSHOT_PATH);
	if (snapshotRow?.data) await saveSnapshot(rebuildSnapshot(snapshotRow.data, await loadValues()));
	return data;
}

function marketSuggestion(model) {
	return MARKET_REFERENCE.pattern.test(model || "") ? MARKET_REFERENCE : null;
}

module.exports = { dashboard, marketSuggestion, saveValue, startIncrementalSync, startSync, startWorker, stopWorker, status: () => status, __testables: { aggregate, arrayFrom, assetIdentity, classifyCategory, classifyTechnology, depreciationValue, filterDashboard, normalizeNetworkItem, normalizeProduct, rebuildSnapshot } };
