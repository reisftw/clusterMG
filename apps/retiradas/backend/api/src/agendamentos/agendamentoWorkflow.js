const db = require("../db");
const regionalStats = require("./regionalAttempts");
const documents = require("../documents");
const { broadcastRealtime } = require("../realtime");
const { getUserRegional } = require("../security/regionalScope");

const RECONTACT_SETTINGS_PATH = "agendamento_configuracao/recontato";
const DEFAULT_RECONTACT_MESSAGE = `Olá, {{primeiro_nome}}! Tudo bem? 😊

Aqui é da equipe de retirada de equipamentos da Sempre Internet.

Infelizmente, não conseguimos concluir a retirada dos equipamentos que estava agendada para o dia {{data_agendamento}}.

Pedimos desculpas pelo ocorrido e gostaríamos de combinar uma nova data para realizar o atendimento.

Qual seria a melhor data para você?

Agradecemos pela compreensão e ficamos no aguardo do seu retorno! 💙`;

const STATUS = Object.freeze({
	WAITING: "Aguardando dia",
	SENT: "Enviado ao tecnico",
	DELIVERED: "Entregue",
	COMPLETED: "Concluido",
	NOT_COLLECTED: "Nao recolhido",
	RECONTACT: "Aguardando recontato",
	CUSTOMER: "Aguardando cliente",
	CANCELLED: "Cancelado",
	FINE: "Multa",
});

const TERMINAL = new Set([STATUS.DELIVERED, STATUS.COMPLETED, STATUS.CANCELLED, STATUS.FINE]);
const ALLOWED_TRANSITIONS = Object.freeze({
	[STATUS.WAITING]: new Set([STATUS.SENT, STATUS.COMPLETED, STATUS.RECONTACT, STATUS.CANCELLED, STATUS.FINE]),
	[STATUS.SENT]: new Set([STATUS.COMPLETED, STATUS.DELIVERED, STATUS.NOT_COLLECTED, STATUS.RECONTACT, STATUS.CANCELLED, STATUS.FINE]),
	[STATUS.NOT_COLLECTED]: new Set([STATUS.COMPLETED, STATUS.RECONTACT, STATUS.CANCELLED, STATUS.FINE]),
	[STATUS.RECONTACT]: new Set([STATUS.CUSTOMER, STATUS.WAITING, STATUS.COMPLETED, STATUS.CANCELLED, STATUS.FINE]),
	[STATUS.CUSTOMER]: new Set([STATUS.WAITING, STATUS.RECONTACT, STATUS.CANCELLED, STATUS.FINE]),
	[STATUS.DELIVERED]: new Set(),
	[STATUS.COMPLETED]: new Set(),
	[STATUS.CANCELLED]: new Set(),
	[STATUS.FINE]: new Set(),
});

function actor(user = {}) {
	const emailName = String(user.email || "")
		.split("@")[0]
		.split(/[._-]+/)
		.filter(Boolean)
		.map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`)
		.join(" ");
	return {
		id: String(user.uid || user.id || user.email || "").trim(),
		name: String(
			user.profile?.nome ||
			user.profile?.displayName ||
			user.profile?.display_name ||
			user.nome ||
			user.name ||
			user.displayName ||
			emailName ||
			"Sistema",
		).trim(),
	};
}

function httpError(statusCode, message, details) {
	const error = new Error(message);
	error.statusCode = statusCode;
	if (details) error.details = details;
	return error;
}

function assertTransition(from, to, manualRegional = false) {
	if (manualRegional && to === STATUS.SENT && [STATUS.NOT_COLLECTED, STATUS.RECONTACT, STATUS.CUSTOMER].includes(from)) return;
	if (from === to) return;
	if (!ALLOWED_TRANSITIONS[from]?.has(to)) {
		throw httpError(409, `Transição inválida de ${from || "status vazio"} para ${to}.`);
	}
}

function normalizePhone(value) {
	let digits = String(value || "").replace(/\D/g, "");
	if (digits.startsWith("00")) digits = digits.slice(2);
	if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
	if (!/^55\d{10,11}$/.test(digits)) return "";
	return digits;
}

function firstName(value) {
	return String(value || "").trim().split(/\s+/)[0] || "";
}

function formatAppointmentDate(value) {
	if (!value) return "";
	const raw = value instanceof Date ? value : String(value).trim();
	const dateOnly = typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw);
	const parsed = value instanceof Date
		? new Date(value.getTime())
		: new Date(dateOnly ? `${raw}T12:00:00` : raw);
	if (Number.isNaN(parsed.getTime())) return "";
	return parsed.toLocaleDateString("pt-BR", { timeZone: dateOnly ? "America/Sao_Paulo" : undefined });
}

function buildWhatsappMessage(appointment = {}, template = DEFAULT_RECONTACT_MESSAGE) {
	const name = firstName(appointment.cliente_nome);
	const date = formatAppointmentDate(appointment.data);
	return String(template || DEFAULT_RECONTACT_MESSAGE)
		.replaceAll("{{primeiro_nome}}", name || "cliente")
		.replaceAll("{{nome_cliente}}", String(appointment.cliente_nome || "cliente").trim())
		.replaceAll("{{data_agendamento}}", date || "a data combinada")
		.replaceAll("{{os}}", String(appointment.os || "").trim());
}

async function getRecontactSettings() {
	const stored = await documents.getDocument(RECONTACT_SETTINGS_PATH).catch(() => null);
	return { message: String(stored?.data?.message || DEFAULT_RECONTACT_MESSAGE) };
}

async function saveRecontactSettings({ message = "" } = {}, user) {
	const normalized = String(message).trim();
	if (!normalized) throw httpError(422, "Informe a mensagem padrão de recontato.");
	if (normalized.length > 4000) throw httpError(422, "A mensagem deve ter no máximo 4.000 caracteres.");
	const by = actor(user);
	await documents.upsertDocument({
		path: RECONTACT_SETTINGS_PATH,
		collectionPath: "agendamento_configuracao",
		documentId: "recontato",
		parentPath: null,
		data: { message: normalized, updatedAt: new Date().toISOString(), updatedBy: by.name },
	}, { broadcast: false, normalized: false });
	return { message: normalized };
}

async function withLockedAppointment(id, callback, exactId = false) {
	const client = await db.connect();
	try {
		await client.query("begin");
		const lookupId = String(id || "").trim();
		const result = exactId
			? await client.query("select * from agendamentos where id=$1 for update", [lookupId])
			: await client.query(
			`select * from agendamentos
			 where id=$1 or document_id_original=$1 or legacy_path=$2
			 limit 1 for update`,
			[lookupId, `agendamentos/${lookupId}`],
		);
		if (!result.rows[0]) throw httpError(404, "Agendamento não encontrado.");
		const value = await callback(client, result.rows[0]);
		await client.query("commit");
		return value;
	} catch (error) {
		await client.query("rollback").catch(() => {});
		throw error;
	} finally {
		client.release();
	}
}

async function addHistory(client, row, { event, from = row.status, to = row.status, user, source = "manual", channel = "", reason = "", data = {} }) {
	const by = actor(user);
	await client.query(
		`insert into agendamentos_historico
		 (agendamento_id,evento,status_anterior,status_novo,usuario_id,usuario_nome,origem,canal,motivo,dados)
		 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
		[row.id, event, from, to, by.id, by.name, source, channel, reason, JSON.stringify(data)],
	);
}

function localDateKey(value = new Date()) {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
	}).format(value);
}

async function registerDailyFine(row, user) {
	const date = localDateKey();
	const path = `acompanhamento_diario/${date}`;
	const stored = (await documents.getDocument(path).catch(() => null))?.data || {};
	const ids = new Set(Array.isArray(stored.appointmentFineIds) ? stored.appointmentFineIds.map(String) : []);
	if (ids.has(String(row.id))) return;
	ids.add(String(row.id));
	const by = actor(user);
	await documents.upsertDocument({
		path,
		collectionPath: "acompanhamento_diario",
		documentId: date,
		parentPath: null,
		data: {
			...stored,
			date,
			monthKey: stored.monthKey || date.slice(0, 7),
			appointmentFineIds: [...ids],
			appointmentFines: ids.size,
			appointmentFinesUpdatedAt: new Date().toISOString(),
			appointmentFinesUpdatedBy: by.name,
		},
	}, { audit: false, broadcast: false, normalized: false });
	broadcastRealtime("diario", { action: "fine", collectionPath: "acompanhamento_diario", documentId: date });
	broadcastRealtime("acompanhamento", { action: "fine", collectionPath: "acompanhamento_diario", documentId: date });
}

function requiredReason(reason, note = "") {
	const value = typeof reason === "string" ? reason.trim() : "";
	const detail = typeof note === "string" ? note.trim() : "";
	if (!value || (value === "Outros" && !detail)) throw httpError(422, "Informe o motivo da alteração e detalhe quando escolher Outros.");
	if (value.length + detail.length > 1000) throw httpError(422, "Limite a justificativa a 1.000 caracteres.");
	return value;
}

async function transition(id, { status, resend = false, version, reason = "", source = "manual", data = {}, automatic = false, exactId = false }, user) {
	const result = await withLockedAppointment(id, async (client, row) => {
		if (automatic && exactId && String(data.os || "").trim() !== String(row.os || "").trim()) {
			throw httpError(409, "A O.S. deste agendamento mudou durante a verificação.");
		}
		if (!automatic) reason = requiredReason(reason);
		if (resend) {
			if (row.status !== STATUS.SENT || status !== STATUS.SENT || !Number.isSafeInteger(version) || version !== Number(row.lock_version)) {
				throw httpError(409, "A ordem mudou. Atualize a fila antes de reenviar.");
			}
		} else if (status === row.status) {
			return { item: row, becameFine: false };
		}
		const confirmedCustomerReturn = row.status === STATUS.CUSTOMER && status === STATUS.COMPLETED &&
			automatic === true && user?.uid === "scheduler_agendamentos" &&
			String(data?.os || "").trim() === String(row.os || "").trim() &&
			((source === "hubsoft_automatico" && ["evidence", "no_open_service_order"].includes(data?.evidence)) ||
				(source === "playground_automatico" && Boolean(data?.movementId)));
		if (!confirmedCustomerReturn) assertTransition(row.status, status, !automatic && source === "manual");
		const by = actor(user);
		const now = new Date().toISOString();
		const recontact = status === STATUS.RECONTACT;
		const completed = status === STATUS.COMPLETED || status === STATUS.DELIVERED || status === STATUS.FINE;
		const slaHours = Math.max(1, Number.parseInt(process.env.AGENDAMENTOS_RECONTACT_SLA_HOURS || "24", 10) || 24);
		const result = await client.query(
			`update agendamentos set status=$2, atualizado_em=now(), ultima_atividade_em=now(),
			 recontato_em=case when $3 then coalesce(recontato_em,now()) else recontato_em end,
			 sla_limite_em=case when $3 then coalesce(sla_limite_em,now()+$7*interval '1 hour') when $4 then null else sla_limite_em end,
			 conclusao_automatica=case when $4 then $5 else conclusao_automatica end,
			 conclusao_evidencia=case when $4 then $6::jsonb else conclusao_evidencia end,
			 responsavel_id=case when $2=$8 then coalesce(responsavel_id,$9) else responsavel_id end,
			 responsavel_nome=case when $2=$8 then coalesce(responsavel_nome,$10) else responsavel_nome end,
			 assumido_em=case when $2=$8 then coalesce(assumido_em,now()) else assumido_em end,
			 lock_version=lock_version+1 where id=$1 returning *`,
			[row.id, status, recontact, completed, automatic, JSON.stringify(data), slaHours, STATUS.FINE, by.id, by.name],
		);
		await addHistory(client, row, { event: resend ? "REENVIO_REGIONAL" : "STATUS_ALTERADO", from: row.status, to: status, user, source, reason, data: { ...data, at: now, regional: row.regional, os: row.os } });
		return { item: result.rows[0], becameFine: status === STATUS.FINE };
	}, automatic && exactId);
	if (result.becameFine) await registerDailyFine(result.item, user);
	return result.item;
}

async function claim(id, user) {
	return withLockedAppointment(id, async (client, row) => {
		const by = actor(user);
		if (row.responsavel_id && row.responsavel_id !== by.id) {
			throw httpError(409, `Tratativa já assumida por ${row.responsavel_nome || "outro operador"}.`, { responsavel: row.responsavel_nome });
		}
		if (!new Set([STATUS.RECONTACT, STATUS.CUSTOMER]).has(row.status)) throw httpError(409, "Este agendamento não está disponível para tratativa.");
		const result = await client.query(
			`update agendamentos set responsavel_id=$2,responsavel_nome=$3,assumido_em=coalesce(assumido_em,now()),ultima_atividade_em=now(),lock_version=lock_version+1 where id=$1 returning *`,
			[row.id, by.id, by.name],
		);
		await addHistory(client, row, { event: "TRATATIVA_ASSUMIDA", user });
		return result.rows[0];
	});
}

async function release(id, user, { targetId = "", targetName = "" } = {}) {
	return withLockedAppointment(id, async (client, row) => {
		const transfer = Boolean(String(targetId || "").trim());
		const result = transfer
			? await client.query(
				`update agendamentos set responsavel_id=$2,responsavel_nome=nullif($3,''),assumido_em=now(),ultima_atividade_em=now(),lock_version=lock_version+1 where id=$1 returning *`,
				[row.id, String(targetId).trim(), String(targetName || "").trim()],
			)
			: await client.query(
				`update agendamentos set responsavel_id=null,responsavel_nome=null,assumido_em=null,ultima_atividade_em=now(),lock_version=lock_version+1 where id=$1 returning *`,
				[row.id],
			);
		await addHistory(client, row, { event: transfer ? "TRATATIVA_TRANSFERIDA" : "TRATATIVA_LIBERADA", user, data: { targetId, targetName } });
		return result.rows[0];
	});
}

async function openWhatsapp(id, user, { phone = "" } = {}) {
	return withLockedAppointment(id, async (client, row) => {
		const normalized = normalizePhone(phone || row.telefone || row.telefones?.[0]);
		if (!normalized) throw httpError(422, "Telefone ausente ou inválido.");
		const settings = await getRecontactSettings();
		const message = buildWhatsappMessage(row, settings.message);
		await client.query("update agendamentos set whatsapp_aberto_em=now(),ultima_atividade_em=now(),lock_version=lock_version+1 where id=$1", [row.id]);
		await addHistory(client, row, { event: "WHATSAPP_ABERTO", user, channel: "WhatsApp", data: { phone: normalized } });
		return { phone: normalized, message, url: `https://wa.me/${normalized}?text=${encodeURIComponent(message)}` };
	});
}

async function confirmContact(id, user, { channel = "WhatsApp", phone = "", note = "" } = {}) {
	return withLockedAppointment(id, async (client, row) => {
		if (row.status !== STATUS.CUSTOMER) note = requiredReason(note);
		assertTransition(row.status, STATUS.CUSTOMER);
		const normalized = phone ? normalizePhone(phone) : "";
		const result = await client.query(
			`update agendamentos set status=$2,tentativas_contato=tentativas_contato+1,ultimo_contato_em=now(),ultimo_contato_canal=$3,telefone=coalesce(nullif($4,''),telefone),ultima_atividade_em=now(),lock_version=lock_version+1 where id=$1 returning *`,
			[row.id, STATUS.CUSTOMER, channel, normalized],
		);
		await addHistory(client, row, { event: "CONTATO_CONFIRMADO", from: row.status, to: STATUS.CUSTOMER, user, channel, reason: note, data: { phone: normalized } });
		return result.rows[0];
	});
}

async function recordContactAttempt(id, user, { channel = "WhatsApp", note = "" } = {}) {
	return withLockedAppointment(id, async (client, row) => {
		const result = await client.query(
			`update agendamentos set tentativas_contato=tentativas_contato+1,ultimo_contato_em=now(),ultimo_contato_canal=$2,ultima_atividade_em=now(),lock_version=lock_version+1 where id=$1 returning *`,
			[row.id, channel],
		);
		await addHistory(client, row, { event: "TENTATIVA_CONTATO", user, channel, reason: note });
		return result.rows[0];
	});
}

async function reschedule(id, user, { date, time = "", shift = "", phone = "", reason = "", note = "", technician = "" }) {
	reason = requiredReason(reason, note);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) throw httpError(422, "Informe uma nova data válida.");
	const by = actor(user);
	const item = await withLockedAppointment(id, async (client, row) => {
		if (![STATUS.RECONTACT, STATUS.CUSTOMER].includes(row.status)) throw httpError(409, "O agendamento não está disponível para reagendamento.");
		const normalized = phone ? normalizePhone(phone) : "";
		if (phone && !normalized) throw httpError(422, "Telefone inválido.");
		const result = await client.query(
			`update agendamentos set status=$2,data_original=coalesce(data_original,data),data=$3,hora=nullif($4,'')::time,turno=nullif($5,''),telefone=coalesce(nullif($6,''),telefone),tecnico_nome=coalesce(nullif($7,''),tecnico_nome),reagendamento_numero=coalesce(reagendamento_numero,0)+1,tentativa_retirada=greatest(tentativa_retirada+1,2),sla_limite_em=null,recontato_em=null,atualizado_por_id=$8,atualizado_por_nome=$9,atualizado_em=now(),ultima_atividade_em=now(),lock_version=lock_version+1 where id=$1 returning *`,
			[row.id, STATUS.WAITING, date, time, shift, normalized, technician, by.id, by.name],
		);
		await addHistory(client, row, { event: "REAGENDADO", from: row.status, to: STATUS.WAITING, user, reason, data: { previousDate: row.data, date, time, shift, note, technician } });
		return result.rows[0];
	});
	broadcastRealtime("agendamentos", { action: "rescheduled", collectionPath: "agendamentos", documentId: item.id, data: item });
	broadcastRealtime("acompanhamento", { action: "rescheduled", collectionPath: "agendamentos", documentId: item.id, eventType: "agendamento_upsert", data: item });
	return item;
}

async function history(id) {
	const lookupId = String(id || "").trim();
	const result = await db.query(
		`select h.* from agendamentos_historico h
		 join (
		   select id from ${regionalStats.BASE} resolved
		   where id=$1 or document_id_original=$1 or legacy_path=$2
		   order by (id=$1) desc, (legacy_path=$2) desc nulls last limit 1
		 ) a on h.agendamento_id=a.id or h.agendamento_id in
		   (select anterior from (${regionalStats.LINKS}) links where links.atual=a.id)
		 order by h.criado_em desc,h.id desc`,
		[lookupId, `agendamentos/${lookupId}`],
	);
	return result.rows;
}

async function generalHistory({ page = 1, limit = 25, search = "" } = {}, user = {}) {
	const safePage = Math.max(Number.parseInt(page, 10) || 1, 1);
	const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 25, 1), 100);
	const term = String(search || "").trim();
	const params = [];
	const conditions = [];
	if (term) {
		params.push(`%${term}%`);
		conditions.push(`concat_ws(' ',cliente_nome,codigo_cliente,os,usuario_nome,evento,status_anterior,status_novo,motivo) ilike $${params.length}`);
	}
	const role = String(user.role || user.profile?.role || "").toLowerCase();
	const regional = role === "supervisor" ? getUserRegional(user) : "";
	if (regional) {
		params.push(regional);
		conditions.push(`lower(regional)=lower($${params.length})`);
	}
	const where = conditions.length ? `where ${conditions.join(" and ")}` : "";
	params.push(safeLimit, (safePage - 1) * safeLimit);
	const limitIndex = params.length - 1;
	const offsetIndex = params.length;
	const result = await db.query(
		`with eventos as (
			select h.id::text id,h.agendamento_id,a.cliente_nome,a.codigo_cliente,a.os,a.regional,
			       h.evento,h.status_anterior,h.status_novo,h.usuario_id,h.usuario_nome,h.origem,h.motivo,h.dados,h.criado_em
			  from agendamentos_historico h join agendamentos a on a.id=h.agendamento_id
			union all
			select l.id::text,coalesce(l.record_id,''),coalesce(l.before_data->>'cliente_nome',l.after_data->>'cliente_nome'),
			       coalesce(l.before_data->>'codigo_cliente',l.after_data->>'codigo_cliente'),coalesce(l.before_data->>'os',l.after_data->>'os'),
			       coalesce(l.before_data->>'regional',l.after_data->>'regional'),upper(l.action),
			       l.before_data->>'status',l.after_data->>'status',l.user_id,coalesce(nullif(l.user_name,''),l.user_email),
			       'auditoria',case when l.action='delete' then 'Agendamento excluído' when l.action='create' then 'Agendamento criado' else 'Agendamento editado' end,
			       jsonb_build_object('changedFields',l.changed_fields),l.created_at
			  from audit_logs l where l.module='agendamentos' and l.entity='agendamentos'
		), filtrados as (select *,count(*) over()::int total_count from eventos ${where})
		select * from filtrados order by criado_em desc,id desc limit $${limitIndex} offset $${offsetIndex}`,
		params,
	);
	return {
		items: result.rows.map(({ total_count: _total, ...row }) => row),
		total: result.rows[0]?.total_count || 0,
		page: safePage,
		limit: safeLimit,
		totalPages: Math.max(1, Math.ceil((result.rows[0]?.total_count || 0) / safeLimit)),
	};
}

module.exports = { requiredReason, STATUS, TERMINAL, ALLOWED_TRANSITIONS, actor, assertTransition, normalizePhone, formatAppointmentDate, buildWhatsappMessage, getRecontactSettings, saveRecontactSettings, transition, claim, release, openWhatsapp, confirmContact, recordContactAttempt, reschedule, history, generalHistory };
