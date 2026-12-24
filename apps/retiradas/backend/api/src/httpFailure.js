const publicMessages = {
	502: "Resposta inválida do serviço externo.",
	503: "Serviço temporariamente indisponível.",
	504: "Tempo esgotado na consulta externa.",
};

function describeFailure(error, req, res) {
	const code = Number(error.statusCode);
	const status = Number.isInteger(code) && code >= 400 && code < 600 ? code : 500;
	const message = status < 500 ? error.message : publicMessages[status] || "Erro interno.";
	const requestId = res.getHeader("X-Request-Id");
	const frame = String(error.stack || "").match(/(?:^|[\\/])([\w.-]+\.js:\d+:\d+)\)?$/m);
	const reason = String(error.code || error.cause?.code || "");
	const event = {
		requestId, method: req.method, status,
		reason: /^[A-Z][A-Z_0-9]{1,49}$/.test(reason) || /^\d{5}$/.test(reason) ? reason : "UNCLASSIFIED",
		frame: frame?.[1],
	};
	return { status, body: { error: message }, event };
}

module.exports = { describeFailure };
