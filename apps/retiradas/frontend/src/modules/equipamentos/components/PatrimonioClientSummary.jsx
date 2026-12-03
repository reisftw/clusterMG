import { PackageSearch } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { subscribeRealtimeTopics } from "../../../services/realtimeEvents";
import { buscarClientePatrimonial } from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export default function PatrimonioClientSummary({ identifier, compact = false }) {
	const [data, setData] = useState(null);
	useEffect(() => {
		let active = true;
		const value = String(identifier || "").trim();
		if (!value) { void Promise.resolve().then(() => { if (active) setData(null); }); return () => { active = false; }; }
		const load = () => buscarClientePatrimonial(value).then((result) => { if (active) setData(result); }).catch(() => { if (active) setData(null); });
		void load();
		const unsubscribe = subscribeRealtimeTopics(["patrimonio", "estoque", "maps", "agendamentos"], () => void load(), { debounceMs: 800 });
		return () => { active = false; unsubscribe(); };
	}, [identifier]);
	if (!data) return null;
	return <div className={`rounded-xl border border-blue-200 bg-blue-50 ${compact ? "p-3" : "p-4"}`}>
		<div className="flex items-start justify-between gap-3"><div className="flex gap-2"><PackageSearch size={18} className="mt-0.5 shrink-0 text-blue-700" /><div><strong className="text-sm text-blue-950">Patrimônio vinculado</strong><p className="text-xs text-blue-800">{data.summary.equipment} equipamento(s) · {money.format(data.summary.currentValue || 0)} depreciado</p><p className="text-xs text-blue-700">{data.summary.pending || 0} pendente(s) · {data.summary.scheduled || 0} agendado(s) · {data.summary.recovered || 0} recuperado(s)</p></div></div><Link className="whitespace-nowrap text-xs font-bold text-blue-700 underline" to={`/estoque/equipamentos/cliente/${encodeURIComponent(data.client.id || data.client.code)}`}>Abrir ficha</Link></div>
	</div>;
}
