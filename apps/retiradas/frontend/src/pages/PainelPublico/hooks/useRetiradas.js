// hooks/useRetiradas.js
import { useEffect, useMemo, useState } from "react";
import {
	getCancellationPercent,
	getCancellationPerformance,
} from "../../../modules/dashboard/utils/metasMetrics";
import { applyMetasBaseConfigToAllData } from "../../../modules/metas/constants/metasBaseConfig";
import { buscarMetasBaseConfig } from "../../../modules/metas/services/metasService";
import { subscribeRealtimeTopics } from "../../../services/realtimeEvents";
import { resolveVpsDate } from "../../../services/vpsDate";
import { useDashboardData } from "./useDashboardData";

// Extraido pra achado javascript:S3358 (ternario aninhado).
function resolveFbStatus(error, loading) {
	if (error) return "Erro ao carregar dados";
	return loading ? "Carregando..." : "Sincronizado";
}

function toNumber(v) {
	if (typeof v === "number") return Number.isFinite(v) ? v : 0;
	if (typeof v === "string") {
		const p = Number(v.replace("%", "").replace(",", ".").trim());
		return Number.isFinite(p) ? p : 0;
	}
	return 0;
}

function normalizeItem(item) {
	return {
		...item,
		total: toNumber(item?.total),
		percent: toNumber(item?.percent),
		achieved: toNumber(item?.achieved),
		meta: toNumber(item?.meta),
	};
}

function normalizeMonthRecord(record) {
	if (!record) return record;
	const d = { ...record };
	d.totalOS = toNumber(d.totalOS);
	d.meta = toNumber(d.meta);
	d.metaSazonal = toNumber(d.metaSazonal);
	d.cancelamentos =
		toNumber(d.cancelamentos) ||
		toNumber(d.totalCancelamentos) ||
		(d.meta > 0 && d.metaSazonal > 0 ? d.meta / (d.metaSazonal / 100) : 0);
	if (d.metaSazonal <= 0 && d.cancelamentos > 0 && d.meta > 0) {
		d.metaSazonal = (d.meta / d.cancelamentos) * 100;
	}
	const performance = getCancellationPerformance(d);
	d.percentAchieved = Number(performance.deliveredPercent.toFixed(1));
	d.percentCancelamentos = Number(getCancellationPercent(d).toFixed(1));
	d.status =
		performance.achieved
			? "Meta atingida!"
			: `Faltam ${Math.max(0, Math.round(d.meta - d.totalOS))} O.S`;
	d.technicians = (d.technicians || []).map(normalizeItem);
	d.regionais = (d.regionais || []).map(normalizeItem);
	d.saldoDiario = (d.saldoDiario || []).map((item) => ({
		...item,
		dia: toNumber(item?.dia),
		totalDia: toNumber(item?.totalDia),
	}));
	d.rawDays = (d.rawDays || []).map((item) => ({
		...item,
		dia: toNumber(item?.dia),
		totalDia: toNumber(item?.totalDia),
	}));
	if (d.rawDays.length === 0 && d.saldoDiario.length > 0) {
		d.rawDays = d.saldoDiario.map((item) => ({
			dia: toNumber(item?.dia),
			equipe: toNumber(item?.equipe),
			agente: toNumber(item?.agente),
			loja: toNumber(item?.loja),
			regionais: toNumber(item?.regionais),
			totalDia: toNumber(item?.totalDia),
		}));
	}
	return d;
}

function fmtDate(value) {
	if (!value) return "";
	const raw =
		typeof value === "string"
			? value
			: value.texto ||
				value.lastUpdate ||
				value.updatedAt ||
				value.data ||
				value.ultimaAtualizacao ||
				null;
	const d = resolveVpsDate(raw);
	if (!d || Number.isNaN(d)) return typeof raw === "string" ? raw : "";
	return d.toLocaleDateString("pt-BR", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function normalizeMonthData(data) {
	const out = { ...data };
	for (const m of Object.keys(out)) {
		const d = normalizeMonthRecord(out[m]);
		if (!d) continue;
		d.onnet = normalizeMonthRecord(d.onnet);
		d.onnetSempre = normalizeMonthRecord(d.onnetSempre);
		out[m] = d;
	}
	if (out.Marco && !out.Março)
		out.Março = { ...out.Marco, mes: "Março", month: "Março" };
	if (out.Março && !out.Marco)
		out.Marco = { ...out.Março, mes: "Marco", month: "Marco" };
	return out;
}

export function useRetiradas(enabled = true, options = {}) {
	const year = Number(options.year) || new Date().getFullYear();
	const refreshKey = options.refreshKey || "";
	const dashboardResult = useDashboardData({
		enabled: !options.dashboardData,
		refreshKey,
	});
	const data = options.dashboardData || dashboardResult.data;
	const loading = options.dashboardData ? false : dashboardResult.loading;
	const error = options.dashboardData ? null : dashboardResult.error;
	const [liveBaseConfig, setLiveBaseConfig] = useState(null);

	useEffect(() => {
		if (!enabled) return undefined;
		let active = true;

		const loadLiveBaseConfig = () => {
			buscarMetasBaseConfig(true, { preferLive: true })
				.then((config) => {
					if (active) setLiveBaseConfig(config);
				})
				.catch(() => {
					if (active) setLiveBaseConfig(null);
				});
		};

		loadLiveBaseConfig();
		const unsubscribeRealtime = subscribeRealtimeTopics(
			["metas"],
			loadLiveBaseConfig,
			{ debounceMs: 250, public: true },
		);

		return () => {
			active = false;
			unsubscribeRealtime();
		};
	}, [enabled, refreshKey]);

	const allData = useMemo(() => {
		if (!enabled || !data?.painel?.retiradas) return {};
		const yearData = data.painel.retiradas.years?.[year] ||
			(year === 2026 ? data.painel.retiradas.result : null);
		if (!yearData) return {};
		const configuredData = applyMetasBaseConfigToAllData(
			yearData,
			liveBaseConfig ||
				data?.metas?.baseConfig ||
				data?.painel?.retiradas?.baseConfig ||
				null,
		);
		return normalizeMonthData(configuredData);
	}, [data, enabled, liveBaseConfig, year]);

	const lastUpdate = useMemo(() => {
		if (!data?.painel?.retiradas) return "";
		const officialLastUpdate =
			fmtDate(data?.metas?.lastUpdate) ||
			fmtDate(data?.painel?.retiradas?.meta?.lastUpdate);
		if (officialLastUpdate) return officialLastUpdate;
		const months = Object.values(data.painel.retiradas.result || {})
			.map(fmtDate)
			.find(Boolean);
		return months || fmtDate(data.painel.retiradas.meta) || "";
	}, [data]);

	const forcaTarefa = useMemo(() => data?.painel?.forcaTarefa || null, [data]);

	const feriadosSet = useMemo(() => {
		const feriados = data?.painel?.retiradas?.feriados;
		return Array.isArray(feriados) && feriados.length > 0
			? new Set(feriados)
			: null;
	}, [data]);

	const agentesData = useMemo(
		() => data?.painel?.agentes?.result || {},
		[data],
	);

	return {
		allData,
		agentesData,
		feriadosSet,
		forcaTarefa,
		loading: enabled ? loading : false,
		fbStatus: resolveFbStatus(error, loading),
		lastUpdate,
	};
}
