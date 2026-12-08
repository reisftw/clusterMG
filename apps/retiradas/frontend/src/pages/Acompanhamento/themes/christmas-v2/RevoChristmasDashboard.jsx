import React, { useEffect, useState } from "react";
import { useRotatingProduction } from "../standard-v2/useRotatingProduction";
import { dashboard as renderDashboard } from "./layout.mjs";
import "./revo.css";

const HIGHLIGHT_ROTATION_MS = 10_000;

export default function RevoChristmasDashboard({ source }) {
  const [highlightTab, setHighlightTab] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setHighlightTab((current) => (current + 1) % 3),
      HIGHLIGHT_ROTATION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [highlightTab]);

  const data = useRotatingProduction(source, highlightTab, setHighlightTab);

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
