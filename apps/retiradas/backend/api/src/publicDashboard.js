const db = require("./db");
const ordensRepository = require("./ordensRepository");
const {
	buildMatchData,
	buildMatchMessages,
} = require("./operationalMatchSnapshot");
const { readStaleWhileRevalidate } = require("./staleWhileRevalidateCache");

const DEFAULT_PUBLIC_DASHBOARD_CACHE_TTL_MS = 60_000;
const DEFAULT_MATCH_REBUILD_IDLE_MS = 120_000;
const PUBLIC_DASHBOARD_BACKGROUND_REFRESH = !["0", "false", "off", "nao"].includes(
	String(process.env.PUBLIC_DASHBOARD_BACKGROUND_REFRESH ?? "true").trim().toLowerCase(),
);

const publicDashboardCache = {
	data: null,
	cachedAt: 0,
	pending: null,
};

const acompanhamentoResumoCache = {
	data: null,
	cachedAt: 0,
	pending: null,
};

const dashboardResumoCache = {
	data: null,
	cachedAt: 0,
	pending: null,
};

const MONTHS = [
	"Janeiro",
	"Fevereiro",
	"Março",
	"Abril",
	"Maio",
	"Junho",
	"Julho",
	"Agosto",
	"Setembro",
	"Outubro",
	"Novembro",
	"Dezembro",
];

function rowsToDocumentMap(rows = []) {
	const map = rows.reduce((acc, row) => {
		acc[row.documentId] = row.data || {};
		return acc;
	}, {});
	if (map.Marco && !map.Março) {
		map.Março = { ...map.Marco, mes: "Março", month: "Março" };
	}
	if (map.Março && !map.Marco) {
		map.Marco = { ...map.Março, mes: "Marco", month: "Marco" };
	}
	return map;
}

function rowYear(row = {}) {
	const value = Number(row?.data?.ano || row?.data?.year);
	if (Number.isInteger(value) && value >= 2020 && value <= 2100) return value;
	const match = String(row.documentId || "").match(/^(20\d{2})-/);
	return match ? Number(match[1]) : 2026;
}

function rowMonth(row = {}) {
	return (
		row?.data?.mes ||
		row?.data?.month ||
		String(row.documentId || "").replace(/^20\d{2}-/, "")
	);
}

function rowsToYearMaps(rows = []) {
	return rows.reduce((years, row) => {
		const year = rowYear(row);
		const month = rowMonth(row);
		if (!month) return years;
		if (!years[year]) years[year] = {};
		years[year][month] = row.data || {};
		return years;
	}, {});
}

function currentYearMap(years = {}) {
	const currentYear = new Date().getFullYear();
	return years[currentYear] || years[2026] || {};
}

function pickDefined(source = {}, keys = []) {
	return keys.reduce((acc, key) => {
		if (source[key] !== undefined) acc[key] = source[key];
		return acc;
	}, {});
}

function compactMetaRecord(record, { includeSources = false } = {}) {
	if (!record || typeof record !== "object") return record;
	const compact = pickDefined(record, [
		"id",
		"mes",
		"month",
		"ano",
		"year",
		"origem",
		"status",
		"updatedAt",
		"hubsoftUpdatedAt",
		"hubsoftLastProfile",
		"metaMode",
		"metaModeLabel",
		"meta",
		"metaDiaria",
		"metaSazonal",
		"totalOS",
		"cancelamentos",
		"totalCancelamentos",
		"percentAchieved",
		"temLancamentos",
		"planilhaCarregada",
		"lojaTotal",
		"agenteTotal",
		"propMult",
		"totalMultas",
		"multasDiarias",
		"saldoDiario",
		"rawDays",
		"technicians",
		"regionais",
	]);

	if (includeSources) {
		if (record.onnet) {
			compact.onnet = compactMetaRecord(record.onnet, { includeSources: false });
		}
		if (record.onnetSempre) {
			compact.onnetSempre = compactMetaRecord(record.onnetSempre, {
				includeSources: false,
			});
		}
	}

	return compact;
}

function compactDashboardResult(result = {}) {
	return Object.fromEntries(
		Object.entries(result).map(([month, record]) => [
			month,
			compactMetaRecord(record, { includeSources: true }),
		]),
	);
}

function compactAcompanhamentoResult(result = {}) {
	const compact = compactDashboardResult(result);
	if (compact.Março && compact.Marco) {
		delete compact.Marco;
	}
	return compact;
}

async function getDocumentData(path) {
	const collectionPath = String(path || "").split("/").filter(Boolean)[0] || "";
	if (ordensRepository.isOrdersCollection(collectionPath)) {
		const normalizedRecord = await ordensRepository.getDocument(path);
		if (normalizedRecord?.data) return normalizedRecord.data;
	}
	const result = await db.query(
		`select data
       from app_documents
      where path = $1`,
		[path],
	);
	return result.rows[0]?.data || null;
}

async function listCollectionData(collectionPath, { limit = 10000 } = {}) {
	if (ordensRepository.isOrdersCollection(collectionPath)) {
		return (await ordensRepository.listAllDocuments(collectionPath))
			.slice(0, Number(limit) || 10000)
			.map((record) => ({
				documentId: record.documentId,
				data: record.data || {},
			}));
	}
	const result = await db.query(
		`select document_id as "documentId", data
       from app_documents
      where collection_path = $1
      order by document_id
      limit $2`,
		[collectionPath, limit],
	);
	return result.rows;
}

// A single statement checks row versions and projects only changed JSONB values.
// Keep the previous map by reference so concurrent reads cannot evict our hits.
let compactMonths = new Map();
async function listCompactDashboardData(limit = 36) {
	const previous = compactMonths;
	const result = await db.query(
		`select document_id as "documentId", version,
		        case when version = any($2::text[]) then null else
		        (data - 'onnet' - 'onnetSempre') || jsonb_strip_nulls(jsonb_build_object(
		          'onnet', case when jsonb_typeof(data->'onnet') = 'object'
		                        then (data->'onnet') - 'onnet' - 'onnetSempre' end,
		          'onnetSempre', case when jsonb_typeof(data->'onnetSempre') = 'object'
		                              then (data->'onnetSempre') - 'onnet' - 'onnetSempre' end
		        )) end as data
		   from (select document_id, data,
		                concat_ws(':',tableoid,xmin,ctid,updated_at,document_id) as version
		         from app_documents where collection_path = 'dashboard') docs
		  order by document_id
		  limit $1`,
		[limit, [...previous.keys()]],
	);
	const next = new Map();
	const rows = result.rows.map(({ documentId, version, data }) => {
		const value = previous.get(version) ?? compactMetaRecord(data || {}, { includeSources: true });
		if (version) next.set(version, value);
		return { documentId, data: value };
	});
	compactMonths = next;
	return rows;
}

async function countDashboardCollections() {
	const result = await db.query(
		`select collection_path as collection, count(*)::int as total
		   from app_documents
		  where collection_path = any($1::text[])
		  group by collection_path`,
		[["feriados", "ferias", "colaboradores"]],
	);
	return Object.fromEntries(
		result.rows.map((row) => [row.collection, Number(row.total || 0)]),
	);
}

function getPublicDashboardCacheTtlMs() {
	const configuredTtl = Number(process.env.PUBLIC_DASHBOARD_CACHE_TTL_MS);
	if (!Number.isFinite(configuredTtl))
		return DEFAULT_PUBLIC_DASHBOARD_CACHE_TTL_MS;
	return Math.max(0, Math.min(configuredTtl, 5 * 60_000));
}

function getMatchRebuildIdleMs() {
	const configured = Number(process.env.PUBLIC_MATCH_REBUILD_IDLE_MS);
	if (!Number.isFinite(configured)) return DEFAULT_MATCH_REBUILD_IDLE_MS;
	return Math.max(0, Math.min(configured, 10 * 60_000));
}

let dashboardGeneration = 0;
function invalidatePublicDashboardCache() {
	dashboardGeneration++;
	publicDashboardCache.data = null;
	publicDashboardCache.cachedAt = 0;
	publicDashboardCache.pending = null;
	acompanhamentoResumoCache.data = null;
	acompanhamentoResumoCache.cachedAt = 0;
	acompanhamentoResumoCache.pending = null;
	dashboardResumoCache.data = null;
	dashboardResumoCache.cachedAt = 0;
	dashboardResumoCache.pending = null;
}

function toTime(value) {
	if (!value) return 0;
	const time = new Date(value).getTime();
	return Number.isFinite(time) ? time : 0;
}

function getSnapshotMetaTime(snapshot) {
	return toTime(
		snapshot?.meta?.data ||
			snapshot?.meta?.generatedAt ||
			snapshot?.generatedAt ||
			snapshot?.updatedAt,
	);
}

function normalizeOrderSource(order = {}) {
	const text = String(order.fonte || order.empresa || order.source || "")
		.trim()
		.toLowerCase();
	if (text.includes("onnet")) return "onnet";
	return "sempre";
}

async function resolveMatchSnapshots(
	matchOSRaw,
	agentesMatchOSRaw,
	{ allowRebuild = false } = {},
) {
	if (!allowRebuild) {
		return { matchOS: matchOSRaw, agentesMatchOS: agentesMatchOSRaw };
	}

	const matchCollection =
		ordensRepository.COLLECTIONS?.match || "match_os_abertas";
	const latestUpdatedAt = await ordensRepository.getCollectionLatestUpdatedAt(
		matchCollection,
	);
	const latestTime = toTime(latestUpdatedAt);
	const idleMs = Date.now() - latestTime;
	const currentSnapshotTime = Math.max(
		getSnapshotMetaTime(matchOSRaw),
		getSnapshotMetaTime(agentesMatchOSRaw),
	);
	if (
		!latestTime ||
		currentSnapshotTime >= latestTime ||
		idleMs < getMatchRebuildIdleMs()
	) {
		return { matchOS: matchOSRaw, agentesMatchOS: agentesMatchOSRaw };
	}

	const rows = await listCollectionData(matchCollection, {
		limit: 100000,
	});
	const orders = rows.map((row) => ({ id: row.documentId, ...row.data }));
	const matchData = buildMatchData(orders);
	const mensagens = buildMatchMessages(matchData);
	const totalSempre = orders.filter(
		(order) => normalizeOrderSource(order) === "sempre",
	).length;
	const totalOnnet = orders.filter(
		(order) => normalizeOrderSource(order) === "onnet",
	).length;
	const meta = {
		...(matchOSRaw?.meta || agentesMatchOSRaw?.meta || {}),
		data: new Date(latestTime).toISOString(),
		totalOS: orders.length,
		totalSempre,
		totalOnnet,
		mensagens,
		rebuiltFrom: "match_os_abertas",
		staleSnapshotAt: currentSnapshotTime
			? new Date(currentSnapshotTime).toISOString()
			: null,
	};

	const rebuilt = {
		matchOS: {
			data: {
				regionais: matchData.regionais,
				agentes: [],
				resumo: matchData.resumo,
			},
			meta,
		},
		agentesMatchOS: {
			data: {
				agentes: matchData.agentes,
				regionais: [],
				resumo: {
					...matchData.resumo,
					totalRegionais: 0,
					totalCidades: matchData.agentes.reduce(
						(sum, item) => sum + item.totalCidades,
						0,
					),
					totalMatches: matchData.agentes.reduce(
						(sum, item) => sum + item.totalMatches,
						0,
					),
				},
			},
			meta,
		},
	};
	await persistRebuiltMatchSnapshots(rebuilt).catch((error) => {
		console.error(
			"[publicDashboard] Falha ao persistir snapshot reconstruido do match:",
			error,
		);
	});
	return rebuilt;
}

async function persistRebuiltMatchSnapshots({ matchOS, agentesMatchOS } = {}) {
	if (typeof ordensRepository.upsertDocument !== "function") return;
	await Promise.all([
		ordensRepository.upsertDocument({
			path: "public_dashboard/match_os",
			collectionPath: "public_dashboard",
			documentId: "match_os",
			parentPath: null,
			data: matchOS,
		}),
		ordensRepository.upsertDocument({
			path: "public_dashboard/agentes_match_os",
			collectionPath: "public_dashboard",
			documentId: "agentes_match_os",
			parentPath: null,
			data: agentesMatchOS,
		}),
	]);
}

function compactMatchCity(cidade = {}) {
	return {
		cidade: cidade.cidade,
		totalMatches: Number(cidade.totalMatches || 0),
		totalRetiradasRelacionadas: Number(cidade.totalRetiradasRelacionadas || 0),
		isAgente: Boolean(cidade.isAgente),
	};
}

function compactMatchSection(section = []) {
	return (Array.isArray(section) ? section : []).map((item = {}) => ({
		regional: item.regional,
		totalMatches: Number(item.totalMatches || 0),
		totalCidades: Number(item.totalCidades || 0),
		isAgente: Boolean(item.isAgente),
		cidades: (Array.isArray(item.cidades) ? item.cidades : []).map(
			compactMatchCity,
		),
	}));
}

function compactMatchData(matchData = {}) {
	return {
		compact: true,
		resumo: matchData.resumo || null,
		regionais: compactMatchSection(matchData.regionais),
		agentes: compactMatchSection(matchData.agentes),
	};
}

function compactMatchSlice(slice) {
	if (!slice) return slice;
	if (slice.data && typeof slice.data === "object") {
		return {
			compact: true,
			meta: slice.meta || slice.data.meta || null,
			data: compactMatchData(slice.data),
		};
	}
	return {
		compact: true,
		meta: slice.meta || null,
		data: compactMatchData(slice),
	};
}

function compactMapaOrder(order = {}) {
	return {
		codigo: order.codigo || order.codigo_os || order.os || order.id || null,
		cliente: order.cliente || order.nome_cliente || order.nome || null,
		cidade: order.cidade || order.city || null,
		regional: order.regional || order.filial || null,
		tipo: order.tipo || order.tipo_os || order.servico || null,
	};
}

function compactDiarioEntry(entry = {}) {
	const horarios =
		entry.horarios && typeof entry.horarios === "object" ? entry.horarios : {};
	return {
		date: entry.date || entry.data || null,
		monthKey: entry.monthKey || entry.month_key || null,
		horarios: {
			"11h": Number(horarios["11h"] || entry["11h"] || 0),
			"14h": Number(horarios["14h"] || entry["14h"] || 0),
			"16h": Number(horarios["16h"] || entry["16h"] || 0),
			"18h": Number(horarios["18h"] || entry["18h"] || 0),
			"23:59": Number(horarios["23:59"] || entry["23:59"] || 0),
		},
		hourlyTotal: Number(entry.hourlyTotal || entry.deliveredTotal || 0),
		deliveredTotal: Number(entry.deliveredTotal || entry.hourlyTotal || 0),
		fines: Number(entry.fines || 0),
		appointmentFines: Number(entry.appointmentFines || 0),
		updatedAt: entry.updatedAt || null,
	};
}

function compactDiarioSlice(rows = []) {
	return {
		compact: true,
		entries: rows
			.map((row) => compactDiarioEntry(row.data || row))
			.filter((entry) => entry.date)
			.sort((a, b) => String(a.date).localeCompare(String(b.date))),
	};
}

function compactMapaSlice(slice) {
	if (!slice) return slice;
	const data =
		slice.data && typeof slice.data === "object" ? slice.data : slice;
	const ordens = Array.isArray(data.ordens) ? data.ordens : [];
	return {
		compact: true,
		totalOrdens: Number(
			data.totalOrdens || data.summary?.totalOrdens || ordens.length || 0,
		),
		generatedAt:
			data.generatedAt || data.meta?.generatedAt || slice.generatedAt || null,
		meta: data.meta || null,
		summary: data.summary || null,
		sample: ordens.slice(0, 10).map(compactMapaOrder),
	};
}

function compactDashboardDomain(snapshot = {}) {
	const painelRetiradas = snapshot.painel?.retiradas || {};
	return {
		domain: snapshot.domain,
		generatedAt: snapshot.generatedAt,
		compact: true,
		dashboard: {
			data: {
				feriadosTotal: snapshot.dashboard?.data?.feriados?.length || 0,
				feriasTotal: snapshot.dashboard?.data?.ferias?.length || 0,
				colaboradoresTotal:
					snapshot.dashboard?.data?.colaboradores?.length || 0,
			},
		},
		metas: {
			lastUpdate: snapshot.metas?.lastUpdate || null,
			baseConfig: snapshot.metas?.baseConfig || null,
			forcaTarefa: snapshot.metas?.forcaTarefa || null,
		},
		painel: {
			retiradas: {
				result: compactDashboardResult(painelRetiradas.result || {}),
				meta: painelRetiradas.meta || null,
				baseConfig: painelRetiradas.baseConfig || snapshot.metas?.baseConfig || null,
				feriadosTotal: painelRetiradas.feriados?.length || 0,
			},
			forcaTarefa: snapshot.painel?.forcaTarefa || snapshot.metas?.forcaTarefa || null,
		},
	};
}

function compactOperationalDomain(snapshot = {}) {
	return {
		domain: snapshot.domain,
		generatedAt: snapshot.generatedAt,
		compact: true,
		mapa: compactMapaSlice(snapshot.mapa),
		matchOS: compactMatchSlice(snapshot.matchOS),
		agentesMatchOS: compactMatchSlice(snapshot.agentesMatchOS),
	};
}

function compactSnapshotDomain(domain, snapshot) {
	if (!snapshot) return snapshot;
	if (domain === "dashboard") return compactDashboardDomain(snapshot);
	if (domain === "operacional") return compactOperationalDomain(snapshot);
	return {
		domain: snapshot.domain || domain,
		generatedAt: snapshot.generatedAt,
		compact: true,
	};
}

function normalizeHoliday(item = {}) {
	return {
		...item,
		date: item.date || item.data || "",
		name: item.name || item.nome || item.descricao || "",
	};
}

async function buildMetasSlice() {
	const [metasRows, config, feriadosRows, auditoriaRows] = await Promise.all([
		listCollectionData("metas", { limit: 60 }),
		getDocumentData("config/metas"),
		listCollectionData("feriados", { limit: 300 }),
		Promise.resolve(null),
	]);

	const years = rowsToYearMaps(metasRows);
	return {
		all: currentYearMap(years),
		years,
		lastUpdate: config?.lastUpdate || null,
		forcaTarefa: config?.forcaTarefa || null,
		baseConfig: config?.baseConfig || null,
		feriados: feriadosRows
			.map((row) => normalizeHoliday(row.data))
			.map((item) => item.date)
			.filter(Boolean)
			.map((date) => {
				const parts = String(date).split("-");
				return parts.length === 3 ? `${parts[1]}-${parts[2]}` : null;
			})
			.filter(Boolean),
		auditoriaAgentes: auditoriaRows,
	};
}

async function buildDashboardDomain() {
	const [dashboardRows, feriadosRows, feriasRows, colaboradoresRows, metas] =
		await Promise.all([
			listCollectionData("dashboard", { limit: 60 }),
			listCollectionData("feriados", { limit: 300 }),
			listCollectionData("ferias", { limit: 2000 }),
			listCollectionData("colaboradores", { limit: 2000 }),
			buildMetasSlice(),
		]);

	const dashboardYears = rowsToYearMaps(dashboardRows);
	return {
		domain: "dashboard",
		generatedAt: new Date().toISOString(),
		dashboard: {
			data: {
				feriados: feriadosRows.map((row) => normalizeHoliday(row.data)),
				ferias: feriasRows.map((row) => ({ id: row.documentId, ...row.data })),
				colaboradores: colaboradoresRows.map((row) => ({
					id: row.documentId,
					...row.data,
				})),
			},
		},
		metas,
		painel: {
			retiradas: {
				result: currentYearMap(dashboardYears),
				years: dashboardYears,
				meta: { generatedAt: new Date().toISOString() },
				baseConfig: metas.baseConfig || null,
				feriados: feriadosRows.map((row) => normalizeHoliday(row.data)),
			},
			forcaTarefa: metas.forcaTarefa,
		},
	};
}

async function buildCompactDashboardDomain() {
	const [dashboardRows, counts, config] = await Promise.all([
		listCompactDashboardData(36),
		countDashboardCollections(),
		getDocumentData("config/metas"),
	]);
	const generatedAt = new Date().toISOString();
	const baseConfig = config?.baseConfig || null;
	const forcaTarefa = config?.forcaTarefa || null;

	return {
		domain: "dashboard",
		generatedAt,
		compact: true,
		dashboard: {
			data: {
				feriadosTotal: counts.feriados || 0,
				feriasTotal: counts.ferias || 0,
				colaboradoresTotal: counts.colaboradores || 0,
			},
		},
		metas: {
			lastUpdate: config?.lastUpdate || null,
			baseConfig,
			forcaTarefa,
		},
		painel: {
			retiradas: {
				result: compactDashboardResult(rowsToDocumentMap(dashboardRows)),
				meta: { generatedAt, lastUpdate: config?.lastUpdate || null },
				baseConfig,
				feriadosTotal: counts.feriados || 0,
			},
			forcaTarefa,
		},
	};
}

function combineRecoveredMetrics(recovered = {}, storeRecovered = {}, officialTotal = 0) {
	const classified = Number(recovered.total || 0) + Number(storeRecovered.total || 0);
	const total = Number(officialTotal || 0) || classified;
	return {
		total,
		fast: Number(recovered.fast || 0) + Number(storeRecovered.fast || 0),
		ac: Number(recovered.ac || 0) + Number(storeRecovered.ac || 0),
		ax: Number(recovered.ax || 0) + Number(storeRecovered.ax || 0),
		unclassified: Math.max(total - classified, 0),
		value: Number(recovered.value || 0) + Number(storeRecovered.value || 0),
	};
}

async function buildDashboardResumo() {
	const saoPauloMonth = Number(new Intl.DateTimeFormat("en-US", {
		timeZone: "America/Sao_Paulo",
		month: "numeric",
	}).format(new Date()));
	const currentMonthName = MONTHS[saoPauloMonth - 1];
	const [feriadosRows, feriasRows, colaboradoresRows, cancellationsResult, returnedResult, recoveredResult, storeRecoveredResult, dashboardMonthResult] = await Promise.all([
		listCollectionData("feriados", { limit: 300 }),
		listCollectionData("ferias", { limit: 2000 }),
		listCollectionData("colaboradores", { limit: 2000 }),
		db.query(`select count(*)::int as total, max(updated_at) as updated_at
			from service_order_cancellation_records
			where data_cancelamento = (now() at time zone 'America/Sao_Paulo')::date`),
		db.query(`with official as (select max(finished) as last from cad_imports where status in ('Concluído','Com inconsistências'))
 select count(*)::int total, (select last from official) updated_at from counted_cad_orders cross join official where receipt is not null and (closed at time zone 'America/Sao_Paulo')::date=(now() at time zone 'America/Sao_Paulo')::date-1 and last is not null
 having exists(select from official where last is not null)
 union all select count(distinct serial)::int as total,
			(select touched_at from receipt_runs where job='projection') as updated_at
			from receipt_custody where moved_at >= ((now() at time zone 'America/Sao_Paulo')::date-1)::timestamp at time zone 'America/Sao_Paulo'
			and moved_at < (now() at time zone 'America/Sao_Paulo')::date::timestamp at time zone 'America/Sao_Paulo' and not exists(select from official where last is not null)
 having not exists(select from official where last is not null)`),
		db.query(`select count(*) filter (where equipment_type in ('FAST', 'AC', 'AX'))::int as total,
			count(*) filter (where equipment_type = 'FAST')::int as fast,
			count(*) filter (where equipment_type = 'AC')::int as ac,
			count(*) filter (where equipment_type = 'AX')::int as ax,
			coalesce(sum(equipment_unit_value) filter (
				where equipment_type in ('FAST', 'AC', 'AX') and equipment_unit_value > 0
			), 0)::numeric as value,
			max(updated_at) as updated_at
			from counted_recovery_snapshots
			where (closed_at at time zone 'America/Sao_Paulo') >=
			      date_trunc('month', now() at time zone 'America/Sao_Paulo')
			  and (closed_at at time zone 'America/Sao_Paulo') <
			      date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month'`),
		db.query(`select count(*) filter (where raw_excerpt->>'equipment_type' in ('FAST', 'AC', 'AX'))::int as total,
			count(*) filter (where raw_excerpt->>'equipment_type' = 'FAST')::int as fast,
			count(*) filter (where raw_excerpt->>'equipment_type' = 'AC')::int as ac,
			count(*) filter (where raw_excerpt->>'equipment_type' = 'AX')::int as ax,
			coalesce(sum(case raw_excerpt->>'equipment_type'
				when 'FAST' then 105 when 'AC' then 150 when 'AX' then 210 else 0 end), 0)::numeric as value,
			max(updated_at) as updated_at
			from hubsoft_sync_records
			where profile = 'LOJA' and active = true
			  and (source_date at time zone 'America/Sao_Paulo') >=
			      date_trunc('month', now() at time zone 'America/Sao_Paulo')
			  and (source_date at time zone 'America/Sao_Paulo') <
			      date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month'`),
		db.query(`select data, updated_at
			from app_documents
			where collection_path = 'dashboard' and document_id = $1
			limit 1`, [currentMonthName]),
	]);
	const cancellations = cancellationsResult.rows[0] || {};
	const returned = returnedResult.rows[0] || {};
	const recovered = recoveredResult.rows[0] || {};
	const storeRecovered = storeRecoveredResult.rows[0] || {};
	const dashboardMonth = dashboardMonthResult.rows[0]?.data || {};
	const officialRecoveredTotal = Number(dashboardMonth.totalOS || 0) + Number(dashboardMonth.onnet?.totalOS || 0);
	const recoveredMetrics = combineRecoveredMetrics(recovered, storeRecovered, officialRecoveredTotal);

	return {
		generatedAt: new Date().toISOString(),
		feriados: feriadosRows.map((row) => normalizeHoliday(row.data)),
		ferias: feriasRows.map((row) => ({ id: row.documentId, ...row.data })),
		colaboradores: colaboradoresRows.map((row) => ({
			id: row.documentId,
			...row.data,
		})),
		operationalMetrics: {
			cancellationsToday: {
				total: Number(cancellations.total || 0),
				updatedAt: cancellations.updated_at || null,
			},
			returnedToStockYesterday: {
				total: Number(returned.total || 0),
				updatedAt: returned.updated_at || null,
			},
			recoveredThisMonth: {
				...recoveredMetrics,
				updatedAt: dashboardMonthResult.rows[0]?.updated_at || recovered.updated_at || storeRecovered.updated_at || null,
			},
		},
	};
}

async function buildRhDomain() {
	const [colaboradoresRows, feriasRows] = await Promise.all([
		listCollectionData("colaboradores", { limit: 2000 }),
		listCollectionData("ferias", { limit: 2000 }),
	]);

	return {
		domain: "rh",
		generatedAt: new Date().toISOString(),
		colaboradores: {
			items: colaboradoresRows.map((row) => ({
				id: row.documentId,
				...row.data,
			})),
		},
		ferias: feriasRows.map((row) => ({ id: row.documentId, ...row.data })),
	};
}

async function buildOperationalDomain({ repairMatch = false } = {}) {
	const [mapaRaw, matchOSRaw, agentesMatchOSRaw] = await Promise.all([
		getDocumentData("public_dashboard/mapa_os"),
		getDocumentData("public_dashboard/match_os"),
		getDocumentData("public_dashboard/agentes_match_os"),
	]);
	const { matchOS, agentesMatchOS } = await resolveMatchSnapshots(
		matchOSRaw,
		agentesMatchOSRaw,
		{ allowRebuild: repairMatch },
	);

	return {
		domain: "operacional",
		generatedAt: new Date().toISOString(),
		mapa: mapaRaw,
		matchOS,
		agentesMatchOS,
	};
}

async function buildPublicDashboard({
	mapaDetail = false,
	matchDetail = false,
} = {}) {
	const [
		dashboardRows,
		agentesRows,
		feriadosRows,
		config,
		mapaRaw,
		matchOSRaw,
		agentesMatchOSRaw,
	] = await Promise.all([
		listCollectionData("dashboard", { limit: 60 }),
		listCollectionData("dashboardagentes", { limit: 60 }),
		listCollectionData("feriados", { limit: 300 }),
		getDocumentData("config/metas"),
		getDocumentData("public_dashboard/mapa_os"),
		getDocumentData("public_dashboard/match_os"),
		getDocumentData("public_dashboard/agentes_match_os"),
	]);
	const mapa = mapaDetail ? mapaRaw : compactMapaSlice(mapaRaw);
	const { matchOS: matchOSFull, agentesMatchOS: agentesMatchOSFull } =
		await resolveMatchSnapshots(matchOSRaw, agentesMatchOSRaw, {
			allowRebuild: matchDetail,
		});
	const matchOS = matchDetail ? matchOSFull : compactMatchSlice(matchOSFull);
	const agentesMatchOS = matchDetail
		? agentesMatchOSFull
		: compactMatchSlice(agentesMatchOSFull);

	const dashboardYears = rowsToYearMaps(dashboardRows);
	const agentesYears = rowsToYearMaps(agentesRows);
	return {
		generatedAt: new Date().toISOString(),
		mapa,
		matchOS,
		agentesMatchOS,
		metas: {
			lastUpdate: config?.lastUpdate || null,
			baseConfig: config?.baseConfig || null,
			forcaTarefa: config?.forcaTarefa || null,
		},
		painel: {
			retiradas: {
				result: compactDashboardResult(currentYearMap(dashboardYears)),
				years: Object.fromEntries(Object.entries(dashboardYears).map(([year, records]) => [year, compactDashboardResult(records)])),
				meta: {
					generatedAt: new Date().toISOString(),
					lastUpdate: config?.lastUpdate || null,
				},
				feriados: feriadosRows.map((row) => normalizeHoliday(row.data)),
			},
			agentes: {
				result: currentYearMap(agentesYears),
				years: agentesYears,
				meta: { generatedAt: new Date().toISOString() },
			},
			forcaTarefa: config?.forcaTarefa || null,
		},
		months: MONTHS,
	};
}

async function buildAcompanhamentoResumo() {
	const [
		dashboardRows,
		feriadosRows,
		config,
		mapaRaw,
		matchOSRaw,
		agentesMatchOSRaw,
		diarioRows,
	] = await Promise.all([
		listCollectionData("dashboard", { limit: 36 }),
		listCollectionData("feriados", { limit: 300 }),
		getDocumentData("config/metas"),
		getDocumentData("public_dashboard/mapa_os"),
		getDocumentData("public_dashboard/match_os"),
		getDocumentData("public_dashboard/agentes_match_os"),
		listCollectionData("acompanhamento_diario", { limit: 1000 }),
	]);
	const { matchOS: matchOSFull, agentesMatchOS: agentesMatchOSFull } =
		await resolveMatchSnapshots(matchOSRaw, agentesMatchOSRaw, {
			allowRebuild: false,
		});

	return {
		generatedAt: new Date().toISOString(),
		mapa: compactMapaSlice(mapaRaw),
		matchOS: compactMatchSlice(matchOSFull),
		agentesMatchOS: compactMatchSlice(agentesMatchOSFull),
		acompanhamentoDiario: compactDiarioSlice(diarioRows),
		metas: {
			lastUpdate: config?.lastUpdate || null,
			baseConfig: config?.baseConfig || null,
			forcaTarefa: config?.forcaTarefa || null,
		},
		painel: {
			retiradas: {
				result: compactAcompanhamentoResult(rowsToDocumentMap(dashboardRows)),
				meta: {
					generatedAt: new Date().toISOString(),
					lastUpdate: config?.lastUpdate || null,
				},
				feriados: feriadosRows.map((row) => normalizeHoliday(row.data)),
			},
			forcaTarefa: config?.forcaTarefa || null,
		},
		months: MONTHS,
	};
}

async function getCachedAcompanhamentoResumo() {
	return readStaleWhileRevalidate(
		acompanhamentoResumoCache,
		buildAcompanhamentoResumo,
		getPublicDashboardCacheTtlMs(),
		{ backgroundRefresh: PUBLIC_DASHBOARD_BACKGROUND_REFRESH },
	);
}

async function getCachedPublicDashboard(options = {}) {
	const matchDetail = Boolean(options.matchDetail);
	const mapaDetail = Boolean(options.mapaDetail);
	if (matchDetail || mapaDetail) {
		return {
			data: await buildPublicDashboard({ mapaDetail, matchDetail }),
			cacheStatus: mapaDetail ? "BYPASS_MAPA_DETAIL" : "BYPASS_DETAIL",
			cacheAgeMs: 0,
		};
	}

	return readStaleWhileRevalidate(
		publicDashboardCache,
		buildPublicDashboard,
		getPublicDashboardCacheTtlMs(),
		{ backgroundRefresh: PUBLIC_DASHBOARD_BACKGROUND_REFRESH },
	);
}

async function getCachedDashboardResumo() {
	return readStaleWhileRevalidate(
		dashboardResumoCache,
		buildDashboardResumo,
		getPublicDashboardCacheTtlMs(),
		{ backgroundRefresh: PUBLIC_DASHBOARD_BACKGROUND_REFRESH },
	);
}

async function buildSnapshotDomain(domain, { compact = false } = {}) {
	if (domain === "dashboard") {
		if (compact) return buildCompactDashboardDomain();
		const snapshot = await buildDashboardDomain();
		return snapshot;
	}
	if (domain === "rh") {
		const snapshot = await buildRhDomain();
		return compact ? compactSnapshotDomain(domain, snapshot) : snapshot;
	}
	if (domain === "operacional") {
		const snapshot = await buildOperationalDomain({ repairMatch: !compact });
		return compact ? compactSnapshotDomain(domain, snapshot) : snapshot;
	}
	if (domain === "financeiro") {
		const snapshot = {
			domain: "financeiro",
			generatedAt: new Date().toISOString(),
		};
		return compact ? compactSnapshotDomain(domain, snapshot) : snapshot;
	}
	return null;
}

module.exports = {
	__testables: {
		combineRecoveredMetrics,
		currentYearMap,
		rowMonth,
		rowYear,
		rowsToYearMaps,
	},
	buildAcompanhamentoResumo,
	buildDashboardResumo,
	buildCompactDashboardDomain,
	buildPublicDashboard,
	buildSnapshotDomain,
	getCachedAcompanhamentoResumo,
	getCachedDashboardResumo,
	getCachedPublicDashboard,
	invalidatePublicDashboardCache,
	getDashboardGeneration: () => dashboardGeneration,
};
