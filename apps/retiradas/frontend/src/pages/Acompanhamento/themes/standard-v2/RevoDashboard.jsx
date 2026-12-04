import React, { useEffect, useMemo, useState } from "react";
import { dashboard as renderDashboard } from "./layout.mjs";
import { buildStandardDashboardData } from "./dashboardAdapter";
import "./revo.css";

const HIGHLIGHT_ROTATION_MS = 10_000;

export default function RevoDashboard({ source }) {
  const [highlightTab, setHighlightTab] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setHighlightTab((current) => (current + 1) % 3),
      HIGHLIGHT_ROTATION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [highlightTab]);

  const data = useMemo(
    () =>
      buildStandardDashboardData({
        ...source,
        highlightTab,
        onHighlightTab: setHighlightTab,
      }),
    [source, highlightTab],
  );

  return renderDashboard(
    (type, props, ...children) => React.createElement(type, props, ...children),
    data,
    "/brand/revo/retorninho-standard-v2.png",
    "/brand/revo/revo_logo_horizontal_light.svg",
  );
}
