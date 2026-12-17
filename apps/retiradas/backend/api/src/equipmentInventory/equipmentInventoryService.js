const crypto = require("node:crypto");
const db = require("../db");
const documents = require("../documents");
const { findOpenOrderByClientCode, requestHubsoft } = require("../hubsoftSyncProfiles");
const { broadcastRealtime } = require("../realtime");
const { regionForCity } = require("./equipmentInventoryRegions");
const hubsoftMovements = require("./hubsoftMovementReconciliation");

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
const SYNC_LOCK_NAME = "retiradas_equipment_inventory_sync";
const READ_CACHE_TTL_MS = 60000;
const MARKET_REFERENCE = {
	pattern: /THINK.*AC.*2P|ONU THINK AC 2P/i,
	value: 229.9,
	url: "https://lista.mercadolivre.com.br/onu-wifi",
	label: "Referencia de mercado para ONU Wi-Fi Think AC1200",
};
const MONTH_NUMBERS = new Map([
	["Janeiro", 1], ["Fevereiro", 2], ["Marco", 3], ["Março", 3], ["Abril", 4],
	["Maio", 5], ["Junho", 6], ["Julho", 7], ["Agosto", 8], ["Setembro", 9],
	["Outubro", 10], ["Novembro", 11], ["Dezembro", 12],
]);

let running = null;
let status = { state: "NEVER_RUN" };
let eventsReconciledAt = 0;
let incrementalRunning = null;
let workerTimer = null;
let dashboardBaseCache = null;
let dashboardBasePromise = null;
const dashboardResultCache = new Map();
const dashboardResultPromises = new Map();
let analyticsCache = null;
let analyticsPromise = null;

const text = (...values) => values.find((value) => String(value || "").trim()) || "";
const number = (value) => Number(String(value ?? "").replace(",", ".")) || 0;
const keyFor = (value) => crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 20);
const normalizedAsset = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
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
const normalizedAlias = (value) => stripParenthetical(String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase())
	.replace(/\bS\d+[.]\d+[.]\d+(?:[.]\d+)?\b/g, " ").replace(/[^A-Z0-9]+/g, " ").trim();
const assetIdentity = (item) => {
	const identifier = normalizedAsset(item?.mac || item?.serial);
	if (identifier) return `asset:${identifier}:${text(item?.serviceId, item?.contractId, "unknown")}`;
	return item?.id ? `source:${normalizedAsset(item.id)}:${text(item?.serviceId, item?.contractId, "unknown")}` : "";
};

function arrayFrom(payload) {
	if (Array.isArray(payload)) return payload;
	for (const candidate of [payload?.produtos?.data, payload?.produtos, payload?.data, payload?.items]) {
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

const TECHNICAL_MODEL_RULES = require("./modelRules");
const MANUFACTURER_RULES = [
	[/\b(HUAWEI|EG\d|HG8\d|HS8\d)\b/i, "HUAWEI"], [/\b(INTELBRAS|IWR|RF301|RF1200|RG1200|GF1200|W5[- ])\b/i, "INTELBRAS"],
	[/\b(TP[- ]?LINK|TL[- ]WR|ARCHER|EC220|EC225|XX230|XX530)\b/i, "TP-LINK"], [/\b(ZTE|H198A|H199A|H3601|F6600P|F6201B|F670|F680)\b/i, "ZTE"],
	[/\b(FIBERHOME|HG614|HG624|AN5506)\b/i, "FIBERHOME"], [/\b(THINK|FD604)\b/i, "THINK"], [/\b(UBIQUITI|UNIFI|UAP[- ])\b/i, "UBIQUITI"],
];

function technicalProfile(value) {
	const source = String(value || "");
	const rule = TECHNICAL_MODEL_RULES.find((candidate) => candidate.pattern.test(source));
	const manufacturer = MANUFACTURER_RULES.find(([pattern]) => pattern.test(source))?.[1] || "";
	const optical = /\b(XPON)\b/i.test(source) ? "XPON" : /\b(EPON)\b/i.test(source) ? "EPON" : /\b(GPON|ONT|ONU|EG\d|HG\d|HS\d|F6\d|AN5506|FD604)\b/i.test(source) ? "GPON" : "";
	return {
		manufacturer,
		...(rule ? { technology: rule.technology, wifiStandard: rule.wifi, ethernetCapacity: rule.ethernet,
			classificationConfidence: "CATALOG", classificationEvidence: `Catalogo tecnico homologado: ${source.match(rule.pattern)?.[0] || "modelo identificado"}` } : {}),
		opticalTechnology: optical,
	};
}

function normalizeNetworkItem(item) {
	const category = classifyCategory(`${item?.type || ""} ${item?.model || ""}`);
	const profile = technicalProfile(`${item?.type || ""} ${item?.model || ""}`);
	const technology = profile.technology || classifyTechnology(`${item?.type || ""} ${item?.model || ""}`);
	const opticalCategory = profile.opticalTechnology && category === "NAO_IDENTIFICADO" ? "ONT" : category;
	return {
		...item,
		type: opticalCategory,
		technology,
		eligible: PRIMARY_CATEGORIES.has(opticalCategory),
		manufacturer: profile.manufacturer || item?.manufacturer || "",
		wifiStandard: profile.wifiStandard || item?.wifiStandard || "",
		ethernetCapacity: profile.ethernetCapacity || item?.ethernetCapacity || "",
		opticalTechnology: profile.opticalTechnology || item?.opticalTechnology || "",
		classificationConfidence: profile.classificationConfidence || (opticalCategory === "NAO_IDENTIFICADO" || technology === "NAO_IDENTIFICADO" ? "LOW" : "RULE"),
		classificationEvidence: profile.classificationEvidence || item?.classificationEvidence || "",
	};
}

function defaultConfigFor(item, stored = {}, values = {}) {
	const categoryPolicy = values[`category:${item.type}`] || {};
	const technologyPolicy = values[`technology:${item.technology}`] || {};
	const effective = { ...categoryPolicy, ...technologyPolicy, ...stored };
	const defaultValue = DEFAULT_VALUES[item.technology] || 0;
	const policy = DEFAULT_POLICIES[item.technology] || DEFAULT_POLICIES[item.type] || {};
	return {
		unitValue: number(effective.unitValue) > 0 ? number(effective.unitValue) : defaultValue,
		annualDepreciationPercent: effective.annualDepreciationPercent === undefined ? number(policy.annualPercent) : number(effective.annualDepreciationPercent),
		residualPercent: effective.residualPercent === undefined ? number(policy.residualPercent) : number(effective.residualPercent),
		marketValue: number(effective.marketValue),
		marketSourceUrl: text(effective.marketSourceUrl),
		marketLabel: text(effective.marketLabel),
		...(effective.updatedAt ? { updatedAt: effective.updatedAt, updatedBy: effective.updatedBy } : {}),
	};
}

function effectiveItem(item, values = {}) {
	const alias = values[`alias:${normalizedAlias(item.model)}`];
	const catalogKey = alias?.modelKey || keyFor(item.model);
	const stored = values[catalogKey] || {};
	const category = text(stored.manualCategory, item.type).toUpperCase();
	const technology = text(stored.manualTechnology, item.technology).toUpperCase();
	const categoryOption = values[`category:${category}`] || {};
	return {
		...item,
		catalogKey,
		type: category,
		technology,
		eligible: stored.eligibility === undefined
			? (categoryOption.eligibility === undefined ? PRIMARY_CATEGORIES.has(category) : Boolean(categoryOption.eligibility))
			: Boolean(stored.eligibility),
		manufacturer: text(stored.manufacturer, item.manufacturer),
		normalizedModel: text(stored.normalizedModel, item.normalizedModel, item.model),
		wifiStandard: text(stored.wifiStandard),
		ethernetCapacity: text(stored.ethernetCapacity),
		opticalTechnology: text(stored.opticalTechnology),
		classificationConfidence: text(stored.classificationConfidence, item.classificationConfidence),
		classificationEvidence: text(stored.classificationEvidence),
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
		neighborhood: context.neighborhood || context.bairro || "",
		regional: context.regional && context.regional !== "Sem Regional" ? context.regional : regionForCity(context.city || context.cidade),
		latitude: context.latitude || null,
		longitude: context.longitude || null,
		serviceId: context.serviceId,
		serviceOrderId: context.serviceOrderId || "",
		service: context.service,
		orderOpenedAt: context.orderOpenedAt || null,
	};
}

async function loadValues() {
	const rows = await documents.listDocuments({ collectionPath: VALUES_COLLECTION, limit: 1000, offset: 0 });
	const legacy = Object.fromEntries(rows.map((row) => [row.documentId, row.data || {}]));
	const result = await db.query(`
		select source_key, unit_value, annual_depreciation_percent, residual_percent,
		       market_value, market_source_url, market_label, effective_from, updated_at, updated_by,
		       manual_category, manual_technology, manufacturer, normalized_model, wifi_standard,
		       ethernet_capacity, optical_technology, classification_confidence,
		       classification_evidence, eligibility, status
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
			manualCategory: row.manual_category,
			manualTechnology: row.manual_technology,
			manufacturer: row.manufacturer,
			normalizedModel: row.normalized_model,
			wifiStandard: row.wifi_standard,
			ethernetCapacity: row.ethernet_capacity,
			opticalTechnology: row.optical_technology,
			classificationConfidence: row.classification_confidence,
			classificationEvidence: row.classification_evidence,
			eligibility: row.eligibility,
			status: row.status,
		};
	}
	const policies = await db.query(`
		select scope_type, scope_value, unit_value, annual_depreciation_percent,
		       residual_percent, active, updated_at, updated_by
		from patrimonial_policies where active=true
	`);
	for (const row of policies.rows) {
		legacy[`${String(row.scope_type).toLowerCase()}:${row.scope_value}`] = {
			unitValue: number(row.unit_value),
			annualDepreciationPercent: number(row.annual_depreciation_percent),
			residualPercent: number(row.residual_percent),
			updatedAt: row.updated_at,
			updatedBy: row.updated_by,
		};
	}
	const catalog = await db.query(`select option_type, code, label, eligible, unit_value,
		annual_depreciation_percent, residual_percent, active, updated_at, updated_by
		from patrimonial_catalog_options order by option_type, label`);
	for (const row of catalog.rows) {
		const key = `${String(row.option_type).toLowerCase()}:${row.code}`;
		legacy[key] = {
			...(legacy[key] || {}), label: row.label, eligibility: row.eligible,
			unitValue: number(row.unit_value) || number(legacy[key]?.unitValue),
			annualDepreciationPercent: number(row.annual_depreciation_percent),
			residualPercent: number(row.residual_percent), active: row.active,
			updatedAt: row.updated_at, updatedBy: row.updated_by,
		};
	}
	const aliases = await db.query("select alias_normalized, alias_display, model_key from patrimonial_model_aliases");
	for (const row of aliases.rows) legacy[`alias:${row.alias_normalized}`] = { modelKey: row.model_key, display: row.alias_display };
	return legacy;
}

async function reconcilePatrimonialEvents(values) {
	if (Date.now() - eventsReconciledAt < 60000) return;
	const client = await db.connect();
	let acquired = false;
	try {
		await client.query("begin");
		const lock = await client.query(
			"select pg_try_advisory_xact_lock(hashtext('equipment_inventory_reconcile_events')) acquired",
		);
		acquired = Boolean(lock.rows[0]?.acquired);
		if (!acquired) {
			await client.query("rollback");
			return;
		}
	await client.query(`update patrimonial_asset_events set event_type='TECHNICIAN_CUSTODY'
		where source_type='EQUIPMENT_RECOVERY' and event_type='RECOVERED_TECHNICIAN'`);
	let recoveredCount=0;
 if(!await require("../cadReceipts/service").active()){
 await client.query(`delete from patrimonial_asset_events event
		using movimentacoes_estoque movement
		where event.source_type='STOCK_MOVEMENT' and event.event_type='RECOVERED_STORE' and event.source_id=movement.id
		  and upper(coalesce(movement.tipo_operacao,'')) not in ('DEVOLUÇÃO DE COMODATO','DEVOLUCAO DE COMODATO')
		  and lower(coalesce(movement.raw_payload#>>'{item,estoque_local_destino,prefixo}',''))<>'estoque'
		  and upper(coalesce(movement.observacao_raw,'')) not like '%RETORNO AO ESTOQUE%'`);
	await client.query(`update patrimonial_assets asset set status='PENDING',recovered_at=null,updated_at=now()
		where asset.status in ('RECOVERED_TECHNICIAN','RECOVERED_STORE','RECOVERED')
		  and not exists(select 1 from patrimonial_asset_events event where event.asset_identity=asset.asset_identity
		    and event.event_type='RECOVERED_STORE')`);
	const storeRows = await client.query(`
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
		await client.query(`
			insert into patrimonial_asset_events
				(event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_by)
			values($1,$2,'RECOVERED_STORE','STORE_DELIVERY',$3,$4,$5,null,$6::jsonb,$7::jsonb,'sistema')
			on conflict(event_key) do nothing
		`, [`store:${row.id}`, identity, row.protocol || row.delivery_id, row.confirmed_at, config.unitValue || null,
			JSON.stringify({ model: item.model, technology: item.technology, category: item.type, ...config }),
			JSON.stringify({ clientCode: row.client_code, clientName: row.client_name, store: row.store_snapshot })]);
	}
	await client.query(`
		with unique_assets as (
			select service_id, min(asset_identity) asset_identity, min(reference_value) reference_value,
			       min(current_value) current_value, min(valuation_snapshot::text)::jsonb valuation_snapshot
			from patrimonial_assets
			where status<>'STALE' and eligible and coalesce(service_id,'')<>''
			group by service_id
			having count(distinct asset_identity)=1
		)
		insert into patrimonial_asset_events
			(event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_by)
		select 'warehouse:'||s.id, matched.asset_identity, 'RECOVERED_STORE', 'STOCK_MOVEMENT', s.movement_id,
		       coalesce(s.movement_at,s.closed_at,s.updated_at), matched.reference_value, matched.current_value,
		       matched.valuation_snapshot,
		       jsonb_build_object('osNumber',s.os_number,'technicianId',s.technician_id,'city',s.city_name,'movementId',s.movement_id), 'sistema'
		from equipment_recovery_snapshots s
		join unique_assets matched on matched.service_id=s.raw_snapshot#>>'{rawExcerpt,id_cliente_servico}'
		join movimentacoes_estoque movement on movement.id=s.movement_id
		where s.return_status='MATCHED'
		  and (upper(coalesce(movement.tipo_operacao,'')) in ('DEVOLUÇÃO DE COMODATO','DEVOLUCAO DE COMODATO')
		    or lower(coalesce(movement.raw_payload#>>'{item,estoque_local_destino,prefixo}',''))='estoque'
		    or upper(coalesce(movement.observacao_raw,'')) like '%RETORNO AO ESTOQUE%')
		on conflict(event_key) do nothing
	`);
	await client.query(`
		with eligible_serials as (
			select upper(trim(movement.serie)) serial_key,
				min(coalesce(movement.emitido_em,movement.criado_em)) anchor_at,
				(array_agg(recovery.os_number order by recovery.closed_at desc nulls last))[1] os_number,
				(array_agg(recovery.technician_name order by recovery.closed_at desc nulls last))[1] technician_name,
				(array_agg(recovery.city_name order by recovery.closed_at desc nulls last))[1] city_name,
				(array_agg(recovery.equipment_unit_value order by recovery.closed_at desc nulls last))[1] equipment_unit_value
			from equipment_recovery_movement_allocations allocation
			join movimentacoes_estoque movement on movement.id=allocation.movement_id
			join equipment_recovery_snapshots recovery on recovery.id=allocation.recovery_id
			where nullif(trim(movement.serie),'') is not null
			group by upper(trim(movement.serie))
		), movement_events as (
			select movement.*,eligible.os_number,eligible.technician_name,eligible.city_name,eligible.equipment_unit_value,
				case
					when upper(coalesce(movement.tipo_operacao,'')) in ('DEVOLUÇÃO DE COMODATO','DEVOLUCAO DE COMODATO')
					  or lower(coalesce(movement.raw_payload#>>'{item,estoque_local_destino,prefixo}',''))='estoque'
					  or upper(coalesce(movement.observacao_raw,'')) like '%RETORNO AO ESTOQUE%' then 'RECOVERED_STORE'
					when lower(coalesce(movement.raw_payload#>>'{item,estoque_local_destino,prefixo}',''))='tecnico'
					  or upper(coalesce(movement.observacao_raw,'')) like '%OPERACAO: RETIRADA%'
					  or upper(coalesce(movement.observacao_raw,'')) like '%OPERAÇÃO: RETIRADA%' then 'TECHNICIAN_CUSTODY'
					else null
				end event_type
			from movimentacoes_estoque movement
			join eligible_serials eligible on eligible.serial_key=upper(trim(movement.serie))
				and coalesce(movement.emitido_em,movement.criado_em)>=eligible.anchor_at
		), linked as (
			select event.*,'movement:'||upper(trim(event.serie)) asset_identity,
				coalesce(config.valor,event.equipment_unit_value) reference_value,
				coalesce(config.valor,event.equipment_unit_value) depreciated_value,
				'{}'::jsonb valuation_snapshot
			from movement_events event
			left join movimentacoes_produtos_config config on config.produto_nome=event.produto_nome
			where event.event_type is not null
		)
		insert into patrimonial_asset_events
			(event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_by)
		select 'custody:'||id||':'||event_type,asset_identity,event_type,'STOCK_MOVEMENT',id,
			coalesce(emitido_em,criado_em),reference_value,depreciated_value,valuation_snapshot,
			jsonb_build_object('osNumber',os_number,'technician',technician_name,'city',city_name,'serial',serie,
				'product',produto_nome,'clientName',parceiro_nome,'movementNumber',numero),'sistema'
		from linked
		on conflict(event_key) do update set
			reference_value=case when coalesce(patrimonial_asset_events.reference_value,0)=0 then excluded.reference_value else patrimonial_asset_events.reference_value end,
			depreciated_value=case when coalesce(patrimonial_asset_events.depreciated_value,0)=0 then excluded.depreciated_value else patrimonial_asset_events.depreciated_value end,
			valuation_snapshot=case when patrimonial_asset_events.valuation_snapshot='{}'::jsonb then excluded.valuation_snapshot else patrimonial_asset_events.valuation_snapshot end
	`);
	await client.query(`delete from patrimonial_asset_events custody
		where custody.event_type='TECHNICIAN_CUSTODY'
		  and exists (
			select 1 from patrimonial_asset_events recovered
			where recovered.event_type='RECOVERED_STORE'
			  and recovered.source_id=custody.source_id
			  and recovered.asset_identity=custody.asset_identity
		  )`);
	const recoveredAssets = await client.query(`with latest_recovery as (
		select distinct on (asset_identity) asset_identity,event_type,occurred_at
		from patrimonial_asset_events
		where event_type='RECOVERED_STORE'
		order by asset_identity,occurred_at desc,id desc
	)
	update patrimonial_assets asset
	set status=recovery.event_type,recovered_at=recovery.occurred_at,updated_at=now()
	from latest_recovery recovery
	where asset.asset_identity=recovery.asset_identity
	  and (asset.status is distinct from recovery.event_type or asset.recovered_at is distinct from recovery.occurred_at)
	returning asset.asset_identity`);
 recoveredCount=recoveredAssets.rowCount;
 }
	await client.query(`insert into patrimonial_asset_events
		(event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_by)
		select 'schedule:'||g.id||':'||a.asset_identity,a.asset_identity,'SCHEDULED','APPOINTMENT',g.id,
		       coalesce(g.criado_em,g.created_at,now()),a.reference_value,a.current_value,a.valuation_snapshot,
		       jsonb_build_object('date',g.data,'time',g.hora,'status',g.status,'os',g.os,'technician',g.tecnico_nome),'sistema'
		from agendamentos g join patrimonial_assets a on a.client_code=g.codigo_cliente and a.status<>'STALE'
		where upper(coalesce(g.status,'')) not in ('CANCELADO','CANCELADA','CONCLUIDO','CONCLUIDA')
		on conflict(event_key) do nothing`);
	await client.query(`update patrimonial_assets a set status='SCHEDULED',updated_at=now()
		where a.status='PENDING' and exists(select 1 from agendamentos g where g.codigo_cliente=a.client_code
		and upper(coalesce(g.status,'')) not in ('CANCELADO','CANCELADA','CONCLUIDO','CONCLUIDA'))`);
	await client.query(`update patrimonial_assets a set status='PENDING',updated_at=now()
		where a.status='SCHEDULED' and not exists(select 1 from agendamentos g where g.codigo_cliente=a.client_code
		and upper(coalesce(g.status,'')) not in ('CANCELADO','CANCELADA','CONCLUIDO','CONCLUIDA'))`);
	if (recoveredCount) broadcastRealtime("patrimonio", { action: "RECOVERIES_RECONCILED", assets: recoveredCount, updatedAt: new Date().toISOString() });
	await client.query("commit");
	eventsReconciledAt = Date.now();
	} catch (error) {
		if (acquired) await client.query("rollback").catch(() => {});
		throw error;
	} finally {
		client.release();
	}
}

async function recoveredSummary() {
 if(await require("../cadReceipts/service").active()){
  const [values,{rows}] = await Promise.all([loadValues(),db.query(`
   select coalesce(nullif(trim(r.source#>>'{metadata,DESCRICAO}'),''),o.info->>'product','') model,
    o.info->>'technology' technology,count(*)::int quantity,max(r.received)::text last
   from cad_orders o join cad_receipts r on r.id=o.receipt and (r.serial=o.serial or (o.info#>>'{comparison,accepted}'='true' and o.info#>>'{comparison,options,0,id}'=r.id::text and o.info#>>'{comparison,options,0,stock}'=r.serial)) group by 1,2`)]);
  let total=0,unpriced=0,cents=0,last=null;
  for(const row of rows){
   const network=normalizeNetworkItem({model:row.model});
   const technology=DEFAULT_VALUES[network.technology]?network.technology:row.technology||network.technology;
   const item=effectiveItem({...network,technology},values);
   const price=defaultConfigFor(item,values[item.catalogKey],values).unitValue || (item.technology==="BRIDGE"?105:0);
   if(price>0)cents+=Math.round(price*100)*row.quantity;
   else unpriced+=row.quantity;
   total+=row.quantity;
   if(!last||row.last>last)last=row.last;
  }
  return {total,storeTotal:total,technicianTotal:0,referenceValue:total>unpriced?cents/100:null,
   unpriced,depreciatedValue:null,lastRecoveryAt:last,source:"CAD_XLSX"};
 }
	const result = await db.query(`with eligible_serials as (
		select upper(trim(movement.serie)) serial_key,
			min(coalesce(movement.emitido_em,movement.criado_em)) anchor_at,
			(array_agg(recovery.equipment_unit_value order by recovery.closed_at desc nulls last))[1] equipment_unit_value
		from equipment_recovery_movement_allocations allocation
		join movimentacoes_estoque movement on movement.id=allocation.movement_id
		join equipment_recovery_snapshots recovery on recovery.id=allocation.recovery_id
		where nullif(trim(movement.serie),'') is not null
		group by upper(trim(movement.serie))
	), latest as (
		select distinct on (upper(trim(movement.serie))) movement.*,coalesce(config.valor,eligible.equipment_unit_value) valor,
			case
				when lower(coalesce(movement.raw_payload #>> '{item,estoque_local_destino,prefixo}',''))='estoque'
				  or upper(coalesce(movement.observacao_raw,'')) like '%RETORNO AO ESTOQUE%' then 'STORE'
				when lower(coalesce(movement.raw_payload #>> '{item,estoque_local_destino,prefixo}',''))='tecnico'
				  or upper(coalesce(movement.observacao_raw,'')) like '%OPERACAO: RETIRADA%'
				  or upper(coalesce(movement.observacao_raw,'')) like '%OPERAÇÃO: RETIRADA%' then 'TECHNICIAN'
				else 'UNKNOWN'
			end custody
		from movimentacoes_estoque movement
		join eligible_serials eligible on eligible.serial_key=upper(trim(movement.serie))
			and coalesce(movement.emitido_em,movement.criado_em)>=eligible.anchor_at
		left join movimentacoes_produtos_config config on config.produto_nome=movement.produto_nome
		where nullif(trim(movement.serie),'') is not null
		order by upper(trim(movement.serie)),coalesce(movement.emitido_em,movement.criado_em) desc nulls last,movement.criado_em desc,movement.id desc
	)
	select count(*) filter(where custody in ('STORE','TECHNICIAN'))::int total,
	       count(*) filter(where custody='STORE')::int store_total,
	       count(*) filter(where custody='TECHNICIAN')::int technician_total,
	       coalesce(sum(valor) filter(where custody='STORE'),0)::numeric reference_value,
	       coalesce(sum(valor) filter(where custody='STORE'),0)::numeric depreciated_value,
	       max(coalesce(emitido_em,criado_em)) filter(where custody='STORE') last_recovery_at
	from latest`);
	return {
		total: number(result.rows[0]?.total), storeTotal: number(result.rows[0]?.store_total), technicianTotal: number(result.rows[0]?.technician_total),
		referenceValue: number(result.rows[0]?.reference_value), depreciatedValue: number(result.rows[0]?.depreciated_value), lastRecoveryAt: result.rows[0]?.last_recovery_at || null,
	};
}

function summarizeDashboardDocuments(rows = [], snapshotRows = []) {
	const snapshots = new Map(snapshotRows.map((row) => [Number(row.monthNumber), number(row.total)]));
	const months = rows.map((row) => {
		const month = MONTH_NUMBERS.get(row.documentId);
		const source = row.data?.onnetSempre || row.data || {};
		const days = Array.isArray(source.rawDays) ? source.rawDays : [];
		const panelTotal = days.reduce((sum, day) => sum + number(day.totalDia), 0);
		const storeTotal = days.reduce((sum, day) => sum + number(day.loja), 0);
		const technicalTotal = panelTotal - storeTotal;
		const reconciledTechnical = snapshots.get(month) || 0;
		return { month, name: row.documentId, panelTotal, storeTotal, technicalTotal, reconciledTechnical,
			difference: reconciledTechnical - technicalTotal, updatedAt: row.updatedAt || source.updatedAt || null };
	}).filter((row) => row.month).sort((left, right) => left.month - right.month);
	return {
		panelTotal: months.reduce((sum, row) => sum + row.panelTotal, 0),
		storeTotal: months.reduce((sum, row) => sum + row.storeTotal, 0),
		technicalTotal: months.reduce((sum, row) => sum + row.technicalTotal, 0),
		reconciledTechnical: months.reduce((sum, row) => sum + row.reconciledTechnical, 0),
		difference: months.reduce((sum, row) => sum + row.difference, 0),
		months,
		sourceUpdatedAt: months.map((row) => row.updatedAt).filter(Boolean)
			.sort((left, right) => new Date(left).getTime() - new Date(right).getTime()).at(-1) || null,
	};
}

async function deliveryControl() {
	const [rows, snapshots] = await Promise.all([
		documents.listDocuments({ collectionPath: "dashboard", limit: 24, offset: 0 }),
		db.query(`select extract(month from closed_at at time zone 'America/Sao_Paulo')::int as "monthNumber",count(*)::int total
			from equipment_recovery_snapshots
			where extract(year from closed_at at time zone 'America/Sao_Paulo')=extract(year from now() at time zone 'America/Sao_Paulo')
			group by 1 order by 1`),
	]);
	return summarizeDashboardDocuments(rows, snapshots.rows);
}

async function removeRecoveredStoreAssets(snapshot) {
	const result = await db.query("select asset_identity from cad_events where event_type='RECOVERED_STORE'");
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
		select c.id as "serviceOrderId", coalesce(c.source_payload->>'id_cliente', c.source_payload#>>'{cliente,id_cliente}', c.codigo_cliente) as "clientId",
			c.source_payload->>'id_cliente_servico' as "serviceId",
			c.codigo_cliente as "clientCode", c.nome_cliente as "clientName", c.empresa,
			coalesce(c.resolved_city, 'Nao informada') as cidade,
			coalesce(c.source_payload->>'bairro', c.bairro, '') as bairro,
			coalesce(nullif(c.source_payload->>'latitude','')::numeric, c.latitude) as latitude,
			coalesce(nullif(c.source_payload->>'longitude','')::numeric, c.longitude) as longitude,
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

function aggregate(sourceItems, values) {
	const items = sourceItems.map((item) => effectiveItem(item, values));
	const groups = new Map();
	for (const item of items) {
		const key = item.catalogKey || keyFor(item.model);
		const market = marketSuggestion(item.model);
		const suggested = market ? { marketValue: market.value, marketSourceUrl: market.url, marketLabel: market.label } : {};
		const config = defaultConfigFor(item, { ...suggested, ...(values[key] || {}) }, values);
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
		const config = defaultConfigFor(item, { ...suggested, ...(values[item.catalogKey || keyFor(item.model)] || {}) }, values);
		acc[name] ||= { name, quantity: 0, configuredValue: 0, currentValue: 0 };
		acc[name].quantity += 1;
		acc[name].configuredValue += number(config.unitValue);
		const currentValue = depreciationValue(config.unitValue, config.annualDepreciationPercent, item.entryDate, new Date(), config.residualPercent);
		if (currentValue !== null) acc[name].currentValue += currentValue;
		return acc;
	}, {})).sort((a, b) => b.currentValue - a.currentValue || b.quantity - a.quantity);
	const summarize = (field) => Object.values(items.reduce((acc, item) => {
		const name = item[field] || "Nao informado";
		const config = defaultConfigFor(item, values[item.catalogKey || keyFor(item.model)] || {}, values);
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
	const items = rawItems.map(normalizeNetworkItem).filter(Boolean).map((item) => effectiveItem(item, values));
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
	await persistAssets(data);
	dashboardBaseCache = null;
	dashboardResultCache.clear();
	analyticsCache = null;
	broadcastRealtime("patrimonio", { action: "SNAPSHOT_UPDATED", updatedAt: data.updatedAt || new Date().toISOString() });
}

async function persistAssets(snapshot) {
	const items = (snapshot?.groups || []).flatMap((group) => group.items || []);
	const seen = new Set();
	for (let offset = 0; offset < items.length; offset += 500) {
		const rowsByIdentity = new Map();
		for (const item of items.slice(offset, offset + 500)) {
			const identity = assetIdentity(item);
			if (!identity) continue;
			seen.add(identity);
			rowsByIdentity.set(identity, { identity, sourceItemId: item.id || "", clientId: item.clientId || "", clientCode: item.clientCode || "",
				clientName: item.clientName || "", contractId: item.contractId || "", serviceId: item.serviceId || "",
				serviceOrderId: item.serviceOrderId || "", modelKey: item.catalogKey || keyFor(item.model), modelName: item.model || "",
				manufacturer: item.manufacturer || "", category: item.type || "NAO_IDENTIFICADO", technology: item.technology || "NAO_IDENTIFICADO",
				macMasked: item.mac || "", serialMasked: item.serial || "", regional: item.regional || "", city: item.city || "",
				neighborhood: item.neighborhood || "", latitude: item.latitude || null, longitude: item.longitude || null,
				orderOpenedAt: item.orderOpenedAt || null,
				entryDate: item.entryDate || null, entryDateSource: item.entryDateSource || "UNKNOWN", status: "PENDING", eligible: Boolean(item.eligible),
				referenceValue: number(item.unitValue), currentValue: item.currentValue == null ? null : number(item.currentValue),
				valuationSnapshot: { unitValue: number(item.unitValue), currentValue: item.currentValue, technology: item.technology, category: item.type } });
		}
		const rows = [...rowsByIdentity.values()];
		if (!rows.length) continue;
		await db.query(`insert into patrimonial_assets(asset_identity,source_item_id,client_id,client_code,client_name,contract_id,service_id,
			service_order_id,model_key,model_name,manufacturer,category,technology,mac_masked,serial_masked,regional,city,neighborhood,
			latitude,longitude,order_opened_at,entry_date,entry_date_source,status,eligible,reference_value,current_value,valuation_snapshot,last_seen_at,updated_at)
			select x.identity,x."sourceItemId",x."clientId",x."clientCode",x."clientName",x."contractId",x."serviceId",x."serviceOrderId",
			x."modelKey",x."modelName",x.manufacturer,x.category,x.technology,x."macMasked",x."serialMasked",x.regional,x.city,x.neighborhood,
			x.latitude,x.longitude,x."orderOpenedAt",x."entryDate",x."entryDateSource",x.status,x.eligible,x."referenceValue",x."currentValue",x."valuationSnapshot",now(),now()
			from jsonb_to_recordset($1::jsonb) as x(identity text,"sourceItemId" text,"clientId" text,"clientCode" text,"clientName" text,
			"contractId" text,"serviceId" text,"serviceOrderId" text,"modelKey" text,"modelName" text,manufacturer text,category text,
			technology text,"macMasked" text,"serialMasked" text,regional text,city text,neighborhood text,latitude numeric,longitude numeric,
			"orderOpenedAt" timestamptz,"entryDate" timestamptz,"entryDateSource" text,status text,eligible boolean,"referenceValue" numeric,"currentValue" numeric,"valuationSnapshot" jsonb)
			on conflict(asset_identity) do update set client_id=excluded.client_id,client_code=excluded.client_code,client_name=excluded.client_name,
			service_id=excluded.service_id,model_key=excluded.model_key,model_name=excluded.model_name,manufacturer=excluded.manufacturer,
			category=excluded.category,technology=excluded.technology,regional=excluded.regional,city=excluded.city,neighborhood=excluded.neighborhood,
			latitude=excluded.latitude,longitude=excluded.longitude,order_opened_at=coalesce(excluded.order_opened_at,patrimonial_assets.order_opened_at),entry_date=excluded.entry_date,entry_date_source=excluded.entry_date_source,
			eligible=excluded.eligible,reference_value=excluded.reference_value,current_value=excluded.current_value,valuation_snapshot=excluded.valuation_snapshot,last_seen_at=now(),updated_at=now()`, [JSON.stringify(rows)]);
	}
	if (seen.size) await db.query("update patrimonial_assets set status='STALE',updated_at=now() where status='PENDING' and not(asset_identity=any($1::text[]))", [[...seen]]);
	await db.query(`with locations as (
		select distinct on (coalesce(o.source_payload->>'id_cliente_servico',''),o.codigo_cliente)
			coalesce(o.source_payload->>'id_cliente_servico','') service_id,o.codigo_cliente,
			coalesce(m.latitude,nullif(o.source_payload->>'latitude','')::numeric,o.latitude) latitude,
			coalesce(m.longitude,nullif(o.source_payload->>'longitude','')::numeric,o.longitude) longitude,
			coalesce(o.source_payload->>'bairro',o.bairro,'') neighborhood
		from ordens_servico o left join maps_order_locations m on m.order_id=o.id
		where coalesce(m.latitude,nullif(o.source_payload->>'latitude','')::numeric,o.latitude) is not null
		  and coalesce(m.longitude,nullif(o.source_payload->>'longitude','')::numeric,o.longitude) is not null
		order by coalesce(o.source_payload->>'id_cliente_servico',''),o.codigo_cliente,coalesce(m.updated_at,o.updated_at) desc
	)
	update patrimonial_assets a set latitude=l.latitude,longitude=l.longitude,
		neighborhood=case when a.neighborhood='' then l.neighborhood else a.neighborhood end,updated_at=now()
	from locations l where a.latitude is null and a.longitude is null
	  and ((a.service_id<>'' and a.service_id=l.service_id) or (a.client_code<>'' and a.client_code=l.codigo_cliente))`);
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
	const items = itemLists.map(normalizeNetworkItem).map((item) => effectiveItem(item, values));
	const sourceTotalItems = items.length;
	const aggregated = aggregate(items, values);
	const snapshot = { ...aggregated, schemaVersion: SNAPSHOT_SCHEMA_VERSION, totalItems: items.filter((item) => item.eligible).length, totalSourceItems: sourceTotalItems, excludedItems: items.filter((item) => item.type === "INSUMO").length, totalClients: clients.length, failures: failures.slice(0, 100), updatedAt: new Date().toISOString() };
	await saveSnapshot(snapshot);
	status = { state: "COMPLETE", ...snapshot, groups: undefined, regionals: undefined, cities: undefined };
	return snapshot;
}

const clientServiceKey = (item) => `${text(item?.clientId, item?.clientCode)}:${text(item?.serviceId, "client")}`;

async function enqueuePendingClients(clients) {
	if (!clients.length) return;
	const uniqueClients = [...new Map(clients.map((client) => [clientServiceKey(client), client])).values()];
	for (let offset = 0; offset < uniqueClients.length; offset += 500) {
		const batch = uniqueClients.slice(offset, offset + 500);
		await db.query(`insert into patrimonial_sync_queue(queue_key,client_id,service_id,priority,status,next_attempt_at)
			select item->>'queueKey', item->>'clientId', coalesce(item->>'serviceId',''),
			       coalesce((item->>'priority')::int,100), 'PENDING', now()
			from jsonb_array_elements($1::jsonb) item
			on conflict(queue_key) do update set
				client_id=excluded.client_id,service_id=excluded.service_id,
				status=case when patrimonial_sync_queue.status in ('COMPLETE','EMPTY','RUNNING') then patrimonial_sync_queue.status else 'PENDING' end,
				updated_at=now()`, [JSON.stringify(batch.map((client) => ({ queueKey: clientServiceKey(client), clientId: text(client.clientId, client.clientCode), serviceId: text(client.serviceId), priority: client.orderOpenedAt ? 50 : 100 })))]);
	}
}

async function queueSummary() {
	const result = await db.query(`select count(*)::int total,
		count(*) filter(where status='PENDING')::int pending,
		count(*) filter(where status='RUNNING')::int running,
		count(*) filter(where status='COMPLETE')::int complete,
		count(*) filter(where status='EMPTY')::int empty,
		count(*) filter(where status='FAILED')::int failed,
		min(next_attempt_at) filter(where status in ('PENDING','FAILED')) next_run_at,
		max(finished_at) last_finished_at from patrimonial_sync_queue`);
	return result.rows[0] || {};
}

async function listSyncQueue(query = {}) {
	const page = Math.max(parseInt(query.page, 10) || 1, 1);
	const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 25, 10), 100);
	const where = [];
	const params = [];
	if (query.status) {
		params.push(String(query.status).toUpperCase());
		where.push(`status=$${params.length}`);
	}
	if (query.search) {
		params.push(`%${String(query.search).trim()}%`);
		where.push(`concat_ws(' ',client_id,service_id,last_error) ilike $${params.length}`);
	}
	const clause = where.length ? `where ${where.join(" and ")}` : "";
	const count = await db.query(`select count(*)::int total from patrimonial_sync_queue ${clause}`, params);
	const result = await db.query(`select id,queue_key,client_id,service_id,status,priority,attempts,last_error,
		next_attempt_at,checkpoint,created_at,started_at,finished_at,updated_at
		from patrimonial_sync_queue ${clause}
		order by case status when 'FAILED' then 0 when 'PENDING' then 1 when 'RUNNING' then 2 else 3 end,
		priority desc,updated_at desc limit $${params.length + 1} offset $${params.length + 2}`,
		[...params, pageSize, (page - 1) * pageSize]);
	const total = number(count.rows[0]?.total);
	return { items: result.rows, pagination: { page, pageSize, total, totalPages: Math.max(Math.ceil(total / pageSize), 1) } };
}

async function processQueuedClients(clients, limit = 50) {
	const byKey = new Map(clients.map((client) => [clientServiceKey(client), client]));
	const claimed = await db.query(`update patrimonial_sync_queue q set status='RUNNING',started_at=now(),updated_at=now()
		where q.id in (select id from patrimonial_sync_queue where status in ('PENDING','FAILED') and next_attempt_at<=now()
			order by priority,id for update skip locked limit $1)
		returning *`, [limit]);
	return mapLimit(claimed.rows, 4, async (queueItem) => {
		const client = byKey.get(queueItem.queue_key) || { clientId: queueItem.client_id, serviceId: queueItem.service_id };
		try {
			const products = await fetchClientProducts(client);
			const movements = await hubsoftMovements.syncClientMovementHistory({
				clientId: client.clientId,
				startDate: new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: undefined }).slice(0, 7) + "-01",
			});
			await db.query(`update patrimonial_sync_queue set status=$2,attempts=attempts+1,checkpoint=$3::jsonb,
				last_error='',finished_at=now(),updated_at=now() where id=$1`, [queueItem.id, products.length ? "COMPLETE" : "EMPTY", JSON.stringify({ items: products.length, movements })]);
			return products;
		} catch (error) {
			const attempts = number(queueItem.attempts) + 1;
			const delayMinutes = Math.min(2 ** Math.min(attempts, 8), 360);
			await db.query(`update patrimonial_sync_queue set status='FAILED',attempts=attempts+1,last_error=$2,
				next_attempt_at=now()+$3*interval '1 minute',finished_at=now(),updated_at=now() where id=$1`, [queueItem.id, String(error?.message || error).slice(0, 500), delayMinutes]);
			return [];
		}
	});
}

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
	await enqueuePendingClients(pendingClients);
	const additions = process.env.EQUIPMENT_INVENTORY_INCREMENTAL_FETCH_ENABLED === "true" ? await processQueuedClients(clients, 50) : [];
	const newClients = additions.length;
	const values = await loadValues();
	const items = [...retainedItems, ...additions].map(normalizeNetworkItem).map((item) => effectiveItem(item, values));
	const snapshot = {
		...row.data,
		...aggregate(items, values),
		schemaVersion: SNAPSHOT_SCHEMA_VERSION,
		totalItems: items.filter((item) => item.eligible).length,
		totalSourceItems: items.length,
		excludedItems: items.filter((item) => item.type === "INSUMO").length,
		totalClients: clients.length,
		updatedAt: new Date().toISOString(),
		incremental: { addedClients: newClients, pendingClients: (await queueSummary()).pending, removedItems: existingItems.length - retainedItems.length, externalFetchEnabled: process.env.EQUIPMENT_INVENTORY_INCREMENTAL_FETCH_ENABLED === "true", finishedAt: new Date().toISOString() },
	};
	await saveSnapshot(snapshot);
	await reconcilePatrimonialEvents(values);
	return snapshot;
}

async function withDistributedSyncLock(task, database = db) {
	const client = await database.connect();
	let acquired = false;
	try {
		const result = await client.query(
			"select pg_try_advisory_lock(hashtext($1)) as acquired",
			[SYNC_LOCK_NAME],
		);
		acquired = result.rows[0]?.acquired === true;
		if (!acquired) {
			return { acquired: false, skipped: true, reason: "SYNC_ALREADY_RUNNING" };
		}
		return { acquired: true, value: await task() };
	} finally {
		if (acquired) {
			await client
				.query("select pg_advisory_unlock(hashtext($1))", [SYNC_LOCK_NAME])
				.catch(() => {});
		}
		client.release();
	}
}

function startIncrementalSync() {
	if (!incrementalRunning) incrementalRunning = withDistributedSyncLock(runIncrementalSync).then((result) => {
		if (!result.acquired) {
			status = { ...status, state: status.state === "RUNNING" ? status.state : "IDLE", skippedAt: new Date().toISOString(), skipReason: result.reason };
		}
		return result.value || null;
	}).catch((error) => {
		console.error("[equipmentInventory] Falha na atualizacao incremental:", error?.message || error);
	}).finally(() => { incrementalRunning = null; });
	return incrementalRunning;
}

function startWorker() {
	void Promise.all([dashboard({ page: 1, pageSize: 25 }), analytics()]).catch((error) => {
		console.error("[equipmentInventory] Falha ao preaquecer leituras:", error?.message || error);
	});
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
	if (!running) running = withDistributedSyncLock(runSync).then((result) => {
		if (!result.acquired) status = { ...status, state: "ALREADY_RUNNING", skipReason: result.reason, skippedAt: new Date().toISOString() };
		return result.value || null;
	}).catch((error) => { status = { state: "FAILED", error: error.message, finishedAt: new Date().toISOString() }; }).finally(() => { running = null; });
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

async function refreshDashboardBase() {
	if (dashboardBasePromise) return dashboardBasePromise;
	dashboardBasePromise = (async () => {
		const row = await documents.getDocument(SNAPSHOT_PATH);
		let snapshot = row?.data || { groups: [], regionals: [], cities: [], categories: [], technologies: [], totalItems: 0 };
		const values = await loadValues();
		if (snapshot.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
			snapshot = rebuildSnapshot(snapshot, values);
			await saveSnapshot(snapshot);
		}
		await reconcilePatrimonialEvents(values);
		const pendingSnapshot = await removeRecoveredStoreAssets(snapshot);
		dashboardBaseCache = { snapshot: pendingSnapshot, expiresAt: Date.now() + READ_CACHE_TTL_MS };
		return pendingSnapshot;
	})().finally(() => { dashboardBasePromise = null; });
	return dashboardBasePromise;
}

async function loadDashboardBase() {
	if (dashboardBaseCache) {
		if (dashboardBaseCache.expiresAt <= Date.now()) void refreshDashboardBase().catch(() => {});
		return dashboardBaseCache.snapshot;
	}
	return refreshDashboardBase();
}

function dashboardCacheKey(query = {}) {
	return JSON.stringify({
		search: String(query.search || "").trim().toLowerCase(),
		category: String(query.category || "").trim().toUpperCase(),
		technology: String(query.technology || "").trim().toUpperCase(),
		regional: String(query.regional || "").trim().toLowerCase(),
		city: String(query.city || "").trim().toLowerCase(),
		includeComplementary: String(query.includeComplementary || "false") === "true",
		page: Math.max(Number.parseInt(query.page, 10) || 1, 1),
		pageSize: Math.min(Math.max(Number.parseInt(query.pageSize, 10) || 12, 6), 100),
	});
}

async function refreshDashboard(query, cacheKey) {
	if (dashboardResultPromises.has(cacheKey)) return dashboardResultPromises.get(cacheKey);
	const promise = Promise.all([loadDashboardBase(), recoveredSummary(), queueSummary(), deliveryControl()]).then(([snapshot, recovered, queue, deliveries]) => {
		const payload = { ...filterDashboard(snapshot, query), recovered, queue, deliveries, sync: status };
		dashboardResultCache.set(cacheKey, { payload, expiresAt: Date.now() + READ_CACHE_TTL_MS });
		return payload;
	}).finally(() => { dashboardResultPromises.delete(cacheKey); });
	dashboardResultPromises.set(cacheKey, promise);
	return promise;
}

async function dashboard(query = {}) {
	const cacheKey = dashboardCacheKey(query);
	const cached = dashboardResultCache.get(cacheKey);
	if (cached) {
		if (cached.expiresAt <= Date.now()) void refreshDashboard(query, cacheKey).catch(() => {});
		return cached.payload;
	}
	return refreshDashboard(query, cacheKey);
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
		manualCategory: text(input.manualCategory).toUpperCase() || null,
		manualTechnology: text(input.manualTechnology).toUpperCase() || null,
		manufacturer: text(input.manufacturer),
		normalizedModel: text(input.normalizedModel),
		wifiStandard: text(input.wifiStandard),
		ethernetCapacity: text(input.ethernetCapacity),
		opticalTechnology: text(input.opticalTechnology),
		classificationConfidence: text(input.classificationConfidence),
		classificationEvidence: text(input.classificationEvidence),
		eligibility: input.eligibility === undefined || input.eligibility === null ? null : Boolean(input.eligibility),
		status: text(input.status, "ACTIVE").toUpperCase(),
	};
	const client = await db.connect();
	try {
		await client.query("begin");
		const previous = await client.query("select to_jsonb(v) as data from patrimonial_model_values v where source_key=$1 for update", [key]);
		await client.query(`
			insert into patrimonial_model_values
				(source_key, unit_value, annual_depreciation_percent, residual_percent, market_value,
				 market_source_url, market_label, effective_from, updated_at, updated_by, manual_category,
				 manual_technology, manufacturer, normalized_model, wifi_standard, ethernet_capacity,
				 optical_technology, classification_confidence, classification_evidence, eligibility, status)
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
			on conflict (source_key) do update set
				unit_value=excluded.unit_value,
				annual_depreciation_percent=excluded.annual_depreciation_percent,
				residual_percent=excluded.residual_percent,
				market_value=excluded.market_value,
				market_source_url=excluded.market_source_url,
				market_label=excluded.market_label,
				effective_from=excluded.effective_from,
				updated_at=excluded.updated_at,
				updated_by=excluded.updated_by,
				manual_category=excluded.manual_category,
				manual_technology=excluded.manual_technology,
				manufacturer=excluded.manufacturer,
				normalized_model=excluded.normalized_model,
				wifi_standard=excluded.wifi_standard,
				ethernet_capacity=excluded.ethernet_capacity,
				optical_technology=excluded.optical_technology,
				classification_confidence=excluded.classification_confidence,
				classification_evidence=excluded.classification_evidence,
				eligibility=excluded.eligibility,
				status=excluded.status
		`, [key, data.unitValue, data.annualDepreciationPercent, data.residualPercent, data.marketValue, data.marketSourceUrl, data.marketLabel, data.effectiveFrom, data.updatedAt, data.updatedBy, data.manualCategory, data.manualTechnology, data.manufacturer, data.normalizedModel, data.wifiStandard, data.ethernetCapacity, data.opticalTechnology, data.classificationConfidence, data.classificationEvidence, data.eligibility, data.status]);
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

async function listCatalogOptions() {
	const result = await db.query(`select option_type, code, label, eligible, unit_value,
		annual_depreciation_percent, residual_percent, active, updated_at, updated_by
		from patrimonial_catalog_options order by option_type, label`);
	return result.rows.map((row) => ({
		type: row.option_type, code: row.code, label: row.label, eligible: row.eligible,
		unitValue: number(row.unit_value), annualDepreciationPercent: number(row.annual_depreciation_percent),
		residualPercent: number(row.residual_percent), active: row.active, updatedAt: row.updated_at,
		updatedBy: row.updated_by,
	}));
}

async function saveCatalogOption(type, code, input, user) {
	const optionType = text(type).toUpperCase();
	const optionCode = text(code, input.code).toUpperCase().replace(/[^A-Z0-9_]/g, "_");
	if (!['CATEGORY', 'TECHNOLOGY'].includes(optionType) || !optionCode) {
		const error = new Error("Tipo ou codigo de catalogo invalido."); error.statusCode = 400; throw error;
	}
	const actor = user?.email || user?.uid || "sistema";
	const previous = await db.query("select to_jsonb(o) data from patrimonial_catalog_options o where option_type=$1 and code=$2", [optionType, optionCode]);
	const values = [optionType, optionCode, text(input.label, optionCode), Boolean(input.eligible), Math.max(number(input.unitValue), 0), Math.min(Math.max(number(input.annualDepreciationPercent), 0), 100), Math.min(Math.max(number(input.residualPercent), 0), 100), input.active !== false, actor];
	await db.query(`insert into patrimonial_catalog_options(option_type,code,label,eligible,unit_value,annual_depreciation_percent,residual_percent,active,updated_by)
		values($1,$2,$3,$4,$5,$6,$7,$8,$9)
		on conflict(option_type,code) do update set label=excluded.label,eligible=excluded.eligible,
		unit_value=excluded.unit_value,annual_depreciation_percent=excluded.annual_depreciation_percent,
		residual_percent=excluded.residual_percent,active=excluded.active,updated_at=now(),updated_by=excluded.updated_by`, values);
	await db.query(`insert into patrimonial_admin_audit(action,entity_type,entity_id,previous_value,current_value,reason,created_by)
		values('UPSERT','CATALOG_OPTION',$1,$2::jsonb,$3::jsonb,$4,$5)`, [`${optionType}:${optionCode}`, JSON.stringify(previous.rows[0]?.data || {}), JSON.stringify(input), text(input.reason), actor]);
	const row = await documents.getDocument(SNAPSHOT_PATH);
	if (row?.data) await saveSnapshot(rebuildSnapshot(row.data, await loadValues()));
	return { ok: true, type: optionType, code: optionCode };
}

async function clientDetails(identifier) {
	const result = await db.query(`select asset_identity,client_id,client_code,client_name,contract_id,service_id,service_order_id,
		model_name,manufacturer,category,technology,mac_masked,serial_masked,regional,city,neighborhood,latitude,longitude,
		entry_date,entry_date_source,status,physical_status,reference_value,current_value,first_seen_at,last_seen_at,recovered_at
		from patrimonial_assets where eligible=true and status<>'STALE' and (client_id=$1 or client_code=$1)
		order by current_value desc nulls last,model_name`, [String(identifier)]);
	if (!result.rows.length) { const error = new Error("Cliente patrimonial nao encontrado."); error.statusCode = 404; throw error; }
	const identities = result.rows.map((item) => item.asset_identity);
	const events = await db.query(`select event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,payload
		from cad_events where asset_identity=any($1::text[]) order by occurred_at desc limit 100`, [identities]);
	const enriched = result.rows.map((item) => ({
		id: item.asset_identity, assetIdentity: item.asset_identity, clientId: item.client_id, clientCode: item.client_code,
		clientName: item.client_name, contractId: item.contract_id, serviceId: item.service_id, serviceOrderId: item.service_order_id,
		model: item.model_name, normalizedModel: item.model_name, manufacturer: item.manufacturer, type: item.category,
		technology: item.technology, mac: item.mac_masked, serial: item.serial_masked, regional: item.regional, city: item.city,
		neighborhood: item.neighborhood, latitude: item.latitude, longitude: item.longitude, entryDate: item.entry_date,
		entryDateSource: item.entry_date_source, status: item.status, physicalStatus: item.physical_status,
		unitValue: number(item.reference_value), currentValue: item.current_value == null ? null : number(item.current_value),
		firstSeenAt: item.first_seen_at, lastSeenAt: item.last_seen_at, recoveredAt: item.recovered_at,
	}));
	const first = enriched[0];
	const ordersByClient = await loadClientOrders([{ id: first.clientId, code: first.clientCode }]);
	const orders = ordersByClient.get(text(first.clientId)) || ordersByClient.get(text(first.clientCode)) || [];
	return {
		client: { id: first.clientId, code: first.clientCode, name: first.clientName, company: first.company,
			regional: first.regional, city: first.city, neighborhood: first.neighborhood || "", serviceId: first.serviceId,
			contractIds: [...new Set([...enriched.map((item) => item.contractId), ...orders.map((order) => order.contractId)].filter(Boolean))],
			serviceOrderIds: [...new Set([...enriched.map((item) => item.serviceOrderId), ...orders.map((order) => order.number)].filter(Boolean))],
			orders,
			latitude: first.latitude, longitude: first.longitude },
		summary: { equipment: enriched.length, referenceValue: enriched.reduce((sum, item) => sum + number(item.unitValue), 0),
			currentValue: enriched.reduce((sum, item) => sum + number(item.currentValue), 0), unknownAge: enriched.filter((item) => !item.entryDate).length,
			pending: enriched.filter((item) => item.status === "PENDING").length, scheduled: enriched.filter((item) => item.status === "SCHEDULED").length,
			recovered: enriched.filter((item) => String(item.status).startsWith("RECOVERED")).length },
		items: enriched,
		timeline: events.rows.map((event) => ({ type: event.event_type, sourceType: event.source_type, sourceId: event.source_id,
			occurredAt: event.occurred_at, referenceValue: number(event.reference_value), currentValue: number(event.depreciated_value), payload: event.payload })),
		hubsoftMovements: await hubsoftMovements.listClientMovements(first.clientId || first.clientCode),
	};
}

async function syncClientMovements(identifier) {
	const result = await db.query(`select client_id,client_code from patrimonial_assets where client_id=$1 or client_code=$1
		order by last_seen_at desc limit 1`, [String(identifier)]);
	const clientId = text(result.rows[0]?.client_id, identifier);
	const synced = await hubsoftMovements.syncClientMovementHistory({ clientId });
	broadcastRealtime("patrimonio", { action: "HUBSOFT_MOVEMENTS_SYNCED", clientId, ...synced, updatedAt: new Date().toISOString() });
	return { ok: true, clientId, ...synced };
}

function hubsoftOrderUrl(order = {}) {
	let baseUrl = String(process.env.HUBSOFT_WEB_BASE_URL || "https://sempre.hubsoft.com.br");
	while (baseUrl.endsWith("/")) baseUrl = baseUrl.slice(0, -1);
	const clientId = text(order.client_id);
	return clientId ? `${baseUrl}/cliente/editar/${encodeURIComponent(clientId)}/ordem_servico` : "";
}

async function resolveHubsoftClientUrl(identifier) {
	const order = await findOpenOrderByClientCode(identifier);
	const url = hubsoftOrderUrl({ client_id: order?.id_cliente });
	if (!url) { const error = new Error("Não foi possível localizar o cliente no HubSoft."); error.statusCode = 404; throw error; }
	return url;
}

async function loadClientOrders(clients = []) {
	const codes = [...new Set(clients.map((item) => text(item.code)).filter(Boolean))];
	const ids = [...new Set(clients.map((item) => text(item.id)).filter(Boolean))];
	if (!codes.length && !ids.length) return new Map();
	const result = await db.query(`select codigo_cliente client_code,
		coalesce(source_payload->>'id_cliente','') client_id,
		coalesce(nullif(num_os,''),source_payload->>'numero','') number,
		coalesce(source_payload->>'id_ordem_servico',source_payload->>'id','') hubsoft_id,
		coalesce(status,'') status,coalesce(tipo,'') type,data_abertura opened_at,
		coalesce(source_payload->>'id_contrato','') contract_id
		from ordens_servico
		where codigo_cliente=any($1::text[]) or source_payload->>'id_cliente'=any($2::text[])
		order by data_abertura desc nulls last`, [codes, ids]);
	const byClient = new Map();
	for (const row of result.rows) {
		const order = { id: row.hubsoft_id, number: row.number, status: row.status, type: row.type,
			openedAt: row.opened_at, contractId: row.contract_id, hubsoftUrl: hubsoftOrderUrl(row) };
		for (const key of [row.client_id, row.client_code].filter(Boolean)) {
			if (!byClient.has(key)) byClient.set(key, []);
			if (!byClient.get(key).some((item) => item.number === order.number && item.id === order.id)) byClient.get(key).push(order);
		}
	}
	return byClient;
}

const CLIENT_AGING_RANGES = {
	ATE_7: [0, 7],
	"8_A_15": [8, 15],
	"16_A_30": [16, 30],
	"31_A_60": [31, 60],
	"61_A_90": [61, 90],
	"91_A_180": [91, 180],
	ACIMA_180: [181, null],
};

function addClientFilter(params, clauses, value, expression, transform = String) {
	if (value === undefined || value === null || value === "") return;
	params.push(transform(value));
	clauses.push(`${expression} $${params.length}`);
}

function addClientAgingFilter(query, params, where) {
	if (query.aging === "SEM_DATA") {
		where.push("order_opened_at is null");
		return;
	}
	const range = CLIENT_AGING_RANGES[query.aging];
	if (!range) return;
	const [minimum, maximum] = range;
	params.push(minimum);
	where.push(`current_date-order_opened_at::date >= $${params.length}`);
	if (maximum === null) return;
	params.push(maximum);
	where.push(`current_date-order_opened_at::date <= $${params.length}`);
}

function buildClientFilters(query) {
	const where = ["eligible=true", "status<>'STALE'"];
	const having = [];
	const params = [];
	const exact = { regional: "regional", city: "city", neighborhood: "neighborhood", technology: "technology", category: "category", status: "status" };
	for (const [field, column] of Object.entries(exact)) {
		addClientFilter(params, where, query[field], `${column}=`);
	}
	addClientFilter(params, where, query.search, "concat_ws(' ',client_name,client_code,client_id,contract_id,service_order_id,city,regional,neighborhood) ilike", (value) => `%${String(value).trim()}%`);
	addClientFilter(params, where, query.model, "model_name ilike", (value) => `%${String(value).trim()}%`);
	addClientFilter(params, where, query.manufacturer, "manufacturer ilike", (value) => `%${String(value).trim()}%`);
	addClientFilter(params, where, query.contract, "contract_id=");
	addClientFilter(params, where, query.serviceOrder, "service_order_id=");
	if (String(query.onlyUnknown) === "true") where.push("technology='NAO_IDENTIFICADO'");
	addClientAgingFilter(query, params, where);
	addClientFilter(params, having, query.minValue, "sum(current_value) >=", number);
	addClientFilter(params, having, query.maxValue, "sum(current_value) <=", number);
	return { where, having, params };
}

async function listClients(query = {}) {
	const page = Math.max(Number.parseInt(query.page, 10) || 1, 1);
	const pageSize = Math.min(Math.max(Number.parseInt(query.pageSize, 10) || 25, 10), 100);
	const { where, having, params } = buildClientFilters(query);
	const clause = `where ${where.join(" and ")}`; const havingClause = having.length ? `having ${having.join(" and ")}` : "";
	const grouped = `select coalesce(nullif(client_id,''),client_code) id,client_code code,max(client_name) name,max(regional) regional,max(city) city,
		max(neighborhood) neighborhood,count(*)::int equipment,count(*) filter(where technology='AX')::int ax,
		count(*) filter(where technology='AC')::int ac,count(*) filter(where technology='FAST')::int fast,
		count(*) filter(where technology not in ('AX','AC','FAST'))::int other,coalesce(sum(reference_value),0)::numeric reference_value,
		coalesce(sum(current_value),0)::numeric current_value,min(first_seen_at) first_seen_at,max(last_seen_at) last_movement,
		array_remove(array_agg(distinct nullif(contract_id,'')),null) contracts,array_remove(array_agg(distinct nullif(service_order_id,'')),null) service_orders,
		array_agg(distinct status) statuses from patrimonial_assets ${clause}
		group by coalesce(nullif(client_id,''),client_code),client_code ${havingClause}`;
	const sort = { value: "current_value desc", quantity: "equipment desc", age: "first_seen_at", recent: "last_movement desc", name: "name" }[query.sort] || "current_value desc";
	const count = await db.query(`select count(*)::int total from (${grouped}) grouped`, params);
	const result = await db.query(`select * from (${grouped}) grouped order by ${sort},name limit $${params.length+1} offset $${params.length+2}`, [...params,pageSize,(page-1)*pageSize]);
	const total = number(count.rows[0]?.total);
	const ordersByClient = await loadClientOrders(result.rows);
	return { items: result.rows.map((item) => {
		const orders = ordersByClient.get(text(item.id)) || ordersByClient.get(text(item.code)) || [];
		return { ...item, referenceValue:number(item.reference_value), currentValue:number(item.current_value),
			firstSeenAt:item.first_seen_at,lastMovement:item.last_movement,orders,
			serviceOrders:[...new Set([...(item.service_orders || []), ...orders.map((order) => order.number).filter(Boolean)])],
			contracts:[...new Set([...(item.contracts || []), ...orders.map((order) => order.contractId).filter(Boolean)])] };
	}),
		pagination: { page, pageSize, total, totalPages: Math.max(Math.ceil(total/pageSize),1) } };
}

async function listAliases() {
	const result = await db.query("select id,alias_normalized,alias_display,model_key,updated_at,updated_by from patrimonial_model_aliases order by alias_display");
	return result.rows.map((row) => ({ id: row.id, normalized: row.alias_normalized, alias: row.alias_display, modelKey: row.model_key, updatedAt: row.updated_at, updatedBy: row.updated_by }));
}

async function saveAlias(input, user) {
	const alias = text(input.alias); const modelKey = text(input.modelKey);
	if (!alias || !modelKey) { const error = new Error("Alias e modelo de destino sao obrigatorios."); error.statusCode = 400; throw error; }
	const actor = user?.email || user?.uid || "sistema";
	await db.query(`insert into patrimonial_model_aliases(alias_normalized,alias_display,model_key,updated_by)
		values($1,$2,$3,$4) on conflict(alias_normalized) do update set alias_display=excluded.alias_display,
		model_key=excluded.model_key,updated_at=now(),updated_by=excluded.updated_by`, [normalizedAlias(alias), alias, modelKey, actor]);
	const snapshot = await documents.getDocument(SNAPSHOT_PATH); if (snapshot?.data) await saveSnapshot(rebuildSnapshot(snapshot.data, await loadValues()));
	return { ok: true };
}

async function valueHistory(query = {}) {
	const page = Math.max(parseInt(query.page, 10) || 1, 1); const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 25, 10), 100);
	const count = await db.query("select count(*)::int total from patrimonial_value_history");
	const result = await db.query(`select id,source_key,previous_value,current_value,effective_from,changed_at,changed_by,reason
		from patrimonial_value_history order by changed_at desc limit $1 offset $2`, [pageSize, (page-1)*pageSize]);
	return { items: result.rows, pagination: { page, pageSize, total: number(count.rows[0]?.total), totalPages: Math.max(Math.ceil(number(count.rows[0]?.total)/pageSize),1) } };
}

async function adminAudit(query={}) {
	const page=Math.max(parseInt(query.page,10)||1,1);const pageSize=Math.min(Math.max(parseInt(query.pageSize,10)||25,10),100);
	const count=await db.query("select count(*)::int total from patrimonial_admin_audit");
	const result=await db.query(`select id,action,entity_type,entity_id,previous_value,current_value,reason,correlation_id,created_at,created_by
		from patrimonial_admin_audit order by created_at desc limit $1 offset $2`,[pageSize,(page-1)*pageSize]);
	const total=number(count.rows[0]?.total);return{items:result.rows,pagination:{page,pageSize,total,totalPages:Math.max(Math.ceil(total/pageSize),1)}};
}

async function monitoring() {
	const [queue,assets,snapshot]=await Promise.all([queueSummary(),db.query(`select count(*)::int total,count(*) filter(where eligible)::int eligible,
		count(*) filter(where eligible and technology='NAO_IDENTIFICADO')::int unknown,count(*) filter(where eligible and reference_value<=0)::int without_value,
		max(updated_at) last_asset_update from patrimonial_assets where status<>'STALE'`),documents.getDocument(SNAPSHOT_PATH)]);
	const row=assets.rows[0]||{};const eligible=number(row.eligible);
	return{ok:number(queue.failed)===0,generatedAt:new Date().toISOString(),snapshotUpdatedAt:snapshot?.data?.updatedAt||null,lastAssetUpdate:row.last_asset_update||null,
		queue,assets:{total:number(row.total),eligible,unknown:number(row.unknown),withoutValue:number(row.without_value),classificationCoverage:eligible?((eligible-number(row.unknown))/eligible)*100:0,valuationCoverage:eligible?((eligible-number(row.without_value))/eligible)*100:0}};
}

function bulkUnitValue(input, current) {
	if (input.unitValue !== undefined) return Math.max(number(input.unitValue), 0);
	if (input.adjustPercent !== undefined) return current.unitValue * (1 + number(input.adjustPercent) / 100);
	return current.unitValue;
}

function matchesBulkFilters(group, input, values, keys) {
	if (keys.size && !keys.has(group.key)) return false;
	if (input.category && group.type !== input.category) return false;
	if (input.technology && group.technology !== input.technology) return false;
	if (input.onlyUnknown && group.technology !== "NAO_IDENTIFICADO") return false;
	return !(input.onlyWithoutValue && number(values[group.key]?.unitValue));
}

function nextBulkConfig(group, input, values, actor) {
	const current = { ...defaultConfigFor(group, values[group.key] || {}, values), ...(values[group.key] || {}) };
	return {
		current,
		next: {
			...current,
			unitValue: bulkUnitValue(input, current),
			...(input.category ? { manualCategory: input.category } : {}),
			...(input.technology ? { manualTechnology: input.technology } : {}),
			...(input.annualDepreciationPercent !== undefined ? { annualDepreciationPercent: number(input.annualDepreciationPercent) } : {}),
			...(input.residualPercent !== undefined ? { residualPercent: number(input.residualPercent) } : {}),
			updatedBy: actor,
			updatedAt: new Date().toISOString(),
		},
	};
}

async function bulkUpdate(input, user) {
	const snapshot = (await documents.getDocument(SNAPSHOT_PATH))?.data || { groups: [] };
	const values = await loadValues(); const keys = new Set((input.keys || []).map(String));
	const groups = (snapshot.groups || []).map((group) => {
		const item = effectiveItem(normalizeNetworkItem(group.items?.[0] || { model: group.model, type: group.type }), values);
		return { ...group, key: item.catalogKey || group.key || keyFor(group.model), type: item.type, technology: item.technology };
	}).filter((group) => matchesBulkFilters(group, input, values, keys));
	const before = groups.reduce((sum, group) => sum + number(defaultConfigFor(group, values[group.key] || {}, values).unitValue) * number(group.quantity), 0);
	const projected = groups.reduce((sum, group) => {
		const current = defaultConfigFor(group, values[group.key] || {}, values);
		const unit = bulkUnitValue(input, current);
		return sum + unit * number(group.quantity);
	}, 0);
	const preview = { models: groups.length, equipment: groups.reduce((sum, group) => sum + number(group.quantity),0), previousValue: before, projectedValue: projected, difference: projected-before };
	if (input.preview !== false) return preview;
	const actor = user?.email || user?.uid || "sistema"; const client = await db.connect();
	try { await client.query("begin"); for (const group of groups) {
		const { current, next } = nextBulkConfig(group, input, values, actor);
		await client.query(`insert into patrimonial_model_values(source_key,unit_value,annual_depreciation_percent,residual_percent,manual_category,manual_technology,updated_at,updated_by)
			values($1,$2,$3,$4,$5,$6,now(),$7) on conflict(source_key) do update set unit_value=excluded.unit_value,
			annual_depreciation_percent=excluded.annual_depreciation_percent,residual_percent=excluded.residual_percent,
			manual_category=coalesce(excluded.manual_category,patrimonial_model_values.manual_category),manual_technology=coalesce(excluded.manual_technology,patrimonial_model_values.manual_technology),updated_at=now(),updated_by=excluded.updated_by`, [group.key,next.unitValue,next.annualDepreciationPercent,next.residualPercent,next.manualCategory || null,next.manualTechnology || null,actor]);
		await client.query(`insert into patrimonial_value_history(source_key,previous_value,current_value,effective_from,changed_by,reason) values($1,$2::jsonb,$3::jsonb,now(),$4,$5)`, [group.key,JSON.stringify(current),JSON.stringify(next),actor,text(input.reason,"Edicao em massa")]);
	} await client.query(`insert into patrimonial_admin_audit(action,entity_type,entity_id,current_value,reason,created_by) values('BULK_UPDATE','MODEL','MULTIPLE',$1::jsonb,$2,$3)`, [JSON.stringify(preview),text(input.reason),actor]); await client.query("commit"); }
	catch(error){ await client.query("rollback").catch(()=>{}); throw error; } finally { client.release(); }
	const row=await documents.getDocument(SNAPSHOT_PATH); if(row?.data) await saveSnapshot(rebuildSnapshot(row.data,await loadValues()));
	return { ...preview, applied: true };
}

function agingBucket(date, now = new Date()) {
	if (!date || Number.isNaN(new Date(date).getTime())) return "SEM_DATA";
	const days = Math.max(Math.floor((now - new Date(date)) / 86400000), 0);
	if (days <= 7) return "ATE_7";
	if (days <= 15) return "8_A_15";
	if (days <= 30) return "16_A_30";
	if (days <= 60) return "31_A_60";
	if (days <= 90) return "61_A_90";
	if (days <= 180) return "91_A_180";
	return "ACIMA_180";
}

async function computeAnalytics() {
	const base = "eligible=true and status<>'STALE'";
	const aging = `case when order_opened_at is null then 'SEM_DATA' when current_date-order_opened_at::date<=7 then 'ATE_7'
		when current_date-order_opened_at::date<=15 then '8_A_15' when current_date-order_opened_at::date<=30 then '16_A_30'
		when current_date-order_opened_at::date<=60 then '31_A_60' when current_date-order_opened_at::date<=90 then '61_A_90'
		when current_date-order_opened_at::date<=180 then '91_A_180' else 'ACIMA_180' end`;
	const groupQuery = (expression) => db.query(`select coalesce(nullif(${expression},''),'Nao informado') name,
		count(distinct coalesce(nullif(client_id,''),client_code))::int clients,count(*)::int equipment,
		coalesce(sum(reference_value),0)::numeric reference_value,coalesce(sum(current_value),0)::numeric current_value,
		count(*) filter(where technology='AX')::int ax,count(*) filter(where technology='AC')::int ac,
		count(*) filter(where technology='FAST')::int fast,count(*) filter(where technology='NAO_IDENTIFICADO')::int unknown
		from patrimonial_assets where ${base} group by 1 order by current_value desc`);
	const [summaryResult, technologiesResult, categoriesResult, regionalsResult, citiesResult, neighborhoodsResult, agingResult, recovery, queue, deliveries, statusRows, recoveryPeriodsResult] = await Promise.all([
		db.query(`select count(*)::int equipment,count(distinct coalesce(nullif(client_id,''),client_code))::int clients,
			coalesce(sum(reference_value),0)::numeric reference_value,coalesce(sum(current_value),0)::numeric current_value,
			count(*) filter(where reference_value<=0)::int without_value,count(*) filter(where order_opened_at is null)::int without_age,
			count(*) filter(where regional is null or regional='' or regional='Sem Regional')::int without_regional,
			count(*) filter(where technology='NAO_IDENTIFICADO')::int unknown from patrimonial_assets where ${base}`),
		groupQuery("technology"), groupQuery("category"), groupQuery("regional"), groupQuery("city"), groupQuery("neighborhood"), groupQuery(aging),
		recoveredSummary(), queueSummary(), deliveryControl(), db.query(`select status,count(*)::int equipment,coalesce(sum(reference_value),0)::numeric reference_value,
			coalesce(sum(current_value),0)::numeric current_value from patrimonial_assets where ${base} group by status`),
		db.query(`with recovered as (
			select closed_at occurred_at,
				case when equipment_type in ('FAST','AC','AX') then coalesce(equipment_unit_value,0) else 0 end value
			from equipment_recovery_snapshots
			union all
			select source_date occurred_at,
				case raw_excerpt->>'equipment_type' when 'FAST' then 105 when 'AC' then 150 when 'AX' then 210 else 0 end value
			from hubsoft_sync_records where profile='LOJA' and active=true
		), periods as (
			select
				count(*) filter (where (occurred_at at time zone 'America/Sao_Paulo') >= date_trunc('week', now() at time zone 'America/Sao_Paulo'))::int week_quantity,
				coalesce(sum(value) filter (where (occurred_at at time zone 'America/Sao_Paulo') >= date_trunc('week', now() at time zone 'America/Sao_Paulo')),0)::numeric week_value,
				count(*) filter (where (occurred_at at time zone 'America/Sao_Paulo') >= date_trunc('month', now() at time zone 'America/Sao_Paulo'))::int month_quantity,
				coalesce(sum(value) filter (where (occurred_at at time zone 'America/Sao_Paulo') >= date_trunc('month', now() at time zone 'America/Sao_Paulo')),0)::numeric month_value,
				count(*) filter (where (occurred_at at time zone 'America/Sao_Paulo') >= date_trunc('year', now() at time zone 'America/Sao_Paulo'))::int year_quantity,
				coalesce(sum(value) filter (where (occurred_at at time zone 'America/Sao_Paulo') >= date_trunc('year', now() at time zone 'America/Sao_Paulo')),0)::numeric year_value
			from recovered
		)
		select periods.*,
			coalesce((select coalesce((data->>'totalOS')::int,0)+coalesce((data->'onnet'->>'totalOS')::int,0)
				from app_documents where collection_path='dashboard'
				and document_id=(array['Janeiro','Fevereiro','Marco','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'])[extract(month from now() at time zone 'America/Sao_Paulo')::int]
				limit 1), periods.month_quantity)::int month_quantity
		from periods`),
	]);
	const normalizeRows = (result) => result.rows.map((row) => ({ ...row, referenceValue:number(row.reference_value), currentValue:number(row.current_value) }));
	const summaryRow = summaryResult.rows[0] || {};
	const recoveryPeriods = normalizeRecoveryPeriods(recoveryPeriodsResult.rows[0]);
	const payload={ generatedAt:new Date().toISOString(), source:"patrimonial_assets", summary:{ equipment:number(summaryRow.equipment),clients:number(summaryRow.clients),referenceValue:number(summaryRow.reference_value),currentValue:number(summaryRow.current_value),withoutValue:number(summaryRow.without_value),withoutAge:number(summaryRow.without_age),withoutRegional:number(summaryRow.without_regional),unknown:number(summaryRow.unknown)}, technologies:normalizeRows(technologiesResult),categories:normalizeRows(categoriesResult),regionals:normalizeRows(regionalsResult),cities:normalizeRows(citiesResult),neighborhoods:normalizeRows(neighborhoodsResult),aging:normalizeRows(agingResult),recovery:{...recovery,periods:recoveryPeriods},queue,deliveries };
	payload.portfolioStatus = Object.fromEntries(statusRows.rows.map((row)=>[row.status,{equipment:row.equipment,referenceValue:number(row.reference_value),currentValue:number(row.current_value)}]));
	await db.query(`insert into patrimonial_daily_snapshots(snapshot_date,payload,created_at) values((now() at time zone 'America/Sao_Paulo')::date,$1::jsonb,now()) on conflict(snapshot_date) do update set payload=excluded.payload,created_at=excluded.created_at`,[JSON.stringify(payload)]);
	return payload;
}

function normalizeRecoveryPeriods(row = {}) {
	return {
		week: { quantity: number(row.week_quantity), value: number(row.week_value) },
		month: { quantity: number(row.month_quantity), value: number(row.month_value) },
		year: { quantity: number(row.year_quantity), value: number(row.year_value) },
	};
}

async function analytics() {
	if (analyticsCache) {
		if (analyticsCache.expiresAt <= Date.now() && !analyticsPromise) void refreshAnalytics().catch(() => {});
		return analyticsCache.payload;
	}
	return refreshAnalytics();
}

async function refreshAnalytics() {
	if (analyticsPromise) return analyticsPromise;
	analyticsPromise = computeAnalytics().then((payload) => {
		analyticsCache = { payload, expiresAt: Date.now() + READ_CACHE_TTL_MS };
		return payload;
	}).finally(() => { analyticsPromise = null; });
	return analyticsPromise;
}

const operationalEvents=`(select e.*,coalesce(o.closed,e.occurred_at) as competence from cad_events e left join cad_orders o on e.source_type='CAD_XLSX' and o.receipt=-e.id where e.source_type is distinct from 'CAD_XLSX' or o.receipt is not null)`;
async function listMovements(query={}) {
	const page=Math.max(parseInt(query.page,10)||1,1); const pageSize=Math.min(Math.max(parseInt(query.pageSize,10)||25,10),100);
	const where=[]; const params=[]; if(query.type){params.push(query.type);where.push(`event.event_type=$${params.length}`);} if(query.start){params.push(query.start);where.push(`event.competence>=$${params.length}::date::timestamp at time zone 'America/Sao_Paulo'`);} if(query.end){params.push(query.end);where.push(`event.competence<$${params.length}::date::timestamp at time zone 'America/Sao_Paulo' + interval '1 day'`);} const clause=where.length?`where ${where.join(" and ")}`:"";
	const count=await db.query(`select count(*)::int total from ${operationalEvents} event ${clause}`,params); const values=[...params,pageSize,(page-1)*pageSize];
	const result=await db.query(`select event.id,event.event_key,event.asset_identity,event.event_type,event.source_type,event.source_id,event.occurred_at,
		event.reference_value,event.depreciated_value,event.valuation_snapshot,
		event.payload || jsonb_strip_nulls(jsonb_build_object('clientName',coalesce(nullif(event.payload->>'clientName',''),asset.client_name),
			'product',coalesce(nullif(event.payload->>'product',''),asset.model_name),'osNumber',coalesce(nullif(event.payload->>'osNumber',''),asset.service_order_id),
			'technician',nullif(event.payload->>'technician',''))) payload,event.created_by
		from ${operationalEvents} event left join patrimonial_assets asset on asset.asset_identity=event.asset_identity
		${clause} order by event.occurred_at desc limit $${params.length+1} offset $${params.length+2}`,values);
	return {items:result.rows,pagination:{page,pageSize,total:number(count.rows[0]?.total),totalPages:Math.max(Math.ceil(number(count.rows[0]?.total)/pageSize),1)}};
}

async function listAssets(query={}) {
	const page=Math.max(parseInt(query.page,10)||1,1); const pageSize=Math.min(Math.max(parseInt(query.pageSize,10)||100,10),1000);
	const where=["status <> 'STALE'"]; const params=[];
	if(String(query.includeComplementary)!=="true") where.push("eligible=true");
	for (const [field,column] of Object.entries({category:"category",technology:"technology",regional:"regional",city:"city",status:"status"})) {
		if(query[field]) { params.push(query[field]); where.push(`${column}=$${params.length}`); }
	}
	if(query.search){params.push(`%${String(query.search).trim()}%`);where.push(`concat_ws(' ',client_code,client_name,model_name,mac_masked,serial_masked) ilike $${params.length}`);}
	if(String(query.withCoordinates)==="true") where.push("latitude is not null and longitude is not null");
	if(String(query.recovered)==="true") where.push("status in ('RECOVERED_STORE','RECOVERED')");
	const clause=`where ${where.join(" and ")}`;
	const count=await db.query(`select count(*)::int total from patrimonial_assets ${clause}`,params);
	const result=await db.query(`select asset_identity,client_id,client_code,client_name,contract_id,service_id,service_order_id,
		model_key,model_name,manufacturer,category,technology,mac_masked,serial_masked,regional,city,neighborhood,latitude,longitude,
		order_opened_at,entry_date,entry_date_source,status,physical_status,reference_value,current_value,first_seen_at,last_seen_at,recovered_at
		from patrimonial_assets ${clause} order by current_value desc nulls last,client_name limit $${params.length+1} offset $${params.length+2}`,[...params,pageSize,(page-1)*pageSize]);
	const total=number(count.rows[0]?.total);
	return {items:result.rows,pagination:{page,pageSize,total,totalPages:Math.max(Math.ceil(total/pageSize),1)}};
}

async function updateAssetDisposition(identity,input,user) {
	const allowed=new Set(["AWAITING_INSPECTION","REUSABLE","MAINTENANCE","IRRECOVERABLE","WRITTEN_OFF","UNKNOWN"]);
	const physicalStatus=text(input.physicalStatus).toUpperCase();
	const reason=text(input.reason);
	if(!allowed.has(physicalStatus)){const error=new Error("Situacao fisica invalida.");error.statusCode=400;throw error;}
	if(!reason){const error=new Error("Informe o motivo da alteracao.");error.statusCode=400;throw error;}
	const actor=user?.email||user?.uid||"sistema";const client=await db.connect();
	try{
		await client.query("begin");
		const current=await client.query("select * from patrimonial_assets where asset_identity=$1 for update",[identity]);
		if(!current.rows[0]){const error=new Error("Equipamento patrimonial nao encontrado.");error.statusCode=404;throw error;}
		const asset=current.rows[0];
		if(!String(asset.status).startsWith("RECOVERED")){const error=new Error("A destinacao fisica so pode ser alterada apos recuperacao confirmada.");error.statusCode=409;throw error;}
		await client.query("update patrimonial_assets set physical_status=$2,updated_at=now() where asset_identity=$1",[identity,physicalStatus]);
		const occurredAt=new Date().toISOString(); const eventType=physicalStatus==="WRITTEN_OFF"?"WRITE_OFF":"DISPOSITION_CHANGED";
		await client.query(`insert into patrimonial_asset_events(event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_by)
			values($1,$2,$3,'PATRIMONIAL_ADMIN',$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,[`disposition:${identity}:${occurredAt}`,identity,eventType,physicalStatus,occurredAt,asset.reference_value,asset.current_value,JSON.stringify(asset.valuation_snapshot||{}),JSON.stringify({previousPhysicalStatus:asset.physical_status,currentPhysicalStatus:physicalStatus,reason}),actor]);
		await client.query(`insert into patrimonial_admin_audit(action,entity_type,entity_id,previous_value,current_value,reason,created_by)
			values('DISPOSITION','ASSET',$1,$2::jsonb,$3::jsonb,$4,$5)`,[identity,JSON.stringify({physicalStatus:asset.physical_status}),JSON.stringify({physicalStatus}),reason,actor]);
		await client.query("commit"); broadcastRealtime("patrimonio",{action:"DISPOSITION_CHANGED",assetIdentity:identity,physicalStatus,updatedAt:occurredAt});
		return{ok:true,assetIdentity:identity,physicalStatus};
	}catch(error){await client.query("rollback").catch(()=>{});throw error;}finally{client.release();}
}

async function listGoals() {
	const result=await db.query("select id,scope_type,scope_value,metric,period_start,period_end,target_value,active,created_at,updated_at,updated_by from patrimonial_goals order by active desc,period_end desc,scope_type,scope_value");
	return result.rows;
}

async function saveGoal(input,user) {
	const scopeType=text(input.scopeType,"GLOBAL").toUpperCase(); const scopeValue=text(input.scopeValue); const metric=text(input.metric,"RECOVERED_VALUE").toUpperCase();
	const start=text(input.periodStart); const end=text(input.periodEnd); const target=Math.max(number(input.targetValue),0); const actor=user?.email||user?.uid||"sistema";
	if(!start||!end||new Date(start)>new Date(end)){const error=new Error("Periodo da meta invalido.");error.statusCode=400;throw error;}
	const result=await db.query(`insert into patrimonial_goals(scope_type,scope_value,metric,period_start,period_end,target_value,active,updated_by)
		values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(scope_type,scope_value,metric,period_start,period_end) do update set
		target_value=excluded.target_value,active=excluded.active,updated_at=now(),updated_by=excluded.updated_by returning *`,[scopeType,scopeValue,metric,start,end,target,input.active!==false,actor]);
	await db.query(`insert into patrimonial_admin_audit(action,entity_type,entity_id,current_value,reason,created_by) values('UPSERT','GOAL',$1,$2::jsonb,$3,$4)`,[String(result.rows[0].id),JSON.stringify(result.rows[0]),text(input.reason),actor]);
	return result.rows[0];
}

async function recoveryPriorities(query={}) {
	const limit=Math.min(Math.max(parseInt(query.limit,10)||100,10),500);
	const result=await db.query(`select asset_identity,client_id,client_code,client_name,model_name,category,technology,regional,city,
		entry_date,reference_value,current_value,service_order_id,
		round((coalesce(current_value,0)*0.55 + least(extract(epoch from (now()-coalesce(entry_date,first_seen_at)))/86400,365)*0.25 +
		case technology when 'AX' then 100 when 'AC' then 70 when 'FAST' then 30 else 0 end*0.20)::numeric,2) priority_score
		from patrimonial_assets where status='PENDING' and eligible=true
		order by priority_score desc,current_value desc nulls last limit $1`,[limit]);
	return {items:result.rows,weights:{value:55,age:25,technology:20},generatedAt:new Date().toISOString()};
}

async function assetsXlsx(query={}) {
	const XLSX = require("xlsx");
	const first=await listAssets({...query,page:1,pageSize:1000}); const items=[...first.items];
	for(let page=2;page<=first.pagination.totalPages;page+=1){const next=await listAssets({...query,page,pageSize:1000});items.push(...next.items);}
	const rows=items.map((item)=>({Cliente:item.client_name,Codigo:item.client_code,Regional:item.regional,Cidade:item.city,Bairro:item.neighborhood,
		Modelo:item.model_name,Fabricante:item.manufacturer,Categoria:item.category,Tecnologia:item.technology,Entrada:item.entry_date||"",
		ValorReferencia:number(item.reference_value),ValorAtual:number(item.current_value),Status:item.status}));
	const workbook=XLSX.utils.book_new(); const sheet=XLSX.utils.json_to_sheet(rows);
	XLSX.utils.book_append_sheet(workbook,sheet,"Patrimonio");
	return XLSX.write(workbook,{type:"buffer",bookType:"xlsx"});
}

async function executivePdf() {
	const PDFDocument = require("pdfkit");
	const data=await analytics();
	return new Promise((resolve,reject)=>{const chunks=[];const pdf=new PDFDocument({size:"A4",margin:46,info:{Title:"REVO - Relatorio patrimonial"}});
		pdf.on("data",(chunk)=>chunks.push(chunk));pdf.on("end",()=>resolve(Buffer.concat(chunks)));pdf.on("error",reject);
		pdf.fillColor("#0b2b50").fontSize(22).text("REVO | Central Patrimonial");pdf.moveDown(.3).fillColor("#64748b").fontSize(10).text(`Gerado em ${new Date(data.generatedAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}`);
		pdf.moveDown(1).fillColor("#111827").fontSize(15).text("Resumo executivo");
		for(const [label,value] of [["Equipamentos",data.summary.equipment],["Clientes",data.summary.clients],["Patrimonio bruto",data.summary.referenceValue],["Patrimonio depreciado",data.summary.currentValue],["Sem classificacao",data.summary.unknown],["Fila HubSoft",data.queue.pending]]) pdf.fontSize(11).fillColor("#334155").text(`${label}: ${typeof value==="number"?value.toLocaleString("pt-BR",{maximumFractionDigits:2}):value}`);
		pdf.moveDown(1).fontSize(15).fillColor("#111827").text("Tecnologias");for(const row of data.technologies.slice(0,10)) pdf.fontSize(10).fillColor("#334155").text(`${row.name}: ${row.equipment} equipamento(s) | R$ ${number(row.currentValue).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})}`);
		pdf.end();});
}

async function reconciliationSummary() {
	const snapshot=(await documents.getDocument(SNAPSHOT_PATH))?.data||{groups:[]}; const values=await loadValues(); const items=(snapshot.groups||[]).flatMap((group)=>group.items||[]).map(normalizeNetworkItem).map((item)=>effectiveItem(item,values));
	const identities=new Map(); for(const item of items){const identity=assetIdentity(item);if(identity) identities.set(identity,(identities.get(identity)||0)+1);}
	const duplicateIdentities=[...identities.entries()].filter(([,count])=>count>1);
	return {generatedAt:new Date().toISOString(),total:items.length,eligible:items.filter((item)=>item.eligible).length,duplicateIdentities:duplicateIdentities.length,withoutIdentity:items.filter((item)=>!assetIdentity(item)).length,withoutClient:items.filter((item)=>!text(item.clientId,item.clientCode)).length,withoutService:items.filter((item)=>!item.serviceId).length,withoutClassification:items.filter((item)=>item.technology==="NAO_IDENTIFICADO"||item.type==="NAO_IDENTIFICADO").length,withoutValue:items.filter((item)=>!number(defaultConfigFor(item,values[item.catalogKey||keyFor(item.model)]||{},values).unitValue)).length,queue:await queueSummary()};
}

async function historicalSnapshots(query={}) {
	const limit=Math.min(Math.max(parseInt(query.limit,10)||90,1),366);
	const result=await db.query("select snapshot_date,payload,created_at from patrimonial_daily_snapshots order by snapshot_date desc limit $1",[limit]);
	return result.rows.map((row)=>({date:row.snapshot_date,createdAt:row.created_at,summary:row.payload?.summary||{},recovery:row.payload?.recovery||{},deliveries:row.payload?.deliveries||{}}));
}

async function patrimonialBalance(query={}) {
	const start=text(query.start)||new Date(new Date().getFullYear(),new Date().getMonth(),1).toISOString().slice(0,10); const end=text(query.end)||new Date().toISOString().slice(0,10);
	const [events, delivered, importedMovements] = await Promise.all([
		db.query(`select event_type,count(*)::int quantity,coalesce(sum(reference_value),0)::numeric reference_value,coalesce(sum(depreciated_value),0)::numeric depreciated_value from ${operationalEvents} e where (competence at time zone 'America/Sao_Paulo')::date between $1::date and $2::date group by event_type`,[start,end]),
		db.query(`select count(*)::int technical_deliveries,count(distinct nullif(trim(os_number),''))::int withdrawals,
			count(*) filter(where equipment_type in ('FAST','AC','AX') and coalesce(equipment_unit_value,0)>0)::int valued_deliveries,
			count(*) filter(where equipment_type not in ('FAST','AC','AX') or coalesce(equipment_unit_value,0)<=0)::int without_value,
			coalesce(sum(equipment_unit_value) filter(where equipment_type in ('FAST','AC','AX') and coalesce(equipment_unit_value,0)>0),0)::numeric recovered_value
			from equipment_recovery_snapshots where closed_at >= $1::date and closed_at < $2::date+interval '1 day'`,[start,end]),
		db.query(`select count(*)::int total from movimentacoes_estoque`),
	]);
	const current=await analytics(); const recovery=delivered.rows[0]||{}; const recovered=number(recovery.recovered_value);
	return {start,end,openingBalance:null,newEntries:null,reactivations:null,recoveries:recovered,writeOffs:null,depreciation:null,revaluations:null,closingBalance:current.summary.currentValue,events:events.rows,recoveryCoverage:{technicalDeliveries:number(recovery.technical_deliveries),valuedDeliveries:number(recovery.valued_deliveries),withoutValue:number(recovery.without_value),storeDeliveries:current.deliveries?.storeTotal||0,importedMovements:number(importedMovements.rows[0]?.total),warehouseCustody:current.recovery?.storeTotal||0,technicianCustody:current.recovery?.technicianTotal||0},economicBenefit:{status:recovered>0?"PARCIAL":"INDISPONIVEL",value:recovered},...require("./withdrawalRoi")(number(recovery.withdrawals),recovered,number(recovery.valued_deliveries))};
}

function csvCell(value){const content=String(value??"");return /[";,\n]/.test(content)?`"${content.replaceAll('"','""')}"`:content;}
async function clientsCsv(query={}) {
	const result=await listClients({...query,page:1,pageSize:100});
	const all=[...result.items]; let page=2; while(page<=result.pagination.totalPages){const next=await listClients({...query,page,pageSize:100});all.push(...next.items);page++;}
	const header=["Cliente","Codigo","Regional","Cidade","Equipamentos","AX","AC","FAST","Valor de referencia","Valor depreciado"];
	return [header,...all.map((item)=>[item.name,item.code,item.regional,item.city,item.equipment,item.ax||0,item.ac||0,item.fast||0,number(item.referenceValue).toFixed(2),number(item.currentValue).toFixed(2)])].map((row)=>row.map(csvCell).join(";")).join("\n");
}

function marketSuggestion(model) {
	return MARKET_REFERENCE.pattern.test(model || "") ? MARKET_REFERENCE : null;
}

module.exports = { adminAudit, analytics, assetsXlsx, bulkUpdate, clientDetails, clientsCsv, dashboard, executivePdf, historicalSnapshots, listAliases, listAssets, listCatalogOptions, listClients, listGoals, listMovements, listSyncQueue, marketSuggestion, monitoring, patrimonialBalance, queueSummary, reconciliationSummary, recoveryPriorities, resolveHubsoftClientUrl, saveAlias, saveCatalogOption, saveGoal, saveValue, startIncrementalSync, startSync, startWorker, stopWorker, syncClientMovements, updateAssetDisposition, valueHistory, status: () => status, __testables: { aggregate, agingBucket, arrayFrom, assetIdentity, classifyCategory, classifyTechnology, defaultConfigFor, depreciationValue, effectiveItem, filterDashboard, normalizeNetworkItem, normalizeProduct, normalizeRecoveryPeriods, persistAssets, rebuildSnapshot, summarizeDashboardDocuments, technicalProfile, withDistributedSyncLock } };
