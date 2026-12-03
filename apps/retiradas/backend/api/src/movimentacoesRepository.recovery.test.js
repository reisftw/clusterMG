const { test } = require("node:test");
const assert = require("node:assert/strict");

const dbPath = require.resolve("./db");
let capturedSql = "";
require.cache[dbPath] = {
	id: dbPath,
	filename: dbPath,
	loaded: true,
	exports: {
		query: async (sql) => {
			capturedSql = sql;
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
	assert.equal(result.items[0].os_numero, "014326263000720635");
	assert.match(capturedSql, /snapshot\.movement_id = movement\.id/);
	assert.match(capturedSql, /snapshot\.return_status = 'MATCHED'/);
	assert.match(capturedSql, /os_collection = 'equipment_recovery_snapshots'/);
});
