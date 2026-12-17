import {
  ChevronLeft,
  ChevronRight,
  Download,
  History,
  Scale,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Spinner from "../../../components/ui/Spinner";
import {
  buscarBalancoPatrimonial,
  buscarHistoricoPatrimonial,
  buscarMovimentacoesPatrimoniais,
} from "../services/equipamentosService";
const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const integer = new Intl.NumberFormat("pt-BR");
const eventLabels = {
  TECHNICIAN_CUSTODY: "Em custódia do técnico",
  RECOVERED_STORE: "Devolvido ao estoque",
  SCHEDULED: "Agendado",
};
const sourceLabels = {
  CAD_XLSX: "Estoque · CAD",
  STOCK_MOVEMENT: "Movimentação de estoque",
  STORE_DELIVERY: "Entrega em loja",
  APPOINTMENT: "Agendamento",
};
const statusLabels = {
  PARCIAL: "Parcial",
  INDISPONIVEL: "Indisponível",
  PARTIAL: "Parcial",
  UNAVAILABLE: "Indisponível",
};
const defaultEndDate = new Date().toISOString().slice(0, 10);
const defaultStartDate = new Date(Date.now() - 90 * 864e5)
  .toISOString()
  .slice(0, 10);
export default function PatrimonioMovementsPage() {
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState({
		start: defaultStartDate,
    end: defaultEndDate,
    type: searchParams.get("type") || "",
    page: 1,
    pageSize: 25,
  });
  const [movements, setMovements] = useState(null);
  const [balance, setBalance] = useState(null);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [m, b, h] = await Promise.all([
        buscarMovimentacoesPatrimoniais(filters),
        buscarBalancoPatrimonial(filters),
        buscarHistoricoPatrimonial(90),
      ]);
      setMovements(m);
      setBalance(b);
      setHistory(h.items || []);
      setError("");
    } catch (f) {
      setError(f?.message || "Nao foi possivel carregar a razao patrimonial.");
    }
  }, [filters]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);
  if (!movements && !error) return <Spinner fullScreen />;
  const p = movements?.pagination || { page: 1, totalPages: 1, total: 0 };
  return (
    <div className="eq-space space-y-5">
      <header className="flex flex-wrap justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            Patrimônio
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold">
            <Scale className="text-blue-600" /> Movimentações
          </h1>
          <p className="text-sm text-gray-500">
            Razão auditável; alteração de preço não é contabilizada como
            recuperação.
          </p>
        </div>
        <a
          href="/api/equipment-inventory/reports/clients.csv"
          className="inline-flex items-center gap-2 rounded-lg border bg-white px-4 py-2 font-semibold"
        >
          <Download size={16} /> Exportar clientes CSV
        </a>
      </header>
      <section className="grid gap-3 rounded-lg border bg-white p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_auto]">
        <label className="text-sm font-medium">
          Início
          <input
            type="date"
            className="input-field mt-1"
            value={filters.start}
            onChange={(e) =>
              setFilters({ ...filters, start: e.target.value, page: 1 })
            }
          />
        </label>
        <label className="text-sm font-medium">
          Situação
          <select className="input-field mt-1" value={filters.type} onChange={(event) => setFilters({ ...filters, type: event.target.value, page: 1 })}>
            <option value="">Todas</option>
            <option value="RECOVERED_STORE">Devolvido ao estoque</option>
            <option value="TECHNICIAN_CUSTODY">Em custódia do técnico</option>
            <option value="SCHEDULED">Agendado</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          Fim
          <input
            type="date"
            className="input-field mt-1"
            value={filters.end}
            onChange={(e) =>
              setFilters({ ...filters, end: e.target.value, page: 1 })
            }
          />
        </label>
        <button onClick={load} className="btn-primary self-end">
          Atualizar
        </button>
      </section>
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
          {error}
        </p>
      )}
      {balance && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <article className="rounded-lg border bg-white p-4">
            <p className="text-xs font-semibold uppercase text-gray-500">
								Patrimônio em rua · O.S. abertas
            </p>
            <strong className="text-2xl">
              {money.format(balance.closingBalance || 0)}
            </strong>
          </article>
          <article className="rounded-lg border bg-white p-4">
            <p className="text-xs font-semibold uppercase text-gray-500">
              Recuperações no período
            </p>
            <strong className="text-2xl text-emerald-700">
              {money.format(balance.recoveries || 0)}
            </strong>
          </article>
          <article className="rounded-lg border bg-white p-4">
            <p className="text-xs font-semibold uppercase text-gray-500">
              Benefício econômico
            </p>
            <strong className="text-2xl">
              {balance.economicBenefit?.value == null
                ? "Indisponível"
                : money.format(balance.economicBenefit.value)}
            </strong>
            <span className="block text-xs text-gray-500">
              {statusLabels[balance.economicBenefit?.status] || balance.economicBenefit?.status}
            </span>
          </article>
          <article className="rounded-lg border bg-white p-4">
            <p className="text-xs font-semibold uppercase text-gray-500">ROI estimado</p>
            <strong className="text-2xl">{balance.roi?.value==null?"Indisponível":balance.roi.value.toLocaleString("pt-BR",{maximumFractionDigits:2})+"%"}</strong>
            <span className="block text-xs text-gray-500">
              {balance.roi?.reason}
            </span>
          </article>
        </div>
      )}
      {balance?.recoveryCoverage && (
        <section className="rounded-lg border bg-white p-4">
          <h2 className="font-bold">Cobertura das entregas no período</h2>
			<p className="mt-1 text-sm text-gray-500">Movimentação importada, custódia atual e entrega confirmada são etapas diferentes.</p>
			<div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-7 text-sm">
			<div><span className="block text-gray-500">Movimentações importadas</span><strong>{integer.format(balance.recoveryCoverage.importedMovements || 0)}</strong></div>
            <div><span className="block text-gray-500">Entregas técnicas</span><strong>{integer.format(balance.recoveryCoverage.technicalDeliveries || 0)}</strong></div>
            <div><span className="block text-gray-500">Com valor identificado</span><strong>{integer.format(balance.recoveryCoverage.valuedDeliveries || 0)}</strong></div>
            <div><span className="block text-gray-500">Sem valor identificado</span><strong>{integer.format(balance.recoveryCoverage.withoutValue || 0)}</strong></div>
            <div><span className="block text-gray-500">Entregas em loja</span><strong>{integer.format(balance.recoveryCoverage.storeDeliveries || 0)}</strong><small className="block text-gray-500">Sem valor inventado quando não há equipamento conciliado</small></div>
			<div><span className="block text-gray-500">Devolvidos ao estoque</span><strong>{integer.format(balance.recoveryCoverage.warehouseCustody || 0)}</strong></div>
			<div><span className="block text-gray-500">Em custódia técnica</span><strong>{integer.format(balance.recoveryCoverage.technicianCustody || 0)}</strong></div>
          </div>
        </section>
      )}
      <section className="overflow-hidden rounded-lg border bg-white">
        <header className="border-b p-4">
          <h2 className="font-bold">Razão de movimentações</h2>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="p-3">Data</th>
				<th className="p-3">Situação</th>
				<th className="p-3">Cliente e equipamento</th>
                <th className="p-3">Origem</th>
				<th className="p-3">O.S. e responsável</th>
                <th className="p-3 text-right">Referência</th>
                <th className="p-3 text-right">Depreciado</th>
              </tr>
            </thead>
            <tbody>
              {(movements?.items || []).map((item) => (
                <tr key={item.id} className="border-t">
                  <td className="p-3">
                    {new Date(item.occurred_at).toLocaleString("pt-BR")}
                  </td>
                  <td className="p-3 font-semibold">
                    {eventLabels[item.event_type] || item.event_type}
					{item.event_type === "SCHEDULED" && <small className="mt-1 block max-w-48 font-normal text-amber-700">Retirada prevista; ainda não entregue ao estoque.</small>}
					{item.event_type === "TECHNICIAN_CUSTODY" && <small className="mt-1 block max-w-48 font-normal text-blue-700">Equipamento retirado do cliente e atualmente com o técnico.</small>}
					{item.event_type === "RECOVERED_STORE" && <small className="mt-1 block max-w-48 font-normal text-emerald-700">Devolução ao estoque da empresa confirmada.</small>}
                  </td>
				  <td className="p-3"><strong>{item.payload?.clientName || "Cliente não identificado"}</strong><small className="mt-1 block max-w-72 text-gray-500">{item.payload?.product || "Equipamento não identificado"}</small></td>
                  <td className="p-3">
                    {sourceLabels[item.source_type] || item.source_type}
                    {item.payload?.serial && <small className="block font-mono">MAC: {item.payload.serial}</small>}
                    <div className="text-xs text-gray-500">
                      {item.source_id}
                    </div>
                  </td>
				  <td className="p-3"><strong>{item.payload?.osNumber ? `O.S. ${item.payload.osNumber}` : "Sem O.S. conciliada"}</strong><small className="mt-1 block text-gray-500">{item.payload?.technician || "Responsável não informado"}</small><details className="mt-1 text-xs text-gray-400"><summary>Identificador técnico</summary><span className="break-all font-mono">{item.asset_identity}</span></details></td>
                  <td className="p-3 text-right">
                    {item.reference_value == null ? "—" : money.format(item.reference_value)}
                  </td>
                  <td className="p-3 text-right">
                    {item.depreciated_value == null
                      ? "-"
                      : money.format(item.depreciated_value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer className="flex items-center justify-between border-t p-3">
          <span className="text-sm text-gray-500">
            {integer.format(p.total)} evento(s)
          </span>
          <div className="flex gap-2">
            <button
              disabled={p.page <= 1}
              onClick={() => setFilters({ ...filters, page: p.page - 1 })}
              className="rounded-lg border p-2 disabled:opacity-40"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              disabled={p.page >= p.totalPages}
              onClick={() => setFilters({ ...filters, page: p.page + 1 })}
              className="rounded-lg border p-2 disabled:opacity-40"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </footer>
      </section>
      <section className="rounded-lg border bg-white p-4">
        <h2 className="flex items-center gap-2 font-bold">
          <History size={18} className="text-blue-600" /> Histórico diário
        </h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {history.slice(0, 12).map((item) => (
            <article key={item.date} className="rounded-lg border p-3">
              <strong>{new Date(item.date).toLocaleDateString("pt-BR")}</strong>
              <div className="mt-1 text-sm text-gray-600">
                {integer.format(item.summary?.equipment || 0)} equipamentos
              </div>
              <div className="text-sm font-semibold">
                {money.format(item.summary?.currentValue || 0)}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
import "./equipment-workspace.css";
