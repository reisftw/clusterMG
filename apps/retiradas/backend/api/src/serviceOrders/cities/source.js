const monthly = require("../../monthlyDocuments");
const { periods } = require("./performance");
const months =
	"Janeiro Fevereiro Marco Abril Maio Junho Julho Agosto Setembro Outubro Novembro Dezembro".split(
		" ",
	);

// Read only the latest applied day for each input, not the ten-city ranking.
const deliveries = `
with excluded as (
 select (closed_at at time zone 'America/Sao_Paulo')::date::text as day,count(*)::int n from removed_deliveries group by 1
), runs as (
 select id, profile, finished_at, unique_rows,
 (result_summary->'operational'->>'total')::integer as applied,
 coalesce(result_summary->>'date',request_summary->>'date') as day,
 'field'::text as source
 from hubsoft_sync_runs
 where profile in ('META_D0','META_D_MINUS_ONE')
 and status='COMPLETE' and result_summary->'operational'->>'source'='hubsoft-metas'
), latest as (
 select distinct on(day,source) * from runs
 where day >= $1 and day < $2 order by day,source,finished_at desc,id desc
), audited as (
 select distinct on(a.item->>'date',s.source)
 a.item->>'date' as day,s.source,h.finished_at,(s.operation->>'total')::int as applied
 from hubsoft_sync_runs h
 cross join lateral jsonb_array_elements(h.result_summary->'results') a(item)
 cross join lateral (values ('field',a.item->'metaOperational')) s(source,operation)
 where h.profile='META_AUDIT' and h.status='COMPLETE'
 and s.operation->>'source'='hubsoft-metas'
 and a.item->>'date'>=$1 and a.item->>'date'<$2
 and not exists(select 1 from latest l where l.day=a.item->>'date' and l.source=s.source
   and (l.finished_at >= h.finished_at or l.applied = (s.operation->>'total')::int))
 order by a.item->>'date',s.source,h.finished_at desc
)
select l.day,l.source,l.finished_at,l.unique_rows-coalesce((select n from excluded where day=l.day),0) as unique_rows,
 l.applied-coalesce((select n from excluded where day=l.day),0) as applied,
 r.source_city as city,r.source_city_id as code,count(*)::int as quantity,
 r.production_channel as channel,r.production_owner_name as owner,false as audited,
 0 as other_orders
 from latest l join runs u on u.day=l.day and u.profile=l.profile
 join counted_hubsoft_sync_records r on r.sync_run_id=u.id and r.active
 group by l.day,l.source,l.finished_at,l.unique_rows,l.applied,r.source_city,r.source_city_id,r.production_channel,r.production_owner_name
 union all
 select a.day,a.source,a.finished_at,a.applied-coalesce((select n from excluded where day=a.day),0),
 a.applied-coalesce((select n from excluded where day=a.day),0),r.source_city,r.source_city_id,count(*)::int,
 r.production_channel,r.production_owner_name,true,
 count(*) filter(where r.source_type in ('RETIRADA - OUTROS','CANCELAMENTO - OUTROS'))::int
 from audited a join counted_hubsoft_sync_records r
 on r.profile='META_AUDIT_DAILY'
 and r.active and r.source_date >= (a.day::date::timestamp at time zone 'America/Sao_Paulo')
 and r.source_date < ((a.day::date+1)::timestamp at time zone 'America/Sao_Paulo')
 group by a.day,a.source,a.finished_at,a.applied,r.source_city,r.source_city_id,r.production_channel,r.production_owner_name`;

async function readSource(client, month, { summaryOnly = false, withMap = true } = {}) {
	const { churnMonth, next } = periods(month);
	const path = monthly.path(
		"metas",
		months[Number(month.slice(5)) - 1],
		Number(month.slice(0, 4)),
	);
	const query = async (sql, params = []) =>
		(await client.query(sql, params)).rows;
	const [meta] = await query(
		`select data->'rawDays' as sempre,data->'onnet'->'rawDays' as onnet,data->>'hubsoftUpdatedAt' as updated
		${summaryOnly ? "" : `, (data->'technicians') || coalesce(data->'onnet'->'technicians','[]') as technicians,
		(data->'regionais') || coalesce(data->'onnet'->'regionais','[]') as regionais`}
		from app_documents where path=$1`,
		[path],
	);
	const cities = summaryOnly ? [] :
		await query(`select c.nome as city,r.id::text as region,r.nome as name,r.uf,
 c.source_payload->>'id_cidade' as code,c.source_payload->>'latitude' as lat,c.source_payload->>'longitude' as lng
 from regional_cidades c join regionais r on r.id=c.regional_id where r.ativo is distinct from false`);
	const [sync] = await query(
		"select status,last_synced_at,total_records from service_order_cancellation_competencies where competencia=$1",
		[churnMonth],
	);
	const churn = await query(
		`select regional_id::text as region,cidade as city,
 count(*) filter(where classificacao_tecnologia='FTTH' and empresa_normalizada in ('SEMPRE','ONNET'))::int as quantity,
 count(*)::int as synced
 from service_order_cancellation_records where competencia=$1 group by regional_id,cidade`,
		[churnMonth],
	);
	const events = await query(
		`select distinct on(kind,scope_key) kind,scope_key,value,month_key,actor,recorded_at
 from city_performance_events where month_key=$1 or (kind='target' and month_key<$1)
 order by kind,scope_key,month_key desc,id desc`,
		[month],
	);
	const points = !withMap || summaryOnly ? [] :
		await query(`select o.cidade as city,round(avg(l.latitude)::numeric,3) as lat,round(avg(l.longitude)::numeric,3) as lng
 from maps_order_locations l join ordens_servico o on o.id=l.order_id
 where l.latitude between -34 and 6 and l.longitude between -74 and -33
 group by o.cidade having count(*)>=5`);
	return {
		month,
		churnMonth,
		meta,
		cities,
		sync,
		churn,
		events,
		points,
		records: summaryOnly ? [] : await query(deliveries, [month + "-01", next + "-01"]),
	};
}
module.exports = { readSource };
