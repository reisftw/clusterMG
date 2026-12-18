import {
	PackageCheck,
	Users,
	Percent,
	Target,
	Flag,
	ChartNoAxesCombined,
	ChartColumn,
	Trophy,
	TriangleAlert,
	Clock3,
	MapPinned,
} from "lucide-react";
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
function IndicatorGuide() {
	return <details className="ci-guide">
		<summary>Como ler os indicadores</summary>
		<dl>
			<div><dt>Entregas</dt><dd>Recuperações de agentes autorizados, técnicos e regionais, pela data de contabilização. Entregas em loja não entram nas taxas, metas nem nos rankings.</dd></div>
			<div><dt>Cancelamentos FTTH</dt><dd>Contratos de fibra cancelados no mês anterior, somando SEMPRE e ONNET.</dd></div>
			<div><dt>Taxa de entrega</dt><dd>Entregas divididas pelos cancelamentos FTTH, vezes 100. Pode superar 100% porque também entram retiradas de contratos antigos.</dd></div>
			<div><dt>Meta e faltam</dt><dd>A meta aplicada à base define o volume necessário, arredondado para cima. Faltam as entregas para alcançar esse volume. No ranking, o traço laranja indica a meta e a barra verde indica que ela foi atingida.</dd></div>
			<div><dt>Evolução diária</dt><dd>Cada ponto mostra as entregas daquele dia. O ponto laranja destaca o último dia com registro, que pode estar em andamento.</dd></div>
			<div><dt>Déficit por cidade</dt><dd>As barras mostram quanto falta para cada cidade bater a própria meta, do maior déficit para o menor. O excedente de outra cidade não reduz essa barra.</dd></div>
			<div><dt>Acumulado (%)</dt><dd>A linha laranja soma os déficits da esquerda até a cidade selecionada e divide pelo déficit de todas as cidades do gráfico. Se faltam 100 entregas e as primeiras cidades precisam de 40 e 25, a linha passa de 40% para 65%.</dd></div>
			<div><dt>Ritmo e projeção</dt><dd>O ritmo é o mínimo diário necessário nos dias operacionais restantes. A projeção estima o fechamento pela média após dois dias operacionais. Sem calendário ou dados suficientes, aparece um traço.</dd></div>
		</dl>
	</details>;
}

function Summary({ row }) {
	return (
		<div className="ci-summary">
			{[
				["Entregas", num(row.production)],
				["Cancelamentos FTTH · mês anterior", num(row.churn)],
				["Taxa de entrega", row.rate == null ? row.basis : pct(row.rate)],
				["Meta", row.target ? pct(row.target) : "Meta não configurada"],
				["Faltam", num(row.deficit)],
			].map(([k, v], i) => {
				const Icon = [PackageCheck, Users, Percent, Target, Flag][i];
				return (
					<div key={k}>
						<small>
							<Icon size={17} />
							{k}
						</small>
						<strong className={String(v).length > 12 ? "ci-long" : ""}>
							{v}
						</strong>
					</div>
				);
			})}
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
function Ranking({ rows, open, municipal = false }) {
	const [sort, setSort] = useState("production");
	const [limit, setLimit] = useState(25);
	const max = Math.max(
		100,
		...rows.map((r) => Math.max(r.rate || 0, r.target || 0)),
	);
	const sorted = [...rows].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
	return (
		<section>
			<div className="ci-head">
				<h2>
					<Trophy />
					Ranking {municipal ? "por cidade" : "por regional"}{" "}
					<em>{rows.length}</em>
				</h2>
				<select
					aria-label={municipal ? "Ordenar cidades" : "Ordenar regionais"}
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
								"Cancelamentos FTTH",
								"Entregas",
								"Taxa de entrega",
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
								<td>
									<span className="ci-place">{i + 1}</span>
								</td>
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
								<td>
									{r.rate == null ? (
										r.basis
									) : (
										<div
											className={
												"ci-rate " +
												(r.target && r.rate >= r.target ? "met" : "")
											}
										>
											<div>
												<i style={{ width: (r.rate / max) * 100 + "%" }} />
												{r.target && (
													<b
														title={"Meta " + pct(r.target)}
														style={{ left: (r.target / max) * 100 + "%" }}
													/>
												)}
											</div>
											{pct(r.rate)}
										</div>
									)}
								</td>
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
	const checking = data && result.attempt > 0 && result.attempt <= 4;
	useEffect(() => {
		if (!checking) return;
		const timer = setTimeout(() => refresh((n) => n + 1), 5000);
		return () => clearTimeout(timer);
	}, [checking, result]);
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
					// O lote de entregas e a meta podem ficar disponíveis em instantes diferentes.
					const recheck = value.ready && value.missingProduction > 0 && !value.missingChurn;
					setResult((previous) => {
						const attempt = previous?.url === url ? previous.attempt : 0;
						return { url, data: value, attempt: recheck ? attempt + 1 : 0 };
					});
					setError("");
				}
			} catch (e) {
				if (active) {
					const temporary = e instanceof TypeError || e.status === 429 || e.status >= 500;
					if (!temporary || slug === "configuracoes") setResult(null);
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
	}, [url, reload, slug]);
	const local = data?.regions.find((r) => r.region === region);
	const cities =
		data?.cities.filter(
			(r) =>
				(!region || r.region === region) &&
				r.city.toLowerCase().includes(search.toLowerCase()),
		) || [];
	const current = local || data?.overall;
	const selected = [...(data?.cities || []), ...(data?.regions || [])].find(
		(r) => r.key === params.get("detalhe"),
	);
	const open = (key) => change("detalhe", key);
	const overview = slug === "visao-geral",
		settings = slug === "configuracoes";
	return (
		<main className="ci-root">
			<small>Ordem de Serviço / Cidades / {page.label}</small>
			<div className="ci-head">
				<h1>
					<MapPinned />
					{page.label}
				</h1>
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
			{error && <p role="alert" className="ci-warning">
				{data && "Atualização indisponível. Exibindo a última leitura válida. "}{error}
			</p>}
			{!data && !error && (
				<p role="status">Consultando entregas e cancelamentos…</p>
			)}
			{data && (
				<>
					<div className="ci-stamps">
						{overview && !selected && !region && (
							<span>Entregas em loja na operação <b>{num(data.storeTotal)}</b> · Fora do cálculo</span>
						)}
						<span>
							<Clock3 size={15} /> Cancelamentos FTTH ·{" "}
							{data.churnMonth.split("-").reverse().join("/")}{" "}
							<b>{date(data.lastChurn)}</b>
						</span>
						<span>
							<PackageCheck size={15} /> Entregas <b>{date(data.updated)}</b>
						</span>
						{data.closed && <b>Competência fechada</b>}
					</div>
					{checking && (
						<p role="status" className="ci-warning">
							<RefreshCw size={17} />
							Conferindo vínculos municipais das entregas. Totais provisórios.
						</p>
					)}
					{data.incomplete && !checking && (
						<p className="ci-warning">
							<TriangleAlert size={17} />
							<span>
								Conciliação incompleta.{" "}
								{!data.ready && "Base de cancelamentos do mês anterior ausente ou incompleta. "}
								{data.missingProduction > 0 && "Há entregas sem vínculo municipal confirmado. "}
								{data.missingChurn > 0 && "Há cancelamentos sem vínculo municipal confirmado. "}
								{data.permissions.quality && data.official == null && "Produção oficial indisponível."}
							</span>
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
						<>
							<Detail key={selected.key} row={selected} close={() => open("")} />
							{!selected.city && (
								<Ranking municipal rows={data.cities.filter((city) => city.region === selected.region)} open={open} />
							)}
						</>
					) : (
						<>
							<Summary row={current} />
							<IndicatorGuide />
							{overview && (
								<>
									<div className="ci-charts">
										<section>
											<h2>
												<ChartNoAxesCombined />
												Evolução diária
											</h2>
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
											<h2>
												<ChartColumn />
												Central de atenção
											</h2>
											<p>
												{
													cities.filter((c) => c.deficit >= data.threshold)
														.length
												}{" "}
												cidades com déficit de pelo menos {num(data.threshold)}{" "}
												{data.threshold === 1 ? "retirada." : "retiradas."}
											</p>
											<Trend pareto rows={cities} />
										</section>
									</div>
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
							{(overview || slug === "regionais") && (
								<Ranking rows={data.regions.filter((r) => !region || r.region === region)} open={open} />
							)}
							{(overview || ["mapa", "municipios"].includes(slug)) && (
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
							) : slug !== "regionais" && (
								<Ranking municipal rows={cities} open={open} />
							)}
						</>
					)}
				</>
			)}
		</main>
	);
}
