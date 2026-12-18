import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Search, ScanLine, Download } from "lucide-react";
import {useAuthContext} from "../../../context/AuthContext";
import {hasPermission} from "../../../constants/roles";
import { requestVpsApi } from "../../../services/vpsApiClient";
const fmt = (n) => n.toLocaleString("pt-BR");
const captions = {
	Aberta: "Data de abertura das ordens ainda abertas",
	Fechada: "Data de fechamento da O.S.",
	Loja: "Data de resolução do atendimento de loja",
};
const input = "h-10 min-w-0 max-w-full rounded-lg border border-slate-200 bg-white px-3 text-sm";
export default function MacAudit() {
	const {currentUser}=useAuthContext();
	const manage=["patrimonio.manage","estoque.equipamentos.manage","manage_equipamentos"].some(p=>hasPermission(currentUser,p));
	const [saving,setSaving]=useState(false);
	const [downloadError,setDownloadError]=useState("");
	const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
		new Date(),
	);
	const [f, setF] = useState({
		from: today.slice(0, 4) + "-01-01",
		to: today,
		stage: "Fechada",
		page: 1,
	});
	const [options, setOptions] = useState({});
	const [data, setData] = useState(null),
		[error, setError] = useState(""),
		[rev, setRev] = useState(0);
	const change = (patch) => {
		setError("");
		setData(null);
		setF((prev) => ({ ...prev, page: 1, ...patch }));
	};
	useEffect(() => {
		let active = true;
		const timer = setTimeout(
			() =>
				requestVpsApi("/equipment-inventory/cad/mac-audit?" + new URLSearchParams(f))
					.then((d) => {
						if (active) {
							setData(d);
							setOptions(d.options);
							setError("");
						}
					})
					.catch((e) => {
						if (active) setError(e.message);
					}),
			350,
		);
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [f, rev]);

	async function save(download) {
		setSaving(true);
		setDownloadError("");
		try {
			const params=new URLSearchParams({...f,download});
			const response=await fetch("/api/equipment-inventory/cad/mac-audit?"+params,{cache:"no-store"});
			if(!response.ok||!response.headers.get("content-type")?.includes("spreadsheetml")) {
				setDownloadError(response.status===429?"Outra exportação em andamento. Tente novamente em instantes.":"Não foi possível gerar o Excel. Confira seu acesso e tente novamente.");
				return;
			}
			const link=document.createElement("a");
			link.href=URL.createObjectURL(await response.blob());
			link.download="REVO-auditoria-"+(download==="all"?"todas":f.stage)+"-"+f.from+"-"+f.to+".xlsx";
			link.click();
			setTimeout(()=>URL.revokeObjectURL(link.href),60000);
		} catch {setDownloadError("Falha de conexão ao exportar o Excel.");}
		finally {setSaving(false);}
	}
	const open = f.stage === "Aberta";
	const statuses = open
		? ["Sem MAC", "Identificada"]
		: ["Sem MAC", "Ausente nos CADs", "Revisar vínculo", "Parcial", "Conciliada"];
	return (
		<section className="min-w-0 space-y-4 text-slate-800">
			<header className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h1 className="flex items-center gap-2 text-2xl font-bold">
						<ScanLine className="text-blue-600" />
						Auditoria de MACs
					</h1>
					<p className="text-sm text-slate-600">
						{captions[f.stage]} · {data ? fmt(data.clients) : "…"} clientes identificados
					</p>
				</div>
				<button
					title="Atualizar consulta"
					aria-label="Atualizar consulta"
					className={input}
					onClick={() => setRev(rev + 1)}
				>
					<RefreshCw size={18} />
				</button>
			</header>
			{manage && <div className="flex flex-wrap gap-2 text-sm">
				<button disabled={saving||!data?.matched} className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 disabled:opacity-50" onClick={()=>save("filtered")}><Download size={16}/>XLSX da seleção</button>
				<button disabled={saving||!data} className="flex items-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-white disabled:opacity-50" onClick={()=>save("all")}><Download size={16}/>XLSX completo do período</button>
				{saving && <span role="status">Gerando Excel…</span>}
				{downloadError && <span role="alert">{downloadError}</span>}
			</div>}
			<nav className="flex flex-wrap gap-2" aria-label="Base da auditoria">
				{Object.entries({
					Fechada: "O.S. fechadas",
					Aberta: "O.S. abertas",
					Loja: "Atendimentos de loja",
				}).map(([stage, title]) => (
					<button
						key={stage}
						aria-pressed={stage === f.stage}
						className="rounded-lg border px-4 py-2 text-sm font-semibold aria-pressed:bg-blue-700 aria-pressed:text-white"
						onClick={() => change({ stage, state: "", os_type: "", tech: "", q: "" })}
					>
						{title}
					</button>
				))}
			</nav>
			<div className="flex flex-wrap items-end gap-3">
				{["from", "to"].map((k, i) => (
					<label className="grid gap-1 text-xs font-semibold" key={k}>
						{i ? "Fim" : "Início"}
						<input
							className={input}
							type="date"
							max={today}
							value={f[k]}
							onChange={(e) => change({ [k]: e.target.value })}
						/>
					</label>
				))}
				{Object.entries({
					regional: "Todas as regionais",
					tech: "Todos os técnicos",
					os_type: "Todos os tipos",
				}).map(
					([k, label]) =>
						(k === "regional" ||
							(k === "os_type" && f.stage !== "Loja") ||
							(k === "tech" && !open)) && (
							<select
								key={k}
								aria-label={label}
								className={input + " w-48"}
								value={f[k] || ""}
								onChange={(e) => change({ [k]: e.target.value })}
							>
								<option value="">{label}</option>
								{options[k]?.map((v) => (
									<option key={v}>{v}</option>
								))}
							</select>
						),
				)}
				<label className={input + " flex items-center gap-2"}>
					<Search size={16} />
					<input
						type="search"
						aria-label="Pesquisar cliente, cidade, O.S. ou MAC"
						className="min-w-0 flex-1"
						placeholder="Cliente, cidade, O.S. ou MAC"
						value={f.q || ""}
						onChange={(e) => change({ q: e.target.value })}
					/>
				</label>
			</div>
			{error && <p role="alert">{error}</p>}
			{!error && !data && <output>Consultando registros…</output>}
			{!error && data && (
				<>
					<div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none">
						{["", ...statuses].map((k) => (
							<button
								key={k}
								aria-pressed={(f.state || "") === k}
								onClick={() => change({ state: k })}
								className="rounded-lg border bg-white p-3 text-left text-sm font-medium aria-pressed:border-blue-600 aria-pressed:bg-blue-50"
							>
								{k || "Total"}
								<strong
									className={
										"block text-2xl " +
										({ "Sem MAC": "text-amber-700", Conciliada: "text-emerald-700" }[k] ||
											"text-blue-800")
									}
								>
									{fmt(k ? data.counts[k] : data.total)}
								</strong>
							</button>
						))}
					</div>
					<div className="overflow-x-auto rounded-lg border bg-white">
						<table className="min-w-full text-left text-sm">
							<thead className="bg-slate-50 text-xs text-slate-600">
								<tr>
									{[
										f.stage === "Loja" ? "Atendimento" : "O.S.",
										"Cliente / contrato",
										"Local / responsável",
										"MAC ou série",
										"Situação e evidência",
									].map((h) => (
										<th key={h} className="p-3">
											{h}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{data.rows.map((r) => (
									<tr className="border-t align-top" key={r.number}>
										<td className="p-3">
											<b>{r.number.replace(/^loja:/, "")}</b>
											<small className="block">
												{r.day.split("-").reverse().join("/")} · {r.os_type}
											</small>
										</td>
										<td className="min-w-48 p-3">
											({r.code || "—"}) {r.name || "Não informado"}
											<small className="block">Contrato: {r.service || "—"}</small>
										</td>
										<td className="p-3">
											{r.city} · {r.regional}
											<small className="block">{r.tech}</small>
										</td>
										<td className="p-3 font-mono">
											{r.mac || "—"}
											{r.reviewMac && (
												<small className="block text-amber-700">Movimento em revisão: {r.reviewMac}</small>
											)}
											{!r.mac && r.candidate && (
												<small className="block text-amber-700">Contrato: {r.candidate}</small>
											)}
										</td>
										<td className="min-w-48 p-3">
											<b>{r.state}</b>
											<small className="block">
												{r.note} {!r.links && r.stock}
											</small>
										</td>
									</tr>
								))}
							</tbody>
						</table>
						{!data.matched && <p className="p-6 text-center">Nenhum registro encontrado.</p>}
					</div>
					<footer className="flex items-center justify-end gap-2 text-sm">
						{fmt(data.matched)} registros · Página {f.page} de{" "}
						{Math.max(1, Math.ceil(data.matched / 30))}
						{[-1, 1].map((i) => (
							<button
								key={i}
								aria-label={i < 0 ? "Página anterior" : "Próxima página"}
								className={input + " disabled:opacity-40"}
								disabled={i < 0 ? f.page === 1 : f.page * 30 >= data.matched}
								onClick={() => change({ page: f.page + i })}
							>
								{i < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
							</button>
						))}
					</footer>
				</>
			)}
		</section>
	);
}
