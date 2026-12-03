const db = require("../db");
const movimentacoesRepository = require("../movimentacoesRepository");
const metrics = require("../metrics");
const {
	classifyEquipmentByServiceSpeed,
	cleanText,
	featureEnabled,
	isNewProductionOsType,
	productionOsTypeIds,
	normalizeText,
} = require("../hubsoftOsRules");

const TIME_ZONE = "America/Sao_Paulo";
const META_PROFILES = ["META_D0", "META_D_MINUS_ONE", "META_AUDIT_DAILY"];
const DEFAULT_EQUIPMENT_VALUES = { FAST: 105, AC: 150, AX: 210 };
const MATCH_WINDOW_DAYS = Number(process.env.EQUIPMENT_MATCH_WINDOW_DAYS || 21);
const AUTO_RECONCILE_INTERVAL_MS = Math.max(
	Number(process.env.EQUIPMENT_AUTO_RECONCILE_INTERVAL_MS || 5 * 60 * 1000),
	30_000,
);
let automaticReconciliationRunning = false;

function normalizeLimit(value, fallback = 20, max = 500) {
	const parsed = Number.parseInt(value, 10);
	if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
	return Math.min(parsed, max);
}

function technicianPagination(query = {}) {
	const page = normalizePage(query.page);
	const limit = [25, 50, 100].includes(Number(query.limit)) ? Number(query.limit) : 25;
	return { page, limit, offset: (page - 1) * limit };
}

function normalizePage(value) {
	const parsed = Number.parseInt(value, 10);
	if (!Number.isFinite(parsed) || parsed <= 0) return 1;
	return parsed;
}

function normalizeDate(value) {
	const text = cleanText(value);
	return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function normalizeEquipment(value) {
	const text = cleanText(value).toUpperCase();
	return ["FAST", "AC", "AX", "UNKNOWN"].includes(text) ? text : "";
}

function normalizeRecoveryStatus(value) {
	const text = cleanText(value).toUpperCase();
	const aliases = {
		DEVOLVIDO: "MATCHED",
		PENDENTE: "PENDING",
		PROVAVEL: "PROBABLE",
		"DEVOLUCAO PROVAVEL": "PROBABLE",
		"DEVOLUÇÃO PROVÁVEL": "PROBABLE",
		"NAO CLASSIFICADO": "UNCLASSIFIED",
		"NÃO CLASSIFICADO": "UNCLASSIFIED",
		"NAO LOCALIZADO": "NOT_FOUND",
		"NÃO LOCALIZADO": "NOT_FOUND",
	};
	return aliases[text] || text;
}

function normalizeOrderNumber(value) {
	return cleanText(value).replace(/\D/g, "");
}

function normalizeClientName(value) {
	return normalizeText(
		cleanText(value).replace(/^\s*(?:\(\d+\)|\d+[-\s|:]+)\s*/, ""),
	)
		.replace(/[^A-Z0-9]/g, "");
}

function snapshotClientName(snapshot = {}) {
	const raw = snapshot.raw_snapshot || snapshot.rawSnapshot || {};
	const excerpt = raw.rawExcerpt || raw.raw_excerpt || {};
	return normalizeClientName(
		excerpt.cliente_nome ||
			excerpt.nome_cliente ||
			excerpt.cliente?.nome_razaosocial ||
			excerpt.cliente?.nome ||
			"",
	);
}

function asArray(value) {
	if (Array.isArray(value)) return value;
	if (value === undefined || value === null || value === "") return [];
	return String(value)
		.split(",")
		.map((item) => cleanText(item))
		.filter(Boolean);
}

function defaultDateRange(query = {}) {
	const today = new Intl.DateTimeFormat("en-CA", {
		timeZone: TIME_ZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date());
	const startDate = normalizeDate(query.start_date || query.startDate) || today;
	const endDate = normalizeDate(query.end_date || query.endDate) || startDate;
	return startDate > endDate
		? { startDate: endDate, endDate: startDate }
		: { startDate, endDate };
}

function saoPauloClock(now = new Date()) {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", {
			timeZone: TIME_ZONE,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		})
			.formatToParts(now)
			.map((part) => [part.type, part.value]),
	);
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		time: `${parts.hour}:${parts.minute}`,
	};
}

function shiftIsoDate(isoDate, days) {
	const date = new Date(`${isoDate}T12:00:00.000Z`);
	date.setUTCDate(date.getUTCDate() + Number(days || 0));
	return date.toISOString().slice(0, 10);
}

function technicianKeyFromRaw(raw = {}) {
	const technicians = Array.isArray(raw.tecnicos) ? raw.tecnicos : [];
	const first = technicians[0] || {};
	return {
		id: cleanText(first.id),
		name: cleanText(first.name),
		normalizedName: normalizeText(first.name),
	};
}

function readPath(source, path) {
	return path.split(".").reduce((current, key) => {
		if (current === undefined || current === null) return undefined;
		return current[key];
	}, source);
}

function collectServiceCandidates(raw = {}) {
	const candidates = [
		raw.servico,
		raw.numero_plano,
		raw.plano,
		raw.nome_plano,
		raw.velocidade,
		raw.velocidade_download,
		raw.download,
		raw.download_speed,
		raw?.cliente_servico?.display,
		raw?.cliente_servico?.descricao,
		raw?.cliente_servico?.numero_plano,
		raw?.cliente_servico?.plano?.descricao,
		raw?.cliente_servico?.servico?.descricao,
		raw?.servico?.descricao,
		raw?.plano?.descricao,
		readPath(raw, "raw.servico"),
		readPath(raw, "raw.numero_plano"),
		readPath(raw, "raw.cliente_servico.display"),
		readPath(raw, "raw.cliente_servico.descricao"),
		readPath(raw, "raw.cliente_servico.plano.descricao"),
	];
	return [...new Set(candidates.map(cleanText).filter(Boolean))];
}

function classifySnapshotService(raw = {}) {
	const candidates = collectServiceCandidates(raw);
	for (const candidate of candidates) {
		const classification = classifyEquipmentByServiceSpeed(candidate);
		if (classification.equipmentType !== "UNKNOWN") {
			return { ...classification, serviceName: candidate, candidates };
		}
	}
	const fallback = candidates[0] || "";
	return {
		...classifyEquipmentByServiceSpeed(fallback),
		serviceName: fallback,
		candidates,
	};
}

function movementDestinationTechnician(observation = "") {
	return cleanText(String(observation || "").match(/Destino:\s*T[eé]cnico:\s*([^|\r\n]+)/i)?.[1]);
}

function movementTechnician(row = {}) {
	const raw = row.raw_payload || {};
	const destinationName = movementDestinationTechnician(row.observacao_raw);
	return {
		id: cleanText(
			raw.tecnicoId ||
				raw.tecnico_id ||
				raw.tecnico?.id ||
				raw.usuario_recebedor?.id ||
				"",
		),
		name: cleanText(
			raw.tecnicoNome ||
				raw.tecnico_nome ||
				raw.tecnico?.nome ||
				destinationName ||
				row.registrado_por ||
				raw.usuarioRecebedorNome ||
				"",
		),
		normalizedName: normalizeText(
			raw.tecnicoNome ||
				raw.tecnico_nome ||
				raw.tecnico?.nome ||
				destinationName ||
				row.registrado_por ||
				raw.usuarioRecebedorNome ||
				"",
		),
	};
}

function movementQuantity(row = {}) {
	const raw = row.raw_payload || {};
	const value = Number(raw.quantidade || raw.quantity || row.quantidade || 1);
	return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 1;
}

function mapJob(row = {}) {
	if (!row) return null;
	return {
		id: row.id,
		status: row.status,
		mode: row.mode,
		dateStart: row.date_start,
		dateEnd: row.date_end,
		startedAt: row.started_at,
		finishedAt: row.finished_at,
		createdBy: row.created_by,
		errorMessage: row.error_message,
		summary: row.summary || {},
	};
}

async function updateJob(jobId, patch = {}) {
	const fields = [];
	const params = [jobId];
	function set(column, value) {
		params.push(value);
		fields.push(`${column} = $${params.length}`);
	}
	if (patch.status !== undefined) set("status", patch.status);
	if (patch.finishedAt !== undefined) set("finished_at", patch.finishedAt);
	if (patch.errorMessage !== undefined) set("error_message", patch.errorMessage);
	if (patch.summary !== undefined) {
		params.push(JSON.stringify(patch.summary || {}));
		fields.push(`summary = coalesce(summary, '{}'::jsonb) || $${params.length}::jsonb`);
	}
	if (!fields.length) return getJob(jobId);
	await db.query(
		`update equipment_recovery_jobs set ${fields.join(", ")} where id = $1`,
		params,
	);
	return getJob(jobId);
}

async function getJob(jobId) {
	const result = await db.query(
		`select * from equipment_recovery_jobs where id = $1`,
		[jobId],
	);
	return mapJob(result.rows[0]);
}

async function getLatestJob() {
	const result = await db.query(
		`select *
		 from equipment_recovery_jobs
		 order by started_at desc
		 limit 1`,
	);
	return mapJob(result.rows[0]);
}

async function getEquipmentValues() {
	const result = await db.query(
		`select distinct on (categoria)
			categoria,
			produto_nome,
			valor
		 from movimentacoes_produtos_config
		 where categoria in ('FAST','AC','AX')
		   and valor is not null
		 order by categoria, atualizado_em desc nulls last, produto_nome`,
	);
	const values = new Map(
		Object.entries(DEFAULT_EQUIPMENT_VALUES).map(([category, value]) => [
			category,
			{ value, productName: null, source: "default" },
		]),
	);
	for (const row of result.rows) {
		values.set(row.categoria, {
			value: row.valor === null ? null : Number(row.valor),
			productName: row.produto_nome,
			source: "movimentacoes_produtos_config",
		});
	}
	return values;
}

function sourceRecordsWhere(params, query = {}) {
	const { startDate, endDate } = defaultDateRange(query);
	const clauses = [
		`profile = any($${params.push(META_PROFILES)}::text[])`,
		"active = true",
		`source_date >= ($${params.push(startDate)}::date::timestamp at time zone '${TIME_ZONE}')`,
		`source_date < (($${params.push(endDate)}::date + interval '1 day')::timestamp at time zone '${TIME_ZONE}')`,
		`(raw_excerpt->>'id_tipo_ordem_servico')::int = any($${params.push([
			...productionOsTypeIds(),
		])}::int[])`,
	];
	if (query.technician_id || query.technicianId) {
		clauses.push(`raw_excerpt #>> '{tecnicos,0,id}' = $${params.push(String(query.technician_id || query.technicianId))}`);
	}
	if (query.city) {
		clauses.push(`lower(coalesce(source_city, '')) = lower($${params.push(query.city)})`);
	}
	return {
		where: clauses.join("\n\t\tand "),
		startDate,
		endDate,
	};
}

function sourceRecordsCte(where) {
	return `ranked_records as (
		select
			*,
			row_number() over (
				partition by hubsoft_id
				order by
					case profile
						when 'META_D0' then 1
						when 'META_D_MINUS_ONE' then 2
						when 'META_AUDIT_DAILY' then 3
						else 9
					end,
					updated_at desc nulls last
			) as recovery_record_order
		from hubsoft_sync_records
		where ${where}
	), records as (
		select * from ranked_records where recovery_record_order = 1
	)`;
}

function snapshotFromRecord(record, valuesByCategory) {
	const raw = record.raw_excerpt || {};
	const classification = classifySnapshotService(raw);
	const technician = technicianKeyFromRaw(raw);
	const valueConfig = valuesByCategory.get(classification.equipmentType) || {};
	return {
		osRecordId: record.id,
		osId: String(record.hubsoft_id),
		osNumber: record.hubsoft_number,
		osTypeId: Number(raw.id_tipo_ordem_servico || 0) || null,
		osType: record.source_type,
		productionChannel: record.production_channel,
		technicianId: technician.id || record.production_owner_id || null,
		technicianName: technician.name || record.production_owner_name || null,
		technicianNameNormalized: technician.normalizedName || normalizeText(record.production_owner_name),
		cityId: record.source_city_id,
		cityName: record.source_city,
		serviceName: classification.serviceName || raw.servico || raw.numero_plano || "",
		serviceSpeedMbps: classification.speedMbps,
		equipmentType: classification.equipmentType,
		equipmentUnitValue: valueConfig.value ?? null,
		equipmentValueSource: valueConfig.source || null,
		equipmentValueProductName: valueConfig.productName || null,
		closedAt: record.source_date,
		rawSnapshot: {
			classificationReason: classification.reason,
			serviceCandidates: classification.candidates,
			rawService: raw.servico || "",
			rawPlanNumber: raw.numero_plano || "",
			parsedSpeedMbps: classification.speedMbps,
			rawExcerpt: raw,
			isNewProductionOsType: isNewProductionOsType(raw.id_tipo_ordem_servico),
		},
	};
}

async function getSourceRecords(query = {}) {
	const params = [];
	const base = sourceRecordsWhere(params, query);
	const result = await db.query(
		`with ${sourceRecordsCte(base.where)}
		 select *
		 from records
		 order by source_date desc nulls last, hubsoft_number`,
		params,
	);
	return { ...base, records: result.rows };
}

async function getImpact(query = {}) {
	const params = [];
	const { startDate, endDate } = defaultDateRange(query);
	const legacyIds = [1487, 1488, 1495, 5];
	const newIds = [...productionOsTypeIds()].filter((id) => !legacyIds.includes(id));
	const result = await db.query(
		`with base as (
			select distinct on (hubsoft_id)
				hubsoft_id,
				hubsoft_number,
				source_type,
				(raw_excerpt->>'id_tipo_ordem_servico')::int as type_id
			from hubsoft_sync_records
			where profile = any($1::text[])
			  and active = true
			  and source_date >= ($2::date::timestamp at time zone '${TIME_ZONE}')
			  and source_date < (($3::date + interval '1 day')::timestamp at time zone '${TIME_ZONE}')
			order by hubsoft_id, updated_at desc nulls last
		)
		select
			count(*) filter (where type_id = any($4::int[]))::int as legacy_total,
			count(*) filter (where type_id = any($5::int[]))::int as new_types_total,
			count(*) filter (where type_id = any($6::int[]))::int as total_with_new_rule
		from base`,
		[...params, META_PROFILES, startDate, endDate, legacyIds, newIds, [...productionOsTypeIds()]],
	);
	const row = result.rows[0] || {};
	return {
		startDate,
		endDate,
		legacyTotal: Number(row.legacy_total || 0),
		newTypesTotal: Number(row.new_types_total || 0),
		totalWithNewRule: Number(row.total_with_new_rule || 0),
		delta: Number(row.new_types_total || 0),
		featureFlags: {
			newOsTypes: featureEnabled("ENABLE_NEW_OS_TYPES", true),
			equipmentClassification: featureEnabled("ENABLE_EQUIPMENT_CLASSIFICATION", true),
			stockMatch: featureEnabled("ENABLE_STOCK_MATCH", true),
		},
	};
}

async function upsertSnapshots(snapshots = []) {
	const saved = [];
	for (let offset = 0; offset < snapshots.length; offset += 500) {
		const batch = snapshots.slice(offset, offset + 500).map((snapshot) => ({
			os_record_id: snapshot.osRecordId,
			os_id: snapshot.osId,
			os_number: snapshot.osNumber,
			os_type_id: snapshot.osTypeId,
			os_type: snapshot.osType,
			production_channel: snapshot.productionChannel,
			technician_id: snapshot.technicianId,
			technician_name: snapshot.technicianName,
			technician_name_normalized: snapshot.technicianNameNormalized,
			city_id: snapshot.cityId,
			city_name: snapshot.cityName,
			service_name: snapshot.serviceName,
			service_speed_mbps: snapshot.serviceSpeedMbps,
			equipment_type: snapshot.equipmentType,
			equipment_unit_value: snapshot.equipmentUnitValue,
			equipment_value_source: snapshot.equipmentValueSource,
			equipment_value_product_name: snapshot.equipmentValueProductName,
			closed_at: snapshot.closedAt,
			raw_snapshot: snapshot.rawSnapshot || {},
		}));
		const result = await db.query(
			`insert into equipment_recovery_snapshots
				(os_record_id, os_id, os_number, os_type_id, os_type, production_channel,
				 technician_id, technician_name, technician_name_normalized, city_id, city_name,
				 service_name, service_speed_mbps, equipment_type, equipment_unit_value,
				 equipment_value_source, equipment_value_product_name, closed_at, raw_snapshot, calculated_at)
			 select x.os_record_id::uuid, x.os_id, x.os_number, x.os_type_id, x.os_type,
			        x.production_channel, x.technician_id, x.technician_name,
			        x.technician_name_normalized, x.city_id, x.city_name, x.service_name,
			        x.service_speed_mbps, x.equipment_type, x.equipment_unit_value,
			        x.equipment_value_source, x.equipment_value_product_name, x.closed_at,
			        x.raw_snapshot, now()
			   from jsonb_to_recordset($1::jsonb) as x(
				os_record_id text, os_id text, os_number text, os_type_id integer, os_type text,
				production_channel text, technician_id text, technician_name text,
				technician_name_normalized text, city_id text, city_name text, service_name text,
				service_speed_mbps numeric, equipment_type text, equipment_unit_value numeric,
				equipment_value_source text, equipment_value_product_name text,
				closed_at timestamptz, raw_snapshot jsonb)
			 on conflict (os_id) do update set
				os_record_id = excluded.os_record_id, os_number = excluded.os_number,
				os_type_id = excluded.os_type_id, os_type = excluded.os_type,
				production_channel = excluded.production_channel,
				technician_id = excluded.technician_id, technician_name = excluded.technician_name,
				technician_name_normalized = excluded.technician_name_normalized,
				city_id = excluded.city_id, city_name = excluded.city_name,
				service_name = excluded.service_name, service_speed_mbps = excluded.service_speed_mbps,
				equipment_type = excluded.equipment_type,
				equipment_unit_value = excluded.equipment_unit_value,
				equipment_value_source = excluded.equipment_value_source,
				equipment_value_product_name = excluded.equipment_value_product_name,
				closed_at = excluded.closed_at, raw_snapshot = excluded.raw_snapshot,
				calculated_at = now()
			 returning *`,
			[JSON.stringify(batch)],
		);
		saved.push(...result.rows);
	}
	return saved;
}

async function buildMovementInventory() {
	const result = await db.query(
		`select
			m.*,
			c.categoria as equipment_type,
			c.valor as configured_value
		 from movimentacoes_estoque m
		 left join movimentacoes_produtos_config c on c.produto_nome = m.produto_nome
		 order by m.emitido_em asc nulls last, m.criado_em asc`,
	);
	const used = new Map();
	return result.rows.map((row) => ({
		row,
		technician: movementTechnician(row),
		quantity: movementQuantity(row),
		remaining() {
			return Math.max(0, this.quantity - (used.get(row.id) || 0));
		},
		consume() {
			used.set(row.id, (used.get(row.id) || 0) + 1);
		},
	}));
}

function addIndexedMovement(index, key, item) {
	if (!key) return;
	if (!index.has(key)) index.set(key, []);
	index.get(key).push(item);
}

function buildMovementIndex(movements = []) {
	const byOrderNumber = new Map();
	const byClientName = new Map();
	const byCategory = new Map();
	const byCategoryAndTechnicianId = new Map();
	const byCategoryAndTechnicianName = new Map();
	for (const item of movements) {
		const category = item.row.equipment_type;
		const technician = item.technician || movementTechnician(item.row);
		addIndexedMovement(
			byOrderNumber,
			normalizeOrderNumber(item.row.os_numero),
			item,
		);
		addIndexedMovement(
			byClientName,
			normalizeClientName(item.row.parceiro_nome),
			item,
		);
		addIndexedMovement(byCategory, category, item);
		addIndexedMovement(
			byCategoryAndTechnicianId,
			`${category}|${technician.id}`,
			item,
		);
		addIndexedMovement(
			byCategoryAndTechnicianName,
			`${category}|${technician.normalizedName}`,
			item,
		);
	}
	return {
		byOrderNumber,
		byClientName,
		byCategory,
		byCategoryAndTechnicianId,
		byCategoryAndTechnicianName,
	};
}

function daysBetween(left, right) {
	const a = new Date(left);
	const b = new Date(right);
	if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return Infinity;
	return Math.abs(a - b) / 86_400_000;
}

function findAvailableMovement(snapshot, candidates = [], { maxDays = null } = {}) {
	return candidates
		.filter((item) => item.remaining() > 0)
		.filter(
			(item) =>
				maxDays === null ||
				daysBetween(snapshot.closed_at, item.row.emitido_em) <= maxDays,
		)
		.sort(
			(left, right) =>
				daysBetween(snapshot.closed_at, left.row.emitido_em) -
				daysBetween(snapshot.closed_at, right.row.emitido_em),
		)[0];
}

function findMovementMatch(snapshot, movementsOrIndex) {
	if (!featureEnabled("ENABLE_STOCK_MATCH", true)) return null;
	if (!snapshot) return null;
	const technicianName = normalizeText(snapshot.technician_name);
	const technicianId = cleanText(snapshot.technician_id);
	const index = Array.isArray(movementsOrIndex)
		? buildMovementIndex(movementsOrIndex)
		: movementsOrIndex;
	const orderNumber = normalizeOrderNumber(snapshot.os_number);
	const byOrderNumber = orderNumber
		? findAvailableMovement(snapshot, index.byOrderNumber.get(orderNumber) || [])
		: null;
	if (byOrderNumber) {
		return {
			item: byOrderNumber,
			confidence: "CONFIRMED",
			type: "ORDER_NUMBER",
		};
	}
	const clientName = snapshotClientName(snapshot);
	const byClientName = clientName
		? findAvailableMovement(snapshot, index.byClientName.get(clientName) || [])
		: null;
	if (byClientName) {
		return {
			item: byClientName,
			confidence: "CONFIRMED",
			type: "CLIENT_NAME_WINDOW",
		};
	}
	if (snapshot.equipment_type === "UNKNOWN") return null;
	const byId = technicianId
		? findAvailableMovement(
				snapshot,
				index.byCategoryAndTechnicianId.get(
					`${snapshot.equipment_type}|${technicianId}`,
				) || [],
				{ maxDays: MATCH_WINDOW_DAYS },
			)
		: null;
	if (byId) return { item: byId, confidence: "CONFIRMED", type: "TECHNICIAN_ID" };
	const byName = technicianName
		? findAvailableMovement(
				snapshot,
				index.byCategoryAndTechnicianName.get(
					`${snapshot.equipment_type}|${technicianName}`,
				) || [],
				{ maxDays: MATCH_WINDOW_DAYS },
			)
		: null;
	if (byName) {
		return {
			item: byName,
			confidence: "PROBABLE",
			type: "NORMALIZED_NAME_WINDOW",
		};
	}
	return null;
}

async function applyMovementMatches(snapshots) {
	const movements = await buildMovementInventory();
	const movementIndex = buildMovementIndex(movements);
	let matched = 0;
	let probable = 0;
	const updates = [];
	const allocations = [];
	for (let offset = 0; offset < snapshots.length; offset += 1000) {
		await db.query(
			"delete from equipment_recovery_movement_allocations where recovery_id=any($1::uuid[])",
			[snapshots.slice(offset, offset + 1000).map((snapshot) => snapshot.id)],
		);
	}
	for (const snapshot of snapshots) {
		const match = findMovementMatch(snapshot, movementIndex);
		if (!match) {
			updates.push({ id: snapshot.id, return_status: snapshot.equipment_type === "UNKNOWN" ? "UNCLASSIFIED" : "PENDING", match_confidence: "NOT_FOUND" });
			continue;
		}
		match.item.consume();
		if (match.confidence === "CONFIRMED") matched += 1;
		if (match.confidence === "PROBABLE") probable += 1;
		updates.push({ id: snapshot.id, return_status: "MATCHED", match_confidence: match.confidence, match_type: match.type, movement_id: match.item.row.id, movement_at: match.item.row.emitido_em });
		allocations.push({ recovery_id: snapshot.id, movement_id: match.item.row.id, match_confidence: match.confidence, match_type: match.type });
	}
	for (let offset = 0; offset < updates.length; offset += 1000) {
		await db.query(
			`update equipment_recovery_snapshots snapshot
			    set return_status = item.return_status,
			        match_confidence = item.match_confidence,
			        match_type = item.match_type,
			        movement_id = item.movement_id,
			        movement_at = item.movement_at,
			        calculated_at = now()
			   from jsonb_to_recordset($1::jsonb) as item(
				id uuid, return_status text, match_confidence text, match_type text,
				movement_id text, movement_at timestamptz)
			  where snapshot.id = item.id`,
			[JSON.stringify(updates.slice(offset, offset + 1000))],
		);
	}
	for (let offset = 0; offset < allocations.length; offset += 1000) {
		await db.query(
			`insert into equipment_recovery_movement_allocations
				(recovery_id, movement_id, quantity, match_confidence, match_type)
			 select item.recovery_id, item.movement_id, 1, item.match_confidence, item.match_type
			   from jsonb_to_recordset($1::jsonb) as item(
				recovery_id uuid, movement_id text, match_confidence text, match_type text)
			 on conflict (recovery_id, movement_id) do nothing`,
			[JSON.stringify(allocations.slice(offset, offset + 1000))],
		);
	}
	const movementsReconciled = await movimentacoesRepository.reconcileClosedOrdersFromRecovery();
	return { matched, probable, movementsReconciled: movementsReconciled.updated };
}

async function runReprocessCore(jobId, query = {}) {
	const mode = query.apply === false || query.mode === "SIMULATE" ? "SIMULATE" : "APPLY";
	try {
		await updateJob(jobId, {
			summary: { stage: "Carregando registros HubSoft", percent: 8 },
		});
		const valuesByCategory = await getEquipmentValues();
		const source = await getSourceRecords(query);
		const snapshots = source.records.map((record) =>
			snapshotFromRecord(record, valuesByCategory),
		);
		const summary = summarizeSnapshots(snapshots);
		if (mode === "APPLY") {
			const saved = await upsertSnapshots(snapshots);
			await updateJob(jobId, {
				summary: { stage: "Snapshots gravados em lotes", percent: 70, processed: saved.length, total: snapshots.length },
			});
			await updateJob(jobId, {
				summary: {
					stage: "Conciliando movimentações de estoque",
					percent: 78,
					processed: saved.length,
					total: snapshots.length,
				},
			});
			const matchSummary = await applyMovementMatches(saved);
			Object.assign(summary, matchSummary, { persisted: saved.length });
		}
		await db.query(
			`update equipment_recovery_jobs
				set status = 'COMPLETE',
				    finished_at = now(),
				    summary = coalesce(summary, '{}'::jsonb) || $2::jsonb
			 where id = $1`,
			[jobId, JSON.stringify({ ...summary, stage: "Concluído", percent: 100 })],
		);
		return { jobId, mode, ...source, summary };
	} catch (error) {
		await db.query(
			`update equipment_recovery_jobs
				set status = 'FAILED', finished_at = now(), error_message = $2
			 where id = $1`,
			[jobId, error?.message || "Falha ao reprocessar recuperação."],
		);
		throw error;
	}
}

async function runReprocess(jobId, query = {}) {
	return metrics.observeOperation(
		{
			kind: "job",
			name: "equipment_recovery",
			stage: query.apply === false || query.mode === "SIMULATE" ? "simulate" : "apply",
			summarize: (result) => ({
				processed: result?.summary?.total || result?.summary?.persisted || 0,
				updated: result?.summary?.persisted || 0,
				ignored: result?.summary?.unclassified || 0,
			}),
		},
		() => runReprocessCore(jobId, query),
	);
}

async function createReprocessJob({ mode, startDate, endDate, createdBy, stage }) {
	const jobResult = await db.query(
		`insert into equipment_recovery_jobs
			(status, mode, date_start, date_end, created_by, summary)
		 values ('RUNNING', $1, $2, $3, $4, $5::jsonb)
		 returning *`,
		[
			mode,
			startDate,
			endDate,
			createdBy || null,
			JSON.stringify({
				stage: stage || "Na fila",
				percent: 1,
				startDate,
				endDate,
			}),
		],
	);
	return jobResult.rows[0];
}

async function reprocess(query = {}, user = {}) {
	const mode = query.apply === false || query.mode === "SIMULATE" ? "SIMULATE" : "APPLY";
	const { startDate, endDate } = defaultDateRange(query);
	const job = await createReprocessJob({
		mode,
		startDate,
		endDate,
		createdBy: user?.uid || user?.email,
	});
	setImmediate(() => {
		runReprocess(job.id, query).catch((error) => {
			console.error("[equipmentRecovery] Falha no job de reprocessamento:", error);
		});
	});
	return mapJob(job);
}

async function getFullSourceRange() {
	const result = await db.query(
		`select
			min((source_date at time zone '${TIME_ZONE}')::date)::text as start_date,
			max((source_date at time zone '${TIME_ZONE}')::date)::text as end_date
		 from hubsoft_sync_records
		 where profile = any($1::text[])
		   and active = true
		   and (raw_excerpt->>'id_tipo_ordem_servico') ~ '^\\d+$'
		   and (raw_excerpt->>'id_tipo_ordem_servico')::int = any($2::int[])`,
		[META_PROFILES, [...productionOsTypeIds()]],
	);
	const row = result.rows[0] || {};
	return row.start_date && row.end_date
		? { startDate: row.start_date, endDate: row.end_date }
		: null;
}

async function automaticRunExists(mode, runDate = "") {
	const params = [mode];
	const dateClause = runDate
		? `and (coalesce(finished_at, started_at) at time zone '${TIME_ZONE}')::date = $${params.push(runDate)}::date`
		: "";
	const result = await db.query(
		`select exists(
			select 1
			  from equipment_recovery_jobs
			 where mode = $1
			   and (
				status = 'COMPLETE'
				or (status = 'RUNNING' and started_at > now() - interval '6 hours')
			   )
			   ${dateClause}
		) as exists`,
		params,
	);
	return result.rows[0]?.exists === true;
}

async function automaticRunRecently(mode, intervalMs) {
	const result = await db.query(
		`select exists(
			select 1 from equipment_recovery_jobs
			 where mode = $1
			   and ((status = 'RUNNING' and started_at > now() - interval '30 minutes')
			     or (status = 'COMPLETE' and finished_at > now() - ($2::text || ' milliseconds')::interval))
		) as exists`,
		[mode, String(intervalMs)],
	);
	return result.rows[0]?.exists === true;
}

async function runAutomaticReconciliation(mode, { startDate, endDate }) {
	const job = await createReprocessJob({
		mode,
		startDate,
		endDate,
		createdBy: "system:equipment-recovery",
		stage: mode.startsWith("AUTO_FULL")
			? "Conciliação inicial de todo o histórico"
			: "Conciliação diária com Movimentações",
	});
	await runReprocess(job.id, {
		start_date: startDate,
		end_date: endDate,
		apply: true,
	});
	return getJob(job.id);
}

async function runDailyIfDue(now = new Date()) {
	if (automaticReconciliationRunning) return null;
	automaticReconciliationRunning = true;
	try {
		const fullReconciliationMode = "AUTO_FULL_CLIENT_MATCH_V2";
		if (!(await automaticRunExists(fullReconciliationMode))) {
			const fullRange = await getFullSourceRange();
			if (!fullRange) return null;
			return await runAutomaticReconciliation(fullReconciliationMode, fullRange);
		}

		const clock = saoPauloClock(now);
		if (await automaticRunRecently("AUTO_INCREMENTAL", AUTO_RECONCILE_INTERVAL_MS)) return null;
		return await runAutomaticReconciliation("AUTO_INCREMENTAL", {
			startDate: shiftIsoDate(clock.date, -MATCH_WINDOW_DAYS),
			endDate: clock.date,
		});
	} finally {
		automaticReconciliationRunning = false;
	}
}

function summarizeSnapshots(snapshots = []) {
	const byEquipment = {};
	const byType = {};
	let totalValue = 0;
	for (const snapshot of snapshots) {
		byEquipment[snapshot.equipmentType] = (byEquipment[snapshot.equipmentType] || 0) + 1;
		byType[snapshot.osType] = (byType[snapshot.osType] || 0) + 1;
		totalValue += Number(snapshot.equipmentUnitValue || 0);
	}
	return {
		total: snapshots.length,
		totalValue,
		byEquipment,
		byType,
	};
}

function snapshotFilters(query = {}, params = []) {
	const { startDate, endDate } = defaultDateRange(query);
	const conditions = [
		`closed_at >= ($${params.push(startDate)}::date::timestamp at time zone '${TIME_ZONE}')`,
		`closed_at < (($${params.push(endDate)}::date + interval '1 day')::timestamp at time zone '${TIME_ZONE}')`,
	];
	const equipment = normalizeEquipment(query.equipment || query.equipment_type || query.equipmentType);
	if (equipment) {
		conditions.push(`equipment_type = $${params.push(equipment)}`);
	}
	const status = normalizeRecoveryStatus(query.status || query.return_status || query.returnStatus);
	if (status && status !== "TODOS" && status !== "ALL") {
		if (status === "PROBABLE") {
			conditions.push("match_confidence = 'PROBABLE'");
		} else if (status === "NOT_FOUND") {
			conditions.push("match_confidence = 'NOT_FOUND' and equipment_type <> 'UNKNOWN'");
		} else if (status === "UNCLASSIFIED") {
			conditions.push("equipment_type = 'UNKNOWN'");
		} else {
			conditions.push(`return_status = $${params.push(status)}`);
		}
	}
	const technician = cleanText(query.technician || query.technician_id || query.technicianId);
	if (technician) {
		conditions.push(
			`(technician_id = $${params.push(technician)} or technician_name_normalized = $${params.push(normalizeText(technician))} or technician_name ilike $${params.push(`%${technician}%`)})`,
		);
	}
	const city = cleanText(query.city);
	if (city) {
		conditions.push(`city_name ilike $${params.push(`%${city}%`)}`);
	}
	const osTypes = asArray(query.os_type || query.osType || query.os_type_id || query.osTypeId);
	if (osTypes.length) {
		const numeric = osTypes.map(Number).filter(Number.isFinite);
		if (numeric.length) {
			conditions.push(`os_type_id = any($${params.push(numeric)}::int[])`);
		} else {
			conditions.push(`os_type = any($${params.push(osTypes)}::text[])`);
		}
	}
	const channel = cleanText(query.channel || query.production_channel || query.regional);
	if (channel) {
		conditions.push(`production_channel = $${params.push(channel)}`);
	}
	return { where: conditions.join(" and "), params, startDate, endDate };
}

function mapSnapshot(row = {}) {
	const raw = row.raw_snapshot || {};
	const excerpt = raw.rawExcerpt || raw.raw_excerpt || {};
	const clientId = cleanText(
		excerpt.id_cliente ||
			excerpt.cliente?.id_cliente ||
			excerpt.cliente_servico?.id_cliente ||
			excerpt.cliente_servico?.cliente?.id_cliente,
	);
	return {
		id: row.id,
		osId: row.os_id,
		osNumber: row.os_number,
		osTypeId: row.os_type_id,
		osType: row.os_type,
		productionChannel: row.production_channel,
		technicianId: row.technician_id,
		technicianName: row.technician_name,
		cityName: row.city_name,
		serviceName: row.service_name,
		serviceSpeedMbps: Number(row.service_speed_mbps || 0) || null,
		equipmentType: row.equipment_type,
		equipmentUnitValue: Number(row.equipment_unit_value || 0),
		closedAt: row.closed_at,
		returnStatus: row.return_status,
		matchConfidence: row.match_confidence,
		matchType: row.match_type,
		movementId: row.movement_id,
		movementAt: row.movement_at,
		custodyStatus: row.custody_status || null,
		custodyTechnicianName: row.custody_technician_name || null,
		custodyAt: row.custody_at || null,
		custodyMovementId: row.custody_movement_id || null,
		custodyMovementNumber: row.custody_movement_number || null,
		custodyNoteId: row.custody_note_id || null,
		serial: row.custody_serial || null,
		productName: row.custody_product_name || null,
		clientName: row.custody_client_name || snapshotClientName(row),
		clientId: clientId || null,
		hubsoftUrl: clientId
			? `https://sempre.hubsoft.com.br/cliente/editar/${encodeURIComponent(clientId)}/ordem_servico`
			: null,
		classificationReason: raw.classificationReason || "",
		serviceCandidates: raw.serviceCandidates || [],
		rawService: raw.rawService || "",
		rawPlanNumber: raw.rawPlanNumber || "",
		parsedSpeedMbps: raw.parsedSpeedMbps || null,
	};
}

const RECOVERY_CUSTODY_CTE = `with latest_movement_state as (
	select distinct on (upper(trim(m.serie)))
		upper(trim(m.serie)) as serial_key,
		case
			when upper(coalesce(m.tipo_operacao, '')) in ('DEVOLUÇÃO DE COMODATO', 'DEVOLUCAO DE COMODATO') then 'WAREHOUSE'
			when lower(coalesce(m.raw_payload #>> '{item,estoque_local_destino,prefixo}', '')) = 'estoque' then 'WAREHOUSE'
			when lower(coalesce(m.raw_payload #>> '{item,estoque_local_destino,prefixo}', '')) = 'tecnico' then 'TECHNICIAN_BAG'
			when upper(coalesce(m.observacao_raw, '')) like '%RETORNO AO ESTOQUE%' then 'WAREHOUSE'
			when upper(coalesce(m.observacao_raw, '')) like '%OPERACAO: RETIRADA%'
			  or upper(coalesce(m.observacao_raw, '')) like '%OPERAÇÃO: RETIRADA%' then 'TECHNICIAN_BAG'
			else 'UNKNOWN'
		end as custody_status,
		coalesce(m.emitido_em, m.criado_em) as custody_at
		,m.id as custody_movement_id
		,m.numero as custody_movement_number
		,m.nota_id as custody_note_id
		,m.serie as custody_serial
		,m.produto_nome as custody_product_name
		,m.parceiro_nome as custody_client_name
	from movimentacoes_estoque m
	where nullif(trim(m.serie), '') is not null
	order by upper(trim(m.serie)), coalesce(m.emitido_em, m.criado_em) desc nulls last, m.criado_em desc, m.id desc
), latest_bag_by_serial as (
	select distinct on (upper(trim(m.serie)))
		upper(trim(m.serie)) as serial_key,
		nullif(trim(substring(m.observacao_raw from '(?i)Destino:[[:space:]]*T[eé]cnico:[[:space:]]*([^|\\r\\n]+)')), '') as custody_technician_name
	from movimentacoes_estoque m
	where nullif(trim(m.serie), '') is not null
	  and (upper(coalesce(m.observacao_raw, '')) like '%OPERACAO: RETIRADA%'
	    or upper(coalesce(m.observacao_raw, '')) like '%OPERAÇÃO: RETIRADA%')
	order by upper(trim(m.serie)), coalesce(m.emitido_em, m.criado_em) desc nulls last, m.criado_em desc, m.id desc
), latest_movement_by_serial as (
	select state.*, bag.custody_technician_name
	from latest_movement_state state
	left join latest_bag_by_serial bag using (serial_key)
), recovery_custody as (
	select s.*,
		case when s.return_status = 'MATCHED' then lm.custody_status end as custody_status,
		case when s.return_status = 'MATCHED' then lm.custody_technician_name end as custody_technician_name,
		case when s.return_status = 'MATCHED' then lm.custody_at end as custody_at
		,case when s.return_status = 'MATCHED' then lm.custody_movement_id end as custody_movement_id
		,case when s.return_status = 'MATCHED' then lm.custody_movement_number end as custody_movement_number
		,case when s.return_status = 'MATCHED' then lm.custody_note_id end as custody_note_id
		,case when s.return_status = 'MATCHED' then lm.custody_serial end as custody_serial
		,case when s.return_status = 'MATCHED' then lm.custody_product_name end as custody_product_name
		,case when s.return_status = 'MATCHED' then lm.custody_client_name end as custody_client_name
	from equipment_recovery_snapshots s
	left join movimentacoes_estoque matched_movement on matched_movement.id = s.movement_id
	left join latest_movement_by_serial lm on lm.serial_key = upper(trim(matched_movement.serie))
)`;

function mapEquipmentRows(rows = []) {
	const expected = new Map(
		["FAST", "AC", "AX", "UNKNOWN"].map((category) => [
			category,
			{
				category,
				total: 0,
				collected: 0,
				inBag: 0,
				returned: 0,
				pending: 0,
				probable: 0,
				notFound: 0,
				value: 0,
				returnedValue: 0,
				pendingValue: 0,
			},
		]),
	);
	for (const row of rows) {
		const category = row.equipment_type || "UNKNOWN";
		const current = expected.get(category) || {
			category,
			total: 0,
			collected: 0,
			inBag: 0,
			returned: 0,
			pending: 0,
			probable: 0,
			notFound: 0,
			value: 0,
			returnedValue: 0,
			pendingValue: 0,
		};
		current.total = Number(row.total || 0);
		current.collected = Number(row.recolhidos || 0);
		current.inBag = Number(row.em_bolsa || 0);
		current.returned = Number(row.devolvidos || 0);
		current.pending = Number(row.pendentes || 0);
		current.probable = Number(row.provaveis || 0);
		current.notFound = Number(row.nao_localizados || 0);
		current.value = Number(row.valor_total || 0);
		current.returnedValue = Number(row.valor_devolvido || 0);
		current.pendingValue = Number(row.valor_pendente || 0);
		expected.set(category, current);
	}
	return [...expected.values()];
}

async function getSummary(query = {}) {
	const params = [];
	const base = snapshotFilters(query, params);
	const result = await db.query(
		`select
			count(*)::int as total,
			count(*) filter (where equipment_type <> 'UNKNOWN')::int as classificados,
			count(*) filter (where return_status = 'MATCHED')::int as devolvidos,
			count(*) filter (where return_status <> 'MATCHED' and equipment_type <> 'UNKNOWN')::int as pendentes,
			count(*) filter (where equipment_type = 'UNKNOWN')::int as desconhecidos,
			count(*) filter (where match_confidence = 'PROBABLE')::int as provaveis,
			count(*) filter (where match_confidence = 'NOT_FOUND' and equipment_type <> 'UNKNOWN')::int as nao_localizados,
			count(*) filter (where return_status <> 'MATCHED' and equipment_type <> 'UNKNOWN' and closed_at < now() - interval '5 days')::int as vencidas,
			sum(coalesce(equipment_unit_value, 0))::numeric as valor_total,
			sum(coalesce(equipment_unit_value, 0)) filter (where return_status = 'MATCHED')::numeric as valor_devolvido,
			sum(coalesce(equipment_unit_value, 0)) filter (where return_status <> 'MATCHED' and equipment_type <> 'UNKNOWN')::numeric as valor_pendente,
			sum(coalesce(equipment_unit_value, 0)) filter (where equipment_type <> 'UNKNOWN')::numeric as valor_classificado,
			sum(coalesce(equipment_unit_value, 0)) filter (where equipment_type = 'UNKNOWN')::numeric as valor_nao_classificado
		 from equipment_recovery_snapshots
		 where ${base.where}`,
		base.params,
	);
	const equipmentResult = await db.query(
		`${RECOVERY_CUSTODY_CTE}
		 select
			equipment_type,
			count(*)::int as total,
			count(*) filter (where return_status = 'MATCHED')::int as recolhidos,
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'TECHNICIAN_BAG')::int as em_bolsa,
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::int as devolvidos,
			count(*) filter (where not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE'))::int as pendentes,
			count(*) filter (where match_confidence = 'PROBABLE')::int as provaveis,
			count(*) filter (where match_confidence = 'NOT_FOUND')::int as nao_localizados,
			sum(coalesce(equipment_unit_value, 0))::numeric as valor_total,
			sum(coalesce(equipment_unit_value, 0)) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::numeric as valor_devolvido,
			sum(coalesce(equipment_unit_value, 0)) filter (where not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE'))::numeric as valor_pendente
		 from recovery_custody
		 where ${base.where}
		 group by equipment_type
		 order by equipment_type`,
		base.params,
	);
	const reasonsResult = await db.query(
		`select coalesce(raw_snapshot->>'classificationReason', 'UNKNOWN') as reason,
		        count(*)::int as total
		   from equipment_recovery_snapshots
		  where ${base.where}
		    and equipment_type = 'UNKNOWN'
		  group by 1
		  order by total desc
		  limit 5`,
		base.params,
	);
	const statusResult = await db.query(
		`${RECOVERY_CUSTODY_CTE}
		 select
			count(*) filter (where return_status = 'MATCHED')::int as collected,
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::int as matched,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE'))::int as pending,
			count(*) filter (where match_confidence = 'PROBABLE')::int as probable,
			count(*) filter (where equipment_type = 'UNKNOWN')::int as unclassified,
			count(*) filter (where match_confidence = 'NOT_FOUND' and equipment_type <> 'UNKNOWN')::int as not_found
		   from recovery_custody
		  where ${base.where}`,
		base.params,
	);
	const deadlineResult = await db.query(
		`${RECOVERY_CUSTODY_CTE}
		 select
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::int as matched,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE') and now() - closed_at <= interval '1 day')::int as within_deadline,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE') and now() - closed_at > interval '1 day' and now() - closed_at <= interval '3 days')::int as d1_d3,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE') and now() - closed_at > interval '3 days' and now() - closed_at <= interval '5 days')::int as d4_d5,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE') and now() - closed_at > interval '5 days')::int as overdue
		   from recovery_custody
		  where ${base.where}`,
		base.params,
	);
	const custodyResult = await db.query(
		`${RECOVERY_CUSTODY_CTE}
		 select
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'TECHNICIAN_BAG')::int as em_bolsa,
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::int as devolvidos_estoque,
			count(*) filter (where return_status = 'MATCHED' and coalesce(custody_status, 'UNKNOWN') = 'UNKNOWN')::int as custodia_nao_identificada,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE'))::int as pendentes_estoque,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE') and closed_at < now() - interval '5 days')::int as vencidas_estoque,
			sum(coalesce(equipment_unit_value, 0)) filter (where return_status = 'MATCHED' and custody_status = 'TECHNICIAN_BAG')::numeric as valor_em_bolsa,
			sum(coalesce(equipment_unit_value, 0)) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::numeric as valor_devolvido_estoque,
			sum(coalesce(equipment_unit_value, 0)) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE'))::numeric as valor_pendente_estoque
		 from recovery_custody
		 where ${base.where}`,
		base.params,
	);
	const warehouseResult = await db.query(
		`select
			count(*)::int as total,
			sum(coalesce(config.valor, 0))::numeric as valor
		 from movimentacoes_estoque movement
		 left join movimentacoes_produtos_config config on config.produto_nome = movement.produto_nome
		 left join lateral (
			select snapshot.closed_at
			from equipment_recovery_movement_allocations allocation
			join equipment_recovery_snapshots snapshot on snapshot.id = allocation.recovery_id
			where allocation.movement_id = movement.id
			order by snapshot.closed_at desc nulls last
			limit 1
		 ) recovery on true
		 where upper(coalesce(movement.tipo_operacao, '')) in ('DEVOLUÇÃO DE COMODATO', 'DEVOLUCAO DE COMODATO')
		   and recovery.closed_at is not null
		   and coalesce(recovery.closed_at, movement.emitido_em) >= ($1::date::timestamp at time zone '${TIME_ZONE}')
		   and coalesce(recovery.closed_at, movement.emitido_em) < (($2::date + interval '1 day')::timestamp at time zone '${TIME_ZONE}')`,
		[base.startDate, base.endDate],
	);
	const row = result.rows[0] || {};
	const custody = custodyResult.rows[0] || {};
	const warehouse = warehouseResult.rows[0] || {};
	const classified = Number(row.classificados || 0);
	const total = Number(row.total || 0);
	const freshness = await db.query(
		`select
			(select max(finished_at) from hubsoft_sync_runs where profile = any($1::text[]) and status = 'COMPLETE') as last_sync_at,
			(select max(finished_at) from equipment_recovery_jobs where status = 'COMPLETE') as last_reconciled_at`,
		[META_PROFILES],
	);
	return {
		startDate: base.startDate,
		endDate: base.endDate,
		total,
		classificados: classified,
		recolhidos: Number(row.devolvidos || 0),
		devolvidos: Number(custody.devolvidos_estoque || 0),
		emBolsa: Number(custody.em_bolsa || 0),
		devolvidosEstoque: Number(warehouse.total || 0),
		devolvidosEstoqueConciliados: Number(custody.devolvidos_estoque || 0),
		custodiaNaoIdentificada: Number(custody.custodia_nao_identificada || 0),
		pendentes: Number(custody.pendentes_estoque || 0),
		desconhecidos: Number(row.desconhecidos || 0),
		provaveis: Number(row.provaveis || 0),
		naoLocalizados: Number(row.nao_localizados || 0),
		vencidas: Number(custody.vencidas_estoque || 0),
		taxaDevolucao:
			total > 0
				? Number(custody.devolvidos_estoque || 0) / total
				: 0,
		taxaClassificacao: total > 0 ? classified / total : 0,
		valorTotal: Number(row.valor_total || 0),
		valorClassificado: Number(row.valor_classificado || 0),
		valorRecolhido: Number(row.valor_devolvido || 0),
		valorDevolvido: Number(warehouse.valor || 0),
		valorEmBolsa: Number(custody.valor_em_bolsa || 0),
		valorDevolvidoEstoque: Number(warehouse.valor || 0),
		valorDevolvidoEstoqueConciliado: Number(custody.valor_devolvido_estoque || 0),
		valorPendente: Number(custody.valor_pendente_estoque || 0),
		valorNaoClassificado: Number(row.valor_nao_classificado || 0),
		equipamentos: mapEquipmentRows(equipmentResult.rows),
		motivosNaoClassificacao: reasonsResult.rows.map((item) => ({
			reason: item.reason,
			total: Number(item.total || 0),
		})),
		status: {
			collected: Number(statusResult.rows[0]?.collected || 0),
			matched: Number(statusResult.rows[0]?.matched || 0),
			pending: Number(statusResult.rows[0]?.pending || 0),
			probable: Number(statusResult.rows[0]?.probable || 0),
			unclassified: Number(statusResult.rows[0]?.unclassified || 0),
			notFound: Number(statusResult.rows[0]?.not_found || 0),
		},
		prazos: {
			matched: Number(deadlineResult.rows[0]?.matched || 0),
			withinDeadline: Number(deadlineResult.rows[0]?.within_deadline || 0),
			d1d3: Number(deadlineResult.rows[0]?.d1_d3 || 0),
			d4d5: Number(deadlineResult.rows[0]?.d4_d5 || 0),
			overdue: Number(deadlineResult.rows[0]?.overdue || 0),
		},
		freshness: {
			lastSyncAt: freshness.rows[0]?.last_sync_at || null,
			lastReconciledAt: freshness.rows[0]?.last_reconciled_at || null,
		},
	};
}

async function listTechnicians(query = {}) {
	const { page, limit, offset } = technicianPagination(query);
	const params = [];
	const base = snapshotFilters(query, params);
	const search = cleanText(query.search || query.q);
	const where = search
		? `${base.where} and (coalesce(technician_name, '') ilike $${base.params.push(`%${search}%`)} or coalesce(custody_technician_name, '') ilike $${base.params.push(`%${search}%`)})`
		: base.where;
	const sort = cleanText(query.sort || "pending");
	const orderBy = {
		os: "retirados desc",
		pending: "pendentes desc, retirados desc",
		value: "valor_pendente desc nulls last",
		returnRate: "taxa_devolucao desc nulls last, retirados desc",
	}[sort] || "pendentes desc, retirados desc";
	const result = await db.query(
		`${RECOVERY_CUSTODY_CTE}, grouped as (
		select
			coalesce(technician_id, technician_name_normalized, 'SEM_TECNICO') as technician_key,
			coalesce(technician_name, 'Sem tecnico identificado') as technician_name,
			count(*)::int as retirados,
			count(*) filter (where equipment_type <> 'UNKNOWN')::int as classificados,
			count(*) filter (where return_status = 'MATCHED')::int as recolhidos,
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'TECHNICIAN_BAG')::int as em_bolsa,
			count(*) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::int as devolvidos,
			count(*) filter (where return_status = 'MATCHED' and coalesce(custody_status, 'UNKNOWN') = 'UNKNOWN')::int as custodia_nao_identificada,
			count(*) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE'))::int as pendentes,
			array_remove(array_agg(distinct custody_technician_name) filter (where custody_status = 'TECHNICIAN_BAG'), null) as tecnicos_bolsa,
			sum(coalesce(equipment_unit_value, 0))::numeric as valor_total,
			sum(coalesce(equipment_unit_value, 0)) filter (where return_status = 'MATCHED' and custody_status = 'WAREHOUSE')::numeric as valor_devolvido,
			sum(coalesce(equipment_unit_value, 0)) filter (where equipment_type <> 'UNKNOWN' and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE'))::numeric as valor_pendente,
			count(*) filter (where equipment_type = 'FAST')::int as fast,
			count(*) filter (where equipment_type = 'AC')::int as ac,
			count(*) filter (where equipment_type = 'AX')::int as ax,
			count(*) filter (where equipment_type = 'UNKNOWN')::int as unknown
			 from recovery_custody
			 where ${where}
		 group by 1, 2
		)
		select *, count(*) over()::int as total_count,
		       case when retirados > 0 then devolvidos::numeric / retirados else 0 end as taxa_devolucao
		  from grouped
		 order by ${orderBy}, technician_name, technician_key
		 limit $${base.params.push(limit)} offset $${base.params.push(offset)}`,
		base.params,
	);
	const items = result.rows.map((row) => ({
		technicianKey: row.technician_key,
		technicianName: row.technician_name,
		retirados: Number(row.retirados || 0),
		classificados: Number(row.classificados || 0),
		recolhidos: Number(row.recolhidos || 0),
		devolvidos: Number(row.devolvidos || 0),
		emBolsa: Number(row.em_bolsa || 0),
		devolvidosEstoque: Number(row.devolvidos || 0),
		custodiaNaoIdentificada: Number(row.custodia_nao_identificada || 0),
		tecnicosBolsa: row.tecnicos_bolsa || [],
		pendentes: Number(row.pendentes || 0),
		taxaDevolucao:
			Number(row.retirados || 0) > 0
				? Number(row.devolvidos || 0) / Number(row.retirados || 0)
				: 0,
		valorTotal: Number(row.valor_total || 0),
		valorDevolvido: Number(row.valor_devolvido || 0),
		valorPendente: Number(row.valor_pendente || 0),
		equipamentos: {
			FAST: Number(row.fast || 0),
			AC: Number(row.ac || 0),
			AX: Number(row.ax || 0),
			UNKNOWN: Number(row.unknown || 0),
		},
	}));
	const total = Number(result.rows[0]?.total_count || 0);
	return { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

async function listPending(query = {}) {
	const page = normalizePage(query.page);
	const limit = normalizeLimit(query.limit, 20);
	const offset = (page - 1) * limit;
	const params = [];
	const base = snapshotFilters(query, params);
	const where = `${base.where} and not (return_status = 'MATCHED' and custody_status = 'WAREHOUSE')`;
	const totalResult = await db.query(
		`${RECOVERY_CUSTODY_CTE} select count(*)::int as total from recovery_custody where ${where}`,
		base.params,
	);
	const rowsResult = await db.query(
		`${RECOVERY_CUSTODY_CTE}
		 select *
		 from recovery_custody
		 where ${where}
		 order by closed_at desc nulls last, technician_name, os_number
		 limit ${limit} offset ${offset}`,
		base.params,
	);
	const total = Number(totalResult.rows[0]?.total || 0);
	return {
		items: rowsResult.rows.map(mapSnapshot),
		page,
		limit,
		total,
		totalPages: Math.max(1, Math.ceil(total / limit)),
	};
}

function mapWarehouseMovement(row = {}) {
	const recoveryRaw = row.recovery_raw_snapshot || {};
	const recoveryExcerpt = recoveryRaw.rawExcerpt || recoveryRaw.raw_excerpt || {};
	const clientId = cleanText(
		recoveryExcerpt.id_cliente ||
			recoveryExcerpt.cliente?.id_cliente ||
			recoveryExcerpt.cliente_servico?.id_cliente ||
			recoveryExcerpt.cliente_servico?.cliente?.id_cliente,
	);
	return {
		id: `movement:${row.id}`,
		osNumber: row.recovery_os_number || row.os_numero || "Sem O.S. conciliada",
		clientName: row.recovery_client_name || row.parceiro_nome || "Cliente não identificado",
		technicianName: movementDestinationTechnician(row.observacao_raw) || row.registrado_por || "-",
		equipmentType: row.equipment_type || "UNKNOWN",
		equipmentUnitValue: Number(row.configured_value || 0),
		productName: row.produto_nome || "-",
		serial: row.serie || "-",
		returnStatus: "MATCHED",
		custodyStatus: "WAREHOUSE",
		custodyAt: row.recovery_closed_at || row.emitido_em || row.criado_em || null,
		custodyMovementId: row.movimento_estoque_id || row.id,
		custodyMovementNumber: row.numero || null,
		custodyNoteId: row.nota_id || null,
		matchConfidence: row.status_match === "casada" ? "CONFIRMED" : "MOVEMENT_ONLY",
		hubsoftUrl: clientId
			? `https://sempre.hubsoft.com.br/cliente/editar/${encodeURIComponent(clientId)}/ordem_servico`
			: null,
	};
}

function movementCustody(row = {}) {
	const operation = cleanText(row.tipo_operacao).toUpperCase();
	const destination = cleanText(row.raw_payload?.item?.estoque_local_destino?.prefixo).toLowerCase();
	const observation = cleanText(row.observacao_raw).toUpperCase();
	if (["DEVOLUÇÃO DE COMODATO", "DEVOLUCAO DE COMODATO"].includes(operation)) return "WAREHOUSE";
	if (destination === "estoque" || observation.includes("RETORNO AO ESTOQUE")) return "WAREHOUSE";
	if (destination === "tecnico" || observation.includes("OPERACAO: RETIRADA") || observation.includes("OPERAÇÃO: RETIRADA")) return "TECHNICIAN_BAG";
	return "UNKNOWN";
}

const WAREHOUSE_MOVEMENT_SQL = `(
	upper(coalesce(movement.tipo_operacao, '')) in ('DEVOLUÇÃO DE COMODATO', 'DEVOLUCAO DE COMODATO')
	or lower(coalesce(movement.raw_payload #>> '{item,estoque_local_destino,prefixo}', '')) = 'estoque'
	or upper(coalesce(movement.observacao_raw, '')) like '%RETORNO AO ESTOQUE%'
)`;

async function listWarehouseMovements(query = {}) {
	const page = normalizePage(query.page);
	const limit = normalizeLimit(query.limit, 20);
	const offset = (page - 1) * limit;
	const { startDate, endDate } = defaultDateRange(query);
	const params = [startDate, endDate];
	const equipment = normalizeEquipment(query.equipment);
	const equipmentWhere = equipment
		? `and coalesce(config.categoria, 'UNKNOWN') = $${params.push(equipment)}`
		: "";
	const where = `upper(coalesce(movement.tipo_operacao, '')) in ('DEVOLUÇÃO DE COMODATO', 'DEVOLUCAO DE COMODATO')
		and ${WAREHOUSE_MOVEMENT_SQL}
		and recovery.os_number is not null
		and coalesce(recovery.closed_at, movement.emitido_em) >= ($1::date::timestamp at time zone '${TIME_ZONE}')
		and coalesce(recovery.closed_at, movement.emitido_em) < (($2::date + interval '1 day')::timestamp at time zone '${TIME_ZONE}')
		${equipmentWhere}`;
	const joins = `left join movimentacoes_produtos_config config on config.produto_nome = movement.produto_nome
		left join lateral (
			select snapshot.closed_at, snapshot.os_number, snapshot.raw_snapshot
			from equipment_recovery_movement_allocations allocation
			join equipment_recovery_snapshots snapshot on snapshot.id = allocation.recovery_id
			where allocation.movement_id = movement.id
			order by snapshot.closed_at desc nulls last
			limit 1
		) recovery on true`;
	const totalResult = await db.query(
		`select count(*)::int as total
		 from movimentacoes_estoque movement
		 ${joins}
		 where ${where}`,
		params,
	);
	const rowsResult = await db.query(
		`select movement.*, config.categoria as equipment_type, config.valor as configured_value,
			recovery.closed_at as recovery_closed_at, recovery.os_number as recovery_os_number,
			recovery.raw_snapshot as recovery_raw_snapshot
		 from movimentacoes_estoque movement
		 ${joins}
		 where ${where}
		 order by coalesce(recovery.closed_at, movement.emitido_em) desc nulls last, movement.criado_em desc, movement.id
		 limit ${limit} offset ${offset}`,
		params,
	);
	const total = Number(totalResult.rows[0]?.total || 0);
	return {
		items: rowsResult.rows.map(mapWarehouseMovement),
		page,
		limit,
		total,
		totalPages: Math.max(1, Math.ceil(total / limit)),
	};
}

async function listRecords(query = {}) {
	const page = normalizePage(query.page);
	const limit = normalizeLimit(query.limit, 20);
	const offset = (page - 1) * limit;
	const params = [];
	const base = snapshotFilters(query, params);
	const custody = ["TECHNICIAN_BAG", "WAREHOUSE", "UNKNOWN"].includes(cleanText(query.custody).toUpperCase())
		? cleanText(query.custody).toUpperCase()
		: "";
	if (custody === "WAREHOUSE") return listWarehouseMovements(query);
	const where = custody
		? `${base.where} and coalesce(custody_status, 'UNKNOWN') = $${base.params.push(custody)}`
		: base.where;
	const totalResult = await db.query(
		custody
			? `${RECOVERY_CUSTODY_CTE} select count(*)::int as total from recovery_custody where ${where}`
			: `select count(*)::int as total from equipment_recovery_snapshots where ${where}`,
		base.params,
	);
	const rowsResult = await db.query(
		`${RECOVERY_CUSTODY_CTE}
		 select *
		   from recovery_custody
		  where ${where}
		  order by closed_at desc nulls last, technician_name, os_number
		  limit ${limit} offset ${offset}`,
		base.params,
	);
	const total = Number(totalResult.rows[0]?.total || 0);
	return {
		items: rowsResult.rows.map(mapSnapshot),
		page,
		limit,
		total,
		totalPages: Math.max(1, Math.ceil(total / limit)),
	};
}

async function getOptions(query = {}) {
	const params = [];
	const base = snapshotFilters(
		{ start_date: query.start_date, end_date: query.end_date },
		params,
	);
	const result = await db.query(
		`select
			array_remove(array_agg(distinct jsonb_build_object('id', technician_id, 'name', technician_name)), null) as technicians,
			array_remove(array_agg(distinct jsonb_build_object('id', os_type_id, 'name', os_type)), null) as os_types,
			array_remove(array_agg(distinct production_channel), null) as channels,
			array_remove(array_agg(distinct city_name), null) as cities
		   from equipment_recovery_snapshots
		  where ${base.where}`,
		base.params,
	);
	const row = result.rows[0] || {};
	return {
		technicians: (row.technicians || [])
			.filter((item) => item?.name)
			.sort((a, b) => String(a.name).localeCompare(String(b.name))),
		osTypes: (row.os_types || [])
			.filter((item) => item?.name || item?.id)
			.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id))),
		channels: (row.channels || []).filter(Boolean).sort(),
		cities: (row.cities || []).filter(Boolean).sort(),
	};
}

function csvEscape(value) {
	const text = String(value ?? "");
	return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function exportCsv(query = {}) {
	const { items } = await listPending({ ...query, page: 1, limit: 500 });
	const header = [
		"OS",
		"Tecnico",
		"Cidade",
		"Tipo OS",
		"Servico",
		"Equipamento estimado",
		"Valor",
		"Status",
		"Confianca",
	].join(";");
	const rows = items.map((item) =>
		[
			item.os_number,
			item.technician_name,
			item.city_name,
			item.os_type,
			item.service_name,
			item.equipment_type,
			item.equipment_unit_value,
			item.return_status,
			item.match_confidence,
		]
			.map(csvEscape)
			.join(";"),
	);
	return [header, ...rows].join("\n");
}

module.exports = {
	classifyEquipmentByServiceSpeed,
	exportCsv,
	getImpact,
	getOptions,
	getSummary,
	listPending,
	listRecords,
	listTechnicians,
	getJob,
	getLatestJob,
	reprocess,
	runDailyIfDue,
	_private: {
		buildMovementIndex,
		findMovementMatch,
		mapWarehouseMovement,
		movementCustody,
		movementQuantity,
		movementDestinationTechnician,
		movementTechnician,
		normalizeClientName,
		normalizeOrderNumber,
		saoPauloClock,
		shiftIsoDate,
		snapshotClientName,
		snapshotFromRecord,
		technicianPagination,
	},
};
