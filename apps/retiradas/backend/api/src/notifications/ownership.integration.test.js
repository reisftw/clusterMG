const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const express = require("express");
const { Client } = require("pg");

test("notifications: authenticated ownership with PostgreSQL", async (t) => {
	const url = new URL(process.env.OBSERVABILITY_TEST_DATABASE_URL);
	assert.equal(url.hostname, "127.0.0.1");
	assert.equal(url.protocol, "postgres:");
	assert.equal(url.pathname, "/retiradas_observability_test");
	assert.equal(url.search, "");
	const schema = "ownership_" + crypto.randomBytes(8).toString("hex");
	const client = new Client({ connectionString: url.href });
	await client.connect();
	t.after(async () => {
		try {
			await client.query(`drop schema if exists ${schema} cascade`);
		} finally {
			await client.end();
		}
	});
	await client.query(`create schema ${schema}`);
	await client.query(`set search_path to ${schema}`);
	for (const file of [
		"001_app_documents",
		"002_local_auth",
		"004_auth_sessions",
		"011_email_logs_last_login",
		"013_roles_permissions",
		"016_email_mfa_challenges",
		"030_regionais_usuarios_normalizacao",
		"067_totp_mfa",
		"077_user_mfa_recovery",
		"079_tecnico_sem_mfa",
		"097_maintenance_presence",
		"107_mobile_app_distribution",
	]) {
		await client.query(
			fs.readFileSync(path.join(__dirname, "../../../sql", file + ".sql"), "utf8"),
		);
	}
	url.searchParams.set("options", "-c search_path=" + schema);
	process.env.DATABASE_URL = url.href;
	process.env.APP_AUTH_SECRET = crypto.randomBytes(32).toString("hex");
	process.env.AUTH_REQUEST_CACHE_TTL_MS = "30000";
	const db = require("../db");
	const auth = require("../auth");
	const app = express();
	app.use(express.json());
	app.use(
		"/api/notifications",
		require("./routes/notificationsRoutes")({
			notificationsService: require("../notificationsService"),
			requireAuthenticated: auth.requireAuthenticated,
			requireCsrfToken: (req, res, next) =>
				auth.verifyCsrfToken(req) ? next() : res.sendStatus(403),
			// The user-scoped read route does not require administrative privileges.
			requireAnyPermission: () => () => {
				throw new Error("Unexpected admin route");
			},
		}),
	);
	const server = app.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		assert.equal(
			(await db.query("select current_schema() as name")).rows[0].name,
			schema,
		);
		await t.test(
			"compact dashboard preserves aggregates without personal fields",
			async () => {
				const { buildCompactDashboardDomain } = require("../publicDashboard");
				const marker = "synthetic-private-" + crypto.randomUUID();
				const privateFields = {
					cpf: marker,
					telefone: marker,
					cliente_nome: marker,
					endereco: marker,
					contrato: marker,
					email: marker,
					token: marker,
					evidencia: marker,
				};
				await client.query(
					`insert into app_documents(path,collection_path,document_id,data)
				 values('dashboard/Setembro','dashboard','Setembro',$1)`,
					[
						{
							totalOS: 10,
							...privateFields,
							onnet: { totalOS: 3, ...privateFields },
							onnetSempre: { totalOS: 7, ...privateFields },
						},
					],
				);
				async function check(totalOS) {
					const snapshot = await buildCompactDashboardDomain();
					assert.equal(JSON.stringify(snapshot).includes(marker), false);
					const month = snapshot.painel.retiradas.result.Setembro;
					assert.equal(month.totalOS, totalOS);
					assert.equal(month.onnet.totalOS, 3);
					assert.equal(month.onnetSempre.totalOS, 7);
				}
				await check(10);
				await check(10);
				await client.query(
					"update app_documents set data=jsonb_set(data,'{totalOS}','11') where path='dashboard/Setembro'",
				);
				await check(11);
			},
		);
		const password = crypto.randomBytes(24).toString("hex");
		const hash = await auth.hashPassword(password);
		for (const id of ["alpha", "beta"]) {
			const email = id + "@example.invalid";
			await client.query(
				`insert into app_users
				(uid,email,role,display_name,regional,imported_profile,password_hash,password_salt,password_algorithm,must_change_password)
				values($1,$2,'tecnico',$1,$1,$3,$4,$5,$6,false)`,
				[
					id,
					email,
					{ id, uid: id, email, role: "tecnico", regional: id },
					hash.passwordHash,
					hash.passwordSalt,
					hash.passwordAlgorithm,
				],
			);
			await client.query(
				`insert into app_documents(path,collection_path,document_id,data)
				values('system_notifications/'||$1,'system_notifications',$1,$2)`,
				[id, { id, type: "geral", targets: { users: [id] } }],
			);
		}
		const { token } = await auth.loginWithPassword("alpha@example.invalid", password);
		const endpoint =
			"http://127.0.0.1:" + server.address().port + "/api/notifications/read";
		function read(bearer, csrf = true) {
			const headers = { "Content-Type": "application/json" };
			if (bearer) headers.Authorization = "Bearer " + bearer;
			if (bearer && csrf) headers["X-CSRF-Token"] = auth.createCsrfToken(bearer);
			return fetch(endpoint, {
				method: "POST",
				headers,
				body: JSON.stringify({ all: true }),
			});
		}
		async function documents() {
			return (
				await client.query(
					"select * from app_documents where collection_path='system_notifications' order by path",
				)
			).rows;
		}
		async function unchanged(response, status) {
			const before = await documents();
			assert.equal((await response()).status, status);
			assert.deepEqual(await documents(), before);
		}
		await t.test("anonymous: no write", () => unchanged(() => read(), 401));
		await t.test("technician list contains only own notifications", async () => {
			const response = await fetch(endpoint.slice(0, -5), {
				headers: { Authorization: "Bearer " + token },
			});
			assert.equal(response.status, 200);
			const body = await response.json();
			assert.deepEqual(
				body.items.map((item) => item.id),
				["alpha"],
			);
			assert.equal(body.unreadCount, 1);
		});
		await t.test("missing CSRF: no write", () =>
			unchanged(() => read(token, false), 403),
		);
		await t.test("concurrent reads update only the current technician once", async () => {
			const before = await documents();
			const responses = await Promise.all([read(token), read(token)]);
			const counts = [];
			for (const response of responses) {
				assert.equal(response.status, 200);
				counts.push((await response.json()).updated);
			}
			assert.deepEqual(counts.sort(), [0, 1]);
			const after = await documents();
			assert.deepEqual(after[1], before[1]);
			assert.deepEqual(Object.keys(after[0].data.readBy), ["alpha"]);
			await unchanged(() => read(token), 200);
		});
		await t.test(
			"disabled technician loses access without changing notifications",
			async () => {
				const beta = await auth.loginWithPassword("beta@example.invalid", password);
				assert.equal((await read(beta.token, false)).status, 403);
				await auth.updateLocalUser("beta", { disabled: true });
				assert.equal(
					(await client.query("select disabled from app_users where uid='beta'")).rows[0]
						.disabled,
					true,
				);
				await unchanged(() => read(beta.token), 403);
			},
		);
		await t.test("revocation ends authenticated access", async () => {
			assert.equal((await read(token)).status, 200);
			const { jti } = (
				await client.query(
					"select jti from app_sessions where uid='alpha' and revoked_at is null",
				)
			).rows[0];
			await auth.revokeSession(jti);
			await unchanged(() => read(token), 401);
		});
		await t.test(
			"revocation from another process expires cached access within the TTL",
			async () => {
				const { execFile } = require("node:child_process");
				const { promisify } = require("node:util");
				const session = await auth.loginWithPassword("alpha@example.invalid", password);
				assert.equal((await read(session.token)).status, 200);
				await promisify(execFile)(
					process.execPath,
					[
						"-e",
						`
				const db = require("./db");
				const auth = require("./auth");
				(async () => {
					const result = await db.query("select jti from app_sessions where uid='alpha' and revoked_at is null");
					if (result.rowCount !== 1) throw new Error("Expected one synthetic session");
					await auth.revokeSession(result.rows[0].jti);
				})().finally(() => db.closePool());
			`,
					],
					{ cwd: path.resolve(__dirname, ".."), timeout: 15000 },
				);
				await new Promise((resolve) => setTimeout(resolve, 2050));
				await unchanged(() => read(session.token), 401);
			},
		);
	} finally {
		await new Promise((resolve) => server.close(resolve));
		await db.closePool();
	}
});
