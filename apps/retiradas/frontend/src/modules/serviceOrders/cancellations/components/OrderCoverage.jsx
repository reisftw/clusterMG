import { useEffect, useRef, useState } from "react";
import { ClipboardList, Download, Search, X } from "lucide-react";
import { requestVpsApi } from "../../../../services/vpsApiClient";

const labels = {
	ports: "Liberação de portas",
	closed: "Finalizada",
	registered: "Abertura registrada",
	missing: "Sem O.S. · operação",
	cleanup: "Sem O.S. · limpeza de base",
	review: "Em revisão",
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
	if (filter === "matched") return !["missing", "review", "cleanup"].includes(row.kind);
	if (filter === "store" || filter === "earlier") return row[filter];
	return filter === "all" || row.kind === filter;
}
function Results({ data, period, pending }) {
	const [filter, setFilter] = useState("all");
	const [q, setQ] = useState("");
	const [page, setPage] = useState(0);
	const { counts: c, items } = data;
	const text = q.trim().toLowerCase();
	const rows = items.filter(
		(r) =>
			matches(r, filter) &&
			[r.code, r.contract, r.name, r.city, r.motive, r.reason, ...r.numbers].some((s) =>
				String(s || "")
					.toLowerCase()
					.includes(text),
			),
	);
	const last = Math.max(0, Math.ceil(rows.length / 15) - 1);
	const current = Math.min(last, page);
	return (
		<>
			<div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
				{[
					["all", "Cancelamentos FTTH", fmt(c.total), fmt(c.clients) + " clientes"],
					[
						"matched",
						"Com O.S.",
						fmt(c.matched),
						((c.matched * 100) / c.total).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) +
							"% de cobertura",
					],
					["missing", "Sem O.S. · operação", fmt(c.missingClients), fmt(c.missing) + " contratos"],
					[
						"cleanup",
						"Sem O.S. · limpeza de base",
						fmt(new Set(items.filter((i) => i.kind === "cleanup").map((i) => i.code)).size),
						fmt(c.cleanup) + " contratos",
					],
					["review", "Em revisão", fmt(c.review), "Vínculo a conferir"],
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
				Sem O.S.: clientes únicos em cada grupo. A limpeza de base não entra nas ausências
				operacionais. Um cliente pode ter contratos nos dois grupos. Ordens anteriores, de outro
				contrato e leituras incompletas ficam em revisão. Loja não comprova abertura.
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
				<DownloadSheet rows={rows} period={period} filter={filter} query={q} pending={pending} />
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
										["review", "missing", "cleanup"].includes(r.kind)
											? "p-3 font-bold text-amber-700"
											: "p-3 text-emerald-700"
									}
								>
									{labels[r.kind]}
									{r.motive && (
										<small className="block font-normal text-slate-600">{r.motive}</small>
									)}
									{r.reason && (
										<small className="block font-normal text-slate-600">{r.reason}</small>
									)}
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
function aggregate(items) {
	const counts = {
		total: items.length,
		clients: new Set(items.map((r) => r.code)).size,
		matched: 0,
		missing: 0,
		cleanup: 0,
		review: 0,
		registered: 0,
		ports: 0,
		closed: 0,
		store: 0,
	};
	const missing = new Set();
	for (const item of items) {
		counts[item.kind]++;
		if (item.store) counts.store++;
		if (item.kind === "missing") missing.add(item.code);
	}
	counts.matched = counts.ports + counts.registered + counts.closed;
	counts.missingClients = missing.size;
	return { counts, items };
}
function Report({ periods }) {
	const [checked, setChecked] = useState("");
	const [data, setData] = useState(null);
	const [progress, setProgress] = useState("Consultando…");
	const [error, setError] = useState("");
	const key = periods.join(",");
	useEffect(() => {
		let active = true,
			timer;
		const months = key.split(",");
		let index = 0,
			partial = false;
		const items = [];
		async function load(poll = false) {
			if (!active) return;
			const month = months[index];
			try {
				const next = await requestVpsApi(
					"/service-orders/cancellations/ordens?competencia=" + month + (poll ? "&poll=1" : ""),
				);
				if (!active) return;
				if (["loading", "progress", "waiting"].includes(next.state)) {
					if (next.items) setData(aggregate([...items, ...next.items]));
					const step = next.pages
						? next.period + " · " + next.page + " de " + next.pages
						: "Aguardando leitura";
					setProgress(
						"Conferindo " + month + " (" + (index + 1) + "/" + months.length + ") · " + step,
					);
					timer = setTimeout(() => load(next.state !== "waiting"), 5000);
					return;
				}
				if (next.state === "partial") partial = true;
				if (next.checked && index === 0) {
					setChecked(month + ": " + new Date(next.checked).toLocaleString("pt-BR", {timeZone:"America/Sao_Paulo"}));
				}
				if (next.items) items.push(...next.items);
				index++;
				setData(aggregate(items.slice()));
				if (index < months.length) {
					setProgress("Consultando " + months[index] + "…");
					timer = setTimeout(() => load(), 100);
				} else {
					setProgress("");
					if (partial) setError("Leitura parcial. Casos sem comprovação ficaram em revisão.");
				}
			} catch (e) {
				if (active) {
					setProgress("");
					setError(e.message);
				}
			}
		}
		void load();
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [key]);
	return (
		<>
			{error && (
				<p role="alert" className="mb-2 text-amber-800">
					{error}
				</p>
			)}
			<output className="mb-3 block text-sm font-bold text-blue-800">
				{progress || (!error && "Conferência concluída")}
				{checked && <span className="block text-xs font-normal">Conferência de {checked}</span>}
			</output>
			{data?.items.length > 0 && (
				<Results
					data={data}
					period={periods.length === 1 ? periods[0] : periods.at(-1) + " a " + periods[0]}
					pending={Boolean(progress || error)}
				/>
			)}
			{data && !data.items.length && !progress && <p>Sem cancelamentos FTTH no período.</p>}
		</>
	);
}
function Period({ initial, options, label, available }) {
	const [mode, setMode] = useState(available.length ? "all" : initial);
	const [start, setStart] = useState(initial);
	const [end, setEnd] = useState(initial);
	const months = [...new Set(available)].sort((a, b) => b.localeCompare(a));
	const range = mode === "all" || mode === "range";
	const periods = range ? months.filter((m) => mode === "all" || (m >= start && m <= end)) : [mode];
	const selectClass = "h-11 max-w-full rounded-lg border bg-white px-3 text-sm font-semibold";
	return (
		<>
			<div className="mb-3 flex flex-wrap items-center gap-3">
				<select
					aria-label="Período dos cancelamentos"
					className={selectClass}
					value={mode}
					onChange={(e) => setMode(e.target.value)}
				>
					<option value="all">Todo o período</option>
					<option value="range">Intervalo de meses</option>
					{options.map((m) => (
						<option key={m} value={m}>
							{label(m)}
						</option>
					))}
				</select>
				{mode === "range" && (
					<>
						<label>
							De{" "}
							<input
								className={selectClass}
								type="month"
								value={start}
								onChange={(e) => setStart(e.target.value)}
							/>
						</label>
						<label>
							Até{" "}
							<input
								className={selectClass}
								type="month"
								value={end}
								onChange={(e) => setEnd(e.target.value)}
							/>
						</label>
					</>
				)}
				{range && periods.length > 0 && (
					<span className="text-xs text-slate-600">{periods.length} competências disponíveis</span>
				)}
			</div>
			{periods.length ? (
				<Report key={periods.join(",")} periods={periods} />
			) : (
				<p>Sem competências disponíveis neste intervalo.</p>
			)}
		</>
	);
}
function DownloadSheet({ rows, period, filter, query, pending }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	async function save() {
		setBusy(true);
		setError("");
		try {
			const { buildCoverageBook } = await import("./coverageWorkbook.mjs");
			const scope =
				filters[filter] + (query ? " · Busca aplicada" : "") + (pending ? " · PARCIAL" : "");
			const bytes = await buildCoverageBook(rows, period, scope);
			const link = document.createElement("a");
			link.href = URL.createObjectURL(
				new Blob([bytes], {
					type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
				}),
			);
			link.download =
				"REVO-OS-" +
				period.replaceAll(" ", "-") +
				"-" +
				filter +
				(pending ? "-parcial" : "") +
				".xlsx";
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 30000);
		} catch {
			setError("Não foi possível gerar o Excel. Tente um período menor.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<>
			<button
				className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-700 px-4 font-bold text-white disabled:opacity-50"
				type="button"
				disabled={busy || !rows.length}
				onClick={save}
			>
				<Download size={16} />
				{busy ? "Gerando…" : "Exportar XLSX"}
			</button>
			{error && <p role="alert">{error}</p>}
		</>
	);
}
export default function OrderCoverage({ initial, options, label, available }) {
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

					<button
						type="button"
						className="rounded-lg border p-2"
						aria-label="Fechar"
						onClick={() => dialog.current.close()}
					>
						<X size={18} />
					</button>
				</header>
				{month && <Period initial={month} options={options} label={label} available={available} />}
			</dialog>
		</>
	);
}
