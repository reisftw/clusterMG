import { ChevronLeft, ChevronRight, ExternalLink, Search, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Spinner from "../../../components/ui/Spinner";
import { subscribeRealtimeTopics } from "../../../services/realtimeEvents";
import { buscarClientesPatrimoniais } from "../services/equipamentosService";
import PatrimonioTechnicianAssignmentModal from "./PatrimonioTechnicianAssignmentModal";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const initialFilters = { search: "", regional: "", city: "", neighborhood: "", technology: "", category: "", status: "", minValue: "", maxValue: "", sort: "value", page: 1, pageSize: 25 };

export default function ClientesPatrimoniaisPage() {
	const [searchParams] = useSearchParams();
	const [filters, setFilters] = useState(() => ({ ...initialFilters, ...Object.fromEntries([...searchParams].filter(([key]) => key in initialFilters)) }));
	const [data, setData] = useState(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);
	const [assignClient, setAssignClient] = useState(null);
	const update = (field, value) => setFilters((current) => ({ ...current, [field]: value, page: 1 }));
	const load = useCallback(async () => {
		setLoading(true);
		try { setData(await buscarClientesPatrimoniais(filters)); setError(""); }
		catch (failure) { setError(failure?.message || "Não foi possível carregar os clientes."); }
		finally { setLoading(false); }
	}, [filters]);
	useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer); }, [load]);
	useEffect(() => subscribeRealtimeTopics(["patrimonio", "estoque", "maps", "agendamentos"], () => void load(), { debounceMs: 800 }), [load]);
	if (!data && !error) return <Spinner fullScreen />;
	const pagination = data?.pagination || { page: 1, totalPages: 1, total: 0 };
	return <div className="space-y-5">
		<header><p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Patrimônio</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-bold"><Users className="text-blue-600" /> Clientes e contratos</h1><p className="text-sm text-gray-500">Carteira filtrável e paginada diretamente na base patrimonial.</p></header>
		<section className="grid gap-3 rounded-lg border bg-white p-4 md:grid-cols-2 xl:grid-cols-4">
			<label className="relative md:col-span-2"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input className="input-field pl-10" value={filters.search} onChange={(event) => update("search", event.target.value)} placeholder="Cliente, código, contrato ou O.S..." /></label>
			<input className="input-field" value={filters.regional} onChange={(event) => update("regional", event.target.value)} placeholder="Regional" />
			<input className="input-field" value={filters.city} onChange={(event) => update("city", event.target.value)} placeholder="Cidade" />
			<input className="input-field" value={filters.neighborhood} onChange={(event) => update("neighborhood", event.target.value)} placeholder="Bairro" />
			<select className="input-field" value={filters.technology} onChange={(event) => update("technology", event.target.value)}><option value="">Todas tecnologias</option><option>AX</option><option>AC</option><option>FAST</option><option>BRIDGE</option><option value="NAO_IDENTIFICADO">Não identificada</option></select>
			<select className="input-field" value={filters.category} onChange={(event) => update("category", event.target.value)}><option value="">Todas categorias</option><option>ONT</option><option>ONU</option><option>ROTEADOR</option></select>
			<select className="input-field" value={filters.status} onChange={(event) => update("status", event.target.value)}><option value="">Todos status</option><option value="PENDING">Pendente</option><option value="SCHEDULED">Agendado</option><option value="RECOVERED_STORE">Recuperado em loja</option><option value="RECOVERED_TECHNICIAN">Recuperado por técnico</option></select>
			<select className="input-field" value={filters.aging || ""} onChange={(event) => update("aging", event.target.value)}><option value="">Todas as idades</option><option value="ATE_7">Até 7 dias</option><option value="8_A_15">8 a 15 dias</option><option value="16_A_30">16 a 30 dias</option><option value="31_A_60">31 a 60 dias</option><option value="61_A_90">61 a 90 dias</option><option value="91_A_180">91 a 180 dias</option><option value="ACIMA_180">Acima de 180 dias</option><option value="SEM_DATA">Sem data</option></select>
			<input type="number" min="0" className="input-field" value={filters.minValue} onChange={(event) => update("minValue", event.target.value)} placeholder="Valor mínimo" />
			<input type="number" min="0" className="input-field" value={filters.maxValue} onChange={(event) => update("maxValue", event.target.value)} placeholder="Valor máximo" />
			<select className="input-field" value={filters.sort} onChange={(event) => update("sort", event.target.value)}><option value="value">Maior patrimônio</option><option value="quantity">Maior quantidade</option><option value="age">Mais antigo</option><option value="recent">Movimentação recente</option><option value="name">Nome</option></select>
			<button type="button" className="rounded-lg border px-4 py-2 font-semibold" onClick={() => setFilters(initialFilters)}>Limpar filtros</button>
		</section>
		{error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p>}
		<section className={`overflow-hidden rounded-lg border bg-white shadow-sm ${loading ? "opacity-60" : ""}`}><div className="overflow-x-auto"><table className="w-full min-w-[1250px] text-sm"><thead className="bg-gray-50 text-left text-xs uppercase text-gray-500"><tr><th className="p-3">Cliente</th><th className="p-3">Local</th><th className="p-3">Contrato / O.S.</th><th className="p-3 text-right">Equip.</th><th className="p-3 text-right">AX</th><th className="p-3 text-right">AC</th><th className="p-3 text-right">FAST</th><th className="p-3 text-right">Referência</th><th className="p-3 text-right">Depreciado</th><th className="p-3"></th></tr></thead><tbody>{(data?.items || []).map((item) => <tr key={item.id || item.code} className="border-t align-top"><td className="p-3"><strong>{item.name || "Cliente sem nome"}</strong><div className="text-xs text-gray-500">{item.code || item.id}</div></td><td className="p-3">{item.city || "Não informada"}<div className="text-xs text-gray-500">{item.regional || "Sem regional"} · {item.neighborhood || "Sem bairro"}</div></td><td className="p-3"><span className="block">{item.contracts?.join(", ") || "Sem contrato"}</span><div className="mt-1 flex max-w-80 flex-wrap gap-1">{item.orders?.length ? item.orders.map((order, index) => <a key={`${order.id}-${order.number}-${index}`} href={`/api/equipment-inventory/clients/${encodeURIComponent(item.code)}/hubsoft`} target="_blank" rel="noreferrer" title={`${order.type || "O.S."} · ${order.status || "sem status"}`} className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700">O.S. {order.number || order.id}<ExternalLink size={12} /></a>) : <span className="text-xs text-gray-500">Sem O.S.</span>}</div></td><td className="p-3 text-right font-semibold">{integer.format(item.equipment)}</td><td className="p-3 text-right">{integer.format(item.ax || 0)}</td><td className="p-3 text-right">{integer.format(item.ac || 0)}</td><td className="p-3 text-right">{integer.format(item.fast || 0)}</td><td className="p-3 text-right">{money.format(item.referenceValue || 0)}</td><td className="p-3 text-right font-semibold">{money.format(item.currentValue || 0)}</td><td className="p-3"><div className="flex flex-col gap-2"><Link className="whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2 text-center font-semibold text-white" to={`/estoque/equipamentos/cliente/${encodeURIComponent(item.id || item.code)}`}>Abrir ficha</Link><button type="button" onClick={() => setAssignClient(item)} className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-3 py-2 font-semibold text-blue-700"><UserPlus size={15} /> Atribuir técnico</button></div></td></tr>)}{!data?.items?.length && <tr><td colSpan="10" className="p-10 text-center text-gray-500">Nenhum cliente encontrado com estes filtros.</td></tr>}</tbody></table></div><footer className="flex flex-wrap items-center justify-between gap-3 border-t p-3"><span className="text-sm text-gray-500">{integer.format(pagination.total)} cliente(s) · página {pagination.page} de {pagination.totalPages}</span><div className="flex gap-2"><button className="rounded-lg border p-2 disabled:opacity-40" disabled={pagination.page <= 1} onClick={() => setFilters({ ...filters, page: pagination.page - 1 })} aria-label="Página anterior"><ChevronLeft size={18} /></button><button className="rounded-lg border p-2 disabled:opacity-40" disabled={pagination.page >= pagination.totalPages} onClick={() => setFilters({ ...filters, page: pagination.page + 1 })} aria-label="Próxima página"><ChevronRight size={18} /></button></div></footer></section>
		{assignClient && <PatrimonioTechnicianAssignmentModal client={assignClient} onClose={() => setAssignClient(null)} />}
	</div>;
}
