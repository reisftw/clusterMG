const db = require("../db");
const { requestHubsoft } = require("../hubsoftSyncProfiles");

const text = (...values) => String(values.find((value) => String(value || "").trim()) || "").trim();
function stripParenthetical(value) {
	let depth = 0;
	let result = "";
	for (const character of value) {
		if (character === "(") depth += 1;
		else if (character === ")" && depth > 0) depth -= 1;
		else if (depth === 0) result += character;
	}
	return result;
}

const normalize = (value) => stripParenthetical(String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase())
	.replace(/\bS\d+[.]\d+[.]\d+(?:[.]\d+)?\b/g, " ").replace(/[^A-Z0-9]+/g, " ").trim();

function networkCategory(value) {
	const source = normalize(value);
	if (/\bONT\b/.test(source)) return "ONT";
	if (/\bONU\b/.test(source)) return "ONU";
	if (/\b(ROTEADOR|ROUTER)\b/.test(source)) return "ROTEADOR";
	return "";
}

function movementEventType(movement = {}) {
	const prefix = normalize(movement.movimento_estoque?.tipo_movimento_estoque?.prefixo || movement.movimento_estoque?.vinculo_destino);
	const destinationType = normalize(movement.movimento_estoque?.tipo_vinculo_destino_display || movement.movimento_estoque?.vinculo_destino);
	if (destinationType.includes("LOCAL DE ESTOQUE") || prefix.includes("RETORNO ESTOQUE")) return "RECOVERED_STORE";
	if (prefix === "RETIRADA" || destinationType.includes("USUARIO")) return "RECOVERED_TECHNICIAN";
	return "";
}

function parseQuantity(value) {
	const numeric = Number(String(value || "1").replace(",", ".").match(/[\d.]+/)?.[0]);
	return Number.isFinite(numeric) && numeric > 0 ? numeric : 1;
}

function dateOnly(value = new Date()) {
	return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

function hubsoftDateTime(value) {
	const source = text(value);
	if (!source || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(source)) return source;
	const br = source.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?$/);
	if (br) return `${br[3]}-${br[2]}-${br[1]}T${br[4] || "00:00:00"}-03:00`;
	return source.replace(" ", "T") + "-03:00";
}

function normalizeMovement(payload = {}) {
	const movement = payload.movimento_estoque || {};
	const origin = movement.origem || {};
	const destination = movement.destino || {};
	const client = origin?.cliente || origin?.models?.cliente || destination?.cliente || destination?.models?.cliente || {};
	const service = origin?.servico || destination?.servico || {};
	const products = Array.isArray(payload.produtos?.lista) ? payload.produtos.lista : [];
	return {
		movementId: Number(movement.id_movimento_estoque),
		movementCode: text(movement.codigo_movimento),
		clientId: text(client.id_cliente),
		clientCode: text(client.codigo_cliente),
		clientName: text(client.nome_razaosocial, client.display),
		serviceId: text(origin.id_cliente_servico, destination.id_cliente_servico),
		serviceOrderId: text(movement.id_ordem_servico),
		movementType: text(movement.tipo_display, movement.tipo),
		movementPrefix: text(movement.tipo_movimento_estoque?.prefixo),
		sourceType: text(movement.tipo_vinculo_origem_display, movement.vinculo_origem),
		sourceLabel: text(movement.vinculo_origem_display, origin.display, typeof origin === "string" ? origin : ""),
		destinationType: text(movement.tipo_vinculo_destino_display, movement.vinculo_destino),
		destinationLabel: text(movement.vinculo_destino_display, destination.name, typeof destination === "string" ? destination : ""),
		technicianName: text(movement.usuario_cadastro?.name, movement.vinculo_destino_display),
		occurredAt: hubsoftDateTime(text(movement.data_movimento, movement.data_cadastro)),
		platform: text(movement.plataforma),
		eventType: movementEventType(payload),
		serviceLabel: text(service.descricao, service.display, typeof service === "string" ? service : ""),
		products: products.map((product) => ({
			movementProductId: Number(product.id_movimento_estoque_produto), productId: text(product.id_produto),
			productName: text(product.produto, product.imagem_label), quantity: parseQuantity(product.quantidade),
			networkAsset: Boolean(networkCategory(product.produto)), raw: product,
		})),
		raw: payload,
	};
}

async function findAsset(movement, product, client = db) {
	if (!product.networkAsset) return null;
	const result = await client.query(`select asset_identity,model_name,category from patrimonial_assets
		where status <> 'STALE' and eligible=true
		  and (client_id=$1 or client_code=$2)
		  and ($3='' or service_id=$3)
		order by last_seen_at desc`, [movement.clientId, movement.clientCode, movement.serviceId]);
	const productName = normalize(product.productName);
	const category = networkCategory(product.productName);
	const exact = result.rows.filter((row) => normalize(row.model_name) === productName);
	if (exact.length === 1) return exact[0];
	const sameCategory = result.rows.filter((row) => row.category === category);
	return sameCategory.length === 1 ? sameCategory[0] : null;
}

function reconciliationStatus(matched, unresolved) {
	if (unresolved) return matched ? "PARTIAL" : "UNRESOLVED";
	return matched ? "MATCHED" : "NO_NETWORK_ASSET";
}

async function persistMovementProduct(client, movement, product) {
	const asset = await findAsset(movement, product, client);
	let productStatus = "UNRESOLVED";
	if (!product.networkAsset) productStatus = "IGNORED_NON_NETWORK";
	else if (asset) productStatus = "MATCHED";
	await client.query(`insert into patrimonial_hubsoft_movement_products(movement_id,movement_product_id,product_id,product_name,
		quantity,asset_identity,network_asset,reconciliation_status,raw_payload,updated_at)
		values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,now()) on conflict(movement_id,movement_product_id) do update set
		product_name=excluded.product_name,quantity=excluded.quantity,asset_identity=excluded.asset_identity,
		network_asset=excluded.network_asset,reconciliation_status=excluded.reconciliation_status,raw_payload=excluded.raw_payload,updated_at=now()`,
		[movement.movementId,product.movementProductId,product.productId,product.productName,product.quantity,asset?.asset_identity || null,
		 product.networkAsset,productStatus,JSON.stringify(product.raw)]);
	if (!asset) return { matched: 0, unresolved: product.networkAsset ? 1 : 0 };

	const current = await client.query("select * from patrimonial_assets where asset_identity=$1 for update", [asset.asset_identity]);
	const row = current.rows[0];
	const physicalStatus = movement.eventType === "RECOVERED_STORE" ? "WAREHOUSE" : "TECHNICIAN_BAG";
	await client.query(`insert into patrimonial_asset_events(event_key,asset_identity,event_type,source_type,source_id,occurred_at,
		reference_value,depreciated_value,valuation_snapshot,payload,created_by) values($1,$2,$3,'HUBSOFT_MOVEMENT',$4,$5,$6,$7,$8::jsonb,$9::jsonb,'hubsoft')
		on conflict(event_key) do nothing`, [`hubsoft-movement:${movement.movementId}:${product.movementProductId}`,asset.asset_identity,
		movement.eventType,movement.serviceOrderId || String(movement.movementId),movement.occurredAt,row.reference_value,row.current_value,
		JSON.stringify(row.valuation_snapshot || {}),JSON.stringify({movementId:movement.movementId,serviceOrderId:movement.serviceOrderId,
		technician:movement.technicianName,destination:movement.destinationLabel,product:product.productName,quantity:product.quantity})]);
	await client.query(`update patrimonial_assets set status=$2,physical_status=$3,recovered_at=$4,
		service_order_id=coalesce(nullif($5,''),service_order_id),updated_at=now() where asset_identity=$1`,
		[asset.asset_identity,movement.eventType,physicalStatus,movement.occurredAt,movement.serviceOrderId]);
	return { matched: 1, unresolved: 0 };
}

async function persistMovement(movement) {
	if (!movement.movementId || !movement.clientId || !movement.occurredAt || !movement.eventType) return { matched: 0, unresolved: 0, ignored: true };
	const client = await db.connect();
	let matched = 0;
	let unresolved = 0;
	try {
		await client.query("begin");
		await client.query(`insert into patrimonial_hubsoft_movements(movement_id,movement_code,client_id,client_code,client_name,service_id,
			service_order_id,movement_type,movement_prefix,source_type,source_label,destination_type,destination_label,technician_name,
			occurred_at,platform,reconciliation_status,raw_payload,fetched_at,updated_at)
			values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'PENDING',$17::jsonb,now(),now())
			on conflict(movement_id) do update set service_order_id=excluded.service_order_id,destination_label=excluded.destination_label,
			technician_name=excluded.technician_name,raw_payload=excluded.raw_payload,fetched_at=now(),updated_at=now()`,
			[movement.movementId,movement.movementCode,movement.clientId,movement.clientCode,movement.clientName,movement.serviceId,
			 movement.serviceOrderId,movement.movementType,movement.movementPrefix,movement.sourceType,movement.sourceLabel,
			 movement.destinationType,movement.destinationLabel,movement.technicianName,movement.occurredAt,movement.platform,JSON.stringify(movement.raw)]);
		for (const product of movement.products) {
			const result = await persistMovementProduct(client, movement, product);
			matched += result.matched;
			unresolved += result.unresolved;
		}
		await client.query("update patrimonial_hubsoft_movements set reconciliation_status=$2,updated_at=now() where movement_id=$1",
			[movement.movementId, reconciliationStatus(matched, unresolved)]);
		await client.query("commit");
		return { matched, unresolved, ignored: false };
	} catch (error) {
		await client.query("rollback").catch(() => {});
		throw error;
	} finally { client.release(); }
}

async function fetchPages(path, body, resultKey) {
	const rows = [];
	for (let page = 1; ; page += 1) {
		const payload = await requestHubsoft(path, { method: "POST", body: { ...body, porPagina: 100, page } });
		const result = payload?.[resultKey] || {};
		rows.push(...(result.data || []));
		if (page >= Number(result.last_page || 1)) break;
	}
	return rows;
}

async function fetchMovementDates(clientId, startDate, endDate) {
	return fetchPages("/api/v1/estoque/movimento_estoque/index", {
		cliente: { id_cliente: Number(clientId) || clientId }, tipo_data: "data_movimento", order_by: "data_movimento",
		order_by_key: "DESC", data_inicio: `${startDate} 00:00:00`, data_fim: `${endDate} 23:59:59`, data_movimento: null,
		busca_cliente: "nome_razaosocial",
	}, "movimentos_estoque");
}

async function syncClientMovementHistory({ clientId, startDate, endDate } = {}) {
	if (!clientId) return { movements: 0, matched: 0, unresolved: 0 };
	const end = endDate || dateOnly();
	const start = startDate || `${end.slice(0, 4)}-01-01`;
	const dates = await fetchMovementDates(clientId, start, end);
	let movements = 0; let matched = 0; let unresolved = 0;
	const processed = new Set();
	for (const date of dates) {
		const summaries = await fetchPages("/api/v1/estoque/movimento_estoque/detalhes", {
			cliente: { id_cliente: Number(clientId) || clientId }, tipo_data: "data_movimento", order_by: "data_movimento",
			order_by_key: "DESC", data_inicio: `${start} 00:00:00`, data_fim: `${end} 23:59:59`, data_movimento: date.data_movimento,
			busca_cliente: "nome_razaosocial",
		}, "movimentos");
		for (const summary of summaries) {
			const movementId = summary?.id || summary?.id_movimento_estoque;
			const prefix = String(summary.tipo_prefixo || summary.prefixo || "").toLowerCase();
			if (!movementId || processed.has(String(movementId)) || !["retirada","retorno_estoque","devolucao_comodato","entrada"].includes(prefix)) continue;
			processed.add(String(movementId));
			const details = await requestHubsoft(`/api/v1/estoque/movimento_estoque/${encodeURIComponent(movementId)}`);
			const movement = normalizeMovement(details);
			if (String(movement.clientId) !== String(clientId)) continue;
			const result = await persistMovement(movement);
			if (!result.ignored) movements += 1;
			matched += result.matched;
			unresolved += result.unresolved;
		}
	}
	return { movements, matched, unresolved };
}

async function listClientMovements(identifier) {
	const result = await db.query(`select movement_id,movement_code,client_id,client_code,client_name,service_id,service_order_id,
		movement_type,movement_prefix,source_type,source_label,destination_type,destination_label,technician_name,occurred_at,
		platform,reconciliation_status,
		coalesce((select jsonb_agg(jsonb_build_object('name',p.product_name,'quantity',p.quantity,'networkAsset',p.network_asset,
			'status',p.reconciliation_status) order by p.movement_product_id)
			from patrimonial_hubsoft_movement_products p where p.movement_id=patrimonial_hubsoft_movements.movement_id),'[]'::jsonb) products
		from patrimonial_hubsoft_movements
		where client_id=$1 or client_code=$1 order by occurred_at desc`, [String(identifier)]);
	return result.rows;
}

module.exports = { listClientMovements, normalizeMovement, syncClientMovementHistory, __testables: { fetchPages, hubsoftDateTime, movementEventType, networkCategory, normalizeMovement, parseQuantity } };
