const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");

process.env.PGPASSWORD ||= "test";

function loadDbWithClient(client) {
	const originalConnect = Pool.prototype.connect;
	Pool.prototype.connect = async () => client;
	delete require.cache[require.resolve("./db")];
	const db = require("./db");
	return {
		db,
		restore() {
			Pool.prototype.connect = originalConnect;
			delete require.cache[require.resolve("./db")];
		},
	};
}

test("50 reutilizações não empilham métricas nem repetem o contexto RLS", async (t) => {
	const executed = [], recorded = [], released = [];
	const client = {
		async query(sql, args) { executed.push([sql.trim().split(/\s/)[0], args?.[0]]); },
		release(error) { released.push(Boolean(error)); },
	};
	const original = client.query;
	const fixture = loadDbWithClient(client);
	t.after(() => { fixture.restore(); delete global.__retiradasMetricsRecordQuery; });
	global.__retiradasMetricsRecordQuery = event => recorded.push(event);
	for (let i = 0; i < 50; i++) {
		const lease = await fixture.db.connect();
		await lease.query("select 1");
		lease.release();
		assert.equal(client.query, original);
	}
	await fixture.db.rawQuery("select 2");
	assert.equal(recorded.length, 51);
	assert.equal(executed.length, 51);
	for (const uid of ["A", "B"]) {
		await fixture.db.runWithRequestContext({ uid }, () => fixture.db.query("select 3"));
	}
	assert.deepEqual(executed.slice(51).filter(x => x[1]).map(x => x[1]), ["A", "B"]);
	assert.equal(executed.length, 59);
	assert.equal(recorded.length, 53);
	assert.equal(released.filter(Boolean).length, 0);
});

test("descarta conexões com transação aberta ou rollback que falhou", async (t) => {
	const released = [];
	const fixture = loadDbWithClient({
		async query(sql) { if (["rollback", "falha"].includes(sql)) throw new Error(sql); },
		release(error) { released.push(Boolean(error)); },
	});
	t.after(fixture.restore);
	const lease = await fixture.db.connect();
	await lease.query("begin");
	await lease.query("rollback to savepoint a");
	lease.release();
	await assert.rejects(fixture.db.runWithRequestContext({ uid: "A" }, () => fixture.db.query("falha")), /falha/);
	assert.deepEqual(released, [true, true]);
});

test("rawQuery mede espera, registra a consulta e libera a conexao", async () => {
	const events = [];
	let releases = 0;
	global.__retiradasMetricsRecordPool = (event) => events.push(["pool", event]);
	global.__retiradasMetricsRecordQuery = (event) => events.push(["query", event]);
	const fixture = loadDbWithClient({
		query: async () => ({ rows: [{ ok: true }] }),
		release: () => {
			releases += 1;
		},
	});
	try {
		const result = await fixture.db.rawQuery("select 1");
		assert.deepEqual(result.rows, [{ ok: true }]);
		assert.equal(releases, 1);
		assert.equal(events.filter(([kind]) => kind === "pool").length, 1);
		assert.equal(events.filter(([kind]) => kind === "query").length, 1);
	} finally {
		fixture.restore();
		delete global.__retiradasMetricsRecordPool;
		delete global.__retiradasMetricsRecordQuery;
	}
});

test("flush interno ignora a propria telemetria sem suspender outras requisicoes", async () => {
	const events = [];
	global.__retiradasMetricsRecordPool = (event) => events.push(["pool", event]);
	global.__retiradasMetricsRecordQuery = (event) => events.push(["query", event]);
	const fixture = loadDbWithClient({
		query: async () => ({ rows: [] }),
		release: () => {},
	});
	try {
		await fixture.db.rawQuery("insert into maintenance_route_metrics_hourly values ($1)", [1], {
			skipMetrics: true,
		});
		assert.deepEqual(events, []);
	} finally {
		fixture.restore();
		delete global.__retiradasMetricsRecordPool;
		delete global.__retiradasMetricsRecordQuery;
	}
});
