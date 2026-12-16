const regionalStats = require("./regionalAttempts");
const db = require("../db");
const { getUserRegional } = require("../security/regionalScope");

const PENDING_STATUS_SQL = "status in ('Aguardando dia','Enviado ao tecnico','Nao recolhido')";

function int(value, fallback, max = 100) {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), max) : fallback;
}

function scopedRegional(user = {}) {
	const role = String(user.role || user.profile?.role || "").toLowerCase();
	return role === "supervisor" ? getUserRegional(user) : "";
}

function addFilter(where, params, sql, value) {
	params.push(value);
	where.push(sql.replace("?", `$${params.length}`));
}

function userIdentities(user = {}) {
	return [...new Set([user.uid, user.id, user.userId, user.email].map((value) => String(value || "").trim()).filter(Boolean))];
}

function wantsMine(query = {}) {
	return query.period === "mine" || [true, "1", "true"].includes(query.mine);
}

async function list(query = {}, user = {}) {
	const page = int(query.page, 1, 100000);
	const limit = int(query.limit, 25, 100);
	const where = [];
	const params = [];
	const regional = scopedRegional(user);
	if (regional) addFilter(where, params, "lower(regional_resolvida)=lower(?)", regional);
	const regionalQueue = query.status === "Enviado ao tecnico";
	const statusIndex = where.length;
	if (query.status) addFilter(where, params, "status=?", query.status);
	if (query.technician) addFilter(where, params, "tecnico_nome=?", query.technician);
	if ([true, "1", "true"].includes(query.unassigned)) where.push("responsavel_id is null");
	if (query.startDate) addFilter(where, params, "data>=?::date", query.startDate);
	if (query.endDate) addFilter(where, params, "data<=?::date", query.endDate);
	if (query.period === "today") where.push("data=current_date");
	if (query.period === "upcoming") where.push("data>=current_date and status<>'Cancelado'");
	if (query.period === "pending") where.push(PENDING_STATUS_SQL);
	if (query.period === "recontacts") where.push("status='Aguardando recontato'");
	if (query.period === "waiting_customer") where.push("status='Aguardando cliente'");
	if (query.period === "fines") where.push("status='Multa'");
	if (query.period === "completed") where.push("status in ('Entregue','Concluido','Multa')");
	if (wantsMine(query)) {
		const identities = userIdentities(user);
		if (!identities.length) where.push("false");
		else {
			params.push(identities);
			where.push(`responsavel_id = any($${params.length}::text[])`);
		}
	}
	if (query.search) {
		addFilter(where, params, `concat_ws(' ',cliente_nome,codigo_cliente,contrato,os,tecnico_nome,cidade,observacao,responsavel_nome) ilike '%'||?||'%'`, query.search.trim());
	}
	const clause = where.length ? `where ${where.join(" and ")}` : "";
	const sort = ["recontacts", "waiting_customer"].includes(query.period)
		? "coalesce(sla_limite_em,recontato_em,ultimo_contato_em,criado_em,created_at) asc"
		: "data asc, coalesce(hora,'23:59'::time) asc, created_at asc";
	const source = `from (select * from ${regionalStats.BASE} resolved ${clause}) a
		left join (${regionalStats.HISTORY}) h on h.agendamento_id=a.id`;
	// Amplia apenas o ranking. A lista continua exclusiva do status selecionado.
	let ranking = [];
	if (regionalQueue) {
		const scope = [...where];
		scope[statusIndex] = `(${scope[statusIndex]} or status='Aguardando recontato')`;
		const result = await db.query(
			`select a.id, a.os, a.status, a.regional_resolvida as regional, ${regionalStats.COUNT} as envios_regionais,
			 h.motivo_regional, h.ultimo_envio < now()-interval '24 hours' as atrasado
			 from (select * from ${regionalStats.BASE} resolved where ${scope.join(" and ")}) a
			 join (${regionalStats.HISTORY}) h on h.agendamento_id=a.id where h.total_envios>0`, params,
		);
		ranking = regionalStats.ranking(result.rows);
	}
	const filters = [];
	const filteredParams = [...params];
	if (regionalQueue && query.regional) addFilter(filters, filteredParams,
		"coalesce(nullif(upper(btrim(a.regional_resolvida)),''),'SEM REGIONAL')=?", query.regional);
	if (regionalQueue && ["2","3","4"].includes(query.minAttempts)) {
		addFilter(filters, filteredParams, regionalStats.COUNT + ">=?", Number(query.minAttempts));
	}
	if (regionalQueue && query.overdue === "1") filters.push("h.ultimo_envio < now()-interval '24 hours'");
	const filtered = filters.length ? source + " where " + filters.join(" and ") : source;
	const count = await db.query(`select count(*)::int total ${filters.length ? filtered : `from ${regionalStats.BASE} resolved ` + clause}`, filteredParams);
	const dataParams = [...filteredParams, limit, (page - 1) * limit];
	const result = await db.query(
		`select a.*, ${regionalStats.FIELDS}, case when sla_limite_em is not null and sla_limite_em<now() then true else false end as sla_excedido
		 ${filtered} order by ${regionalQueue ? regionalStats.COUNT + " desc, h.ultimo_envio asc, " : ""}${sort}, a.id limit $${filteredParams.length + 1} offset $${filteredParams.length + 2}`,
		dataParams,
	);
	const facetWhere = regional
		? "where lower(regional_resolvida)=lower($1) and tecnico_nome is not null and btrim(tecnico_nome)<>''"
		: "where tecnico_nome is not null and btrim(tecnico_nome)<>''";
	const facets = await db.query(
		`select distinct tecnico_nome from ${regionalStats.BASE} resolved ${facetWhere} order by tecnico_nome`,
		regional ? [regional] : [],
	);
	return {
		items: result.rows,
		ranking,
		total: count.rows[0]?.total || 0,
		page,
		limit,
		totalPages: Math.max(1, Math.ceil((count.rows[0]?.total || 0) / limit)),
		facets: { technicians: facets.rows.map((row) => row.tecnico_nome) },
	};
}

async function summary(user = {}, query = {}) {
	const regional = scopedRegional(user);
	const params = [];
	const conditions = [];
	if (regional) addFilter(conditions, params, "lower(regional_resolvida)=lower(?)", regional);
	if (wantsMine(query)) {
		const identities = userIdentities(user);
		if (!identities.length) conditions.push("false");
		else {
			params.push(identities);
			conditions.push(`responsavel_id = any($${params.length}::text[])`);
		}
	}
	const where = conditions.length ? `where ${conditions.join(" and ")}` : "";
	const result = await db.query(
		`select
		 count(*) filter (where data=current_date)::int hoje,
		 count(*) filter (where ${PENDING_STATUS_SQL})::int pendentes,
		 count(*) filter (where status='Aguardando recontato')::int recontatos,
		 count(*) filter (where status='Aguardando cliente')::int aguardando_cliente,
		 count(*) filter (where status in ('Entregue','Concluido'))::int concluidos_sem_multa,
		 count(*) filter (where status in ('Entregue','Concluido','Multa'))::int concluidos,
		 count(*) filter (where status='Multa')::int multas,
		 count(*) filter (where status='Aguardando recontato' and sla_limite_em<now())::int sla_excedido
		 from ${regionalStats.BASE} resolved ${where}`,
		params,
	);
	return result.rows[0] || {};
}

async function metrics(user = {}) {
	const regional = scopedRegional(user);
	const params = regional ? [regional] : [];
	const where = regional ? "where lower(regional_resolvida)=lower($1)" : "";
	const result = await db.query(
		`select
		 count(*) filter (where status='Aguardando recontato')::int fila_recontato,
		 count(*) filter (where status='Aguardando recontato' and sla_limite_em<now())::int fora_sla,
		 round(avg(extract(epoch from (coalesce(ultimo_contato_em,now())-recontato_em))/3600) filter (where recontato_em is not null),1) tempo_medio_recontato_horas,
		 count(*) filter (where reagendamento_numero>0)::int reagendados,
		 count(*) filter (where status in ('Entregue','Concluido','Multa'))::int concluidos,
		 count(*) filter (where status='Multa')::int multas,
		 count(*) filter (where status='Nao recolhido' or tentativa_retirada>1)::int tentativas_adicionais
		 from ${regionalStats.BASE} resolved ${where}`,
		params,
	);
	return result.rows[0] || {};
}

module.exports = { list, summary, metrics };
