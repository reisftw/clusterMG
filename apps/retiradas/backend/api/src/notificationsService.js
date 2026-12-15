const crypto = require("node:crypto");
const db = require("./db");
const { broadcastRealtime } = require("./realtime");
const pushNotifications = require("./pushNotificationsService");

const COLLECTION = "system_notifications";
const PREFERENCES_COLLECTION = "notification_preferences";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const COUNTERS_CACHE_TTL_MS = Math.max(
	Number(process.env.NOTIFICATIONS_COUNTERS_CACHE_TTL_MS || 10000),
	0,
);
const countersCache = new Map();
const DEFAULT_ENABLED_TYPES = {
	documentos_pendentes: true,
	documentos_administrativo_pendente: true,
	documentos_administrativo_reprovado: true,
	whatsapp_agendamento_auto: true,
	agendamento_nao_recolhido_mapa: true,
	agendamento_recolhido_mapa: true,
	atendimento_caso_novo: true,
	maps_solicitacao: true,
	sistema_critico: true,
	backup: true,
	api: true,
	geral: true,
};

const DOCUMENT_NOTIFICATION_TYPES = new Set([
	"documentos_pendentes",
	"documentos_administrativo_pendente",
	"documentos_administrativo_reprovado",
]);

const SYSTEM_NOTIFICATION_TYPES = new Set([
	"sistema_critico",
	"sistema_atualizacao",
]);

const RETIRADA_NOTIFICATION_TYPES = new Set([
	"whatsapp_agendamento_auto",
	"agendamento_nao_recolhido_mapa",
	"agendamento_recolhido_mapa",
	"atendimento_caso_novo",
	"maps_solicitacao",
]);

const DOCUMENT_AND_SYSTEM_ROLES = new Set([
	"supervisor_administrativo",
	"analista_administrativo",
	"supervisor",
	"backoffice",
]);

function nowIso() {
	return new Date().toISOString();
}

function normalizeLimit(value) {
	const parsed = Number(value || DEFAULT_LIMIT);
	if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
	return Math.min(Math.max(Math.trunc(parsed), 1), MAX_LIMIT);
}

function normalizeOffset(value) {
	const parsed = Number(value || 0);
	if (!Number.isFinite(parsed)) return 0;
	return Math.max(Math.trunc(parsed), 0);
}

function userKey(user = {}) {
	return (
		String(user.uid || user.id || user.email || "anonimo").trim() || "anonimo"
	);
}

function userRole(user = {}) {
	return String(user.role || user.profile?.role || "")
		.trim()
		.toLowerCase();
}

function userHasPermission(user = {}, permission) {
	if (userRole(user) === "admin") return true;
	const permissions = [
		...(Array.isArray(user.permissions) ? user.permissions : []),
		...(Array.isArray(user.profile?.permissions) ? user.profile.permissions : []),
	].map(normalizeText);
	return permissions.includes(permission);
}

function countersCacheKey(user = {}) {
	return JSON.stringify({
		uid: userKey(user),
		role: userRole(user),
		regional: normalizeText(user.regional || user.profile?.regional),
		empresaId: normalizeText(
			user.empresaId ||
				user.empresa_id ||
				user.profile?.empresaId ||
				user.profile?.empresa_id,
		),
	});
}

function clearCountersCache() {
	countersCache.clear();
}

function getCachedCounters(key) {
	if (!COUNTERS_CACHE_TTL_MS) return null;
	const cached = countersCache.get(key);
	if (!cached) return null;
	if (Date.now() - cached.createdAt > COUNTERS_CACHE_TTL_MS) {
		countersCache.delete(key);
		return null;
	}
	return cached.value;
}

function setCachedCounters(key, value) {
	if (!COUNTERS_CACHE_TTL_MS) return;
	countersCache.set(key, { createdAt: Date.now(), value });
}

function normalizeText(value) {
	return String(value || "").trim();
}

function normalizeComparableText(value) {
	return normalizeText(value)
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();
}

function formatMonthLabel(value) {
	const match = String(value || "").match(/^(\d{4})-(\d{2})$/);
	if (!match) return normalizeText(value) || "-";
	const months = [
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
	return `${months[Number(match[2]) - 1] || match[2]}/${match[1]}`;
}

function userRegional(user = {}) {
	return normalizeText(user.regional || user.profile?.regional);
}

function userEmpresaId(user = {}) {
	return normalizeText(
		user.empresaId ||
			user.empresa_id ||
			user.profile?.empresaId ||
			user.profile?.empresa_id,
	);
}

function normalizeTargets(targets = {}) {
	return {
		all: targets.all === true,
		roles: Array.isArray(targets.roles)
			? targets.roles.map((role) => String(role).toLowerCase())
			: [],
		regionals: Array.isArray(targets.regionais) ? targets.regionais : [],
		empresas: Array.isArray(targets.empresas) ? targets.empresas : [],
		users: Array.isArray(targets.users) ? targets.users : [],
	};
}

function roleCanSeeType(role, type) {
	if (role === "admin") return true;
	if (role === "backoffice_retirada")
		return RETIRADA_NOTIFICATION_TYPES.has(type);
	if (DOCUMENT_AND_SYSTEM_ROLES.has(role)) {
		return (
			DOCUMENT_NOTIFICATION_TYPES.has(type) ||
			SYSTEM_NOTIFICATION_TYPES.has(type) ||
			type === "maps_solicitacao"
		);
	}
	return true;
}

function targetMatchesUser(targets, user = {}) {
	const role = userRole(user);
	const regional = normalizeComparableText(userRegional(user));
	const empresaId = userEmpresaId(user);
	const uid = userKey(user);

	if (targets.users.length && !targets.users.includes(uid)) return false;
	if (targets.roles.length && !targets.roles.includes(role)) return false;
	if (
		targets.regionals.length &&
		!targets.regionals.some(
			(item) => normalizeComparableText(item) === regional,
		)
	)
		return false;
	if (targets.empresas.length && !targets.empresas.includes(empresaId))
		return false;
	return true;
}

function canSeeNotification(data = {}, user = {}) {
	const role = userRole(user);
	const type = normalizeText(data.type || "geral");
	if (
		type === "maps_solicitacao" &&
		!userHasPermission(user, "retiradas.maps.v2.view_requests")
	) return false;
	return (
		roleCanSeeType(role, type) &&
		targetMatchesUser(normalizeTargets(data.targets), user)
	);
}

function mapNotification(row, user) {
	const data = row?.data || {};
	const readBy =
		data.readBy && typeof data.readBy === "object" ? data.readBy : {};
	const key = userKey(user);
	return {
		id: row.document_id,
		path: row.path,
		type: data.type || "geral",
		title: data.title || "Notificação",
		message: data.message || "",
		severity: data.severity || "info",
		targetPath: data.targetPath || "",
		createdAt: data.createdAt || row.updated_at || row.imported_at,
		createdById: data.createdById || "",
		createdByName: data.createdByName || "",
		meta: data.meta || {},
		targets: data.targets || {},
		read: Boolean(readBy[key]),
		readAt: readBy[key] || null,
	};
}

async function createNotification({
	type = "geral",
	title = "Notificação",
	message = "",
	targetPath = "",
	severity = "info",
	user = {},
	meta = {},
	targets = {},
	dedupeKey = "",
} = {}) {
	const id = dedupeKey
		? String(dedupeKey).replace(/[^\w.-]/g, "_")
		: `${Date.now().toString(36)}-${crypto.randomUUID()}`;
	const createdAt = nowIso();
	const data = {
		id,
		type,
		title,
		message,
		severity,
		targetPath,
		createdAt,
		createdById: userKey(user),
		createdByName: normalizeText(user.nome || user.displayName || user.email),
		readBy: {},
		targets,
		meta,
	};

	await db.query(
		`insert into app_documents (path, collection_path, document_id, parent_path, data)
     values ($1, $2, $3, null, $4::jsonb)
     on conflict (path) do update set
       data = excluded.data,
       updated_at = now()`,
		[`${COLLECTION}/${id}`, COLLECTION, id, JSON.stringify(data)],
	);

	clearCountersCache();
	broadcastRealtime("notifications", {
		action: "created",
		id,
		type,
		targetPath,
		createdAt,
	});
	for (const target of normalizeTargets(targets).users) {
		await pushNotifications.recordEvent({
			notificationId: id,
			userId: target,
			userEmail: String(target).includes("@") ? target : "",
			eventType: "CREATED",
			channel: "IN_APP",
			dedupeKey: `${id}:${target}:created`,
		});
	}
	const pushDelivery = await pushNotifications.sendNotificationToTargets(data).catch((error) => {
		console.warn("[notifications] Falha no envio Web Push:", error?.message || error);
		return { selected: 0, sent: 0, failed: 0, error: error?.message || "Falha no push." };
	});
	return { ...data, pushDelivery };
}

async function notificationExists(id) {
	const result = await db.query(
		`select 1 from app_documents where path = $1 limit 1`,
		[`${COLLECTION}/${id}`],
	);
	return Boolean(result.rows[0]);
}

async function listRawNotifications({ limit, offset } = {}) {
	const result = await db.query(
		`select path, document_id, data, imported_at, updated_at
       from app_documents
      where collection_path = $1
      order by coalesce(data->>'createdAt', updated_at::text) desc
      limit $2 offset $3`,
		[COLLECTION, normalizeLimit(limit), normalizeOffset(offset)],
	);
	return result.rows;
}

async function listRawNotificationsByIds(ids = []) {
	if (!ids.length) return [];
	const result = await db.query(
		`select document_id, path, data, updated_at, imported_at
		   from app_documents
		  where collection_path = $1
		    and document_id = any($2::text[])`,
		[COLLECTION, ids],
	);
	return result.rows;
}

async function listRawNotificationsForMarkAll(key) {
	const result = await db.query(
		`select document_id, path, data, updated_at, imported_at
		   from app_documents
		  where collection_path = $1 and nullif(data->'readBy'->>($2::text),'') is null`,
		[COLLECTION,key],
	);
	return result.rows;
}

function filterMappedNotifications(
	items,
	{ user, type, severity, unread } = {},
) {
	const normalizedType = normalizeText(type);
	const normalizedSeverity = normalizeText(severity);
	const unreadOnly = unread === true || unread === "true";
	return items
		.filter((item) => canSeeNotification(item.data || {}, user))
		.map((row) => mapNotification(row, user))
		.filter((item) => !normalizedType || item.type === normalizedType)
		.filter(
			(item) => !normalizedSeverity || item.severity === normalizedSeverity,
		)
		.filter((item) => !unreadOnly || !item.read);
}

async function listNotifications({
	user,
	limit,
	offset,
	type,
	severity,
	unread,
} = {}) {
	await syncPendingDocumentNotifications({ user });
	const normalizedOffset = normalizeOffset(offset);
	const rawRows = await listRawNotifications({
		limit: normalizedOffset === 0 ? MAX_LIMIT : normalizeLimit(limit) * 3,
		offset: normalizedOffset,
	});
	const items = filterMappedNotifications(rawRows, {
		user,
		type,
		severity,
		unread,
	}).slice(0, normalizeLimit(limit));
	const unreadRows = normalizedOffset === 0
		? rawRows
		: await listRawNotifications({ limit: MAX_LIMIT, offset: 0 });
	const unreadCount = filterMappedNotifications(unreadRows, { user }).filter(
		(item) => !item.read,
	).length;
	return { items, unreadCount };
}

async function getNotificationStats({ user } = {}) {
	const rows = await listRawNotifications({ limit: 300, offset: 0 });
	const visible = filterMappedNotifications(rows, { user });
	const byType = {};
	const bySeverity = {};
	visible.forEach((item) => {
		byType[item.type] = (byType[item.type] || 0) + 1;
		bySeverity[item.severity] = (bySeverity[item.severity] || 0) + 1;
	});
	return {
		total: visible.length,
		unread: visible.filter((item) => !item.read).length,
		byType,
		bySeverity,
	};
}

async function markNotificationsRead({ user, ids = [], all = false } = {}) {
	const key = userKey(user);
	const readAt = nowIso();
	let readIds = (Array.isArray(ids) ? ids : [])
		.map((id) => String(id || "").trim())
		.filter(Boolean);
	if (all) {
		const visibleRows = await listRawNotificationsForMarkAll(key);
		readIds = filterMappedNotifications(visibleRows, { user }).map((item) => item.id);
	} else if (readIds.length) {
		const requestedRows = await listRawNotificationsByIds(readIds);
		readIds = filterMappedNotifications(requestedRows, { user }).map((item) => item.id);
	}
	if (!readIds.length) return { ok: true, updated: 0 };
	const result = await db.query(
		`with targets as materialized (
           select path from app_documents
            where collection_path = $1 and document_id = any($2::text[])
              and nullif(data#>>$3::text[], '') is null
            order by path for update
         )
         update app_documents d
            set data=jsonb_set(coalesce(d.data,'{}'::jsonb),'{readBy}',
                  (case when jsonb_typeof(d.data->'readBy')='object' then d.data->'readBy' else '{}'::jsonb end)
                  || jsonb_build_object(($3::text[])[2],$4::text),true),
                updated_at=now()
           from targets t where t.path=d.path and nullif(d.data#>>$3::text[], '') is null
           returning d.document_id`,
		[COLLECTION, readIds, ["readBy", key], readAt],
	);
	if(!result.rowCount)return {ok:true,updated:0};
	readIds=result.rows.map(row=>row.document_id);

	clearCountersCache();
	broadcastRealtime("notifications", { action: "read", userId: key });
	setImmediate(() => {
		pushNotifications.recordRead({ user, notificationIds: readIds }).catch(() => {});
	});
	return { ok: true, updated: result.rowCount || 0 };
}

async function getPreferences({ user } = {}) {
	const id = userKey(user);
	const result = await db.query(
		`select data from app_documents where path = $1`,
		[`${PREFERENCES_COLLECTION}/${id}`],
	);
	const data = result.rows[0]?.data || {};
	return {
		sound: data.sound || "ping",
		defaultAvatarUrl: data.defaultAvatarUrl || "",
		defaultAvatarDataUrl: data.defaultAvatarDataUrl || "",
		enabledTypes: {
			...DEFAULT_ENABLED_TYPES,
			...(data.enabledTypes || {}),
		},
		quietHours: data.quietHours || {
			enabled: false,
			start: "22:00",
			end: "07:00",
		},
	};
}

async function savePreferences({ user, preferences = {} } = {}) {
	const id = userKey(user);
	const current = await getPreferences({ user });
	const data = {
		...current,
		...preferences,
		enabledTypes: {
			...current.enabledTypes,
			...(preferences.enabledTypes || {}),
		},
		updatedAt: nowIso(),
	};
	await db.query(
		`insert into app_documents (path, collection_path, document_id, parent_path, data)
     values ($1, $2, $3, null, $4::jsonb)
     on conflict (path) do update set data = excluded.data, updated_at = now()`,
		[
			`${PREFERENCES_COLLECTION}/${id}`,
			PREFERENCES_COLLECTION,
			id,
			JSON.stringify(data),
		],
	);
	return data;
}

async function countPendingDocuments(user = {}) {
	const role = userRole(user);
	const params = [
		["supervisor_administrativo", "analista_administrativo"].includes(role)
			? "aguardando_administrativo"
			: "pendente",
	];
	const filters = ["status = $1"];

	if (role === "supervisor") {
		const regional = userRegional(user);
		if (regional) {
			params.push(regional);
			filters.push(`lower(regional) = lower($${params.length})`);
		}
	}

	if (role === "lider_empresa") {
		const empresaId = userEmpresaId(user);
		if (empresaId) {
			params.push(empresaId);
			filters.push(`empresa_id = $${params.length}`);
		}
	}

	const result = await db.query(
		`select count(*)::int as total
       from document_submissions
      where ${filters.join(" and ")}`,
		params,
	);
	return Number(result.rows[0]?.total || 0);
}

async function listPendingDocumentSubmissionsForUser(user = {}) {
	const role = userRole(user);
	const params = ["pendente"];
	const filters = ["status = $1"];

	if (role === "supervisor") {
		const regional = userRegional(user);
		if (!regional) return [];
		params.push(regional);
		filters.push(`lower(regional) = lower($${params.length})`);
	} else if (role === "lider_empresa") {
		const empresaId = userEmpresaId(user);
		if (!empresaId) return [];
		params.push(empresaId);
		filters.push(`empresa_id = $${params.length}`);
	} else if (role !== "admin") {
		return [];
	}

	const result = await db.query(
		`select id, empresa_id, empresa_nome, regional, mes_referencia, submitted_at, submitted_by_name
       from document_submissions
      where ${filters.join(" and ")}
      order by submitted_at desc, created_at desc
      limit 50`,
		params,
	);
	return result.rows;
}

function pendingDocumentNotificationId(row, user = {}) {
	const role = userRole(user);
	if (role === "admin") return `documentos_pendentes_admin_${row.id}`;
	if (role === "supervisor") return `documentos_pendentes_supervisor_${row.id}`;
	if (role === "lider_empresa") return `documentos_pendentes_empresa_${row.id}`;
	return "";
}

async function createPendingDocumentNotificationForRow(
	row,
	user = {},
	existingNotificationIds = null,
) {
	const role = userRole(user);
	const dedupeKey = pendingDocumentNotificationId(row, user);
	let targets = {};
	let targetPath = "/documentos/pendentes";

	if (role === "admin") {
		targets = { roles: ["admin"] };
	} else if (role === "supervisor") {
		targets = {
			roles: ["supervisor"],
			regionais: row.regional ? [row.regional] : [],
		};
	} else if (role === "lider_empresa") {
		targets = {
			roles: ["lider_empresa"],
			empresas: row.empresa_id ? [row.empresa_id] : [],
		};
		targetPath = "/terceirizados";
	} else {
		return null;
	}

	if (
		existingNotificationIds
			? existingNotificationIds.has(dedupeKey)
			: await notificationExists(dedupeKey)
	) return null;
	return createNotification({
		type: "documentos_pendentes",
		title: "Documentos pendentes",
		message: `${row.empresa_nome || "Empresa"} tem documentos de ${formatMonthLabel(row.mes_referencia)} aguardando avaliação.`,
		targetPath,
		severity: "warning",
		user: {},
		targets,
		dedupeKey,
		meta: {
			submissionId: row.id,
			empresaId: row.empresa_id,
			empresaNome: row.empresa_nome,
			regional: row.regional,
			mesReferencia: row.mes_referencia,
			submittedAt: row.submitted_at,
			submittedByName: row.submitted_by_name,
		},
	});
}

async function syncPendingDocumentNotifications({ user } = {}) {
	try {
		const rows = await listPendingDocumentSubmissionsForUser(user || {});
		const dedupeKeys = rows
			.map((row) => pendingDocumentNotificationId(row, user || {}))
			.filter(Boolean);
		const existingNotificationIds = new Set(
			(await listRawNotificationsByIds(dedupeKeys)).map((row) => row.document_id),
		);
		let created = 0;
		for (const row of rows) {
			const notification = await createPendingDocumentNotificationForRow(
				row,
				user || {},
				existingNotificationIds,
			);
			if (notification) {
				created += 1;
				existingNotificationIds.add(notification.id);
			}
		}
		return created;
	} catch (error) {
		console.error(
			"[notifications] Falha ao sincronizar documentos pendentes:",
			error?.message || error,
		);
		return 0;
	}
}

async function getCounters({ user } = {}) {
	const cacheKey = countersCacheKey(user || {});
	const cached = getCachedCounters(cacheKey);
	if (cached) return cached;
	const notifications = await listNotifications({ user, limit: 20 });
	const counters = {
		documentosPendentes: await countPendingDocuments(user || {}),
		notificacoesNaoLidas: notifications.unreadCount,
	};
	setCachedCounters(cacheKey, counters);
	return counters;
}

async function getSummary({ user } = {}) {
	const [preferences, notifications, documentosPendentes] = await Promise.all([
		getPreferences({ user }),
		listNotifications({ user, limit: 20 }),
		countPendingDocuments(user || {}),
	]);
	const counters = {
		documentosPendentes,
		notificacoesNaoLidas: notifications.unreadCount,
	};
	setCachedCounters(countersCacheKey(user || {}), counters);
	return {
		preferences,
		notifications,
		counters,
	};
}

async function createCriticalServiceAlerts({ user } = {}) {
	const apiStatus = require("./apiStatus");
	const status = await apiStatus.getApiStatus();
	const offlineServices = (status.services || []).filter(
		(service) => service.status !== "online",
	);
	const created = [];
	for (const service of offlineServices) {
		const hourKey = new Date().toISOString().slice(0, 13).replace(/\D/g, "");
		const notification = await createNotification({
			type: "sistema_critico",
			title: `${service.name} offline`,
			message:
				service.reason || "Serviço indisponível. Verifique o painel de APIs.",
			targetPath: "/configuracoes/apis",
			severity: "critical",
			user,
			targets: { roles: ["admin"] },
			dedupeKey: `critical_${service.id}_${hourKey}`,
			meta: {
				serviceId: service.id,
				serviceName: service.name,
				checkedAt: service.checkedAt,
				details: service.details || {},
			},
		});
		created.push(notification);
	}
	return {
		ok: true,
		checkedAt: status.checkedAt,
		created: created.length,
		offline: offlineServices.map((service) => ({
			id: service.id,
			name: service.name,
			reason: service.reason,
		})),
	};
}

module.exports = {
	createCriticalServiceAlerts,
	createNotification,
	getCounters,
	getNotificationStats,
	getPreferences,
	getSummary,
	listNotifications,
	markNotificationsRead,
	notificationExists,
	savePreferences,
};
