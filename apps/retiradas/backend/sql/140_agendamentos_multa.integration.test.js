const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("migration libera Multa e cria indice operacional", () => {
	const sql = fs.readFileSync(path.join(__dirname, "140_agendamentos_multa.sql"), "utf8");
	assert.match(sql, /'Multa'/);
	assert.match(sql, /agendamentos_multa_data_idx/);
});
