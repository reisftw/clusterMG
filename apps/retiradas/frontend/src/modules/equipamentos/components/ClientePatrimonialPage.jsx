import { ArrowLeft, Box, Building2, CalendarDays, MapPin, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Spinner from "../../../components/ui/Spinner";
import { buscarClientePatrimonial } from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const label = (value) => String(value || "").replaceAll("_", " ");

export default function ClientePatrimonialPage() {
	const { identifier } = useParams();
	const [data, setData] = useState(null);
	const [error, setError] = useState("");
	useEffect(() => { buscarClientePatrimonial(identifier).then(setData).catch((failure) => setError(failure?.message || "Nao foi possivel carregar a ficha patrimonial.")); }, [identifier]);
	if (!data && !error) return <Spinner fullScreen />;
	if (error) return <div className="rounded-lg border border-red-200 bg-red-50 p-5 text-red-700">{error}</div>;
	const { client, summary, items } = data;
	return <div className="space-y-5">
		<header className="flex flex-wrap items-start justify-between gap-3"><div><Link to="/estoque/equipamentos" className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-blue-700"><ArrowLeft size={16} /> Voltar ao patrimonio</Link><p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Ficha patrimonial</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-bold"><UserRound className="text-blue-600" />{client.name || client.code}</h1><p className="text-sm text-gray-500">Cliente {client.code || client.id} · contrato/servico {client.serviceId || "nao informado"}</p></div></header>
		<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><article className="rounded-lg border bg-white p-4"><Box className="text-blue-600" size={18} /><p className="mt-2 text-xs font-semibold uppercase text-gray-500">Equipamentos</p><strong className="text-2xl">{integer.format(summary.equipment)}</strong></article><article className="rounded-lg border bg-white p-4"><Building2 className="text-blue-600" size={18} /><p className="mt-2 text-xs font-semibold uppercase text-gray-500">Referencia</p><strong className="text-2xl">{money.format(summary.referenceValue || 0)}</strong></article><article className="rounded-lg border bg-white p-4"><CalendarDays className="text-blue-600" size={18} /><p className="mt-2 text-xs font-semibold uppercase text-gray-500">Depreciado conhecido</p><strong className="text-2xl">{money.format(summary.currentValue || 0)}</strong></article><article className="rounded-lg border bg-white p-4"><MapPin className="text-blue-600" size={18} /><p className="mt-2 text-xs font-semibold uppercase text-gray-500">Localizacao</p><strong className="block text-base">{client.city}</strong><span className="text-xs text-gray-500">{client.regional}</span></article></div>
		<section className="overflow-hidden rounded-lg border bg-white shadow-sm"><header className="border-b p-4"><h2 className="font-bold">Equipamentos vinculados</h2><p className="text-xs text-gray-500">Valores atuais preservam a configuracao e a data conhecida de cada item.</p></header><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-gray-50 text-left text-xs uppercase text-gray-500"><tr><th className="p-3">Modelo</th><th className="p-3">Categoria</th><th className="p-3">Tecnologia</th><th className="p-3">Identificador</th><th className="p-3">Data conhecida</th><th className="p-3 text-right">Referencia</th><th className="p-3 text-right">Atual</th></tr></thead><tbody>{items.map((item) => <tr key={item.id} className="border-t"><td className="p-3"><strong>{item.normalizedModel || item.model}</strong><div className="text-xs text-gray-500">{item.manufacturer || "Fabricante nao identificado"}</div></td><td className="p-3">{label(item.type)}</td><td className="p-3">{label(item.technology)}</td><td className="p-3 font-mono text-xs">{item.mac || item.serial || "Nao informado"}</td><td className="p-3">{item.entryDate ? new Date(item.entryDate).toLocaleDateString("pt-BR") : "Idade desconhecida"}</td><td className="p-3 text-right">{money.format(item.unitValue || 0)}</td><td className="p-3 text-right font-semibold">{item.currentValue == null ? "Pendente" : money.format(item.currentValue)}</td></tr>)}</tbody></table></div></section>
	</div>;
}
