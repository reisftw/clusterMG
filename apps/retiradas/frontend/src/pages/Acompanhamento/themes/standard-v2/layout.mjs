// Pure presentation. Pass React.createElement or a DOM adapter.
export function dashboard(
  h,
  d,
  asset = "./assets/retorninho.png",
  logoAsset = "/brand/revo/revo_logo_horizontal_light.svg",
) {
  const E = (tag, props, ...children) =>
    h(
      tag,
      props,
      ...children.flat(Infinity).filter((v) => v !== null && v !== undefined),
    );
  const div = (cls, ...c) => E("div", { className: cls }, ...c),
    txt = (cls, t) => E("span", { className: cls }, t);
  const icons = {
    trophy:
      "M8 21h8 M12 17v4 M7 3h10v6a5 5 0 0 1-10 0z M7 5H3v2a5 5 0 0 0 5 5 M17 5h4v2a5 5 0 0 1-5 5",
    calendar: "M4 5h16v16H4z M8 3v5 M16 3v5 M4 10h16 M9 15l2 2 4-4",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l4 2",
    target:
      "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10 M12 11v2",
    pin: "M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12z M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
    chart: "M3 20h18 M5 17v-5 M10 17V8 M15 17v-9 M20 17V3",
    route: "M5 5h11a4 4 0 0 1 0 8H8a4 4 0 0 0 0 8h11 M5 3v4 M19 19v4",
    layers: "M12 3 2 8l10 5 10-5z M2 12l10 5 10-5 M2 16l10 5 10-5",
    alert: "M12 3 2 20h20z M12 9v5 M12 17v1",
    money:
      "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0",
    notice: "M3 9h5l12-6v18L8 15H3z M8 15l2 6",
  };
  const icon = (k) =>
    E(
      "svg",
      {
        viewBox: "0 0 24 24",
        className: "rv-icon",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.8,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": true,
      },
      E("path", { d: icons[k] || icons.chart }),
    );
  const heading = (name, k, extra) =>
    div(
      "rv-heading",
      icon(k),
      txt("", name),
      extra ? txt("rv-muted rv-heading-extra", extra) : null,
    );
  const card = (id, title, k, ...c) =>
    E(
      "section",
      { className: "rv-card rv-" + id, "data-card": id },
      title ? heading(title, k) : null,
      ...c,
    );
  const num = (v) =>
    v === null || v === undefined
      ? "—"
      : typeof v === "number"
        ? v.toLocaleString("pt-BR")
        : v;
  const rank = (items = [], regional = false) =>
    div(
      "rv-rank",
      items.length
        ? items.map((x, i) =>
            E(
              "div",
              { className: "rv-rank-row", key: x.name },
              txt("rv-medal rv-medal-" + (i + 1), i + 1),
              div(
                "rv-rank-content",
                div(
                  "rv-rank-line",
                  txt("rv-name", x.name),
                  txt("rv-value", num(x.value)),
                ),
                div(
                  "rv-track",
                  E("i", {
                    style: {
                      width:
                        Math.max(
                          0,
                          Math.min(
                            100,
                            x.progress ??
                              (Math.max(...items.map((y) => y.value))
                                ? (x.value /
                                    Math.max(...items.map((y) => y.value))) *
                                  100
                                : 0),
                          ),
                        ) + "%",
                    },
                  }),
                ),
                regional ? txt("rv-pace", x.detail ?? "") : null,
              ),
            ),
          )
        : div("rv-empty", "Sem dados disponíveis"),
    );
  const mini = (label, value) =>
    div(
      "rv-mini",
      txt("rv-mini-label", label),
      txt("rv-mini-value", num(value)),
    );
  const kpi = (x, i) =>
    E(
      "section",
      {
        key: x.label,
        className: "rv-card rv-kpi rv-kpi-" + (x.status || "neutral"),
        "data-card": "kpi-" + i,
      },
      div("rv-kpi-icon rv-accent-" + (x.accent || "blue"), icon(x.icon)),
      div(
        "rv-kpi-copy",
        txt("rv-kpi-label", x.label),
        txt("rv-kpi-value", num(x.value)),
        txt("rv-kpi-detail", x.detail),
      ),
    );
  const bars = (items = [], kind = "blue", line = false) => {
    const max = Math.max(1, ...items.map((x) => x.value ?? 0));
    return div(
      "rv-chart rv-chart-" + kind,
      items.length
        ? div(
            "rv-chart-plot",
            ...items.map((x, i) =>
              E(
                "div",
                {
                  className: `rv-bar-slot${x.isCurrent ? " is-current" : ""}`,
                  key: x.label,
                },
                div(
                  "rv-bar-space",
                  E(
                    "div",
                    {
                      className: "rv-bar",
                      style: { height: (x.value / max) * 76 + "%" },
                    },
                    txt("rv-bar-value", num(x.value)),
                  ),
                ),
                txt("rv-bar-label", x.label),
              ),
            ),
            line && items.length > 1
              ? E(
                  "svg",
                  {
                    className: "rv-chart-line",
                    viewBox: "0 0 100 100",
                    preserveAspectRatio: "none",
                  },
                  E("polyline", {
                    points: items
                      .map(
                        (x, i) =>
                          `${((i + 0.5) / items.length) * 100},${100 - (x.value / max) * 76}`,
                      )
                      .join(" "),
                    fill: "none",
                    stroke: "#e2efff",
                    strokeWidth: 1,
                    vectorEffect: "non-scaling-stroke",
                  }),
                )
              : null,
          )
        : div("rv-empty", "Sem entregas no período"),
    );
  };
  const compact = (id, title, k, value, detail, extra) =>
    card(
      id,
      title,
      k,
      div(
        "rv-compact-body",
        txt("rv-compact-value", num(value)),
        div("rv-compact-detail", detail, extra ? txt("rv-extra", extra) : null),
      ),
    );
  return E(
    "main",
    { className: "rv-dashboard" },
    E(
      "header",
      { className: "rv-header" },
      div(
        "rv-brand",
        E("img", {
          src: logoAsset,
          className: "rv-logo-official",
          alt: "REVO",
        }),
      ),
      div(
        "rv-header-title",
        txt("rv-eyebrow", "ACOMPANHAMENTO AO VIVO"),
        E("h1", null, "SALA DE AGENDAMENTOS"),
      ),
      div(
        "rv-live",
        txt("rv-live-dot " + (d.live === false ? "rv-off" : ""), ""),
        txt("rv-live-label", d.live === false ? "OFFLINE" : "AO VIVO"),
        txt(
          "rv-live-time",
          `${d.time ?? "—"} · Atualizado ${d.updated ?? "—"}`,
        ),
        E(
          "button",
          {
            type: "button",
            className: "rv-settings",
            onClick: d.onSettings,
            "aria-label": "Configurações",
          },
          "⚙",
        ),
      ),
    ),
    div(
      "rv-grid",
      div(
        "rv-left",
        card(
          "highlights",
          "DESTAQUES DO DIA",
          "trophy",
          div(
            "rv-mini-grid",
            ...(d.highlights ?? []).map((x) => mini(x.label, x.value)),
          ),
          div(
            "rv-tabs",
            ...["FECHAMENTOS", "TÉCNICOS", "ABERTURAS"].map((x, i) =>
              E(
                "button",
                {
                  type: "button",
                  key: x,
                  className: i === (d.highlightTab ?? 0) ? "rv-active" : "",
                  onClick: () => d.onHighlightTab?.(i),
                },
                x,
              ),
            ),
          ),
          heading(d.highlightTitle ?? "FECHAMENTOS POR CIDADE", "pin"),
          rank(d.highlightRows),
        ),
        card(
          "match",
          "MATCH E OPORTUNIDADES",
          "route",
          div(
            "rv-mini-grid",
            ...(d.match ?? []).map((x) => mini(x.label, x.value)),
          ),
        ),
        card(
          "week",
          d.week?.title ?? "PRODUÇÃO SEMANAL",
          "calendar",
          div(
            "rv-total",
            txt("rv-big", num(d.week?.total)),
            txt("rv-muted", d.week?.detail),
          ),
          d.week?.title === "PRODUÇÃO DO DIA" ? null : bars(d.week?.items),
          d.onWeekToggle
            ? E(
                "button",
                { type: "button", className: "rv-week-switch", onClick: d.onWeekToggle },
                d.week?.title === "PRODUÇÃO DO DIA" ? "Ver semana" : "Ver dia",
              )
            : null,
        ),
        card(
          "hours",
          "ENTREGAS POR HORÁRIO",
          "clock",
          div(
            "rv-hours-grid",
            ...(d.hours ?? []).map((x) =>
              div(
                "rv-hour",
                txt("rv-muted", x.label),
                txt(
                  "rv-hour-value rv-text-" + (x.status || "neutral"),
                  num(x.value),
                ),
              ),
            ),
          ),
        ),
      ),
      div(
        "rv-main",
        div("rv-kpis", ...(d.kpis ?? []).map(kpi)),
        div(
          "rv-lower",
          div(
            "rv-middle",
            div(
              "rv-top-middle",
              card(
                "operation",
                null,
                null,
                heading("ENTREGA DA OPERAÇÃO", "route", d.operation?.day),
                div(
                  "rv-operation-inner",
                  div(
                    "rv-operation-metrics",
                    ...(d.operation?.items ?? []).map((x) =>
                      mini(x.label, x.value),
                    ),
                  ),
                  div("rv-mascot", E("img", { src: asset, alt: "Retorninho" })),
                ),
              ),
              card(
                "history",
                "ÚLTIMAS ENTREGAS",
                "calendar",
                div(
                  "rv-history-list",
                  ...(d.history ?? []).map((x) =>
                    div(
                      "rv-history-row",
                      div(
                        "rv-rank-line",
                        txt("", x.label),
                        txt("rv-value", num(x.value)),
                      ),
                      div(
                        "rv-track rv-track-" + (x.status || "neutral"),
                        E("i", {
                          style: {
                            width:
                              Math.max(0, Math.min(100, x.progress ?? 0)) + "%",
                          },
                        }),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            div(
              "rv-bottom-middle",
              card(
                "cities",
                "CIDADES COM MAIS O.S. ABERTA",
                "pin",
                rank(d.cities),
              ),
              div(
                "rv-center-stack",
                card(
                  "schedule",
                  "RANKING DE AGENDAMENTO",
                  "trophy",
                  rank(d.schedule),
                ),
                card(
                  "days",
                  "ENTREGAS POR DIA",
                  "chart",
                  div(
                    "rv-total",
                    txt("rv-big", num(d.days?.total)),
                    txt("rv-muted", d.days?.detail),
                  ),
                  bars(d.days?.items, "orange", true),
                ),
              ),
              div(
                "rv-right-stack",
                card(
                  "open",
                  "REGIONAIS COM MAIS RETIRADAS EM ABERTO",
                  "layers",
                  rank(d.open),
                ),
                compact(
                  "cancel",
                  "CANCELADOS DO DIA",
                  "alert",
                  d.cancel?.value,
                  d.cancel?.detail,
                  d.cancel?.extra,
                ),
                compact(
                  "fines",
                  "MULTAS LANÇADAS",
                  "alert",
                  d.fines?.value,
                  d.fines?.detail,
                  d.fines?.extra,
                ),
                compact(
                  "patrimony",
                  "PATRIMÔNIO PENDENTE",
                  "money",
                  d.patrimony?.value,
                  d.patrimony?.detail,
                  d.patrimony?.extra,
                ),
              ),
            ),
          ),
          card(
            "regional",
            "ENTREGAS POR REGIONAL",
            "pin",
            rank(d.regional, true),
          ),
        ),
      ),
    ),
    E(
      "footer",
      { className: "rv-footer" },
      div("rv-footer-label", icon("notice"), "AVISOS"),
      div(
        "rv-footer-track",
        div(
          "rv-footer-marquee",
          div("rv-footer-message", d.notice ?? ""),
          E(
            "div",
            { className: "rv-footer-message", "aria-hidden": true },
            d.notice ?? "",
          ),
        ),
      ),
    ),
  );
}
