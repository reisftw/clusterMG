const crypto = require("node:crypto");
const db = require("../db");
const documents = require("../documents");
const { requestHubsoft } = require("../hubsoftSyncProfiles");
const { regionForCity } = require("./equipmentInventoryRegions");

const SNAPSHOT_PATH = "equipment_inventory/snapshot";
const VALUES_COLLECTION = "equipment_inventory_values";
const MARKET_REFERENCE = {
	pattern: /THINK.*AC.*2P|ONU THINK AC 2P/i,
	value: 229.9,
	url: "https://lista.mercadolivre.com.br/onu-wifi",
	label: "Referencia de mercado para ONU Wi-Fi Think AC1200",
};

let running = null;
let status = { state: "NEVER_RUN" };

const text = (...values) => values.find((value) => String(value || "").trim()) || "";
const number = (value) => Number(String(value ?? "").replace(",", ".")) || 0;
const keyFor = (value) => crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 20);

function arrayFrom(payload) {
	if (Array.isArray(payload)) return payload;
	for (const candidate of [payload?.produtos, payload?.produtos?.data, payload?.data, payload?.items]) {
		if (Array.isArray(candidate)) return candidate;
	}
	return [];
}

function depreciationValue(unitValue, annualPercent, entryDate, now = new Date()) {
	const value = Math.max(number(unitValue), 0);
	const rate = Math.min(Math.max(number(annualPercent), 0), 100) / 100;
	const entered = entryDate ? new Date(entryDate) : null;
	if (!entered || Number.isNaN(entered.getTime()) || !rate) return value;
	const years = Math.max(now.getTime() - entered.getTime(), 0) / (365.25 * 86400000);
	return Math.max(value * (1 - rate * years), 0);
}

function normalizeProduct(raw, context) {
	const item = raw?.produto_item || raw?.item || raw;
	const product = raw?.produto || raw?.product || raw;
	const model = text(product?.display, product?.descricao, product?.nome, typeof raw?.produto === "string" ? raw.produto : "", raw?.display, raw?.descricao, "Equipamento sem modelo");
	const entryDate = text(raw?.data_entrada, raw?.created_at, raw?.data_cadastro, item?.data_entrada, item?.created_at, context.orderOpenedAt) || null;
	return {
		id: keyFor(`${context.clientId}:${context.serviceId}:${text(item?.id, item?.id_produto_item, item?.mac, item?.serial, model)}`),
		model,
		type: text(product?.tipo?.nome, product?.categoria?.nome, raw?.categoria, raw?.tipo, model.split(" - ")[0]),
		mac: text(item?.mac, item?.mac_address, item?.endereco_mac),
		serial: text(item?.serial, item?.numero_serie, item?.identificador_proprio),
		entryDate,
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
	return Object.fromEntries(rows.map((row) => [row.documentId, row.data || {}]));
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
		const config = values[key] || (market ? { marketValue: market.value, marketSourceUrl: market.url, marketLabel: market.label } : {});
		const unitValue = number(config.unitValue);
		const currentValue = depreciationValue(unitValue, config.annualDepreciationPercent, item.entryDate);
		if (!groups.has(key)) groups.set(key, { key, model: item.model, type: item.type, quantity: 0, configuredValue: 0, currentValue: 0, items: [], config: { ...config } });
		const group = groups.get(key);
		group.quantity += 1;
		group.configuredValue += unitValue;
		group.currentValue += currentValue;
		group.items.push({ ...item, unitValue, currentValue });
	}
	const byLocation = (field) => Object.values(items.reduce((acc, item) => {
		const name = item[field] || "Nao informada";
		const market = marketSuggestion(item.model);
		const config = values[keyFor(item.model)] || (market ? { marketValue: market.value, marketSourceUrl: market.url, marketLabel: market.label } : {});
		acc[name] ||= { name, quantity: 0, configuredValue: 0, currentValue: 0 };
		acc[name].quantity += 1;
		acc[name].configuredValue += number(config.unitValue);
		acc[name].currentValue += depreciationValue(config.unitValue, config.annualDepreciationPercent, item.entryDate);
		return acc;
	}, {})).sort((a, b) => b.currentValue - a.currentValue || b.quantity - a.quantity);
	return { groups: [...groups.values()].sort((a, b) => b.quantity - a.quantity), regionals: byLocation("regional"), cities: byLocation("city") };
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
	const aggregated = aggregate(itemLists, values);
	const snapshot = { ...aggregated, totalItems: itemLists.length, totalClients: clients.length, failures: failures.slice(0, 100), updatedAt: new Date().toISOString() };
	await saveSnapshot(snapshot);
	status = { state: "COMPLETE", ...snapshot, groups: undefined, regionals: undefined, cities: undefined };
	return snapshot;
}

function startSync() {
	if (!running) running = runSync().catch((error) => { status = { state: "FAILED", error: error.message, finishedAt: new Date().toISOString() }; }).finally(() => { running = null; });
	return status;
}

async function dashboard() {
	const row = await documents.getDocument(SNAPSHOT_PATH);
	return { ...(row?.data || { groups: [], regionals: [], cities: [], totalItems: 0 }), sync: status };
}

async function saveValue(key, input, user) {
	const data = {
		unitValue: Math.max(number(input.unitValue), 0),
		annualDepreciationPercent: Math.min(Math.max(number(input.annualDepreciationPercent), 0), 100),
		marketValue: Math.max(number(input.marketValue), 0),
		marketSourceUrl: text(input.marketSourceUrl),
		marketLabel: text(input.marketLabel),
		updatedAt: new Date().toISOString(), updatedBy: user?.email || user?.uid || "sistema",
	};
	await documents.upsertDocument({ path: `${VALUES_COLLECTION}/${key}`, collectionPath: VALUES_COLLECTION, documentId: key, parentPath: null, data });
	return data;
}

function marketSuggestion(model) {
	return MARKET_REFERENCE.pattern.test(model || "") ? MARKET_REFERENCE : null;
}

module.exports = { dashboard, marketSuggestion, saveValue, startSync, status: () => status, __testables: { aggregate, arrayFrom, depreciationValue, normalizeProduct } };
