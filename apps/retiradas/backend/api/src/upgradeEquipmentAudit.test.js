const test = require("node:test");
const assert = require("node:assert/strict");
const { candidateReason, equipmentName, latestCandidatePerService } = require("./upgradeEquipmentAudit");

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

test("detecta segundo ponto confirmado no fechamento com plano atual", () => {
	assert.equal(candidateReason({
		descricao_abertura: "PLANO ANTIGO: 200 megas\nPLANO ATUAL: 1GB + TV",
		descricao_fechamento: "Identifiquei que possuía equipamento para um segundo ponto no plano anterior.",
	}), "Fechamento técnico registrou segundo ponto ausente do plano atual");
});

test("encaminha para revisao quando a OS determina retirada", () => {
	assert.equal(candidateReason({
		descricao_abertura: "PLANO ANTIGO: 200 megas\nPLANO ATUAL: 1GB + TV\nRETIRAR: SIM",
	}), "O.S. de upgrade determinou retirada e o contrato ainda possui mais de um equipamento de rede");
});

test("mantem somente a OS concluida mais recente por contrato", () => {
	const older = { order: { id_ordem_servico: 1, data_termino_executado: "2026-12-04 11:00:00", cliente_servico: { id_cliente_servico: 1203653 } }, reason: "x" };
	const newer = { order: { id_ordem_servico: 2, data_termino_executado: "2026-12-09 11:00:00", cliente_servico: { id_cliente_servico: 1203653 } }, reason: "y" };
	assert.deepEqual(latestCandidatePerService([older, newer]), [newer]);
});
