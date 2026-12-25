const { test } = require("node:test");
const assert = require("node:assert/strict");
const { describeFailure } = require("./httpFailure");

test("erro de integração preserva status e correlação sem expor o pedido", () => {
	const secret = "identificador-privado";
	const req = { method: "POST", originalUrl: "/api/" + secret };
	const res = { getHeader: () => "server-id" };
	for (const statusCode of [500,502,503,504,999]) {
		const result = describeFailure(Object.assign(new Error(secret), { statusCode, code:"UPSTREAM_READ_FAILED" }),req,res);
		assert.equal(result.status, statusCode===999 ? 500 : statusCode);
		assert.equal(result.event.requestId, "server-id");
		assert.equal(result.event.reason, "UPSTREAM_READ_FAILED");
		assert.ok(!JSON.stringify(result).includes(secret));
	}
	assert.equal(describeFailure({statusCode:409,message:"Em uso"},req,res).body.error, "Em uso");
});
