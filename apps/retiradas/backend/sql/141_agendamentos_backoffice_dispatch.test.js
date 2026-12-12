const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("migration de despachos guarda estado e historico", () => {
	const sql = fs.readFileSync(path.join(__dirname, "141_agendamentos_backoffice_dispatch.sql"), "utf8");
	assert.match(sql, /create table if not exists agendamentos_backoffice_despachos/i);
	assert.match(sql, /create table if not exists agendamentos_backoffice_despachos_historico/i);
	assert.match(sql, /NAO_ENVIADO/);
	assert.match(sql, /ENVIADO/);
});
