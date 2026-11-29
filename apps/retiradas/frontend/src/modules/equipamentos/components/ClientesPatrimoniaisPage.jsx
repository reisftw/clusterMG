import { ChevronLeft, ChevronRight, Search, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Spinner from "../../../components/ui/Spinner";
import { buscarClientesPatrimoniais } from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

export default function ClientesPatrimoniaisPage() {
	const [filters, setFilters] = useState({ search: "", page: 1, pageSize: 25 });
	const [data, setData] = useState(null); const [error, setError] = useState("");
	const load = useCallback(async () => { try { setData(await buscarClientesPatrimoniais(filters)); setError(""); } catch (failure) { setError(failure?.message || "Nao foi possivel carregar os clientes."); } }, [filters]);
	useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);
	if (!data && !error) return <Spinner fullScreen />;
	const pagination = data?.pagination || { page: 1, totalPages: 1, total: 0 };
	return <div className="space-y-5"><header><p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Patrimônio</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-bold"><Users className="text-blue-600" /> Clientes e contratos</h1><p className="text-sm text-gray-500">Carteira priorizada pelo valor patrimonial atual conhecido.</p></header>
		<section className="rounded-lg border bg-white p-4"><label className="relative block max-w-xl"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input className="input-field pl-10" value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value, page: 1 })} placeholder="Cliente, codigo, cidade ou regional..." /></label></section>
		{error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p>}
		<section className="overflow-hidden rounded-lg border bg-white shadow-sm"><div className="overflow-x-auto"><table className="w-full min-w-[1050px] text-sm"><thead className="bg-gray-50 text-left text-xs uppercase text-gray-500"><tr><th className="p-3">Cliente</th><th className="p-3">Local</th><th className="p-3 text-right">Equipamentos</th><th className="p-3 text-right">AX</th><th className="p-3 text-right">AC</th><th className="p-3 text-right">FAST</th><th className="p-3 text-right">Referencia</th><th className="p-3 text-right">Depreciado</th><th className="p-3"></th></tr></thead><tbody>{(data?.items || []).map((item) => <tr key={item.id || item.code} className="border-t"><td className="p-3"><strong>{item.name || "Cliente sem nome"}</strong><div className="text-xs text-gray-500">{item.code || item.id}</div></td><td className="p-3">{item.city}<div className="text-xs text-gray-500">{item.regional}</div></td><td className="p-3 text-right font-semibold">{integer.format(item.equipment)}</td><td className="p-3 text-right">{integer.format(item.ax || 0)}</td><td className="p-3 text-right">{integer.format(item.ac || 0)}</td><td className="p-3 text-right">{integer.format(item.fast || 0)}</td><td className="p-3 text-right">{money.format(item.referenceValue || 0)}</td><td className="p-3 text-right font-semibold">{money.format(item.currentValue || 0)}</td><td className="p-3"><Link className="rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white" to={`/estoque/equipamentos/cliente/${encodeURIComponent(item.id || item.code)}`}>Abrir ficha</Link></td></tr>)}</tbody></table></div><footer className="flex items-center justify-between border-t p-3"><span className="text-sm text-gray-500">{integer.format(pagination.total)} cliente(s) · página {pagination.page} de {pagination.totalPages}</span><div className="flex gap-2"><button className="rounded-lg border p-2 disabled:opacity-40" disabled={pagination.page <= 1} onClick={() => setFilters({ ...filters, page: pagination.page - 1 })}><ChevronLeft size={18} /></button><button className="rounded-lg border p-2 disabled:opacity-40" disabled={pagination.page >= pagination.totalPages} onClick={() => setFilters({ ...filters, page: pagination.page + 1 })}><ChevronRight size={18} /></button></div></footer></section>
	</div>;
}
