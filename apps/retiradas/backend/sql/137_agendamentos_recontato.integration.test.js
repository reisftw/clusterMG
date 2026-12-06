const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

test("migration de recontato e aditiva, auditavel e indexada", () => {
	const sql = fs.readFileSync(path.join(__dirname, "137_agendamentos_recontato.sql"), "utf8");
	assert.match(sql, /Aguardando recontato/);
	assert.match(sql, /Aguardando cliente/);
	assert.match(sql, /create table if not exists agendamentos_historico/);
	assert.match(sql, /lock_version int not null default 0/);
	assert.match(sql, /where not exists/);
});
