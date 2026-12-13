import {
	ArrowDown,
	ArrowUp,
	CalendarCheck,
	CalendarClock,
	CircleDollarSign,
	ClipboardList,
	Minus,
	PackageCheck,
	TrendingUp,
	XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { buscarAgendamentosDominio } from "../../agendamentos/services/agendamentosService";

const KPI_CONFIG = [
	{
		key: "total",
		label: "O.S em aberto",
		helper: "Total em aberto",
		icon: ClipboardList,
		iconClass: "bg-blue-50 text-blue-600",
		trend: {
			value: "12%",
			text: "vs mês anterior",
			tone: "red",
			icon: ArrowUp,
		},
	},
	{
		key: "canceladosHoje",
		label: "Cancelados do dia",
		helper: "Clientes cancelados hoje",
		icon: XCircle,
		iconClass: "bg-red-50 text-red-600",
		trend: {
			value: "",
			text: "Atualização automática",
			tone: "neutral",
			icon: Minus,
		},
	},
	{
		key: "devolvidosEstoqueD1",
		label: "Devolvidos ao estoque",
		helper: "Equipamentos conciliados ontem",
		icon: PackageCheck,
		iconClass: "bg-emerald-50 text-emerald-600",
		trend: {
			value: "",
			text: "Conciliação do Playground",
			tone: "neutral",
			icon: Minus,
		},
	},
	{
		key: "valorRecuperadoMes",
		label: "Valores recuperados no mês",
		helper: "O.S. técnicas fechadas",
		icon: CircleDollarSign,
		iconClass: "bg-emerald-50 text-emerald-700",
		format: "currency",
		trend: { value: "", text: "Atualização automática", tone: "neutral", icon: Minus },
	},
	{
		key: "visitas",
		label: "Visitas no mês",
		helper: "Realizadas",
		icon: TrendingUp,
		iconClass: "bg-green-50 text-green-600",
		trend: {
			value: "15%",
			text: "vs mês anterior",
			tone: "green",
			icon: ArrowUp,
		},
	},
	{
		key: "feriados",
		label: "Próximos feriados",
		helper: "Nos próximos 30 dias",
		icon: CalendarCheck,
		iconClass: "bg-red-50 text-red-500",
		trend: { value: "", text: "Sem alteração", tone: "neutral", icon: Minus },
	},
	{
		key: "agendamentosMes",
		label: "Agendamentos do mês",
		helper: "Mês atual",
		icon: CalendarClock,
		iconClass: "bg-blue-50 text-blue-600",
		trend: {
			value: "",
			text: "Atualizado pela agenda",
			tone: "neutral",
			icon: Minus,
		},
	},
];

const trendClass = {
	green: "text-green-600",
	red: "text-red-500",
	neutral: "text-slate-500",
};

function getMonthKey(date = new Date()) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function getPreviousMonthKey(date = new Date()) {
	const previous = new Date(date.getFullYear(), date.getMonth() - 1, 1);
	return getMonthKey(previous);
}

function getAppointmentDateValue(item = {}) {
	return String(
		item.data ||
			item.data_agendamento ||
			item.dataAgendamento ||
			item.data_agendada ||
			item.dataAgendada ||
			item.schedule?.date ||
			item.schedule_date ||
			"",
	).trim();
}

function normalizeAppointmentDateKey(item = {}) {
	const raw = getAppointmentDateValue(item);
	if (!raw) return "";
	if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);

	const brDateRegex = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/;
	const brDate = brDateRegex.exec(raw);
	if (brDate) {
		const [, day, month, year] = brDate;
		return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
	}

	const parsed = new Date(raw);
	if (Number.isNaN(parsed.getTime())) return raw;
	return `${getMonthKey(parsed)}-${String(parsed.getDate()).padStart(2, "0")}`;
}

function countByMonth(items = [], monthKey) {
	return items.filter((item) =>
		normalizeAppointmentDateKey(item).startsWith(monthKey),
	).length;
}

function buildMonthTrend(current, previous) {
	const currentValue = Number(current || 0);
	const previousValue = Number(previous || 0);
	if (!previousValue && !currentValue) {
		return { value: "", text: "Sem alteração", tone: "neutral", icon: Minus };
	}
	if (!previousValue) {
		return {
			value: "100%",
			text: "vs mês anterior",
			tone: "green",
			icon: ArrowUp,
		};
	}
	const variation = ((currentValue - previousValue) / previousValue) * 100;
	const absVariation = Math.abs(variation);
	if (absVariation < 0.1) {
		return { value: "", text: "Sem alteração", tone: "neutral", icon: Minus };
	}
	return {
		value: `${absVariation.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`,
		text: "vs mês anterior",
		tone: variation >= 0 ? "green" : "red",
		icon: variation >= 0 ? ArrowUp : ArrowDown,
	};
}

function formatHolidayDate(dateStr) {
	if (!dateStr) return "";
	const [year, month, day] = String(dateStr).split("-").map(Number);
	if (!year || !month || !day) return "";
	return new Date(year, month - 1, day).toLocaleDateString("pt-BR", {
		day: "2-digit",
		month: "2-digit",
	});
}

function buildHolidayDetail(holidays = []) {
	const [nextHoliday] = Array.isArray(holidays) ? holidays : [];
	if (!nextHoliday) return "Sem feriados próximos";
	const name = String(nextHoliday.name || nextHoliday.nome || "Feriado").trim();
	const date = formatHolidayDate(nextHoliday.date || nextHoliday.data);
	return date ? `${name} · ${date}` : name;
}

const ModernKpiGrid = ({
	resumo,
	ordens = [],
	hiddenKeys = [],
	mapaKpisOverride = null,
}) => {
	const [agendamentos, setAgendamentos] = useState([]);
	const mesAtual = useMemo(() => getMonthKey(), []);
	const mesAnterior = useMemo(() => getPreviousMonthKey(), []);

	useEffect(() => {
		let active = true;

		const carregarAgendamentos = async () => {
			const items = await buscarAgendamentosDominio({ max: 10000 });
			if (active) setAgendamentos(items);
		};

		carregarAgendamentos().catch(() => {
			if (active) setAgendamentos([]);
		});

		return () => {
			active = false;
		};
	}, []);

	const agendamentosMesAtual = useMemo(
		() => countByMonth(agendamentos, mesAtual),
		[agendamentos, mesAtual],
	);
	const agendamentosMesAnterior = useMemo(
		() => countByMonth(agendamentos, mesAnterior),
		[agendamentos, mesAnterior],
	);

	const mapaKpis =
		mapaKpisOverride ||
		ordens.reduce(
			(acc, os) => {
				acc.total += 1;
				if (os.status === "Pendente") acc.pendente += 1;
				if (os.status === "Aguardando Agendamento") acc.aguardando += 1;
				return acc;
			},
			{ total: 0, pendente: 0, aguardando: 0 },
		);

	const agendamentosMesValue = agendamentosMesAtual;
	const agendamentosMesPrevious = agendamentosMesAnterior;
	const dynamicTrends = {
		agendamentosMes: buildMonthTrend(
			agendamentosMesValue,
			agendamentosMesPrevious,
		),
	};

	const values = {
		...mapaKpis,
		canceladosHoje: resumo?.operationalMetrics?.cancellationsToday?.total ?? 0,
		devolvidosEstoqueD1: resumo?.operationalMetrics?.returnedToStockYesterday?.total ?? 0,
		valorRecuperadoMes: resumo?.operationalMetrics?.recoveredThisMonth?.value ?? 0,
		visitas: resumo?.visitasNoMes ?? 0,
		feriados: resumo?.feriadosProximos?.length ?? 0,
		agendamentosMes: agendamentosMesValue,
	};
	const details = {
		feriados: buildHolidayDetail(resumo?.feriadosProximos),
		valorRecuperadoMes: <RecoveryMix data={resumo?.operationalMetrics?.recoveredThisMonth} />,
	};

	return (
		<section className="overview-kpis grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
			{KPI_CONFIG.filter((item) => !hiddenKeys.includes(item.key)).map(
				(item) => (
					<KpiCard
						key={item.key}
						metric={item.key}
						{...item}
						trend={dynamicTrends[item.key] || item.trend}
						value={values[item.key]}
						detail={details[item.key]}
					/>
				),
			)}
		</section>
	);
};

function RecoveryMix({ data }) {
	const groups = [["FAST", data?.fast], ["AC", data?.ac], ["AX", data?.ax]];
	const unknown = Number(data?.unclassified || 0);
	return (
		<span className="recovery-mix">
			<strong>{Number(data?.total || 0).toLocaleString("pt-BR")} equipamentos</strong>
			{groups.map(([label, count]) => (
				<span key={label}>{label}<b>{Number(count || 0).toLocaleString("pt-BR")}</b></span>
			))}
			{unknown > 0 && <small>Sem tecnologia: {unknown.toLocaleString("pt-BR")}</small>}
		</span>
	);
}

const KpiCard = ({
	metric,
	label,
	helper,
	icon: Icon,
	iconClass,
	trend,
	value,
	detail,
	format,
}) => {
	const TrendIcon = trend.icon;
	const formattedValue = format === "currency"
		? Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
		: Number(value || 0).toLocaleString("pt-BR");
	const valueSize = formattedValue.length > 15 ? "text-xl" : formattedValue.length > 11 ? "text-2xl" : "text-4xl";

	return (
		<article data-metric={metric} className="flex min-h-[172px] flex-col rounded-lg border border-slate-200 bg-white p-4 shadow-card transition-shadow hover:shadow-md">
			<div className="flex items-start gap-3">
				<div
					className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${iconClass}`}
				>
					<Icon size={22} />
				</div>
				<h3 className="min-w-0 text-sm font-bold leading-snug text-slate-800">
					{label}
				</h3>
			</div>

			<div className="mt-4">
				<p className={`overview-value ${valueSize} break-words font-black leading-tight text-slate-950`}>
					{formattedValue}
				</p>
				<p className="mt-2 text-xs font-semibold text-slate-500">{helper}</p>
				{detail ? (
					<p className="mt-1 text-xs font-extrabold leading-relaxed text-slate-700" title={typeof detail === "string" ? detail : undefined}>
						{detail}
					</p>
				) : null}
			</div>

			<div className="mt-auto border-t border-slate-200 pt-3">
				<p
					className={`flex items-center gap-1.5 text-xs font-bold ${trendClass[trend.tone]}`}
				>
					<TrendIcon size={15} />
					{trend.value && <span>{trend.value}</span>}
					<span className="font-semibold text-slate-500">{trend.text}</span>
				</p>
			</div>
		</article>
	);
};

export default ModernKpiGrid;
