const cityKey = field => `translate(upper(btrim(${field})), 'ÁÀÃÂÉÊÍÓÔÕÚÇ', 'AAAAEEIOOOUC')`;

// Preserva o vínculo existente e só infere cidades com uma única regional ativa.
const RESOLVED = `(select t.*, case when coalesce(upper(btrim(t.regional)), '') in ('','SEM REGIONAL','-')
 then c.nome_regional else btrim(t.regional) end regional_resolvida
 from agendamentos t left join (
   select ${cityKey("rc.nome")} cidade_chave, min(r.nome) nome_regional
   from regional_cidades rc join regionais r on r.id=rc.regional_id and r.ativo
   group by 1 having count(distinct r.id)=1
 ) c on c.cidade_chave=${cityKey("t.cidade")})`;

// Um sucessor legado usa o id interno do original como documento. Não agrupar
// apenas por cliente, nem ocultar registros com vínculos ambíguos.
const LINKS = `with registros as (
 select id,document_id_original,legacy_path,codigo_cliente,criado_em,os,regional_resolvida from ${RESOLVED} r
), pares as (
 select a.id anterior,b.id atual,count(*) over(partition by a.id) filhos
 from registros a join registros b on b.document_id_original=a.id and a.id<>b.id
 and b.legacy_path='agendamentos/'||a.id
 and a.codigo_cliente=b.codigo_cliente and nullif(trim(a.codigo_cliente),'') is not null
 and a.criado_em=b.criado_em and a.regional_resolvida is not distinct from b.regional_resolvida
 and nullif(trim(a.os),'') is not distinct from nullif(trim(b.os),'')
)
select anterior,atual from pares p where filhos=1
 and not exists(select 1 from pares x where x.atual=p.anterior or x.anterior=p.atual)`;

const BASE = `(select r.* from ${RESOLVED} r
 where not exists(select 1 from (${LINKS}) links where links.anterior=r.id))`;

// A data da visita (não o dia do clique) reúne os registros do mesmo encaminhamento.
const HISTORY = `with base as (
 select id, document_id_original, data, status, regional_resolvida,
 case when nullif(btrim(os),'') is null or btrim(os) in ('0','-') then 'id:'||coalesce(links.atual,id)
 else 'os:'||btrim(os) end chave from ${RESOLVED} resolved left join (${LINKS}) links on links.anterior=id
), identificadores as (
 select ref,min(id) id from (
   select id,id ref from base union all select id,document_id_original from base
 ) aliases where nullif(ref,'') is not null group by ref having count(distinct id)=1
), eventos as (
 select h.*, coalesce(left(next_date,10),b.data::text) visita
 from agendamentos_historico h join base b on b.id=h.agendamento_id
 left join lateral (
   select n.dados->>'previousDate' next_date from agendamentos_historico n
   where n.agendamento_id=h.agendamento_id and n.evento='REAGENDADO'
     and (n.criado_em,n.id)>(h.criado_em,h.id) order by n.criado_em,n.id limit 1
 ) future on true
 where h.evento<>'HISTORICO_INICIAL'
), provas as (
 select agendamento_id,visita,'status' fonte,criado_em,usuario_nome from eventos
 where evento='REENVIO_REGIONAL' or (status_novo='Enviado ao tecnico' and status_anterior is distinct from status_novo)
 union all
 select b.id,coalesce(left(l.after_data->>'data',10),b.data::text),'auditoria',l.created_at,l.user_name
 from audit_logs l join identificadores i on i.ref=l.record_id join base b on b.id=i.id
 where l.module='agendamentos' and l.entity='agendamentos'
 and l.after_data->>'status' in ('Enviado ao tecnico','Enviado ao técnico','Enviado à regional')
 and coalesce(l.before_data->>'status','') not in ('Enviado ao tecnico','Enviado ao técnico','Enviado à regional')
 union all
 select ref.id,d.data_agendamento::text,'despacho',d.enviado_em,d.enviado_por_nome
 from agendamentos_backoffice_despachos d cross join lateral jsonb_array_elements_text(d.agendamento_ids) ids(id)
 join identificadores ref on ref.ref=ids.id
 where d.status='ENVIADO'
), por_visita as (
 select agendamento_id,visita,greatest(1,count(*) filter(where fonte='status'),
 count(*) filter(where fonte='auditoria')) total,min(criado_em) primeiro,max(criado_em) ultimo,
 (array_agg(usuario_nome order by criado_em desc nulls last))[1] autor
 from provas group by 1,2
), limites as (
 select agendamento_id,count(*) filter(where evento='REENVIO_REGIONAL' or
 (status_anterior='Enviado ao tecnico' and status_novo is distinct from status_anterior)) saidas,
 (array_agg(motivo order by criado_em desc,id desc) filter (where nullif(btrim(motivo),'') is not null
 and (evento='REENVIO_REGIONAL' or status_anterior is distinct from status_novo)))[1] ultimo_motivo,
 bool_or(motivo ~ '^Regional (não retornou|não encaminhou ao técnico|sem disponibilidade)( · |$)') motivo_regional
 from eventos group by 1
), por_cartao as (
 select b.id,coalesce(sum(v.total),0)::int entradas,min(v.primeiro) primeiro,max(v.ultimo) ultimo,
 (array_agg(v.autor order by v.ultimo desc nulls last))[1] autor
 from base b left join por_visita v on v.agendamento_id=b.id group by b.id
), evidencias as (
 select b.chave,b.regional_resolvida,v.visita,v.total comprovadas,v.total quantidade
 from base b join por_visita v on v.agendamento_id=b.id
 union all
 select b.chave,b.regional_resolvida,b.data::text,0,
 coalesce(v.total,0)+greatest(0,coalesce(l.saidas,0)+case when b.status='Enviado ao tecnico' then 1 else 0 end-p.entradas)
 from base b join por_cartao p on p.id=b.id left join limites l on l.agendamento_id=b.id
 left join por_visita v on v.agendamento_id=b.id and v.visita=b.data::text
), visitas_distintas as (
 select chave,regional_resolvida,visita,max(quantidade) quantidade,max(comprovadas) comprovadas
 from evidencias group by 1,2,3
), por_ordem as (
 select chave,regional_resolvida,sum(quantidade) quantidade,sum(comprovadas) entradas from visitas_distintas group by 1,2
), totais as (
 select b.*,o.entradas,o.quantidade,p.primeiro,p.ultimo,p.autor,l.ultimo_motivo,l.motivo_regional
 from base b join por_cartao p on p.id=b.id left join limites l on l.agendamento_id=b.id
 join por_ordem o on o.chave=b.chave and coalesce(o.regional_resolvida,'')=coalesce(b.regional_resolvida,'')
)
select id agendamento_id, quantidade as total_envios,
 entradas, min(primeiro) over ordem primeiro_envio,
 max(ultimo) over ordem ultimo_envio, first_value(autor) over ordem enviado_por,
 ultimo_motivo,bool_or(motivo_regional) over ordem motivo_regional
 from totais window ordem as (partition by chave,regional_resolvida order by ultimo desc nulls last,id
 rows between unbounded preceding and unbounded following)`;

const COUNT = "coalesce(h.total_envios,0)::int";
const FIELDS = `a.regional_resolvida as regional, ${COUNT} as envios_regionais, h.primeiro_envio, h.ultimo_envio, h.enviado_por,
	h.ultimo_motivo, h.motivo_regional, coalesce(h.entradas,0)<${COUNT} as historico_parcial`;

// Os filtros de permissão e responsabilidade já foram aplicados à base.
function ranking(rows) {
	const groups = new Map();
	for (const row of rows) {
		const regional = row.regional?.trim().toUpperCase() || "SEM REGIONAL";
		if (!groups.has(regional)) groups.set(regional, new Map());
		const orders = groups.get(regional);
		const os = String(row.os || "").trim();
		const key = ["", "-", "0"].includes(os) ? "id:" + row.id : "os:" + os;
		const previous = orders.get(key);
		orders.set(key, {
			count: Math.max(previous?.count || 0, row.envios_regionais),
			regional: previous?.regional || row.motivo_regional,
			sent: previous?.sent || row.status !== "Aguardando recontato",
			late: previous?.late || (row.status !== "Aguardando recontato" && row.atrasado),
		});
	}
	return Array.from(groups, ([regional, orders]) => {
		const items = [...orders.values()];
		const repeats = items.filter(item => item.count >= 2);
		return {
			regional, total: items.length, reincidentes: repeats.length,
			recontatos: items.filter(item => !item.sent).length,
			tres: items.filter(item => item.count >= 3).length,
			atrasados: items.filter(item => item.late).length,
			comMotivoRegional: repeats.filter(item => item.regional).length,
		};
	}).sort((a,b) => b.reincidentes - a.reincidentes || b.total - a.total || a.regional.localeCompare(b.regional));
}

module.exports = { LINKS, BASE, HISTORY, COUNT, FIELDS, ranking };
