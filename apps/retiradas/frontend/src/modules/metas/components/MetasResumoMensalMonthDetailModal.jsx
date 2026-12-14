import { ChevronLeft, ChevronRight, Trophy, X } from "lucide-react";
import ModalShell from "../../../components/ui/ModalShell";

const format = new Intl.NumberFormat("pt-BR", {maximumFractionDigits:1}).format;

export default function MetasResumoMensalMonthDetailModal({
	detail, year, source, previous, next, onNavigate, onClose,
}) {
	if (!detail) return null;
	const { totalOS, cancelamentos, meta, deliveryPercent, targetPercent, atingiu, faltaOS, regionaisAbaixo } = detail;
	const progress = meta > 0 ? Math.min(100, 100 * totalOS / meta) : 0;
	const indicators = [
		["Cancelamentos", format(cancelamentos)],
		["Meta em O.S.", format(Math.round(meta))],
		["Entregues", format(totalOS)],
		["Saldo final", format(detail.saldoFinal)],
	];
	return <ModalShell onClose={onClose} showClose={false} size="4xl" bodyClassName="p-0">
		<article className="goal-detail">
			<header>
				<div><small>Retirada FTTH · {source}</small><h2>{detail.mes} {year}</h2></div>
				<nav aria-label="Navegação mensal">
					<button type="button" aria-label="Mês anterior" title={previous} disabled={!previous} onClick={()=>onNavigate(previous)}><ChevronLeft/></button>
					<button type="button" aria-label="Próximo mês" title={next} disabled={!next} onClick={()=>onNavigate(next)}><ChevronRight/></button>
					<button type="button" aria-label="Fechar" onClick={onClose}><X/></button>
				</nav>
			</header>
			<section className="goal-performance" data-met={atingiu}>
				<div><strong>{cancelamentos ? format(deliveryPercent)+"%" : "—"}</strong> dos cancelamentos com entrega
					<b>{detail.metaModeLabel} · {format(targetPercent)}%</b></div>
				{meta > 0 && <p>Progresso da meta: {format(totalOS)} de {format(Math.round(meta))} O.S.</p>}
				<div className="goal-track"><i style={{width:progress+"%"}}/></div>
				{meta > 0 && <p>{atingiu ? "Meta atingida" : format(faltaOS)+" O.S. abaixo da meta · diferença de "+format(detail.percentualFaltante)+" p.p."}</p>}
				{!atingiu && faltaOS>0 && detail.diasUteis>0 && <p>Média adicional necessária: {format(detail.extraPorDiaUtil)} O.S. por dia útil, considerando os {detail.diasUteis} dias úteis do mês.</p>}
			</section>
			<dl>{indicators.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
			<div className="goal-insights">
				<section><h3><Trophy size={18}/>Destaques do mês</h3>
					{[["Regional",detail.topRegional],["Técnico",detail.topTecnico]].map(([label,leader])=>
						<div key={label}><small>{label}</small><p>{leader?.name || "Sem dados"}</p>
						{leader && <b>{format(leader.total)} O.S.</b>}</div>)}
				</section>
				<section><h3>Regionais abaixo de 110 O.S.</h3>
					<small>Até três maiores diferenças para a referência mensal</small>
					{regionaisAbaixo.map(row=><div key={row.name}><p>{row.name}</p>
						<div className="goal-track"><i style={{width:100*row.total/110+"%"}}/></div>
						{format(row.total)} entregues · faltam {format(row.faltaMeta)}</div>)}
					{!regionaisAbaixo.length && <p>{detail.topRegional ? "Todas as regionais alcançaram a referência." : "Sem dados regionais."}</p>}
				</section>
			</div>
		</article>
	</ModalShell>;
}
