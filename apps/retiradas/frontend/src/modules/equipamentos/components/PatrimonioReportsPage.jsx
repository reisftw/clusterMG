import {
  Download,
  FileSpreadsheet,
  FileText,
  History,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import Spinner from "../../../components/ui/Spinner";
import {
  buscarBalancoPatrimonial,
  buscarHistoricoPatrimonial,
} from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const number = new Intl.NumberFormat("pt-BR");
const api = (path) => `/api/equipment-inventory${path}`;

export default function PatrimonioReportsPage() {
  const today = new Date().toISOString().slice(0, 10);
  const [filters, setFilters] = useState({
    start: `${today.slice(0, 8)}01`,
    end: today,
  });
  const [balance, setBalance] = useState(null);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [nextBalance, nextHistory] = await Promise.all([
        buscarBalancoPatrimonial(filters),
        buscarHistoricoPatrimonial(90),
      ]);
      setBalance(nextBalance);
      setHistory(
        Array.isArray(nextHistory) ? nextHistory : nextHistory?.items || [],
      );
      setError("");
    } catch (failure) {
      setError(failure?.message || "Não foi possível carregar os relatórios.");
    } finally {
      setLoading(false);
    }
  }, [filters]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!balance && loading) return <Spinner fullScreen />;
  return (
    <div className="eq-space space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            Patrimônio
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold">
            <FileText className="text-blue-600" /> Relatórios
          </h1>
          <p className="text-sm text-gray-500">
            Exportações completas, balanço do período e evolução diária
            preservada.
          </p>
        </div>
        <button
          className="inline-flex items-center gap-2 rounded-lg border bg-white px-4 py-2 font-semibold"
          onClick={load}
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />{" "}
          Atualizar
        </button>
      </header>
      <section className="grid gap-3 rounded-lg border bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-semibold">
          Início
          <input
            type="date"
            className="input-field mt-1"
            value={filters.start}
            onChange={(event) =>
              setFilters({ ...filters, start: event.target.value })
            }
          />
        </label>
        <label className="text-sm font-semibold">
          Fim
          <input
            type="date"
            className="input-field mt-1"
            value={filters.end}
            onChange={(event) =>
              setFilters({ ...filters, end: event.target.value })
            }
          />
        </label>
        <a
          className="flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-3 font-semibold text-white"
          href={api("/reports/assets.xlsx")}
        >
          <FileSpreadsheet size={18} /> Exportar XLSX completo
        </a>
        <a
          className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 font-semibold text-white"
          href={api("/reports/clients.csv")}
        >
          <Download size={18} /> Exportar clientes CSV
        </a>
        <a
          className="flex items-center justify-center gap-2 rounded-lg border px-4 py-3 font-semibold lg:col-start-4"
          href={api("/reports/executive.pdf")}
        >
          <FileText size={18} /> Relatório executivo PDF
        </a>
      </section>
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
          {error}
        </p>
      )}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ["Saldo atual", balance?.closingBalance],
          ["Recuperações", balance?.recoveries],
          ["Benefício econômico", balance?.economicBenefit?.value],
          ["Custos", balance?.costs?.value],
          ["ROI", balance?.roi?.value],
        ].map(([label, value]) => (
          <article key={label} className="rounded-lg border bg-white p-4">
            <p className="text-xs font-semibold uppercase text-gray-500">
              {label}
            </p>
            <strong className="mt-2 block text-xl">
              {value == null ? "Não calculável" : label==="ROI" ? value.toLocaleString("pt-BR",{maximumFractionDigits:2})+"%" : money.format(value)}
              {label==="ROI"&&<small className="block text-xs font-normal">{balance?.roi?.reason}</small>}
            </strong>
          </article>
        ))}
      </section>
      <section className="overflow-hidden rounded-lg border bg-white">
        <header className="flex items-center gap-2 border-b p-4">
          <History size={18} className="text-blue-600" />
          <div>
            <h2 className="font-bold">Evolução diária</h2>
            <p className="text-xs text-gray-500">
              Snapshots históricos; valores ausentes não são estimados.
            </p>
          </div>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="p-3">Data</th>
                <th className="p-3 text-right">Equipamentos</th>
                <th className="p-3 text-right">Clientes</th>
                <th className="p-3 text-right">Bruto</th>
                <th className="p-3 text-right">Depreciado</th>
                <th className="p-3 text-right">Recuperados</th>
              </tr>
            </thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.date} className="border-t">
                  <td className="p-3">
                    {new Date(row.date).toLocaleDateString("pt-BR")}
                  </td>
                  <td className="p-3 text-right">
                    {number.format(row.summary?.equipment || 0)}
                  </td>
                  <td className="p-3 text-right">
                    {number.format(row.summary?.clients || 0)}
                  </td>
                  <td className="p-3 text-right">
                    {money.format(row.summary?.referenceValue || 0)}
                  </td>
                  <td className="p-3 text-right">
                    {money.format(row.summary?.currentValue || 0)}
                  </td>
                  <td className="p-3 text-right">
									{number.format(
										row.deliveries?.panelTotal || row.recovery?.total || 0,
									)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
import "./equipment-workspace.css";
