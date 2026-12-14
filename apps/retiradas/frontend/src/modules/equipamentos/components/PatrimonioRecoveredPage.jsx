import { ChevronLeft, ChevronRight, PackageCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import Spinner from "../../../components/ui/Spinner";
import { subscribeRealtimeTopics } from "../../../services/realtimeEvents";
import { buscarMovimentacoesPatrimoniais } from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const integer = new Intl.NumberFormat("pt-BR");
export default function PatrimonioRecoveredPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
		setData(await buscarMovimentacoesPatrimoniais({
			type: "RECOVERED_STORE",
			start: "2026-01-01",
			end: new Date().toISOString().slice(0, 10),
			page,
			pageSize: 25,
		}));
      setError("");
    } catch (failure) {
      setError(
        failure?.message ||
          "Não foi possível carregar os equipamentos recuperados.",
      );
    }
  }, [page]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);
  useEffect(
    () =>
      subscribeRealtimeTopics(
        ["patrimonio", "estoque", "maps", "agendamentos"],
        () => void load(),
        { debounceMs: 800 },
      ),
    [load],
  );
  if (!data && !error) return <Spinner fullScreen />;
  const p = {
		page: data?.pagination?.page || 1,
		totalPages: data?.pagination?.totalPages || 1,
		total: data?.pagination?.total || 0,
  };
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
          Recuperações
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold">
          <PackageCheck className="text-emerald-600" /> Equipamentos recuperados
        </h1>
        <p className="text-sm text-gray-500">
          Histórico patrimonial de entradas no estoque. A contagem por série do Playground fica em Modelos.
        </p>
        <a className="font-semibold text-blue-700" href="/estoque/patrimonio/modelos">Consultar devoluções por modelo</a>
      </header>
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
          {error}
        </p>
      )}
      <section className="overflow-hidden rounded-lg border bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="p-3">Cliente</th>
                <th className="p-3">Equipamento</th>
                <th className="p-3">O.S.</th>
                <th className="p-3">Devolução ao estoque</th>
                <th className="p-3">Movimentação</th>
                <th className="p-3 text-right">Valor</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items || []).map((item) => (
                <tr key={item.id} className="border-t">
                  <td className="p-3">
					<strong>{item.payload?.clientName || "Cliente não identificado"}</strong>
                  </td>
                  <td className="p-3">
					{item.payload?.product || "Equipamento não identificado"}
                    <div className="text-xs text-gray-500">
						{item.payload?.serial && item.payload.serial !== "-"
							? item.payload.serial
                        : "Sem série informada"}
                    </div>
                  </td>
                  <td className="p-3">
					{item.payload?.osNumber || "Sem O.S. conciliada"}
                  </td>
                  <td className="p-3">
                    <strong>Devolvido ao estoque</strong>
                    <div className="text-xs text-gray-500">
						{item.occurred_at
							? new Date(item.occurred_at).toLocaleString("pt-BR")
                        : "Data não informada"}
                    </div>
                  </td>
                  <td className="p-3">
					{item.payload?.movementNumber || item.source_id || "-"}
                  </td>
                  <td className="p-3 text-right font-semibold">
					{money.format(item.depreciated_value || item.reference_value || 0)}
                  </td>
                </tr>
              ))}
              {!data?.items?.length && (
                <tr>
                  <td colSpan="6" className="p-10 text-center text-gray-500">
                    Nenhuma devolução ao estoque confirmada.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="flex items-center justify-between border-t p-3">
          <span className="text-sm text-gray-500">
            {integer.format(p.total)} equipamento(s)
          </span>
          <div className="flex gap-2">
            <button
              className="rounded-lg border p-2 disabled:opacity-40"
              disabled={p.page <= 1}
              onClick={() => setPage(p.page - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              className="rounded-lg border p-2 disabled:opacity-40"
              disabled={p.page >= p.totalPages}
              onClick={() => setPage(p.page + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
