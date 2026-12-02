import { useState } from "react";

const PER_PAGE = 8;

// Extraidos pra achado javascript:S3358 (ternario aninhado).
function resolveRankingFillClass(over, done) {
	if (over) return "over";
	return done ? "complete" : "";
}

function resolveRankingValueColor(over, done) {
	if (over) return "#7c3aed";
	return done ? "var(--green)" : "var(--text)";
}

function formatSigned(value) {
	const number = Math.round(Number(value) || 0);
	if (number > 0) return `+${number}`;
	if (number < 0) return `-${Math.abs(number)}`;
	return "0";
}

export default function RankingList({
	items = [],
	metaRef = 110,
	label = "O.S",
}) {
	const [page, setPage] = useState(0);
	const total = items.length;
	const totalPages = Math.ceil(total / PER_PAGE);
	const start = page * PER_PAGE;
	const slice = items.slice(start, start + PER_PAGE);
	const maxVal = items.length ? items[0].total || items[0].realizado || 1 : 1;

	function getVal(item) {
		return item.total ?? item.realizado ?? 0;
	}

	return (
		<div>
			{slice.map((item, i) => {
				const globalPos = start + i + 1;
				const val = getVal(item);
				const pct = item.percent ?? item.pct ?? 0;
				const w = maxVal > 0 ? Math.min((val / maxVal) * 100, 100) : 0;
				const over = Number.parseFloat(pct) > 100;
				const done = Number.parseFloat(pct) >= 100;
				const fillCls = resolveRankingFillClass(over, done);
				const gap = Number(item.gap ?? item.realizado - item.meta80) || 0;

				return (
					<div className="rank-item" key={item.name ?? item.nome ?? i}>
						<div className={`rank-pos ${globalPos <= 3 ? "top" : ""}`}>
							{globalPos}
						</div>
						<div className="rank-info">
							<div className="rank-name">{item.name ?? item.nome}</div>
							<div className="rank-bar">
								<div
									className={`rank-fill ${fillCls}`}
									style={{ width: `${w}%` }}
								/>
							</div>
							<div className="rank-meta">
								{val} {label} &middot; meta {Math.round(item.meta80 ?? metaRef)}{" "}
								&middot; {pct}% &middot; gap {formatSigned(gap)}
							</div>
						</div>
						<div
							className="rank-value"
							style={{
								color: resolveRankingValueColor(over, done),
							}}
						>
							{val.toLocaleString("pt-BR")}
						</div>
					</div>
				);
			})}

			{totalPages > 1 && (
				<div className="rank-pagination">
					<span className="rank-page-info">
						{start + 1}–{Math.min(start + PER_PAGE, total)} de {total}
					</span>
					<div className="rank-page-btns">
						<button
							type="button"
							className="rank-page-btn"
							onClick={() => setPage((p) => p - 1)}
							disabled={page === 0}
						>
							&#8249;
						</button>
						{Array.from({ length: totalPages }, (_, p) => (
							<button
								type="button"
								key={p}
								className={`rank-page-btn ${p === page ? "active" : ""}`}
								onClick={() => setPage(p)}
							>
								{p + 1}
							</button>
						))}
						<button
							type="button"
							className="rank-page-btn"
							onClick={() => setPage((p) => p + 1)}
							disabled={page === totalPages - 1}
						>
							&#8250;
						</button>
					</div>
				</div>
			)}
		</div>
	);
}
