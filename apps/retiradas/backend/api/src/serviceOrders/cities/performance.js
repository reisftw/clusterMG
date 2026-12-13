function periods(month) {
	if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
		throw new RangeError("Competência inválida");
	const [year, m] = month.split("-").map(Number);
	const key = (date) => date.toISOString().slice(0, 7);
	return {
		month,
		churnMonth: key(new Date(Date.UTC(year, m - 2, 1))),
		next: key(new Date(Date.UTC(year, m, 1))),
	};
}

function deliveryDay(row) {
	// Dia civil aplicado por persistHubsoftMetaRecords, inclusive em reprocessamentos.
	const day = row.productionDay;
	if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
	const date = new Date(day);
	return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(day)
		? day
		: null;
}

// Apenas eventos reconhecidos pela produção oficial. Uma linha por evento,
// nunca por equipamento ou por representação secundária no painel de agentes.
function aggregate(month, deliveries, cities) {
	periods(month);
	const totals = new Map(cities.map((id) => [id, 0]));
	const quality = { missingCity: 0, missingExecution: 0, unclassified: 0 };
	for (const row of deliveries) {
		if (row.channel === "LOJA") continue;
		if (!["AA", "REGIONAL", "RETIRADA"].includes(row.channel)) {
			quality.unclassified++;
			continue;
		}
		const day = deliveryDay(row);
		if (!day) {
			quality.missingExecution++;
			continue;
		}
		if (!day.startsWith(month)) continue;
		if (!row.cityId || !totals.has(row.cityId)) {
			quality.missingCity++;
			continue;
		}
		totals.set(row.cityId, totals.get(row.cityId) + 1);
	}
	return { totals, quality };
}

function metrics({ production, churn, target, elapsed, remaining }) {
	const rate =
		churn > 0 && production != null ? (production * 100) / churn : null;
	const valid = rate !== null && Number.isFinite(target) && target > 0;
	const required = valid
		? Math.ceil((churn * Math.round(target * 100)) / 10000)
		: null;
	const deficit = valid ? Math.max(0, required - production) : null;
	const pace = valid && remaining > 0 ? deficit / remaining : null;
	const average =
		elapsed > 0 && production != null ? production / elapsed : null;
	const projection =
		average != null && elapsed >= 2 && remaining >= 0
			? production + average * remaining
			: null;
	return {
		production,
		churn,
		rate,
		required,
		deficit,
		pace,
		average,
		projection,
		basis:
			churn == null
				? "Base indisponível"
				: churn === 0
					? "Sem base de cálculo"
					: "Disponível",
		projectedRate:
			projection !== null && churn > 0 ? (projection * 100) / churn : null,
		dailyRequired: pace === null ? null : Math.ceil(pace),
		surplus: valid ? Math.max(0, production - required) : null,
		attainment: valid ? (rate * 100) / target : null,
		difference: valid ? rate - target : null,
	};
}

module.exports = { aggregate, metrics, periods };
