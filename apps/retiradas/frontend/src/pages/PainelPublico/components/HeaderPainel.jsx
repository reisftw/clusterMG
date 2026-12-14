import { LayoutDashboard, Users, Building2, ArrowUpRight, Map, Route, CalendarDays } from "lucide-react";
import PublicNotificationsButton from "../../../components/layout/PublicNotificationsButton";
import PwaInstallButton from "../../../components/layout/PwaInstallButton";

import { ROUTES } from "../../../router/routes";
import { resolveVpsDate } from "../../../services/vpsDate";

const MESES = [
	"Janeiro",
	"Fevereiro",
	"Março",
	"Abril",
	"Maio",
	"Junho",
	"Julho",
	"Agosto",
	"Setembro",
	"Outubro",
	"Novembro",
	"Dezembro",
];


const tabs = [
 ["retiradas","Visão geral",LayoutDashboard,ROUTES.PAINEL_PUBLICO],
 ["agentes","Agentes",Users,ROUTES.PAINEL_AGENTES],
 ["cidades","Cidades",Building2,ROUTES.PAINEL_CIDADES],
 ["upgrade","Upgrades",ArrowUpRight,ROUTES.PAINEL_UPGRADE],
 ["mapa","Mapa de O.S.",Map,ROUTES.PAINEL_MAPA],
 ["match","Match O.S.",Route,ROUTES.PAINEL_MATCH],
];

function resolveActiveValue(activeTab, values = {}) {
	return values[activeTab];
}

function formatLastUpdate(rawLastUpdate) {
	if (typeof rawLastUpdate === "string" && /^\d{4}-\d{2}-\d{2}T/.test(rawLastUpdate)) {
		return resolveVpsDate(rawLastUpdate)?.toLocaleString("pt-BR") || "";
	}
	if (!rawLastUpdate || typeof rawLastUpdate !== "object") return rawLastUpdate;
	if (rawLastUpdate.texto) return rawLastUpdate.texto;

	const value = rawLastUpdate.data || rawLastUpdate.ultimaAtualizacao || null;
	if (!value) return "";
	const date = resolveVpsDate(value);
	if (!date) return "";

	return date.toLocaleDateString("pt-BR", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export default function HeaderPainel({
	month,
	onMonthChange,
	year,
	onYearChange,
	availableYears = [],
	activeTab,
	fbStatusRetiradas,
	fbStatusAgentes,
	fbStatusCidades,
	fbStatusMapa,
	fbStatusRelatorios,
	lastUpdateRetiradas,
	lastUpdateAgentes,
	lastUpdateCidades,
	lastUpdateMapa,
	lastUpdateRelatorios,
}) {
	const fbStatus = resolveActiveValue(activeTab, {
		retiradas: fbStatusRetiradas,
		agentes: fbStatusAgentes,
		cidades: fbStatusCidades,
		relatorios: fbStatusRelatorios,
		mapa: fbStatusMapa,
	});
	const lastUpdate = formatLastUpdate(
		resolveActiveValue(activeTab, {
			retiradas: lastUpdateRetiradas,
			agentes: lastUpdateAgentes,
			cidades: lastUpdateCidades,
			relatorios: lastUpdateRelatorios,
			mapa: lastUpdateMapa,
		}),
	);
	const from = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("from");
 const back = from === "terceiros" ? ROUTES.TERCEIROS : from === "terceirizados" && ROUTES.TERCEIRIZADOS;
 const suffix = back ? "?from="+from : "";
 const operational = ["mapa","match"].includes(activeTab);
 return <header className="rv-head">
 <div className="rv-top">
 <img width="104" src="/brand/revo/revo_logo_horizontal_light.svg" alt="REVO"/>
 <nav aria-label="Painel operacional">{tabs.map(([key,label,Icon,path])=>
 <a key={key} aria-current={activeTab===key?"page":undefined} href={path+suffix}><Icon size={17}/>{label}</a>)}</nav>
 <div className="rv-tools">{activeTab==="mapa" && <PublicNotificationsButton labelMode="compact"/>}<PwaInstallButton labelMode="compact"/></div>
 </div>
 <div className="rv-context">
 <strong>{tabs.find(([key])=>key===activeTab)?.[1] || "Central de relatórios"}</strong>
 {lastUpdate && <span>{lastUpdate}</span>}{fbStatus && <span>{fbStatus}</span>}
 {operational && <div className="rv-links">{back && <a href={back}>Voltar ao aplicativo</a>}<a href={ROUTES.PAINEL_RELATORIOS+suffix}>Relatórios</a><a href={ROUTES.AGENTES_MATCH_PUBLICO+suffix}>Match de agentes</a></div>}
 {onMonthChange && activeTab!=="upgrade" && !operational && <div className="rv-period"><CalendarDays size={17}/>
<select
						className="month-selector"
						value={month}
						onChange={(e) => onMonthChange(e.target.value)}
						aria-label="Mês do painel"
					>
						{MESES.map((m) => (
							<option key={m} value={m}>{m}</option>
						))}
					</select>
					<select
						className="month-selector"
						value={year}
						onChange={(e) => onYearChange(Number(e.target.value))}
						aria-label="Ano do painel"
					>
						{[...new Set(availableYears)].sort((a, b) => b - a).map((item) => (
							<option key={item} value={item}>{item}</option>
						))}
					</select>
 </div>}
 </div></header>;
}
