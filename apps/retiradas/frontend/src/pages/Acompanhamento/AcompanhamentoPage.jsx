import {
	Activity,
	BellRing,
	CalendarCheck,
	Clock3,
	Eye,
	Image as ImageIcon,
	MapPin,
	Medal,
	Radio,
	Route,
	Save,
	Settings,
	Siren,
	Sparkles,
	Target,
	Trash2,
	TrendingUp,
	Trophy,
	Upload,
	Volume2,
	Wallet,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { COLLECTIONS } from "../../constants/dataCollections";
import { buscarResumoOperacionalAcompanhamento } from "../../modules/mapas/services/mapasAtualizacoesService";
import {
	AutomaticHourly,
	AutomaticProduction,
	DashboardHighlights,
	MapUpdateNotice,
	OperationalRotation,
} from "../../modules/mapas/components/OperationalPanels";
import { useAgenda } from "../../modules/agenda/hooks/useAgenda";
import { buscarAgendamentosDominio } from "../../modules/agendamentos/services/agendamentosService";
import { buscarAnalyticsPatrimonial } from "../../modules/equipamentos/services/equipamentosService";
import { useDiarioEntries } from "../../modules/diario/hooks/useDiarioEntries";
import { getCancellationPerformance } from "../../modules/dashboard/utils/metasMetrics";
import {
	buildDiarioBoardData,
	formatDateLabel as formatDiarioDateLabel,
	normalizeDiarioEntry,
} from "../../modules/diario/services/diarioService";
import { invalidateCache } from "../../services/dataCache";
import { invalidateInternalStaticDataCache } from "../../services/internalStaticDataService";
import { subscribeRealtimeTopics } from "../../services/realtimeEvents";
import { getVpsDocument, requestVpsApi } from "../../services/vpsApiClient";
import { obterIndiceMes, obterMesAtual } from "../../utils/mes";
import {
	buildMetaDiariaSchedule,
	buildMonthProjection,
} from "../../utils/metasProjection";
import { recalcularSaldoDiario } from "../../modules/metas/utils/metasSaldo";
import { buildPublicMapaSnapshot } from "../Mapa/utils/mapaUtils";
import { buildMatchOSData } from "../Mapa/utils/matchOs";
import {
	invalidateDashboardDataCache,
} from "../PainelPublico/hooks/useDashboardData";
import { useMatchPublico } from "../PainelPublico/hooks/useMatchPublico";
import { useRetiradas } from "../PainelPublico/hooks/useRetiradas";
import {
	deleteAcompanhamentoAd,
	ACOMPANHAMENTO_SOUND_MAX_ITEMS,
	loadAcompanhamentoConfig,
	saveAcompanhamentoConfig,
	uploadAcompanhamentoAd,
	uploadAcompanhamentoSound,
} from "./acompanhamentoConfigService";
import {
	APPOINTMENT_NOTICE_SOUND_MODES,
	normalizeAppointmentNoticeSound,
	playChristmasAppointmentTone,
	resolveAppointmentNoticeSound,
} from "./appointmentNoticeSound";
import { normalizeAppointmentNotice } from "./appointmentNoticeEvent";
import {
	invalidateAcompanhamentoResumoCache,
	useAcompanhamentoResumoData,
} from "./hooks/useAcompanhamentoResumoData";
import RevoDashboard from "./themes/standard-v2/RevoDashboard";
import RevoChristmasDashboard from "./themes/christmas-v2/RevoChristmasDashboard";
import "./AcompanhamentoPage.css";
import "./AcompanhamentoChristmas2026.css";

const REFRESH_INTERVAL_MS = 15 * 60 * 1000;
const BACKGROUND_REFRESH_INTERVAL_MS = 60 * 1000;
const CURSOR_IDLE_TIMEOUT_MS = 60 * 1000;
const CONFIG_STORAGE_KEY = "acompanhamento-panel-config";
const APPOINTMENT_NOTICE_SOUND_SRC = "/audio/appointment-alert.wav";
const MONTH_ORDER = [
	"Janeiro",
	"Fevereiro",
	"Marco",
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

function createAudioContext() {
	if (typeof window === "undefined") return null;
	const AudioContextClass = window.AudioContext || window.webkitAudioContext;
	return AudioContextClass ? new AudioContextClass() : null;
}

function playAppointmentFallbackTone(audioContext) {
	if (!audioContext) return false;
	try {
		if (audioContext.state === "suspended") {
			audioContext.resume().catch(() => {});
		}
		const gain = audioContext.createGain();
		gain.connect(audioContext.destination);
		gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
		gain.gain.exponentialRampToValueAtTime(
			0.28,
			audioContext.currentTime + 0.03,
		);
		gain.gain.exponentialRampToValueAtTime(
			0.0001,
			audioContext.currentTime + 0.85,
		);

		[860, 1080, 1320].forEach((frequency, index) => {
			const oscillator = audioContext.createOscillator();
			oscillator.type = "triangle";
			oscillator.frequency.value = frequency;
			oscillator.connect(gain);
			const start = audioContext.currentTime + index * 0.18;
			oscillator.start(start);
			oscillator.stop(start + 0.13);
		});
		return true;
	} catch {
		return false;
	}
}

function getMonthData(allData, month) {
	if (!allData || !month) return null;
	const normalized = String(month)
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();
	const key = Object.keys(allData).find(
		(item) =>
			String(item || "")
				.normalize("NFD")
				.replace(/[\u0300-\u036f]/g, "")
				.toLowerCase() === normalized,
	);
	return key ? allData[key] : null;
}

const DEFAULT_CONFIG = {
	sections: {
		spotlight: true,
		kpis: true,
		status: true,
		agenda: true,
		entregasDiarias: true,
		atendentes: true,
		cidades: true,
		regionais: true,
		tecnicos: true,
		entregasRegionais: true,
		match: true,
		insights: true,
	},
	customInsights: "",
	ads: {
		enabled: false,
		intervalMinutes: 3,
		durationSeconds: 15,
		images: [],
	},
	metaShowcase: {
		enabled: true,
		intervalMinutes: 30,
		durationSeconds: 12,
	},
	patrimonioShowcase: {
		enabled: true,
		intervalMinutes: 60,
		durationSeconds: 15,
	},
	appointmentNotice: {
		durationSeconds: 20,
		sound: "christmas",
		customSounds: [],
	},
	festive: {
		enabled: false,
		theme: "christmas",
		intervalSeconds: 120,
		grinchIntervalSeconds: 90,
		grinchDurationSeconds: 8,
	},
};

const GRINCH_PEEK_SIDES = ["bottom", "right", "top", "left"];
const FESTIVE_THEMES = new Set(["christmas", "easter", "september7", "halloween"]);
const REALTIME_SOURCE_LABELS = {
	mapa: "Mapa",
	match: "MATCH",
	metas: "Metas",
};

function shouldShowAcompanhamentoNotice(payload = {}) {
	return payload.notify === true || payload.notifyAcompanhamento === true;
}

function shouldShowMetasNotice() {
	return false;
}

const SECTION_LABELS = [
	["spotlight", "Destaque animado"],
	["kpis", "Cards principais"],
	["status", "Entrega da operação"],
	["agenda", "Agenda do dashboard"],
	["entregasDiarias", "Entregas por dia"],
	["atendentes", "Ranking de atendentes"],
	["cidades", "Cidades com mais O.S"],
	["regionais", "Regionais com retiradas em aberto"],
	["tecnicos", "Técnicos com agenda hoje"],
	["entregasRegionais", "Entregas por regional"],
	["match", "Match e oportunidades"],
	["insights", "Barra de avisos"],
];

const METAS_NOTICE_STORAGE_KEY = "acompanhamento:metas-notice-throttle";
const METAS_NOTICE_MIN_INTERVAL_MS = 29 * 60 * 1000;

function loadPanelConfig() {
	if (typeof window === "undefined") return DEFAULT_CONFIG;
	try {
		const stored = JSON.parse(
			window.localStorage.getItem(CONFIG_STORAGE_KEY) || "null",
		);
		return {
			...DEFAULT_CONFIG,
			...(stored || {}),
			sections: {
				...DEFAULT_CONFIG.sections,
				...(stored?.sections || {}),
			},
			ads: {
				...DEFAULT_CONFIG.ads,
				...(stored?.ads || {}),
				images: Array.isArray(stored?.ads?.images) ? stored.ads.images : [],
			},
			metaShowcase: {
				...DEFAULT_CONFIG.metaShowcase,
				...(stored?.metaShowcase || {}),
			},
			appointmentNotice: {
				...DEFAULT_CONFIG.appointmentNotice,
				...(stored?.appointmentNotice || {}),
				customSounds: Array.isArray(stored?.appointmentNotice?.customSounds)
					? stored.appointmentNotice.customSounds
					: [],
			},
			festive: {
				...DEFAULT_CONFIG.festive,
				...(stored?.festive || {}),
			},
		};
	} catch {
		return DEFAULT_CONFIG;
	}
}

function clampNumber(value, min, max, fallback) {
	const number = Number(value);
	if (!Number.isFinite(number)) return fallback;
	return Math.min(max, Math.max(min, number));
}

function editableNumber(value, fallback) {
	return value === "" ? "" : (value ?? fallback);
}

function normalizeFestiveTheme(theme) {
	return FESTIVE_THEMES.has(theme) ? theme : DEFAULT_CONFIG.festive.theme;
}

function getFestiveSelectValue(festive) {
	if (!festive?.enabled) return "default";
	return normalizeFestiveTheme(festive.theme);
}

function fileToFullHdAdImage(file) {
	return new Promise((resolve, reject) => {
		if (!file.type.startsWith("image/")) {
			reject(new Error("Arquivo invalido."));
			return;
		}

		const reader = new FileReader();
		reader.onload = () => {
			const image = new window.Image();
			image.onload = () => {
				const canvas = document.createElement("canvas");
				const width = 1920;
				const height = 1080;
				canvas.width = width;
				canvas.height = height;
				const context = canvas.getContext("2d");
				const scale = Math.max(width / image.width, height / image.height);
				const drawWidth = image.width * scale;
				const drawHeight = image.height * scale;
				const x = (width - drawWidth) / 2;
				const y = (height - drawHeight) / 2;
				context.drawImage(image, x, y, drawWidth, drawHeight);
				canvas.toBlob(
					(blob) =>
						blob
							? resolve({ blob, name: file.name })
							: reject(new Error("Nao foi possivel processar a imagem.")),
					"image/jpeg",
					0.88,
				);
			};
			image.onerror = () =>
				reject(new Error("Nao foi possivel carregar a imagem."));
			image.src = String(reader.result || "");
		};
		reader.onerror = () => reject(new Error("Nao foi possivel ler a imagem."));
		reader.readAsDataURL(file);
	});
}

function parseLocalDate(value) {
	if (!value) return null;
	const [year, month, day] = String(value).split("-").map(Number);
	if (!year || !month || !day) return null;
	const date = new Date(year, month - 1, day);
	return Number.isNaN(date.getTime()) ? null : date;
}

function formatShortDate(value) {
	const date = parseLocalDate(value);
	return date
		? date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })
		: "--";
}

function formatLongDate(value) {
	const date = parseLocalDate(value);
	return date
		? date.toLocaleDateString("pt-BR", {
				day: "2-digit",
				month: "long",
				year: "numeric",
			})
		: "-";
}

function buildAppointmentRealtimeEvent(item = {}) {
	return {
		action: "upsert",
		collectionPath: COLLECTIONS.AGENDAMENTOS,
		documentId: item.id || item.documentId || "",
		eventType: "agendamento_upsert",
		data: item,
		emittedAt: new Date().toISOString(),
	};
}

function normalizeLabel(value, fallback = "Nao informado") {
	const text = String(value || "").trim();
	return text || fallback;
}

function normalizeGroupingKey(value) {
	return String(value || "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
}

function localDateKey(date = new Date()) {
	return [
		date.getFullYear(),
		String(date.getMonth() + 1).padStart(2, "0"),
		String(date.getDate()).padStart(2, "0"),
	].join("-");
}

function addDaysDateKey(days, date = new Date()) {
	const next = new Date(date);
	next.setDate(next.getDate() + days);
	return localDateKey(next);
}

function monthDateRangeFor(date = new Date()) {
	const start = new Date(date.getFullYear(), date.getMonth(), 1);
	const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
	return {
		start: localDateKey(start),
		end: localDateKey(end),
	};
}

function monthDateRangeForName(monthName, baseDate = new Date()) {
	const monthIndex = obterIndiceMes(monthName);
	if (monthIndex < 0) return monthDateRangeFor(baseDate);
	const start = new Date(baseDate.getFullYear(), monthIndex, 1);
	const end = new Date(baseDate.getFullYear(), monthIndex + 1, 0);
	return {
		start: localDateKey(start),
		end: localDateKey(end),
	};
}

function countRealtimeBy(items, getKey, fallback = "Nao informado", limit = 8) {
	const totals = new Map();
	(Array.isArray(items) ? items : []).forEach((item) => {
		const key = normalizeLabel(getKey(item), fallback);
		totals.set(key, (totals.get(key) || 0) + 1);
	});
	return [...totals.entries()]
		.map(([label, total]) => ({ label, total }))
		.sort(
			(a, b) => b.total - a.total || a.label.localeCompare(b.label, "pt-BR"),
		)
		.slice(0, limit);
}

function buildRealtimeAttendantRanking(items = [], limit = 8) {
	const totals = new Map();
	const add = (key, label, amount = 1) => {
		if (!key || label === "Sem atendente" || amount <= 0) return;
		const current = totals.get(key) || { label, total: 0 };
		current.total += amount;
		totals.set(key, current);
	};

	(Array.isArray(items) ? items : [])
		.filter((item) => item?.status !== "Cancelado")
		.forEach((item) => {
			const originalKey =
				item.atendente_id ||
				item.criado_por_id ||
				item.agendado_por_id ||
				item.usuario_id ||
				item.atualizado_por_id ||
				item.atendente_nome ||
				item.criado_por_nome ||
				item.agendado_por_nome ||
				item.usuario_nome || item.atualizado_por_nome ||
				"";
			const originalLabel = normalizeLabel(
				item.atendente_nome ||
					item.criado_por_nome ||
					item.agendado_por_nome ||
					item.usuario_nome || item.atualizado_por_nome,
				"Sem atendente",
			);
			add(originalKey, originalLabel);

			const credits = Array.isArray(item.reagendamentos_creditos)
				? item.reagendamentos_creditos
				: [];
			credits.forEach((credit) => {
				const creditKey = credit.usuario_id || credit.usuario_nome || "";
				add(
					creditKey,
					normalizeLabel(credit.usuario_nome, "Sem atendente"),
				);
			});
			if (!credits.length && Number(item.reagendamento_numero || 0) > 0) {
				const rescheduleKey = item.atualizado_por_id || item.atualizado_por_nome || "";
				const rescheduleLabel = normalizeLabel(item.atualizado_por_nome, "Sem atendente");
				add(rescheduleKey, rescheduleLabel, Number(item.reagendamento_numero));
			}
		});

	return [...totals.values()]
		.sort(
			(a, b) => b.total - a.total || a.label.localeCompare(b.label, "pt-BR"),
		)
		.slice(0, limit);
}

function useRealtimeAcompanhamento(now, currentMonth, onLiveUpdate) {
	const [monthlyAppointments, setMonthlyAppointments] = useState(null);
	const [upcomingAppointments, setUpcomingAppointments] = useState(null);
	const monthRange = monthDateRangeForName(currentMonth, now);
	const today = localDateKey(now);
	const next7 = addDaysDateKey(7, now);

	useEffect(() => {
		let active = true;
		const load = async () => {
			const endDate =
				String(monthRange.end || "").localeCompare(String(next7 || "")) >= 0
					? monthRange.end
					: next7;
			const items = await buscarAgendamentosDominio({
				max: 5000,
				startDate: monthRange.start,
				endDate,
			});
			if (!active) return;
			setMonthlyAppointments(
				items
					.filter(
						(item) =>
							item.data >= monthRange.start && item.data <= monthRange.end,
					)
					.sort((a, b) =>
						String(a.data || "").localeCompare(String(b.data || "")),
					),
			);
			setUpcomingAppointments(
				items
					.filter((item) => item.data >= today && item.data <= next7)
					.sort((a, b) =>
						String(a.data || "").localeCompare(String(b.data || "")),
					),
			);
			onLiveUpdate?.();
		};
		load().catch(console.error);
		const timer = window.setInterval(
			() => load().catch(console.error),
			BACKGROUND_REFRESH_INTERVAL_MS,
		);
		const unsubscribeRealtime = subscribeRealtimeTopics(
			["acompanhamento"],
			() => {
				load().catch(console.error);
			},
			{ debounceMs: 250 },
		);
		return () => {
			active = false;
			window.clearInterval(timer);
			unsubscribeRealtime();
		};
	}, [monthRange.end, monthRange.start, next7, onLiveUpdate, today]);

	return useMemo(() => {
		const result = {};
		if (Array.isArray(monthlyAppointments)) {
			result.atendentes = buildRealtimeAttendantRanking(monthlyAppointments, 8);
		}
		if (Array.isArray(upcomingAppointments)) {
			const activeUpcoming = upcomingAppointments.filter(
				(item) => item.status !== "Cancelado",
			);
			const todayItems = activeUpcoming.filter((item) => item.data === today);
			result.agHojeTotal = todayItems.length;
			result.agProximosTotal = activeUpcoming.length;
			result.pctAgendamentosHoje = activeUpcoming.length
				? Math.round((todayItems.length / activeUpcoming.length) * 100)
				: 0;
			result.tecnicosHoje = countRealtimeBy(
				todayItems,
				(item) => item.tecnico_nome,
				"Sem técnico",
				5,
			);
			result.regionaisAgendamento = countRealtimeBy(
				activeUpcoming,
				(item) => item.regional,
				"Sem regional",
				8,
			);
		}
		return Object.keys(result).length ? result : null;
	}, [monthlyAppointments, today, upcomingAppointments]);
}

function sumMatchSection(section = []) {
	return section.reduce(
		(sum, item) =>
			sum +
			(item.cidades || []).reduce(
				(citySum, city) => citySum + Number(city.totalMatches || 0),
				0,
			),
		0,
	);
}

function formatTime(date = new Date()) {
	return date.toLocaleTimeString("pt-BR", {
		hour: "2-digit",
		minute: "2-digit",
	});
}

function formatNumber(value) {
	return Number(value || 0).toLocaleString("pt-BR");
}

function formatCurrency(value) {
	return new Intl.NumberFormat("pt-BR", {
		style: "currency",
		currency: "BRL",
		maximumFractionDigits: 0,
	}).format(Number(value || 0));
}

function getHorarioSortValue(horario) {
	const text = String(horario || "").trim().toLowerCase();
	const match = text.match(/^(\d{1,2})(?:h|:)?(\d{2})?/);
	if (!match) return Number.MAX_SAFE_INTEGER;
	const hour = Number(match[1]);
	const minute = Number(match[2] || 0);
	if (!Number.isFinite(hour) || hour < 0 || hour > 23) {
		return Number.MAX_SAFE_INTEGER;
	}
	return hour * 60 + minute;
}

function getDailyHorarioEntries(horarios = {}) {
	return Object.entries(horarios)
		.map(([horario, value]) => ({
			horario,
			value: Number(value || 0),
		}))
		.filter((item) => item.value > 0)
		.sort(
			(a, b) =>
				getHorarioSortValue(a.horario) - getHorarioSortValue(b.horario) ||
				a.horario.localeCompare(b.horario, "pt-BR"),
		);
}

function getMetaPace(metaMes, month, feriadosSet = null) {
	if (!metaMes) {
		return {
			status: "neutral",
			projectionPercent: 0,
			percent: 0,
			helper: "Sem meta carregada",
		};
	}

	const performance = getCancellationPerformance(metaMes);
	const percent = performance.deliveredPercent;
	const projection = buildMonthProjection(
		{
			...metaMes,
			mes: month || metaMes.mes,
		},
		feriadosSet || new Set(),
	);
	const projectionPercent =
		performance.cancelamentos > 0 && projection
			? (Number(projection.projecaoFinal || 0) / performance.cancelamentos) *
				100
			: percent;
	const hasComparison =
		performance.cancelamentos > 0 && performance.targetPercent > 0;

	return {
		status: hasComparison ? (performance.achieved ? "ok" : "low") : "neutral",
		projection,
		projectionPercent,
		percent,
		performance,
		helper: hasComparison
			? `${formatNumber(performance.total)} de ${formatNumber(
					performance.cancelamentos,
				)} cancelamentos - ${percent.toFixed(1)}% entregue - Alvo ${performance.targetPercent.toFixed(1)}% - Projecao ${projectionPercent.toFixed(1)}%`
			: `${formatNumber(performance.total)} entregas - Base de cancelamentos ou alvo indisponivel`,
	};
}

function formatRealtimeUpdateDate(value) {
	let date = null;
	if (typeof value?.toDate === "function") {
		date = value.toDate();
	} else if (value) {
		date = new Date(value);
	}
	if (!date || Number.isNaN(date.getTime())) return "";
	return date.toLocaleString("pt-BR", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function sumRankingTotals(items = []) {
	return (Array.isArray(items) ? items : []).reduce(
		(sum, item) => sum + Number(item?.total || 0),
		0,
	);
}

// Extraido pra achado javascript:S3358 (ternario aninhado) — devolve o
// primeiro candidato que for array, senao []. Usado nos varios pontos
// deste arquivo que escolhem entre rawDays/saldoDiario (ou o inverso).
function firstArray(...candidates) {
	for (const candidate of candidates) {
		if (Array.isArray(candidate)) return candidate;
	}
	return [];
}

function getLastDayWithData(metaMes) {
	const rows = firstArray(metaMes?.rawDays, metaMes?.saldoDiario);

	return rows.reduce((lastDay, row, index) => {
		const dia = Number(row?.dia || index + 1);
		return Number(row?.totalDia || 0) > 0 ? dia || lastDay : lastDay;
	}, 0);
}

function getBusinessDaysRemaining(
	monthName,
	lastDayWithData,
	now = new Date(),
) {
	const monthMap = new Map([
		["janeiro", 0],
		["fevereiro", 1],
		["marco", 2],
		["marco", 2],
		["abril", 3],
		["maio", 4],
		["junho", 5],
		["julho", 6],
		["agosto", 7],
		["setembro", 8],
		["outubro", 9],
		["novembro", 10],
		["dezembro", 11],
	]);
	const normalized = String(monthName || "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();
	const monthIndex = monthMap.get(normalized);
	if (monthIndex === undefined || monthIndex !== now.getMonth()) return 0;

	const year = now.getFullYear();
	const lastDay = new Date(year, monthIndex + 1, 0).getDate();
	let count = 0;
	for (
		let day = Math.max(now.getDate(), lastDayWithData + 1);
		day <= lastDay;
		day += 1
	) {
		const date = new Date(year, monthIndex, day);
		const weekDay = date.getDay();
		if (weekDay !== 0 && weekDay !== 6) count += 1;
	}
	return count;
}

function getRegionalPaceText(item, daysRemaining) {
	const meta = Number(item?.meta || 110);
	const total = Number(item?.total || 0);
	const faltam = Math.max(0, meta - total);
	if (faltam <= 0) return "Ritmo necessário: meta cumprida";
	const dias = daysRemaining > 0 ? daysRemaining : 1;
	return `Ritmo necessário: ${(faltam / dias).toFixed(1)} O.S/dia`;
}

function buildDailyTrend(metaMes) {
	const rows = firstArray(metaMes?.rawDays, metaMes?.saldoDiario);

	return rows
		.map((item, index) => ({
			dia: Number(item.dia || index + 1),
			total: Number(item.totalDia ?? item.total ?? 0),
		}))
		.filter((item) => item.dia > 0 && item.total > 0)
		.slice(-14);
}

function buildPreviousDeliverySummary(metaMes) {
	const rows = firstArray(metaMes?.saldoDiario, metaMes?.rawDays);
	if (!rows.length) {
		return {
			dayLabel: "Sem dados",
			items: [
				{ label: "Equipe tecnica", total: 0 },
				{ label: "Agente Aut.", total: 0 },
				{ label: "Entregue loja", total: 0 },
				{ label: "Regionais", total: 0 },
			],
		};
	}

	const row =
		[...rows]
			.reverse()
			.find((item) => Number(item?.totalDia ?? item?.total ?? 0) > 0) ||
		rows.at(-1) ||
		{};

	const day = Number(row.dia || rows.indexOf(row) + 1 || 0);
	return {
		dayLabel: day ? `Dia ${String(day).padStart(2, "0")}` : "Ultimo dia",
		items: [
			{ label: "Equipe tecnica", total: Number(row.equipe || 0) },
			{ label: "Agente Aut.", total: Number(row.agente || 0) },
			{ label: "Entregue loja", total: Number(row.loja || 0) },
			{ label: "Regionais", total: Number(row.regionais || 0) },
		],
	};
}

function formatDayLabel(day) {
	const value = Number(day || 0);
	if (!value) return "Sem data";
	return `Dia ${String(value).padStart(2, "0")}`;
}

function useClock() {
	const [now, setNow] = useState(() => new Date());

	useEffect(() => {
		const timer = window.setInterval(() => setNow(new Date()), 30 * 1000);
		return () => window.clearInterval(timer);
	}, []);

	return now;
}

function KpiTile({
	icon: Icon,
	label,
	value,
	helper,
	tone = "blue",
	className = "",
	children,
}) {
	return (
		<div
			className={`acomp-kpi acomp-kpi-${tone} ${className}`}
			data-kpi-label={label}
		>
			<div className="acomp-kpi-icon">
				<Icon size={22} />
			</div>
			<div>
				<p>{label}</p>
				<strong>{value}</strong>
				<span>{helper}</span>
			</div>
			{children}
		</div>
	);
}

function MetaShowcaseModal({ tiles, statusOverride, onClose }) {
	const displayedTiles = tiles.map((tile) => {
		if (!statusOverride) return tile;
		return {
			...tile,
			tone: statusOverride === "low" ? "meta-low" : "meta-ok",
			pace: { ...tile.pace, status: statusOverride },
			helper:
				statusOverride === "low"
					? "Teste: projecao abaixo da meta"
					: "Teste: meta em dia",
		};
	});

	return (
		<div
			className="acomp-meta-showcase-overlay"
			role="dialog"
			aria-modal="true"
		>
			<section className="acomp-meta-showcase-card">
				<div className="acomp-meta-showcase-header">
					<div>
						<span>DESEMPENHO DO MÊS</span>
						<h2>RESUMO DAS METAS</h2>
					</div>
					<button
						type="button"
						onClick={onClose}
						aria-label="Fechar resumo das metas"
					>
						<X size={22} />
					</button>
				</div>
				<div className="acomp-meta-showcase-grid">
					{displayedTiles.map((tile) => (
						<KpiTile
							key={tile.label}
							icon={Target}
							label={tile.label}
							value={tile.value}
							helper={tile.helper}
							tone={tile.tone}
							className="acomp-meta-showcase-tile"
						>
							<MetaStatusVisual status={tile.pace.status} />
						</KpiTile>
					))}
				</div>
			</section>
		</div>
	);
}

function PatrimonioShowcaseModal({ data, onClose }) {
	const periods = data?.recovery?.periods || {};
	const pending = data?.portfolioStatus?.PENDING || {};
	const pendingValue = pending.currentValue || pending.referenceValue || 0;
	const cards = [
		{ label: "Recolhido na semana", ...periods.week },
		{ label: "Recolhido no mês", ...periods.month },
		{ label: "Recolhido no ano", ...periods.year },
	];
	return (
		<div className="acomp-patrimonio-showcase-overlay" role="dialog" aria-modal="true">
			<section className="acomp-patrimonio-showcase-card">
				<div className="acomp-money-rain" aria-hidden="true">
					{Array.from({ length: 14 }, (_, index) => <span key={index}>R$</span>)}
				</div>
				<button type="button" onClick={onClose} aria-label="Fechar destaque patrimonial"><X size={22} /></button>
				<div className="acomp-patrimonio-showcase-copy">
					<span>GESTÃO PATRIMONIAL</span>
					<h2>PATRIMÔNIO PARADO EM O.S. ABERTAS</h2>
					<div className="acomp-patrimonio-pending-value">
						<small>Patrimônio parado em O.S. abertas</small>
						<strong>{formatCurrency(pendingValue)}</strong>
						<p>{formatNumber(pending.equipment)} equipamentos aguardando recuperação</p>
					</div>
					<div className="acomp-patrimonio-periods">
						{cards.map((item) => <article key={item.label}>
							<span>{item.label}</span>
							<strong>{formatCurrency(item.value)}</strong>
							<small>{formatNumber(item.quantity)} equipamento(s) devolvido(s) ao estoque</small>
						</article>)}
					</div>
				</div>
				<img className="acomp-patrimonio-showcase-mascot" src="/brand/retorninho/retorninho-patrimonio-dinheiro.png" alt="Retorninho com equipamentos e dinheiro recuperado" />
			</section>
		</div>
	);
}

function mergePatrimonioDashboardMetrics(analytics, dashboard) {
	const recovered = dashboard?.operationalMetrics?.recoveredThisMonth;
	if (!recovered) return analytics;
	return {
		...analytics,
		recovery: {
			...(analytics?.recovery || {}),
			periods: {
				...(analytics?.recovery?.periods || {}),
				month: {
					...(analytics?.recovery?.periods?.month || {}),
					value: Number(recovered.value || 0),
					quantity: Number(recovered.total || 0),
					updatedAt: recovered.updatedAt || dashboard.generatedAt || null,
				},
			},
		},
	};
}

function RealtimeUpdateModal({ notice }) {
	if (!notice) return null;
	return (
		<div className="acomp-realtime-overlay" role="dialog" aria-modal="true">
			<section className="acomp-realtime-card">
				<div className="acomp-realtime-icon">
					<Sparkles size={28} />
				</div>
				<span>Novas informacoes</span>
				<h2>ATUALIZADAS</h2>
				<p>
					{notice.message ||
						"O acompanhamento recebeu dados novos e ja foi atualizado."}
				</p>
				{Array.isArray(notice.items) && notice.items.length ? (
					<div className="acomp-realtime-summary-grid">
						{notice.items.map((item) => (
							<div className="acomp-realtime-summary-item" key={item.label}>
								<span>{item.label}</span>
								<strong>{formatNumber(item.value)}</strong>
								{item.helper ? <small>{item.helper}</small> : null}
							</div>
						))}
					</div>
				) : null}
				<div className="acomp-realtime-meta">
					<strong>{notice.sourceLabel || "Operacional"}</strong>
					{notice.updatedAt ? (
						<small>{formatRealtimeUpdateDate(notice.updatedAt)}</small>
					) : null}
				</div>
			</section>
		</div>
	);
}

function AppointmentRealtimeModal({ appointments = [] }) {
	if (!appointments.length) return null;

	const groups = appointments.reduce((acc, appointment) => {
		const key = appointment.key || "sem-data";
		if (!acc[key]) {
			acc[key] = {
				key,
				data: appointment.data,
				hora: appointment.hora,
				items: [],
			};
		}
		acc[key].items.push(appointment);
		return acc;
	}, {});

	const grouped = Object.values(groups);
	const total = appointments.length;

	return (
		<div className="acomp-appointment-overlay" role="dialog" aria-modal="true">
			<section className="acomp-appointment-card">
				<div className="acomp-appointment-head">
					<span className="acomp-appointment-icon">
						<CalendarCheck size={34} />
					</span>
					<div>
						<span>Novo agendamento</span>
						<h2>{total > 1 ? `${total} AGENDAMENTOS` : "AGENDAMENTO"}</h2>
					</div>
				</div>

				<div className="acomp-appointment-groups">
					{grouped.map((group) => (
						<div className="acomp-appointment-group" key={group.key}>
							<div className="acomp-appointment-time">
								<strong>{formatLongDate(group.data)}</strong>
								<span
									className={/^\d{2}:\d{2}$/.test(group.hora) ? "" : "is-period"}
								>
									{group.hora}
								</span>
							</div>
							<div className="acomp-appointment-list">
								{group.items.map((appointment) => (
									<article
										className="acomp-appointment-item"
										key={appointment.id}
									>
										<strong>{appointment.cliente}</strong>
										<span>
											{appointment.codigo
												? `Código/O.S: ${appointment.codigo} · `
												: ""}
											{appointment.cidade || "Cidade não informada"}
										</span>
										<small>Agendado por {appointment.agendadoPor}</small>
									</article>
								))}
							</div>
						</div>
					))}
				</div>
			</section>
		</div>
	);
}

function getMetaSourceData(monthData, source) {
	if (!monthData) return null;
	if (source === "onnet") return monthData.onnet || null;
	if (source === "consolidado") return monthData.onnetSempre || monthData;
	return monthData;
}

function normalizeMetaSourceForBalance(metaMes, month, feriadosSet) {
	if (!metaMes) return null;
	const source = {
		...metaMes,
		mes: metaMes.mes || month,
	};
	const recalculated = recalcularSaldoDiario(
		source,
		feriadosSet,
		Number(source.ano || source.year) || new Date().getFullYear(),
	);

	return {
		...source,
		saldoDiario: recalculated.saldoDiario,
		metaDiaria: recalculated.metaDiaria,
		saldoFinal: recalculated.saldoFinal,
	};
}

// Extraido pra achado javascript:S3358 (ternario aninhado).
function resolveMetaTileTone(hasMetaData, status) {
	if (hasMetaData && status === "low") return "meta-low";
	if (hasMetaData && status === "ok") return "meta-ok";
	return "purple";
}

function buildMetaTileData(metaMes, label, month, feriadosSet) {
	const pace = getMetaPace(metaMes, month, feriadosSet);
	const performance = pace.performance || getCancellationPerformance(metaMes);
	const projection = pace.projection || null;
	const saldoRows = Array.isArray(metaMes?.saldoDiario)
		? metaMes.saldoDiario
		: [];
	const monthlyBalance = Number(metaMes?.saldoFinal || 0);
	const hasMonthlyBalance = Boolean(metaMes && saldoRows.length);
	let visualStatus = pace.status;
	if (hasMonthlyBalance) {
		visualStatus = monthlyBalance >= 0 ? "ok" : "low";
	}
	const dailySchedule = metaMes
		? buildMetaDiariaSchedule({
				month: month || metaMes.mes,
				meta: metaMes.meta,
				feriadosSet,
				year: Number(metaMes.ano || metaMes.year) || new Date().getFullYear(),
			})
		: null;
	const dailyGoal = Number(dailySchedule?.metaDiariaMedia || 0);
	const currentPace = Number(projection?.ritmoAtual || 0);
	const hasValidTarget = Number(performance?.targetOS || 0) > 0;
	if (!hasValidTarget) visualStatus = "neutral";
	const balanceText = monthlyBalance.toLocaleString("pt-BR", {
		maximumFractionDigits: 0,
		signDisplay: "always",
	});

	return {
		label,
		metaMes,
		pace: {
			...pace,
			status: visualStatus,
			dailyGoal,
			currentPace,
			monthlyBalance,
		},
		value: metaMes && hasValidTarget ? `${performance.deliveredPercent.toFixed(1)}%` : "--",
		helper: metaMes && hasValidTarget
			? `Entregue ${formatNumber(performance.total)} · Alvo ${formatNumber(
					performance.targetOS,
				)} retiradas (${performance.targetPercent.toLocaleString("pt-BR", {
					maximumFractionDigits: 1,
				})}%) · Saldo ${balanceText}`
			: metaMes
				? `Entregue ${formatNumber(performance.total)} · Meta não configurada`
				: "Sem meta carregada",
		tone: hasValidTarget ? resolveMetaTileTone(metaMes, visualStatus) : "blue",
	};
}

function buildRecentDeliveries(allData, currentMonth, limit = 3) {
	const currentIndex = MONTH_ORDER.indexOf(currentMonth);
	const monthNames =
		currentIndex > 0
			? MONTH_ORDER.slice(0, currentIndex).reverse()
			: MONTH_ORDER.slice().reverse();

	return monthNames
		.map((month) => {
			const metaMes = getMetaSourceData(allData?.[month], "consolidado");
			if (!metaMes) return null;

			const performance = getCancellationPerformance(metaMes);

			return {
				month,
				total: performance.total,
				meta: performance.targetPercent,
				percent: performance.deliveredPercent,
				hit: performance.achieved,
			};
		})
		.filter(Boolean)
		.slice(0, limit);
}

function MetaStatusVisual({ status }) {
	if (status === "low") {
		return (
			<div className="acomp-meta-alert" aria-hidden="true">
				<Siren size={22} />
				<span />
			</div>
		);
	}

	if (status === "ok") {
		return (
			<img
				className="acomp-meta-retorninho"
				src="/retorninho-loader.webp"
				alt=""
				aria-hidden="true"
			/>
		);
	}

	return null;
}

function RankingList({
	title,
	icon: Icon,
	items,
	suffix = "",
	empty = "Sem dados",
	className = "",
	limit = 5,
	renderSubline = null,
	children = null,
}) {
	const max = Math.max(1, items[0]?.total || 0);

	return (
		<section className={`acomp-panel acomp-ranking ${className}`}>
			<div className="acomp-panel-title">
				<Icon size={19} />
				<h2>{title}</h2>
			</div>
			<div className="acomp-ranking-list">
				{items.length ? (
					items.slice(0, limit).map((item, index) => (
						<div className="acomp-rank-row" key={`${title}-${item.label}`}>
							<span className={`acomp-rank-pos pos-${index + 1}`}>
								{index + 1}
							</span>
							<div className="acomp-rank-main">
								<div className="acomp-rank-label">
									<span>{item.label}</span>
									<strong>
										{formatNumber(item.total)}
										{suffix}
									</strong>
								</div>
								<div className="acomp-bar-track">
									<div style={{ width: `${(item.total / max) * 100}%` }} />
								</div>
								{renderSubline ? (
									<div className="acomp-rank-subline">
										{renderSubline(item)}
									</div>
								) : null}
							</div>
						</div>
					))
				) : (
					<div className="acomp-empty">{empty}</div>
				)}
			</div>
			{children}
		</section>
	);
}

function InsightTicker({ insights }) {
	return (
		<div className="acomp-ticker">
			<div className="acomp-ticker-label">
				<Sparkles size={16} />
				Avisos
			</div>
			<div className="acomp-ticker-window">
				<div className="acomp-ticker-track">
					{[...insights, ...insights].map((item, index) => (
						<span key={`${item}-${index}`}>{item}</span>
					))}
				</div>
			</div>
		</div>
	);
}

const CONFIG_SECTION_DEFAULTS = {
	ads: DEFAULT_CONFIG.ads,
	metaShowcase: DEFAULT_CONFIG.metaShowcase,
	patrimonioShowcase: DEFAULT_CONFIG.patrimonioShowcase,
	appointmentNotice: DEFAULT_CONFIG.appointmentNotice,
	festive: DEFAULT_CONFIG.festive,
};

function patchConfigSectionState(current, section, patch) {
	return {
		...current,
		[section]: {
			...CONFIG_SECTION_DEFAULTS[section],
			...(current[section] || {}),
			...patch,
		},
	};
}

function toggleConfigSectionState(current, key) {
	return {
		...current,
		sections: {
			...current.sections,
			[key]: !current.sections[key],
		},
	};
}

function getAdsImages(config) {
	return Array.isArray(config.ads?.images) ? config.ads.images : [];
}

function ConfigSectionToggles({ sections, onToggle }) {
	return (
		<div className="acomp-config-grid">
			{SECTION_LABELS.map(([key, label]) => (
				<button
					type="button"
					key={key}
					onClick={() => onToggle(key)}
					className={`acomp-config-toggle ${sections[key] ? "is-on" : ""}`}
				>
					<Eye size={16} />
					<span>{label}</span>
					<strong>{sections[key] ? "ON" : "OFF"}</strong>
				</button>
			))}
		</div>
	);
}

function AppointmentNoticeConfig({ config, onTestSound, onUpdate }) {
	const [soundName, setSoundName] = useState("");
	const [soundError, setSoundError] = useState("");
	const [uploadingSound, setUploadingSound] = useState(false);
	const customSounds = Array.isArray(config.appointmentNotice?.customSounds)
		? config.appointmentNotice.customSounds
		: [];
	const selectedSound = normalizeAppointmentNoticeSound(
		config.appointmentNotice?.sound,
		customSounds,
	);
	const addSound = async (event) => {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file) return;
		if (customSounds.length >= ACOMPANHAMENTO_SOUND_MAX_ITEMS) {
			setSoundError("Remova um som antes de adicionar outro.");
			return;
		}
		setSoundError("");
		setUploadingSound(true);
		try {
			const sound = await uploadAcompanhamentoSound({ blob: file, name: soundName });
			onUpdate({
				customSounds: [...customSounds, sound],
				sound: `custom:${sound.id}`,
			});
			setSoundName("");
		} catch (error) {
			setSoundError(error.message || "Nao foi possivel adicionar o som.");
		} finally {
			setUploadingSound(false);
		}
	};
	const removeSound = (sound) => {
		const value = `custom:${sound.id}`;
		onUpdate({
			customSounds: customSounds.filter((item) => item.id !== sound.id),
			sound: selectedSound === value ? "christmas" : selectedSound,
		});
	};
	return (
		<section className="acomp-config-ads acomp-config-appointment-notice">
			<div className="acomp-config-ads-header">
				<div>
					<span>Tempo real</span>
					<h3>Avisos de agendamento</h3>
				</div>
			</div>

			<div className="acomp-config-time-grid">
				<label>
					Tempo na tela em segundos
					<input
						type="number"
						min="5"
						max="120"
						value={editableNumber(config.appointmentNotice?.durationSeconds, 20)}
						onChange={(event) =>
							onUpdate({ durationSeconds: event.target.value })
						}
						onBlur={(event) =>
							onUpdate({
								durationSeconds: clampNumber(event.target.value, 5, 120, 20),
							})
						}
					/>
				</label>
				<fieldset className="acomp-sound-mode">
					<legend>Som do alerta</legend>
					<div className="acomp-sound-segments">
						{APPOINTMENT_NOTICE_SOUND_MODES.map((option) => (
							<button
								type="button"
								key={option.value}
								className={selectedSound === option.value ? "is-active" : ""}
								aria-pressed={selectedSound === option.value}
								onClick={() => onUpdate({ sound: option.value })}
							>
								{option.value === "christmas" ? (
									<BellRing size={16} />
								) : (
									<Volume2 size={16} />
								)}
								{option.label}
							</button>
						))}
					</div>
				</fieldset>
			</div>
			<div className="acomp-custom-sound-form">
				<label>
					Nome do som
					<input
						type="text"
						maxLength="60"
						value={soundName}
						onChange={(event) => setSoundName(event.target.value)}
						placeholder="Ex.: Campainha da equipe"
					/>
				</label>
				<label className={`acomp-custom-sound-upload ${uploadingSound ? "is-disabled" : ""}`}>
					<Upload size={17} />
					{uploadingSound ? "Adicionando..." : "Adicionar som"}
					<input
						type="file"
						accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
						disabled={uploadingSound}
						onChange={addSound}
					/>
				</label>
			</div>
			<p className="acomp-custom-sound-requirements">
				MP3, WAV ou OGG · de 10 KB a 1 MB · ate {ACOMPANHAMENTO_SOUND_MAX_ITEMS} sons
			</p>
			{soundError ? <p className="acomp-custom-sound-error">{soundError}</p> : null}
			{customSounds.length ? (
				<div className="acomp-custom-sound-list">
					{customSounds.map((sound) => {
						const value = `custom:${sound.id}`;
						return (
							<div key={sound.id} className={selectedSound === value ? "is-active" : ""}>
								<button type="button" onClick={() => onUpdate({ sound: value })}>
									<Volume2 size={16} />
									<span>{sound.name}</span>
								</button>
								<button type="button" title="Ouvir" onClick={() => onTestSound(value)}>
									<BellRing size={15} />
								</button>
								<button type="button" title="Excluir" onClick={() => removeSound(sound)}>
									<Trash2 size={15} />
								</button>
							</div>
						);
					})}
				</div>
			) : null}
			<div className="acomp-config-help-card">
				O toque é emitido somente quando um novo agendamento chega ao painel.
			</div>
			<div className="acomp-meta-test-row">
				<button
					type="button"
					className="is-festive"
					onClick={() => onTestSound(selectedSound)}
				>
					<BellRing size={17} />
					Ouvir som
				</button>
			</div>
		</section>
	);
}

function MetaShowcaseConfig({ config, onUpdate, onTestMeta }) {
	const enabled = Boolean(config.metaShowcase?.enabled);

	return (
		<section className="acomp-config-ads acomp-config-meta-showcase">
			<div className="acomp-config-ads-header">
				<div>
					<span>Destaque automatico</span>
					<h3>Modal das metas</h3>
				</div>
				<button
					type="button"
					onClick={() => onUpdate({ enabled: !enabled })}
					className={`acomp-config-toggle acomp-config-ad-switch ${enabled ? "is-on" : ""}`}
				>
					<Eye size={16} />
					<span>{enabled ? "Exibicao ligada" : "Exibicao desligada"}</span>
					<strong>{enabled ? "ON" : "OFF"}</strong>
				</button>
			</div>

			<div className="acomp-config-time-grid">
				<label>
					Intervalo em minutos
					<input
						type="number"
						min="1"
						max="60"
						value={editableNumber(config.metaShowcase?.intervalMinutes, 1)}
						onChange={(event) =>
							onUpdate({ intervalMinutes: event.target.value })
						}
						onBlur={(event) =>
							onUpdate({
								intervalMinutes: clampNumber(event.target.value, 1, 60, 1),
							})
						}
					/>
				</label>
				<label>
					Tempo na tela em segundos
					<input
						type="number"
						min="5"
						max="120"
						value={editableNumber(config.metaShowcase?.durationSeconds, 12)}
						onChange={(event) =>
							onUpdate({ durationSeconds: event.target.value })
						}
						onBlur={(event) =>
							onUpdate({
								durationSeconds: clampNumber(event.target.value, 5, 120, 12),
							})
						}
					/>
				</label>
			</div>

			<div className="acomp-meta-test-row">
				<button type="button" className="is-alert" onClick={() => onTestMeta("low")}>
					<Siren size={17} />
					Testar sirene vermelha
				</button>
				<button type="button" className="is-ok" onClick={() => onTestMeta("ok")}>
					<Target size={17} />
					Testar meta em dia
				</button>
			</div>
		</section>
	);
}

function PatrimonioShowcaseConfig({ config, onUpdate, onTest }) {
	const enabled = Boolean(config.patrimonioShowcase?.enabled);
	return <section className="acomp-config-ads acomp-config-patrimonio-showcase">
		<div className="acomp-config-ads-header">
			<div><span>Destaque automático</span><h3>Resumo patrimonial</h3></div>
			<button type="button" onClick={() => onUpdate({ enabled: !enabled })} className={`acomp-config-toggle acomp-config-ad-switch ${enabled ? "is-on" : ""}`}>
				<Wallet size={16} /><span>{enabled ? "Exibição ligada" : "Exibição desligada"}</span><strong>{enabled ? "ON" : "OFF"}</strong>
			</button>
		</div>
		<div className="acomp-config-time-grid">
			<label>Intervalo em minutos<input type="number" min="5" max="240" value={editableNumber(config.patrimonioShowcase?.intervalMinutes, 60)} onChange={(event) => onUpdate({ intervalMinutes: event.target.value })} onBlur={(event) => onUpdate({ intervalMinutes: clampNumber(event.target.value, 5, 240, 60) })} /></label>
			<label>Tempo na tela em segundos<input type="number" min="5" max="120" value={editableNumber(config.patrimonioShowcase?.durationSeconds, 15)} onChange={(event) => onUpdate({ durationSeconds: event.target.value })} onBlur={(event) => onUpdate({ durationSeconds: clampNumber(event.target.value, 5, 120, 15) })} /></label>
		</div>
		<div className="acomp-meta-test-row"><button type="button" className="is-ok" onClick={onTest}><Wallet size={17} />Testar resumo patrimonial</button></div>
	</section>;
}

function AdsConfig({
	config,
	adsImages,
	imageError,
	uploading,
	onUpdate,
	onAddImages,
	onRemoveImage,
	onTestAd,
}) {
	const adsEnabled = Boolean(config.ads?.enabled);

	return (
		<section className="acomp-config-ads">
			<div className="acomp-config-ads-header">
				<div>
					<span>Anuncios da TV</span>
					<h3>Imagens em tela cheia</h3>
				</div>
				<button
					type="button"
					onClick={() => onUpdate({ enabled: !adsEnabled })}
					className={`acomp-config-toggle acomp-config-ad-switch ${adsEnabled ? "is-on" : ""}`}
				>
					<Eye size={16} />
					<span>{adsEnabled ? "Anuncios ligados" : "Anuncios desligados"}</span>
					<strong>{adsEnabled ? "ON" : "OFF"}</strong>
				</button>
			</div>

			<div className="acomp-config-time-grid">
				<label>
					Intervalo em minutos
					<input
						type="number"
						min="1"
						max="60"
						value={editableNumber(config.ads?.intervalMinutes, 3)}
						onChange={(event) =>
							onUpdate({ intervalMinutes: event.target.value })
						}
						onBlur={(event) =>
							onUpdate({
								intervalMinutes: clampNumber(event.target.value, 1, 60, 3),
							})
						}
					/>
				</label>
				<label>
					Tempo na tela em segundos
					<input
						type="number"
						min="5"
						max="120"
						value={editableNumber(config.ads?.durationSeconds, 15)}
						onChange={(event) =>
							onUpdate({ durationSeconds: event.target.value })
						}
						onBlur={(event) =>
							onUpdate({
								durationSeconds: clampNumber(event.target.value, 5, 120, 15),
							})
						}
					/>
				</label>
			</div>

			<div className="acomp-ad-upload-row">
				<label className="acomp-ad-upload">
					<ImageIcon size={18} />
					<span>{uploading ? "Enviando..." : "Adicionar imagem"}</span>
					<input
						type="file"
						accept="image/*"
						multiple
						disabled={uploading}
						onChange={onAddImages}
					/>
				</label>
				<button
					type="button"
					className="acomp-ad-test-btn"
					disabled={!adsImages.length}
					onClick={onTestAd}
				>
					<Eye size={16} />
					Testar imagem
				</button>
				<small>
					{adsImages.length} imagem(ns) salvas localmente - recomendado
					1920x1080
				</small>
			</div>

			{imageError ? <div className="acomp-config-error">{imageError}</div> : null}

			<div className="acomp-ad-images">
				{adsImages.map((image, index) => (
					<div className="acomp-ad-thumb" key={image.id || image.src}>
						<img src={image.src} alt={`Anuncio ${index + 1}`} />
						<span>{image.name || `Imagem ${index + 1}`}</span>
						<button type="button" onClick={() => onRemoveImage(index)}>
							<Trash2 size={15} />
						</button>
					</div>
				))}
			</div>
		</section>
	);
}

const FESTIVE_PREVIEW_LABELS = {
	september7: "7 de Setembro",
	christmas: "Natal",
	easter: "Páscoa",
	halloween: "Halloween",
};

function FestivePreview({ festive }) {
	const theme = getFestiveSelectValue(festive);
	const label = FESTIVE_PREVIEW_LABELS[theme] || "Padrão";

	return (
		<div className={`acomp-theme-preview is-${theme}`}>
			<div>
				<span>Prévia do tema</span>
				<strong>{label}</strong>
				<small>
					{theme === "september7"
						? "Painel com Brasil, bandeira, azul, verde e amarelo."
						: theme === "halloween"
							? "Sala noturna com lua, cemitério, morcegos e Retorninho Fantasma."
						: "Selecione um tema para aplicar no acompanhamento."}
				</small>
			</div>
			{theme === "september7" ? (
				<img src="/themes/september7/retorninho-selecao.webp" alt="" aria-hidden="true" />
			) : theme === "halloween" ? (
				<img src="/themes/halloween/mascot/retorninho-fantasma-brincalhao-20261019.png" alt="" aria-hidden="true" />
			) : null}
		</div>
	);
}

function FestiveConfig({ config, onUpdate, onTestFestive, onTestGrinch }) {
	const enabled = Boolean(config.festive?.enabled);

	const updateTheme = (theme) => {
		if (theme === "default") {
			onUpdate({ enabled: false });
			return;
		}
		onUpdate({ enabled: true, theme });
	};

	return (
		<section className="acomp-config-ads acomp-config-festive">
			<div className="acomp-config-ads-header">
				<div>
					<span>Datas festivas</span>
					<h3>Efeitos comemorativos</h3>
				</div>
				<button
					type="button"
					onClick={() => onUpdate({ enabled: !enabled })}
					className={`acomp-config-toggle acomp-config-ad-switch ${enabled ? "is-on" : ""}`}
				>
					<Sparkles size={16} />
					<span>{enabled ? "Efeitos ligados" : "Efeitos desligados"}</span>
					<strong>{enabled ? "ON" : "OFF"}</strong>
				</button>
			</div>

			<div className="acomp-config-time-grid acomp-config-festive-grid">
				<label>
					Tema
					<select
						value={getFestiveSelectValue(config.festive)}
						onChange={(event) => updateTheme(event.target.value)}
					>
						<option value="default">Padrão</option>
						<option value="september7">7 de Setembro</option>
						<option value="halloween">Halloween</option>
						<option value="christmas">Natal</option>
						<option value="easter">Pascoa</option>
					</select>
				</label>
				<label>
					Intervalo da animação em segundos
					<input
						type="number"
						min="10"
						max="900"
						value={editableNumber(config.festive?.intervalSeconds, 120)}
						onChange={(event) =>
							onUpdate({ intervalSeconds: event.target.value })
						}
						onBlur={(event) =>
							onUpdate({
								intervalSeconds: clampNumber(event.target.value, 10, 900, 120),
							})
						}
					/>
				</label>
				<label>
					Intervalo do Grinch em segundos
					<input
						type="number"
						min="10"
						max="900"
						value={editableNumber(config.festive?.grinchIntervalSeconds, 90)}
						onChange={(event) =>
							onUpdate({ grinchIntervalSeconds: event.target.value })
						}
						onBlur={(event) =>
							onUpdate({
								grinchIntervalSeconds: clampNumber(
									event.target.value,
									10,
									900,
									90,
								),
							})
						}
					/>
				</label>
				<label>
					Tempo do Grinch na tela
					<input
						type="number"
						min="3"
						max="120"
						value={config.festive?.grinchDurationSeconds ?? 8}
						onChange={(event) =>
							onUpdate({
								grinchDurationSeconds: clampNumber(event.target.value, 3, 120, 8),
							})
						}
					/>
				</label>
			</div>

			<FestivePreview festive={config.festive} />

			<div className="acomp-meta-test-row">
				<button type="button" className="is-festive" onClick={onTestFestive}>
					<Sparkles size={17} />
					Testar animação
				</button>
				<button type="button" className="is-festive" onClick={onTestGrinch}>
					<Eye size={17} />
					Testar aparição
				</button>
			</div>
		</section>
	);
}

function ConfigPanel({
	config,
	onChange,
	onClose,
	onTestAd,
	onTestMeta,
	onTestPatrimonio,
	onTestFestive,
	onTestGrinch,
	onUploadImages,
	onRemoveImage,
	onTestAppointmentSound,
}) {
	const [imageError, setImageError] = useState("");
	const [uploading, setUploading] = useState(false);
	const adsImages = getAdsImages(config);

	const updateSection = (section) => (patch) => {
		onChange((current) => patchConfigSectionState(current, section, patch));
	};
	const toggleSection = (key) => {
		onChange((current) => toggleConfigSectionState(current, key));
	};
	const updateCustomInsights = (event) => {
		onChange((current) => ({ ...current, customInsights: event.target.value }));
	};
	const addImages = (event) => {
		const files = Array.from(event.target.files || []);
		event.target.value = "";
		if (!files.length) return;

		setImageError("");
		setUploading(true);
		Promise.all(files.map(fileToFullHdAdImage))
			.then(onUploadImages)
			.then((images) => {
				onChange((current) => {
					const existing = getAdsImages(current);
					return patchConfigSectionState(current, "ads", {
						images: [...existing, ...images],
					});
				});
			})
			.catch((error) =>
				setImageError(error.message || "Erro ao salvar imagem localmente."),
			)
			.finally(() => setUploading(false));
	};
	const removeImage = (targetIndex) => {
		const removed = config.ads?.images?.[targetIndex];
		onChange((current) =>
			patchConfigSectionState(current, "ads", {
				images: getAdsImages(current).filter((_, index) => index !== targetIndex),
			}),
		);
		onRemoveImage(removed).catch(() =>
			setImageError("A imagem saiu do painel, mas nao foi removida da nuvem."),
		);
	};
	const closeAfter = (action) => () => {
		const shouldClose = action?.();
		if (shouldClose !== false) onClose();
	};

	return (
		<div className="acomp-config-overlay">
			<section className="acomp-config-card">
				<div className="acomp-config-header">
					<div>
						<span>Central do painel</span>
						<h2>Configurar acompanhamento</h2>
					</div>
					<button type="button" onClick={onClose} className="acomp-icon-btn">
						<X size={18} />
					</button>
				</div>

				<ConfigSectionToggles sections={config.sections} onToggle={toggleSection} />

				<label className="acomp-config-label">
					Avisos personalizados
					<textarea
						value={config.customInsights}
						onChange={updateCustomInsights}
						placeholder="Digite um aviso por linha para aparecer na TV"
						rows={5}
					/>
				</label>

				<AppointmentNoticeConfig
					config={config}
					onTestSound={onTestAppointmentSound}
					onUpdate={updateSection("appointmentNotice")}
				/>
				<MetaShowcaseConfig
					config={config}
					onUpdate={updateSection("metaShowcase")}
					onTestMeta={onTestMeta}
				/>
				<PatrimonioShowcaseConfig
					config={config}
					onUpdate={updateSection("patrimonioShowcase")}
					onTest={closeAfter(onTestPatrimonio)}
				/>
				<AdsConfig
					config={config}
					adsImages={adsImages}
					imageError={imageError}
					uploading={uploading}
					onUpdate={updateSection("ads")}
					onAddImages={addImages}
					onRemoveImage={removeImage}
					onTestAd={closeAfter(onTestAd)}
				/>
				<FestiveConfig
					config={config}
					onUpdate={updateSection("festive")}
					onTestFestive={closeAfter(onTestFestive)}
					onTestGrinch={closeAfter(onTestGrinch)}
				/>

				<div className="acomp-config-actions">
					<button type="button" onClick={onClose} className="acomp-save-btn">
						<Save size={16} />
						Salvar e fechar
					</button>
				</div>
			</section>
		</div>
	);
}
function StatusPill({ status, total }) {
	return (
		<div className="acomp-status-pill">
			<span>{status}</span>
			<strong>{formatNumber(total)}</strong>
		</div>
	);
}

function RecentDeliveriesCard({ items }) {
	return (
		<section className="acomp-panel acomp-recent-deliveries-panel">
			<div className="acomp-recent-deliveries-head">
				<div>
					<h3>ÚLTIMAS ENTREGAS</h3>
				</div>
				<TrendingUp size={18} />
			</div>
			<div className="acomp-recent-deliveries-list">
				{items.length ? (
					items.map((item) => (
						<div
							className={`acomp-recent-delivery ${item.hit ? "is-hit" : "is-missed"}`}
							key={item.month}
						>
							<div>
								<strong>{item.month}</strong>
								<span>{item.hit ? "Meta batida" : "Abaixo da meta"}</span>
							</div>
							<div className="acomp-recent-delivery-value">
								<strong>{formatNumber(item.total)}</strong>
								<span>
									{item.meta > 0 ? `${item.percent.toFixed(1)}%` : "Sem meta"}
								</span>
							</div>
							<div className="acomp-recent-delivery-track" aria-hidden="true">
								<span style={{ width: `${Math.min(100, Math.max(4, item.percent || 0))}%` }} />
							</div>
						</div>
					))
				) : (
					<div className="acomp-recent-deliveries-empty">
						Aguardando meses anteriores
					</div>
				)}
			</div>
		</section>
	);
}

function DeliveryTrendChart({ items }) {
	const recentItems = items.slice(-7);
	const chartItems = recentItems.length ? recentItems : [{ dia: 0, total: 0 }];
	const lastItem = recentItems[recentItems.length - 1] || null;
	const cumulative = [];
	chartItems.reduce((sum, item) => {
		const next = sum + Number(item.total || 0);
		cumulative.push(next);
		return next;
	}, 0);

	const total = cumulative[cumulative.length - 1] || 0;
	const maxDay = Math.max(1, ...chartItems.map((item) => item.total));
	const maxCumulative = Math.max(1, total);
	const width = 320;
	const height = 112;
	const paddingX = 14;
	const baseY = 94;
	const plotWidth = width - paddingX * 2;
	const step =
		chartItems.length > 1 ? plotWidth / (chartItems.length - 1) : plotWidth;
	const barWidth = Math.max(7, Math.min(18, plotWidth / chartItems.length - 5));
	const points = chartItems
		.map((item, index) => {
			const x = paddingX + index * step;
			const y = baseY - (cumulative[index] / maxCumulative) * 76;
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		})
		.join(" ");

	return (
		<section className="acomp-panel acomp-delivery-panel">
			<div className="acomp-panel-title">
				<TrendingUp size={19} />
				<h2>ENTREGAS POR DIA</h2>
			</div>
			{recentItems.length ? (
				<>
					<div className="acomp-delivery-head">
						<div>
							<strong>{formatNumber(lastItem?.total || 0)}</strong>
							<small>{formatDayLabel(lastItem?.dia)}</small>
						</div>
						<span>
							Ultimos
							<small>{recentItems.length} dias</small>
						</span>
					</div>
					<svg
						className="acomp-delivery-chart"
						viewBox={`0 0 ${width} ${height}`}
						role="img"
						aria-label="Gráfico de entregas por dia"
					>
						<line x1="10" y1={baseY} x2="310" y2={baseY} />
						{chartItems.map((item, index) => {
							const x = paddingX + index * step;
							const barHeight = Math.max(5, (item.total / maxDay) * 58);
							return (
								<rect
									key={`bar-${item.dia}`}
									x={x - barWidth / 2}
									y={baseY - barHeight}
									width={barWidth}
									height={barHeight}
									rx="4"
								/>
							);
						})}
						<polyline points={points} />
						{points ? (
							<circle
								cx={paddingX + (chartItems.length - 1) * step}
								cy={baseY - (total / maxCumulative) * 76}
								r="4.5"
							/>
						) : null}
					</svg>
					<div className="acomp-delivery-days">
						<span>Dia {recentItems[0].dia}</span>
						<span>Dia {recentItems[recentItems.length - 1].dia}</span>
					</div>
				</>
			) : (
				<div className="acomp-empty">Sem entregas diarias</div>
			)}
		</section>
	);
}

function AgendaPanel({ eventos }) {
	return (
		<section className="acomp-panel acomp-agenda-panel">
			<div className="acomp-panel-title">
				<CalendarCheck size={19} />
				<h2>AGENDA DO DASHBOARD</h2>
			</div>
			<div className="acomp-agenda-list">
				{eventos.length ? (
					eventos.slice(0, 2).map((evento) => (
						<div
							className="acomp-agenda-item"
							key={evento.id || `${evento.atividade}-${evento.data_inicio}`}
						>
							<div>
								<strong title={evento.atividade || "Agenda sem titulo"}>
									{evento.atividade || "Agenda sem titulo"}
								</strong>
							</div>
							<small>{formatShortDate(evento.data_inicio)}</small>
						</div>
					))
				) : (
					<div className="acomp-empty">Sem agenda proxima</div>
				)}
			</div>
		</section>
	);
}

function DailyCancellationsPanel({ data }) {
	const total = Number(data?.total || 0);
	return (
		<section className="acomp-panel acomp-cancellations-panel">
			<div className="acomp-panel-title">
				<X size={19} />
				<h2>CANCELADOS DO DIA</h2>
			</div>
			<strong className="acomp-cancellations-total">{formatNumber(total)}</strong>
			<p>{total === 1 ? "cliente cancelado hoje." : "clientes cancelados hoje."}</p>
			<small>Última atualização: {data?.updatedAt ? formatRealtimeUpdateDate(data.updatedAt) : "aguardando sincronização"}</small>
		</section>
	);
}

function DailyDeliveryPanel({ data }) {
	const today = data.monthEntries.find(
		(day) => day.date === data.referenceDateKey,
	) || {
		date: data.referenceDateKey,
		horarios: {},
	};
	const horarios = getDailyHorarioEntries(today.horarios);
	const dailyTotal = Number(today.hourlyTotal || today.deliveredTotal || 0);

	return (
		<section className="acomp-panel acomp-delivery-hours-panel">
			<div className="acomp-panel-title">
				<Clock3 size={19} />
				<h2>ENTREGAS POR HORÁRIO</h2>
			</div>
			<div className="acomp-delivery-hours-date">
				{today.date
					? formatDiarioDateLabel(today.date, { weekday: true, month: true })
					: "Dia atual"}
			</div>
			<div className="acomp-delivery-hours-grid">
				{horarios.length ? (
					horarios.map((item) => (
						<div className="acomp-delivery-hour" key={item.horario}>
							<span>{item.horario}</span>
							<strong>{formatNumber(item.value)}</strong>
						</div>
					))
				) : (
					<div className="acomp-empty">Sem entregas por horário</div>
				)}
			</div>
			<div className="acomp-delivery-hours-total">
				<span>Total dos horários</span>
				<strong>{formatNumber(dailyTotal)}</strong>
			</div>
		</section>
	);
}

function WeeklyProductionPanel({ data }) {
	const currentStatus = data.currentWeek.status;
	const dailyTotal = getDailyClosedTotal(data);
	return (
		<OperationalRotation>
			<section className="acomp-panel acomp-production-panel is-daily">
				<div className="acomp-panel-title">
					<TrendingUp size={18} />
					<h2>PRODUÇÃO DO DIA</h2>
					<span>{formatDiarioDateLabel(data.referenceDateKey)}</span>
				</div>
				<strong style={{ fontSize: 36 }}>{formatNumber(dailyTotal)}</strong>
				<p>entregas realizadas hoje</p>
			</section>
			<section className="acomp-panel acomp-weekly-production-panel">
				<div className="acomp-panel-title">
					<TrendingUp size={18} />
					<h2>PRODUÇÃO SEMANAL</h2>
				</div>
				<div className={`acomp-weekly-production-main is-${currentStatus.tone}`}>
					<strong>{formatNumber(data.currentWeek.delivered)}</strong>
					<span>{currentStatus.label}</span>
				</div>
				<div className="acomp-weekly-production-scale">
					<p className="is-good">
						<b>Em dia!</b>
						<span>+600</span>
					</p>
					<p className="is-warn">
						<b>Em melhora</b>
						<span>400-600</span>
					</p>
					<p className="is-bad">
						<b>Em alerta</b>
						<span>-400</span>
					</p>
				</div>
			</section>
		</OperationalRotation>
	);
}

function FinesPanel({ data, isChristmas }) {
	const currentWeekFines = Number(data.currentWeek?.fines || 0);
	return (
		<section className="acomp-panel acomp-fines-panel">
			<div className="acomp-panel-title">
				<Siren size={18} />
				<h2>MULTAS LANÇADAS</h2>
			</div>
			<div className="acomp-fines-content">
				<strong>{formatNumber(currentWeekFines)}</strong>
				<span>na semana atual</span>
				<small>{formatNumber(data.totals.monthFines)} no mês</small>
			</div>
			{isChristmas ? (
				<img
					className="acomp-christmas-2026-fines-mascot"
					src="/themes/christmas-2026/07-retorninho-presentes.webp"
					alt=""
					aria-hidden="true"
					decoding="async"
				/>
			) : null}
		</section>
	);
}

function PatrimonioOperationsPanel({ data }) {
	if (!data) return null;
	const pending = data.portfolioStatus?.PENDING || {};
	const pendingValue = pending.currentValue || pending.referenceValue || 0;
	return <a className="acomp-panel acomp-patrimonio-panel" href="/estoque/patrimonio">
		<div className="acomp-panel-title"><Wallet size={17} /><h2>PATRIMÔNIO PENDENTE</h2></div>
		<strong>{new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(pendingValue)}</strong>
		<small>{new Intl.NumberFormat("pt-BR").format(pending.equipment || 0)} equipamento(s) aguardando recuperação</small>
	</a>;
}

function AdOverlay({ image }) {
	if (!image?.src) return null;
	return (
		<div className="acomp-ad-overlay">
			<img src={image.src} alt={image.name || "Anuncio"} />
		</div>
	);
}

// Extraidos pra achado javascript:S3358 (ternario aninhado). Mesma
// logica de antes: contagem/duracao/tamanho das particulas variam por
// tema festivo.
const FESTIVE_PARTICLE_COUNTS = { christmas: 42, september7: 34, halloween: 10 };

function getFestiveParticleDuration(theme, index) {
	if (theme === "christmas") return 8 + (index % 7);
	if (theme === "september7") return 9 + (index % 8);
	if (theme === "halloween") return 11 + (index % 6);
	return 10 + (index % 6);
}

function getFestiveParticleSize(theme, index) {
	if (theme === "christmas") return 5 + (index % 6);
	if (theme === "september7") return 18 + (index % 8);
	if (theme === "halloween") return 18 + (index % 4) * 3;
	return 14 + (index % 5);
}

function renderFestiveFlight(theme, flightKey) {
	if (theme === "christmas") {
		return (
			<img
				key={`sleigh-${flightKey}`}
				className="acomp-sleigh-flight"
				src="/retorninho-xmas-sleigh.webp"
				alt=""
			/>
		);
	}
	if (theme === "september7") {
		return (
			<img
				key={`september-${flightKey}`}
				className="acomp-september-flight"
				src="/themes/september7/retorninho-ind-v2.webp"
				alt=""
			/>
		);
	}
	if (theme === "halloween") {
		return (
			<img
				key={`halloween-${flightKey}`}
				className="acomp-halloween-flight"
				src="/themes/halloween/mascot/retorninho-fantasma-brincalhao-20261019.png"
				alt=""
			/>
		);
	}
	return <div key={`egg-${flightKey}`} className="acomp-egg-flight" />;
}

function FestiveOverlay({ config, flightKey, grinchPeek, particlesActive = true }) {
	const festive = {
		...DEFAULT_CONFIG.festive,
		...(config || {}),
	};
	const theme = normalizeFestiveTheme(festive.theme);
	const particleCount = FESTIVE_PARTICLE_COUNTS[theme] ?? 28;
	const particles = Array.from({ length: particleCount }, (_, index) => ({
		id: index,
		left: `${(index * 37) % 100}%`,
		delay: `${-((index * 0.73) % 9).toFixed(2)}s`,
		duration: `${getFestiveParticleDuration(theme, index)}s`,
		size: `${getFestiveParticleSize(theme, index)}px`,
		drift: `${((index % 9) - 4) * 10}px`,
	}));

	if (!festive.enabled) return null;

	return (
		<div className={`acomp-festive-overlay is-${theme}`} aria-hidden="true">
			{particlesActive ? (
				<div className="acomp-festive-particles">
					{particles.map((item) => (
						<span
							key={`${theme}-${item.id}`}
							style={{
								"--particle-left": item.left,
								"--particle-delay": item.delay,
								"--particle-duration": item.duration,
								"--particle-size": item.size,
								"--particle-drift": item.drift,
								"--particle-top": `${10 + ((item.id * 17) % 58)}vh`,
								"--particle-direction": item.id % 2 === 0 ? 1 : -1,
							}}
						/>
					))}
				</div>
			) : null}
			{flightKey ? renderFestiveFlight(theme, flightKey) : null}
			{theme === "christmas" && grinchPeek ? (
				<img
					key={`grinch-${grinchPeek.key}`}
					className={`acomp-grinch-peeker is-${grinchPeek.side}`}
					src="/retorninho-grinch.webp"
					alt=""
					style={{ "--grinch-duration": `${grinchPeek.durationSeconds}s` }}
				/>
			) : null}
			{theme === "halloween" && grinchPeek ? (
				<img
					key={`ghost-${grinchPeek.key}`}
					className={`acomp-halloween-ghost-peeker is-${grinchPeek.side}`}
					src="/themes/halloween/mascot/retorninho-fantasma-brincalhao-20261019.png"
					alt=""
					style={{ "--grinch-duration": `${grinchPeek.durationSeconds}s` }}
				/>
			) : null}
		</div>
	);
}

function getPublicMatchData(publicData, matchPublicoData) {
	const publicMatchOrdens = Array.isArray(publicData?.matchOS?.ordens)
		? publicData.matchOS.ordens
		: [];

	return (
		matchPublicoData ||
		(publicData?.matchOS?.result && typeof publicData.matchOS.result === "object"
			? publicData.matchOS.result
			: buildMatchOSData(publicMatchOrdens))
	);
}

function getMapaSnapshot(publicData) {
	if (publicData?.mapa?.summary) return publicData.mapa.summary;
	if (Array.isArray(publicData?.mapa?.ordens)) {
		return buildPublicMapaSnapshot(publicData.mapa.ordens);
	}
	return buildPublicMapaSnapshot([]);
}

function buildUpcomingAgendaItems(eventos, now) {
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);

	return (Array.isArray(eventos) ? eventos : [])
		.filter((evento) => {
			const end = parseLocalDate(evento.data_fim || evento.data_inicio);
			return end && end >= today;
		})
		.sort((a, b) => parseLocalDate(a.data_inicio) - parseLocalDate(b.data_inicio))
		.slice(0, 4);
}

function buildCityOsRanking(mapaSnapshot) {
	return [
		...mapaSnapshot.rankingRegionais.map((item) => ({
			label: item.cidade,
			total: item.total,
		})),
		...mapaSnapshot.rankingAgentes.map((item) => ({
			label: `${item.cidade} (Agente)`,
			total: item.total,
		})),
	]
		.sort((a, b) => b.total - a.total)
		.slice(0, 16);
}

function buildRegionalDeliveries(metaMes) {
	const grouped = new Map();

	(metaMes?.regionais || []).forEach((item) => {
		const label = normalizeLabel(item.name || item.nome || item.label, "Sem regional");
		const key = normalizeGroupingKey(label) || "sem regional";
		const current = grouped.get(key) || {
			label,
			total: 0,
			meta: 0,
		};
		current.total += Number(item.total ?? item.realizado ?? item.value ?? 0);
		current.meta += Number(item.meta || 0);
		grouped.set(key, current);
	});

	return [...grouped.values()]
		.map((item) => ({
			...item,
			meta: item.meta || 110,
		}))
		.filter((item) => item.total > 0)
		.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, "pt-BR"));
}

function buildDashboardSnapshot({
	allData,
	currentMonth,
	customInsights,
	eventos,
	feriadosSet,
	matchPublicoData,
	now,
	publicData,
	realtimeAcompanhamento,
}) {
	const acompanhamento = {
		...(publicData?.acompanhamento || {}),
		...(realtimeAcompanhamento || {}),
	};
	const mapaSnapshot = getMapaSnapshot(publicData);
	const match = getPublicMatchData(publicData, matchPublicoData);
	const metaMonthData = getMonthData(allData, currentMonth);
	const metaSempre = normalizeMetaSourceForBalance(
		getMetaSourceData(metaMonthData, "sempre"),
		currentMonth,
		feriadosSet,
	);
	const metaOnnet = normalizeMetaSourceForBalance(
		getMetaSourceData(metaMonthData, "onnet"),
		currentMonth,
		feriadosSet,
	);
	const metaMes = normalizeMetaSourceForBalance(
		getMetaSourceData(metaMonthData, "consolidado"),
		currentMonth,
		feriadosSet,
	);
	const lastDayWithData = getLastDayWithData(metaMes);
	const cidadesOS = buildCityOsRanking(mapaSnapshot);
	const atendentes = Array.isArray(acompanhamento.atendentes)
		? acompanhamento.atendentes
		: [];

	return {
		agHojeTotal: Number(acompanhamento.agHojeTotal || 0),
		agProximosTotal: Number(acompanhamento.agProximosTotal || 0),
		atendentes,
		tecnicosHoje: Array.isArray(acompanhamento.tecnicosHoje)
			? acompanhamento.tecnicosHoje
			: [],
		regionaisAgendamento: Array.isArray(acompanhamento.regionaisAgendamento)
			? acompanhamento.regionaisAgendamento
			: [],
		entregasRegionais: buildRegionalDeliveries(metaMes),
		entregasDiarias: buildDailyTrend(metaMes),
		entregasDiaAnterior: buildPreviousDeliverySummary(metaMes),
		recentDeliveries: buildRecentDeliveries(allData, currentMonth),
		eventosAgenda: buildUpcomingAgendaItems(eventos, now),
		regionalDaysRemaining: getBusinessDaysRemaining(
			currentMonth,
			lastDayWithData,
			now,
		),
		cidadesOS,
		regionaisOS: mapaSnapshot.chartRegionais
			.map((item) => ({ label: item.regional, total: item.total }))
			.slice(0, 8),
		mapaSnapshot,
		metaMes,
		metaSempre,
		metaOnnet,
		metaPace: getMetaPace(metaMes, currentMonth, feriadosSet),
		metaSempreTile: buildMetaTileData(
			metaSempre,
			"Meta Sempre",
			currentMonth,
			feriadosSet,
		),
		metaOnnetTile: buildMetaTileData(
			metaOnnet,
			"Meta Onnet",
			currentMonth,
			feriadosSet,
		),
		metaConsolidadaTile: buildMetaTileData(
			metaMes,
			"Meta do mês",
			currentMonth,
			feriadosSet,
		),
		totalMatches: Number(match?.resumo?.totalMatches || 0),
		totalMatchesRegionais: sumMatchSection(match?.regionais || []),
		totalMatchesAgentes: sumMatchSection(match?.agentes || []),
		topAtendente: atendentes[0] || null,
		topCidadeOS: cidadesOS[0] || null,
		pctAgendamentosHoje: Number(acompanhamento.pctAgendamentosHoje || 0),
		insights: String(customInsights || "")
			.split(/\r?\n/)
			.map((item) => item.trim())
			.filter(Boolean),
	};
}

function AcompanhamentoThemeStage({
	festiveTheme,
	flightKey,
	grinchPeek,
	particlesActive,
	panelConfig,
}) {
	const isChristmas = festiveTheme === "christmas";
	const isSeptember7 = festiveTheme === "september7";
	const isHalloween = festiveTheme === "halloween";

	return (
		<>
			<FestiveOverlay
				config={panelConfig.festive}
				flightKey={flightKey}
				grinchPeek={grinchPeek}
				particlesActive={particlesActive}
			/>
			<div className="acomp-bg-grid" />
			{isChristmas ? (
				<div className="acomp-xmas-stage acomp-christmas-2026-stage" aria-hidden="true">
					<img
						className="acomp-christmas-2026-garland"
						src="/themes/christmas-2026/05-guirlanda.webp"
						alt=""
						decoding="async"
					/>
					<span className="acomp-xmas-corner acomp-xmas-corner-left" />
					<span className="acomp-xmas-corner acomp-xmas-corner-right" />
					<span className="acomp-xmas-snow-floor" />
				</div>
			) : null}
			{isSeptember7 ? (
				<div className="acomp-september-stage" aria-hidden="true">
					<span className="acomp-september-wave is-green" />
					<span className="acomp-september-wave is-yellow" />
					<span className="acomp-september-watermark is-map" />
					<span className="acomp-september-watermark is-cathedral" />
					<span className="acomp-september-watermark is-monument" />
				</div>
			) : null}
			{isHalloween ? (
				<div className="acomp-halloween-stage" aria-hidden="true">
					<span className="acomp-halloween-sky" />
					<span className="acomp-halloween-stars" />
					<span className="acomp-halloween-moon" />
					<span className="acomp-halloween-castle" />
					<span className="acomp-halloween-tree is-left" />
					<span className="acomp-halloween-tree is-right" />
					<span className="acomp-halloween-graveyard" />
					<span className="acomp-halloween-pumpkins" />
					<span className="acomp-halloween-fog" />
					<img
						className="acomp-halloween-mascot"
						src="/themes/halloween/mascot/retorninho-fantasma-brincalhao-20261019.png"
						alt=""
					/>
				</div>
			) : null}
		</>
	);
}

const ACOMPANHAMENTO_HEADER_LABELS = {
	christmas: "OPERAÇÃO NATAL",
	september7: "7 DE SETEMBRO",
	halloween: "OPERAÇÃO HALLOWEEN",
};

function AcompanhamentoHeader({
	festiveTheme,
	lastRefresh,
	loading,
	now,
	onOpenConfig,
}) {
	const label =
		ACOMPANHAMENTO_HEADER_LABELS[festiveTheme] || "ACOMPANHAMENTO AO VIVO";

	return (
		<header className="acomp-header">
			<div className="acomp-brand">
				<img
					src="/brand/revo/revo_logo_horizontal_light.svg"
					alt="REVO"
					decoding="async"
				/>
				<div>
					<span>{label}</span>
					<h1>SALA DE AGENDAMENTOS</h1>
				</div>
			</div>
			<div className="acomp-live">
				<span className="acomp-live-dot" />
				<strong>{loading ? "SINCRONIZANDO" : "AO VIVO"}</strong>
				<small>
					{formatTime(now)} - atualizado {formatTime(lastRefresh)}
				</small>
				<button
					type="button"
					onClick={onOpenConfig}
					className="acomp-settings-btn"
					title="Configurar painel"
				>
					<Settings size={16} />
				</button>
			</div>
		</header>
	);
}

function AcompanhamentoKpis({ dashboard }) {
	const metaTiles = [
		["SEMPRE", dashboard.metaSempreTile],
		["ONNET", dashboard.metaOnnetTile],
		["META DO MÊS", dashboard.metaConsolidadaTile],
	];

	return (
		<section className="acomp-kpis">
			<KpiTile
				icon={CalendarCheck}
				label="HOJE"
				value={formatNumber(dashboard.agHojeTotal)}
				helper="agendamentos no dia"
				tone="orange"
			/>
			<KpiTile
				icon={Clock3}
				label="PRÓXIMOS 7 DIAS"
				value={formatNumber(dashboard.agProximosTotal)}
				helper={`${dashboard.pctAgendamentosHoje}% concentrado hoje`}
				tone="blue"
			/>
			<KpiTile
				icon={Route}
				label="MATCHES"
				value={formatNumber(dashboard.totalMatches)}
				helper="oportunidades de rota"
				tone="green"
			/>
			{metaTiles.map(([label, tile]) => (
				<KpiTile
					key={label}
					icon={Target}
					label={label}
					value={tile.value}
					helper={tile.helper}
					tone={tile.tone}
					className={label === "META DO MÊS" ? "" : "acomp-kpi-meta-source"}
				>
					<MetaStatusVisual status={tile.pace.status} />
				</KpiTile>
			))}
		</section>
	);
}

function AcompanhamentoStatusSection({ dashboard, festiveTheme }) {
	const isChristmas = festiveTheme === "christmas";
	const isSeptember7 = festiveTheme === "september7";
	const isHalloween = festiveTheme === "halloween";
	let imageSrc = "/brand/revo/retorninho-standard-v2.png";
	if (isChristmas) {
		imageSrc = "/themes/christmas-2026/06-retorninho-treno.webp";
	} else if (isSeptember7) {
		imageSrc = "/themes/september7/retorninho-selecao.webp";
	} else if (isHalloween) {
		imageSrc = "/themes/halloween/mascot/retorninho-fantasma-brincalhao-20261019.png";
	}

	return (
		<>
			<section className="acomp-panel acomp-status-panel">
				{isChristmas ? (
					<span className="acomp-xmas-sleigh-trace" aria-hidden="true" />
				) : null}
				<div className="acomp-panel-title">
					<Radio size={19} />
					<h2>ENTREGA DA OPERAÇÃO</h2>
					<span>{dashboard.entregasDiaAnterior.dayLabel}</span>
				</div>
				<div className="acomp-status-grid">
					{dashboard.entregasDiaAnterior.items.map((item) => (
						<StatusPill key={item.label} status={item.label} total={item.total} />
					))}
					{isHalloween ? (
						<div className="acomp-halloween-status-ghost-slot" aria-hidden="true">
							<img
								className="acomp-status-retorninho"
								src={imageSrc}
								alt=""
							/>
						</div>
					) : null}
				</div>
				{isChristmas ? (
					<div className="acomp-status-illustration" aria-hidden="true">
						<img
							className="acomp-status-retorninho"
							src={imageSrc}
							alt=""
							decoding="async"
						/>
					</div>
				) : isHalloween ? null : (
					<img
						className="acomp-status-retorninho"
						src={imageSrc}
						alt=""
						aria-hidden="true"
					/>
				)}
				{isSeptember7 ? (
					<p className="acomp-september-status-message">
						Orgulho de quem conecta o Brasil.
					</p>
				) : null}
				{isHalloween ? (
					<p className="acomp-halloween-status-message">
						Retorninho Fantasma monitorando a noite.
					</p>
				) : null}
			</section>
			<RecentDeliveriesCard items={dashboard.recentDeliveries} />
		</>
	);
}

function AcompanhamentoMatchSection({ dashboard, diarioBoardData, operationalSummary }) {
	const dailyTarget = dashboard.metaConsolidadaTile?.metaMes?.saldoDiario?.find((row) => Number(row.dia) === Number(operationalSummary?.date?.slice(8)))?.metaDiaria;
	const pendingOpenTotal = Number.isFinite(
		Number(operationalSummary?.activeOpenPendingTotal),
	)
		? Number(operationalSummary.activeOpenPendingTotal)
		: Number(dashboard.mapaSnapshot.kpis.pendente || 0);
	const configuredSummary = operationalSummary && dailyTarget != null ? {
		...operationalSummary,
		dailyProduction: { ...operationalSummary.dailyProduction, meta: Number(dailyTarget),
			percent: Number(dailyTarget) > 0 ? Math.round(operationalSummary.dailyProduction.total / Number(dailyTarget) * 100) : 0,
			remaining: Math.max(0, Number(dailyTarget) - operationalSummary.dailyProduction.total) },
	} : operationalSummary;
	return (
		<div className="acomp-match-stack">
			<section className="acomp-panel acomp-match-panel">
				<div className="acomp-panel-title">
					<Activity size={18} />
					<h2>MATCH E OPORTUNIDADES</h2>
				</div>
				<div className="acomp-match-grid">
					<div>
						<strong>{formatNumber(dashboard.totalMatchesRegionais)}</strong>
						<span>REGIONAIS</span>
					</div>
					<div>
						<strong>{formatNumber(dashboard.totalMatchesAgentes)}</strong>
						<span>AGENTES</span>
					</div>
					<div>
						<strong>{formatNumber(pendingOpenTotal)}</strong>
						<span>PENDENTES</span>
					</div>
				</div>
			</section>
			{configuredSummary ? <AutomaticProduction summary={configuredSummary} /> : <WeeklyProductionPanel data={diarioBoardData} />}
		</div>
	);
}

function getDailyClosedTotal(data) {
	const monthEntries = Array.isArray(data?.monthEntries) ? data.monthEntries : [];
	const today =
		monthEntries.find((day) => day.date === data?.referenceDateKey) || null;
	return Number(today?.hourlyTotal || today?.deliveredTotal || 0);
}

function AcompanhamentoMainGrid({
	dashboard,
	operationalSummary,
	diarioBoardData,
	festiveTheme,
	sections,
	patrimonioData,
}) {
	const isChristmas = festiveTheme === "christmas";
	const activeOpenCities = Array.isArray(operationalSummary?.topActiveOpenCities)
		? operationalSummary.topActiveOpenCities
		: [];
	const activeOpenRegionals = Array.isArray(
		operationalSummary?.topActiveOpenRegionals,
	)
		? operationalSummary.topActiveOpenRegionals
		: [];
	const cityOpenItems = activeOpenCities.length
		? activeOpenCities
		: dashboard.cidadesOS;
	const regionaisItems = activeOpenRegionals.length
		? activeOpenRegionals
		: dashboard.regionaisOS.length
			? dashboard.regionaisOS
			: dashboard.regionaisAgendamento;
	const operationalClosedTotal = Number(
		operationalSummary?.dailyProduction?.total,
	);
	const dailyClosedTotal = Number.isFinite(operationalClosedTotal)
		? operationalClosedTotal
		: getDailyClosedTotal(diarioBoardData);

	return (
		<div className="acomp-main-grid">
			{sections.spotlight ? (
				<DashboardHighlights
					closedCities={operationalSummary?.topClosedCities}
					closedTotal={dailyClosedTotal}
					openedCities={operationalSummary?.topOpenedCities}
					technicians={operationalSummary?.topTechnicians}
					techniciansTotal={operationalSummary?.activeTechniciansTotal}
				/>
			) : null}
			{sections.kpis ? <AcompanhamentoKpis dashboard={dashboard} /> : null}
			{sections.status ? (
				<AcompanhamentoStatusSection
					dashboard={dashboard}
					festiveTheme={festiveTheme}
				/>
			) : null}
			{sections.agenda ? (
				<div className="acomp-agenda-stack">
					<AgendaPanel eventos={dashboard.eventosAgenda} />
					<DailyCancellationsPanel data={operationalSummary?.dailyCancellations} />
					<FinesPanel data={diarioBoardData} isChristmas={isChristmas} />
					<PatrimonioOperationsPanel data={patrimonioData} />
				</div>
			) : null}
			{sections.entregasDiarias ? (
				<DeliveryTrendChart items={dashboard.entregasDiarias} />
			) : null}
			{sections.atendentes ? (
				<RankingList
					title="CIDADES COM MAIS O.S ABERTA"
					icon={MapPin}
					items={cityOpenItems}
					empty="Sem O.S abertas"
					className="acomp-atendentes-panel"
					limit={isChristmas ? 12 : 16}
				/>
			) : null}
			{sections.cidades ? (
				<RankingList
					title="RANKING DE AGENDAMENTO"
					icon={Trophy}
					items={dashboard.atendentes}
					empty="Aguardando nomes de atendentes"
					className="acomp-cidades-panel"
					limit={5}
				>
					{isChristmas ? (
						<img
							className="acomp-christmas-2026-tree"
							src="/themes/christmas-2026/08-arvore-natal.webp"
							alt=""
							aria-hidden="true"
							decoding="async"
						/>
					) : null}
				</RankingList>
			) : null}
			{sections.regionais ? (
				<RankingList
					title="REGIONAIS COM MAIS RETIRADAS EM ABERTO"
					icon={Medal}
					items={regionaisItems}
					empty="Sem regionais para exibir"
					className="acomp-regionais-panel"
					limit={3}
				/>
			) : null}
			{sections.tecnicos ? (operationalSummary ? (
				<AutomaticHourly
					date={operationalSummary.date}
					evolution={operationalSummary.hourlyEvolution}
					items={operationalSummary.hourlyProduction}
				/>
			) : <DailyDeliveryPanel data={diarioBoardData} />) : null}
			{sections.entregasRegionais ? (
				<RankingList
					title="ENTREGAS POR REGIONAL"
					icon={CalendarCheck}
					items={dashboard.entregasRegionais}
					empty="Nenhuma entrega concluída"
					className="acomp-entregas-regionais-panel"
					limit={dashboard.entregasRegionais.length}
					renderSubline={(item) =>
						getRegionalPaceText(item, dashboard.regionalDaysRemaining)
					}
				>
					{festiveTheme === "halloween" ? (
						<div className="acomp-entregas-regionais-mascot" aria-hidden="true">
							<img
								src="/themes/halloween/mascot/retorninho-bruxo.png?v=20261019-2"
								alt=""
							/>
						</div>
					) : null}
				</RankingList>
			) : null}
			{sections.match ? (
				<AcompanhamentoMatchSection
					operationalSummary={operationalSummary}
					dashboard={dashboard}
					diarioBoardData={diarioBoardData}
				/>
			) : null}
		</div>
	);
}

function AcompanhamentoModals({
	activeAd,
	appointmentNoticeItems,
	closeMapNotice,
	closeMetaShowcase,
	configOpen,
	dashboard,
	mapNotice,
	metaShowcase,
	patrimonioData,
	patrimonioShowcase,
	closePatrimonioShowcase,
	onCloseConfig,
	onTestAppointmentSound,
	panelConfig,
	realtimeNotice,
	setPanelConfig,
	showAdNow,
	showFestiveNow,
	showGrinchNow,
	showMetaShowcase,
	showPatrimonioShowcase,
}) {
	let commonOverlay = null;
	if (configOpen) {
		commonOverlay = (
			<ConfigPanel
				config={panelConfig}
				onChange={setPanelConfig}
				onClose={onCloseConfig}
				onTestAd={showAdNow}
				onTestMeta={(status) => {
					showMetaShowcase(status);
					onCloseConfig();
				}}
				onTestPatrimonio={showPatrimonioShowcase}
				onTestFestive={showFestiveNow}
				onTestGrinch={showGrinchNow}
				onUploadImages={(images) =>
					Promise.all(images.map(uploadAcompanhamentoAd))
				}
				onRemoveImage={deleteAcompanhamentoAd}
				onTestAppointmentSound={onTestAppointmentSound}
			/>
		);
	} else if (mapNotice) {
		commonOverlay = <MapUpdateNotice update={mapNotice} onClose={closeMapNotice} />;
	} else if (realtimeNotice) {
		commonOverlay = <RealtimeUpdateModal notice={realtimeNotice} />;
	} else if (activeAd) {
		commonOverlay = <AdOverlay image={activeAd} />;
	} else if (metaShowcase) {
		commonOverlay = (
			<MetaShowcaseModal
				tiles={[
					dashboard.metaSempreTile,
					dashboard.metaOnnetTile,
					dashboard.metaConsolidadaTile,
				]}
				statusOverride={metaShowcase.statusOverride}
				onClose={closeMetaShowcase}
			/>
		);
	} else if (patrimonioShowcase && patrimonioData) {
		commonOverlay = (
			<PatrimonioShowcaseModal
				data={patrimonioData}
				onClose={closePatrimonioShowcase}
			/>
		);
	}

	return (
		<>
			{commonOverlay}
			<AppointmentRealtimeModal appointments={appointmentNoticeItems} />
		</>
	);
}

export default function AcompanhamentoPage() {
	const [operationalSummary, setOperationalSummary] = useState(null);
	const [mapNotice, setMapNotice] = useState(null);
	const closeMapNotice = useCallback(() => setMapNotice(null), []);
	useEffect(() => {
		let active = true;
		let pending = false;
		let lastSeen = "";
		try { lastSeen = window.localStorage.getItem("acompanhamento:lastSeenMapUpdateId") || ""; } catch { /* Storage may be unavailable. */ }
		const load = async () => {
			if (pending) return;
			pending = true;
			try {
				const summary = await buscarResumoOperacionalAcompanhamento();
				if (!active) return;
				setOperationalSummary(summary);
				const update = summary.lastMapUpdate;
				if (update?.id && String(update.id) !== lastSeen) {
					lastSeen = String(update.id);
					try { window.localStorage.setItem("acompanhamento:lastSeenMapUpdateId", lastSeen); } catch { /* Keep the in-memory marker. */ }
					setMapNotice(update);
				}
			} catch (error) { console.error("Falha ao atualizar indicadores operacionais", error); }
			finally { pending = false; }
		};
		load();
		const timer = window.setInterval(load, 60000);
		const unsubscribe = subscribeRealtimeTopics(["mapa", "metas", "acompanhamento"], load, { debounceMs: 1500 });
		return () => { active = false; window.clearInterval(timer); unsubscribe(); };
	}, []);
	const now = useClock();
	const calendarMonth = obterMesAtual() || "Janeiro";
	const [dashboardRefreshKey, setDashboardRefreshKey] = useState("");
	const {
		eventos,
		loading: loadingAgenda,
		carregar: carregarAgenda,
	} = useAgenda({ preferStatic: false });
	const { data: publicData, loading: loadingPublicData } =
		useAcompanhamentoResumoData({
			refreshIntervalMs: BACKGROUND_REFRESH_INTERVAL_MS,
			refreshKey: dashboardRefreshKey,
		});
	const { data: matchPublicoData, loading: loadingMatchPublico } =
		useMatchPublico({ dashboardData: publicData });
	const retiradas = useRetiradas(true, {
		dashboardData: publicData,
		refreshKey: dashboardRefreshKey,
	});
	const currentMonth = calendarMonth;
	const referenceDateKey = localDateKey(now);
	const {
		entries: diarioEntries,
		boardData: authenticatedDiarioBoardData,
		loading: loadingDiario,
	} = useDiarioEntries(referenceDateKey);
	const publicDiarioEntries = useMemo(
		() =>
			(Array.isArray(publicData?.acompanhamentoDiario?.entries)
				? publicData.acompanhamentoDiario.entries
				: []
			).map((entry) => normalizeDiarioEntry(entry)),
		[publicData?.acompanhamentoDiario?.entries],
	);
	const hasPublicDiarioEntries = publicDiarioEntries.length > 0;
	const diarioBoardData = useMemo(() => {
		if (diarioEntries.length > 0) return authenticatedDiarioBoardData;
		return buildDiarioBoardData(publicDiarioEntries, referenceDateKey);
	}, [
		authenticatedDiarioBoardData,
		diarioEntries.length,
		publicDiarioEntries,
		referenceDateKey,
	]);
	const [lastRefresh, setLastRefresh] = useState(() => new Date());
	const [configOpen, setConfigOpen] = useState(false);
	const [panelConfig, setPanelConfig] = useState(loadPanelConfig);
	const [cloudConfigReady, setCloudConfigReady] = useState(false);
	const [activeAdIndex, setActiveAdIndex] = useState(null);
	const [metaShowcase, setMetaShowcase] = useState(null);
	const [patrimonioData, setPatrimonioData] = useState(null);
	const [patrimonioShowcase, setPatrimonioShowcase] = useState(false);
	const [realtimeNotice, setRealtimeNotice] = useState(null);
	const [appointmentNoticeItems, setAppointmentNoticeItems] = useState([]);
	const [festiveFlightKey, setFestiveFlightKey] = useState(0);
	const [grinchPeek, setGrinchPeek] = useState(null);
	const [halloweenBatsActive, setHalloweenBatsActive] = useState(false);
	const [cursorIdle, setCursorIdle] = useState(false);
	const nextAdRef = useRef(0);
	const nextGrinchSideRef = useRef(0);
	const adHideTimerRef = useRef(null);
	const metaHideTimerRef = useRef(null);
	const patrimonioHideTimerRef = useRef(null);
	const festiveFlightTimerRef = useRef(null);
	const realtimeNoticeTimerRef = useRef(null);
	const realtimeNoticeDelayRef = useRef(null);
	const metasNoticeKeyRef = useRef("");
	const metasNoticeAtRef = useRef(0);
	const appointmentNoticeTimerRef = useRef(null);
	const appointmentNoticeIdsRef = useRef(new Set());
	const appointmentNoticeAudioRef = useRef(null);
	const appointmentNoticeAudioUnlockedRef = useRef(false);
	const appointmentNoticeAudioContextRef = useRef(null);
	const appointmentNoticeAudioAtRef = useRef(0);
	const knownAppointmentIdsRef = useRef(new Set());
	const knownAppointmentAttemptsRef = useRef(new Map());
	const appointmentsSnapshotReadyRef = useRef(false);
	const operationalSummaryRef = useRef(null);
	const diarioBoardDataRef = useRef(null);
	const grinchHideTimerRef = useRef(null);
	const halloweenBatsHideTimerRef = useRef(null);
	const halloweenBatsIntervalRef = useRef(null);
	const cursorIdleTimerRef = useRef(null);
	const realtimeUpdateKeyRef = useRef("");
	const hasRealtimeUpdateSnapshotRef = useRef(false);
	const carregarAgendaRef = useRef(null);
	const markLiveRefresh = useCallback(() => {
		setLastRefresh(new Date());
	}, []);
	const forceDashboardRefresh = useCallback((versionToken) => {
		const token = versionToken || new Date().toISOString();
		invalidateCache("metas");
		invalidateCache("metas-auditoria");
		invalidateInternalStaticDataCache(token);
		invalidateDashboardDataCache(token);
		invalidateAcompanhamentoResumoCache(token);
		setDashboardRefreshKey(token);
		setLastRefresh(new Date());
	}, []);
	useEffect(() => {
		operationalSummaryRef.current = operationalSummary;
	}, [operationalSummary]);
	useEffect(() => {
		let active = true;
		const load = async () => {
			try {
				const [analytics, dashboard] = await Promise.all([
					buscarAnalyticsPatrimonial(),
					requestVpsApi("/dashboard/resumo"),
				]);
				if (active) setPatrimonioData(mergePatrimonioDashboardMetrics(analytics, dashboard));
			} catch { /* Mantém o último resumo válido em caso de indisponibilidade temporária. */ }
		};
		void load();
		const unsubscribe = subscribeRealtimeTopics(["patrimonio", "estoque", "agendamentos"], load, { debounceMs: 800 });
		const timer = window.setInterval(load, BACKGROUND_REFRESH_INTERVAL_MS);
		return () => { active = false; window.clearInterval(timer); unsubscribe?.(); };
	}, []);
	useEffect(() => {
		diarioBoardDataRef.current = diarioBoardData;
	}, [diarioBoardData]);
	const buildMetasRealtimeItems = useCallback((payload = {}) => {
		if (Array.isArray(payload.items) && payload.items.length) {
			return payload.items;
		}
		const currentSummary = operationalSummaryRef.current;
		const currentDiario = diarioBoardDataRef.current;
		const today =
			(Array.isArray(currentDiario?.monthEntries)
				? currentDiario.monthEntries
				: []
			).find((day) => day.date === currentDiario?.referenceDateKey) || {};
		const sourceTotals = today.sourceTotals || {};
		const lojaTotal = Number(sourceTotals.loja ?? today.loja ?? 0);
		const operacaoTotal =
			Number(sourceTotals.equipe || 0) +
			Number(sourceTotals.agente || 0) +
			Number(sourceTotals.regionais || 0);
		const totalDia = Number(today.totalDia ?? today.total ?? 0);
		const novasOs = Number(
			payload.novasOs ??
				payload.newOrders ??
				currentSummary?.newOrdersTotal ??
				sumRankingTotals(currentSummary?.topOpenedCities) ??
				0,
		);
		return [
			{
				label: "Fechamentos hoje",
				value: totalDia,
				helper: "Produção do dia atual",
			},
			{
				label: "Operação",
				value: operacaoTotal,
				helper: "Equipe, agentes e regionais",
			},
			{
				label: "Entregue loja",
				value: lojaTotal,
				helper: "Sempre + Onnet",
			},
			{
				label: "Novas O.S.",
				value: novasOs,
				helper: "Mapa atualizado",
			},
		];
	}, []);
	const canShowRealtimeNotice = useCallback((source, payload = {}) => {
		if (source !== "metas") return true;
		if (!shouldShowMetasNotice()) return false;
		const key =
			payload?.runId ||
			payload?.syncRunId ||
			payload?.lastUpdateKey ||
			payload?.generatedAt ||
			payload?.updatedAt ||
			payload?.emittedAt ||
			"";
		const nowMs = Date.now();
		if (key && key === metasNoticeKeyRef.current) return false;
		if (
			metasNoticeAtRef.current &&
			nowMs - metasNoticeAtRef.current < METAS_NOTICE_MIN_INTERVAL_MS
		) {
			return false;
		}
		try {
			const stored = JSON.parse(
				window.localStorage.getItem(METAS_NOTICE_STORAGE_KEY) || "null",
			);
			if (stored?.key && key && stored.key === key) return false;
			if (
				Number(stored?.shownAt || 0) &&
				nowMs - Number(stored.shownAt) < METAS_NOTICE_MIN_INTERVAL_MS
			) {
				return false;
			}
		} catch {
			// localStorage pode estar indisponivel em modo restrito.
		}
		metasNoticeKeyRef.current = key || String(nowMs);
		metasNoticeAtRef.current = nowMs;
		try {
			window.localStorage.setItem(
				METAS_NOTICE_STORAGE_KEY,
				JSON.stringify({ key: metasNoticeKeyRef.current, shownAt: nowMs }),
			);
		} catch {
			// Ignora falha de persistencia local.
		}
		return true;
	}, []);
	const showRealtimeNotice = useCallback(
		(source, payload = {}) => {
			if (!canShowRealtimeNotice(source, payload)) return;
			if (realtimeNoticeTimerRef.current) {
				window.clearTimeout(realtimeNoticeTimerRef.current);
				realtimeNoticeTimerRef.current = null;
			}
			if (realtimeNoticeDelayRef.current) {
				window.clearTimeout(realtimeNoticeDelayRef.current);
				realtimeNoticeDelayRef.current = null;
			}
			const openNotice = () => {
				setRealtimeNotice({
					sourceLabel:
						payload?.sourceLabel ||
						REALTIME_SOURCE_LABELS[source] ||
						"Operacional",
					message:
						payload?.message ||
						(source === "metas"
							? "Metas atualizadas. Confira os dados atuais aplicados no acompanhamento."
							: "O acompanhamento recebeu dados novos e ja foi atualizado."),
					items: source === "metas" ? buildMetasRealtimeItems(payload) : null,
					updatedAt:
						payload?.updatedAt ||
						payload?.generatedAt ||
						payload?.emittedAt ||
						null,
				});
				realtimeNoticeTimerRef.current = window.setTimeout(() => {
					setRealtimeNotice(null);
					realtimeNoticeTimerRef.current = null;
				}, 20000);
			};
			if (source === "metas") {
				realtimeNoticeDelayRef.current = window.setTimeout(() => {
					realtimeNoticeDelayRef.current = null;
					openNotice();
				}, 1500);
				return;
			}
			openNotice();
		},
		[buildMetasRealtimeItems, canShowRealtimeNotice],
	);
	const ensureAppointmentNoticeAudio = useCallback((source = APPOINTMENT_NOTICE_SOUND_SRC) => {
		if (typeof window === "undefined" || typeof Audio === "undefined") {
			return null;
		}
		const expectedSource = new URL(source, window.location.href).href;
		if (appointmentNoticeAudioRef.current?.src !== expectedSource) {
			appointmentNoticeAudioRef.current?.pause();
			appointmentNoticeAudioRef.current = new Audio(source);
			appointmentNoticeAudioRef.current.preload = "auto";
			appointmentNoticeAudioRef.current.volume = 1;
		}
		if (!appointmentNoticeAudioContextRef.current) {
			appointmentNoticeAudioContextRef.current = createAudioContext();
		}
		return appointmentNoticeAudioRef.current;
	}, []);
	const unlockAppointmentNoticeAudio = useCallback(() => {
		if (appointmentNoticeAudioUnlockedRef.current) return;
		const audio = ensureAppointmentNoticeAudio();
		const audioContext = appointmentNoticeAudioContextRef.current;
		if (audioContext?.state === "suspended") {
			audioContext.resume().catch(() => {});
		}
		if (!audio) {
			appointmentNoticeAudioUnlockedRef.current = true;
			return;
		}
		try {
			audio.muted = true;
			audio.currentTime = 0;
			const playPromise = audio.play();
			if (playPromise?.then) {
				playPromise
					.then(() => {
						audio.pause();
						audio.currentTime = 0;
						audio.muted = false;
						appointmentNoticeAudioUnlockedRef.current = true;
					})
					.catch(() => {
						audio.muted = false;
					});
				return;
			}
			audio.pause();
			audio.currentTime = 0;
			audio.muted = false;
			appointmentNoticeAudioUnlockedRef.current = true;
		} catch {
			audio.muted = false;
		}
	}, [ensureAppointmentNoticeAudio]);
	const playAppointmentNoticeSound = useCallback((sound, force = false) => {
		if (typeof window === "undefined") return;
		const nowMs = Date.now();
		if (!force && nowMs - appointmentNoticeAudioAtRef.current < 1200) return;
		appointmentNoticeAudioAtRef.current = nowMs;
		const customSounds = Array.isArray(panelConfig.appointmentNotice?.customSounds)
			? panelConfig.appointmentNotice.customSounds
			: [];
		const selected = resolveAppointmentNoticeSound(
			sound || panelConfig.appointmentNotice?.sound,
			customSounds,
		);
		const playFallback = () => {
			const audioContext =
				appointmentNoticeAudioContextRef.current || createAudioContext();
			appointmentNoticeAudioContextRef.current = audioContext;
			if (selected.value === "christmas") {
				playChristmasAppointmentTone(audioContext);
			} else {
				playAppointmentFallbackTone(audioContext);
			}
		};
		try {
			const audio = ensureAppointmentNoticeAudio(
				selected.value === "original" ? APPOINTMENT_NOTICE_SOUND_SRC : selected.src,
			);
			if (!audio) {
				playFallback();
				return;
			}
			audio.muted = false;
			audio.volume = 1;
			if (selected.value === "christmas" && !audio.paused && !audio.ended) {
				return;
			}
			audio.currentTime = 0;
			const playPromise = audio.play();
			if (playPromise?.catch) {
				playPromise.catch((error) => {
					console.warn("Som de agendamento bloqueado pelo navegador.", error);
					playFallback();
				});
			}
		} catch {
			playFallback();
		}
	}, [ensureAppointmentNoticeAudio, panelConfig.appointmentNotice]);
	const showAppointmentNotice = useCallback(
		(event) => {
			const appointment = normalizeAppointmentNotice(event);
			if (!appointment?.id) return;
			const noticeKey = appointment.noticeKey || appointment.id;
			if (appointmentNoticeIdsRef.current.has(noticeKey)) return;

			appointmentNoticeIdsRef.current.add(noticeKey);
			playAppointmentNoticeSound();
			setAppointmentNoticeItems((current) => {
				const next = [
					...current.filter((item) => item.id !== appointment.id),
					appointment,
				];
				return next.slice(-8);
			});

			if (appointmentNoticeTimerRef.current) {
				window.clearTimeout(appointmentNoticeTimerRef.current);
			}
			const durationMs =
				clampNumber(
					panelConfig.appointmentNotice?.durationSeconds,
					5,
					120,
					20,
				) * 1000;
			appointmentNoticeTimerRef.current = window.setTimeout(() => {
				setAppointmentNoticeItems([]);
				appointmentNoticeTimerRef.current = null;
				if (appointmentNoticeIdsRef.current.size > 80) {
					appointmentNoticeIdsRef.current = new Set(
						[...appointmentNoticeIdsRef.current].slice(-40),
					);
				}
			}, durationMs);
		},
		[panelConfig.appointmentNotice?.durationSeconds, playAppointmentNoticeSound],
	);

	useEffect(() => {
		if (typeof window === "undefined") return undefined;
		const events = ["pointerdown", "keydown", "touchstart"];
		events.forEach((eventName) => {
			window.addEventListener(eventName, unlockAppointmentNoticeAudio, {
				once: true,
				passive: true,
			});
		});
		return () => {
			events.forEach((eventName) => {
				window.removeEventListener(eventName, unlockAppointmentNoticeAudio);
			});
		};
	}, [unlockAppointmentNoticeAudio]);

	useEffect(() => {
		let active = true;

		const loadNewAppointments = async () => {
			const items = await buscarAgendamentosDominio();
			if (!active) return;

			const currentIds = new Set(
				items
					.map((item) => String(item.id || item.documentId || ""))
					.filter(Boolean),
			);

			if (!appointmentsSnapshotReadyRef.current) {
				knownAppointmentIdsRef.current = currentIds;
				knownAppointmentAttemptsRef.current = new Map(
					items.map((item) => [
						String(item.id || item.documentId || ""),
						Number(item.reagendamento_numero || 0),
					]),
				);
				appointmentsSnapshotReadyRef.current = true;
				return;
			}

			const now = Date.now();
			items
				.filter((item) => {
					const id = String(item.id || item.documentId || "");
					if (!id) return false;
					const isNew = !knownAppointmentIdsRef.current.has(id);
					const previousAttempts = knownAppointmentAttemptsRef.current.get(id) || 0;
					const currentAttempts = Number(item.reagendamento_numero || 0);
					const wasRescheduled = currentAttempts > previousAttempts && item.status === "Aguardando dia";
					if (!isNew && !wasRescheduled) return false;
					const createdAt =
						(wasRescheduled && item.atualizado_em) ||
						item.criado_em ||
						item.createdAt ||
						item.created_at ||
						item.atualizado_em;
					const createdTime = createdAt ? new Date(createdAt).getTime() : now;
					return (
						!Number.isFinite(createdTime) || now - createdTime <= 5 * 60 * 1000
					);
				})
				.forEach((item) =>
					showAppointmentNotice(buildAppointmentRealtimeEvent(item)),
				);

			knownAppointmentIdsRef.current = currentIds;
			knownAppointmentAttemptsRef.current = new Map(
				items.map((item) => [
					String(item.id || item.documentId || ""),
					Number(item.reagendamento_numero || 0),
				]),
			);
		};

		loadNewAppointments().catch(console.error);
		const timer = window.setInterval(() => {
			loadNewAppointments().catch(console.error);
		}, BACKGROUND_REFRESH_INTERVAL_MS);

		return () => {
			active = false;
			window.clearInterval(timer);
		};
	}, [showAppointmentNotice]);

	const realtimeAcompanhamento = useRealtimeAcompanhamento(
		now,
		currentMonth,
		markLiveRefresh,
	);

	useEffect(() => {
		carregarAgendaRef.current = carregarAgenda;
	}, [carregarAgenda]);

	useEffect(() => {
		let active = true;
		loadAcompanhamentoConfig()
			.then((stored) => {
				if (!active || !stored) return;
				setPanelConfig((current) => ({
					...DEFAULT_CONFIG,
					...current,
					...stored,
					sections: { ...DEFAULT_CONFIG.sections, ...(stored.sections || {}) },
					ads: {
						...DEFAULT_CONFIG.ads,
						...(stored.ads || {}),
						images: stored.ads?.images || [],
					},
					metaShowcase: {
						...DEFAULT_CONFIG.metaShowcase,
						...(stored.metaShowcase || {}),
					},
					patrimonioShowcase: {
						...DEFAULT_CONFIG.patrimonioShowcase,
						...(stored.patrimonioShowcase || {}),
					},
					appointmentNotice: {
						...DEFAULT_CONFIG.appointmentNotice,
						...(stored.appointmentNotice || {}),
						customSounds: Array.isArray(stored.appointmentNotice?.customSounds)
							? stored.appointmentNotice.customSounds
							: [],
					},
					festive: {
						...DEFAULT_CONFIG.festive,
						...(stored.festive || {}),
					},
				}));
			})
			.catch(() => {})
			.finally(() => {
				if (active) setCloudConfigReady(true);
			});
		return () => {
			active = false;
		};
	}, []);

	useEffect(() => {
		if (typeof window === "undefined") return;
		try {
			window.localStorage.setItem(
				CONFIG_STORAGE_KEY,
				JSON.stringify(panelConfig),
			);
		} catch {
			// Imagens muito grandes podem exceder o limite local do navegador.
		}
	}, [panelConfig]);

	useEffect(() => {
		if (!cloudConfigReady) return;
		const timer = window.setTimeout(() => {
			saveAcompanhamentoConfig(panelConfig).catch(() => {});
		}, 500);
		return () => window.clearTimeout(timer);
	}, [cloudConfigReady, panelConfig]);

	useEffect(() => {
		const resetCursorIdleTimer = () => {
			setCursorIdle(false);
			if (cursorIdleTimerRef.current) {
				window.clearTimeout(cursorIdleTimerRef.current);
			}
			cursorIdleTimerRef.current = window.setTimeout(() => {
				setCursorIdle(true);
				cursorIdleTimerRef.current = null;
			}, CURSOR_IDLE_TIMEOUT_MS);
		};

		resetCursorIdleTimer();
		window.addEventListener("mousemove", resetCursorIdleTimer);
		window.addEventListener("mousedown", resetCursorIdleTimer);

		return () => {
			window.removeEventListener("mousemove", resetCursorIdleTimer);
			window.removeEventListener("mousedown", resetCursorIdleTimer);
			if (cursorIdleTimerRef.current) {
				window.clearTimeout(cursorIdleTimerRef.current);
				cursorIdleTimerRef.current = null;
			}
		};
	}, []);

	useEffect(() => {
		const refresh = () => {
			setLastRefresh(new Date());
		};
		const refreshTimer = window.setInterval(refresh, REFRESH_INTERVAL_MS);
		return () => window.clearInterval(refreshTimer);
	}, []);

	useEffect(() => {
		let active = true;
		const load = async () => {
			try {
				const data = await getVpsDocument(
					"config/acompanhamento_atualizacoes",
				).catch(() => null);
				if (!active) return;
				const updateKey = data?.lastUpdateKey || data?.generatedAt || "";
				if (!hasRealtimeUpdateSnapshotRef.current) {
					hasRealtimeUpdateSnapshotRef.current = true;
					realtimeUpdateKeyRef.current = updateKey;
					return;
				}
				if (!updateKey || updateKey === realtimeUpdateKeyRef.current) return;
				realtimeUpdateKeyRef.current = updateKey;

				forceDashboardRefresh(data?.generatedAt || updateKey);
				const source = data?.source || null;
				if (
					source === "mapa" ||
					(source === "metas" && !shouldShowMetasNotice()) ||
					(source !== "metas" && !shouldShowAcompanhamentoNotice(data))
				) return;
				showRealtimeNotice(source, data);
			} catch (error) {
				console.error(error);
			}
		};
		load();
		const timer = window.setInterval(load, BACKGROUND_REFRESH_INTERVAL_MS);
		const unsubscribeRealtime = subscribeRealtimeTopics(
			["acompanhamento", "diario", "metas", "mapa", "match"],
			(event) => {
				const versionToken =
					event?.generatedAt || event?.emittedAt || new Date().toISOString();
				forceDashboardRefresh(versionToken);

				if (
					event?.collectionPath === "agenda" ||
					event?.path?.startsWith?.("agenda/")
				) {
					carregarAgendaRef.current?.();
				}

				if (event?.collectionPath === COLLECTIONS.AGENDAMENTOS) {
					showAppointmentNotice(event);
				}

				const source =
					event?.source ||
					(["mapa", "match", "metas"].includes(event?.topic)
						? event.topic
						: null);
				if (
					source &&
					["match", "metas"].includes(source) &&
					shouldShowMetasNotice()
				) {
					showRealtimeNotice(source, event);
				}

				load();
			},
			{ debounceMs: 250 },
		);
		return () => {
			active = false;
			window.clearInterval(timer);
			unsubscribeRealtime();
			if (appointmentNoticeTimerRef.current) {
				window.clearTimeout(appointmentNoticeTimerRef.current);
				appointmentNoticeTimerRef.current = null;
			}
			if (realtimeNoticeDelayRef.current) {
				window.clearTimeout(realtimeNoticeDelayRef.current);
				realtimeNoticeDelayRef.current = null;
			}
			if (realtimeNoticeTimerRef.current) {
				window.clearTimeout(realtimeNoticeTimerRef.current);
				realtimeNoticeTimerRef.current = null;
			}
		};
	}, [forceDashboardRefresh, showAppointmentNotice, showRealtimeNotice]);

	const showAdNow = useCallback(() => {
		const ads = {
			...DEFAULT_CONFIG.ads,
			...(panelConfig.ads || {}),
		};
		const images = Array.isArray(ads.images)
			? ads.images.filter((image) => image?.src)
			: [];
		if (!images.length) return false;

		const durationMs = clampNumber(ads.durationSeconds, 5, 120, 15) * 1000;
		const index = nextAdRef.current % images.length;
		nextAdRef.current = (index + 1) % images.length;
		setActiveAdIndex(index);

		if (adHideTimerRef.current) window.clearTimeout(adHideTimerRef.current);
		adHideTimerRef.current = window.setTimeout(() => {
			setActiveAdIndex(null);
			adHideTimerRef.current = null;
		}, durationMs);

		return true;
	}, [panelConfig.ads]);

	const showFestiveNow = useCallback(() => {
		const festive = {
			...DEFAULT_CONFIG.festive,
			...(panelConfig.festive || {}),
		};

		if (festiveFlightTimerRef.current) {
			window.clearTimeout(festiveFlightTimerRef.current);
		}
		setFestiveFlightKey((current) => current + 1);
		const flightDurationMs = festive.theme === "halloween" ? 16500 : 9500;
		festiveFlightTimerRef.current = window.setTimeout(() => {
			setFestiveFlightKey(0);
			festiveFlightTimerRef.current = null;
		}, flightDurationMs);
		if (festive.theme === "easter") return;
	}, [panelConfig.festive]);

	const showGrinchNow = useCallback(() => {
		const festive = {
			...DEFAULT_CONFIG.festive,
			...(panelConfig.festive || {}),
		};
		if (!["christmas", "halloween"].includes(festive.theme)) return false;

		const side =
			GRINCH_PEEK_SIDES[nextGrinchSideRef.current % GRINCH_PEEK_SIDES.length];
		nextGrinchSideRef.current =
			(nextGrinchSideRef.current + 1) % GRINCH_PEEK_SIDES.length;
		const durationSeconds = clampNumber(
			festive.grinchDurationSeconds,
			3,
			120,
			8,
		);

		if (grinchHideTimerRef.current)
			window.clearTimeout(grinchHideTimerRef.current);
		setGrinchPeek({
			key: Date.now(),
			side,
			durationSeconds,
		});
		grinchHideTimerRef.current = window.setTimeout(() => {
			setGrinchPeek(null);
			grinchHideTimerRef.current = null;
		}, durationSeconds * 1000);

		return true;
	}, [panelConfig.festive]);

	useEffect(() => {
		const ads = {
			...DEFAULT_CONFIG.ads,
			...(panelConfig.ads || {}),
		};
		const images = Array.isArray(ads.images)
			? ads.images.filter((image) => image?.src)
			: [];
		const enabled = Boolean(ads.enabled && images.length);

		const resetTimer = window.setTimeout(() => setActiveAdIndex(null), 0);
		if (!enabled) {
			return () => window.clearTimeout(resetTimer);
		}

		const intervalMs = clampNumber(ads.intervalMinutes, 1, 60, 3) * 60 * 1000;
		const intervalTimer = window.setInterval(showAdNow, intervalMs);

		return () => {
			window.clearTimeout(resetTimer);
			window.clearInterval(intervalTimer);
			if (adHideTimerRef.current) {
				window.clearTimeout(adHideTimerRef.current);
				adHideTimerRef.current = null;
			}
		};
	}, [panelConfig.ads, showAdNow]);

	useEffect(() => {
		const festive = {
			...DEFAULT_CONFIG.festive,
			...(panelConfig.festive || {}),
		};
		if (!festive.enabled) return undefined;

		const timer = window.setInterval(
			showFestiveNow,
			clampNumber(festive.intervalSeconds, 10, 900, 120) * 1000,
		);
		return () => {
			window.clearInterval(timer);
			if (festiveFlightTimerRef.current) {
				window.clearTimeout(festiveFlightTimerRef.current);
				festiveFlightTimerRef.current = null;
			}
			setFestiveFlightKey(0);
		};
	}, [panelConfig.festive, showFestiveNow]);

	useEffect(() => {
		const festive = {
			...DEFAULT_CONFIG.festive,
			...(panelConfig.festive || {}),
		};
		const enabled = festive.enabled && normalizeFestiveTheme(festive.theme) === "halloween";

		const clearHalloweenBatsTimers = () => {
			if (halloweenBatsHideTimerRef.current) {
				window.clearTimeout(halloweenBatsHideTimerRef.current);
				halloweenBatsHideTimerRef.current = null;
			}
			if (halloweenBatsIntervalRef.current) {
				window.clearInterval(halloweenBatsIntervalRef.current);
				halloweenBatsIntervalRef.current = null;
			}
		};

		if (!enabled) {
			clearHalloweenBatsTimers();
			setHalloweenBatsActive(false);
			return undefined;
		}

		const startBatWindow = () => {
			setHalloweenBatsActive(true);
			if (halloweenBatsHideTimerRef.current) {
				window.clearTimeout(halloweenBatsHideTimerRef.current);
			}
			halloweenBatsHideTimerRef.current = window.setTimeout(() => {
				setHalloweenBatsActive(false);
				halloweenBatsHideTimerRef.current = null;
			}, 60 * 1000);
		};

		startBatWindow();
		halloweenBatsIntervalRef.current = window.setInterval(
			startBatWindow,
			60 * 60 * 1000,
		);

		return () => {
			clearHalloweenBatsTimers();
			setHalloweenBatsActive(false);
		};
	}, [panelConfig.festive]);

	useEffect(() => {
		const festive = {
			...DEFAULT_CONFIG.festive,
			...(panelConfig.festive || {}),
		};
		if (!festive.enabled || !["christmas", "halloween"].includes(festive.theme))
			return undefined;

		const timer = window.setInterval(
			showGrinchNow,
			clampNumber(festive.grinchIntervalSeconds, 10, 900, 90) * 1000,
		);
		return () => window.clearInterval(timer);
	}, [panelConfig.festive, showGrinchNow]);

	const dashboard = useMemo(() => {
		return buildDashboardSnapshot({
			allData: retiradas.allData,
			currentMonth,
			customInsights: panelConfig.customInsights,
			eventos,
			feriadosSet: retiradas.feriadosSet || new Set(),
			matchPublicoData,
			now,
			publicData,
			realtimeAcompanhamento,
		});
	}, [
		currentMonth,
		matchPublicoData,
		now,
		eventos,
		panelConfig.customInsights,
		publicData,
		realtimeAcompanhamento,
		retiradas.allData,
		retiradas.feriadosSet,
	]);

	const showMetaShowcase = useCallback(
		(statusOverride = null) => {
			const config = {
				...DEFAULT_CONFIG.metaShowcase,
				...(panelConfig.metaShowcase || {}),
			};
			setMetaShowcase({ statusOverride });
			if (metaHideTimerRef.current)
				window.clearTimeout(metaHideTimerRef.current);
			metaHideTimerRef.current = window.setTimeout(
				() => {
					setMetaShowcase(null);
					metaHideTimerRef.current = null;
				},
				clampNumber(config.durationSeconds, 5, 120, 12) * 1000,
			);
		},
		[panelConfig.metaShowcase],
	);

	const closeMetaShowcase = useCallback(() => {
		setMetaShowcase(null);
		if (metaHideTimerRef.current) {
			window.clearTimeout(metaHideTimerRef.current);
			metaHideTimerRef.current = null;
		}
	}, []);

	const showPatrimonioShowcase = useCallback(() => {
		if (!patrimonioData) return false;
		const config = { ...DEFAULT_CONFIG.patrimonioShowcase, ...(panelConfig.patrimonioShowcase || {}) };
		setPatrimonioShowcase(true);
		if (patrimonioHideTimerRef.current) window.clearTimeout(patrimonioHideTimerRef.current);
		patrimonioHideTimerRef.current = window.setTimeout(() => {
			setPatrimonioShowcase(false);
			patrimonioHideTimerRef.current = null;
		}, clampNumber(config.durationSeconds, 5, 120, 15) * 1000);
		return true;
	}, [panelConfig.patrimonioShowcase, patrimonioData]);

	const closePatrimonioShowcase = useCallback(() => {
		setPatrimonioShowcase(false);
		if (patrimonioHideTimerRef.current) {
			window.clearTimeout(patrimonioHideTimerRef.current);
			patrimonioHideTimerRef.current = null;
		}
	}, []);

	useEffect(() => {
		const config = {
			...DEFAULT_CONFIG.metaShowcase,
			...(panelConfig.metaShowcase || {}),
		};
		if (!config.enabled) return undefined;
		const intervalMs =
			clampNumber(config.intervalMinutes, 30, 240, 30) * 60 * 1000;
		const timer = window.setInterval(() => showMetaShowcase(), intervalMs);
		return () => window.clearInterval(timer);
	}, [panelConfig.metaShowcase, showMetaShowcase]);

	useEffect(() => {
		const config = { ...DEFAULT_CONFIG.patrimonioShowcase, ...(panelConfig.patrimonioShowcase || {}) };
		if (!config.enabled || !patrimonioData) return undefined;
		const timer = window.setInterval(showPatrimonioShowcase, clampNumber(config.intervalMinutes, 5, 240, 60) * 60 * 1000);
		return () => window.clearInterval(timer);
	}, [panelConfig.patrimonioShowcase, patrimonioData, showPatrimonioShowcase]);

	useEffect(
		() => () => {
			if (metaHideTimerRef.current)
				window.clearTimeout(metaHideTimerRef.current);
			if (patrimonioHideTimerRef.current)
				window.clearTimeout(patrimonioHideTimerRef.current);
			if (grinchHideTimerRef.current)
				window.clearTimeout(grinchHideTimerRef.current);
			if (halloweenBatsHideTimerRef.current)
				window.clearTimeout(halloweenBatsHideTimerRef.current);
			if (halloweenBatsIntervalRef.current)
				window.clearInterval(halloweenBatsIntervalRef.current);
			if (festiveFlightTimerRef.current)
				window.clearTimeout(festiveFlightTimerRef.current);
			if (realtimeNoticeTimerRef.current)
				window.clearTimeout(realtimeNoticeTimerRef.current);
		},
		[],
	);

	const loading =
		loadingAgenda ||
		loadingPublicData ||
		loadingMatchPublico ||
		(loadingDiario && !hasPublicDiarioEntries) ||
		retiradas.loading;
	const sections = panelConfig.sections;
	const adImages = Array.isArray(panelConfig.ads?.images)
		? panelConfig.ads.images.filter((image) => image?.src)
		: [];
	const activeAd =
		activeAdIndex !== null && adImages.length
			? adImages[activeAdIndex % adImages.length]
			: null;
	const festiveEnabled = panelConfig.festive?.enabled === true;
	const festiveTheme = festiveEnabled
		? normalizeFestiveTheme(panelConfig.festive?.theme)
		: null;

	return (
		<main
			className={`acomp-page ${cursorIdle ? "is-cursor-idle" : ""} ${festiveTheme ? `acomp-festive-page is-${festiveTheme}` : "is-standard-v2"} ${festiveTheme === "christmas" ? "is-christmas-2026" : ""}`}
		>
			{festiveTheme === "christmas" ? (
				<>
					<FestiveOverlay
						config={panelConfig.festive}
						flightKey={0}
						grinchPeek={null}
						particlesActive
					/>
					<RevoChristmasDashboard
						source={{
							dashboard,
							diarioBoardData,
							lastRefresh,
							loading,
							now,
							onOpenConfig: () => setConfigOpen(true),
							operationalSummary,
							patrimonioData,
						}}
					/>
				</>
			) : festiveTheme ? (
				<>
					<AcompanhamentoThemeStage
						festiveTheme={festiveTheme}
						flightKey={festiveFlightKey}
						grinchPeek={grinchPeek}
						panelConfig={panelConfig}
						particlesActive={festiveTheme !== "halloween" || halloweenBatsActive}
					/>
					<div className="acomp-shell">
						<AcompanhamentoHeader
					festiveTheme={festiveTheme}
					lastRefresh={lastRefresh}
					loading={loading}
					now={now}
					onOpenConfig={() => setConfigOpen(true)}
						/>
						<AcompanhamentoMainGrid
					operationalSummary={operationalSummary}
					dashboard={dashboard}
					diarioBoardData={diarioBoardData}
					festiveTheme={festiveTheme}
					sections={sections}
					patrimonioData={patrimonioData}
						/>
						{sections.insights ? <InsightTicker insights={dashboard.insights} /> : null}
					</div>
				</>
			) : (
				<RevoDashboard
					source={{
						dashboard,
						diarioBoardData,
						lastRefresh,
						loading,
						now,
						onOpenConfig: () => setConfigOpen(true),
						operationalSummary,
						patrimonioData,
					}}
				/>
			)}
			<AcompanhamentoModals
				activeAd={activeAd}
				appointmentNoticeItems={appointmentNoticeItems}
				closeMapNotice={closeMapNotice}
				closeMetaShowcase={closeMetaShowcase}
				configOpen={configOpen}
				dashboard={dashboard}
				mapNotice={mapNotice}
				metaShowcase={metaShowcase}
				patrimonioData={patrimonioData}
				patrimonioShowcase={patrimonioShowcase}
				closePatrimonioShowcase={closePatrimonioShowcase}
				onCloseConfig={() => setConfigOpen(false)}
				panelConfig={panelConfig}
				realtimeNotice={realtimeNotice}
				setPanelConfig={setPanelConfig}
				onTestAppointmentSound={(sound) =>
					playAppointmentNoticeSound(sound, true)
				}
				showAdNow={showAdNow}
				showFestiveNow={showFestiveNow}
				showGrinchNow={showGrinchNow}
				showMetaShowcase={showMetaShowcase}
				showPatrimonioShowcase={showPatrimonioShowcase}
			/>
		</main>
	);
}
