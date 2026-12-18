const sql = `
with cancellations as (
 select codigo_cliente::text code, cliente_nome as name, cliente_servico_id::text contract,
 data_cancelamento::text as cancelled, cidade as city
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
 group by c.code,c.name,c.contract,c.cancelled,c.city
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
	const counts = {
		total: rows.length,
		clients: new Set(rows.map((r) => r.code)).size,
		matched: 0,
		store: 0,
		ports: 0,
		closed: 0,
		registered: 0,
		missing: 0,
		earlier: 0,
	};
	const items = rows.map(({ evidence, ...c }) => {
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
		const kind = first?.kind || "missing";
		counts[kind]++;
		if (first) counts.matched++;
		if (store) counts.store++;
		const earlier =
			!first && remote.filter((o) => o.opened && o.opened < c.cancelled).map((o) => o.number);
		if (earlier?.length) counts.earlier++;
		return {
			...c,
			kind,
			store,
			earlier: Boolean(earlier?.length),
			numbers: first ? all.map((o) => o.number).sort((a, b) => a.localeCompare(b)) : earlier,
		};
	});
	return { counts, items };
}

// Compartilha a consulta paginada entre usuários sem ocupar uma conexão do banco durante a leitura.
const cache = new Map();
let running = false;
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
async function coverage(req, res, next) {
	res.set("Cache-Control", "private, no-store");
	const month = req.query.competencia;
	if (typeof month !== "string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month))
		return res.status(400).json({ error: "Competência inválida." });
	const now = Date.now();
	for (const [key, value] of cache) {
		if (value.expires <= now) cache.delete(key);
	}
	const previous = cache.get(month);
	if (previous) {
		const { state, page, pages, period } = previous.view;
		if (req.query.poll === "1" && state === "loading")
			return res.json({ state: "progress", page, pages, period });
		return res.json(previous.view);
	}
	if (running) return res.json({ state: "waiting" });
	running = true;
	try {
		const rows = (await require("../../db").query(sql, [month])).rows;
		if (!rows.length) {
			running = false;
			return res.json({ state: "empty" });
		}
		const job = { view: { ...summarize(rows), state: "loading" }, expires: Infinity };
		cache.set(month, job);
		readPeriods(month, job)
			.then((orders) => {
				job.view = {
					...summarize(rows, orders),
					state: "complete",
					checked: new Date().toISOString(),
				};
				job.expires = Date.now() + 30 * 60000;
			})
			.catch((error) => {
				console.error("[cancelamentos/os]", month, error.code || error.name);
				job.view.state = "partial";
				job.expires = Date.now() + 60000;
			})
			.finally(() => {
				running = false;
			});
		return res.json(job.view);
	} catch (error) {
		running = false;
		return next(error);
	}
}
module.exports = { coverage, sql, normalize, summarize, fetchOrders };
