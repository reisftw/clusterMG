process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:5432/test";
process.env.NODE_ENV = "test";

const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const request = require("supertest");
const createRouter = require("./equipmentInventoryRoutes");

function app() {
	const server = express();
	server.use(express.json());
	server.use("/api", createRouter({
		requireAuthenticated(req, res, next) {
			if (!req.get("x-user")) return res.status(401).json({ error: "Nao autenticado" });
			req.user = { uid: req.get("x-user") };
			next();
		},
		requireCsrfToken(_req, _res, next) { next(); },
		requireAnyPermission(required, adminRoles = []) {
			return (req, res, next) => {
				const granted = new Set((req.get("x-permissions") || "").split(",").filter(Boolean));
				const role = req.get("x-role") || "";
				if (!required.some((permission) => granted.has(permission)) && !adminRoles.includes(role)) {
					return res.status(403).json({ error: "Sem permissao" });
				}
				next();
			};
		},
		adminRoles: ["admin"],
	}));
	return server;
}

test("exige autenticacao para a visao patrimonial", async () => {
	assert.equal((await request(app()).get("/api/dashboard")).status, 401);
});

test("leituras simultâneas usam um carregamento por usuário e ainda exigem permissão", async t => {
	const service = require("../equipmentInventoryService");
	let calls = 0;
	t.mock.method(service, "analytics", async () => ({ call: ++calls }));
	const server = app();
	const get = uid => request(server).get("/api/analytics").set("x-user", uid).set("x-permissions", "patrimonio.finance.view");
	const responses = await Promise.all(Array.from({ length: 12 }, () => get("yes")));
	assert.ok(responses.every(r => r.status === 200 && r.body.call === 1));
	assert.equal((await request(server).get("/api/analytics").set("x-user", "yes")).status, 403);
	assert.equal((await get("other")).body.call, 2);
});

test("perfil operacional nao acessa valores financeiros", async () => {
	const response = await request(app()).get("/api/analytics")
		.set("x-user", "yes").set("x-permissions", "patrimonio.view");
	assert.equal(response.status, 403);
});

test("perfil operacional nao exporta relatorios", async () => {
	const response = await request(app()).get("/api/reports/assets.xlsx")
		.set("x-user", "yes").set("x-permissions", "patrimonio.view");
	assert.equal(response.status, 403);
});

test("perfil financeiro nao altera valores sem permissao administrativa", async () => {
	const response = await request(app()).put("/api/valuations/modelo-a")
		.set("x-user", "yes").set("x-permissions", "patrimonio.finance.view")
		.send({ unitValue: 100 });
	assert.equal(response.status, 403);
});

test("perfil de auditoria nao executa sincronizacao", async () => {
	const response = await request(app()).post("/api/sync")
		.set("x-user", "yes").set("x-permissions", "patrimonio.audit.view");
	assert.equal(response.status, 403);
});

test("administrador preserva acesso de emergencia", async () => {
	const response = await request(app()).get("/api/sync/status")
		.set("x-user", "yes").set("x-role", "admin");
	assert.equal(response.status, 200);
});
