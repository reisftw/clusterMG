const assert = require("node:assert/strict");
const test = require("node:test");
const { __testables } = require("./regionaisRepository");

test("hidratação não duplica BackOffices já normalizados", () => {
	const document = __testables.normalizeRegionalDocument(
		{
			id: "regional-1",
			nome: "Regional 1",
			source_payload: {
				gruposOperacionais: {
					delivery: { backoffices: [{ nome: "Ana" }] },
				},
			},
		},
		[{ nome: "Cidade 1", source_payload: {} }],
		[{
			tipo: "delivery",
			nome: "Ana",
			email: "ana@example.com",
			telefone: "31999990000",
			source_payload: { papelOperacional: "backoffice", cidades: ["Cidade 1"] },
		}],
	);

	assert.equal(document.data.gruposOperacionais.delivery.backoffices.length, 1);
	assert.equal(document.data.gruposOperacionais.delivery.backoffices[0].nome, "Ana");
});

test("normalização remove espelhos legados e mescla cidades duplicadas", () => {
	const records = __testables.normalizeResponsaveis(
		{
			backoffices: [{ nome: "Ana", telefone: "31999990000" }],
			gruposOperacionais: {
				delivery: {
					backoffices: [
						{ nome: "Ana", telefone: "31999990000", cidades: ["Cidade 1"] },
						{ nome: "Ana", telefone: "31999990000", cidades: ["Cidade 2"] },
					],
				},
			},
		},
		"regional-1",
		"regionais/regional-1",
	);

	assert.equal(records.length, 1);
	assert.equal(records[0].tipo, "delivery");
	assert.deepEqual(records[0].sourcePayload.cidades, ["Cidade 1", "Cidade 2"]);
});
