process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:5432/test";
process.env.NODE_ENV = "test";

const assert = require("node:assert/strict");
const test = require("node:test");
const { getConnectionInfo } = require("./evolutionMessaging");
const config = {
	evolutionInstance: "mensageria",
	evolutionBaseUrl: "https://example.invalid",
	evolutionApiKey: "test",
};
const other = { name: "mensageria-2", ownerJid: "5511000000000@s.whatsapp.net" };
const target = {
	name: "mensageria",
	connectionStatus: "open",
	number: "5511000000001",
	ownerJid: "5511000000002:12@s.whatsapp.net",
};

async function status(t, list, state = "open") {
	t.mock.method(global, "fetch", async (url) => Response.json(
		url.endsWith("/fetchInstances") ? list : { instance: { instanceName: "mensageria", state } },
	));
	return getConnectionInfo(config);
}

test("usa o proprietário da sessão exata e ignora o sufixo do dispositivo", async (t) => {
	const result = await status(t, [other, target]);
	assert.equal(result.number, "+5511000000002");
	assert.equal(result.connected, true);
});

test("reconhece um registro encapsulado da Evolution", async (t) => {
	const result = await status(t, { data: [other, { instance: {
		instanceName: "mensageria", owner: "5511000000003@s.whatsapp.net",
	} }] });
	assert.equal(result.number, "+5511000000003");
});

for (const [label, list, state] of [
	["instância ausente", [other]],
	["instância ambígua", [target, target]],
	["contato no histórico", [other, { name: "mensageria", remoteJid: other.ownerJid }]],
	["sessão encerrada", [target], "close"],
	["dados de uma conexão antiga", [{ ...target, connectionStatus: "close" }]],
	["identificador privado", [{ ...target, ownerJid: "5511000000004@lid" }]],
]) {
	test("não mostra telefone indevido: " + label, async (t) => {
		assert.equal((await status(t, list, state)).number, "");
	});
}
