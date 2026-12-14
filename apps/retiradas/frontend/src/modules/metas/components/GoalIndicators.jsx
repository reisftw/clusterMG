export function DailyColumns({ labels }) {
	return <thead><tr>{labels.map(label => (
		<th key={label} scope="col" className="text-center">{label}</th>
	))}</tr></thead>;
}

export function GoalStats({items}) {
	const layout = items.length === 4 ? "grid-cols-2 md:grid-cols-4" : "sm:grid-cols-3";
	return <dl className={`goal-stats grid gap-3 ${layout}`}>
		{items.map(([label,value,tone]) => (
			<div key={label} className="rounded-lg border p-4">
				<dt className="text-xs font-semibold text-slate-600">{label}</dt>
				<dd className={`text-2xl font-extrabold ${tone}`}>{value}</dd>
			</div>
		))}
	</dl>;
}
