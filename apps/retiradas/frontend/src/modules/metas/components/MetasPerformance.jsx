import { Search, Trophy, MapPin } from "lucide-react";
import { useState } from "react";

const BarItem = ({ name, total, meta = 110, rank }) => {
	const pct = Math.min((total / meta) * 100, 100);
	const atingiu = total >= meta;
	return (
		<div className="goal-rank flex items-center gap-3">
			<span
				className={`text-lg font-extrabold min-w-[28px] text-center ${rank <= 3 ? "text-orange-500" : "text-gray-300"}`}
			>
				{rank}
			</span>
			<div className="flex-1 min-w-0">
				<div className="flex items-center justify-between mb-1">
					<span className="text-sm font-semibold text-gray-800 break-words">
						{name}
					</span>
					<span className="text-sm font-bold text-gray-700 ml-2">{total}</span>
				</div>
				<div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
					<div
						className={`h-full rounded-full transition-all duration-700 ${atingiu ? "bg-gradient-to-r from-green-400 to-green-500" : "bg-gradient-to-r from-orange-400 to-orange-500"}`}
						style={{ width: `${pct}%` }}
					/>
				</div>
				<p className="text-xs text-slate-600 mt-1">
					{atingiu ? "Referência atingida" : `Faltam ${meta-total} O.S.`} · {pct.toFixed(0)}% de {meta} O.S.
				</p>
			</div>
		</div>
	);
};

const EmptyRanking = ({ children }) => (
	<p className="rounded-xl bg-gray-50 p-4 text-sm font-semibold text-gray-400">
		{children}
	</p>
);

function normalizeNameKey(value) {
	return String(value || "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

function mergePerformanceItems(items = []) {
	const map = new Map();
	(Array.isArray(items) ? items : []).forEach((item) => {
		const key = normalizeNameKey(item?.name);
		if (!key) return;
		const current = map.get(key) || { ...item, total: 0 };
		map.set(key, {
			...current,
			...item,
			name: current.name || item.name,
			total: Number(current.total || 0) + Number(item.total || 0),
		});
	});
	return [...map.values()]
		.filter((item) => Number(item.total || 0) > 0)
		.sort((a, b) => Number(b.total || 0) - Number(a.total || 0));
}


function Ranking({ title, icon: Icon, items, query }) {
	const rows = items.map((item,index) => ({...item,rank:index+1}))
		.filter(item => normalizeNameKey(item.name).includes(query));
	return <section>
		<h3><Icon size={18}/>{title}<span>{rows.length}</span></h3>
		{rows.map(item => <BarItem key={item.name} {...item} meta={110}/>)}
		{!rows.length && <EmptyRanking>{items.length ? "Nenhum resultado para essa busca." : "Sem dados nesta base."}</EmptyRanking>}
	</section>;
}

export default function MetasPerformance({ dados }) {
	const [search,setSearch] = useState("");
	const query = normalizeNameKey(search);
	return <div className="goal-work goal-performance-tab">
		<div className="goal-filter">
			<strong>Ranking de retiradas</strong>
			<label><Search size={17}/><input type="search" aria-label="Buscar técnico ou regional"
				placeholder="Buscar técnico ou regional" value={search} onChange={event=>setSearch(event.target.value)}/></label>
		</div>
		<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
			<Ranking title="Técnicos de retirada" icon={Trophy} query={query} items={mergePerformanceItems(dados?.technicians)}/>
			<Ranking title="Regionais" icon={MapPin} query={query} items={mergePerformanceItems(dados?.regionais)}/>
		</div>
	</div>;
}
