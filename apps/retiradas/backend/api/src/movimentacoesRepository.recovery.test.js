const { test } = require("node:test");
const assert = require("node:assert/strict");

const dbPath = require.resolve("./db");
const capturedSql = [];
require.cache[dbPath] = {
	id: dbPath,
	filename: dbPath,
	loaded: true,
	exports: {
		query: async (sql) => {
			capturedSql.push(sql);
			if (capturedSql.length === 2) return { rowCount: 0, rows: [] };
			return {
				rowCount: 1,
				rows: [{ id: "movement-1", os_numero: "014326263000720635" }],
			};
		},
	},
};

delete require.cache[require.resolve("./movimentacoesRepository")];
const repository = require("./movimentacoesRepository");

test("concilia movimentacao com O.S. encerrada preservada no patrimonio", async () => {
	const result = await repository.reconcileClosedOrdersFromRecovery();

	assert.equal(result.updated, 1);
	assert.equal(result.directUpdated, 1);
	assert.equal(result.siblingUpdated, 0);
	assert.equal(result.items[0].os_numero, "014326263000720635");
	assert.match(capturedSql[0], /snapshot\.movement_id = movement\.id/);
	assert.match(capturedSql[0], /snapshot\.return_status = 'MATCHED'/);
	assert.match(capturedSql[0], /coalesce\(movement\.os_numero, ''\) = ''/);
	assert.doesNotMatch(capturedSql[0], /<> snapshot\.os_number/);
	assert.match(capturedSql[0], /os_collection = 'equipment_recovery_snapshots'/);
	assert.match(capturedSql[1], /from matched_note matched/);
	assert.match(capturedSql[1], /movement\.movimento_estoque_id/);
});
