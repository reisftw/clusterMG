import React, { useEffect, useMemo, useState } from "react";
import { buildStandardDashboardData } from "../standard-v2/dashboardAdapter";
import { dashboard as renderDashboard } from "./layout.mjs";
import "./revo.css";

const HIGHLIGHT_ROTATION_MS = 10_000;

export default function RevoChristmasDashboard({ source }) {
  const [highlightTab, setHighlightTab] = useState(0);
  const [showDailyProduction, setShowDailyProduction] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setHighlightTab((current) => (current + 1) % 3),
      HIGHLIGHT_ROTATION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [highlightTab]);

  const data = useMemo(() => {
    const next = buildStandardDashboardData({
      ...source,
      highlightTab,
      onHighlightTab: setHighlightTab,
    });
    const today = next.week.items.find((item) => item.isCurrent);
    next.week = showDailyProduction
      ? {
          title: "PRODUÇÃO DO DIA",
          total: today?.value ?? 0,
          detail: today?.label ? `Referência ${today.label}` : "Sem produção hoje",
          items: [],
        }
      : { ...next.week, title: "PRODUÇÃO SEMANAL" };
    next.onWeekToggle = () => setShowDailyProduction((current) => !current);
    return next;
  }, [source, highlightTab, showDailyProduction]);

  return renderDashboard(
    (type, props, ...children) => React.createElement(type, props, ...children),
    data,
    "/themes/christmas-v2/treno-completo.png",
    {
      tree: "/themes/christmas-v2/arvore.png",
      village: "/themes/christmas-v2/vila-completa.png",
    },
  );
}
