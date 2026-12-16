// A saída do estado enviado comprova um envio antigo mesmo quando falta a entrada.
const HISTORY = `select agendamento_id,
	count(*) filter (where evento='REENVIO_REGIONAL' or
	 (status_novo='Enviado ao tecnico' and status_anterior is distinct from status_novo))::int entradas,
	count(*) filter (where evento='REENVIO_REGIONAL' or
	 (status_anterior='Enviado ao tecnico' and status_novo is distinct from status_anterior))::int saidas,
	min(criado_em) filter (where status_novo='Enviado ao tecnico' and status_anterior is distinct from status_novo) primeiro_envio,
	max(criado_em) filter (where evento='REENVIO_REGIONAL' or
	 (status_novo='Enviado ao tecnico' and status_anterior is distinct from status_novo)) ultimo_envio,
	(array_agg(usuario_nome order by criado_em desc,id desc) filter (where evento='REENVIO_REGIONAL' or
	 (status_novo='Enviado ao tecnico' and status_anterior is distinct from status_novo)))[1] enviado_por,
	(array_agg(motivo order by criado_em desc,id desc) filter (where nullif(btrim(motivo),'') is not null
	 and (evento='REENVIO_REGIONAL' or status_anterior is distinct from status_novo)))[1] ultimo_motivo,
	bool_or(motivo ~ '^Regional (não retornou|não encaminhou ao técnico|sem disponibilidade)( · |$)') motivo_regional
	from agendamentos_historico where evento <> 'HISTORICO_INICIAL' group by agendamento_id`;

const COUNT = "greatest(coalesce(h.entradas,0),coalesce(h.saidas,0)+case when a.status='Enviado ao tecnico' then 1 else 0 end)";
const FIELDS = `${COUNT} as envios_regionais, h.primeiro_envio, h.ultimo_envio, h.enviado_por,
	h.ultimo_motivo, h.motivo_regional, coalesce(h.entradas,0)<${COUNT} as historico_parcial`;

// Os filtros de permissão e responsabilidade já foram aplicados à base.
function ranking(rows) {
	const groups = new Map();
	for (const row of rows) {
		const regional = row.regional?.trim().toUpperCase() || "SEM REGIONAL";
		if (!groups.has(regional)) groups.set(regional, new Map());
		const orders = groups.get(regional);
		const key = String(row.os || "").trim() || "id:" + row.id;
		const previous = orders.get(key);
		orders.set(key, {
			count: Math.max(previous?.count || 0, row.envios_regionais),
			regional: previous?.regional || row.motivo_regional,
			late: previous?.late || row.atrasado,
		});
	}
	return Array.from(groups, ([regional, orders]) => {
		const items = [...orders.values()];
		const repeats = items.filter(item => item.count >= 2);
		return {
			regional, total: items.length, reincidentes: repeats.length,
			tres: items.filter(item => item.count >= 3).length,
			atrasados: items.filter(item => item.late).length,
			comMotivoRegional: repeats.filter(item => item.regional).length,
		};
	}).sort((a,b) => b.reincidentes - a.reincidentes || b.total - a.total || a.regional.localeCompare(b.regional));
}

module.exports = { HISTORY, COUNT, FIELDS, ranking };
