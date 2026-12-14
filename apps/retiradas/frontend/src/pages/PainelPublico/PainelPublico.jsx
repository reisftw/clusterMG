import { useState } from "react";
import MelzFooter from "../../components/layout/MelzFooter";
import RetorninhoLoader from "../../components/ui/RetorninhoLoader";
import { obterMesAtual } from "../../utils/mes";
import HeaderPainel from "./components/HeaderPainel";
import { useAgentes } from "./hooks/useAgentes";
import { useCancellationCities } from "./hooks/useCancellationCities";
import { useMapaOS } from "./hooks/useMapaOS";
import { useRetiradas } from "./hooks/useRetiradas";
import TabAgentes from "./tabs/TabAgentes";
import TabCidades from "./tabs/TabCidades";
import TabMapaOS from "./tabs/TabMapaOS";
import TabRetiradas from "./tabs/TabRetiradas";
import TabUpgrade from "./tabs/TabUpgrade";
import "./PainelPublico.css";
import "./premium.css";

export default function PainelPublico({ initialTab = "retiradas" }) {
	const [month, setMonth] = useState(() => obterMesAtual() || "Janeiro");
	const [year, setYear] = useState(() => new Date().getFullYear());
	const activeTab = initialTab;

	const retiradas = useRetiradas(activeTab === "retiradas", { year });
	const agentes = useAgentes(activeTab === "agentes", { year });
	const cidades = useCancellationCities(activeTab === "cidades", year);
	const mapaOS = useMapaOS(activeTab === "mapa");

	const displayMonth = month;

	// Extraido pra achado javascript:S3358 (ternario aninhado).
	let loading = mapaOS.loading;
	if (activeTab === "retiradas") loading = retiradas.loading;
	else if (activeTab === "agentes") loading = agentes.loading;
	else if (activeTab === "cidades") loading = cidades.loading;
	else if (activeTab === "upgrade") loading = false;

	return (
		<div className="painel-publico-page rv-board">
			<HeaderPainel
				month={displayMonth}
				onMonthChange={setMonth}
				year={year}
				onYearChange={setYear}
				availableYears={[2026, new Date().getFullYear(), new Date().getFullYear() + 1]}
				activeTab={activeTab}
				fbStatusRetiradas={retiradas.fbStatus}
				fbStatusAgentes={agentes.fbStatus}
				fbStatusCidades={cidades.fbStatus}
				fbStatusMapa={mapaOS.fbStatus}
				lastUpdateRetiradas={retiradas.lastUpdate}
				lastUpdateAgentes={agentes.lastUpdate}
				lastUpdateCidades={cidades.lastUpdate}
				lastUpdateMapa={mapaOS.lastUpdate}
			/>

			{loading ? (
				<div style={{ padding: "40px 0 80px" }}>
					<RetorninhoLoader
						card
						title="Carregando dados..."
						description="O Retorninho está atualizando os indicadores do painel público."
						size="lg"
					/>
				</div>
			) : (
				<>
					{activeTab === "retiradas" && (
						<div className="painel-classico">
							<TabRetiradas
								allData={retiradas.allData}
								month={displayMonth}
								lastUpdate={retiradas.lastUpdate}
								forcaTarefa={retiradas.forcaTarefa}
								agentesData={retiradas.agentesData}
								feriadosSet={retiradas.feriadosSet}
							/>
						</div>
					)}

					{activeTab === "agentes" && (
						<div className="painel-classico">
							<TabAgentes
								allData={agentes.allData}
								month={displayMonth}
								year={year}
								lastUpdate={agentes.lastUpdate}
							/>
						</div>
					)}

					{activeTab === "mapa" && (
						<TabMapaOS
							allData={mapaOS.allData}
							month={displayMonth}
							lastUpdate={mapaOS.lastUpdate}
						/>
					)}

					{activeTab === "cidades" && (
						<TabCidades onMonthChange={setMonth}
							data={cidades.data}
							month={displayMonth}
							error={cidades.error}
							onRefresh={cidades.refresh}
						/>
					)}

					{activeTab === "upgrade" && <TabUpgrade />}
				</>
			)}
			<MelzFooter className="mt-8" />
		</div>
	);
}
