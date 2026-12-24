const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { Client } = require("pg");

test("API contracts: authenticated operations with PostgreSQL", async (t) => {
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
		"017_rbac_permission_catalog",
		"029_audit_logs",
		"030_regionais_usuarios_normalizacao",
		"067_totp_mfa",
		"077_user_mfa_recovery",
		"079_tecnico_sem_mfa",
		"096_system_maintenance",
		"097_maintenance_presence",
		"107_mobile_app_distribution",
		"142_city_performance",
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
	process.env.NODE_ENV = "test";
	t.mock.method(require("../mapsV2/mapsV2Service"), "initializeGeocoderWorker", () => {});
	t.mock.method(
		require("../serviceOrders/requests/serviceOrderRequestsService"),
		"initialize",
		async () => {},
	);
	const app = require("../app").createApp({ backgroundJobs: false });
	const server = app.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		assert.equal(
			(await db.query("select current_schema() as name")).rows[0].name,
			schema,
		);
		await t.test("concurrent valid edits remain internally consistent", async () => {
			const roles = require("../rolePermissions");
			const ids = (await roles.listPermissionCatalog())
				.filter((p) => p.action === "view")
				.slice(0, 2)
				.map((p) => p.id);
			assert.equal(ids.length, 2);
			await db.runWithRequestContext({ uid: "fixture", role: "admin" }, async () => {
				const id = "synthetic_concurrent";
				await roles.saveRole({ id, name: "Initial", permissions: ids });
				for (let i = 0; i < 10; i++) {
					await Promise.all(
						ids.map((permission, index) =>
							roles.saveRole({ id, name: "Revision" + index, permissions: [permission] }),
						),
					);
					const saved = await roles.getRoleById(id);
					const index = ["Revision0", "Revision1"].indexOf(saved.name);
					assert.notEqual(index, -1);
					assert.deepEqual(saved.permissions, [ids[index]]);
				}
				await roles.deleteRole(id);
			});
		});
		await t.test("failed role deletion restores linked permissions", async () => {
			const roles = require("../rolePermissions");
			const permission = (await roles.listPermissionCatalog()).find(
				(p) => p.action === "view",
			);
			await db.runWithRequestContext({ uid: "fixture", role: "admin" }, async () => {
				const id = "synthetic_held";
				await roles.saveRole({ id, name: "Held", permissions: [permission.id] });
				const before = await roles.getRoleById(id);
				assert.deepEqual(before.permissions, [permission.id]);
				await client.query(
					"create table fixture_hold (id text primary key references app_roles(id))",
				);
				await client.query("insert into fixture_hold values ($1)", [id]);
				await assert.rejects(roles.deleteRole(id), { code: "23503" });
				assert.deepEqual(await roles.getRoleById(id), before);
				await client.query("drop table fixture_hold");
				await roles.deleteRole(id);
				assert.equal(await roles.getRoleById(id), null);
			});
		});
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
		await t.test(
			"role and permissions roll back together on persistence failure",
			async () => {
				const roles = require("../rolePermissions");
				const id = "synthetic_review";
				await db.runWithRequestContext({ uid: "fixture", role: "admin" }, async () => {
					const permissions = [
						(await roles.listPermissionCatalog()).find((p) => p.action === "view").id,
					];
					await roles.saveRole({ id, name: "Original", permissions });
					const before = await roles.getRoleById(id);
					await client.query(
						"alter table app_role_permissions add constraint fixture_reject check (role_id <> 'synthetic_review') not valid",
					);
					try {
						await assert.rejects(roles.saveRole({ id, name: "Revised", permissions }), {
							code: "23514",
						});
						assert.deepEqual(await roles.getRoleById(id), before);
					} finally {
						await client.query(
							"alter table app_role_permissions drop constraint fixture_reject",
						);
					}
				});
			},
		);
		const email = "manager@example.invalid";
		await client.query(
			`insert into app_users
			(uid,email,role,display_name,imported_profile,password_hash,password_salt,password_algorithm,must_change_password)
			values('manager',$1,'admin','Manager',$2,$3,$4,$5,false)`,
			[
				email,
				{ id: "manager", uid: "manager", email, role: "admin" },
				hash.passwordHash,
				hash.passwordSalt,
				hash.passwordAlgorithm,
			],
		);
		const manager = await auth.loginWithPassword(email, password);
		const call = (route, method, bearer, body) =>
			fetch(new URL("/api/" + route, endpoint), {
				method,
				headers: bearer
					? {
							Authorization: "Bearer " + bearer,
							"X-CSRF-Token": auth.createCsrfToken(bearer),
							"Content-Type": "application/json",
						}
					: {},
				body: body ? JSON.stringify(body) : undefined,
			});
		async function state() {
			const values = [];
			for (const table of ["app_roles", "app_role_permissions", "app_users"]) {
				const result = await client.query(
					"select to_jsonb(r) as row from " + table + " r order by 1",
				);
				values.push(
					crypto.createHash("sha256").update(JSON.stringify(result.rows)).digest("hex"),
				);
			}
			return values;
		}
		const providers = ["google", "okta"];
		for (const provider of providers) {
			const key = provider + "_oauth";
			await client.query(
				"insert into app_documents(path,collection_path,document_id,data) values ($1,'config',$2,$3)",
				[
					"config/" + key,
					key,
					{
						enabled: true,
						clientId: "fixture-" + provider,
						issuer: "https://id.example.invalid",
						redirectUri: "https://app.example.invalid/callback",
						clientSecret: "private-fixture",
					},
				],
			);
		}
		const configRows = async () =>
			(
				await client.query(
					"select path,data from app_documents where collection_path='config' order by path",
				)
			).rows;
		const privateGet = async (url, bearer, status) => {
			const response = await call(url, "GET", bearer);
			assert.equal(response.status, status, url);
			assert.equal(response.headers.get("cache-control"), "private, no-store");
			const result = await response.json();
			assert.equal(JSON.stringify(result).includes("private-fixture"), false);
			return result;
		};
		for (const provider of providers) {
			const fields = provider === "okta" ? ["issuer", "redirectUri"] : [];
			await t.test("public OAuth projection: " + provider, async () => {
				const before = await configRows();
				const data = await privateGet("auth/" + provider + "/config", null, 200);
				assert.deepEqual(
					Object.keys(data).sort(),
					["clientId", "enabled", ...fields].sort(),
				);
				assert.equal(data.enabled, true);
				assert.equal(data.clientId, "fixture-" + provider);
				assert.deepEqual(await configRows(), before);
			});
			await t.test("administrator OAuth configuration: " + provider, async () => {
				const before = await configRows();
				const url = "admin/oauth/" + provider;
				await privateGet(url, null, 401);
				await privateGet(url, token, 403);
				const data = await privateGet(url, manager.token, 200);
				assert.equal(data.ok, true);
				assert.equal(data.config.clientId, "fixture-" + provider);
				assert.deepEqual(
					Object.keys(data.config).sort(),
					[
						"clientId",
						"enabled",
						"defaultRole",
						"allowedDomains",
						"autoProvision",
						...fields,
					].sort(),
				);
				assert.deepEqual(await configRows(), before);
			});
		}
		await t.test("public anti-bot projection", async () => {
			const data = await privateGet("auth/anti-bot/config", null, 200);
			assert.deepEqual(Object.keys(data).sort(), ["enabled", "provider", "siteKey"]);
			assert.equal(data.provider, "turnstile");
			assert.equal(typeof data.enabled, "boolean");
		});
		await t.test("MFA status reflects only the current account", async () => {
			const before = await state();
			const url = "auth/mfa/totp/status";
			await privateGet(url, null, 401);
			for (const [bearer, exempt] of [
				[token, true],
				[manager.token, false],
			]) {
				const data = await privateGet(url, bearer, 200);
				assert.deepEqual(Object.keys(data).sort(), [
					"emailEnabled",
					"exempt",
					"method",
					"ok",
					"totpEnabled",
				]);
				assert.equal(data.exempt, exempt);
				assert.equal(data.totpEnabled, false);
			}
			assert.deepEqual(await state(), before);
		});
		const route = "admin/roles/synthetic_review";
		const payload = { name: "Revised", permissions: ["destaque.dashboard.view"] };
		for (const [method, url] of [
			["GET", "admin/users"],
			["GET", "admin/roles"],
			["PUT", route],
			["DELETE", route],
		]) {
			await t.test(
				method + " " + url + " preserves state for unauthorized callers",
				async () => {
					const before = await state();
					assert.equal((await call(url, method, null)).status, 401);
					assert.deepEqual(await state(), before);
					assert.equal(
						(await call(url, method, token, method === "PUT" ? payload : undefined))
							.status,
						403,
					);
					assert.deepEqual(await state(), before);
					const valid = await call(
						url,
						method,
						manager.token,
						method === "PUT" ? payload : undefined,
					);
					assert.equal(valid.status, 200);
					const result = await valid.json();
					assert.equal(result.ok, true);
					if (method === "GET") {
						assert(Array.isArray(result.items || result.roles));
						assert.deepEqual(await state(), before);
					} else {
						const saved =
							await require("../rolePermissions").getRoleById("synthetic_review");
						if (method === "DELETE") assert.equal(saved, null);
						else {
							assert.equal(saved.name, payload.name);
							assert.deepEqual(saved.permissions, payload.permissions);
						}
					}
				},
			);
		}
		await client.query(`insert into city_performance_events(month_key,scope_key,kind,value,actor)
			values ('2026-01','global','close','{"overall":{"total":4}}','fixture'),
				('2026-02','global','close','{"overall":{"total":7}}','fixture')`);
		const history = async () =>
			(await client.query("select * from city_performance_events order by id")).rows;
		for (const page of [
			"visao-geral",
			"regionais",
			"municipios",
			"mapa",
			"relatorios",
			"configuracoes",
		]) {
			await t.test("closed city report: " + page, async () => {
				const url = "service-orders/cities/" + page + "?month=";
				const before = await history();
				assert.equal((await call(url + "2026-02", "GET")).status, 401);
				assert.equal((await call(url + "2026-02", "GET", token)).status, 403);
				assert.equal((await call(url + "2026-13", "GET", manager.token)).status, 400);
				const valid = await call(url + "2026-02", "GET", manager.token);
				assert.equal(valid.status, 200);
				assert.equal(valid.headers.get("cache-control"), "private, no-store");
				const data = await valid.json();
				assert.equal(data.overall.total, 7);
				if (page === "visao-geral") assert.equal(data.previous.total, 4);
				assert.deepEqual(await history(), before);
			});
		}
		await t.test("logout closes admin session and blocks subsequent reads", async () => {
			assert.equal((await call("auth/me", "GET", manager.token)).status, 200);
			assert.equal((await call("auth/logout", "POST", manager.token)).status, 200);
			await privateGet("auth/mfa/totp/status", manager.token, 401);
			for (const provider of providers) {
				await privateGet("admin/oauth/" + provider, manager.token, 401);
			}
			assert.equal((await call("auth/me", "GET", manager.token)).status, 401);
			assert.equal((await call("admin/roles", "GET", manager.token)).status, 401);
			assert.equal((await call("admin/users", "GET", manager.token)).status, 401);
			for (const page of [
				"visao-geral",
				"regionais",
				"municipios",
				"mapa",
				"relatorios",
				"configuracoes",
			]) {
				assert.equal(
					(
						await call(
							"service-orders/cities/" + page + "?month=2026-02",
							"GET",
							manager.token,
						)
					).status,
					401,
				);
			}
		});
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
