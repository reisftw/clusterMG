const { metrics } = require("./performance");
const norm = (s) =>
	String(s || "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.trim()
		.toUpperCase();
function indexOfCities(cities, churn, records) {
	const known = new Set(cities.map(c => norm(c.city)));
	const extra = new Map();
	for (const item of [...churn, ...records]) {
		const label = norm(item.city);
		if (!label || known.has(label) || item.region || !item.quantity || item.source === "store") continue;
		extra.set(label, { city: item.city, name: "Sem regional", region: "sem-regional" });
	}
	const index = new Map(),
		rows = new Map();
	const regionalByCode = new Map();
	for (const item of records) {
		if (!item.code || item.channel !== "REGIONAL" || !item.owner || item.source !== "field") continue;
		const key = JSON.stringify([item.code, norm(item.city)]);
		const name = norm(item.owner);
		if (!regionalByCode.has(key)) regionalByCode.set(key, name);
		else if (regionalByCode.get(key) !== name) regionalByCode.set(key, null);
	}
	function add(key, row) {
		index.set(key, index.has(key) ? null : row);
	}
	for (const item of [...cities, ...extra.values()]) {
		const label = norm(item.city);
		if (!label || !item.region) continue;
		const key =
			"c:" + JSON.stringify([item.region, item.uf, item.code || label]);
		const row = { ...item, key, production: 0, churn: 0, daily: {} };
		if (rows.has(key)) continue;
		rows.set(key, row);
		add("name:" + label, row);
		add("region:" + JSON.stringify([item.region, label]), row);
		if (item.code) add("id:" + item.code, row);
	}
	return {
		rows: [...rows.values()],
		find(item) {
			if (!norm(item.city)) return null;
			const label = norm(item.city);
			if (item.region)
				return index.get("region:" + JSON.stringify([item.region, label]));
			let match = index.get("name:" + label);
			const owner = item.channel === "REGIONAL" ? norm(item.owner) :
				regionalByCode.get(JSON.stringify([item.code, label]));
			if (match === null && owner) {
				const candidates = [...rows.values()].filter(c =>
					norm(c.city) === label && norm(c.name) === owner);
				if (candidates.length === 1) match = candidates[0];
			}
			if (!item.code) return match;
			const byId = index.get("id:" + item.code);
			if (byId && norm(byId.city) === label) return byId;
			return match && !match.code ? match : null;
		},
	};
}
function officialDays(meta, month) {
	const days = new Map();
	for (const base of [meta?.sempre, meta?.onnet]) {
		for (const row of base || []) {
			const day = month + "-" + String(row.dia).padStart(2, "0");
			const total = days.get(day) || { store: 0, field: 0, AA: 0, REGIONAL: 0, RETIRADA: 0 };
			total.AA += Number(row.agente || 0);
			total.REGIONAL += Number(row.regionais || 0);
			total.RETIRADA += Number(row.equipe || 0);
			total.store += Number(row.loja || 0);
			total.field += Number(row.totalDia) - Number(row.loja || 0);
			days.set(day, total);
		}
	}
	return days;
}
// A historical adjustment to one team must not suppress every other team.
function reconcileGroups(items, totals, meta, day) {
	if (!totals || totals.AA + totals.REGIONAL + totals.RETIRADA !== totals.field) return [];
	const accepted = [];
	for (const channel of ["AA", "RETIRADA", "REGIONAL"]) {
		const group = items.filter(item => item.channel === channel);
		if (group.reduce((n, item) => n + item.quantity, 0) === totals[channel]) {
			accepted.push(...group);
			continue;
		}
		if (channel === "AA") continue;
		const owners = channel === "REGIONAL" ? meta.regionais : meta.technicians;
		if (!Array.isArray(owners)) continue;
		const quotas = new Map();
		const index = Number(day.slice(-2)) - 1;
		for (const owner of owners) {
			const key = norm(owner.name);
			quotas.set(key, (quotas.get(key) ?? 0) + Number(owner.daily?.[index] ?? 0));
		}
		if ([...quotas.values()].reduce((a, b) => a + b, 0) !== totals[channel]) continue;
		for (const [name, quota] of quotas) {
			if (!name || !quota) continue;
			const subset = group.filter(item => norm(item.owner) === name);
			const total = subset.reduce((n, item) => n + item.quantity, 0);
			if (total === quota) accepted.push(...subset);
			// The March 2026 manual close excluded OUTROS outside the agent channel.
			// Require exact agreement by day, channel and owner, never a proportional split.
			else if (day.startsWith("2026-03-") && total > quota &&
				subset.every(item => item.audited && Number.isInteger(item.other_orders) &&
					item.other_orders >= 0 && item.other_orders <= item.quantity) &&
				subset.reduce((n, item) => n + item.other_orders, 0) === total - quota) {
				for (const item of subset) {
					const quantity = item.quantity - item.other_orders;
					if (quantity) accepted.push({ ...item, quantity });
				}
			}
			// Only a single identified city can receive a lower official quota.
			else if (total > quota && subset.length === 1 && subset[0].code)
				accepted.push({ ...subset[0], quantity: quota });
		}
	}
	return accepted;
}
function calendar(month, today, config) {
	const days = new Date(
		Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
	).getUTCDate();
	let elapsed = 0,
		remaining = 0;
	for (let d = 1; d <= days; d++) {
		const day = month + "-" + String(d).padStart(2, "0");
		if (
			!config.weekdays.includes(new Date(day).getUTCDay()) ||
			config.holidays.includes(day)
		)
			continue;
		if (day <= today) elapsed++;
		else remaining++;
	}
	return { elapsed, remaining };
}
function buildReport(
	{
		month,
		churnMonth,
		meta,
		cities,
		sync,
		churn,
		records,
		events,
		points = [],
	},
	today,
) {
	const { rows, find } = indexOfCities(cities, churn, records);
	for (const point of points) {
		const row = find(point);
		if (row && !row.lat) {
			row.lat = point.lat;
			row.lng = point.lng;
		}
	}
	const days = officialDays(meta, month);
	const official = [...days.values()].reduce((a, b) => a + b.field, 0);
	const storeTotal = [...days.values()].reduce((a, b) => a + b.store, 0);
	const count = (items) => items.reduce((a, b) => a + b.quantity, 0);
	const ready = Boolean(
		sync?.last_synced_at &&
		Number(sync.total_records) ===
			churn.reduce((sum, r) => sum + (r.synced ?? r.quantity), 0),
	);
	let missingChurn = 0;
	for (const item of churn) {
		const row = find(item);
		if (row) row.churn += item.quantity;
		else missingChurn += item.quantity;
	}
	const buckets = new Map();
	for (const item of records) {
		if (item.source !== "field") continue;
		const key = item.day + item.source;
		if (!buckets.has(key)) buckets.set(key, []);
		buckets.get(key).push(item);
	}
	for (const bucket of buckets.values()) {
		const audit = bucket.filter(item => item.audited);
		const current = bucket.filter(item => !item.audited);
		const items = audit.length && count(audit) === Number(audit[0].applied) &&
			days.get(audit[0].day)?.field === count(audit) ? audit : current.length ? current : audit;
		const { day, source, unique_rows: expected } = items[0];
		const applied = Number(items[0].applied ?? expected);
		if (count(items) !== Number(expected) || applied < Number(expected)) continue;
		const totals = days.get(day);
		const verified = totals?.[source] === applied ? items : reconcileGroups(items, totals, meta, day);
		for (const item of verified) {
			const row = find(item);
			if (!row) continue;
			row.production += item.quantity;
			row.daily[day] = (row.daily[day] || 0) + item.quantity;
		}
	}
	const targets = new Map(
		events
			.filter((e) => e.kind === "target")
			.map((e) => [e.scope_key, e.value]),
	);
	const threshold = events.find((e) => e.kind === "alerts")?.value || 1;
	const config = events.find((e) => e.kind === "calendar")?.value;
	const time = config ? calendar(month, today, config) : {};
	function score(row) {
		const origin = [
			row.key,
			row.region ? "r:" + row.region : null,
			"global",
		].find((k) => targets.get(k) > 0);
		const target = targets.get(origin) ?? null;
		return {
			...row,
			target,
			origin,
			...metrics({
				...time,
				production: row.production,
				churn: ready ? row.churn : null,
				target,
			}),
		};
	}
	function combine(list, props) {
		const total = { ...props, production: 0, churn: 0, daily: {} };
		for (const item of list) {
			total.production += item.production;
			total.churn += item.churn;
			for (const [day, n] of Object.entries(item.daily))
				total.daily[day] = (total.daily[day] || 0) + n;
		}
		return score(total);
	}
	const groups = new Map();
	for (const row of rows) {
		if (!groups.has(row.region)) groups.set(row.region, []);
		groups.get(row.region).push(row);
	}
	const regions = [...groups.values()].map((group) =>
		combine(group, {
			key: "r:" + group[0].region,
			name: group[0].name,
			region: group[0].region,
		}),
	);
	const identified = combine(rows, { key: "global", name: "Geral" });
	const overall = score({
		key: "global",
		name: "Geral",
		production: meta ? official : null,
		churn: count(churn),
		daily: Object.fromEntries(
			[...days].map(([day, d]) => [day, d.field]),
		),
	});
	return {
		month,
		churnMonth,
		overall,
		regions,
		cities: rows.map(score),
		calendar: config,
		time,
		threshold,
		incomplete:
			!meta || !ready || missingChurn > 0 || official !== identified.production,
		official: meta ? official : null,
		storeTotal: meta ? storeTotal : null,
		missingProduction: meta ? official - identified.production : null,
		missingChurn,
		updated: meta?.updated,
		lastChurn: sync?.last_synced_at,
		status: sync?.status,
		ready,
	};
}
module.exports = { buildReport };
