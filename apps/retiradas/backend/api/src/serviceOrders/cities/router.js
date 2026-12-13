const express = require("express");
const { readSource } = require("./source");
const { buildReport } = require("./report");
const { periods } = require("./performance");
const pages = [
	"visao-geral",
	"regionais",
	"municipios",
	"mapa",
	"relatorios",
	"configuracoes",
];
const today = () =>
	new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
		new Date(),
	);
const validMonth = (m) =>
	typeof m === "string" && /^20[2-9]\d-(0[1-9]|1[0-2])$/.test(m);
function check(ok, message = "Parâmetros inválidos") {
	if (!ok) throw Object.assign(new Error(message), { status: 400 });
}
function validate(kind, value, month) {
	if (kind === "target")
		check(
			value === null ||
				(Number.isFinite(value) &&
					value > 0 &&
					value <= 10000 &&
					Number(value.toFixed(2)) === value),
		);
	else if (kind === "calendar") {
		check(
			Array.isArray(value?.weekdays) &&
				value.weekdays.length > 0 &&
				value.weekdays.every((x) => Number.isInteger(x) && x >= 0 && x <= 6),
		);
		check(
			Array.isArray(value.holidays) &&
				value.holidays.length <= 31 &&
				value.holidays.every(
					(d) =>
						typeof d === "string" &&
						d.startsWith(month + "-") &&
						/^\d{4}-\d{2}-\d{2}$/.test(d) &&
						Number.isFinite(Date.parse(d)) &&
						new Date(d).toISOString().startsWith(d),
				),
		);
	} else if (kind === "alerts")
		check(Number.isInteger(value) && value > 0 && value <= 1000000);
	else if (kind === "plan" || kind === "reopen")
		check(typeof value === "string" && value.trim() && value.length <= 2000);
	else
		check(
			kind === "close" && month < today().slice(0, 7),
			"Somente meses anteriores podem ser fechados.",
		);
}
async function report(client, month, options) {
	const { rows } = await client.query(
		"select kind,value from city_performance_events where month_key=$1 and kind in ('close','reopen') order by id desc limit 1",
		[month],
	);
	if (rows[0]?.kind === "close") return { ...rows[0].value, closed: true };
	const stage = options?.summaryOnly ? "resumo" : options?.withMap === false ? "indicadores" : "com-mapa";
	return require("../../metrics").observeOperation(
		{ kind: "report", name: "cidades", stage },
		async () => buildReport(await readSource(client, month, options), today()),
	);
}
async function save(client, month, body, actor) {
	const { kind, value, keys } = body;
	validate(kind, value, month);
	await client.query(
		"select pg_advisory_xact_lock(hashtext('city_performance_events'))",
	);
	const data = await report(client, month);
	check(
		data.closed ? kind === "reopen" : kind !== "reopen",
		"Confira a situação do fechamento.",
	);
	if (kind === "close")
		check(
			data.ready &&
				data.missingChurn === 0 &&
				data.missingProduction === 0 &&
				data.overall.target,
			"Concilie o período e configure a meta antes de fechar.",
		);
	const valid = new Set([
		"global",
		...data.regions.map((r) => r.key),
		...data.cities.map((c) => c.key),
	]);
	check(
		Array.isArray(keys) &&
			keys.length &&
			keys.length <= 1000 &&
			keys.every((k) => valid.has(k)),
	);
	if (kind !== "target")
		check(keys.length === 1 && (kind === "plan" || keys[0] === "global"));
	await client.query(
		`insert into city_performance_events(month_key,scope_key,kind,value,actor)
 select $1,k,$2,$3::jsonb,$4 from unnest($5::text[]) as k`,
		[
			month,
			kind,
			JSON.stringify(kind === "close" ? data : value),
			actor,
			[...new Set(keys)],
		],
	);
	return { ok: true };
}
function handler(page, write = false) {
	return async (req, res, next) => {
		let client;
		try {
			const month = req.query.month;
			check(validMonth(month));
			const format = req.query.export;
			if (
				format &&
				(write ||
					page !== "relatorios" ||
					!["pdf", "excel"].includes(format) ||
					!res.locals.cityAccess[format])
			)
				return res.status(403).json({ error: "Permissão insuficiente." });
			client = await require("../../db").connect();
			await client.query(
				write ? "begin" : "begin isolation level repeatable read read only",
			);
			await client.query("set local statement_timeout='8s'");
			let data;
			if (write)
				data = await save(
					client,
					month,
					req.body || {},
					req.user.uid || req.user.email,
				);
			else {
				data = await report(client, month, { withMap: page === "mapa" });
				if (page === "configuracoes" && res.locals.cityAccess.audit) {
					data.history = (
						await client.query(
							`select scope_key,kind,actor,recorded_at,case when kind!='close' then value end as value
 from city_performance_events where month_key=$1 order by id desc limit 100`,
							[month],
						)
					).rows;
				} else if (page === "visao-geral") {
					// The previous period only needs official totals, never municipal allocations.
					const previous = await report(client, periods(month).churnMonth, { summaryOnly: true });
					data.previous = previous.overall;
				}
			}
			await client.query("commit");
			client.release();
			client = null;
			if (!res.locals.cityAccess.quality) {
				delete data.missingChurn;
				delete data.missingProduction;
				delete data.official;
			}
			if (format) {
				await require("./export")(data, format, res, req.query.region);
				return;
			}
			res
				.set("Cache-Control", "private, no-store")
				.json({ ...data, permissions: res.locals.cityAccess });
		} catch (error) {
			if (client) await client.query("rollback").catch(() => {});
			if (error.status === 400)
				return res.status(400).json({ error: error.message });
			next(error);
		} finally {
			client?.release();
		}
	};
}
module.exports = ({
	requireAuthenticated,
	requireAnyPermission,
	requireCsrfToken,
	hasPermission,
}) => {
	const router = express.Router();
	router.use(
		requireAuthenticated,
		requireAnyPermission(["service_orders.cities.access.view"]),
		(req, res, next) => {
			const permissions = {};
			for (const action of [
				"pdf",
				"excel",
				"target",
				"calendar",
				"alerts",
				"plan",
				"close",
				"reopen",
				"audit",
				"quality",
			]) {
				permissions[action] = hasPermission(
					req.user,
					"service_orders.cities." +
						action +
						(["audit", "quality"].includes(action) ? ".view" : ".manage"),
				);
			}
			res.locals.cityAccess = permissions;
			next();
		},
	);
	for (const page of pages) {
		const admin = page === "configuracoes";
		const guard = requireAnyPermission([
			"service_orders.cities." + page + (admin ? ".manage" : ".view"),
		]);
		router.get("/" + page, guard, handler(page));
		if (admin)
			router.post(
				"/" + page,
				guard,
				requireCsrfToken,
				(req, res, next) => {
					if (
						![
							"target",
							"calendar",
							"plan",
							"close",
							"reopen",
							"alerts",
						].includes(req.body?.kind) ||
						!res.locals.cityAccess[req.body.kind]
					)
						return res.status(403).json({ error: "Permissão insuficiente." });
					next();
				},
				handler(page, true),
			);
	}
	return router;
};
