import {
	Search,
	Target,
	CalendarDays,
	BellRing,
	History,
	Check,
	Undo2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { requestVpsApi } from "../../../services/vpsApiClient";

export function Trend({ row, rows, pareto = false }) {
	const canvas = useRef(null);
	const series = pareto
		? rows
				.filter((x) => x.deficit > 0)
				.sort((a, b) => b.deficit - a.deficit)
				.map((x) => [x.city, x.deficit])
		: Object.entries(row.daily).sort(([a], [b]) => a.localeCompare(b));
	useEffect(() => {
		if (!canvas.current || !series.length) return;
		const total = series.reduce((sum, x) => sum + x[1], 0);
		let sum = 0;
		const context = canvas.current.getContext("2d");
		const gradient = context.createLinearGradient(0, 0, 0, 245);
		gradient.addColorStop(0, pareto ? "#175af5" : "rgba(23,90,245,.26)");
		gradient.addColorStop(1, pareto ? "#76aaff" : "rgba(23,90,245,.015)");
		const axis = {
			border: { display: false },
			grid: { color: "#e8eef6" },
			ticks: { color: "#627594", precision: 0, padding: 8 },
		};
		const chart = new Chart(context, {
			type: pareto ? "bar" : "line",
			data: {
				labels: series.map((x) => (pareto ? x[0] : x[0].slice(8))),
				datasets: [
					{
						label: pareto ? "Déficit" : "Entregas",
						data: series.map((x) => x[1]),
						backgroundColor: gradient,
						borderRadius: 5,
						maxBarThickness: 34,
						borderColor: "#175af5",
						borderWidth: pareto ? 0 : 3,
						tension: 0.28,
						fill: !pareto,
						pointBackgroundColor: (ctx) =>
							ctx.dataIndex === series.length - 1 ? "#ff8000" : "#175af5",
						pointBorderColor: "white",
						pointBorderWidth: 2,
						pointRadius: (ctx) =>
							ctx.dataIndex === series.length - 1 ? 6 : 3.5,
						order: 2,
					},
					...(pareto
						? [
								{
									label: "Acumulado",
									type: "line",
									borderWidth: 2.5,
									borderColor: "#ed7800",
									backgroundColor: "#ed7800",
									pointRadius: series.length > 20 ? 0 : 3,
									yAxisID: "right",
									data: series.map((x) => ((sum += x[1]) * 100) / total),
									order: 1,
								},
							]
						: []),
				],
			},
			options: {
				locale: "pt-BR",
				responsive: true,
				maintainAspectRatio: false,
				animation: false,
				interaction: { intersect: false, mode: "index" },
				plugins: {
					legend: { display: false },
					tooltip: {
						backgroundColor: "#0b2546",
						padding: 12,
						cornerRadius: 8,
						callbacks: {
							label: (item) =>
								item.dataset.label +
								": " +
								item.formattedValue +
								(item.dataset.yAxisID === "right" ? "%" : ""),
						},
					},
				},
				scales: {
					x: {
						border: { display: false },
						grid: { display: false },
						ticks: {
							color: "#627594",
							maxRotation: 0,
							maxTicksLimit: pareto ? 4 : 12,
							callback(index) {
								const label = series[index][0];
								const t = pareto ? label : label.slice(8);
								if (!pareto || t.length <= 12) return t;
								const lines = [""];
								for (const word of t.split(" ")) {
									const last = lines.length - 1;
									if (lines[last] && lines[last].length + word.length >= 12) lines.push(word);
									else lines[last] = (lines[last] + " " + word).trim();
								}
								return lines;
							},
						},
					},
					y: { ...axis, beginAtZero: true },
					...(pareto
						? {
								right: {
									...axis,
									position: "right",
									min: 0,
									max: 100,
									grid: { display: false },
									ticks: {
										color: "#a45300",
										stepSize: 25,
										callback: (v) => v + "%",
									},
								},
							}
						: {}),
				},
			},
		});
		return () => chart.destroy();
	}, [series, pareto]);
	return series.length ? (
		<>
			<div className="ci-legend">
				<span>{pareto ? "Déficit por cidade" : "Entregas por dia"}</span>
				{pareto && <span>Acumulado (%)</span>}
			</div>
			<div className="ci-plot">
				<canvas
					ref={canvas}
					aria-label={pareto ? "Pareto do déficit" : "Evolução de entregas"}
					role="img"
				/>
			</div>
		</>
	) : (
		<p>
			{pareto
				? "Sem déficit calculado."
				: "Sem entregas identificadas neste período."}
		</p>
	);
}
export function CityMap({ rows, open }) {
	const ref = useRef(null);
	const points = rows.filter(
		(r) =>
			r.lat &&
			r.lng &&
			Number(r.lat) >= -34 &&
			Number(r.lat) <= 6 &&
			Number(r.lng) >= -74 &&
			Number(r.lng) <= -33,
	);
	useEffect(() => {
		if (!ref.current) return;
		const map = L.map(ref.current).setView([-18, -45], 6);
		L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
			attribution: "© OpenStreetMap",
		}).addTo(map);
		for (const p of points) {
			const label = document.createElement("span");
			label.textContent =
				p.city +
				" · " +
				p.production +
				" entregas · " +
				(p.churn ?? "—") +
				" cancelamentos";
			L.circleMarker([Number(p.lat), Number(p.lng)], {
				radius: 6 + Math.log1p(p.production),
				color:
					p.target && p.rate != null
						? p.rate >= p.target
							? "#00855d"
							: "#bf5400"
						: "#1667b5",
				fillOpacity: 0.8,
			})
				.bindTooltip(label)
				.on("click", () => open(p.key))
				.addTo(map);
		}
		if (points.length)
			map.fitBounds(
				points.map((r) => [Number(r.lat), Number(r.lng)]),
				{ maxZoom: 12, padding: [25, 25] },
			);
		return () => map.remove();
	}, [points, open]);
	return (
		<section>
			<h2>Mapa de desempenho</h2>
			<p>
				{points.length} municípios georreferenciados ·{" "}
				{rows.length - points.length} sem coordenadas válidas · Posições
				aproximadas com base no Maps
			</p>
			<div ref={ref} style={{ height: "55vh", zIndex: 0 }} />
		</section>
	);
}
const kinds = {
	target: "Meta",
	calendar: "Calendário",
	alerts: "Alerta",
	plan: "Plano",
	close: "Fechamento",
	reopen: "Reabertura",
};
function ScopePicker({ data, keys, pick }) {
	const [tab, setTab] = useState(0);
	const [query, search] = useState("");
	const groups = [[data.overall], data.regions, data.cities];
	const normalize = (value) =>
		value
			.normalize("NFD")
			.replace(/[\u0300-\u036f]/g, "")
			.toLowerCase();
	const options = groups[tab].filter((r) =>
		normalize([r.city, r.name, r.uf].join(" ")).includes(
			normalize(query.trim()),
		),
	);
	return (
		<div className="ci-picker">
			<div className="ci-tabs">
				{["Geral", "Regionais", "Cidades"].map((t, i) => (
					<button
						type="button"
						key={t}
						aria-pressed={tab === i}
						onClick={() => {
							if (tab !== i) {
								setTab(i);
								search("");
								pick(i === 0 ? ["global"] : []);
							}
						}}
					>
						{t}
					</button>
				))}
			</div>
			{tab !== 0 && (
				<label className="ci-find">
					<Search size={16} />
					<input
						type="search"
						placeholder={
							tab === 1 ? "Pesquisar regional" : "Pesquisar cidade ou regional"
						}
						value={query}
						onChange={(e) => search(e.target.value)}
					/>
				</label>
			)}
			<div className="ci-options">
				{options.map((r) => (
					<label key={r.key}>
						<input
							type="checkbox"
							checked={keys.includes(r.key)}
							onChange={(e) =>
								pick(
									e.target.checked
										? [...keys, r.key]
										: keys.filter((k) => k !== r.key),
								)
							}
						/>
						<span>
							{r.city || r.name}
							{r.city && <small>{r.name}</small>}
						</span>
						{r.origin && r.origin !== r.key && <small>Herdada</small>}
						<b>
							{r.target ? r.target.toLocaleString("pt-BR") + "%" : "Sem meta"}
						</b>
					</label>
				))}
				{!options.length && <p>Nenhum resultado.</p>}
			</div>
			{tab !== 0 && (
				<div className="ci-actions">
					<button
						type="button"
						disabled={!options.length}
						onClick={() =>
							pick([...new Set([...keys, ...options.map((r) => r.key)])])
						}
					>
						Selecionar resultados
					</button>
					<button type="button" onClick={() => pick([])}>
						Limpar
					</button>
				</div>
			)}
		</div>
	);
}
export function Settings({ data, url, done }) {
	const p = data.permissions;
	const [keys, pick] = useState(["global"]);
	const [saving, setSaving] = useState(false),
		[notice, setNotice] = useState("");
	const scopes = [data.overall, ...data.regions, ...data.cities];
	const label = (r) => (r.city ? r.city + " · " + r.name : r.name);
	const selected = scopes.filter((r) => keys.includes(r.key));
	async function save(kind, value) {
		const scope = kind === "target" || kind === "plan" ? keys : ["global"];
		if (
			!window.confirm(
				kinds[kind] +
					" · " +
					data.month +
					" · " +
					scope.length +
					" seleção(ões). Confirmar alteração?",
			)
		)
			return;
		setSaving(true);
		try {
			await requestVpsApi(url, {
				method: "POST",
				body: JSON.stringify({ kind, keys: scope, value }),
			});
			setNotice("Alteração registrada.");
			done();
		} catch (e) {
			setNotice(e.message);
		} finally {
			setSaving(false);
		}
	}
	function submit(kind, parse) {
		return (e) => {
			e.preventDefault();
			void save(kind, parse(new FormData(e.currentTarget)));
		};
	}
	return (
		<fieldset disabled={saving}>
			<p role="status">{notice}</p>
			{!data.closed && (
				<>
					{(p.target || p.plan) && (
						<section>
							<h2>
								<Target />
								Metas e planos de ação
							</h2>
							<div className="ci-config">
								<ScopePicker data={data} keys={keys} pick={pick} />
								<div className="ci-editor">
									<small>Seleção atual · {selected.length}</small>
									<strong>
										{selected.map(label).join(", ") ||
											"Nenhum local selecionado"}
									</strong>
									{p.target && (
										<form
											onSubmit={submit("target", (f) => Number(f.get("value")))}
										>
											<label>
												Meta (%){" "}
												<input
													required
													name="value"
													type="number"
													min="0.01"
													max="10000"
													step="0.01"
												/>
											</label>
											<button type="submit" disabled={!keys.length}>
												<Check size={16} />
												Salvar meta
											</button>
											<button
												type="button"
												disabled={!keys.length}
												onClick={() => save("target", null)}
											>
												<Undo2 size={16} />
												Restaurar padrão
											</button>
										</form>
									)}
									{p.plan && (
										<form onSubmit={submit("plan", (f) => f.get("value"))}>
											<textarea
												name="value"
												maxLength={2000}
												required
												placeholder="Justificativa e plano de ação"
											/>
											<button type="submit" disabled={keys.length !== 1}>
												Registrar plano
											</button>
										</form>
									)}
								</div>
							</div>
						</section>
					)}
					{p.calendar && (
						<section>
							<h2>
								<CalendarDays />
								Calendário operacional
							</h2>
							<form
								onSubmit={submit("calendar", (f) => ({
									weekdays: f.getAll("weekday").map(Number),
									holidays: String(f.get("days"))
										.split(",")
										.map((x) => x.trim())
										.filter(Boolean),
								}))}
							>
								{["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map(
									(name, i) => (
										<label className="ci-day" key={name}>
											<input
												name="weekday"
												type="checkbox"
												value={i}
												defaultChecked={data.calendar?.weekdays.includes(i)}
											/>
											{name}
										</label>
									),
								)}
								<label>
									Feriados (AAAA-MM-DD, separados por vírgula){" "}
									<input
										name="days"
										defaultValue={data.calendar?.holidays.join(", ")}
									/>
								</label>
								<button type="submit">
									<Check size={16} />
									Salvar calendário
								</button>
							</form>
						</section>
					)}
					{p.alerts && (
						<section>
							<h2>
								<BellRing />
								Central de atenção
							</h2>
							<form onSubmit={submit("alerts", (f) => Number(f.get("value")))}>
								<label>
									Déficit mínimo de atenção{" "}
									<input
										type="number"
										name="value"
										defaultValue={data.threshold}
										min={1}
										required
									/>
								</label>
								<button type="submit">Salvar alerta</button>
							</form>
						</section>
					)}
					{p.close && (
						<button type="button" onClick={() => save("close", null)}>
							Fechar competência
						</button>
					)}
				</>
			)}
			{data.closed && p.reopen && (
				<form onSubmit={submit("reopen", (f) => f.get("reason"))}>
					<input required name="reason" placeholder="Justificativa" />
					<button type="submit">Reabrir competência</button>
				</form>
			)}
			{data.history && (
				<section>
					<h2>
						<History />
						Últimas alterações
					</h2>
					{data.history.map((event, i) => (
						<p key={i}>
							{new Date(event.recorded_at).toLocaleString("pt-BR")} ·{" "}
							{event.actor} · {kinds[event.kind]} ·{" "}
							{scopes
								.filter((r) => r.key === event.scope_key)
								.map(label)
								.join(" ")}{" "}
							·{" "}
							{event.kind === "calendar"
								? event.value.holidays.join(", ")
								: event.value}
						</p>
					))}
				</section>
			)}
		</fieldset>
	);
}
