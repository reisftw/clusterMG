import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dashboard } from "./layout.mjs";

describe("painel Natal V2.2", () => {
  it("mantém os 20 cards e os elementos visuais aprovados", () => {
    const data = {
      live: true,
      time: "10:00",
      updated: "10:00",
      highlightTab: 0,
      highlightTitle: "FECHAMENTOS POR CIDADE",
      highlights: [],
      highlightRows: [],
      match: [],
      week: {
        total: 8,
        detail: "Semana atual",
        items: [{ label: "Hoje", value: 8, isCurrent: true }],
      },
      hours: [],
      kpis: Array.from({ length: 6 }, (_, index) => ({
        label: `KPI ${index}`,
        value: 0,
        detail: "Sem dados",
        icon: "target",
      })),
      operation: { day: "Hoje", items: [] },
      history: [],
      cities: [],
      schedule: [],
      open: [],
      regional: [],
      days: {
        total: 8,
        detail: "ENTREGAS HOJE",
        items: [{ label: "Hoje", value: 8, isCurrent: true }],
      },
      cancel: { value: 0, detail: "clientes cancelados hoje." },
      fines: { value: 0, detail: "NA SEMANA ATUAL" },
      patrimony: { value: "R$ 0", detail: "0 equipamentos" },
      notice: "Operação atualizada.",
    };

    const markup = renderToStaticMarkup(
      dashboard(React.createElement, data, "/treno.png", {
        tree: "/arvore.png",
        village: "/vila.png",
      }),
    );

    expect(markup.match(/data-card=/g)).toHaveLength(20);
    expect(markup).toContain("rv-dashboard rv-natal");
    expect(markup).toContain("rv-snowfall");
    expect(markup.match(/rv-bar-slot is-current/g)).toHaveLength(2);
    expect(markup).toContain("/treno.png");
    expect(markup).toContain("/arvore.png");
    expect(markup).toContain("/vila.png");
    expect(markup).toContain("AVISOS DO POLO NORTE");
  });
});
