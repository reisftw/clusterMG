const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:5432/test";
const { __testables } = require("./publicDashboard");

test("separa documentos legados de 2026 dos documentos de 2027", () => {
	const years = __testables.rowsToYearMaps([
		{ documentId: "Janeiro", data: { mes: "Janeiro", totalOS: 10 } },
		{
			documentId: "2027-Janeiro",
			data: { mes: "Janeiro", ano: 2027, totalOS: 20 },
		},
	]);

	assert.equal(years[2026].Janeiro.totalOS, 10);
	assert.equal(years[2027].Janeiro.totalOS, 20);
});

test("infere ano e mes pelo identificador quando o payload nao informa", () => {
	const row = { documentId: "2028-Fevereiro", data: {} };

	assert.equal(__testables.rowYear(row), 2028);
	assert.equal(__testables.rowMonth(row), "Fevereiro");
});
