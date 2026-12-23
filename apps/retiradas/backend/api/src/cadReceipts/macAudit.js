const TYPES = [
	"CANCELAMENTO FTTH",
	"CANCELAMENTO LOJA",
	"RETIRADA FTTH",
	"RETIRADA - OUTROS",
	"CANCELAMENTO - OUTROS",
	"RETIRADA & CANCELAMENTO - SEGUNDA TENTATIVA",
];
function diagnose(row, mac, candidate, links, stock, cad) {
	if (!mac) {
		if (row.review_mac) return { state: "Revisar vínculo", note: "Movimento sem O.S. de retirada confirmada no HubSoft." };
		let note = row.status || "Sem consulta vinculada.";
		if (row.stage === "Loja") note = "Atendimento sem identificador vinculado.";
		if (candidate) note = "Somente no contrato; retirada não confirmada.";
		return { state: "Sem MAC", note };
	}
	if (row.stage === "Aberta")
		return { state: "Identificada", note: candidate ? "MAC do contrato no HubSoft. Retirada não confirmada." : "Preservar identificador até a retirada." };
	if (links === row.devices.length) return { state: "Conciliada", note: "Recebimento: " + cad };
	if (links) return { state: "Parcial", note: "Há itens sem vínculo." };
	if (stock)
		return { state: "Revisar vínculo", note: "Identificador localizado, mas sem vínculo seguro." };
	return { state: "Ausente nos CADs", note: "Sem coincidência na base importada." };
}
function summarize(rows, filters = {}, exportAll = false) {
	const groups = new Map();
	for (const r of rows) {
		if (!groups.has(r.number)) groups.set(r.number, { ...r, devices: [] });
		groups.get(r.number).devices.push(r);
	}
	const options = {};
	for (const key of ["stage", "regional", "tech", "os_type"]) {
		options[key] = [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) =>
			a.localeCompare(b, "pt-BR"),
		);
	}
	const q = String(filters.q || "")
		.trim()
		.toLowerCase();
	const compact = q.replace(/[:.-]/g, "");
	const searchMac = /^[a-f0-9]{12}$/.test(compact) ? compact : "";
	const list = [];
	for (const r of groups.values()) {
		const devices = r.devices;
		if (Object.keys(options).some((k) => filters[k] && r[k] !== filters[k])) continue;
		const values = (k) => [...new Set(devices.map((d) => d[k]).filter(Boolean))].join(", ");
		if (
			q &&
			![r.name, r.code, r.number, r.city, values("serial"), values("candidate"), r.review_mac].some((s) =>
				String(s || "")
					.toLowerCase()
					.includes(q) || (searchMac && String(s || "").toLowerCase().includes(searchMac)),
			)
		)
			continue;
		const mac = values("serial"),
			candidate = values("candidate"),
			links = devices.filter((d) => d.cad).length;
		const stock = values("locations"),
			cad = values("cad");
		const { state, note } = diagnose(r, mac, candidate, links, stock, cad);
		list.push({
			number: r.number,
			code: r.code,
			service: r.service,
			reviewMac: r.review_mac,
			name: r.name,
			day: r.day,
			stage: r.stage,
			os_type: r.os_type,
			regional: r.regional,
			tech: r.tech,
			city: r.city,
			mac,
			candidate,
			state,
			note,
			cad,
			stock,
			links,
			slots: devices.length,
		});
	}
	list.sort((a, b) => b.day.localeCompare(a.day) || a.number.localeCompare(b.number));
	const states = [
		"Sem MAC",
		"Identificada",
		"Conciliada",
		"Parcial",
		"Revisar vínculo",
		"Ausente nos CADs",
	];
	const counts = Object.fromEntries(
		states.map((s) => [s, list.filter((r) => r.state === s).length]),
	);
	const filtered = list.filter((r) => !filters.state || filters.state === r.state);
	const offset = Math.max(0, (Number.parseInt(filters.page, 10) || 1) - 1) * 30;
	return {
		options,
		counts,
		total: list.length,
		clients: new Set(list.map((r) => r.code).filter(Boolean)).size,
		matched: filtered.length,
		rows: exportAll ? filtered : filtered.slice(offset, offset + 30),
	};
}
const sql = `with regions as (
 select lower(trim(c.nome)) city,min(r.nome) regional from regional_cidades c
 join regionais r on r.id=c.regional_id and r.ativo group by 1 having count(distinct r.nome)=1
), opened as (
 select distinct on(hubsoft_number) hubsoft_number as number,hubsoft_id::text oid,raw_excerpt->>'id_cliente_servico' service,
 raw_excerpt->>'codigo_cliente' code, raw_excerpt->>'cliente_nome' as name,source_city city,source_date,source_type
 from hubsoft_sync_records
 where active and profile in ('MAPA','MATCH') and source_status in ('aguardando_agendamento','pendente')
 and source_type=any($3::text[]) and hubsoft_number<>''
 order by hubsoft_number,updated_at desc
), stock as (
 select serial,count(*) occurrences,string_agg(distinct cad,', ' order by cad) locations from cad_receipts group by serial
), disputed as (
 select m.os_numero,string_agg(distinct m.serie, ', ') review_mac
 from movimentacoes_estoque m join cad_mac_checks c on c.os='mov:'||m.movimento_estoque_id
 where m.os_collection='equipment_recovery_snapshots' and c.status='Revisar vínculo' group by m.os_numero
), items as (
 select case when o.number like 'loja:%' then 'Loja' else 'Fechada' end stage,o.number,o.closed as event,coalesce(es.os_type,'ATENDIMENTO DE LOJA') as os_type,
 o.info->>'service' as service, o.info->>'code' code,o.info->>'name' as name,o.info->>'city' city,
 o.info->>'tech' tech,o.info->>'channel' channel,o.info->>'product' product,o.serial,o.reason,
 r.cad,r.received::text received,r.source->>'line' line,r.serial stock_mac,
 coalesce(c.status,k.status) status,coalesce(c.checked,a.checked,k.checked) checked,coalesce(c.items,'[]'::jsonb)||coalesce(a.items,'[]'::jsonb)||coalesce(k.items,'[]'::jsonb) evidence
 from counted_cad_orders o left join equipment_recovery_snapshots es on es.os_number=o.number
 left join cad_receipts r on r.id=o.receipt and (r.serial=o.serial or
 (o.info#>>'{comparison,accepted}'='true' and o.info#>>'{comparison,options,0,id}'=r.id::text and o.info#>>'{comparison,options,0,stock}'=r.serial))
 left join cad_mac_checks c on c.os=o.number and c.source_id=o.info->>'oid'
 left join cad_mac_checks k on k.os='contrato:'||o.number and o.serial is null
 and k.source_id=(o.info->>'service')||':'||(o.info->>'code')||':'||(o.closed at time zone 'America/Sao_Paulo')::date::text
 left join cad_mac_checks a on a.os='aberta:'||o.number and a.source_id=(o.info->>'oid')||':'||(o.info->>'service')
 where (o.number like 'loja:%' or es.os_type=any($3::text[])) and o.closed>=($1::date::timestamp at time zone 'America/Sao_Paulo') and o.closed<least(now(),(($2::date+1)::timestamp at time zone 'America/Sao_Paulo'))
 union all
 select 'Aberta',a.number,a.source_date,a.source_type,a.service,a.code,a.name,a.city,null,a.source_type,i->>'product',i->>'serial',null,
 null,null,null,null,c.status,c.checked,c.items
 from opened a
 left join cad_mac_checks c on c.os='aberta:'||a.number and c.source_id=a.oid||':'||a.service
 left join lateral jsonb_array_elements(c.items) i on true
 where a.source_date>=($1::date::timestamp at time zone 'America/Sao_Paulo') and a.source_date<least(now(),(($2::date+1)::timestamp at time zone 'America/Sao_Paulo'))
 and not exists(select 1 from cad_orders co where co.number=a.number)
)
select stage,os_type,number,d.review_mac,(event at time zone 'America/Sao_Paulo')::date::text as day,service,code,name,x.city,tech,channel,product,x.serial,reason,cad,received,line,stock_mac,status,
 (checked at time zone 'America/Sao_Paulo')::date::text checked,coalesce(regional,'Sem regional') regional,
 case when stage<>'Aberta' then s.locations end locations,
 (select string_agg(distinct e->>'field',', ') from jsonb_array_elements(evidence) e where e->>'serial'=x.serial) origin,
 (select string_agg(distinct coalesce(e->>'candidate',e->>'serial'),', ') from jsonb_array_elements(evidence) e where e->>'field'='contrato') candidate
 from items x left join disputed d on d.os_numero=x.number and x.stage='Fechada'
 left join regions g on g.city=lower(trim(x.city)) left join stock s on x.serial=s.serial`;
function dateOk(value) {
	return (
		typeof value === "string" &&
		/^20\d\d-\d\d-\d\d$/.test(value) &&
		Number.isFinite(Date.parse(value)) &&
		new Date(value).toISOString().slice(0, 10) === value
	);
}
// Share the read-only snapshot across pagination and filters, never across date ranges.
let cache;
async function audit(req, res, next) {
	const { from, to } = req.query;
	if (
		!dateOk(from) ||
		!dateOk(to) ||
		from > to ||
		Date.parse(to) - Date.parse(from) > 366 * 86400000
	)
		return res.status(400).json({ error: "Selecione um período de até 367 dias." });
	const key = from + ":" + to;
	try {
		if (!cache || cache.key !== key || Date.now() > cache.expires) {
			const result = require("../db").query(sql, [from, to, TYPES]);
			cache = { key, result, expires: Date.now() + 60000 };
		}
		const { rows } = await cache.result;
		res.set("Cache-Control", "private, no-store");
		const mode = req.query.download;
		if (!mode) return res.json(summarize(rows, req.query));
		if (!["all","filtered"].includes(mode)) return res.status(400).json({error:"Formato inválido."});
		const filters = mode === "all" ? {} : req.query;
		const report = summarize(rows, filters, true);
		const bytes = await require("./macWorkbook").generate(report.rows, from, to, filters.stage);
		return res.attachment("auditoria-macs-"+from+"-"+to+".xlsx").send(bytes);
	} catch (error) {
		if (cache?.key === key) cache = undefined;
		next(error);
	}
}
module.exports = { audit, summarize, TYPES };
