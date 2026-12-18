const sql = `
with cancellations as (
 select cliente_id as customer_id,codigo_cliente::text code, cliente_nome as name, cliente_servico_id::text contract,
 data_cancelamento::text as cancelled, cidade as city, motivo_cancelamento as motive, coalesce(motivo_cancelamento ilike '%limpeza de base%',false) as cleanup
 from service_order_cancellation_records
 where competencia=$1 and classificacao_tecnologia='FTTH'
 and empresa_normalizada in ('SEMPRE','ONNET')
), evidence as (
 select distinct c.code,c.contract,r.hubsoft_number as number,
 case when r.entity_type='attendance' then 'store'
      when p.service_order_number is not null then 'ports'
      when r.source_status='finalizado' then 'closed'
      else 'registered' end as kind
 from cancellations c join hubsoft_sync_records r
 on r.raw_excerpt->>'codigo_cliente'=c.code and r.raw_excerpt->>'id_cliente_servico'=c.contract
 and r.source_date >= (c.cancelled::date::timestamp at time zone 'America/Sao_Paulo')
 left join (select distinct service_order_number,client_code from service_order_port_release_operations
            where status='SUCCESS') p on p.service_order_number=r.hubsoft_number and p.client_code::text=c.code
 where r.hubsoft_number<>'' and (
 (r.entity_type='order' and r.source_type ~ '^(RETIRADA|CANCELAMENTO)( |$)') or
 (r.entity_type='attendance' and r.profile in ('LOJA','META_AUDIT_STORE') and r.source_status='RESOLVIDO'))
)
select c.*, coalesce(jsonb_agg(jsonb_build_object('kind',e.kind,'number',e.number))
 filter(where e.number is not null),'[]') as evidence
 from cancellations c left join evidence e using(code,contract)
 group by c.customer_id,c.code,c.name,c.contract,c.cancelled,c.city,c.motive,c.cleanup
 order by c.cancelled desc,c.name`;

const types = new Set([5, 1487, 1488, 1490, 1493, 1495, 1496]);
function normalize(row) {
	const type = Number(row.id_tipo_ordem_servico);
	if (!types.has(type) || !row.numero_ordem_servico) return null;
	let kind = "registered";
	if (type === 1490) kind = "ports";
	else if (row.status === "finalizado") kind = "closed";
	return {
		code: String(row.cliente_servico?.cliente?.codigo_cliente || ""),
		contract: String(row.id_cliente_servico || ""),
		number: String(row.numero_ordem_servico),
		opened: String(row.data_cadastro || "").slice(0, 10),
		kind,
	};
}
async function fetchOrders(month, request, progress) {
	const metadata = await request("/api/v1/ordem_servico/create");
	const selected = metadata.tipos_ordem_servico.filter((t) =>
		types.has(Number(t.id_tipo_ordem_servico)),
	);
	if (selected.length !== types.size) throw new Error("Tipos incompletos");
	const [year, m] = month.split("-").map(Number);
	const end = new Date(Date.UTC(year, m, 0, 23, 59, 59)).toISOString();
	const orders = new Map();
	let total;
	for (let page = 1; page <= 50; page++) {
		const response = await request("/api/v1/ordem_servico/consultar/paginado/1000?page=" + page, {
			method: "POST",
			body: {
				data_inicio: month + "-01T00:00:00.000Z",
				data_fim: end,
				tipo_data: "data_cadastro",
				tipo_ordem_servicos: selected,
				pagina: page,
				itens_por_pagina: 1000,
			},
		});
		const batch = response.ordens_servico;
		total ??= Number(batch.total);
		if (Number(batch.total) !== total || Number(batch.current_page) !== page) break;
		for (const row of batch.data) {
			const order = normalize(row);
			if (order) orders.set(order.number, order);
		}
		progress(page, Number(batch.last_page));
		if (page >= batch.last_page && orders.size === total) return [...orders.values()];
		if (page >= batch.last_page) break;
	}
	throw new Error("Consulta de ordens incompleta");
}
function summarize(rows, orders = []) {
	const index = new Map();
	for (const o of orders) {
		if (!o.contract || !o.code) continue;
		const key = o.code + ":" + o.contract;
		if (!index.has(key)) index.set(key, []);
		index.get(key).push(o);
	}
	const items = rows.map(({ evidence, customer_id: _internal, ...c }) => {
		const remote = index.get(c.code + ":" + c.contract) || [];
		const store = evidence.some((e) => e.kind === "store");
		const byNumber = new Map(
			evidence
				.filter((e) => e.kind !== "store")
				.sort((a, b) => b.kind.localeCompare(a.kind))
				.map((e) => [e.number, e]),
		);
		for (const order of remote) {
			if (order.opened < c.cancelled) continue;
			byNumber.set(order.number, order);
		}
		const all = [...byNumber.values()];
		const first = ["ports", "closed", "registered"]
			.map((k) => all.find((o) => o.kind === k))
			.find(Boolean);
		const kind = first?.kind || "review";
		const earlier =
			!first && remote.filter((o) => o.opened && o.opened < c.cancelled).map((o) => o.number);

		return {
			...c,
			kind,
			store,
			earlier: Boolean(earlier?.length),
			numbers: first ? all.map((o) => o.number).sort((a, b) => a.localeCompare(b)) : earlier,
		};
	});
	return tally(items);
}

const historical = /\b(RETIRADA|CANCELAMENTO|LIBERA[CÇ][AÃ]O DE PORTAS?|CANCEL COM COMODATO)\b/i;
function relevant(row) {
	return (
		types.has(Number(row.id_tipo_ordem_servico)) ||
		historical.test(row.tipo_ordem_servico?.descricao || "")
	);
}
function confirmedZero(result, client) {
	const p = result?.ordens_servico;
	return (
		result?.status === "success" &&
		p?.total === 0 &&
		p.current_page === 1 &&
		p.last_page === 1 &&
		Array.isArray(p.data) &&
		!p.data.length &&
		String(result.cliente?.codigo_cliente) === client.code &&
		String(result.cliente?.id_cliente) === String(client.customer_id)
	);
}

async function relatedTickets(client, request, today) {
	const tickets = new Map();
	let total;
	for (let page = 1; page <= 30; page++) {
		const response = await request("/api/v1/atendimento/consultar/paginado/100?page=" + page, {
			method: "POST",
			body: {
				data_inicio: Number(client.cancelled.slice(0, 4)) - 1 + "-01-01T00:00:00.000Z",
				data_fim: today + "T23:59:59.000Z",
				tipo_data: "data_cadastro",
				codigo_cliente: client.code,
				id_cliente: client.customer_id,
				pagina: page,
				itens_por_pagina: 100,
			},
		});
		const p = response.atendimentos;
		if (response.status !== "success" || p?.current_page !== page || !Number.isInteger(p.total))
			break;
		total ??= p.total;
		if (total !== p.total) break;
		for (const row of p.data) {
			const code = row.cliente_servico?.cliente?.codigo_cliente;
			if (!row.id_atendimento || (code && String(code) !== client.code))
				throw new Error("Atendimento inválido");
			tickets.set(String(row.id_atendimento), row);
		}
		if (page === p.last_page && tickets.size === total) return [...tickets.values()];
	}
	throw new Error("Atendimentos incompletos");
}

function classifyAbsence(item, orders, tickets) {
	const exceptions = orders.filter(
		(o) =>
			Number(o.id_tipo_ordem_servico) === 1494 ||
			/MULTA DE EQUIPAMENTO|DEVOLU|CANCEL SEM|RECOLH|DESCONEXÃO DE CAIXA/i.test(
				o.tipo_ordem_servico?.descricao || "",
			),
	);
	if (exceptions.length)
		return {
			...item,
			kind: "review",
			numbers: exceptions.map((o) => String(o.numero_ordem_servico)),
			reason: "Multa ou ordem histórica a conferir.",
		};
	const related = tickets.filter(
		(a) =>
			String(a.id_cliente_servico) === item.contract &&
			/CANCEL|RETIRADA|LIBERAÇÃO DE PORTA|ENTREGA DE EQUIPAMENTO|RECOLHIMENTO|DEVOLUÇÃO/i.test(
				a.tipo_atendimento?.descricao || "",
			),
	);
	const linked = orders.filter(
		(o) =>
			String(o.id_cliente_servico) === item.contract &&
			related.some((a) => String(a.id_atendimento) === String(o.id_atendimento)),
	);
	if (linked.length || related.some((a) => Number(a.ordem_servico_count) > 0)) {
		const protocols = related
			.filter(
				(a) =>
					Number(a.ordem_servico_count) > 0 ||
					linked.some((o) => String(o.id_atendimento) === String(a.id_atendimento)),
			)
			.map((a) => a.protocolo)
			.join(", ");
		return {
			...item,
			kind: "review",
			numbers: linked.map((o) => String(o.numero_ordem_servico)),
			reason: "O.S. indicada no atendimento " + protocols + ". Conferir tipo e data.",
		};
	}
	return { ...item, kind: item.cleanup ? "cleanup" : "missing" };
}

async function checkClient(client, candidates, local, request, today) {
	const all = await historyFor(client, request, today, true);
	const results = candidates.map((c) => resolveHistory(c, all.filter(relevant), local));
	if (!results.some((c) => c.kind === "missing")) return results;
	const tickets = await relatedTickets(client, request, today);
	return results.map((c) => (c.kind === "missing" ? classifyAbsence(c, all, tickets) : c));
}
async function historyFor(client, request, today, includeAll = false) {
	if (!client.customer_id || !client.code || !client.contract)
		throw new Error("Identificação incompleta");
	const orders = new Map();
	let total;
	for (let page = 1; page <= 30; page++) {
		const path = "/api/v1/ordem_servico/consultar/paginado/200?page=" + page;
		const options = {
			method: "POST",
			body: {
				data_inicio: "2000-01-01T00:00:00.000Z",
				data_fim: today + "T23:59:59.000Z",
				tipo_data: "data_cadastro",
				codigo_cliente: client.code,
				id_cliente: client.customer_id,
				status_ordem_servico: includeAll
					? undefined
					: [
							"aguardando_agendamento",
							"pendente",
							"finalizado",
							"cancelado",
							"em_execucao",
							"em_andamento",
							"agendado",
						],
				pagina: page,
				itens_por_pagina: 200,
			},
		};
		const result = await request(path, options);
		if (page === 1 && confirmedZero(result, client)) {
			const repeat = await request(path, options);
			if (confirmedZero(repeat, client)) return [];
			throw new Error("Histórico divergente");
		}
		const p = result.ordens_servico;
		if (
			result.status !== "success" ||
			Number(p.current_page) !== page ||
			!Number.isInteger(Number(p.total))
		)
			break;
		total ??= Number(p.total);
		if (total !== Number(p.total)) break;
		for (const row of p.data) {
			const code = String(row.cliente_servico?.cliente?.codigo_cliente || "");
			if (code !== client.code || !row.numero_ordem_servico || !row.id_tipo_ordem_servico)
				throw new Error("Identidade da ordem não validada");
			orders.set(String(row.numero_ordem_servico), row);
		}
		if (page >= p.last_page && orders.size === total && total > 0)
			return includeAll ? [...orders.values()] : [...orders.values()].filter(relevant);
		if (page >= p.last_page) break;
	}
	throw new Error("Histórico incompleto");
}
function resolveHistory(item, orders, local) {
	const entries = new Map(local.map((o) => [o.number, o]));
	for (const o of orders) {
		const number = String(o.numero_ordem_servico);
		if (!entries.has(number) || Number(o.id_tipo_ordem_servico) === 1490)
			entries.set(number, {
				number,
				contract: String(o.id_cliente_servico || ""),
				kind: normalize(o)?.kind || "registered",
				opened: String(o.data_cadastro || "").slice(0, 10),
			});
	}
	if (!entries.size) {
		if (item.numbers.length)
			return {
				...item,
				kind: "review",
				reason: "Vínculo anterior não confirmado na leitura individual.",
			};
		return {
			...item,
			kind: "missing",
			reason: "Não localizada O.S. de retirada, cancelamento ou liberação desde 2000.",
		};
	}
	const all = [...entries.values()];
	const same = all.filter((o) => o.contract === item.contract);
	if (!same.length)
		return {
			...item,
			kind: "review",
			numbers: all.map((o) => o.number),
			reason: "O.S. de outro contrato ou sem contrato identificado.",
		};
	const current = same.filter((o) => o.opened >= item.cancelled);
	const relevantOrders = current.length ? current : same;
	const numbers = relevantOrders.map((o) => o.number);
	const best = ["ports", "closed", "registered"].find((k) =>
		relevantOrders.some((o) => o.kind === k),
	);
	if (current.length)
		return {
			...item,
			numbers,
			kind: best,
			earlier: false,
			reason: "Abertura no contrato confirmada pelo histórico do cliente.",
		};
	const evidence = same.some((o) => o.kind === "ports")
		? "Inclui liberação de portas."
		: "Revisar vínculo com o cancelamento.";
	return {
		...item,
		numbers,
		earlier: true,
		kind: "review",
		reason: "O.S. anterior no contrato. " + evidence,
	};
}
const priorSql = `select distinct raw_excerpt->>'codigo_cliente' as code,raw_excerpt->>'id_cliente_servico' as contract,
hubsoft_number as number, case when source_type like 'LIBERA%' then 'ports' else 'registered' end as kind
from hubsoft_sync_records where entity_type='order' and raw_excerpt->>'codigo_cliente'=any($1::text[])
and source_type ~ '^(RETIRADA|CANCELAMENTO|LIBERAÇÃO DE PORTAS)' and hubsoft_number<>''
union select client_code::text,null,service_order_number,'ports' from service_order_port_release_operations
where status='SUCCESS' and client_code::text=any($1::text[]) and service_order_number<>''`;
async function verifyPending(result, rows, job) {
	const pending = result.items.filter((r) => r.kind === "review");
	if (!pending.length) return result;
	const clients = new Map(rows.map((c) => [c.code, c]));
	const codes = [...new Set(pending.map((c) => c.code))];
	const previous = (await require("../../db").query(priorSql, [codes])).rows;
	const hub = require("../../hubsoftSyncProfiles");
	const session = await hub.createAutomationSession();
	const request = (path, opts) => hub.automationRequest(session, path, opts);
	const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
		new Date(),
	);
	Object.assign(job.view, { period: "Histórico individual", pages: codes.length, page: 0 });
	let failures = 0;
	for (const code of codes) {
		const candidates = pending.filter((r) => r.code === code);
		try {
			const local = previous.filter((o) => o.code === code);
			const checked = await checkClient(clients.get(code), candidates, local, request, today);
			candidates.forEach((item, i) => Object.assign(item, checked[i]));
			failures = 0;
		} catch (error) {
			console.warn("[cancelamentos/historico]", error.code || error.name);
			for (const item of candidates) item.reason = "Leitura individual incompleta.";
			job.partial = true;
			if (++failures >= 5) break;
		}
		job.view.page++;
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	return tally(result.items);
}
function tally(items) {
	const counts = {
		clients: new Set(items.map((r) => r.code)).size,
		total: items.length,
		matched: 0,
		ports: 0,
		registered: 0,
		closed: 0,
		missing: 0,
		cleanup: 0,
		earlier: 0,
		review: 0,
		store: 0,
	};
	for (const r of items) {
		counts[r.kind]++;
		if (r.store) counts.store++;
		if (r.earlier) counts.earlier++;
	}
	counts.matched = counts.ports + counts.closed + counts.registered;
	counts.missingClients = new Set(
		items.filter((r) => r.kind === "missing").map((r) => r.code),
	).size;
	return { items, counts };
}
// Compartilha a consulta paginada entre usuários sem ocupar uma conexão do banco durante a leitura.
let running;
async function readPeriods(month, job) {
	const next = new Date(month + "-01T00:00:00Z");
	next.setUTCMonth(next.getUTCMonth() + 1);
	const periods = [month];
	if (next.getTime() <= Date.now()) periods.push(next.toISOString().slice(0, 7));
	const orders = [];
	for (const period of periods) {
		job.view.period = period;
		job.view.page = 0;
		job.view.pages = null;
		const batch = await fetchOrders(
			period,
			require("../../hubsoftSyncProfiles").requestHubsoft,
			(page, pages) => {
				job.view.page = page;
				job.view.pages = pages;
			},
		);
		orders.push(...batch);
	}
	return orders;
}
const store = "ftth_order_coverage";
// One final read after month-end, then freeze the historical competence.
const due = `(c.retry_after is null or c.retry_after <= now())
 and (c.lease_until is null or c.lease_until <= now())
 and (c.checked_at is null or
   (c.checked_at < ((c.month||'-01')::date + interval '1 month') at time zone 'America/Sao_Paulo'
    and c.checked_at <= now()-interval '1 hour'))`;
async function refresh(month) {
	if(running) return;
	const db=require("../../db");
	const lease_id=require("node:crypto").randomUUID();
	const job={month,view:{state:"waiting"}};
	running=job;
	let heartbeat;
	try {
		const lock=await db.query(`insert into ${store} as c(month,lease_id,lease_until)
			values($1,$2,now()+interval '5 minutes')
			on conflict(month) do update set lease_id=excluded.lease_id,lease_until=excluded.lease_until
			where ${due} returning month`,[month,lease_id]);
		if(!lock.rowCount)return;
		heartbeat=setInterval(()=>db.query(`update ${store} set lease_until=now()+interval '5 minutes'
			where month=$1 and lease_id=$2`,[month,lease_id]).catch(err=>console.error("[cancelamentos/lease]",err.code)),60000);
		heartbeat.unref();
		const rows=(await db.query(sql,[month])).rows;
		if(!rows.length) throw new Error("Competência vazia");
		job.view={...summarize(rows),state:"loading"};
		const orders=await readPeriods(month,job);
		const result=await verifyPending(summarize(rows,orders),rows,job);
		const view={...result,state:job.partial?"partial":"complete",checked:new Date().toISOString()};
		await db.query(`update ${store} set lease_id=null,lease_until=null,
			report=case when $4 and checked_at is not null then report else $3::jsonb end,
			checked_at=case when $4 then checked_at else now() end,
			retry_after=case when $4 then now()+interval '1 hour' end
			where month=$1 and lease_id=$2`,[month,lease_id,JSON.stringify(view),Boolean(job.partial)]);
	} catch(error){
		console.error("[cancelamentos/os]",month,error.code||error.name);
		await db.query(`update ${store} set lease_id=null,lease_until=null,retry_after=now()+interval '1 hour'
			where month=$1 and lease_id=$2`,[month,lease_id]);
	} finally {
		clearInterval(heartbeat);
		running=null;
	}
}
async function tick(){
	if(running)return;
	const {rows}=await require("../../db").query(`select m.competencia from
		(select distinct competencia from service_order_cancellation_records
		 where classificacao_tecnologia='FTTH' and empresa_normalizada in ('SEMPRE','ONNET')
		 and competencia ~ '^20[0-9]{2}-(0[1-9]|1[012])$'
		 and competencia <= to_char(now() at time zone 'America/Sao_Paulo','YYYY-MM')) m
		 left join ${store} c on c.month=m.competencia where ${due}
		 order by m.competencia desc limit 1`);
	if(rows.length)await refresh(rows[0].competencia);
}
function startCoverageWorker(){
	const timer=setInterval(()=>tick().catch(e=>console.error("[cancelamentos/histórico]",e.code||e.name)),60000);
	timer.unref();
}
async function coverage(req, res, next) {
	res.set("Cache-Control", "private, no-store");
	const month = req.query.competencia;
	if (typeof month !== "string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month))
		return res.status(400).json({ error: "Competência inválida." });
	try {
		const {rows:[entry]}=await require("../../db").query(`select c.report, ${due} as due,
			c.retry_after>now() as failed from (select $1::text as month) m
			left join ${store} c using(month)
			where exists(select from service_order_cancellation_records where competencia=$1
			and classificacao_tecnologia='FTTH' and empresa_normalizada in ('SEMPRE','ONNET'))`,[month]);
		if(!entry)return res.json({state:"empty"});
		if(entry.due&&!running)void refresh(month).catch(e=>console.error("[cancelamentos/os]",e.code));
		if(entry.report)return res.json(entry.failed?{...entry.report,state:"partial"}:entry.report);
		if(entry.failed)return res.status(503).json({error:"Consulta indisponível. Nova tentativa em até uma hora."});
		if(running?.month!==month)return res.json({state:"waiting"});
		const {state,page,pages,period}=running.view;
		if(req.query.poll==="1"&&state==="loading")return res.json({state:"progress",page,pages,period});
		return res.json(running.view);
	} catch (error) {
		return next(error);
	}
}
module.exports = {
	startCoverageWorker,
	tick,
	checkClient,
	historyFor,
	resolveHistory,
	tally,
	coverage,
	sql,
	normalize,
	summarize,
	fetchOrders,
};
