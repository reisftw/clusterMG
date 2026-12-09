const test = require("node:test");
const assert = require("node:assert/strict");
const { candidateReason, equipmentName } = require("./upgradeEquipmentAudit");

test("nao inclui retirada sem evidencia de segundo ponto no plano anterior", () => {
	assert.equal(candidateReason({ descricao_abertura: "PLANO ANTIGO: 300MB\nPLANO NOVO: 1GB\nRetirar as duas cameras" }), null);
});

test("detecta remocao de segundo ponto entre os planos", () => {
	assert.equal(candidateReason({ descricao_abertura: "PLANO ANTIGO: 600MB + SEGUNDO PONTO\nPLANO NOVO: 1GB" }), "Plano deixou de incluir segundo ponto ou equipamento adicional");
});

test("nao marca upgrade que adiciona segundo ponto", () => {
	assert.equal(candidateReason({ descricao_abertura: "PLANO ANTIGO: 600MB\nPLANO NOVO: 1GB + SEGUNDO PONTO" }), null);
});

test("detecta formato alteracao de e para", () => {
	assert.equal(candidateReason({ descricao_abertura: "ALTERAÇÃO DE: 600MB + PONTO ADICIONAL\nPARA: 1GB" }), "Plano deixou de incluir segundo ponto ou equipamento adicional");
});

test("le o nome do produto retornado como texto pelo HubSoft", () => {
	assert.equal(equipmentName({ produto: "ONT GPON WIFI 6" }), "ONT GPON WIFI 6");
});
