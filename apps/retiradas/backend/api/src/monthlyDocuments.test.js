const test = require("node:test");
const assert = require("node:assert/strict");
const monthlyDocuments = require("./monthlyDocuments");

test("preserva as chaves legadas de 2026 e separa os anos seguintes", () => {
	assert.equal(monthlyDocuments.path("metas", "Janeiro", 2026), "metas/Janeiro");
	assert.equal(monthlyDocuments.path("metas", "Janeiro", 2027), "metas/2027-Janeiro");
	assert.deepEqual(
		monthlyDocuments.descriptor("dashboard", "Janeiro", 2027, { totalOS: 10 }),
		{
			path: "dashboard/2027-Janeiro",
			collectionPath: "dashboard",
			documentId: "2027-Janeiro",
			parentPath: null,
			data: { totalOS: 10, month: "Janeiro", ano: 2027, year: 2027 },
		},
	);
});
