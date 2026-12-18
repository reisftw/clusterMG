import { useEffect, useRef, useState } from "react";
import { ClipboardList, Search, X } from "lucide-react";
import { requestVpsApi } from "../../../../services/vpsApiClient";

const labels = {
	ports: "Liberação de portas",
	closed: "Finalizada",
	registered: "Abertura registrada",
	missing: "Sem O.S. confirmada",
};
const fmt = (n) => n.toLocaleString("pt-BR");
const filters = {
	all: "Todos",
	matched: "Com O.S.",
	...labels,
	earlier: "Somente anterior",
	store: "Entrega em loja",
};
function matches(row, filter) {
	if (filter === "matched") return row.kind !== "missing";
	if (filter === "store" || filter === "earlier") return row[filter];
	return filter === "all" || row.kind === filter;
}
function Results({ data }) {
	const [filter, setFilter] = useState("all");
	const [q, setQ] = useState("");
	const [page, setPage] = useState(0);
	const { counts: c, items } = data;
	const text = q.trim().toLowerCase();
	const rows = items.filter(
		(r) =>
			matches(r, filter) &&
			[r.code, r.contract, r.name, r.city, ...r.numbers].some((s) =>
				String(s || "")
					.toLowerCase()
					.includes(text),
			),
	);
	const last = Math.max(0, Math.ceil(rows.length / 15) - 1);
	const current = Math.min(last, page);
	return (
		<>
			<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
				{[
					["all", "Cancelamentos FTTH", fmt(c.total), fmt(c.clients) + " clientes"],
					[
						"matched",
						"Com O.S.",
						fmt(c.matched),
						((c.matched * 100) / c.total).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) +
							"% de cobertura",
					],
					[
						"missing",
						"Sem O.S. confirmada",
						fmt(c.missing),
						fmt(c.earlier) + " só com O.S. anterior",
					],
					["store", "Entrega em loja", fmt(c.store), "Atendimentos resolvidos"],
				].map(([key, title, value, detail]) => (
					<button
						key={key}
						type="button"
						aria-pressed={filter === key}
						onClick={() => {
							setFilter(key);
							setPage(0);
						}}
						className="rounded-lg border border-slate-200 bg-white p-3 text-left text-xs font-bold text-slate-600 aria-pressed:border-blue-600 aria-pressed:bg-blue-50"
					>
						{title}
						<strong
							className={
								key === "missing"
									? "block py-1 text-2xl text-amber-700"
									: "block py-1 text-2xl text-blue-800"
							}
						>
							{value}
						</strong>
						{detail}
					</button>
				))}
			</div>
			<p className="my-3 text-sm text-slate-700">
				{fmt(c.ports)} em liberação de portas · {fmt(c.closed)} finalizadas · {fmt(c.registered)}{" "}
				com abertura registrada sem desfecho confirmado.
			</p>
			<p className="text-xs text-slate-600">
				Uma contagem por contrato cancelado. Histórico local e cadastros do HubSoft do mês e do
				seguinte, quando disponível. Loja pode coincidir com O.S. e não comprova abertura por si só.
			</p>
			<div className="my-4 flex flex-wrap gap-2">
				<label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3">
					<Search size={16} />
					<input
						className="h-11 min-w-0 flex-1"
						type="search"
						aria-label="Buscar cliente, contrato ou O.S."
						placeholder="Cliente, contrato ou O.S."
						value={q}
						onChange={(e) => {
							setQ(e.target.value);
							setPage(0);
						}}
					/>
				</label>
				<select
					aria-label="Situação da ordem"
					className="h-11 max-w-full rounded-lg border bg-white px-3"
					value={filter}
					onChange={(e) => {
						setFilter(e.target.value);
						setPage(0);
					}}
				>
					{Object.entries(filters).map(([key, label]) => (
						<option key={key} value={key}>
							{label}
						</option>
					))}
				</select>
			</div>
			<div className="max-h-80 overflow-auto">
				<table className="w-full text-left text-sm text-slate-800">
					<thead className="sticky top-0 bg-slate-100 text-xs">
						<tr>
							{["Cliente / cidade", "Contrato", "Cancelamento", "O.S.", "Evidência"].map((h) => (
								<th className="p-3" key={h}>
									{h}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.slice(current * 15, current * 15 + 15).map((r) => (
							<tr className="border-b" key={r.code + ":" + r.contract + ":" + r.cancelled}>
								<td className="p-3 font-bold">
									({r.code}) {r.name}
									<small className="block font-normal">{r.city}</small>
								</td>
								<td className="p-3">{r.contract}</td>
								<td className="p-3">{r.cancelled.split("-").reverse().join("/")}</td>
								<td className="p-3 font-mono">{r.numbers.join(", ") || "—"}</td>
								<td
									className={
										r.kind === "missing" ? "p-3 font-bold text-amber-700" : "p-3 text-emerald-700"
									}
								>
									{r.earlier ? "Somente anterior" : labels[r.kind]}
									{r.store && <small className="block">Entrega em loja</small>}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<footer className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
				<span>
					{fmt(rows.length)} registros · Página {current + 1} de {last + 1}
				</span>
				<div className="flex gap-3">
					<button
						type="button"
						className="font-bold text-blue-700 disabled:opacity-40"
						disabled={!current}
						onClick={() => setPage(current - 1)}
					>
						Anterior
					</button>
					<button
						type="button"
						className="font-bold text-blue-700 disabled:opacity-40"
						disabled={current >= last}
						onClick={() => setPage(current + 1)}
					>
						Próxima
					</button>
				</div>
			</footer>
		</>
	);
}
function Report({ month }) {
	const [data, setData] = useState(null);
	const [error, setError] = useState("");
	useEffect(() => {
		let active = true,
			timer;
		async function load(poll = false) {
			try {
				const next = await requestVpsApi(
					"/service-orders/cancellations/ordens?competencia=" + month + (poll ? "&poll=1" : ""),
				);
				if (!active) return;
				if (next.state === "progress") setData((old) => ({ ...old, ...next }));
				else setData(next);
				if (["waiting", "loading", "progress"].includes(next.state))
					timer = setTimeout(() => load(next.state !== "waiting"), 5000);
			} catch (e) {
				if (active) setError(e.message);
			}
		}
		void load();
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [month]);
	if (error) return <p role="alert">{error}</p>;
	if (!data || data.state === "waiting") return <output>Aguardando consulta de ordens…</output>;
	if (data.state === "empty") return <p>Sem cancelamentos FTTH registrados nesta competência.</p>;
	return (
		<>
			<output className="block mb-4 text-sm font-semibold text-blue-800">
				{data.state === "complete" &&
					"Consulta concluída em " +
						new Date(data.checked).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
				{data.state === "partial" &&
					"Resultado parcial. HubSoft indisponível ou leitura incompleta. Consulte novamente em um minuto."}
				{["loading", "progress"].includes(data.state) && "Prévia local · Conferindo o HubSoft… "}
				{data.pages &&
					data.state === "progress" &&
					data.period + " · " + data.page + " de " + data.pages + " páginas"}
			</output>
			<Results data={data} />
		</>
	);
}
export default function OrderCoverage({ initial, options, label }) {
	const dialog = useRef(null);
	const [month, setMonth] = useState("");
	return (
		<>
			<button
				type="button"
				className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-black text-white hover:bg-blue-800"
				onClick={() => {
					setMonth(initial);
					dialog.current.showModal();
				}}
			>
				<ClipboardList size={17} /> O.S.
			</button>
			<dialog
				ref={dialog}
				aria-labelledby="os-title"
				onClose={() => setMonth("")}
				className="m-auto max-h-[92dvh] w-[96%] max-w-5xl overflow-y-auto rounded-xl bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:p-6"
			>
				<header className="mb-4 flex flex-wrap items-center gap-3">
					<h2 id="os-title" className="mr-auto text-xl font-black">
						O.S. dos cancelamentos FTTH
					</h2>
					<select
						aria-label="Mês dos cancelamentos"
						className="h-11 rounded-lg border bg-white px-3"
						value={month}
						onChange={(e) => setMonth(e.target.value)}
					>
						{options.map((m) => (
							<option value={m} key={m}>
								{label(m)}
							</option>
						))}
					</select>
					<button
						type="button"
						className="rounded-lg border p-2"
						aria-label="Fechar"
						onClick={() => dialog.current.close()}
					>
						<X size={18} />
					</button>
				</header>
				{month && <Report key={month} month={month} />}
			</dialog>
		</>
	);
}
