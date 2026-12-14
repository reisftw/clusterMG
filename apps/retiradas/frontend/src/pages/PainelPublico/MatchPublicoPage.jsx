import { useMemo } from "react";
import MelzFooter from "../../components/layout/MelzFooter";


import { resolveVpsDate } from "../../services/vpsDate";
import PublicPageLoading from "./components/PublicPageLoading";
import { useMatchPublico } from "./hooks/useMatchPublico";
import TabMatchOS from "./tabs/TabMatchOS";
import "./PainelPublico.css";
import "./PublicMobileFix.css";
import HeaderPainel from "./components/HeaderPainel";
import "./premium.css";

function formatData(meta) {
	const date = resolveVpsDate(meta);

	if (!date || Number.isNaN(date.getTime())) return "Nunca atualizado";

	return date.toLocaleDateString("pt-BR", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function formatarPeriodo(data) {
	if (!data) return "";
	const date = new Date(`${data}T12:00:00`);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleDateString("pt-BR");
}

export default function MatchPublicoPage() {
	const { data, ultimaAtualizacao, loading } = useMatchPublico({
		detail: true,
	});
	const dadosValidos = useMemo(() => data || null, [data]);
	return (<div className="painel-publico-page rv-board"><HeaderPainel activeTab="match"/><div className="match-update-strip">
				<span>
					Última atualização: <strong>{formatData(ultimaAtualizacao)}</strong>
				</span>
				{ultimaAtualizacao?.periodoInicio && ultimaAtualizacao?.periodoFim ? (
					<span>
						Período:{" "}
						<strong>{formatarPeriodo(ultimaAtualizacao.periodoInicio)}</strong>{" "}
						até <strong>{formatarPeriodo(ultimaAtualizacao.periodoFim)}</strong>
					</span>
				) : null}
			</div>

			{loading ? (
				<PublicPageLoading
					title="Carregando match"
					description="Estamos analisando os serviços e as retiradas próximas para montar os matches."
				/>
			) : (
				<TabMatchOS dataOverride={dadosValidos} />
			)}
			<MelzFooter className="mt-8" />
		</div>
	);
}
