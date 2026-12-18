import {
	AlertTriangle,
	Download,
	Eye,
	Filter,
	RefreshCw,
	Search,
	ShieldCheck,
	Sparkles,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import OrderCoverage from "./OrderCoverage";
import { useAuthContext } from "../../../../context/AuthContext";
import { getCancellationPerformance } from "../../../dashboard/utils/metasMetrics";
import { applyMetasBaseConfigToAllData } from "../../../metas/constants/metasBaseConfig";
import {
	buscarMetasBaseConfig,
	buscarTodasMetas,
} from "../../../metas/services/metasService";
import {
	buildCancelamentosExportUrl,
	buscarCancelamentos,
	buscarCompetenciasCancelamentos,
	buscarDetalheCancelamento,
	buscarFiltrosCancelamentos,
	buscarHistoricoSyncCancelamentos,
	buscarResumoCancelamentos,
	buscarStatusSyncCancelamentos,
	competenciaAtual,
	sincronizarCompetenciaCancelamentos,
	reclassificarTecnologiaCancelamento,
	validarCompetenciaCancelamentos,
} from "../services/serviceOrderCancellationsService";

const NUMBER = new Intl.NumberFormat("pt-BR");
const PERCENT = new Intl.NumberFormat("pt-BR", {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1,
});
const EMPTY_SUMMARY = {
	geral: { ftth: 0, naoFtth: 0, total: 0 },
	empresas: {},
	equipamentos: { comEquipamento: 0, semEquipamento: 0 },
};
const TABLE_PAGE_SIZE = 15;
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, index) => {
	const month = String(index + 1).padStart(2, "0");
	return month;
});
const MONTH_NAMES = [
	"Janeiro",
	"Fevereiro",
	"Marco",
	"Abril",
	"Maio",
	"Junho",
	"Julho",
	"Agosto",
	"Setembro",
	"Outubro",
	"Novembro",
	"Dezembro",
];

function formatNumber(value) {
	return NUMBER.format(Number(value || 0));
}

function formatPercent(value) {
	return `${PERCENT.format(Number(value || 0))}%`;
}

function formatDateTime(value) {
	if (!value) return "-";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "-";
	return date.toLocaleString("pt-BR");
}

function formatDate(value) {
	if (!value) return "-";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "-";
	return date.toLocaleDateString("pt-BR");
}

function competenciaLabel(value) {
	if (!/^\d{4}-\d{2}$/.test(String(value || ""))) return value || "-";
	const [year, month] = value.split("-");
	const date = new Date(Number(year), Number(month) - 1, 1);
	return new Intl.DateTimeFormat("pt-BR", {
		month: "long",
		year: "numeric",
	}).format(date);
}

function yearCompetenciaOptions(reference = competenciaAtual()) {
	const year = String(reference || "").slice(0, 4) || String(new Date().getFullYear());
	return MONTH_OPTIONS.map((month) => `${year}-${month}`);
}

function KpiCard({ title, value, helper, tone = "blue", onClick }) {
	const tones = {
		blue: "bg-blue-50 text-blue-700 border-blue-100",
		green: "bg-emerald-50 text-emerald-700 border-emerald-100",
		orange: "bg-orange-50 text-orange-700 border-orange-100",
		red: "bg-red-50 text-red-700 border-red-100",
		slate: "bg-slate-50 text-slate-700 border-slate-100",
	};
	const Tag = onClick ? "button" : "div";
	return (
		<Tag
			type={onClick ? "button" : undefined}
			onClick={onClick}
			className={`rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm ${onClick ? "transition hover:border-blue-300 hover:shadow-md" : ""}`}
		>
			<p className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">
				{title}
			</p>
			<div className="mt-3 flex items-end justify-between gap-3">
				<p className="text-3xl font-black text-slate-950">{value}</p>
				<span className={`rounded-2xl border px-3 py-2 text-xs font-black ${tones[tone]}`}>
					{helper}
				</span>
			</div>
		</Tag>
	);
}

function StatusBadge({ status }) {
	const map = {
		NOT_SYNCED: "bg-slate-100 text-slate-700",
		SYNCING: "bg-blue-100 text-blue-700",
		SYNCED: "bg-emerald-100 text-emerald-700",
		ERROR: "bg-red-100 text-red-700",
		UPDATE_AVAILABLE: "bg-amber-100 text-amber-700",
		VALIDATED: "bg-emerald-100 text-emerald-700",
		PENDING: "bg-amber-100 text-amber-700",
		REQUIRES_REVALIDATION: "bg-red-100 text-red-700",
		RUNNING: "bg-blue-100 text-blue-700",
		COMPLETE: "bg-emerald-100 text-emerald-700",
		FAILED: "bg-red-100 text-red-700",
	};
	const labels = {
		NOT_SYNCED: "Não sincronizado",
		SYNCING: "Sincronizando",
		SYNCED: "Sincronizado",
		ERROR: "Erro",
		UPDATE_AVAILABLE: "Atualização disponível",
		VALIDATED: "Validado",
		PENDING: "Pendente",
		REQUIRES_REVALIDATION: "Revalidar",
		RUNNING: "Em andamento",
		COMPLETE: "Concluído",
		FAILED: "Falhou",
	};
	return (
		<span className={`rounded-full px-3 py-1 text-xs font-black ${map[status] || map.NOT_SYNCED}`}>
			{labels[status] || status || labels.NOT_SYNCED}
		</span>
	);
}

function CompactTable({ title, columns, rows, empty = "Sem dados.", onRowClick }) {
	const [page, setPage] = useState(1);
	const totalPages = Math.max(1, Math.ceil(rows.length / TABLE_PAGE_SIZE));
	const safePage = Math.min(page, totalPages);
	const visibleRows = rows.slice(
		(safePage - 1) * TABLE_PAGE_SIZE,
		safePage * TABLE_PAGE_SIZE,
	);

	return (
		<section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 className="text-lg font-black text-slate-950">{title}</h2>
					<p className="mt-1 text-xs font-bold text-slate-500">
						{formatNumber(rows.length)} registro(s) · 15 por página
					</p>
				</div>
				{rows.length > TABLE_PAGE_SIZE ? (
					<span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">
						Página {safePage} de {totalPages}
					</span>
				) : null}
			</div>
			<div className="mt-4 overflow-hidden rounded-2xl border border-slate-200">
				<table className="min-w-full divide-y divide-slate-100 text-left text-sm">
					<thead className="bg-slate-50 text-xs font-black uppercase tracking-[0.12em] text-slate-500">
						<tr>
							{columns.map((column) => (
								<th key={column.key} className={column.className || "px-4 py-3"}>
									{column.label}
								</th>
							))}
						</tr>
					</thead>
					<tbody className="divide-y divide-slate-100">
						{visibleRows.length ? (
							visibleRows.map((row, index) => (
								<tr
									key={`${row.name || row.cidade || row.regional || row.tecnologia}-${index}`}
									onClick={() => onRowClick?.(row)}
									className={onRowClick ? "cursor-pointer transition hover:bg-blue-50" : undefined}
								>
									{columns.map((column) => (
										<td key={column.key} className={column.cellClassName || "px-4 py-3 font-semibold text-slate-700"}>
											{column.render ? column.render(row) : row[column.key]}
										</td>
									))}
								</tr>
							))
						) : (
							<tr>
								<td colSpan={columns.length} className="px-4 py-8 text-center text-sm font-black text-slate-400">
									{empty}
								</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>
			{rows.length > TABLE_PAGE_SIZE ? (
				<div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm font-black text-slate-600">
					<span>
						Mostrando {formatNumber(visibleRows.length)} de {formatNumber(rows.length)} registro(s)
					</span>
					<div className="flex items-center gap-2">
						<button
							type="button"
							disabled={safePage <= 1}
							onClick={() => setPage((current) => Math.max(1, current - 1))}
							className="rounded-xl border border-slate-200 px-4 py-2 disabled:opacity-40"
						>
							Anterior
						</button>
						<button
							type="button"
							disabled={safePage >= totalPages}
							onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
							className="rounded-xl border border-slate-200 px-4 py-2 disabled:opacity-40"
						>
							Próxima
						</button>
					</div>
				</div>
			) : null}
		</section>
	);
}

function TechnologyRecordsModal({ state, onClose, onPage, onOpenDetail }) {
	if (!state?.row) return null;
	const { row, data = [], page = 1, totalPages = 1, total = 0, loading = false } = state;
	return (
		<div className="fixed inset-0 z-[900] flex items-center justify-center bg-slate-950/55 p-4">
			<section className="max-h-[88vh] w-full max-w-6xl overflow-y-auto rounded-3xl bg-white shadow-2xl">
				<header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-100 bg-white p-6">
					<div>
						<p className="text-xs font-black uppercase tracking-[0.2em] text-blue-600">Clientes classificados</p>
						<h2 className="mt-1 text-2xl font-black text-slate-950">{row.tecnologia}</h2>
						<p className="mt-1 text-sm font-semibold text-slate-500">
							{row.empresa} · {row.classificacao} · {formatNumber(total)} cliente(s)
						</p>
					</div>
					<button type="button" onClick={onClose} className="rounded-xl border border-slate-200 p-2 text-slate-600" aria-label="Fechar">
						<X size={18} />
					</button>
				</header>
				<div className="p-6">
					{loading ? (
						<p className="py-12 text-center font-black text-slate-500">Carregando clientes...</p>
					) : (
						<div className="overflow-hidden rounded-2xl border border-slate-200">
							<table className="min-w-full divide-y divide-slate-100 text-left text-sm">
								<thead className="bg-slate-50 text-xs font-black uppercase text-slate-500">
									<tr><th className="px-4 py-3">Cliente</th><th className="px-4 py-3">Serviço</th><th className="px-4 py-3">Cidade</th><th className="px-4 py-3">Data</th><th className="px-4 py-3" /></tr>
								</thead>
								<tbody className="divide-y divide-slate-100">
									{data.map((item) => (
										<tr key={item.id}>
											<td className="px-4 py-3 font-black text-slate-900">{item.clienteNome || "-"}</td>
											<td className="max-w-xl px-4 py-3 font-semibold text-slate-700">{item.servico || "-"}</td>
											<td className="px-4 py-3 font-semibold text-slate-700">{item.cidade || "-"}</td>
											<td className="px-4 py-3 font-semibold text-slate-700">{formatDate(item.dataCancelamento)}</td>
											<td className="px-4 py-3 text-right"><button type="button" onClick={() => onOpenDetail(item.id)} className="rounded-xl border border-blue-200 px-3 py-2 font-black text-blue-700">Ver</button></td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
					<div className="mt-4 flex items-center justify-between text-sm font-black text-slate-600">
						<span>Página {page} de {totalPages}</span>
						<div className="flex gap-2">
							<button type="button" disabled={page <= 1 || loading} onClick={() => onPage(page - 1)} className="rounded-xl border border-slate-200 px-4 py-2 disabled:opacity-40">Anterior</button>
							<button type="button" disabled={page >= totalPages || loading} onClick={() => onPage(page + 1)} className="rounded-xl border border-slate-200 px-4 py-2 disabled:opacity-40">Próxima</button>
						</div>
					</div>
				</div>
			</section>
		</div>
	);
}

function DetailModal({ item, onClose, onSave, saving, canManage }) {
	const [classification, setClassification] = useState(
		item?.classificacaoTecnologia || "FTTH",
	);
	const [technologyType, setTechnologyType] = useState(
		item?.tecnologiaOriginal || "",
	);
	if (!item) return null;
	const groups = [
		["Cliente", [
			["Nome", item.clienteNome],
			["Código", item.codigoCliente],
			["ID cliente", item.clienteId],
			["ID serviço", item.clienteServicoId],
			["Plano", item.numeroPlano],
		]],
		["Serviço", [
			["Empresa", item.empresa],
			["Serviço", item.servico],
			["Tecnologia original", item.tecnologiaOriginal],
			["Classificação", item.classificacaoTecnologia],
			["Velocidade", item.velocidade],
			["Grupo serviço", item.grupoServico],
			["Grupo padrão", item.grupoPadrao],
		]],
		["Cancelamento", [
			["Data", formatDate(item.dataCancelamento)],
			["Motivo", item.motivoCancelamento],
			["Usuário", item.usuarioCancelamento],
		]],
		["Localização e auditoria", [
			["Cidade", item.cidade],
			["Regional", item.regionalNome],
			["Bairro", item.bairro],
			["Endereço", item.endereco],
			["Equipamento comodato", item.equipamentoComodato || "Sem equipamento"],
			["Valor", item.valor],
			["Faturas geradas", item.faturasGeradas],
			["Faturas quitadas", item.faturasQuitadas],
			["Faturas em aberto", item.faturasEmAberto],
		]],
	];
	return (
		<div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/55 p-4">
			<div className="max-h-[88vh] w-full max-w-5xl overflow-y-auto rounded-3xl bg-white shadow-2xl">
				<div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-100 bg-white p-6">
					<div>
						<p className="text-xs font-black uppercase tracking-[0.2em] text-blue-600">
							Cancelamento
						</p>
						<h2 className="mt-1 text-2xl font-black text-slate-950">
							{item.clienteNome || "Cliente sem nome"}
						</h2>
					</div>
					<button
						type="button"
						onClick={onClose}
						className="rounded-xl border border-slate-200 p-2 text-slate-600"
						aria-label="Fechar"
					>
						<X size={18} />
					</button>
				</div>
				<div className="grid gap-4 p-6 md:grid-cols-2">
					{groups.map(([title, rows]) => (
						<section key={title} className="rounded-2xl border border-slate-200 p-4">
							<h3 className="text-sm font-black uppercase tracking-[0.14em] text-slate-500">
								{title}
							</h3>
							<div className="mt-3 divide-y divide-slate-100">
								{rows.map(([label, value]) => (
									<div key={label} className="grid grid-cols-1 gap-1 sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-3 py-2 text-sm">
										<span className="font-black text-slate-500">{label}</span>
										<span className="break-anywhere font-semibold text-slate-900">
											{value || "-"}
										</span>
									</div>
								))}
							</div>
						</section>
					))}
				</div>
				{canManage ? (
					<section className="mx-6 mb-6 rounded-2xl border border-blue-200 bg-blue-50 p-4">
						<h3 className="text-sm font-black text-blue-950">Calibrar tecnologia deste modelo</h3>
						<p className="mt-1 text-xs font-semibold text-blue-800">
							A escolha será aplicada aos clientes com o mesmo serviço e mantida nas próximas sincronizações.
						</p>
						<div className="mt-4 grid gap-3 md:grid-cols-[220px_1fr_auto]">
							<select
								value={classification}
								onChange={(event) => setClassification(event.target.value)}
								className="h-11 rounded-xl border border-blue-200 bg-white px-3 text-sm font-black text-slate-800"
							>
								<option value="FTTH">FTTH</option>
								<option value="NAO_FTTH">Não FTTH</option>
							</select>
							<input
								value={technologyType}
								onChange={(event) => setTechnologyType(event.target.value)}
								placeholder="Tipo: Fibra, Wireless, Link dedicado..."
								className="h-11 rounded-xl border border-blue-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none"
							/>
							<button
								type="button"
								disabled={saving || !technologyType.trim()}
								onClick={() => onSave({ classification, type: technologyType.trim() })}
								className="h-11 rounded-xl bg-blue-600 px-5 text-sm font-black text-white disabled:opacity-40"
							>
								{saving ? "Salvando..." : "Salvar regra"}
							</button>
						</div>
					</section>
				) : null}
			</div>
		</div>
	);
}

function SyncHistoryList({ items }) {
	const [page, setPage] = useState(1);
	const totalPages = Math.max(1, Math.ceil(items.length / 5));
	return (
		<div className="space-y-2">
			{items.slice((page - 1) * 5, page * 5).map((run) => (
				<div key={run.id} className="rounded-2xl border border-slate-200 p-3">
					<div className="flex items-center justify-between gap-3">
						<p className="font-black text-slate-900">
							{run.competencia ? competenciaLabel(run.competencia) : `${run.startCompetencia} até ${run.endCompetencia}`}
						</p>
						<StatusBadge status={run.status} />
					</div>
					<p className="mt-1 text-xs font-semibold text-slate-500">
						{formatDateTime(run.startedAt)} · Total {formatNumber(run.totalHubsoft)}
						{run.error ? ` · ${run.error}` : ""}
					</p>
				</div>
			))}
			{items.length > 5 ? (
				<div className="flex items-center justify-between pt-2 text-sm font-black text-slate-600">
					<span>Página {page} de {totalPages}</span>
					<div className="flex gap-2">
						<button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)} className="rounded-xl border border-slate-200 px-3 py-2 disabled:opacity-40">Anterior</button>
						<button type="button" disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)} className="rounded-xl border border-slate-200 px-3 py-2 disabled:opacity-40">Próxima</button>
					</div>
				</div>
			) : null}
		</div>
	);
}

async function saveTechnologyRule({
	detail,
	payload,
	setActionLoading,
	setDetail,
	setError,
	setSyncMessage,
	reload,
}) {
	if (!detail?.id) return;
	setActionLoading(true);
	setError("");
	try {
		const response = await reclassificarTecnologiaCancelamento(detail.id, payload);
		setDetail(response?.item || detail);
		setSyncMessage(
			`Regra salva e aplicada a ${formatNumber(response?.updated || 0)} registro(s) do mesmo modelo.`,
		);
		await reload();
	} catch (err) {
		setError(err?.message || "Não foi possível salvar a classificação.");
	} finally {
		setActionLoading(false);
	}
}

export default function ServiceOrderCancellationsPage() {
	const { realUser, currentUser } = useAuthContext();
	const authenticatedUser = realUser || currentUser;
	const isAdmin =
		String(authenticatedUser?.role || "").trim().toLowerCase() === "admin";
	const [competencia, setCompetencia] = useState(competenciaAtual());
	const [summary, setSummary] = useState(null);
	const [deliveryPerformance, setDeliveryPerformance] = useState(null);
	const [competencias, setCompetencias] = useState([]);
	const [filters, setFilters] = useState({});
	const [items, setItems] = useState([]);
	const [pagination, setPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });
	const [syncHistory, setSyncHistory] = useState([]);
	const [loading, setLoading] = useState(true);
	const [actionLoading, setActionLoading] = useState(false);
	const [activeSync, setActiveSync] = useState(null);
	const [syncMessage, setSyncMessage] = useState("");
	const [error, setError] = useState("");
	const [detail, setDetail] = useState(null);
	const [technologyRecords, setTechnologyRecords] = useState(null);
	const [tableFilters, setTableFilters] = useState({
		empresa: "",
		classificacao: "",
		tecnologia: "",
		regional: "",
		cidade: "",
		motivo: "",
		servico: "",
		q: "",
	});

	const currentSummary = useMemo(
		() => ({
			...EMPTY_SUMMARY,
			...(summary?.competencia?.summary || {}),
			geral: {
				...EMPTY_SUMMARY.geral,
				...(summary?.competencia?.summary?.geral || {}),
			},
			empresas: summary?.competencia?.summary?.empresas || {},
			equipamentos: {
				...EMPTY_SUMMARY.equipamentos,
				...(summary?.competencia?.summary?.equipamentos || {}),
			},
		}),
		[summary],
	);
	const empresas = useMemo(
		() => currentSummary.empresas || {},
		[currentSummary],
	);
	const status = summary?.competencia?.status || "NOT_SYNCED";
	const validationStatus = summary?.competencia?.validationStatus || "PENDING";
	const competenciaOptions = useMemo(() => {
		const options = new Set(yearCompetenciaOptions(competencia));
		options.add(competencia);
		competencias.forEach((item) => {
			if (item?.competencia) options.add(item.competencia);
		});
		return Array.from(options).sort();
	}, [competencia, competencias]);

	async function loadStaticData() {
		const [competenciasResponse, historyResponse] = await Promise.all([
			buscarCompetenciasCancelamentos(),
			buscarHistoricoSyncCancelamentos(),
		]);
		setCompetencias(competenciasResponse?.items || []);
		const historyItems = historyResponse?.items || [];
		setSyncHistory(historyItems);
		const running = historyItems.find(
			(run) => run.status === "RUNNING" && run.competencia === competencia,
		);
		setActiveSync((current) => {
			if (running) return running;
			if (
				current?.competencia === competencia &&
				current.status !== "RUNNING"
			) return current;
			return null;
		});
	}

	async function loadCompetencia(
		nextPage = pagination.page,
		nextFilters = tableFilters,
		nextLimit = pagination.limit,
	) {
		setLoading(true);
		setError("");
		try {
			const [summaryResponse, filtersResponse, tableResponse] = await Promise.all([
				buscarResumoCancelamentos(competencia),
				buscarFiltrosCancelamentos(competencia),
				buscarCancelamentos({
					competencia,
					...nextFilters,
					page: nextPage,
					limit: nextLimit,
				}),
			]);
			setSummary(summaryResponse);
			setFilters(filtersResponse || {});
			setItems(tableResponse?.data || []);
			setPagination({
				page: tableResponse?.page || nextPage,
				limit: tableResponse?.limit || pagination.limit,
				total: tableResponse?.total || 0,
				totalPages: tableResponse?.totalPages || 1,
			});
		} catch (err) {
			setError(err?.message || "Não foi possível carregar cancelamentos.");
		} finally {
			setLoading(false);
		}
	}

	async function loadDeliveryPerformance() {
		const monthIndex = Number(String(competencia).slice(5, 7)) - 1;
		const monthName = MONTH_NAMES[monthIndex];
		if (!monthName) {
			setDeliveryPerformance(null);
			return;
		}
		try {
			const [allData, baseConfig] = await Promise.all([
				buscarTodasMetas(true, { preferLive: true }),
				buscarMetasBaseConfig(true, { preferLive: true }),
			]);
			const configured = applyMetasBaseConfigToAllData(allData, baseConfig);
			const record =
				configured?.[monthName] ||
				(monthName === "Marco" ? configured?.Março : null);
			if (!record || Number(record.cancelamentos || 0) <= 0) {
				setDeliveryPerformance(null);
				return;
			}
			setDeliveryPerformance({
				...getCancellationPerformance(record),
				metaModeLabel: record.metaModeLabel || "Meta configurada",
			});
		} catch {
			setDeliveryPerformance(null);
		}
	}

	useEffect(() => {
		loadStaticData().catch(() => {});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [competencia]);

	useEffect(() => {
		loadCompetencia(1);
		loadDeliveryPerformance();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [competencia]);

	useEffect(() => {
		if (!activeSync?.id || activeSync.status !== "RUNNING") return undefined;
		let active = true;
		let checking = false;
		const check = async () => {
			if (checking) return;
			checking = true;
			try {
				const response = await buscarStatusSyncCancelamentos(activeSync.id);
				if (!active || !response?.run) return;
				setActiveSync(response.run);
				if (response.run.status === "COMPLETE") {
					window.clearInterval(timer);
					setSyncMessage(
						`Sincronização concluída: ${formatNumber(response.run.totalHubsoft)} cancelamentos, ${formatNumber(response.run.inserted)} novos, ${formatNumber(response.run.updated)} atualizados e ${formatNumber(response.run.deleted)} removidos.`,
					);
					await refreshAll();
				} else if (response.run.status === "FAILED") {
					window.clearInterval(timer);
					setError(response.run.error || "A sincronização não foi concluída.");
					await refreshAll();
				}
			} catch (err) {
				if (active) setError(err?.message || "Falha ao consultar a sincronização.");
			} finally {
				checking = false;
			}
		};
		const timer = window.setInterval(check, 2500);
		check();
		return () => {
			active = false;
			window.clearInterval(timer);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [activeSync?.id, activeSync?.status]);

	async function refreshAll() {
		await Promise.all([
			loadStaticData(),
			loadCompetencia(pagination.page),
			loadDeliveryPerformance(),
		]);
	}

	async function handleValidate() {
		setActionLoading(true);
		setError("");
		try {
			await validarCompetenciaCancelamentos(competencia);
			await refreshAll();
		} catch (err) {
			setError(err?.message || "Não foi possível validar competência.");
		} finally {
			setActionLoading(false);
		}
	}

	async function handleSync() {
		setActionLoading(true);
		setError("");
		setSyncMessage("");
		try {
			const response = await sincronizarCompetenciaCancelamentos(competencia);
			setActiveSync(response?.run || null);
			setSyncMessage(
				response?.reused
					? "Esta competência já está sendo sincronizada. Acompanhando a execução atual."
					: "Sincronização iniciada no servidor. Você pode permanecer nesta tela enquanto os dados são atualizados.",
			);
			await refreshAll();
		} catch (err) {
			setError(err?.message || "Não foi possível iniciar a sincronização.");
		} finally {
			setActionLoading(false);
		}
	}

	async function openDetail(id) {
		try {
			const response = await buscarDetalheCancelamento(id);
			setDetail(response?.item || null);
		} catch (err) {
			setError(err?.message || "Não foi possível abrir detalhes.");
		}
	}

	async function openTechnologyRecords(row, page = 1) {
		setTechnologyRecords((current) => ({ ...(current || {}), row, page, loading: true }));
		try {
			const response = await buscarCancelamentos({
				competencia,
				empresa: row.empresa,
				classificacao: row.classificacao,
				tecnologiaGrupo: row.tecnologia,
				page,
			});
			setTechnologyRecords({
				row,
				data: response?.data || [],
				page: response?.page || page,
				total: response?.total || 0,
				totalPages: response?.totalPages || 1,
				loading: false,
			});
		} catch (err) {
			setTechnologyRecords(null);
			setError(err?.message || "Não foi possível carregar os clientes classificados.");
		}
	}

	function filterByClassification(classification) {
		const next = { ...tableFilters, classificacao: classification };
		setTableFilters(next);
		void loadCompetencia(1, next);
	}

	const empresaRows = useMemo(() => {
		const names = ["SEMPRE", "ONNET"];
		const rows = names.map((name) => ({
			name,
			...(empresas[name] || { ftth: 0, naoFtth: 0, total: 0 }),
		}));
		rows.push({ name: "Total", ...currentSummary.geral });
		return rows;
	}, [currentSummary.geral, empresas]);

	const exportUrl = buildCancelamentosExportUrl({
		competencia,
		...tableFilters,
	});

	return (
		<div className="space-y-6 p-6">
			<section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div>
						<p className="text-xs font-black uppercase tracking-[0.22em] text-blue-600">
							Ordem de Serviço / Cancelamentos
						</p>
						<h1 className="mt-2 text-3xl font-black text-slate-950">
							Cancelamentos
						</h1>
						<p className="mt-1 max-w-4xl text-sm font-semibold text-slate-600">
							Consulta e validação mensal do churn por empresa e tecnologia.
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<select
							value={competencia}
							onChange={(event) => setCompetencia(event.target.value)}
							className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-black text-slate-700"
						>
							{competenciaOptions.map((item) => (
								<option key={item} value={item}>
									{competenciaLabel(item)}
								</option>
							))}
						</select>
						<OrderCoverage available={competencias.map(item=>item.competencia).filter(Boolean)} initial={competencia} options={competenciaOptions} label={competenciaLabel} />
						<button
							type="button"
							onClick={refreshAll}
							disabled={loading}
							className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-black text-slate-700"
						>
							<RefreshCw size={16} /> Atualizar
						</button>
					</div>
				</div>

				<div className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
					<StatusBadge status={status} />
					<StatusBadge status={validationStatus} />
					<span className="text-sm font-bold text-slate-600">
						Última sincronização: {formatDateTime(summary?.competencia?.lastSyncedAt)}
					</span>
					{summary?.competencia?.lastError ? (
						<span className="inline-flex items-center gap-2 text-sm font-black text-red-700">
							<AlertTriangle size={16} /> {summary.competencia.lastError}
						</span>
					) : null}
					{validationStatus === "REQUIRES_REVALIDATION" ? (
						<span className="inline-flex items-center gap-2 text-sm font-black text-red-700">
							<AlertTriangle size={16} /> Os dados mudaram após a validação.
						</span>
					) : null}
				</div>
				{isAdmin ? (
					<div className="mt-3 overflow-hidden rounded-2xl border border-blue-200 bg-blue-50">
						<div className="flex flex-wrap items-center justify-between gap-4 p-4">
							<div className="flex min-w-0 items-start gap-3">
								<span className="rounded-xl bg-blue-600 p-2.5 text-white">
									<Sparkles size={20} />
								</span>
								<div>
									<p className="font-black text-blue-950">Sincronização nativa do HubSoft</p>
									<p className="mt-1 text-sm font-semibold text-blue-800">
										Atualiza {competenciaLabel(competencia)} diretamente no servidor, sem executar arquivos neste computador.
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={handleSync}
								disabled={actionLoading || activeSync?.status === "RUNNING"}
								className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-black text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
							>
								<RefreshCw
									size={17}
									className={actionLoading || activeSync?.status === "RUNNING" ? "animate-spin" : ""}
								/>
								{activeSync?.status === "RUNNING" ? "Sincronizando..." : "Sincronizar cancelamentos"}
							</button>
						</div>
						{activeSync ? (
							<div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-blue-200 bg-white/70 px-4 py-3 text-xs font-bold text-slate-600">
								<StatusBadge status={activeSync.status} />
								<span>Início: {formatDateTime(activeSync.startedAt)}</span>
								{activeSync.status === "COMPLETE" ? (
									<>
										<span>Total: {formatNumber(activeSync.totalHubsoft)}</span>
										<span>Novos: {formatNumber(activeSync.inserted)}</span>
										<span>Atualizados: {formatNumber(activeSync.updated)}</span>
										<span>Removidos: {formatNumber(activeSync.deleted)}</span>
									</>
								) : null}
							</div>
						) : null}
						{syncMessage ? (
							<p className="border-t border-blue-200 px-4 py-3 text-sm font-bold text-blue-900">
								{syncMessage}
							</p>
						) : null}
					</div>
				) : (
					<div className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm font-bold text-slate-600">
						A atualização dos dados é executada por um administrador. Você pode consultar os cancelamentos já sincronizados.
					</div>
				)}
			</section>

			{error ? (
				<div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-black text-red-700">
					{error}
				</div>
			) : null}

			{deliveryPerformance ? (
				<section className="space-y-5">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<p className="text-xs font-black uppercase tracking-[0.14em] text-blue-600">
								Desempenho real · SEMPRE
							</p>
							<h2 className="mt-1 text-xl font-black text-slate-950">
								Retiradas entregues sobre cancelamentos
							</h2>
						</div>
						<span className={`rounded-full px-3 py-2 text-xs font-black ${deliveryPerformance.achieved ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
							{deliveryPerformance.achieved ? "Alvo atingido" : `${deliveryPerformance.missingPercentagePoints.toFixed(1)} p.p. para o alvo`}
						</span>
					</div>
					<div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
						<KpiCard title="Cancelamentos base" value={formatNumber(deliveryPerformance.cancelamentos)} helper="base real" />
						<KpiCard title="Retiradas entregues" value={formatNumber(deliveryPerformance.total)} helper="realizado" tone="green" />
						<KpiCard title="Taxa real" value={formatPercent(deliveryPerformance.deliveredPercent)} helper="sobre cancelamentos" tone={deliveryPerformance.achieved ? "green" : "orange"} />
						<KpiCard title="Alvo configurado" value={formatPercent(deliveryPerformance.targetPercent)} helper={deliveryPerformance.metaModeLabel} tone="blue" />
						<KpiCard title="Falta" value={formatNumber(deliveryPerformance.missingOS)} helper={deliveryPerformance.achieved ? "alvo atingido" : "retiradas"} tone={deliveryPerformance.achieved ? "green" : "red"} />
					</div>
				</section>
			) : (
				<section className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm font-bold text-slate-600">
					Sem dados reais de metas para calcular a taxa de entrega desta competência.
				</section>
			)}

			<section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
				<KpiCard title="Total de cancelamentos" value={formatNumber(currentSummary.geral.total)} helper="geral" />
				<KpiCard title="FTTH / Fibra" value={formatNumber(currentSummary.geral.ftth)} helper={formatPercent((currentSummary.geral.ftth / Math.max(currentSummary.geral.total, 1)) * 100)} tone="green" onClick={() => filterByClassification("FTTH")} />
				<KpiCard title="Não FTTH" value={formatNumber(currentSummary.geral.naoFtth)} helper={formatPercent((currentSummary.geral.naoFtth / Math.max(currentSummary.geral.total, 1)) * 100)} tone="orange" onClick={() => filterByClassification("NAO_FTTH")} />
				<KpiCard title="Com equipamento" value={formatNumber(currentSummary.equipamentos?.comEquipamento)} helper="comodato" tone="blue" />
				<KpiCard title="Sem equipamento" value={formatNumber(currentSummary.equipamentos?.semEquipamento)} helper="auditar" tone="slate" />
			</section>

			<section className="grid gap-4 md:grid-cols-2">
				{["SEMPRE", "ONNET"].map((empresa) => {
					const row = empresas[empresa] || { ftth: 0, naoFtth: 0, total: 0 };
					return (
						<div key={empresa} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
							<div className="flex items-center justify-between">
								<h2 className="text-xl font-black text-slate-950">{empresa}</h2>
								<span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-black text-blue-700">
									Total {formatNumber(row.total)}
								</span>
							</div>
							<div className="mt-4 grid grid-cols-2 gap-3">
								<div className="rounded-2xl bg-emerald-50 p-4">
									<p className="text-xs font-black uppercase text-emerald-700">FTTH/Fibra</p>
									<p className="mt-2 text-3xl font-black text-emerald-950">{formatNumber(row.ftth)}</p>
								</div>
								<div className="rounded-2xl bg-orange-50 p-4">
									<p className="text-xs font-black uppercase text-orange-700">Não FTTH</p>
									<p className="mt-2 text-3xl font-black text-orange-950">{formatNumber(row.naoFtth)}</p>
								</div>
							</div>
						</div>
					);
				})}
			</section>

			<CompactTable
				title="Cancelamentos por Empresa"
				rows={empresaRows}
				columns={[
					{ key: "name", label: "Empresa" },
					{ key: "ftth", label: "FTTH/Fibra", render: (row) => formatNumber(row.ftth) },
					{ key: "naoFtth", label: "Não FTTH", render: (row) => formatNumber(row.naoFtth) },
					{ key: "total", label: "Total", render: (row) => formatNumber(row.total) },
					{ key: "percent", label: "% FTTH", render: (row) => formatPercent((row.ftth / Math.max(row.total, 1)) * 100) },
				]}
			/>

			<div className="grid gap-4 xl:grid-cols-2">
				<CompactTable
					title="Cancelamentos por Regional"
					rows={summary?.porRegional || []}
					columns={[
						{ key: "regional", label: "Regional" },
						{ key: "sempreFtth", label: "Sempre FTTH", render: (row) => formatNumber(row.sempreFtth) },
						{ key: "sempreNaoFtth", label: "Sempre Não FTTH", render: (row) => formatNumber(row.sempreNaoFtth) },
						{ key: "onnetFtth", label: "Onnet FTTH", render: (row) => formatNumber(row.onnetFtth) },
						{ key: "onnetNaoFtth", label: "Onnet Não FTTH", render: (row) => formatNumber(row.onnetNaoFtth) },
						{ key: "total", label: "Total", render: (row) => formatNumber(row.total) },
					]}
				/>
				<CompactTable
					title="Tecnologias"
					rows={summary?.tecnologias || []}
					onRowClick={(row) => openTechnologyRecords(row)}
					columns={[
						{ key: "tecnologia", label: "Tipo identificado" },
						{ key: "empresa", label: "Empresa" },
						{ key: "classificacao", label: "Classificação" },
						{ key: "total", label: "Quantidade", render: (row) => formatNumber(row.total) },
					]}
				/>
			</div>

			<CompactTable
				title="Cancelamentos por Cidade"
				rows={summary?.porCidade || []}
				columns={[
					{ key: "cidade", label: "Cidade" },
					{ key: "regional", label: "Regional" },
					{ key: "sempreFtth", label: "Sempre FTTH", render: (row) => formatNumber(row.sempreFtth) },
					{ key: "sempreNaoFtth", label: "Sempre Não FTTH", render: (row) => formatNumber(row.sempreNaoFtth) },
					{ key: "onnetFtth", label: "Onnet FTTH", render: (row) => formatNumber(row.onnetFtth) },
					{ key: "onnetNaoFtth", label: "Onnet Não FTTH", render: (row) => formatNumber(row.onnetNaoFtth) },
					{ key: "total", label: "Total", render: (row) => formatNumber(row.total) },
				]}
			/>

			<TechnologyRecordsModal
				state={technologyRecords}
				onClose={() => setTechnologyRecords(null)}
				onPage={(page) => openTechnologyRecords(technologyRecords.row, page)}
				onOpenDetail={openDetail}
			/>

			<section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div>
						<h2 className="text-xl font-black text-slate-950">Tabela detalhada</h2>
						<p className="text-sm font-semibold text-slate-500">
							Mostrando {formatNumber(items.length)} de {formatNumber(pagination.total)} registros, 15 por página.
						</p>
					</div>
					<div className="flex flex-wrap gap-2">
						<button
							type="button"
							onClick={handleValidate}
							disabled={actionLoading || !currentSummary.geral.total}
							className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-black text-white disabled:opacity-40"
						>
							<ShieldCheck size={16} /> Validar competência
						</button>
						<a
							href={exportUrl}
							target="_blank"
							rel="noreferrer"
							className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-black text-slate-700"
						>
							<Download size={16} /> CSV
						</a>
					</div>
				</div>

				<div className="mt-4 grid gap-2 md:grid-cols-4 xl:grid-cols-9">
					<div className="relative md:col-span-2">
						<Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
						<input
							value={tableFilters.q}
							onChange={(event) => setTableFilters((current) => ({ ...current, q: event.target.value }))}
							onKeyDown={(event) => {
								if (event.key === "Enter") loadCompetencia(1);
							}}
							placeholder="cliente, código, serviço, cidade ou regional"
							className="h-10 w-full rounded-xl border border-slate-200 pl-9 pr-3 text-sm font-semibold outline-none"
						/>
					</div>
					<input
						value={tableFilters.cidade}
						onChange={(event) => setTableFilters((current) => ({ ...current, cidade: event.target.value }))}
						onKeyDown={(event) => {
							if (event.key === "Enter") loadCompetencia(1);
						}}
						placeholder="Pesquisar cidade"
						className="h-10 min-w-0 rounded-xl border border-slate-200 px-3 text-xs font-black text-slate-700 outline-none"
					/>
					<input
						value={tableFilters.regional}
						onChange={(event) => setTableFilters((current) => ({ ...current, regional: event.target.value }))}
						onKeyDown={(event) => {
							if (event.key === "Enter") loadCompetencia(1);
						}}
						placeholder="Pesquisar regional"
						className="h-10 min-w-0 rounded-xl border border-slate-200 px-3 text-xs font-black text-slate-700 outline-none"
					/>
					{[
						["empresa", ["", "SEMPRE", "ONNET"]],
						["classificacao", ["", "FTTH", "NAO_FTTH"]],
						["tecnologia", ["", ...(filters.tecnologias || [])]],
						["motivo", ["", ...(filters.motivos || [])]],
					].map(([key, options]) => (
						<select
							key={key}
							value={tableFilters[key]}
							onChange={(event) => setTableFilters((current) => ({ ...current, [key]: event.target.value }))}
							className="h-10 min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-black text-slate-700"
						>
							{options.map((option) => (
								<option key={option || "all"} value={option}>
									{option || "Todos"}
								</option>
							))}
						</select>
					))}
					<button
						type="button"
						onClick={() => loadCompetencia(1)}
						className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 text-xs font-black text-white"
					>
						<Filter size={14} /> Filtrar
					</button>
				</div>

				<div className="mt-5 overflow-hidden rounded-2xl border border-slate-200">
					<table className="min-w-full divide-y divide-slate-100 text-left text-sm">
						<thead className="bg-slate-50 text-xs font-black uppercase tracking-[0.12em] text-slate-500">
							<tr>
								<th className="px-4 py-3">Cliente</th>
								<th className="px-4 py-3">Empresa</th>
								<th className="px-4 py-3">Serviço</th>
								<th className="px-4 py-3">Tecnologia</th>
								<th className="px-4 py-3">Cidade</th>
								<th className="px-4 py-3">Data</th>
								<th className="px-4 py-3">Motivo</th>
								<th className="px-4 py-3">Ações</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-slate-100">
							{loading ? (
								<tr>
									<td colSpan={8} className="px-4 py-10 text-center font-black text-slate-500">
										Carregando cancelamentos...
									</td>
								</tr>
							) : items.length ? (
								items.map((item) => (
									<tr key={item.id} className="align-top">
										<td className="px-4 py-3">
											<p className="font-black text-slate-950">{item.clienteNome || "-"}</p>
											<p className="text-xs font-semibold text-slate-500">
												{item.codigoCliente || "-"} · {item.clienteServicoId || "-"}
											</p>
										</td>
										<td className="px-4 py-3 font-black text-slate-700">{item.empresa}</td>
										<td className="max-w-sm px-4 py-3 font-semibold text-slate-700">{item.servico}</td>
										<td className="px-4 py-3">
											<p className="font-black text-slate-800">{item.tecnologiaOriginal || "-"}</p>
											<p className="text-xs font-black text-blue-600">{item.classificacaoTecnologia}</p>
										</td>
										<td className="px-4 py-3">
											<p className="font-semibold text-slate-700">{item.cidade || "-"}</p>
											<p className="text-xs font-semibold text-slate-500">{item.regionalNome || "Sem regional"}</p>
										</td>
										<td className="px-4 py-3 font-semibold text-slate-700">{formatDate(item.dataCancelamento)}</td>
										<td className="max-w-xs px-4 py-3 text-xs font-semibold text-slate-600">{item.motivoCancelamento || "-"}</td>
										<td className="px-4 py-3">
											<button
												type="button"
												onClick={() => openDetail(item.id)}
												className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-black text-slate-700"
											>
												<Eye size={14} /> Ver
											</button>
										</td>
									</tr>
								))
							) : (
								<tr>
									<td colSpan={8} className="px-4 py-10 text-center font-black text-slate-500">
										Nenhum cancelamento encontrado.
									</td>
								</tr>
							)}
						</tbody>
					</table>
				</div>
				<div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm font-black text-slate-600">
					<span>
						Mostrando página {pagination.page} de {pagination.totalPages} · {formatNumber(pagination.total)} registro(s) · 15 por página
					</span>
					<div className="flex items-center gap-2">
						<button
							type="button"
							disabled={loading || pagination.page <= 1}
							onClick={() => loadCompetencia(Math.max(1, pagination.page - 1))}
							className="rounded-xl border border-slate-200 px-4 py-2 disabled:opacity-40"
						>
							Anterior
						</button>
						<button
							type="button"
							disabled={loading || pagination.page >= pagination.totalPages}
							onClick={() => loadCompetencia(Math.min(pagination.totalPages, pagination.page + 1))}
							className="rounded-xl border border-slate-200 px-4 py-2 disabled:opacity-40"
						>
							Próxima
						</button>
					</div>
				</div>
			</section>

			<section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
				<h2 className="text-xl font-black text-slate-950">Histórico mensal e sincronizações</h2>
				<div className="mt-4 grid gap-4 xl:grid-cols-2">
					<div className="space-y-2">
						{competencias.slice(0, 12).map((item) => (
							<button
								key={item.competencia}
								type="button"
								onClick={() => setCompetencia(item.competencia)}
								className="flex w-full items-center justify-between rounded-2xl border border-slate-200 p-3 text-left"
							>
								<span>
									<span className="block font-black text-slate-900">{competenciaLabel(item.competencia)}</span>
									<span className="text-xs font-semibold text-slate-500">Total {formatNumber(item.totalRecords)}</span>
								</span>
								<span className="flex flex-wrap justify-end gap-2">
									<StatusBadge status={item.status} />
									<StatusBadge status={item.validationStatus} />
								</span>
							</button>
						))}
					</div>
					<SyncHistoryList items={syncHistory} />
				</div>
			</section>

			<DetailModal
				key={detail?.id || "closed"}
				item={detail}
				onClose={() => setDetail(null)}
				onSave={(payload) => void saveTechnologyRule({
					detail,
					payload,
					setActionLoading,
					setDetail,
					setError,
					setSyncMessage,
					reload: () => loadCompetencia(pagination.page),
				})}
				saving={actionLoading}
				canManage={isAdmin}
			/>
		</div>
	);
}
