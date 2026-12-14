import { ChartColumn, ChevronRight } from "lucide-react";
import MetasResumoMensalStatusBadge from "./MetasResumoMensalStatusBadge";

const format = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format;
const columns = ["Mês","Cancelamentos","Meta configurada","Meta em O.S.","Realizado","Saldo final","% entregue","Status"];

export default function MetasResumoMensalHistoricoAnual({
	historico, mesSelecionado, onSelectMes, onOpenMesDetail,
}) {
	const peak = Math.max(1, ...historico.map(item => item.totalOS || 0));
	function select(item) {
		onSelectMes(item.mes);
		if (!item.vazio) onOpenMesDetail(item.mes);
	}
	return <section className="goal-year">
		<header><ChartColumn size={21}/><h2>Resumo anual · Retirada FTTH</h2><span>Retiradas entregues por mês</span></header>
		<div className="goal-bars">
			{historico.map(item => <button type="button" key={item.mes} onClick={()=>select(item)}
				aria-pressed={item.mes===mesSelecionado} title={item.mes}>
				<b>{item.vazio ? "—" : format(item.totalOS)}</b>
				<i style={{height:76*(item.totalOS || 0)/peak}}/>
				{item.mes.slice(0,3)}
			</button>)}
		</div>
		<table>
			<thead><tr>{columns.map(name=><th scope="col" key={name}>{name}</th>)}</tr></thead>
			<tbody>{historico.map(item=>{
				const {mes,vazio,saldoFinal}=item;
				return <tr key={mes} data-selected={mes===mesSelecionado} onClick={()=>select(item)}>
					<th scope="row"><button type="button" onClick={event=>{event.stopPropagation();select(item);}}>
						{mes}<ChevronRight size={14}/></button></th>
					{vazio ? <td colSpan={7}>Sem dados</td> : <>
						<td data-label={columns[1]}>{format(item.cancelamentos)}</td>
						<td data-label={columns[2]}>{item.metaModeLabel || "Meta sazonal"} {format(item.targetPercent)}%</td>
						<td data-label={columns[3]}>{format(item.meta)}</td>
						<td data-label={columns[4]}><b>{format(item.totalOS)}</b></td>
						<td data-label={columns[5]} className={saldoFinal>=0?"goal-positive":"goal-negative"}>{saldoFinal>=0 && "+"}{format(saldoFinal)}</td>
						<td data-label={columns[6]}>{format(item.deliveryPercent)}%</td>
						<td data-label={columns[7]}><MetasResumoMensalStatusBadge mes={mes} pct={item.deliveryPercent} targetPercent={item.targetPercent}/></td>
					</>}
				</tr>;
			})}</tbody>
		</table>
	</section>;
}
