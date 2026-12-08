import { buildHourlyEvolution } from "../../../../modules/dashboard/utils/hourlyDeliveryEvolution";

const number = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const metric = (label, value) => ({ label, value: number(value) });

const rank = (items, limit) =>
  (Array.isArray(items) ? items : [])
    .map((item) => ({
      name: String(item?.label || item?.name || "Sem identificação"),
      value: number(item?.total ?? item?.value),
      detail: item?.detail,
    }))
    .filter((item) => item.value > 0)
    .slice(0, limit);

const metaStatus = (status) => {
  if (status === "ok") return "positive";
  if (status === "low") return "negative";
  return "neutral";
};

const formatUpdate = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "aguardando";
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
};

const validDateKey = (value) => {
  const key = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : "";
};

const resolveReferenceDate = (summary) => {
  const direct = validDateKey(summary?.date);
  if (direct) return direct;
  const entries = Array.isArray(summary?.hourlyEvolution)
    ? summary.hourlyEvolution
    : [];
  const fromEntries = entries.map((item) => validDateKey(item?.date)).find(Boolean);
  return fromEntries || new Date().toISOString().slice(0, 10);
};

const buildHighlightSlides = (summary) => [
  {
    title: "FECHAMENTOS POR CIDADE",
    rows: rank(summary?.topClosedCities, 5),
  },
  {
    title: "TÉCNICOS QUE MAIS FECHARAM HOJE",
    rows: rank(summary?.topTechnicians, 5),
  },
  {
    title: "CIDADES COM MAIS ABERTURAS HOJE",
    rows: rank(summary?.topOpenedCities, 5),
  },
];

function buildHours(summary) {
  const comparison = new Map(
    buildHourlyEvolution(
      resolveReferenceDate(summary),
      summary?.hourlyEvolution || [],
    ).hours.map((item) => [item.hour, item]),
  );
  return (summary?.hourlyProduction || []).map((item) => {
    const difference = comparison.get(item.hour)?.difference;
    let status = "neutral";
    if (difference > 0) status = "positive";
    else if (difference < 0) status = "negative";
    else if (difference === 0) status = "equal";
    return { label: item.hour, value: number(item.total), status };
  });
}

function buildKpis(dashboard) {
  const metaTiles = [
    ["SEMPRE", dashboard.metaSempreTile],
    ["ONNET", dashboard.metaOnnetTile],
    ["META DO MÊS", dashboard.metaConsolidadaTile],
  ];
  return [
    {
      label: "HOJE",
      value: number(dashboard.agHojeTotal),
      detail: "agendamentos no dia",
      icon: "calendar",
      accent: "orange",
    },
    {
      label: "PRÓXIMOS 7 DIAS",
      value: number(dashboard.agProximosTotal),
      detail: `${number(dashboard.pctAgendamentosHoje)}% concentrado hoje`,
      icon: "clock",
    },
    {
      label: "MATCHES",
      value: number(dashboard.totalMatches),
      detail: "oportunidades de rota",
      icon: "route",
      accent: "green",
    },
    ...metaTiles.map(([label, tile]) => ({
      label,
      value: tile?.value ?? "--",
      detail: tile?.helper || "Sem meta carregada",
      icon: "target",
      status: metaStatus(tile?.pace?.status),
    })),
  ];
}

export function buildStandardDashboardData({
  dashboard,
  diarioBoardData,
  highlightTab = 0,
  lastRefresh,
  loading,
  now,
  onHighlightTab,
  onOpenConfig,
  operationalSummary,
  patrimonioData,
}) {
  const highlights = buildHighlightSlides(operationalSummary);
  const activeHighlight =
    highlights[highlightTab % highlights.length] || highlights[0];
  const pending = patrimonioData?.portfolioStatus?.PENDING || {};
  const pendingValue = pending.currentValue || pending.referenceValue || 0;
  const weekly = operationalSummary?.weeklyProduction || {};
  const dailyItems = (dashboard.entregasDiarias || []).slice(-7);
  const referenceDate = resolveReferenceDate(operationalSummary);
  const referenceDay = Number(referenceDate.slice(8, 10));
  const currentDailyItem = dailyItems.find(
    (item) => Number(item.dia) === referenceDay,
  );
  const cancellations = operationalSummary?.dailyCancellations || {};
  const regional = (dashboard.entregasRegionais || []).map((item) => {
    const remaining = Math.max(0, number(item.meta) - number(item.total));
    const days = Math.max(1, number(dashboard.regionalDaysRemaining));
    return {
      name: item.label,
      value: number(item.total),
      detail:
        remaining > 0
          ? `RITMO NECESSÁRIO: ${(remaining / days).toFixed(1)} O.S/DIA`
          : "META CUMPRIDA",
    };
  });

  return {
    live: !loading,
    time: formatUpdate(now),
    updated: formatUpdate(lastRefresh),
    onSettings: onOpenConfig,
    onHighlightTab,
    highlightTab,
    highlightTitle: activeHighlight.title,
    highlightRows: activeHighlight.rows,
    highlights: [
      metric("FECHAMENTOS", operationalSummary?.dailyProduction?.total),
      metric("TÉCNICOS", operationalSummary?.activeTechniciansTotal),
      metric(
        "NOVAS O.S.",
        (operationalSummary?.topOpenedCities || []).reduce(
          (sum, item) => sum + number(item.total),
          0,
        ),
      ),
    ],
    match: [
      metric("REGIONAIS", dashboard.totalMatchesRegionais),
      metric("AGENTES", dashboard.totalMatchesAgentes),
      metric(
        "PENDENTES",
        operationalSummary?.activeOpenPendingTotal ??
          dashboard.mapaSnapshot?.kpis?.pendente,
      ),
    ],
    week: {
      total: number(weekly.total ?? diarioBoardData?.currentWeek?.delivered),
      detail:
        weekly.averagePerDay != null
          ? `Média diária: ${weekly.averagePerDay} · Semana ${weekly.week}`
          : `Semana ${diarioBoardData?.currentWeek?.week || "atual"}`,
      items: (weekly.days || diarioBoardData?.weekDays || []).slice(-7).map((item) => ({
        label: String(item.date || "")
          .slice(5)
          .split("-")
          .reverse()
          .join("/"),
        value: number(item.total ?? item.hourlyTotal),
        isCurrent: validDateKey(item.date) === referenceDate,
      })),
    },
    hours: buildHours(operationalSummary),
    kpis: buildKpis(dashboard),
    operation: {
      day: dashboard.entregasDiaAnterior?.dayLabel || "Sem dados",
      items: (dashboard.entregasDiaAnterior?.items || []).map((item) =>
        metric(item.label, item.total),
      ),
    },
    history: (dashboard.recentDeliveries || []).map((item) => ({
      label: item.month,
      value: number(item.total),
      status: item.hit ? "positive" : "negative",
      progress: number(item.percent),
    })),
    cities: rank(
      operationalSummary?.topActiveOpenCities?.length
        ? operationalSummary.topActiveOpenCities
        : dashboard.cidadesOS,
      16,
    ),
    schedule: rank(dashboard.atendentes, 8),
    open: rank(
      operationalSummary?.topActiveOpenRegionals?.length
        ? operationalSummary.topActiveOpenRegionals
        : dashboard.regionaisOS,
      3,
    ),
    days: {
      total: number(currentDailyItem?.total),
      detail: "ENTREGAS HOJE",
      items: dailyItems.map((item) => ({
        label: `DIA ${item.dia}`,
        value: number(item.total),
        isCurrent: Number(item.dia) === referenceDay,
      })),
    },
    cancel: {
      value: number(cancellations.total),
      detail:
        number(cancellations.total) === 1
          ? "cliente cancelado hoje."
          : "clientes cancelados hoje.",
      extra: `Atualizado ${formatUpdate(cancellations.updatedAt)}`,
    },
    fines: {
      value: number(diarioBoardData?.currentWeek?.fines),
      detail: "NA SEMANA ATUAL",
      extra: `${number(diarioBoardData?.totals?.monthFines)} no mês`,
    },
    patrimony: {
      value: new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL",
        maximumFractionDigits: 0,
      }).format(number(pendingValue)),
      detail: `${number(pending.equipment).toLocaleString("pt-BR")} equipamentos aguardando recuperação`,
    },
    regional,
    notice: dashboard.insights?.length
      ? dashboard.insights.join("  |  ")
      : "Informações atualizadas para apoiar as decisões da operação.",
  };
}
