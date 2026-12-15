import {
  AlertTriangle,
  Building2,
  Calculator,
  Clock3,
  MapPin,
  Package,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Spinner from "../../../components/ui/Spinner";
import {
  buscarAnalyticsPatrimonial,
  buscarConciliacaoPatrimonial,
} from "../services/equipamentosService";

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const integer = new Intl.NumberFormat("pt-BR");
const label = (value) => String(value || "").replaceAll("_", " ");
function Card({ icon: Icon, title, value, note, tone = "blue" }) {
  const colors = {
    blue: "text-blue-600",
    orange: "text-orange-600",
    green: "text-emerald-600",
  };
  return (
    <article className="rounded-lg border bg-white p-4 shadow-sm">
      <Icon size={18} className={colors[tone]} />
      <p className="mt-2 text-xs font-semibold uppercase text-gray-500">
        {title}
      </p>
      <strong className="mt-1 block text-2xl">{value}</strong>
      {note && <span className="text-xs text-gray-500">{note}</span>}
    </article>
  );
}
function Ranking({ title, icon: Icon, rows, filter }) {
  return (
    <section className="overflow-hidden rounded-lg border bg-white shadow-sm">
      <header className="flex items-center gap-2 border-b p-4">
        <Icon size={18} className="text-blue-600" />
        <h2 className="font-bold">{title}</h2>
      </header>
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="p-3">Grupo</th>
              <th className="p-3 text-right">Clientes</th>
              <th className="p-3 text-right">Equip.</th>
              <th className="p-3 text-right">Valor atual</th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).map((row) => {
              const target =
                row.name && row.name !== "Nao informado"
                  ? `/estoque/patrimonio/clientes?${new URLSearchParams({ [filter]: row.name })}`
                  : "/estoque/patrimonio/clientes";
              return (
                <tr key={row.name} className="border-t hover:bg-blue-50">
                  <td className="p-3 font-medium">
                    <Link className="text-blue-700 hover:underline" to={target}>
                      {label(row.name)}
                    </Link>
                  </td>
                  <td className="p-3 text-right">
                    {integer.format(row.clients || 0)}
                  </td>
                  <td className="p-3 text-right">
                    {integer.format(row.equipment || 0)}
                  </td>
                  <td className="p-3 text-right font-semibold">
                    {money.format(row.currentValue || 0)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function PatrimonioAnalyticsPage() {
  const [data, setData] = useState(null);
  const [reconciliation, setReconciliation] = useState(null);
  const [error, setError] = useState("");
  const load = async () => {
    try {
      const [next, check] = await Promise.all([
        buscarAnalyticsPatrimonial(),
        buscarConciliacaoPatrimonial(),
      ]);
      setData(next);
      setReconciliation(check);
      setError("");
    } catch (failure) {
      setError(
        failure?.message ||
          "Nao foi possivel carregar os indicadores patrimoniais.",
      );
    }
  };
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    const refresh = setInterval(() => void load(), 60000);
    return () => {
      clearTimeout(timer);
      clearInterval(refresh);
    };
  }, []);
  if (!data && !error) return <Spinner fullScreen />;
  const s = data?.summary || {};
  return (
    <div className="eq-space space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            Patrimônio
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold">
            <Calculator className="text-blue-600" /> Visão patrimonial
          </h1>
          <p className="text-sm text-gray-500">
            Carteira, avaliação, recuperação e qualidade dos dados em uma única
            base.
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 rounded-lg border bg-white px-4 py-2 font-semibold"
        >
          <RefreshCw size={16} /> Atualizar
        </button>
      </header>
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
          {error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Card
          icon={Package}
          title="Equipamentos"
          value={integer.format(s.equipment || 0)}
        />
        <Card
          icon={Users}
          title="Clientes"
          value={integer.format(s.clients || 0)}
        />
        <Card
          icon={Building2}
          title="Patrimônio bruto"
          value={money.format(s.referenceValue || 0)}
        />
        <Card
          icon={Calculator}
          title="Depreciado conhecido"
          value={money.format(s.currentValue || 0)}
        />
					<Link to="/estoque/patrimonio/movimentacoes">
						<Card
							icon={ShieldCheck}
							title="Entregas confirmadas"
							value={integer.format(data?.deliveries?.panelTotal || 0)}
							note={`${integer.format(data?.deliveries?.technicalTotal || 0)} técnicas · ${integer.format(data?.deliveries?.storeTotal || 0)} loja`}
							tone="green"
						/>
					</Link>
        <Card
          icon={Clock3}
          title="Fila HubSoft"
          value={integer.format(data?.queue?.pending || 0)}
          note={`${integer.format(data?.queue?.failed || 0)} falha(s)`}
          tone="orange"
        />
      </div>
				<div className="grid gap-3 sm:grid-cols-3">
					<Link to="/estoque/patrimonio/movimentacoes">
                        {data?.recovery?.source==="CAD_XLSX" ?
                          <Card icon={ShieldCheck} title="Valor conciliado nos CADs" value={data.recovery.referenceValue == null ? "Sem preço" : money.format(data.recovery.referenceValue)}
                            note={`Estimativa pelo catálogo atual · ${integer.format(data.recovery.unpriced)} sem preço`} tone="green" /> :
						<Card icon={ShieldCheck} title="Custódia identificada" value={integer.format(data?.recovery?.total || 0)} note="Localização atual conciliada" tone="green" />
                        }
					</Link>
					<Link to="/estoque/patrimonio/movimentacoes?type=RECOVERED_STORE">
						<Card icon={Building2} title="No estoque" value={integer.format(data?.recovery?.storeTotal || 0)} note="Devolvidos à empresa" tone="green" />
					</Link>
					<Link to="/estoque/patrimonio/movimentacoes?type=TECHNICIAN_CUSTODY">
						<Card icon={Users} title="Com técnico" value={integer.format(data?.recovery?.technicianTotal || 0)} note="Em bolsa do técnico" tone="orange" />
					</Link>
				</div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card
          icon={AlertTriangle}
          title="Sem classificação"
          value={integer.format(s.unknown || 0)}
          tone="orange"
        />
        <Card
          icon={AlertTriangle}
          title="Sem valor"
          value={integer.format(s.withoutValue || 0)}
          tone="orange"
        />
        <Card
          icon={Clock3}
          title="Sem idade"
          value={integer.format(s.withoutAge || 0)}
          tone="orange"
        />
        <Card
          icon={MapPin}
          title="Sem regional"
          value={integer.format(s.withoutRegional || 0)}
          tone="orange"
        />
      </div>
      {reconciliation && (
        <section className="rounded-lg border bg-white p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-emerald-600" size={18} />
            <h2 className="font-bold">Conciliação e integridade</h2>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-6 text-sm">
            <div>
              <span className="block text-gray-500">
                Identidades duplicadas
              </span>
              <strong>
                {integer.format(reconciliation.duplicateIdentities || 0)}
              </strong>
            </div>
            <div>
              <span className="block text-gray-500">Sem identidade</span>
              <strong>
                {integer.format(reconciliation.withoutIdentity || 0)}
              </strong>
            </div>
            <div>
              <span className="block text-gray-500">Sem cliente</span>
              <strong>
                {integer.format(reconciliation.withoutClient || 0)}
              </strong>
            </div>
            <div>
              <span className="block text-gray-500">Sem serviço</span>
              <strong>
                {integer.format(reconciliation.withoutService || 0)}
              </strong>
            </div>
            <div>
              <span className="block text-gray-500">Sem classificação</span>
              <strong>
                {integer.format(reconciliation.withoutClassification || 0)}
              </strong>
            </div>
            <div>
              <span className="block text-gray-500">Sem avaliação</span>
              <strong>
                {integer.format(reconciliation.withoutValue || 0)}
              </strong>
            </div>
          </div>
        </section>
      )}
      <div className="grid gap-5 xl:grid-cols-2">
        <Ranking
          title="Tecnologias"
          icon={Package}
          rows={data?.technologies}
          filter="technology"
        />
        <Ranking
          title="Aging da carteira"
          icon={Clock3}
          rows={data?.aging}
          filter="aging"
        />
        <Ranking
          title="Regionais"
          icon={Building2}
          rows={data?.regionals}
          filter="regional"
        />
        <Ranking
          title="Cidades"
          icon={MapPin}
          rows={data?.cities}
          filter="city"
        />
        <Ranking
          title="Bairros"
          icon={MapPin}
          rows={data?.neighborhoods}
          filter="neighborhood"
        />
      </div>
      {data?.generatedAt && (
        <p className="text-right text-xs text-gray-500">
          Atualizado em {new Date(data.generatedAt).toLocaleString("pt-BR")}
        </p>
      )}
    </div>
  );
}
import "./equipment-workspace.css";
