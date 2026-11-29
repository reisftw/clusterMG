import { Building2, Calculator, ExternalLink, MapPin, Package, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import Spinner from "../../../components/ui/Spinner";
import { hasPermission } from "../../../constants/roles";
import { useAuthContext } from "../../../context/AuthContext";
import { buscarInventarioEquipamentos, salvarValorEquipamento, sincronizarInventarioEquipamentos } from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");

function LocationTable({ title, icon: Icon, rows }) {
	return <section className="overflow-hidden rounded-lg border bg-white"><header className="flex items-center gap-2 border-b p-4"><Icon size={18} className="text-blue-600" /><h2 className="font-bold text-gray-900">{title}</h2></header><div className="max-h-96 overflow-auto"><table className="w-full text-sm"><thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase text-gray-500"><tr><th className="p-3">Local</th><th className="p-3 text-right">Quantidade</th><th className="p-3 text-right">Valor atual</th></tr></thead><tbody>{rows.map((row) => <tr key={row.name} className="border-t"><td className="p-3 font-medium">{row.name}</td><td className="p-3 text-right">{integer.format(row.quantity)}</td><td className="p-3 text-right font-semibold">{money.format(row.currentValue || 0)}</td></tr>)}</tbody></table></div></section>;
}

function ValueModal({ group, canEdit, onClose, onSaved }) {
	const [form, setForm] = useState(() => ({ unitValue: "", annualDepreciationPercent: "", marketValue: "", marketSourceUrl: "", marketLabel: "", ...group.config }));
	const [saving, setSaving] = useState(false);
	const save = async (event) => { event.preventDefault(); setSaving(true); try { await salvarValorEquipamento(group.key, form); await onSaved(); onClose(); } finally { setSaving(false); } };
	return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true"><div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-lg bg-white shadow-2xl">
		<header className="sticky top-0 z-10 flex items-start justify-between border-b bg-white p-5"><div><p className="text-xs font-semibold uppercase text-blue-600">{group.type}</p><h3 className="mt-1 text-lg font-bold text-gray-900">{group.model}</h3><p className="mt-1 text-sm text-gray-500">{integer.format(group.quantity)} equipamento(s)</p></div><button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-gray-100" aria-label="Fechar"><X size={20} /></button></header>
		<form onSubmit={save} className="space-y-5 p-5"><div className="grid gap-4 sm:grid-cols-3">
			<label className="text-sm font-medium">Valor individual<input disabled={!canEdit} type="number" min="0" step="0.01" value={form.unitValue} onChange={(e) => setForm({ ...form, unitValue: e.target.value })} className="input-field mt-1" /></label>
			<label className="text-sm font-medium">Depreciação anual (%)<input disabled={!canEdit} type="number" min="0" max="100" step="0.01" value={form.annualDepreciationPercent} onChange={(e) => setForm({ ...form, annualDepreciationPercent: e.target.value })} className="input-field mt-1" /></label>
			<label className="text-sm font-medium">Valor de mercado<input disabled={!canEdit} type="number" min="0" step="0.01" value={form.marketValue} onChange={(e) => setForm({ ...form, marketValue: e.target.value })} className="input-field mt-1" /></label>
		</div><div className="grid gap-4 sm:grid-cols-2">
			<label className="text-sm font-medium">Descrição da referência<input disabled={!canEdit} value={form.marketLabel} onChange={(e) => setForm({ ...form, marketLabel: e.target.value })} className="input-field mt-1" /></label>
			<label className="text-sm font-medium">Fonte de mercado<input disabled={!canEdit} type="url" value={form.marketSourceUrl} onChange={(e) => setForm({ ...form, marketSourceUrl: e.target.value })} className="input-field mt-1" /></label>
		</div>{form.marketSourceUrl && <a href={form.marketSourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm font-semibold text-blue-600"><ExternalLink size={15} /> Consultar fonte</a>}
		<div className="rounded-lg border bg-gray-50 p-4 text-sm text-gray-600"><strong className="text-gray-900">Cálculo:</strong> depreciação linear desde a entrada no estoque. Sem data de entrada, o valor individual é mantido.</div>
		<div><h4 className="mb-2 text-sm font-bold">Itens deste modelo</h4><div className="max-h-64 overflow-auto rounded-lg border"><table className="w-full text-sm"><thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase text-gray-500"><tr><th className="p-3">Cliente</th><th className="p-3">Local</th><th className="p-3">Entrada</th><th className="p-3 text-right">Valor atual</th></tr></thead><tbody>{group.items.map((item) => <tr key={item.id} className="border-t"><td className="p-3"><strong>{item.clientName || item.clientCode}</strong><div className="text-xs text-gray-500">{item.mac || item.serial || "Sem identificador"}</div></td><td className="p-3">{item.city}<div className="text-xs text-gray-500">{item.regional}</div></td><td className="p-3">{item.entryDate ? new Date(item.entryDate).toLocaleDateString("pt-BR") : "Não informada"}</td><td className="p-3 text-right font-semibold">{money.format(item.currentValue || 0)}</td></tr>)}</tbody></table></div></div>
		{canEdit && <button disabled={saving} className="btn-primary w-full" type="submit">{saving ? "Salvando..." : "Salvar valores"}</button>}</form>
	</div></div>;
}

export default function EquipamentosPage() {
	const { currentUser } = useAuthContext();
	const [data, setData] = useState(null); const [loading, setLoading] = useState(true); const [syncing, setSyncing] = useState(false); const [query, setQuery] = useState(""); const [selected, setSelected] = useState(null);
	const canEdit = hasPermission(currentUser, "estoque.equipamentos.manage") || hasPermission(currentUser, "manage_equipamentos");
	const load = useCallback(async () => { setData(await buscarInventarioEquipamentos()); setLoading(false); }, []);
	useEffect(() => { buscarInventarioEquipamentos().then((next) => { setData(next); setLoading(false); }); }, []);
	useEffect(() => { if (!syncing) return undefined; const timer = setInterval(async () => { const next = await buscarInventarioEquipamentos(); setData(next); if (next.sync?.state !== "RUNNING") setSyncing(false); }, 4000); return () => clearInterval(timer); }, [syncing]);
	const groups = useMemo(() => (data?.groups || []).filter((group) => `${group.model} ${group.type}`.toLowerCase().includes(query.toLowerCase())), [data, query]);
	const totals = useMemo(() => (data?.groups || []).reduce((sum, group) => ({ configured: sum.configured + group.configuredValue, current: sum.current + group.currentValue }), { configured: 0, current: 0 }), [data]);
	const sync = async () => { setSyncing(true); await sincronizarInventarioEquipamentos(); };
	if (loading) return <Spinner fullScreen />;
	return <div className="space-y-6"><header className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2"><Package className="text-blue-600" /><h1 className="text-2xl font-bold">Equipamentos em aberto</h1></div><p className="mt-1 text-sm text-gray-500">Inventário vinculado aos clientes com O.S. aberta no HubSoft.</p></div>{canEdit && <button type="button" onClick={sync} disabled={syncing || data?.sync?.state === "RUNNING"} className="btn-primary inline-flex items-center gap-2"><RefreshCw size={16} className={syncing ? "animate-spin" : ""} />{syncing ? "Sincronizando..." : "Sincronizar HubSoft"}</button>}</header>
		{data?.sync?.state === "RUNNING" && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">Lendo clientes: {integer.format(data.sync.processed || 0)} de {integer.format(data.sync.totalClients || 0)}.</div>}
		<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Equipamentos", integer.format(data?.totalItems || 0), Package], ["Tipos", integer.format(data?.groups?.length || 0), Calculator], ["Valor configurado", money.format(totals.configured), Building2], ["Valor atual", money.format(totals.current), Calculator]].map(([label, value, Icon]) => <div key={label} className="rounded-lg border bg-white p-4 shadow-sm"><Icon size={18} className="text-blue-600" /><p className="mt-3 text-xs font-semibold uppercase text-gray-500">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>)}</div>
		<div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar tipo ou modelo..." className="input-field pl-10" /></div>
		<section><h2 className="mb-3 text-lg font-bold">Quantidade por tipo</h2><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{groups.map((group) => <button key={group.key} type="button" onClick={() => setSelected(group)} className="rounded-lg border bg-white p-4 text-left shadow-sm transition hover:border-blue-300"><div className="flex justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-blue-600">{group.type}</p><p className="mt-1 line-clamp-2 font-bold">{group.model}</p></div><strong className="text-xl">{integer.format(group.quantity)}</strong></div><div className="mt-4 flex justify-between border-t pt-3 text-sm"><span className="text-gray-500">Valor atual</span><strong>{money.format(group.currentValue || 0)}</strong></div></button>)}</div></section>
		<div className="grid gap-5 xl:grid-cols-2"><LocationTable title="Por regional" icon={Building2} rows={data?.regionals || []} /><LocationTable title="Por cidade" icon={MapPin} rows={data?.cities || []} /></div>
		{data?.updatedAt && <p className="text-right text-xs text-gray-500">Última carga: {new Date(data.updatedAt).toLocaleString("pt-BR")}</p>}{selected && <ValueModal group={selected} canEdit={canEdit} onClose={() => setSelected(null)} onSaved={load} />}
	</div>;
}
