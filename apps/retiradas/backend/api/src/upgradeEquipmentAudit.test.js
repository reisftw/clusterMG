const test = require("node:test");
const assert = require("node:assert/strict");
const { candidateReason } = require("./upgradeEquipmentAudit");

test("detecta retirada explicita de equipamentos", () => {
	assert.equal(candidateReason({ descricao_abertura: "PLANO ANTIGO: 300MB\nPLANO NOVO: 1GB\nRetirar as duas cameras" }), "O.S. determina retirada de equipamento");
});

test("detecta remocao de segundo ponto entre os planos", () => {
	assert.equal(candidateReason({ descricao_abertura: "PLANO ANTIGO: 600MB + SEGUNDO PONTO\nPLANO NOVO: 1GB" }), "Plano deixou de incluir segundo ponto ou equipamento adicional");
});

test("nao marca upgrade que adiciona segundo ponto", () => {
	assert.equal(candidateReason({ descricao_abertura: "PLANO ANTIGO: 600MB\nPLANO NOVO: 1GB + SEGUNDO PONTO" }), null);
});
