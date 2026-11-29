import { useCallback, useEffect, useState } from "react";
import {
	AlertTriangle,
	ChevronLeft,
	ChevronRight,
	ClipboardCheck,
	Database,
	Download,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import Spinner from "../../../components/ui/Spinner";
import { subscribeRealtimeTopics } from "../../../services/realtimeEvents";
import {
	buscarAuditoriaPatrimonial,
	buscarConciliacaoPatrimonial,
	buscarFilaPatrimonial,
	buscarMonitoramentoPatrimonial,
	sincronizarInventarioEquipamentos,
} from "../services/equipamentosService";

const integer = new Intl.NumberFormat("pt-BR");
const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" });

function Metric({ label, value, tone = "default" }) {
	const tones = {
		default: "border-gray-200 bg-white",
		good: "border-emerald-200 bg-emerald-50",
		warn: "border-amber-200 bg-amber-50",
	};
	return (
		<div className={`rounded-lg border p-4 ${tones[tone]}`}>
			<span className="text-xs font-semibold uppercase text-gray-500">{label}</span>
			<strong className="mt-1 block text-2xl text-gray-950">{value}</strong>
		</div>
	);
}

export default function PatrimonioAdminPage() {
	const [queueFilters, setQueueFilters] = useState({ page: 1, pageSize: 25, status: "" });
	const [auditPage, setAuditPage] = useState(1);
	const [data, setData] = useState(null);
	const [error, setError] = useState("");
	const [syncing, setSyncing] = useState(false);

	const load = useCallback(async () => {
		try {
			const [monitoring, reconciliation, queue, audit] = await Promise.all([
				buscarMonitoramentoPatrimonial(),
				buscarConciliacaoPatrimonial(),
				buscarFilaPatrimonial(queueFilters),
				buscarAuditoriaPatrimonial({ page: auditPage, pageSize: 15 }),
			]);
			setData({ monitoring, reconciliation, queue, audit });
			setError("");
		} catch (failure) {
			setError(failure?.message || "Não foi possível carregar a administração patrimonial.");
		}
	}, [auditPage, queueFilters]);

	useEffect(() => {
		void load();
		return subscribeRealtimeTopics(["patrimonio", "estoque", "maps", "agendamentos"], () => void load(), { debounceMs: 800 });
	}, [load]);

	const sync = async () => {
		setSyncing(true);
		try {
			await sincronizarInventarioEquipamentos();
			setError("");
		} catch (failure) {
			setError(failure?.message || "Não foi possível iniciar a sincronização.");
		} finally {
			setSyncing(false);
		}
	};

	if (!data && !error) return <Spinner fullScreen />;
	const monitor = data?.monitoring || {};
	const queue = data?.queue || { items: [], pagination: {} };
	const reconciliation = data?.reconciliation || {};
	const audit = data?.audit || { items: [], pagination: {} };

	return (
		<div className="space-y-5">
			<header className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Patrimônio</p>
					<h1 className="mt-1 flex items-center gap-2 text-2xl font-bold"><ShieldCheck className="text-blue-600" /> Administração e integridade</h1>
					<p className="text-sm text-gray-500">Fila HubSoft, conciliação, auditoria e cobertura da carteira.</p>
				</div>
				<button type="button" onClick={sync} disabled={syncing} className="btn-primary inline-flex items-center gap-2 disabled:opacity-60">
					<RefreshCw size={17} className={syncing ? "animate-spin" : ""} /> {syncing ? "Iniciando" : "Sincronizar"}
				</button>
			</header>

			{error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p>}

			<section>
				<h2 className="mb-3 flex items-center gap-2 font-bold"><Database size={18} className="text-blue-600" /> Cobertura e monitoramento</h2>
				<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
					<Metric label="Elegíveis" value={integer.format(monitor.assets?.eligible || 0)} />
					<Metric label="Classificação" value={`${Number(monitor.assets?.classificationCoverage || 0).toFixed(1)}%`} tone="good" />
					<Metric label="Avaliação" value={`${Number(monitor.assets?.valuationCoverage || 0).toFixed(1)}%`} tone="good" />
					<Metric label="Fila pendente" value={integer.format(monitor.queue?.pending || 0)} tone={monitor.queue?.pending ? "warn" : "good"} />
					<Metric label="Sem equipamento" value={integer.format(monitor.queue?.empty || 0)} />
					<Metric label="Falhas" value={integer.format(monitor.queue?.failed || 0)} tone={monitor.queue?.failed ? "warn" : "good"} />
				</div>
				<p className="mt-2 text-right text-xs text-gray-500">Último ativo atualizado: {monitor.lastAssetUpdate ? dateTime.format(new Date(monitor.lastAssetUpdate)) : "não informado"}</p>
			</section>

			<section className="rounded-lg border bg-white">
				<header className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
					<div><h2 className="font-bold">Fila de enriquecimento HubSoft</h2><p className="text-sm text-gray-500">Processamento persistente, retomável e com tentativas controladas.</p></div>
					<select className="input-field max-w-52" value={queueFilters.status} onChange={(event) => setQueueFilters({ ...queueFilters, page: 1, status: event.target.value })}>
						<option value="">Todos os estados</option><option value="PENDING">Pendente</option><option value="RUNNING">Processando</option><option value="COMPLETE">Concluído</option><option value="EMPTY">Sem equipamento</option><option value="FAILED">Falha</option>
					</select>
				</header>
				<div className="overflow-x-auto"><table className="w-full min-w-[850px] text-sm"><thead className="bg-gray-50 text-left text-xs uppercase text-gray-500"><tr><th className="p-3">Cliente</th><th className="p-3">Serviço</th><th className="p-3">Estado</th><th className="p-3">Tentativas</th><th className="p-3">Próxima tentativa</th><th className="p-3">Detalhe</th></tr></thead><tbody>{queue.items.map((item) => <tr key={item.id} className="border-t"><td className="p-3 font-semibold">{item.client_id}</td><td className="p-3">{item.service_id || "-"}</td><td className="p-3">{item.status}</td><td className="p-3">{item.attempts}</td><td className="p-3">{item.next_attempt_at ? dateTime.format(new Date(item.next_attempt_at)) : "-"}</td><td className="max-w-md truncate p-3 text-gray-500" title={item.last_error}>{item.last_error || "-"}</td></tr>)}</tbody></table></div>
				<footer className="flex items-center justify-between border-t p-3"><span className="text-sm text-gray-500">{integer.format(queue.pagination.total || 0)} vínculo(s)</span><div className="flex gap-2"><button type="button" className="rounded-lg border p-2 disabled:opacity-40" disabled={(queue.pagination.page || 1) <= 1} onClick={() => setQueueFilters({ ...queueFilters, page: queueFilters.page - 1 })}><ChevronLeft size={18} /></button><button type="button" className="rounded-lg border p-2 disabled:opacity-40" disabled={(queue.pagination.page || 1) >= (queue.pagination.totalPages || 1)} onClick={() => setQueueFilters({ ...queueFilters, page: queueFilters.page + 1 })}><ChevronRight size={18} /></button></div></footer>
			</section>

			<section className="grid gap-5 xl:grid-cols-2">
				<div className="rounded-lg border bg-white p-4"><h2 className="flex items-center gap-2 font-bold"><ClipboardCheck size={18} className="text-emerald-600" /> Conciliação</h2><dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-gray-500">Duplicidades</dt><dd className="text-xl font-bold">{integer.format(reconciliation.duplicateIdentities || 0)}</dd></div><div><dt className="text-gray-500">Sem identidade</dt><dd className="text-xl font-bold">{integer.format(reconciliation.withoutIdentity || 0)}</dd></div><div><dt className="text-gray-500">Sem cliente</dt><dd className="text-xl font-bold">{integer.format(reconciliation.withoutClient || 0)}</dd></div><div><dt className="text-gray-500">Sem classificação</dt><dd className="text-xl font-bold">{integer.format(reconciliation.withoutClassification || 0)}</dd></div></dl></div>
				<div className="rounded-lg border bg-white p-4"><h2 className="flex items-center gap-2 font-bold"><Download size={18} className="text-blue-600" /> Relatórios</h2><div className="mt-4 grid gap-2"><a className="rounded-lg border px-4 py-3 font-semibold hover:bg-gray-50" href="/api/equipment-inventory/reports/executive.pdf">Relatório executivo PDF</a><a className="rounded-lg border px-4 py-3 font-semibold hover:bg-gray-50" href="/api/equipment-inventory/reports/assets.xlsx">Inventário completo XLSX</a><a className="rounded-lg border px-4 py-3 font-semibold hover:bg-gray-50" href="/api/equipment-inventory/reports/clients.csv">Clientes e contratos CSV</a></div></div>
			</section>

			<section className="rounded-lg border bg-white">
				<header className="border-b p-4"><h2 className="flex items-center gap-2 font-bold"><AlertTriangle size={18} className="text-amber-600" /> Auditoria administrativa</h2></header>
				<div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-gray-50 text-left text-xs uppercase text-gray-500"><tr><th className="p-3">Data</th><th className="p-3">Usuário</th><th className="p-3">Ação</th><th className="p-3">Entidade</th><th className="p-3">Motivo</th></tr></thead><tbody>{audit.items.map((item) => <tr key={item.id} className="border-t"><td className="p-3">{dateTime.format(new Date(item.created_at))}</td><td className="p-3">{item.created_by}</td><td className="p-3 font-semibold">{item.action}</td><td className="p-3">{item.entity_type} · {item.entity_id}</td><td className="p-3 text-gray-500">{item.reason || "-"}</td></tr>)}</tbody></table></div>
				<footer className="flex items-center justify-between border-t p-3"><span className="text-sm text-gray-500">{integer.format(audit.pagination.total || 0)} registro(s)</span><div className="flex gap-2"><button type="button" className="rounded-lg border p-2 disabled:opacity-40" disabled={auditPage <= 1} onClick={() => setAuditPage(auditPage - 1)}><ChevronLeft size={18} /></button><button type="button" className="rounded-lg border p-2 disabled:opacity-40" disabled={auditPage >= (audit.pagination.totalPages || 1)} onClick={() => setAuditPage(auditPage + 1)}><ChevronRight size={18} /></button></div></footer>
			</section>
	</div>
	);
}
