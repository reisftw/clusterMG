import { describe, expect, it } from "vitest";
import { buildStandardDashboardData } from "./dashboardAdapter";

describe("buildStandardDashboardData", () => {
  it("adapta o snapshot real sem criar regras de negócio paralelas", () => {
    const data = buildStandardDashboardData({
      dashboard: {
        agHojeTotal: 12,
        agProximosTotal: 53,
        pctAgendamentosHoje: 23,
        totalMatches: 495,
        totalMatchesRegionais: 453,
        totalMatchesAgentes: 42,
        metaSempreTile: {
          value: "7,5%",
          helper: "Sempre",
          pace: { status: "low" },
        },
        metaOnnetTile: {
          value: "14,3%",
          helper: "Onnet",
          pace: { status: "ok" },
        },
        metaConsolidadaTile: {
          value: "9,5%",
          helper: "Todos",
          pace: { status: "neutral" },
        },
        entregasDiaAnterior: {
          dayLabel: "Dia 03",
          items: [{ label: "Equipe técnica", total: 28 }],
        },
        recentDeliveries: [
          { month: "Novembro", total: 2673, percent: 90, hit: true },
        ],
        cidadesOS: [],
        atendentes: [{ label: "RETORNINHO", total: 45 }],
        regionaisOS: [],
        entregasDiarias: [{ dia: 3, total: 156 }],
        entregasRegionais: [{ label: "NORTE DE MINAS", total: 33, meta: 110 }],
        regionalDaysRemaining: 7,
        mapaSnapshot: { kpis: { pendente: 8597 } },
        insights: [],
      },
      diarioBoardData: { currentWeek: { fines: 2 }, totals: { monthFines: 8 } },
      operationalSummary: {
        date: "2026-12-04",
        date: "2026-12-03",
        dailyProduction: { total: 120 },
        activeTechniciansTotal: 45,
        topOpenedCities: [{ label: "Lavras", total: 10 }],
        topClosedCities: [{ label: "Sete Lagoas", total: 8 }],
        topTechnicians: [{ label: "Técnico", total: 5 }],
        activeOpenPendingTotal: 8597,
        weeklyProduction: {
          total: 308,
          averagePerDay: 102.7,
          week: 1,
          days: [],
        },
        hourlyProduction: [],
        hourlyEvolution: [],
        dailyCancellations: { total: 4 },
      },
      patrimonioData: {
        portfolioStatus: {
          PENDING: { currentValue: 2500830, equipment: 14120 },
        },
      },
    });

    expect(data.kpis.map((item) => item.status).slice(3)).toEqual([
      "negative",
      "positive",
      "neutral",
    ]);
    expect(data.highlights[0]).toEqual({ label: "FECHAMENTOS", value: 120 });
    expect(data.patrimony.value).toContain("2.500.830");
    expect(data.regional[0].detail).toBe("RITMO NECESSÁRIO: 11.0 O.S/DIA");
  });

  it("aceita resumo operacional sem data valida", () => {
    expect(() =>
      buildStandardDashboardData({
        dashboard: {},
        operationalSummary: {
          date: "Invalid Date",
          hourlyEvolution: [],
          hourlyProduction: [],
        },
      }),
    ).not.toThrow();
  });
});
