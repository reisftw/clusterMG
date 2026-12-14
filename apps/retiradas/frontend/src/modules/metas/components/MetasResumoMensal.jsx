import { useMetasResumoMensal } from "../hooks/useMetasResumoMensal";
import MetasResumoMensalHistoricoAnual from "./MetasResumoMensalHistoricoAnual";
import MetasResumoMensalKpis from "./MetasResumoMensalKpis";
import MetasResumoMensalMonthDetailModal from "./MetasResumoMensalMonthDetailModal";
import MetasResumoMensalProjecaoCard from "./MetasResumoMensalProjecaoCard";

const MetasResumoMensal = ({
	allData,
	year,
	source,
	mesSelecionado,
	onSelectMes,
	feriadosSet = new Set(),
}) => {
	const {
		dadosMesSelecionado,
		detalheMesSelecionado,
		historico,
		isMesAtual,
		kpis,
		projecao,
		setMesDetalhe,
		temMetaMesSelecionado,
	} = useMetasResumoMensal(allData, mesSelecionado, feriadosSet);

	const available = historico.filter(item => !item.vazio).map(item => item.mes);
	const position = available.indexOf(detalheMesSelecionado?.mes);
	function openMonth(month) {
		onSelectMes(month);
		setMesDetalhe(month);
	}

	return (
		<div className="goal-summary space-y-5">
			{dadosMesSelecionado && temMetaMesSelecionado ? (
				<MetasResumoMensalKpis kpis={kpis} />
			) : null}

			{isMesAtual && dadosMesSelecionado?.totalOS > 0 ? (
				<MetasResumoMensalProjecaoCard
					mes={dadosMesSelecionado.mes}
					year={year || dadosMesSelecionado.ano || dadosMesSelecionado.year || new Date().getFullYear()}
					projecao={projecao}
				/>
			) : null}

			<MetasResumoMensalHistoricoAnual
				historico={historico}
				mesSelecionado={mesSelecionado}
				onSelectMes={onSelectMes}
				onOpenMesDetail={setMesDetalhe}
			/>

			<MetasResumoMensalMonthDetailModal
				detail={detalheMesSelecionado}
				year={year}
				source={source}
				previous={available[position - 1]}
				next={available[position + 1]}
				onNavigate={openMonth}
				onClose={() => setMesDetalhe(null)}
			/>
		</div>
	);
};

export default MetasResumoMensal;
