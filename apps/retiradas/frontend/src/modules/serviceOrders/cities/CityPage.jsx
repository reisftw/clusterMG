import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCw, Download, ChevronRight } from "lucide-react";
import { requestVpsApi, getApiBaseUrl } from "../../../services/vpsApiClient";
import { CityMap, Trend, Settings } from "./Views";
import "./cities.css";

const num = (n) =>
	n == null ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const pct = (n) => (n == null ? "—" : num(n) + "%");
const date = (s) =>
	s
		? new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })
		: "Sem atualização";
const now = () =>
	new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
		.format(new Date())
		.slice(0, 7);
function Summary({ row }) {
	return (
		<div className="ci-summary">
			{[
				["Entregas", num(row.production)],
				["Cancelamentos FTTH · mês anterior", num(row.churn)],
				["Entrega", row.rate == null ? row.basis : pct(row.rate)],
				["Meta", row.target ? pct(row.target) : "Meta não configurada"],
				["Faltam", num(row.deficit)],
			].map(([k, v]) => (
				<div key={k}>
					<small>{k}</small>
					<strong>{v}</strong>
				</div>
			))}
		</div>
	);
}
function Detail({ row, close }) {
	const [extra, setExtra] = useState(0);
	return (
		<section>
			<button onClick={close}>Voltar à lista</button>
			<h2>{row.city || row.name}</h2>
			<Summary row={row} />
			<Trend row={row} />
			<p>
				Ritmo necessário: {num(row.dailyRequired)} por dia · Projeção:{" "}
				{pct(row.projectedRate)} · Excedente: {num(row.surplus)}
			</p>
			<h3>Simulador</h3>
			<label>
				Retiradas adicionais{" "}
				<input
					type="number"
					min="0"
					value={extra}
					onChange={(e) =>
						setExtra(Math.max(0, Math.floor(Number(e.target.value))))
					}
				/>
			</label>{" "}
			Entrega simulada:{" "}
			{row.churn
				? pct(((row.production + extra) * 100) / row.churn)
				: row.basis}
		</section>
	);
}
function Ranking({ rows, open }) {
	const [sort, setSort] = useState("production");
	const [limit, setLimit] = useState(25);
	const sorted = [...rows].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
	return (
		<section>
			<div className="ci-head">
				<h2>Desempenho · {rows.length}</h2>
				<select
					aria-label="Ordenar"
					value={sort}
					onChange={(e) => setSort(e.target.value)}
				>
					{Object.entries({
						production: "Mais entregas",
						churn: "Maior churn",
						rate: "Maior percentual",
						deficit: "Maior déficit",
					}).map(([k, v]) => (
						<option key={k} value={k}>
							{v}
						</option>
					))}
				</select>
			</div>
			<div className="ci-scroll">
				<table>
					<thead>
						<tr>
							{[
								"Posição",
								"Local",
								"Churn",
								"Entregas",
								"Entrega",
								"Meta",
								"Faltam",
							].map((h) => (
								<th key={h}>{h}</th>
							))}
						</tr>
					</thead>
					<tbody>
						{sorted.slice(0, limit).map((r, i) => (
							<tr key={r.key}>
								<td>{i + 1}</td>
								<td>
									<button onClick={() => open(r.key)}>
										{r.city || r.name}
										<ChevronRight size={14} />
									</button>
									{r.city && (
										<small>
											{r.name} · {r.uf}
										</small>
									)}
								</td>
								<td>{num(r.churn)}</td>
								<td>
									<b>{num(r.production)}</b>
								</td>
								<td>{r.rate == null ? r.basis : pct(r.rate)}</td>
								<td>{pct(r.target)}</td>
								<td>{num(r.deficit)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{!rows.length && <p>Nenhum resultado para estes filtros.</p>}
			{sorted.length > limit && (
				<button onClick={() => setLimit(limit + 25)}>Mostrar mais</button>
			)}
		</section>
	);
}
export default function CityPage({ page }) {
	const slug = page.path.split("/").pop();
	const [params, setParams] = useSearchParams();
	const month = params.get("mes") || now(),
		region = params.get("regional") || "",
		search = params.get("busca") || "";
	const url =
		"/service-orders/cities/" + slug + "?month=" + encodeURIComponent(month);
	const [result, setResult] = useState(null),
		[error, setError] = useState(""),
		[reload, refresh] = useState(0);
	const data = result?.url === url ? result.data : null;
	function change(key, value) {
		const next = new URLSearchParams(params);
		next.delete("detalhe");
		if (value) next.set(key, value);
		else next.delete(key);
		setParams(next, { replace: key === "busca" });
	}
	useEffect(() => {
		let active = true,
			busy = false;
		async function load() {
			if (busy || !active) return;
			busy = true;
			try {
				const value = await requestVpsApi(url);
				if (active) {
					setResult({ url, data: value });
					setError("");
				}
			} catch (e) {
				if (active) {
					setResult(null);
					setError(e.message);
				}
			} finally {
				busy = false;
			}
		}
		void load();
		const id = setInterval(() => {
			if (!document.hidden) void load();
		}, 60000);
		window.addEventListener("focus", load);
		return () => {
			active = false;
			clearInterval(id);
			window.removeEventListener("focus", load);
		};
	}, [url, reload]);
	const local = data?.regions.find((r) => r.region === region);
	const cities =
		data?.cities.filter(
			(r) =>
				(!region || r.region === region) &&
				r.city.toLowerCase().includes(search.toLowerCase()),
		) || [];
	const current = local || data?.overall;
	const selected = [...cities, ...(data?.regions || [])].find(
		(r) => r.key === params.get("detalhe"),
	);
	const open = (key) => change("detalhe", key);
	const overview = slug === "visao-geral",
		settings = slug === "configuracoes";
	return (
		<main className="ci-root">
			<small>Ordem de Serviço / Cidades / {page.label}</small>
			<div className="ci-head">
				<h1>{page.label}</h1>
				<label>
					Competência{" "}
					<input
						type="month"
						min="2020-01"
						max="2099-12"
						value={month}
						onChange={(e) => change("mes", e.target.value)}
					/>
				</label>
				{!settings && (
					<select
						aria-label="Regional"
						value={region}
						onChange={(e) => change("regional", e.target.value)}
					>
						<option value="">Todas as regionais</option>
						{data?.regions.map((r) => (
							<option key={r.key} value={r.region}>
								{r.name}
							</option>
						))}
					</select>
				)}
				<button title="Atualizar" onClick={() => refresh((n) => n + 1)}>
					<RefreshCw size={16} />
				</button>
			</div>
			{error && <p role="alert">{error}</p>}
			{!data && !error && (
				<p role="status">Consultando entregas e cancelamentos…</p>
			)}
			{data && (
				<>
					<small>
						Cancelamentos FTTH: {data.churnMonth} · Atualização:{" "}
						{date(data.lastChurn)} · Entregas: {date(data.updated)}{" "}
						{data.closed ? " · Competência fechada" : ""}
					</small>
					{data.incomplete && (
						<p className="ci-warning">
							Conciliação incompleta. Os totais municipais não representam toda
							a operação.
						</p>
					)}
					{overview && data.permissions.quality && (
						<p>
							Produção oficial: {num(data.official)} · Sem conciliação:{" "}
							{num(data.missingProduction)} · Cancelamentos sem vínculo:{" "}
							{num(data.missingChurn)}
						</p>
					)}
					{settings ? (
						<Settings
							data={data}
							url={url}
							key={month}
							done={() => refresh((n) => n + 1)}
						/>
					) : selected ? (
						<Detail row={selected} close={() => open("")} />
					) : (
						<>
							<Summary row={current} />
							{overview && (
								<>
									<section>
										<h2>Evolução diária</h2>
										<Trend row={current} />
										{!region && (
											<p>
												Competência anterior: {num(data.previous.production)}{" "}
												retiradas identificadas · {pct(data.previous.rate)}
											</p>
										)}
										<p>
											Projeção de fechamento: {pct(current.projectedRate)} ·
											Ritmo necessário: {num(current.dailyRequired)} por dia
										</p>
									</section>
									<section>
										<h2>Central de atenção</h2>
										<p>
											{cities.filter((c) => c.deficit >= data.threshold).length}{" "}
											cidades com déficit de pelo menos {num(data.threshold)}{" "}
											retiradas.
										</p>
										<Trend pareto rows={cities} />
									</section>
								</>
							)}
							{slug === "relatorios" && (
								<section>
									<h2>Relatório municipal</h2>
									{["pdf", "excel"].map(
										(k) =>
											data.permissions[k] && (
												<a
													key={k}
													href={
														getApiBaseUrl() +
														url +
														"&export=" +
														k +
														"&region=" +
														encodeURIComponent(region)
													}
												>
													<Download size={16} /> Baixar{" "}
													{k === "pdf" ? "PDF" : "Excel"}
												</a>
											),
									)}
								</section>
							)}
							{["mapa", "municipios"].includes(slug) && (
								<input
									type="search"
									placeholder="Pesquisar cidade"
									aria-label="Pesquisar cidade"
									value={search}
									onChange={(e) => change("busca", e.target.value)}
								/>
							)}
							{slug === "mapa" ? (
								<CityMap rows={cities} open={open} />
							) : (
								<Ranking
									rows={
										overview || slug === "regionais"
											? data.regions.filter(
													(r) => !region || r.region === region,
												)
											: cities
									}
									open={open}
								/>
							)}
						</>
					)}
				</>
			)}
		</main>
	);
}
