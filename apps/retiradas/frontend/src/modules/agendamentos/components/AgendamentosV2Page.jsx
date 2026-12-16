import {
	CalendarClock, CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
	Clock, Copy, History, MessageCircle, Phone, Plus, RefreshCw, Search,
	AlertTriangle, PackageCheck, PackageX, Settings, Trash2, UserCheck, UserMinus, XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./AgendamentosOperacao.css";
import Spinner from "../../../components/ui/Spinner";
import { hasPermission } from "../../../constants/roles";
import { useAuthContext } from "../../../context/AuthContext";
import { AGENDAMENTO_STATUS, STATUS_STYLES, STATUS_ENVIO_REGIONAL, rotuloStatusAgendamento } from "../constants";
import {
	abrirWhatsappAgendamento, assumirTratativa, buscarAgendamentosDominio,
	buscarAgendamentosPaginados, buscarHistoricoAgendamento,
	buscarHistoricoGeralAgendamentos,
	buscarMetricasAgendamentos, buscarResumoAgendamentos,
	buscarStatusVerificacaoAgendamentos, executarVerificacaoAgendamentos,
	executarVerificacaoAnualAgendamentos,
	reagendarAgendamento, registrarContatoAgendamento, criarAgendamento,
	atualizarAgendamento, excluirAgendamento, liberarTratativa, transicionarAgendamento,
	buscarConfiguracaoRecontato, salvarConfiguracaoRecontato,
	buscarStatusDespachosBackoffice, atualizarStatusDespachoBackoffice, buscarHistoricoDespachosBackoffice,
} from "../services/agendamentosService";
import { Justificativa, RegionalRanking, Tentativas, MotivosRegionais } from "./RegionalAttempts";
import { buscarRegionais } from "../../regionais/services/regionaisService";
import { buscarAgentes } from "../../regionais/services/agentesService";
import AgendamentoModal from "./AgendamentoModal";
import { appointmentTime, formatDailyAppointmentsWhatsapp } from "./agendamentosDaily";
import {
	backofficeWhatsappUrl,
	buildBackofficeDispatchPlan,
} from "./backofficeDispatch";

const PAGE_SIZE = 20;
const todayKey = () => {
	const value = new Date();
	return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
};
const dateKey = (value) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
const formatDate = (value) => value ? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "-";
const formatDateTime = (value) => {
	const date = new Date(value);
	return value && !Number.isNaN(date.getTime()) ? date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "-";
};
const formatResponsibleName = (value) => {
	const text = String(value || "").trim();
	if (!text.includes("@")) return text || "Sem responsável";
	return text.split("@")[0].split(/[._-]+/).filter(Boolean)
		.map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`)
		.join(" ") || "Sem responsável";
};
const monthBounds = (month) => ({
	startDate: dateKey(new Date(month.getFullYear(), month.getMonth(), 1)),
	endDate: dateKey(new Date(month.getFullYear(), month.getMonth() + 1, 0)),
});
const calendarDays = (month) => {
	const start = new Date(month.getFullYear(), month.getMonth(), 1);
	start.setDate(start.getDate() - start.getDay());
	return Array.from({ length: 42 }, (_, index) => {
		const date = new Date(start); date.setDate(start.getDate() + index);
		return { date, key: dateKey(date), current: date.getMonth() === month.getMonth() };
	});
};

const DAILY_STATUS_TRANSITIONS = {
	"Aguardando dia": ["Enviado ao tecnico", "Concluido", "Aguardando recontato", "Cancelado", "Multa"],
	"Enviado ao tecnico": ["Concluido", "Entregue", "Nao recolhido", "Aguardando recontato", "Cancelado", "Multa"],
	"Nao recolhido": [STATUS_ENVIO_REGIONAL, "Concluido", "Aguardando recontato", "Cancelado", "Multa"],
	"Aguardando recontato": [STATUS_ENVIO_REGIONAL, "Aguardando cliente", "Aguardando dia", "Concluido", "Cancelado", "Multa"],
	"Aguardando cliente": [STATUS_ENVIO_REGIONAL, "Aguardando dia", "Aguardando recontato", "Cancelado", "Multa"],
};

const TERMINAL_STATUS = new Set(["Entregue", "Concluido", "Cancelado", "Multa"]);

function StatusBadge({ status }) {
	return <span className={`rounded-lg border px-2 py-1 text-[11px] font-bold ${STATUS_STYLES[status] || "border-gray-200 bg-gray-50 text-gray-600"}`}>{rotuloStatusAgendamento(status) || "Aguardando dia"}</span>;
}

function appointmentCardBorder(recontact, waitingCustomer) {
	if (recontact) return "border-orange-200";
	if (waitingCustomer) return "border-yellow-200";
	return "border-gray-100";
}

function slaPresentation(item) {
	if (item.status !== "Aguardando recontato" || !item.recontato_em) return null;
	const elapsedHours = Math.max(0, (Date.now() - new Date(item.recontato_em).getTime()) / 3600000);
	if (elapsedHours > 24) return { label: "Crítico", className: "text-red-700" };
	if (elapsedHours > 12) return { label: "Prioritário", className: "text-orange-700" };
	if (elapsedHours > 4) return { label: "Atenção", className: "text-amber-700" };
	return { label: "Dentro do prazo", className: "text-emerald-700" };
}

function MetricCard({ label, value, tone, icon: Icon, selected, onClick }) {
	const tones = {
		blue: "border-blue-200 bg-blue-50 text-blue-700",
		amber: "border-amber-200 bg-amber-50 text-amber-700",
		orange: "border-orange-200 bg-orange-50 text-orange-700",
		yellow: "border-yellow-200 bg-yellow-50 text-yellow-800",
		green: "border-emerald-200 bg-emerald-50 text-emerald-700",
	};
	return <button type="button" aria-pressed={selected} data-tone={tone} onClick={onClick} className={`min-w-0 rounded-xl border p-4 text-left transition ${tones[tone]} ${selected ? "ring-2 ring-blue-500 ring-offset-2" : "hover:-translate-y-0.5"}`}>
		<div className="flex items-center gap-3"><Icon size={20}/><div className="min-w-0"><p className="truncate text-xs font-bold uppercase">{label}</p><p className="text-2xl font-black">{Number(value || 0).toLocaleString("pt-BR")}</p></div></div>
	</button>;
}

function Overlay({ title, children, onClose, width = "max-w-2xl", layerClass = "z-50" }) {
	return <div className={`fixed inset-0 ${layerClass} flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm`}>
		<div role="dialog" aria-modal="true" aria-label={title} className={`ag-dialog max-h-[92vh] w-full ${width} overflow-y-auto rounded-2xl bg-white shadow-2xl`}>
			<div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white p-5"><h2 className="text-lg font-bold text-gray-900">{title}</h2><button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-2 text-gray-500 hover:bg-gray-100"><XCircle size={20}/></button></div>
			<div className="p-5">{children}</div>
		</div>
	</div>;
}

export default function AgendamentosV2Page() {
	const { currentUser } = useAuthContext();
	const canManage = hasPermission(currentUser, "manage_agendamentos");
	const [period, setPeriod] = useState("today");
	const [mineOnly, setMineOnly] = useState(false);
	const [status, setStatus] = useState("");
	const [technician, setTechnician] = useState("");
	const [unassignedOnly, setUnassignedOnly] = useState(false);
	const [search, setSearch] = useState("");
	const [debouncedSearch, setDebouncedSearch] = useState("");
	const [page, setPage] = useState(1);
	const [data, setData] = useState({ items: [], total: 0, totalPages: 1 });
	const [summary, setSummary] = useState({});
	const [metrics, setMetrics] = useState({});
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
	const [monthItems, setMonthItems] = useState([]);
	const [selectedDay, setSelectedDay] = useState("");
	const [modal, setModal] = useState(null);
	const [action, setAction] = useState(null);
	const [filters, setFilters] = useState({});
	function changeStatus(item, target, resend = false) {
		setError("");
		setAction({ type: "transition", item, target, resend });
	}
	const [history, setHistory] = useState([]);
	const [generalHistory, setGeneralHistory] = useState({ items: [], page: 1, totalPages: 1, total: 0 });
	const [generalHistorySearch, setGeneralHistorySearch] = useState("");
	const [saving, setSaving] = useState(false);
	const [reconciliation, setReconciliation] = useState(null);
	const [recontactSettings, setRecontactSettings] = useState(null);
	const [dispatchPlan, setDispatchPlan] = useState(null);
	const [dispatchLoading, setDispatchLoading] = useState(false);
	const [dispatchPhase, setDispatchPhase] = useState("");

	useEffect(() => { const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
	useEffect(() => setPage(1), [period, status, technician, unassignedOnly, debouncedSearch, filters, mineOnly]);

	const loadVersion = useRef(0);
	const load = useCallback(async () => {
		const version = ++loadVersion.current;
		setLoading(true); setError("");
		const update = async (request, apply) => {
			try {
				const result = await request;
				if (version === loadVersion.current) apply(result);
			} catch (requestError) {
				if (version === loadVersion.current) setError(requestError?.message || "Não foi possível atualizar os agendamentos.");
			}
		};
		await Promise.all([
			update(buscarAgendamentosPaginados({ ...(period === "all" && status === STATUS_ENVIO_REGIONAL ? filters : {}), page, limit: PAGE_SIZE, period, mine: mineOnly ? 1 : "", unassigned: !mineOnly && unassignedOnly ? 1 : "", status, technician, search: debouncedSearch }), setData),
			update(buscarResumoAgendamentos({ mine: mineOnly }), setSummary),
			update(buscarMetricasAgendamentos(), setMetrics),
			update(buscarStatusVerificacaoAgendamentos(), setReconciliation),
		]);
		if (version === loadVersion.current) setLoading(false);
	}, [page, period, unassignedOnly, status, technician, debouncedSearch, filters, mineOnly]);

	useEffect(() => { load(); }, [load]);
	useEffect(() => {
		const bounds = monthBounds(month);
		buscarAgendamentosDominio({ max: 5000, ...bounds }).then(setMonthItems).catch(() => setMonthItems([]));
	}, [month]);
	useEffect(() => {
		const timer = setInterval(load, 30000);
		return () => clearInterval(timer);
	}, [load]);

	const technicians = useMemo(() => (data.facets?.technicians || []).slice().sort((a,b) => a.localeCompare(b, "pt-BR")), [data.facets]);
	const grouped = useMemo(() => monthItems.reduce((result, item) => ({ ...result, [item.data]: [...(result[item.data] || []), item] }), {}), [monthItems]);
	const selectedItems = grouped[selectedDay] || [];
	const dailyTotals = useMemo(() => monthItems.reduce((result, item) => {
		const key = item.data; if (!key) return result;
		result[key] ||= { total: 0, completed: 0, recontacts: 0 };
		result[key].total += 1;
		if (["Entregue", "Concluido", "Multa"].includes(item.status)) result[key].completed += 1;
		if (item.status === "Aguardando recontato") result[key].recontacts += 1;
		return result;
	}, {}), [monthItems]);

	async function runAction(callback) {
		setSaving(true); setError("");
		try {
			await callback();
			setAction(null);
			await Promise.all([
				load(),
				buscarAgendamentosDominio({ max: 5000, ...monthBounds(month) }).then(setMonthItems),
			]);
		}
		catch (requestError) { setError(requestError?.message || "Não foi possível concluir a ação."); }
		finally { setSaving(false); }
	}

	async function showHistory(item) {
		setAction({ type: "history", item });
		try { setHistory(await buscarHistoricoAgendamento(item.id)); } catch { setHistory([]); }
	}

	async function showGeneralHistory(targetPage = 1) {
		setSaving(true); setError("");
		try {
			const result = await buscarHistoricoGeralAgendamentos({ page: targetPage, limit: 25, search: generalHistorySearch.trim() });
			setGeneralHistory(result);
			setAction({ type: "generalHistory" });
		} catch (requestError) { setError(requestError?.message || "Não foi possível carregar o histórico geral."); }
		finally { setSaving(false); }
	}

	async function openWhatsapp(item) {
		await runAction(async () => {
			const result = await abrirWhatsappAgendamento(item.id, {});
			window.open(result.url, "_blank", "noopener,noreferrer");
		});
	}

	async function prepareBackofficeDispatch() {
		setDispatchLoading(true);
		setDispatchPhase("Verificando ordens de retirada no HubSoft...");
		setError("");
		try {
			await executarVerificacaoAgendamentos();
			setDispatchPhase("Atualizando os agendamentos do dia...");
			const bounds = monthBounds(month);
			const [regionais, agentes, refreshed] = await Promise.all([buscarRegionais(), buscarAgentes(true), buscarAgendamentosDominio({ max: 5000, ...bounds })]);
			setMonthItems(refreshed);
			const sendable = new Set(["Aguardando dia", "Enviado ao tecnico", "Nao recolhido", "Aguardando recontato", "Aguardando cliente"]);
			const currentDayItems = refreshed.filter((item) => item.data === selectedDay && sendable.has(item.status));
			setDispatchPhase("Organizando responsáveis por regional...");
			setDispatchPlan(buildBackofficeDispatchPlan(currentDayItems, selectedDay, regionais, agentes));
		} catch (requestError) {
			setError(
				requestError?.message ||
					"Não foi possível preparar os envios aos BackOffices.",
			);
		} finally {
			setDispatchLoading(false);
			setDispatchPhase("");
		}
	}

	const activeQueue = period === "all" && status === STATUS_ENVIO_REGIONAL ? "regional" : period;
	const quickFilters = [
		["today", "Hoje"], ["upcoming", "Próximos"], ["all", "Todos"], ["regional", "Enviados à regional"],
		["recontacts", "Recontatos"], ["waiting_customer", "Aguardando cliente"], ["fines", "Multas"],
	];
	const cards = [
		["Hoje", summary.hoje, "blue", CalendarClock, "today"],
		["Pendentes", summary.pendentes, "amber", Clock, "pending"],
		["Recontatos", summary.recontatos, "orange", Phone, "recontacts"],
		["Aguardando cliente", summary.aguardando_cliente, "yellow", MessageCircle, "waiting_customer"],
		["Concluídos", Number(summary.concluidos_sem_multa || 0) + Number(summary.multas || 0), "green", CheckCircle2, "completed"],
	];

	return <div className="ag-work">
		<div className="ag-title flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div><h1><CalendarClock size={24}/>Agendamentos</h1><p>Retiradas e recontatos</p></div>
			<div className="flex flex-wrap gap-2">
				{canManage && <button type="button" title="Editar mensagem padrão de recontato" onClick={async () => { setError(""); try { setRecontactSettings(await buscarConfiguracaoRecontato()); } catch (requestError) { setError(requestError?.message || "Não foi possível carregar a mensagem padrão."); } }} className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold text-gray-700"><Settings size={16}/>Mensagem de recontato</button>}
				<button type="button" onClick={() => runAction(async () => { await executarVerificacaoAgendamentos(); })} disabled={!canManage || saving} className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-700 disabled:opacity-50"><RefreshCw size={16} className={saving ? "animate-spin" : ""}/>Verificar O.S. concluídas</button>
				{canManage && <button type="button" onClick={() => setModal({})} className="btn-primary inline-flex items-center gap-2"><Plus size={16}/>Novo agendamento</button>}
			</div>
		</div>
		<div className="ag-scope flex flex-wrap gap-2 border-b border-gray-200 pb-3">
			<button type="button" onClick={() => { setMineOnly(false); if (activeQueue !== "regional") setStatus(""); }} className={`rounded-xl px-4 py-2 text-sm font-bold ${!mineOnly ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-700"}`}>Todos os agendamentos</button>
			<button type="button" onClick={() => { setMineOnly(true); setUnassignedOnly(false); if (activeQueue !== "regional") setStatus(""); }} className={`rounded-xl px-4 py-2 text-sm font-bold ${mineOnly ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-700"}`}><UserCheck className="mr-2 inline" size={16}/>Minhas responsabilidades</button>
			<button type="button" onClick={() => showGeneralHistory(1)} className="rounded-xl bg-gray-100 px-4 py-2 text-sm font-bold text-gray-700"><History className="mr-2 inline" size={16}/>Histórico geral</button>
		</div>
		{mineOnly && <div className="flex flex-col gap-3 rounded-xl border border-blue-300 bg-blue-50 p-4 text-blue-950 sm:flex-row sm:items-center sm:justify-between">
			<div><p className="font-black">Minhas responsabilidades está ativo</p><p className="mt-1 text-sm">Você está vendo somente os agendamentos atribuídos ao seu nome. Clientes sem responsável continuam disponíveis em Todos os agendamentos.</p></div>
			<button type="button" onClick={() => setMineOnly(false)} className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white">Ver todos os agendamentos</button>
		</div>}

		<div className="ag-counters">
			{cards.map(([label,value,tone,icon,target]) => <MetricCard key={label} label={label} value={value} tone={tone} icon={icon} selected={period === target} onClick={() => { setStatus(""); setPeriod(target); }}/>) }
		</div>

		<div className="ag-layout">
		<aside className="ag-side">
			<section className="ag-calendar">
				<div className="ag-month">
					<strong><CalendarDays size={17}/>{month.toLocaleDateString("pt-BR",{month:"long",year:"numeric"})}</strong>
					<div>
						<button type="button" aria-label="Mês anterior" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft size={16}/></button>
						<button type="button" onClick={()=>setMonth(new Date())}>Hoje</button>
						<button type="button" aria-label="Próximo mês" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight size={16}/></button>
					</div>
				</div>
				<p>Calendário geral · {monthItems.length} agendamentos</p>
				<div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-gray-400">{["DOM","SEG","TER","QUA","QUI","SEX","SÁB"].map((day) => <span key={day}>{day}</span>)}</div>
				<div className="ag-days">{calendarDays(month).map((day) => {
					const count = grouped[day.key]?.length || 0;
					const follow = dailyTotals[day.key]?.recontacts || 0;
					return <button key={day.key} type="button" disabled={!count}
						aria-label={formatDate(day.key) + ": " + count + " agendamentos, " + follow + " recontatos"}
						aria-current={day.key === todayKey() ? "date" : undefined}
						data-outside={!day.current} onClick={() => setSelectedDay(day.key)}>
						{day.date.getDate()}
						{count > 0 && <b>{count}</b>}
						{follow > 0 && <i/>}
					</button>;
				})}</div>
				<footer><span>Agendamentos</span><span>Recontatos</span></footer>
			</section>
			<section className="ag-sync">
				<strong><RefreshCw size={15}/>Verificação de O.S.</strong>
				<p>Última: {formatDateTime(reconciliation?.lastAutomaticRun)}</p>
				<p>Próxima em até 30 min</p>
				<b>{summary.sla_excedido || 0} fora do SLA</b>
			</section>
			<div className="ag-kpis"><div className="rounded-xl border bg-white p-4"><p className="text-xs text-gray-500">Fila de recontato</p><p className="text-xl font-black">{summary.recontatos || 0}</p></div><div className="rounded-xl border bg-white p-4"><p className="text-xs text-gray-500">Tempo médio de recontato</p><p className="text-xl font-black">{metrics.tempo_medio_recontato_horas || 0}h</p></div><div className="rounded-xl border bg-white p-4"><p className="text-xs text-gray-500">Reagendamentos</p><p className="text-xl font-black">{metrics.reagendados || 0}</p></div></div>
			<details className="ag-daily">
				<summary>Recolhimentos por dia</summary>
				<div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">Agendados, concluídos e recontatos no mês selecionado.</p><div className="mt-4 grid gap-2 ">{Object.entries(dailyTotals).sort(([a],[b]) => b.localeCompare(a)).slice(0, 12).map(([day, totals]) => <div key={day} className="rounded-xl border bg-gray-50 p-3"><p className="text-xs font-bold">{formatDate(day)}</p><p className="mt-1 text-xs text-gray-600">{totals.total} agendados · {totals.completed} concluídos · {totals.recontacts} recontatos</p></div>)}</div></div>
			</details>
		</aside>
		<section className="ag-queue">
			<div className="ag-filters">
				<div className="ag-heading">
					<h2>{mineOnly ? "Minhas responsabilidades" : "Fila de trabalho"}</h2>
					<span>{data.total || 0} registros</span>
				</div>
			<div className="ag-periods">{quickFilters.map(([key,label]) => <button key={key} aria-pressed={activeQueue === key} type="button" onClick={() => { setFilters({}); setPeriod(key === "regional" ? "all" : key); setStatus(key === "regional" ? STATUS_ENVIO_REGIONAL : ""); }} className={`rounded-xl px-4 py-2 text-sm font-bold ${activeQueue === key ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>{label}</button>)}</div>
			{activeQueue === "regional" && <RegionalRanking rows={data.ranking || []} filters={filters} onChange={setFilters}/>}
				<div className="ag-fields">
				<label className="relative"><Search className="absolute left-3 top-3 text-gray-400" size={17}/><input aria-label="Pesquisar agendamentos" value={search} onChange={(event) => setSearch(event.target.value)} className="w-full rounded-xl border border-gray-200 py-2.5 pl-10 pr-3 text-sm" title="Cliente, código, contrato, O.S., cidade ou técnico" placeholder="Buscar cliente, O.S. ou cidade"/></label>
				<select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-xl border border-gray-200 px-3 py-2.5 text-sm"><option value="">Todos os status</option>{AGENDAMENTO_STATUS.map((item) => <option key={item} value={item}>{rotuloStatusAgendamento(item)}</option>)}</select>
				<select aria-label="Técnico" value={technician} onChange={(event) => setTechnician(event.target.value)} className="rounded-xl border border-gray-200 px-3 py-2.5 text-sm"><option value="">Todos os técnicos</option>{technicians.map((item) => <option key={item}>{item}</option>)}</select>
				{!mineOnly && <select aria-label="Responsável" value={unassignedOnly ? "unassigned" : ""} onChange={(event) => setUnassignedOnly(event.target.value === "unassigned")} className="rounded-xl border border-gray-200 px-3 py-2.5 text-sm"><option value="">Todos os responsáveis</option><option value="unassigned">Sem responsável</option></select>}
			</div>
		</div>

		{error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</div>}
		{loading ? <Spinner/> : <div className="ag-results">
			{data.items.map((item) => {
				const recontact = item.status === "Aguardando recontato";
				const waitingCustomer = item.status === "Aguardando cliente";
				const sent = item.status === "Enviado ao tecnico";
				const sla = slaPresentation(item);
				return <article key={item.id} className={`ag-entry rounded-2xl border bg-white p-4 shadow-sm ${appointmentCardBorder(recontact, waitingCustomer)}`}>
					<div className="ag-client"><div className="min-w-0"><p className="font-bold text-gray-950">{item.cliente_nome || `Cliente ${item.codigo_cliente || "-"}`}</p><p className="text-xs text-gray-500">Código {item.codigo_cliente || "-"} · O.S. {item.os || "-"} · Contrato {item.contrato || "-"}</p></div><StatusBadge status={item.status}/></div>
					<div className="ag-info"><span><b>Data:</b> {formatDate(item.data)} {item.hora || item.turno || ""}</span><span><b>Cidade:</b> {item.cidade || "-"}</span><span><b>Técnico:</b> {item.tecnico_nome || "A definir"}</span><span><b>Regional:</b> {item.regional || "Não informada"}</span><span><b>Contatos:</b> {item.tentativas_contato || 0}</span><span className={`font-bold ${sla?.className || ""}`}><b>SLA:</b> {sla?.label || formatDateTime(item.sla_limite_em)}</span></div>
					<Tentativas item={item} formatDateTime={formatDateTime} onHistory={()=>showHistory(item)} onResend={sent && canManage ? ()=>changeStatus(item, STATUS_ENVIO_REGIONAL, true) : null}/>
					{item.motivo_nao_recolhimento && <p className="mt-3 rounded-lg bg-orange-50 p-2 text-xs text-orange-800">{item.motivo_nao_recolhimento}</p>}
					<p className="mt-3 text-xs text-gray-500"><b>Responsável:</b> {formatResponsibleName(item.responsavel_nome)}{item.ultimo_contato_em ? ` · último contato ${formatDateTime(item.ultimo_contato_em)}` : ""}</p>
					<div className="ag-actions">
						{canManage && DAILY_STATUS_TRANSITIONS[item.status]?.length > 0 && <select aria-label="Alterar status" className="max-w-full rounded-lg border p-2 text-xs font-semibold" disabled={saving} value="" onChange={e=>changeStatus(item,e.target.value)}>
							<option value="" disabled>Alterar status</option>
							{DAILY_STATUS_TRANSITIONS[item.status].map(option=><option value={option} key={option}>{rotuloStatusAgendamento(option)}</option>)}
						</select>}
						{sent && canManage && <button type="button" onClick={() => changeStatus(item,"Concluido")} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white"><PackageCheck size={14}/>Recolhido</button>}
						{sent && canManage && <button type="button" onClick={() => changeStatus(item,"Aguardando recontato")} className="inline-flex items-center gap-1 rounded-lg border border-orange-300 px-3 py-2 text-xs font-bold text-orange-800"><PackageX size={14}/>Não recolhido</button>}
						{(recontact || waitingCustomer) && canManage && !item.responsavel_id && <button type="button" onClick={() => runAction(() => assumirTratativa(item.id))} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-bold"><UserCheck size={14}/>Assumir</button>}
						{(recontact || waitingCustomer) && canManage && item.responsavel_id && <button type="button" onClick={() => runAction(() => liberarTratativa(item.id, { targetId: "", targetName: "" }))} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-bold"><UserMinus size={14}/>Liberar</button>}
						{(recontact || waitingCustomer) && canManage && <button type="button" onClick={() => openWhatsapp(item)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white"><MessageCircle size={14}/>WhatsApp</button>}
						{(recontact || waitingCustomer) && canManage && <button type="button" onClick={() => setAction({ type: "contact", item })} className="rounded-lg border border-yellow-300 px-3 py-2 text-xs font-bold text-yellow-800">Confirmar contato</button>}
						{(recontact || waitingCustomer) && canManage && <button type="button" onClick={() => setAction({ type: "reschedule", item })} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white">Reagendar</button>}
						{waitingCustomer && canManage && <button type="button" onClick={() => changeStatus(item,"Cancelado")} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700">Cancelar</button>}
						{canManage && !TERMINAL_STATUS.has(item.status) && <button type="button" onClick={() => changeStatus(item,"Multa")} className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-700">Multa</button>}
						<button type="button" onClick={() => showHistory(item)} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-bold"><History size={14}/>Histórico</button>
						{canManage && <button type="button" onClick={() => setModal(item)} className="rounded-lg border px-3 py-2 text-xs font-bold">Editar</button>}
						{canManage && <button type="button" onClick={() => { if (window.confirm("Excluir este agendamento?")) void runAction(() => excluirAgendamento(item.id)); }} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700"><Trash2 size={14}/>Excluir</button>}
					</div>
				</article>;
			})}
			{!data.items.length && <div className="col-span-full rounded-2xl border border-dashed p-10 text-center text-sm text-gray-500">Nenhum agendamento encontrado.</div>}
		</div>}

		<div className="flex items-center justify-between"><p className="text-xs text-gray-500">{data.total || 0} registro(s)</p><div className="flex items-center gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-lg border p-2 disabled:opacity-30"><ChevronLeft size={16}/></button><span className="text-sm font-bold">{page} de {data.totalPages || 1}</span><button type="button" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)} className="rounded-lg border p-2 disabled:opacity-30"><ChevronRight size={16}/></button></div></div>
		</section>
		</div>


		{modal && <AgendamentoModal agendamento={modal.id ? modal : null} tecnicos={technicians} onClose={() => setModal(null)} onSalvar={async (payload) => { if (modal.id) await atualizarAgendamento(modal.id, payload); else await criarAgendamento(payload); setModal(null); await load(); }}/>} 
		{selectedDay && <Overlay width="max-w-3xl" title={`Agendamentos de ${formatDate(selectedDay)}`} onClose={() => { setSelectedDay(""); setDispatchPlan(null); }}>
			<div className="mb-4 flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 sm:flex-row sm:items-center sm:justify-between">
				<div><p className="text-sm font-bold text-emerald-950">Envio organizado por BackOffice</p><p className="mt-1 text-xs font-semibold text-emerald-800">Separe automaticamente por regional e cidade, copie a mensagem e abra o WhatsApp do responsável.</p></div>
				<button type="button" disabled={dispatchLoading} onClick={prepareBackofficeDispatch} className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"><RefreshCw size={16} className={dispatchLoading ? "animate-spin" : ""}/>{dispatchLoading ? "Verificando ordens..." : "Preparar envio"}</button>
			</div>
			{dispatchLoading ? <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4"><div className="flex items-center gap-3"><RefreshCw className="animate-spin text-blue-600" size={20}/><div><p className="font-bold text-blue-950">Conferência em andamento</p><p className="text-sm text-blue-700">{dispatchPhase}</p></div></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-blue-100"><div className="h-full w-2/3 animate-pulse rounded-full bg-blue-600"/></div></div> : null}
			<div className="ag-daily-list">{selectedItems.map((item) => {
				const transitions = DAILY_STATUS_TRANSITIONS[item.status] || [];
				return <div key={item.id} className="rounded-xl border p-3">
					<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
						<div className="min-w-0">
							<p className="font-bold text-gray-950">({item.codigo_cliente || "Sem código"}) {item.cliente_nome || "Cliente sem nome"}</p>
							<p className="mt-1 text-xs text-gray-500"><strong><Clock size={13}/>{appointmentTime(item)}</strong> · {item.regional || "Sem regional"} · {item.envios_regionais ?? 0} envio(s)</p>
							<p className="mt-1 text-xs font-semibold text-gray-700">{item.cidade || "Cidade não informada"}</p>
						</div>
						{canManage && transitions.length ? <label className="text-xs font-bold text-gray-600">
							<span className="block">Status</span>
							<select value={item.status} disabled={saving} onChange={(event) => { const nextStatus = event.target.value; if (nextStatus !== item.status) changeStatus(item, nextStatus); }} className="mt-1 block min-w-48 rounded-lg border border-gray-200 bg-white px-2 py-2 text-xs font-bold text-gray-800 disabled:opacity-50">
								<option value={item.status}>{rotuloStatusAgendamento(item.status)}</option>
								{transitions.map((statusOption) => <option key={statusOption} value={statusOption}>{rotuloStatusAgendamento(statusOption)}</option>)}
							</select>
						</label> : (
							<StatusBadge status={item.status}/>
						)}
					</div>
				</div>;
			})}</div>
		</Overlay>}
		{dispatchPlan && <BackofficeDispatchModal
			plan={dispatchPlan}
			selectedDay={selectedDay}
			onClose={() => setDispatchPlan(null)}
			onError={setError}
		/>}
		{action?.type === "transition" && <Overlay layerClass="z-[80]" title={action.resend ? "Reenvio à regional" : "Alterar status"} onClose={() => setAction(null)}>
			{action.target === STATUS_ENVIO_REGIONAL && action.item.data && action.item.data < todayKey() && (
				<p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">A data da visita já passou. Se a O.S. continuar aberta, a próxima verificação poderá devolvê-la para recontato. Para mudar a data, use Reagendar.</p>
			)}
			<Justificativa item={action.item} target={action.target} resend={action.resend} saving={saving} error={error}
				onSave={reason=>runAction(()=>transicionarAgendamento(action.item.database_id || action.item.id, {
					status:action.target, reason, resend:action.resend, version:action.item.lock_version,
				}))}/>
		</Overlay>}
		{action?.type === "history" && <Overlay title={`Histórico · ${action.item.cliente_nome || action.item.codigo_cliente}`} onClose={() => setAction(null)}><div className="space-y-3">{history.map((entry) => <div key={entry.id} className="border-l-2 border-blue-300 pl-3"><p className="text-sm font-bold">{entry.evento==="REENVIO_REGIONAL" ? "Reenvio à regional" : String(entry.evento || "Evento").replaceAll("_", " ")}</p><p>{rotuloStatusAgendamento(entry.status_anterior)} → {rotuloStatusAgendamento(entry.status_novo)}</p><p className="text-xs text-gray-500">{formatDateTime(entry.criado_em)} · {entry.usuario_nome || "Sistema"}</p>{entry.motivo && <p className="mt-1 text-sm text-gray-700">{entry.motivo.replace(/Enviado ao t[eé]cnico/g,"Enviado à regional")}</p>}</div>)}{!history.length && <p className="text-sm text-gray-500">Nenhum evento registrado.</p>}</div></Overlay>}
		{action?.type === "generalHistory" && <Overlay title="Histórico geral de movimentações" width="max-w-5xl" onClose={() => setAction(null)}>
			<div className="mb-4 flex gap-2"><input value={generalHistorySearch} onChange={(event) => setGeneralHistorySearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void showGeneralHistory(1); }} className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm" placeholder="Buscar por cliente, código, O.S., pessoa ou evento..."/><button type="button" onClick={() => showGeneralHistory(1)} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white">Buscar</button></div>
			<div className="space-y-2">{generalHistory.items.map((entry) => <article key={`${entry.origem}-${entry.id}`} className="rounded-xl border p-3"><div className="flex flex-col justify-between gap-1 sm:flex-row"><p className="font-bold text-gray-900">{entry.cliente_nome || `Cliente ${entry.codigo_cliente || "-"}`} · O.S. {entry.os || "-"}</p><span className="text-xs text-gray-500">{formatDateTime(entry.criado_em)}</span></div><p className="mt-1 text-sm text-gray-700">{String(entry.evento || "Evento").replaceAll("_", " ")}{entry.status_anterior || entry.status_novo ? ` · ${rotuloStatusAgendamento(entry.status_anterior) || "-"} → ${rotuloStatusAgendamento(entry.status_novo) || "-"}` : ""}</p><p className="mt-1 text-xs text-gray-500">Movimentado por {entry.usuario_nome || "Sistema"}{entry.motivo ? ` · ${entry.motivo.replace(/Enviado ao t[eé]cnico/g, "Enviado à regional")}` : ""}</p></article>)}{!generalHistory.items.length && <p className="py-8 text-center text-sm text-gray-500">Nenhuma movimentação encontrada.</p>}</div>
			<div className="mt-4 flex items-center justify-between"><span className="text-xs text-gray-500">{generalHistory.total || 0} movimentação(ões)</span><div className="flex items-center gap-2"><button type="button" disabled={generalHistory.page <= 1 || saving} onClick={() => showGeneralHistory(generalHistory.page - 1)} className="rounded-lg border p-2 disabled:opacity-30"><ChevronLeft size={16}/></button><b className="text-sm">{generalHistory.page} de {generalHistory.totalPages}</b><button type="button" disabled={generalHistory.page >= generalHistory.totalPages || saving} onClick={() => showGeneralHistory(generalHistory.page + 1)} className="rounded-lg border p-2 disabled:opacity-30"><ChevronRight size={16}/></button></div></div>
		</Overlay>}
		{action?.type === "contact" && <ContactModal item={action.item} saving={saving} onClose={() => setAction(null)} onConfirm={(payload) => runAction(() => registrarContatoAgendamento(action.item.id, payload))}/>} 
		{action?.type === "reschedule" && <RescheduleModal item={action.item} saving={saving} onClose={() => setAction(null)} onConfirm={(payload) => runAction(() => reagendarAgendamento(action.item.id, payload))}/>} 
		{recontactSettings && <RecontactSettingsModal
			initialMessage={recontactSettings.message}
			saving={saving}
			onClose={() => setRecontactSettings(null)}
			onRunYear={() => runAction(async () => { await executarVerificacaoAnualAgendamentos(); setRecontactSettings(null); })}
			onSave={(message) => runAction(async () => { await salvarConfiguracaoRecontato(message); setRecontactSettings(null); })}
		/>}
	</div>;
}

function BackofficeDispatchModal({ plan, selectedDay, onClose, onError }) {
	const [copied, setCopied] = useState("");
	const [statuses, setStatuses] = useState({});
	const [updating, setUpdating] = useState("");
	const [openRegionals, setOpenRegionals] = useState({});
	const [dispatchHistory, setDispatchHistory] = useState(null);
	const totalAppointments = plan.groups.reduce(
		(sum, group) => sum + group.items.length,
		0,
	);
	const regionalGroups = plan.groups.reduce((result, group) => {
		(result[group.regional] ||= []).push(group);
		return result;
	}, {});

	useEffect(() => {
		const regionals = [...new Set(plan.groups.map((group) => group.regional))];
		setOpenRegionals(Object.fromEntries(regionals.map((regional) => [regional, false])));
		buscarStatusDespachosBackoffice(plan.groups.map((group) => group.id))
			.then((response) => setStatuses(Object.fromEntries((response.items || []).map((item) => [item.dispatch_key, item]))))
			.catch(() => setStatuses({}));
	}, [plan]);

	function statusPayload(group, status) {
		return { status, date: selectedDay, regional: group.regional, area: group.areaLabel, recipientName: group.backoffice.nome || "Responsável", recipientPhone: group.backoffice.telefone || "", cities: group.cities, appointmentIds: group.items.map((item) => item.id).filter(Boolean) };
	}

	async function changeStatus(group, status) {
		setUpdating(group.id);
		try {
			const response = await atualizarStatusDespachoBackoffice(group.id, statusPayload(group, status));
			setStatuses((current) => ({ ...current, [group.id]: response.item }));
		} catch (requestError) {
			onError(requestError?.message || "Não foi possível atualizar o status do envio.");
			throw requestError;
		} finally { setUpdating(""); }
	}

	async function copyText(value, key, groups = []) {
		try {
			await navigator.clipboard.writeText(value);
		} catch {
			onError("Não foi possível copiar. Verifique a permissão da área de transferência.");
			return;
		}
		await Promise.all(groups.map((group) => changeStatus(group, "ENVIADO")));
		setCopied(key);
		window.setTimeout(() => setCopied(""), 1800);
	}

	const allMessages = plan.groups.map((group) => group.message);
	if (plan.unassigned.length) {
		allMessages.push(
			[
				"*AGENDAMENTOS SEM BACKOFFICE CADASTRADO*",
				"",
				formatDailyAppointmentsWhatsapp(
					plan.unassigned.map((entry) => entry.item),
					selectedDay,
				),
			].join("\n"),
		);
	}

	return <Overlay
		title={`Envio aos BackOffices · ${formatDate(selectedDay)}`}
		onClose={onClose}
		width="max-w-5xl"
		layerClass="z-[60]"
	>
		<div className="mb-5 grid gap-3 sm:grid-cols-3">
			<div className="rounded-xl border border-blue-100 bg-blue-50 p-3"><p className="text-xs font-bold uppercase text-blue-700">Destinatários</p><strong className="mt-1 block text-2xl text-blue-950">{plan.groups.length}</strong></div>
			<div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3"><p className="text-xs font-bold uppercase text-emerald-700">Envios preparados</p><strong className="mt-1 block text-2xl text-emerald-950">{totalAppointments}</strong></div>
			<div className={`rounded-xl border p-3 ${plan.unassigned.length ? "border-amber-200 bg-amber-50" : "border-gray-100 bg-gray-50"}`}><p className="text-xs font-bold uppercase text-gray-600">Sem cadastro</p><strong className="mt-1 block text-2xl text-gray-950">{plan.unassigned.length}</strong></div>
		</div>

		<div className="mb-5 flex flex-col justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4 sm:flex-row sm:items-center">
			<div><p className="font-bold text-gray-950">Contingência</p><p className="mt-1 text-xs font-semibold text-gray-500">Copia todas as mensagens em sequência, mantendo a separação por responsável.</p></div>
			<div className="flex flex-wrap gap-2"><button type="button" onClick={async () => setDispatchHistory(await buscarHistoricoDespachosBackoffice({ limit: 100 }))} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-bold text-gray-700"><History size={16}/>Histórico de envios</button><button type="button" disabled={!allMessages.length || Boolean(updating)} onClick={() => copyText(allMessages.join("\n\n──────────\n\n"), "all", plan.groups)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-bold text-gray-800 disabled:opacity-40"><Copy size={16}/>{copied === "all" ? "Tudo copiado e marcado" : "Copiar tudo"}</button></div>
		</div>

		<div className="space-y-4">
			{Object.entries(regionalGroups).map(([regional, groups]) => <section key={regional} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
				<button type="button" aria-expanded={Boolean(openRegionals[regional])} onClick={() => setOpenRegionals((current) => ({ ...current, [regional]: !current[regional] }))} className="flex w-full items-center justify-between gap-3 p-4 text-left"><div><h3 className="font-black text-slate-950">{regional}</h3><p className="mt-1 text-xs font-semibold text-slate-500">{groups.length} destinatário(s) · {groups.reduce((sum, group) => sum + group.items.length, 0)} item(ns) nos envios</p></div>{openRegionals[regional] ? <ChevronUp size={20}/> : <ChevronDown size={20}/>}</button>
				{openRegionals[regional] ? <div className="space-y-4 border-t p-4">{groups.map((group) => {
				const whatsapp = backofficeWhatsappUrl(group.backoffice.telefone, group.message);
				const sent = statuses[group.id]?.status === "ENVIADO";
				return <article key={group.id} className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
					<div className="flex flex-col justify-between gap-3 border-b bg-slate-50 p-4 sm:flex-row sm:items-start">
						<div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong className="text-gray-950">{group.backoffice.nome || "BackOffice sem nome"}</strong><span className={`rounded-full px-2 py-1 text-[11px] font-black ${group.area === "delivery" ? "bg-blue-100 text-blue-700" : "bg-violet-100 text-violet-700"}`}>{group.areaLabel}</span></div><p className="mt-1 text-sm font-semibold text-gray-600">{group.regional} · {group.cities.join(" · ")}</p><p className="mt-1 text-xs text-gray-500">{group.backoffice.telefone || "Telefone não cadastrado"} · {group.items.length} retirada(s)</p></div>
						<div className="flex shrink-0 flex-wrap items-center gap-2"><button type="button" disabled={updating === group.id} onClick={() => changeStatus(group, sent ? "NAO_ENVIADO" : "ENVIADO")} className={`rounded-lg px-3 py-2 text-xs font-black ${sent ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{sent ? `Enviado${statuses[group.id]?.enviado_por_nome ? ` por ${statuses[group.id].enviado_por_nome}` : ""}` : "Não enviado"}</button><button type="button" disabled={updating === group.id} onClick={() => copyText(group.message, group.id, [group])} className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-bold text-blue-700 disabled:opacity-50"><Copy size={16}/>{copied === group.id ? "Copiado e marcado" : "Copiar mensagem"}</button>{whatsapp ? <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700"><MessageCircle size={16}/>Abrir WhatsApp</a> : null}</div>
					</div>
					<pre className="whitespace-pre-wrap break-words p-4 font-sans text-sm leading-6 text-gray-700">{group.message}</pre>
				</article>;
			})}</div> : null}
			</section>)}
		</div>

		{plan.unassigned.length ? <section className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4">
			<div className="flex items-center gap-2 text-amber-900"><AlertTriangle size={18}/><h3 className="font-black">Agendamentos sem destinatário</h3></div>
			<p className="mt-1 text-xs font-semibold text-amber-800">Cadastre a regional, a cidade e o BackOffice de Delivery, Field Service ou agente autorizado para automatizar estes envios.</p>
			<div className="mt-3 space-y-2">{plan.unassigned.map(({ item, reason }) => <div key={item.id} className="rounded-lg bg-white px-3 py-2 text-sm"><strong>({item.codigo_cliente || "Sem código"}) {item.cliente_nome || "Cliente sem nome"}</strong><p className="text-xs text-gray-600">{item.cidade || "Cidade não informada"} · {reason}</p></div>)}</div>
		</section> : null}
		{dispatchHistory ? <Overlay title="Histórico geral de envios aos responsáveis" onClose={() => setDispatchHistory(null)} width="max-w-4xl" layerClass="z-[70]"><div className="space-y-2">{(dispatchHistory.items || []).map((entry) => <article key={entry.id} className="rounded-xl border p-3"><div className="flex flex-col justify-between gap-1 sm:flex-row"><strong>{entry.regional} · {entry.area} · {entry.destinatario_nome}</strong><span className="text-xs text-gray-500">{formatDateTime(entry.criado_em)}</span></div><p className="mt-1 text-sm text-gray-700">{entry.status_novo === "ENVIADO" ? "Marcado como enviado" : "Marcado como não enviado"}</p><p className="mt-1 text-xs text-gray-500">Alterado por {entry.usuario_nome || "Sistema"} · Agendamento de {formatDate(entry.data_agendamento)}</p></article>)}{!dispatchHistory.items?.length ? <p className="py-8 text-center text-sm text-gray-500">Nenhum envio registrado.</p> : null}</div></Overlay> : null}
	</Overlay>;
}

function RecontactSettingsModal({ initialMessage, saving, onClose, onSave, onRunYear }) {
	const [message, setMessage] = useState(initialMessage || "");
	const year = new Date().getFullYear();
	return <Overlay title="Configurações de recontato" onClose={onClose}><p className="mb-3 text-sm text-gray-600">Esta mensagem será aberta no WhatsApp para clientes em recontato. Variáveis disponíveis: <b>{"{{primeiro_nome}}"}</b>, <b>{"{{nome_cliente}}"}</b>, <b>{"{{data_agendamento}}"}</b> e <b>{"{{os}}"}</b>.</p><textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={12} maxLength={4000} className="w-full rounded-xl border p-3 text-sm"/><div className="mt-2 flex items-center justify-between text-xs text-gray-500"><span>A mensagem é aplicada a todos os recontatos.</span><span>{message.length}/4.000</span></div><button type="button" disabled={saving || !message.trim()} onClick={() => onSave(message.trim())} className="btn-primary mt-4 w-full">Salvar mensagem padrão</button><div className="mt-5 border-t pt-5"><p className="text-sm font-bold text-gray-900">Verificação anual</p><p className="mt-1 text-xs text-gray-500">Inicia no backend uma conferência desde 01/01/{year}. A página pode ser fechada sem interromper o processamento.</p><button type="button" disabled={saving} onClick={onRunYear} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-700 disabled:opacity-50"><RefreshCw size={16}/>Verificar desde 01/01/{year}</button></div></Overlay>;
}

function ContactModal({ item, saving, onClose, onConfirm }) {
	const [channel, setChannel] = useState("WhatsApp"); const [note, setNote] = useState("");
	return <Overlay title="Registrar contato" onClose={onClose}><p className="mb-4 text-sm text-gray-600">Registre a tentativa realizada com {item.cliente_nome || "o cliente"} e informe se houve contato confirmado.</p><label className="block text-xs font-bold">Canal<select value={channel} onChange={(e) => setChannel(e.target.value)} className="mt-1 w-full rounded-xl border p-3"><option>WhatsApp</option><option>Telefone</option><option>Outro</option></select></label><label className="mt-3 block text-xs font-bold">Motivo do contato confirmado<textarea maxLength={900} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-xl border p-3" rows={3}/></label><div className="mt-4 grid gap-2 sm:grid-cols-2"><button type="button" disabled={saving} onClick={() => onConfirm({ confirmed: false, channel, note })} className="rounded-xl border px-4 py-3 text-sm font-bold">Registrar tentativa</button><button type="button" disabled={saving || !note.trim()} onClick={() => onConfirm({ confirmed: true, channel, note })} className="btn-primary">Contato confirmado</button></div></Overlay>;
}


function RescheduleModal({ item, saving, onClose, onConfirm }) {
	const [date, setDate] = useState(""); const [time, setTime] = useState(""); const [shift, setShift] = useState("Manha"); const [reason, setReason] = useState(""); const [note, setNote] = useState("");
	return <Overlay title="Reagendar retirada" onClose={onClose}><div className="rounded-xl bg-gray-50 p-3 text-sm"><p className="font-bold">{item.cliente_nome || item.codigo_cliente}</p><p>Data anterior: {formatDate(item.data)} · Próxima tentativa: {(item.envios_regionais || 0) + 1}ª</p><p>Motivo anterior: {item.motivo_nao_recolhimento || "Não informado"}</p></div><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold">Nova data<input required type="date" min={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 w-full rounded-xl border p-3"/></label><label className="text-xs font-bold">Horário<input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="mt-1 w-full rounded-xl border p-3"/></label><label className="text-xs font-bold">Período<select value={shift} onChange={(e) => setShift(e.target.value)} className="mt-1 w-full rounded-xl border p-3"><option>Manha</option><option>Tarde</option><option>Integral</option></select></label><label className="text-xs font-bold">Motivo<select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-xl border p-3"><option value="">Selecione</option><option>Nova data solicitada pelo cliente</option><MotivosRegionais/><option>Atendimento não realizado</option><option>Imprevisto operacional</option><option>Problema de acesso ao endereço</option><option>Outros</option></select></label></div><label className="mt-3 block text-xs font-bold">Observações (obrigatórias para Outros)<textarea maxLength={900} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-xl border p-3" rows={3}/></label><button type="button" disabled={saving || !date || !reason || (reason==="Outros" && !note.trim())} onClick={() => onConfirm({ date, time, shift, reason, note })} className="btn-primary mt-4 w-full">Confirmar reagendamento</button></Overlay>;
}
