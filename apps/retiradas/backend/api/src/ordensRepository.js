const crypto = require("node:crypto");
const db = require("./db");
const { normalizeMac, isValidMac } = require("./macUtils");

const COLLECTIONS = Object.freeze({
	ordens: "ordens_abertas",
	match: "match_os_abertas",
	legadas: "ordens_legadas",
	acumuladas: "os_acumuladas",
	mapaMeta: "mapa_meta",
	matchMeta: "match_os_meta",
	publicDashboard: "public_dashboard",
});

const ORDER_COLLECTIONS = new Set([
	COLLECTIONS.ordens,
	COLLECTIONS.match,
	COLLECTIONS.legadas,
	COLLECTIONS.acumuladas,
]);
const META_COLLECTIONS = new Set([
	COLLECTIONS.mapaMeta,
	COLLECTIONS.matchMeta,
	COLLECTIONS.publicDashboard,
]);
const COLLECTION_SET = new Set([...ORDER_COLLECTIONS, ...META_COLLECTIONS]);
const ORDER_BATCH_SIZE = 250;
const ORDER_COLUMNS = [
	"id", "source_collection", "source", "num_os", "codigo_cliente",
	"nome_cliente", "telefone", "telefones", "empresa", "tipo", "status",
	"servico", "tecnico", "cidade", "regional", "endereco", "endereco_resumo",
	"bairro", "numero", "latitude", "longitude", "coordenadas", "data_abertura",
	"data_cadastro", "mac_addr", "phy_addr", "macs_equipamento", "agente",
	"legacy_path", "legacy_document_id", "created_at", "updated_at", "source_payload",
];
const ORDER_JSONB_COLUMN_INDEXES = new Set([26, 32]);
const ORDER_ARRAY_COLUMN_INDEXES = new Set([7]);
const ORDER_UPDATE_COLUMNS = ORDER_COLUMNS.filter(
	(column) => !["id", "created_at"].includes(column),
);

function isOrdersCollection(collectionPath) {
	return COLLECTION_SET.has(String(collectionPath || "").trim());
}

function text(value) {
	return String(value ?? "").trim();
}

function nullableText(value) {
	const normalized = text(value);
	return normalized || null;
}

function numberValue(value) {
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	const normalized = text(value);
	if (!normalized) return null;
	const parsed = Number(normalized.replace(",", "."));
	return Number.isFinite(parsed) ? parsed : null;
}

function intValue(value) {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) ? parsed : 0;
}

function boolValue(value) {
	if (typeof value === "boolean") return value;
	const normalized = text(value).toLowerCase();
	if (["true", "1", "sim", "s"].includes(normalized)) return true;
	if (["false", "0", "nao", "não"].includes(normalized)) return false;
	return false;
}

function normalizeSource(value, collectionPath = "") {
	const normalized = text(value).toLowerCase();
	if (normalized.includes("onnet")) return "onnet";
	if (normalized.includes("sempre")) return "sempre";
	if (collectionPath === COLLECTIONS.legadas) return "legado";
	if (collectionPath === COLLECTIONS.match) return "match";
	return normalized || collectionPath;
}

function parseDate(value) {
	if (!value) return null;
	const raw = text(value);
	if (!raw) return null;
	const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (br) {
		const [, day, month, year, hour = "00", minute = "00", second = "00"] = br;
		const date = new Date(
			Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)),
		);
		return Number.isNaN(date.getTime()) ? null : date.toISOString();
	}
	const date = new Date(raw);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function dateOnly(value) {
	const parsed = parseDate(value);
	return parsed ? parsed.slice(0, 10) : null;
}

function nowIso() {
	return new Date().toISOString();
}

function hashPath(path) {
	return crypto.createHash("sha256").update(String(path)).digest("hex").slice(0, 32);
}

function collectionFromPath(documentPath) {
	const parts = String(documentPath || "").split("/").filter(Boolean);
	return parts.length > 1 ? parts.slice(0, -1).join("/") : "";
}

function documentIdFromPath(documentPath) {
	return String(documentPath || "").split("/").filter(Boolean).at(-1) || "";
}

function normalizeLimit(value, fallback = 50) {
	const parsed = Number(value || fallback);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.min(Math.max(Math.trunc(parsed), 1), 1000);
}

function normalizeOffset(value) {
	const parsed = Number(value || 0);
	if (!Number.isFinite(parsed)) return 0;
	return Math.max(Math.trunc(parsed), 0);
}

function orderNum(data = {}, row = {}) {
	return text(data.num_os || data.num_o_s || data.os || data.numero_os || row.legacy_document_id || row.document_id);
}

function orderIdFromRecord(record = {}) {
	const data = record.data || {};
	const numOs = orderNum(data, { legacy_document_id: record.documentId });
	const source = normalizeSource(data.fonte || data.empresa, record.collectionPath);
	if (numOs) return `${record.collectionPath}:${source}:${numOs}`;
	return `${record.collectionPath}:path:${hashPath(record.path)}`;
}

function normalizePhones(data = {}) {
	const phones = [
		data.telefone,
		data.telefone_primario,
		data.telefone_secundario,
		data.telefone_terciario,
		...(Array.isArray(data.telefones) ? data.telefones : []),
	]
		.map(text)
		.filter(Boolean);
	return [...new Set(phones)];
}

// Normaliza pro formato canonico (macUtils.js: 12 hex maiusculos, sem
// separador) na escrita — forward-only, nao migra dados historicos ja
// gravados (docs/TECHNICAL-AUDIT.md, achado #2; plano de backfill em
// docs/DATABASE-CONSTRAINTS-PLAN.md). Descarta valor que nao vira um MAC
// valido (isValidMac) em vez de gravar lixo/placeholder, e deduplica —
// antes desta normalizacao, "AA:BB:CC:DD:EE:FF" e "aabbccddeeff" eram
// tratados como dois valores diferentes e nunca deduplicavam.
function normalizeMacs(data = {}) {
	const macs = Array.isArray(data.macs_equipamento)
		? data.macs_equipamento
		: [data.mac_addr, data.phy_addr];
	return [...new Set(macs.map(normalizeMac).filter(isValidMac))];
}

function sourcePayload(row = {}, fallback = {}) {
	return { ...(row.source_payload || {}), ...fallback };
}

function documentBase(collectionPath, row = {}, data = {}) {
	const documentId =
		row.legacy_document_id ||
		row.document_id_original ||
		row.num_os ||
		documentIdFromPath(row.legacy_path);
	return {
		path: row.legacy_path || `${collectionPath}/${documentId}`,
		collectionPath,
		documentId,
		parentPath: null,
		data: { id: documentId, ...sourcePayload(row), ...data },
		exportedAt: null,
		importedAt: null,
		updatedAt: row.updated_at || null,
	};
}

function mapOrder(row = {}) {
	return documentBase(row.source_collection, row, {
		num_os: row.num_os || "",
		codigo_cliente: row.codigo_cliente || "",
		nome_cliente: row.nome_cliente || "",
		telefone: row.telefone || "",
		telefones: row.telefones || [],
		empresa: row.empresa || "",
		fonte: row.source || "",
		tipo: row.tipo || "",
		status: row.status || "",
		servico: row.servico || "",
		tecnico: row.tecnico || "",
		cidade: row.cidade || "",
		regional: row.regional || "",
		endereco: row.endereco || "",
		endereco_resumo: row.endereco_resumo || "",
		bairro: row.bairro || "",
		numero: row.numero || "",
		latitude: row.latitude === null ? undefined : Number(row.latitude),
		longitude: row.longitude === null ? undefined : Number(row.longitude),
		coordenadas: row.coordenadas || "",
		data_abertura_os: row.data_abertura || "",
		data_cadastro: row.data_cadastro || "",
		mac_addr: row.mac_addr || "",
		phy_addr: row.phy_addr || "",
		macs_equipamento: row.macs_equipamento || [],
		agente: row.agente === true,
	});
}

function mapImportRun(row = {}) {
	return documentBase(row.source_collection, row, row.payload || {});
}

function normalizeOrderRecord(record = {}) {
	const data = record.data || {};
	const phones = normalizePhones(data);
	return {
		id: orderIdFromRecord(record),
		source_collection: record.collectionPath,
		source: normalizeSource(data.fonte || data.empresa, record.collectionPath),
		num_os: nullableText(orderNum(data, { legacy_document_id: record.documentId })),
		codigo_cliente: nullableText(data.codigo_cliente || data.codigo || data.cod_cliente),
		nome_cliente: nullableText(data.nome_cliente || data.cliente || data.nome_razaosocial),
		telefone: nullableText(data.telefone || phones[0]),
		telefones: phones,
		empresa: nullableText(data.empresa || data.fonte),
		tipo: nullableText(data.tipo || data.servico_tipo),
		status: nullableText(data.status || data.servico_status),
		servico: nullableText(data.servico || data.descricao_servico),
		tecnico: nullableText(data.tecnico || data.tecnicos),
		cidade: nullableText(data.cidade || data.pop),
		regional: nullableText(data.regional),
		endereco: nullableText(data.endereco || data.endereco_instalacao),
		endereco_resumo: nullableText(data.endereco_resumo || data.endereco_instalacao),
		bairro: nullableText(data.bairro),
		numero: nullableText(data.numero),
		latitude: numberValue(data.latitude),
		longitude: numberValue(data.longitude),
		coordenadas: nullableText(data.coordenadas),
		data_abertura: parseDate(data.data_abertura_os || data.dataAberturaSort || data.data_inicio_programado),
		data_cadastro: parseDate(data.data_cadastro || data.savedAt),
		mac_addr: nullableText(data.mac_addr),
		phy_addr: nullableText(data.phy_addr),
		macs_equipamento: normalizeMacs(data),
		agente: boolValue(data.agente),
		legacy_path: record.path,
		legacy_document_id: record.documentId,
		created_at: parseDate(data.createdAt || data.savedAt) || nowIso(),
		updated_at: parseDate(data.updatedAt || data.atualizadoEm) || nowIso(),
		source_payload: data,
	};
}

function normalizeImportRunRecord(record = {}) {
	const data = record.data || {};
	const documentId = text(record.documentId) || documentIdFromPath(record.path);
	return {
		id: `${record.collectionPath}:${documentId}`,
		tipo: record.collectionPath === COLLECTIONS.matchMeta || record.path.includes("match_os") ? "match" : "mapa",
		fonte: normalizeSource(data.fonteAtualizada || data.source || data.fonte, record.collectionPath),
		source_collection: record.collectionPath,
		periodo_inicio: dateOnly(data.periodoInicio),
		periodo_fim: dateOnly(data.periodoFim),
		total_os: intValue(data.totalOS || data.total || data.totalGeral),
		removidas: intValue(data.removidas),
		ignoradas: intValue(data.ignoradas || data.ignoradasSemRegional || data.ignoradasPorTipo),
		legacy_path: record.path,
		legacy_document_id: documentId,
		created_at: parseDate(data.data || data.generatedAt) || nowIso(),
		updated_at: parseDate(data.updatedAt || data.data) || nowIso(),
		payload: data,
		source_payload: data,
	};
}

async function listDocuments({ collectionPath, limit, offset }) {
	const rows = await listAllDocuments(collectionPath);
	const normalizedLimit = normalizeLimit(limit);
	const normalizedOffset = normalizeOffset(offset);
	return rows.slice(normalizedOffset, normalizedOffset + normalizedLimit);
}

async function getCollectionLatestUpdatedAt(collectionPath) {
	if (!ORDER_COLLECTIONS.has(collectionPath)) return null;
	const result = await db.query(
		"select max(updated_at) as latest from ordens_servico where source_collection = $1",
		[collectionPath],
	);
	return result.rows[0]?.latest || null;
}

async function listAllDocuments(collectionPath) {
	if (ORDER_COLLECTIONS.has(collectionPath)) {
		const result = await db.query(
			"select * from ordens_servico where source_collection = $1 order by legacy_document_id",
			[collectionPath],
		);
		return result.rows.map(mapOrder);
	}
	if (META_COLLECTIONS.has(collectionPath)) {
		const result = await db.query(
			"select * from ordens_import_runs where source_collection = $1 order by legacy_document_id",
			[collectionPath],
		);
		return result.rows.map(mapImportRun);
	}
	return [];
}

async function getDocument(documentPath) {
	const collectionPath = collectionFromPath(documentPath);
	const documentId = documentIdFromPath(documentPath);
	if (ORDER_COLLECTIONS.has(collectionPath)) {
		const result = await db.query(
			`select * from ordens_servico
			  where source_collection = $1
			    and (legacy_path = $2 or legacy_document_id = $3 or num_os = $3)
			  order by legacy_path = $2 desc
			  limit 1`,
			[collectionPath, documentPath, documentId],
		);
		return result.rows[0] ? mapOrder(result.rows[0]) : null;
	}
	if (META_COLLECTIONS.has(collectionPath)) {
		const result = await db.query(
			`select * from ordens_import_runs
			  where source_collection = $1
			    and legacy_path = $2
			  order by updated_at desc, created_at desc
			  limit 1`,
			[collectionPath, documentPath],
		);
		return result.rows[0] ? mapImportRun(result.rows[0]) : null;
	}
	return null;
}

async function upsertDocument(record = {}, options = {}) {
	if (ORDER_COLLECTIONS.has(record.collectionPath)) return upsertOrder(record, options);
	if (META_COLLECTIONS.has(record.collectionPath)) return upsertImportRun(record);
	return null;
}

function orderParams(row) {
	return [
		row.id,
		row.source_collection,
		row.source,
		row.num_os,
		row.codigo_cliente,
		row.nome_cliente,
		row.telefone,
		row.telefones,
		row.empresa,
		row.tipo,
		row.status,
		row.servico,
		row.tecnico,
		row.cidade,
		row.regional,
		row.endereco,
		row.endereco_resumo,
		row.bairro,
		row.numero,
		row.latitude,
		row.longitude,
		row.coordenadas,
		row.data_abertura,
		row.data_cadastro,
		row.mac_addr,
		row.phy_addr,
		JSON.stringify(row.macs_equipamento),
		row.agente,
		row.legacy_path,
		row.legacy_document_id,
		row.created_at,
		row.updated_at,
		JSON.stringify(row.source_payload),
	];
}

function orderConflictSql() {
	const retain = `ordens_servico.num_os=excluded.num_os and ordens_servico.codigo_cliente=excluded.codigo_cliente
		and ordens_servico.source_payload->>'id_cliente_servico'=excluded.source_payload->>'id_cliente_servico'
		and nullif(excluded.mac_addr,'') is null and excluded.macs_equipamento='[]'::jsonb`;
	return ORDER_UPDATE_COLUMNS.map(
		(column) => {
			if (column === "mac_addr" || column === "macs_equipamento")
				return `${column}=case when ${retain} then ordens_servico.${column} else excluded.${column} end`;
			if (column === "source_payload")
				return `source_payload=case when ${retain} and ordens_servico.source_payload?'mac_hubsoft'
					then excluded.source_payload||jsonb_build_object('mac_hubsoft',ordens_servico.source_payload->'mac_hubsoft')
					else excluded.source_payload end`;
			return `${column} = excluded.${column}`;
		},
	).join(", ");
}

function orderValuePlaceholders(rowIndex) {
	return `(${ORDER_COLUMNS.map((_, columnIndex) => {
		const parameter = `$${rowIndex * ORDER_COLUMNS.length + columnIndex + 1}`;
		if (ORDER_ARRAY_COLUMN_INDEXES.has(columnIndex)) return `${parameter}::text[]`;
		if (ORDER_JSONB_COLUMN_INDEXES.has(columnIndex)) return `${parameter}::jsonb`;
		return parameter;
	}).join(",")})`;
}

async function upsertOrder(record, { returnDocument = true, executor = db } = {}) {
	const row = normalizeOrderRecord(record);
	await executor.query(
		`insert into ordens_servico
		 (${ORDER_COLUMNS.join(", ")})
		 values ($1,$2,$3,$4,$5,$6,$7,$8::text[],$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27::jsonb,$28,$29,$30,$31,$32,$33::jsonb)
		 on conflict (id) do update set ${orderConflictSql()}`,
		orderParams(row),
	);
	if (!returnDocument) return null;
	return getDocument(row.legacy_path);
}

async function replaceOrderDocumentsByCollectionAndSources(
	collectionPath,
	docsMap = {},
	activeDocsMap = {},
	sources = [],
	{ onProgress } = {},
) {
	if (!ORDER_COLLECTIONS.has(collectionPath)) {
		throw new Error(`Colecao de ordens invalida: ${collectionPath}`);
	}
	const normalizedSources = sources.map((source) => normalizeSource(source)).filter(Boolean);
	if (!normalizedSources.length) return { deleted: 0, upserted: 0 };
	const rows = Object.entries(docsMap).map(([documentId, data]) =>
		normalizeOrderRecord({
			path: `${collectionPath}/${documentId}`,
			collectionPath,
			documentId,
			parentPath: null,
			data,
		}),
	);
	const client = await db.connect();
	try {
		await client.query("begin");
		for (let offset = 0; offset < rows.length; offset += ORDER_BATCH_SIZE) {
			const batch = rows.slice(offset, offset + ORDER_BATCH_SIZE);
			const params = batch.flatMap(orderParams);
			const values = batch.map((_, index) => orderValuePlaceholders(index)).join(",");
			await client.query(
				`insert into ordens_servico (${ORDER_COLUMNS.join(", ")})
				 values ${values}
				 on conflict (id) do update set ${orderConflictSql()}`,
				params,
			);
			await onProgress?.(Math.min(offset + batch.length, rows.length), rows.length);
		}

		const deleteSempre = normalizedSources.includes("sempre");
		const deleteOnnet = normalizedSources.includes("onnet");
		const incomingIds = Object.entries(activeDocsMap).map(([documentId, data]) =>
			orderIdFromRecord({
				path: `${collectionPath}/${documentId}`,
				collectionPath,
				documentId,
				data,
			}),
		);
		const deleted = await client.query(
			`delete from ordens_servico
			  where source_collection = $1
			    and not (id = any($5::text[]))
			    and (
			      source = any($2::text[])
			      or (
			        $3::boolean = true
			        and coalesce(source, '') in ('', $1, 'sempre')
			        and lower(coalesce(source_payload->>'fonte', source_payload->>'empresa', '')) not like '%onnet%'
			      )
			      or (
			        $4::boolean = true
			        and lower(coalesce(source_payload->>'fonte', source_payload->>'empresa', '')) like '%onnet%'
			      )
			    )`,
			[collectionPath, normalizedSources, deleteSempre, deleteOnnet, incomingIds],
		);
		await client.query("commit");
		return { deleted: deleted.rowCount || 0, upserted: rows.length };
	} catch (error) {
		await client.query("rollback").catch(() => {});
		throw error;
	} finally {
		client.release();
	}
}

async function upsertImportRun(record) {
	const row = normalizeImportRunRecord(record);
	await db.query(
		`insert into ordens_import_runs
		 (id, tipo, fonte, source_collection, periodo_inicio, periodo_fim, total_os,
		  removidas, ignoradas, legacy_path, legacy_document_id, created_at,
		  updated_at, payload, source_payload)
		 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb)
		 on conflict (id) do update set
		   tipo = excluded.tipo,
		   fonte = excluded.fonte,
		   source_collection = excluded.source_collection,
		   periodo_inicio = excluded.periodo_inicio,
		   periodo_fim = excluded.periodo_fim,
		   total_os = excluded.total_os,
		   removidas = excluded.removidas,
		   ignoradas = excluded.ignoradas,
		   legacy_path = excluded.legacy_path,
		   legacy_document_id = excluded.legacy_document_id,
		   updated_at = excluded.updated_at,
		   payload = excluded.payload,
		   source_payload = excluded.source_payload`,
		[
			row.id,
			row.tipo,
			row.fonte,
			row.source_collection,
			row.periodo_inicio,
			row.periodo_fim,
			row.total_os,
			row.removidas,
			row.ignoradas,
			row.legacy_path,
			row.legacy_document_id,
			row.created_at,
			row.updated_at,
			JSON.stringify(row.payload),
			JSON.stringify(row.source_payload),
		],
	);
	return getDocument(row.legacy_path);
}

// Usado pela feature de Movimentacoes (devolucao de equipamento ao estoque)
// para achar a O.S. aberta (mapa/match) vinculada a um MAC/serie, antes de
// remove-la via deleteDocument. macs_equipamento e jsonb (ver upsertOrder),
// por isso o operador `?` (contains key) em vez de `@>`/`any`.
async function findOrdensAbertasBySerie(serieRaw) {
	const serie = normalizeMac(serieRaw);
	if (!isValidMac(serie)) return [];
	const result = await db.query(
		`select * from ordens_servico
		  where source_collection = any($1::text[])
		    and macs_equipamento::jsonb ? $2
		  order by updated_at desc`,
		[[COLLECTIONS.ordens, COLLECTIONS.match], serie],
	);
	return result.rows.map(mapOrder);
}

async function deleteDocument(documentPath) {
	const collectionPath = collectionFromPath(documentPath);
	const documentId = documentIdFromPath(documentPath);
	if (ORDER_COLLECTIONS.has(collectionPath)) {
		await db.query(
			"delete from ordens_servico where source_collection = $1 and (legacy_path = $2 or legacy_document_id = $3 or num_os = $3)",
			[collectionPath, documentPath, documentId],
		);
		return;
	}
	if (META_COLLECTIONS.has(collectionPath)) {
		await db.query(
			"delete from ordens_import_runs where source_collection = $1 and (legacy_path = $2 or legacy_document_id = $3)",
			[collectionPath, documentPath, documentId],
		);
	}
}

async function deleteDocumentsByCollectionAndSources(collectionPath, sources = []) {
	if (!ORDER_COLLECTIONS.has(collectionPath)) return 0;
	const normalizedSources = sources.map((source) => normalizeSource(source)).filter(Boolean);
	if (!normalizedSources.length) return 0;
	const deleteSempre = normalizedSources.includes("sempre");
	const deleteOnnet = normalizedSources.includes("onnet");
	const result = await db.query(
		`delete from ordens_servico
		  where source_collection = $1
		    and (
		      source = any($2::text[])
		      or (
		        $3::boolean = true
		        and coalesce(source, '') in ('', $1, 'sempre')
		        and lower(coalesce(source_payload->>'fonte', source_payload->>'empresa', '')) not like '%onnet%'
		      )
		      or (
		        $4::boolean = true
		        and lower(coalesce(source_payload->>'fonte', source_payload->>'empresa', '')) like '%onnet%'
		      )
		    )`,
		[collectionPath, normalizedSources, deleteSempre, deleteOnnet],
	);
	return result.rowCount || 0;
}

module.exports = {
	COLLECTIONS,
	deleteDocument,
	deleteDocumentsByCollectionAndSources,
	findOrdensAbertasBySerie,
	getDocument,
	getCollectionLatestUpdatedAt,
	isOrdersCollection,
	listAllDocuments,
	listDocuments,
	replaceOrderDocumentsByCollectionAndSources,
	upsertDocument,
};
