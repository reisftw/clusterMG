import { useEffect, useMemo, useState } from "react";
import { buildStandardDashboardData } from "./dashboardAdapter";

const PRODUCTION_ROTATION_MS = 30_000;

export function useRotatingProduction(source, highlightTab, onHighlightTab) {
  const [showDailyProduction, setShowDailyProduction] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setShowDailyProduction((current) => !current),
      PRODUCTION_ROTATION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [showDailyProduction]);

  return useMemo(() => {
    const next = buildStandardDashboardData({
      ...source,
      highlightTab,
      onHighlightTab,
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
  }, [source, highlightTab, onHighlightTab, showDailyProduction]);
}
