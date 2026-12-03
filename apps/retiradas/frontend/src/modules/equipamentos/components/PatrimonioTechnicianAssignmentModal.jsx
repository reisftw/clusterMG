import { Loader2, UserPlus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
	buscarSolicitacaoOrdemServico,
	buscarTecnicosSolicitacao,
	criarSolicitacaoOrdemServico,
} from "../../serviceOrders/requests/services/serviceOrderRequestsService";

export default function PatrimonioTechnicianAssignmentModal({ client, onClose }) {
	const [technicians, setTechnicians] = useState([]);
	const [selectedId, setSelectedId] = useState("");
	const [search, setSearch] = useState("");
	const [request, setRequest] = useState(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const filtered = useMemo(() => technicians.filter((item) =>
		`${item.displayName || ""} ${item.name || ""}`.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR"))), [search, technicians]);

	useEffect(() => {
		buscarTecnicosSolicitacao().then((response) => setTechnicians(response?.items || []))
			.catch((failure) => setError(failure?.message || "Não foi possível carregar os técnicos."))
			.finally(() => setLoading(false));
	}, []);
	useEffect(() => {
		if (!request?.id || ["COMPLETED", "FAILED"].includes(request.status)) return undefined;
		const timer = window.setInterval(() => buscarSolicitacaoOrdemServico(request.id)
			.then((response) => setRequest(response?.item || null))
			.catch((failure) => setError(failure?.message || "Não foi possível acompanhar a atribuição.")), 1000);
		return () => window.clearInterval(timer);
	}, [request?.id, request?.status]);

	const submit = async () => {
		const technician = technicians.find((item) => String(item.id) === selectedId);
		if (!technician) return;
		setLoading(true); setError("");
		try {
			const response = await criarSolicitacaoOrdemServico(String(client.code), technician);
			setRequest(response?.item || null);
		} catch (failure) { setError(failure?.message || "Não foi possível atribuir a O.S."); }
		finally { setLoading(false); }
	};

	return <div className="fixed inset-0 z-[90] grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true">
		<div className="w-full max-w-xl rounded-lg bg-white shadow-2xl">
			<header className="flex items-start justify-between gap-3 border-b p-5"><div><p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Tratativa de O.S.</p><h2 className="mt-1 text-xl font-bold">Atribuir técnico</h2><p className="text-sm text-gray-500">{client.name} · cliente {client.code}</p></div><button type="button" onClick={onClose} className="rounded-lg border p-2" aria-label="Fechar"><X size={18} /></button></header>
			<div className="space-y-4 p-5">
				{!request && <><input className="input-field" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pesquisar técnico" /><select className="input-field" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} disabled={loading}><option value="">Selecione o técnico</option>{filtered.slice(0, 200).map((item) => <option key={item.id} value={item.id}>{item.displayName || item.name}</option>)}</select><p className="text-xs text-gray-500">O sistema valida o cliente e encaminha somente uma O.S. aberta de retirada.</p></>}
				{request && <div className={`rounded-lg border p-4 ${request.status === "FAILED" ? "border-red-200 bg-red-50 text-red-700" : request.status === "COMPLETED" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-blue-200 bg-blue-50 text-blue-700"}`}><p className="flex items-center gap-2 font-semibold">{!["COMPLETED", "FAILED"].includes(request.status) && <Loader2 size={16} className="animate-spin" />}{request.stage || request.status}</p>{request.resultMessage && <p className="mt-2 text-sm">{request.resultMessage}</p>}{request.errorMessage && <p className="mt-2 text-sm">{request.errorMessage}</p>}</div>}
				{error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
			</div>
			<footer className="flex justify-end gap-2 border-t p-4"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 font-semibold">Fechar</button>{!request && <button type="button" onClick={submit} disabled={loading || !selectedId} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50"><UserPlus size={16} /> Atribuir</button>}</footer>
		</div>
	</div>;
}
