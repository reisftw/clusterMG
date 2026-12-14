import { useEffect, useState } from "react";
import { AlertTriangle, Boxes, Clock3, Search } from "lucide-react";
import "./TabUpgrade.css";

const number = new Intl.NumberFormat("pt-BR");
function dateTime(value) { if (!value) return "Aguardando primeira execução"; const date = new Date(value); return Number.isNaN(date.getTime()) ? "Data indisponível" : date.toLocaleString("pt-BR"); }

export default function TabUpgrade() {
	const [data, setData] = useState({ items: [], total: 0, page: 1, limit: 25 });
	const [page, setPage] = useState(1); const [search, setSearch] = useState(""); const [query, setQuery] = useState("");
	const [loading, setLoading] = useState(true); const [error, setError] = useState("");
	useEffect(() => {
		const controller = new AbortController();
		let timer;
		async function load() {
			setLoading(true);
			setError("");
			try {
				const params = new URLSearchParams({ page: String(page), limit: "25" });
				if (query) {
					params.set("search", query);
				}
				const response = await fetch(`/api/public/upgrade-equipment?${params}`, {
					cache: "no-store",
					signal: controller.signal,
				});
				if (!response.ok) {
					throw new Error("Não foi possível consultar a auditoria.");
				}
				const result = await response.json();
				if (!controller.signal.aborted) setData(result);
			} catch (error_) {
				if (!controller.signal.aborted) setError(error_.message);
			} finally {
				if (!controller.signal.aborted) {
					setLoading(false);
					timer = setTimeout(load, 60_000);
				}
			}
		}
		void load();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [page, query]);
	const pages = Math.max(1, Math.ceil(Number(data.total || 0) / Number(data.limit || 25)));
	return <main className="upgrade-audit">
		<section className="upgrade-audit__summary">
			<article><AlertTriangle /><span>Pendências encontradas</span><strong>{error || (loading && !data.items.length) ? "—" : number.format(data.total)}</strong></article>
			<article><Boxes /><span>Upgrades analisados</span><strong>{data.lastRun?.orders_scanned == null ? "—" : number.format(data.lastRun.orders_scanned)}</strong></article>
			<article><Clock3 /><span>Última atualização</span><strong>{dateTime(data.lastRun?.finished_at)}</strong><small>Próxima: {dateTime(data.nextRunAt)}</small></article>
		</section>
		<section className="upgrade-audit__panel"><header><div><h2>Clientes que removeram o segundo ponto</h2><p>Upgrades concluídos em que o plano antigo tinha segundo ponto e o plano novo deixou de ter.</p></div><form onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(search.trim()); }}><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Pesquisar cliente ou ordem" placeholder="Cliente, código ou O.S." /><button type="submit">Buscar</button></form></header>
		{error && <p className="upgrade-audit__error">{error}</p>}<div className="upgrade-audit__table-wrap"><table><thead><tr><th>Cliente</th><th>Upgrade</th><th>Alteração identificada</th><th>Comodatos ainda no contrato</th><th>O.S. relacionada</th></tr></thead><tbody>{!loading && !error && data.items.map((item) => <tr key={item.upgrade_order_id}><td data-label="Cliente"><strong>{item.client_name}</strong><span>{item.client_code || "Código não informado"}{item.city ? ` · ${item.city}` : ""}</span></td><td data-label="Upgrade"><a href={`https://sempre.hubsoft.com.br/ordem_servico/editar/${item.upgrade_order_id}`} target="_blank" rel="noreferrer">{item.upgrade_order_number}</a><span>{dateTime(item.upgrade_finished_at)}</span></td><td data-label="Alteração"><strong>{item.reason}</strong><span>{item.old_plan || "Plano anterior não descrito"} → {item.new_plan || "Plano atual não descrito"}</span></td><td data-label="Comodatos">{(item.equipment || []).length ? <ul>{item.equipment.map((equipment, index) => <li key={`${equipment.productId}-${equipment.serial}-${index}`}><strong>{equipment.name}</strong>{equipment.serial && <span>{equipment.serial}</span>}</li>)}</ul> : <span>Nenhum comodato de rede localizado no contrato atual</span>}</td><td data-label="O.S. relacionada">{item.withdrawal_order_number ? <span className="upgrade-audit__status rv-linked">Retirada/Cancelamento: {item.withdrawal_order_number}</span> : <span className="upgrade-audit__status">Sem O.S. de retirada ou cancelamento</span>}</td></tr>)}</tbody></table>{loading && <p className="upgrade-audit__loading">Atualizando auditoria...</p>}{!loading && !error && !data.items.length && <p className="upgrade-audit__loading">Nenhum cliente encontrado.</p>}</div>
		<footer><span>Página {page} de {pages}</span><div><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</button><button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Próxima</button></div></footer></section>
	</main>;
}
