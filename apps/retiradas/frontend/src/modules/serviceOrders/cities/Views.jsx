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
		const chart = new Chart(canvas.current, {
			type: "bar",
			data: {
				labels: series.map((x) => (pareto ? x[0] : x[0].slice(8))),
				datasets: [
					{
						label: pareto ? "Déficit por município" : "Retiradas por dia",
						data: series.map((x) => x[1]),
						backgroundColor: "#087ca4",
						borderRadius: 4,
					},
					...(pareto
						? [
								{
									label: "Percentual acumulado",
									type: "line",
									borderColor: "#cf6310",
									pointRadius: 1,
									yAxisID: "right",
									data: series.map((x) => ((sum += x[1]) * 100) / total),
								},
							]
						: []),
				],
			},
			options: {
				responsive: true,
				maintainAspectRatio: false,
				scales: {
					y: { beginAtZero: true },
					...(pareto
						? {
								right: {
									position: "right",
									beginAtZero: true,
									grid: { display: false },
								},
							}
						: {}),
				},
			},
		});
		return () => chart.destroy();
	}, [series, pareto]);
	return series.length ? (
		<div style={{ height: 250 }}>
			<canvas ref={canvas} />
		</div>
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
							<h2>Escopo · {data.month}</h2>
							<select
								multiple
								size={8}
								aria-label="Selecionar escopos"
								value={keys}
								onChange={(e) =>
									pick([...e.target.selectedOptions].map((x) => x.value))
								}
							>
								{scopes.map((r) => (
									<option key={r.key} value={r.key}>
										{label(r)} · {r.target ? r.target + "%" : "Sem meta"}{" "}
										{r.origin && r.origin !== r.key ? "(herdada)" : ""}
									</option>
								))}
							</select>
							<p>{selected.map(label).join(", ")}</p>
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
									<button type="submit" disabled={!keys.length}>Salvar meta</button>
									<button
										type="button"
										disabled={!keys.length}
										onClick={() => save("target", null)}
									>
										Remover personalização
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
									<button type="submit" disabled={keys.length !== 1}>Registrar plano</button>
								</form>
							)}
						</section>
					)}
					{p.calendar && (
						<section>
							<h2>Calendário operacional</h2>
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
										<label key={name}>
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
								<button type="submit">Salvar calendário</button>
							</form>
						</section>
					)}
					{p.alerts && (
						<section>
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
					<h2>Últimas alterações</h2>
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
