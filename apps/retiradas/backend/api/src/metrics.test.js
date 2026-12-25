const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

process.env.PGPASSWORD ||= "test";

const { __testing, metricsMiddleware } = require("./metrics");

test("contagem de requisições não vaza no cancelamento nem desconta a mesma resposta duas vezes", () => {
	const makeResponse = () => Object.assign(new EventEmitter(), { locals: {}, statusCode: 200, setHeader() {}, getHeader() {} });
	const start = __testing.runtimeStats().in_flight;
	const first = makeResponse(), second = makeResponse();
	for (const res of [first, second]) metricsMiddleware({ method: "GET", url: "/api/test" }, res, () => {});
	assert.equal(__testing.runtimeStats().in_flight, start + 2);
	first.emit("finish");
	first.emit("close");
	assert.equal(__testing.runtimeStats().in_flight, start + 1);
	second.emit("close");
	assert.equal(__testing.runtimeStats().in_flight, start);
	__testing.resetAggregateBuffer();
});

test("P99 indica a faixa, não cinco segundos exatos", () => {
	const row = __testing.mapAggregateRow({ requests: 100, duration_le_100: 98,
		duration_le_5000: 1, duration_gt_5000: 1, duration_max_ms: 6900 });
	assert.equal(row.p99_lower_bound_ms, 2501);
	assert.equal(row.p99_upper_bound_ms, 5000);
	assert.equal(row.p50_upper_bound_ms, 100);
});

test("não soma SQL de job ou timeout de transação à espera HTTP e mantém o 5xx", async () => {
	__testing.resetAggregateBuffer();
	const res = Object.assign(new EventEmitter(), { locals: {}, statusCode: 504, setHeader() {}, getHeader() {} });
	const req = { method: "POST", originalUrl: "/api/sample", url: "/api/sample" };
	await new Promise((resolve, reject) => metricsMiddleware(req, res, () => {
		__testing.recordPoolEvent({ waitMs: 9 });
		__testing.recordPoolEvent({ transactionMs: 2500, error: new Error("timeout") });
		require("./metrics").observeOperation({ kind: "job", name: "cad", stage: "review" }, async () => {
			__testing.recordQuery({ query: "select 1", durationMs: 8 });
		}).then(() => { res.emit("finish"); resolve(); }, reject);
	}));
	const [row] = __testing.getAggregateBuffer();
	__testing.recordAggregateRequest({ route: row.route, method: row.method, statusCode: 409, errorCode: "HTTP_409" });
	assert.equal(row.lastErrorCode, "HTTP_504");
	assert.equal(row.poolWaitCount, 1);
	assert.equal(row.poolTimeouts, 0);
	assert.equal(row.longTransactions, 1);
	assert.equal(row.queryCount, 0);
	__testing.resetAggregateBuffer();
});

test("normaliza identificadores dinamicos sem multiplicar rotas", () => {
	assert.equal(__testing.normalizePath("/api/uploads/avatars/user-abc.webp?v=1"), "/api/uploads/avatars/:avatar");
	assert.equal(
		__testing.normalizePath("/api/users/123456/profile?full=true"),
		"/api/users/:id/profile",
	);
	assert.equal(
		__testing.normalizePath("/api/jobs/74808d73-7120-40e4-9b69-b8a9adc1865c"),
		"/api/jobs/:id",
	);
	assert.equal(
		__testing.normalizePath(
			"/api/tentativas/tent_74808d73-7120-40e4-9b69-b8a9adc1865c/iniciar",
		),
		"/api/tentativas/tent_:id/iniciar",
	);
});

test("calcula p95 aproximado a partir do histograma agregado", () => {
	const row = {
		requests: 100,
		duration_le_50: 80,
		duration_le_100: 10,
		duration_le_250: 5,
		duration_le_500: 5,
		duration_max_ms: 440,
	};
	assert.equal(__testing.approximateP95(row), 250);
});

test("p95 aproximado nunca ultrapassa a maior latencia observada", () => {
	assert.equal(
		__testing.approximateP95({
			requests: 7,
			duration_le_50: 3,
			duration_le_100: 2,
			duration_le_1000: 1,
			duration_le_2500: 1,
			duration_max_ms: 1111.72,
		}),
		1112,
	);
});

test("explicita a faixa do histograma usada no p95", () => {
	assert.deepEqual(
		__testing.approximateP95Range({
			requests: 100,
			duration_le_50: 80,
			duration_le_100: 10,
			duration_le_1000: 5,
			duration_gt_5000: 5,
			duration_max_ms: 8200,
		}),
		{ lower: 501, upper: 1000 },
	);
});

test("resume contagem e latencia sem amostras individuais", () => {
	const row = __testing.mapAggregateRow({
		requests: "4",
		errors_4xx: "1",
		errors_5xx: "1",
		duration_total_ms: 400,
		duration_max_ms: 220,
		duration_le_50: 1,
		duration_le_100: 2,
		duration_le_250: 1,
	});
	assert.equal(row.requests, 4);
	assert.equal(row.avg_ms, 100);
	assert.equal(row.p95_ms, 220);
	assert.equal(row.p95_lower_bound_ms, 101);
	assert.equal(row.p95_upper_bound_ms, 220);
	assert.equal(row.errors_4xx, 1);
	assert.equal(row.errors_5xx, 1);
});

test("redige literais e comentarios antes de persistir templates SQL", () => {
	const query = __testing.normalizeQuery(
		"select * from clientes where email = 'ana@example.com' and cpf = '12345678901' /* token secreto */ -- telefone 5511999999999\n and ativo = true",
	);
	assert.equal(query, "select * from clientes where email = ? and cpf = ? and ativo = ?");
	assert.equal(query.includes("ana@example.com"), false);
	assert.equal(query.includes("12345678901"), false);
	assert.equal(query.includes("secreto"), false);
});

test("limita templates SQL distintos sem descartar os ja conhecidos", () => {
	__testing.resetQueryCardinality();
	for (let index = 0; index < 200; index += 1) {
		assert.equal(__testing.limitQueryCardinality(`select coluna_${index}`), `select coluna_${index}`);
	}
	assert.equal(__testing.limitQueryCardinality("select coluna_extra"), "SQL_OTHER");
	assert.equal(__testing.limitQueryCardinality("select coluna_0"), "select coluna_0");
});

test("substitui erro de query por rotulo estatico", () => {
	assert.equal(__testing.queryErrorLabel(new Error("senha=segredo")), "query_error");
	assert.equal(__testing.queryErrorLabel(null), null);
});

test("nao registra erro unknown para requisicao bem-sucedida", () => {
	__testing.resetAggregateBuffer();
	__testing.recordAggregateRequest({ method: "GET", route: "/api/saude", statusCode: 200 });
	assert.equal(__testing.getAggregateBuffer()[0].lastErrorCode, "");
});

test("gera correlation id no servidor e ignora valor enviado pelo cliente", () => {
	const req = {
		method: "GET",
		originalUrl: "/api/saude",
		get: () => "token-controlado-pelo-cliente",
	};
	const res = new EventEmitter();
	res.statusCode = 200;
	res.locals = {};
	res.headers = {};
	res.setHeader = (name, value) => {
		res.headers[String(name).toLowerCase()] = value;
	};
	res.getHeader = (name) => res.headers[String(name).toLowerCase()];
	metricsMiddleware(req, res, () => {});
	assert.match(res.headers["x-request-id"], /^[0-9a-f-]{36}$/i);
	assert.notEqual(res.headers["x-request-id"], req.get());
});
