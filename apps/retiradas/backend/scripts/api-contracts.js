// Offline Express 4 contract inventory. Run only in a dedicated Node process.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");

// Include middleware factories, closures, policy helpers and registered handlers,
// even when Express assigns identical names. Normalize Windows checkout EOLs.
function sourceDigest() {
	const cwd = path.resolve(__dirname, "..");
	const files = execFileSync("git", ["ls-files", "-z", "--", "api/src", "package-lock.json"], {
		cwd, encoding: "utf8",
	}).split("\0").filter(file => /\.(?:[cm]?js|json|ts)$/.test(file)).sort();
	assert(files.includes("api/src/app.js") && files.includes("api/src/rolePermissions.js"));
	const digest = crypto.createHash("sha256");
	for (const file of files) {
		const content = fs.readFileSync(path.join(cwd, file), "utf8").replace(/\r\n/g, "\n");
		digest.update(JSON.stringify([file, content]));
	}
	return digest.digest("hex");
}

function collect() {
	const express = require("express");
	const mounts = new WeakMap();
	const original = express.Router.use;
	express.Router.use = function (...args) {
		const start = this.stack.length;
		const result = original.apply(this, args);
		const first = args[0];
		const mount =
			typeof first === "string" || (Array.isArray(first) && typeof first[0] === "string")
				? first
				: "/";
		assert(!(first instanceof RegExp), "Review regexp mount");
		for (const layer of this.stack.slice(start)) mounts.set(layer, mount);
		return result;
	};
	const contracts = new Map();
	function join(base, part) {
		assert.equal(typeof part, "string");
		return (base + "/" + part).replace(/\/+/g, "/").replace(/\/$/, "") || "/";
	}
	function visit(router, base = "") {
		for (const layer of router.stack) {
			if (layer.route) {
				for (const part of [layer.route.path].flat()) {
					const url = join(base, part);
					for (const method of Object.keys(layer.route.methods)) {
						const key = method.toUpperCase() + " " + url;
						const handlers = layer.route.stack.filter(
							(s) => !s.method || s.method === method,
						);
						const chain = handlers.map((s) => s.name || "<anonymous>");
						if (!contracts.has(key)) contracts.set(key, []);
						contracts.get(key).push(chain);
					}
				}
			} else if (layer.handle.stack) {
				assert(mounts.has(layer), "Untracked router mount");
				for (const part of [mounts.get(layer)].flat())
					visit(layer.handle, join(base, part));
			}
		}
	}
	const app = require("../api/src/app").createApp({ backgroundJobs: false });
	visit(app._router);
	assert(contracts.has("POST /api/notifications/read"));
	assert(contracts.has("GET /api/auth/me"));
	return Object.fromEntries(
		[...contracts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
	);
}

function run() {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "revo-contracts-"));
	try {
		process.env.DATABASE_URL = "postgres://localhost/unused";
		process.env.APP_AUTH_SECRET = crypto.randomBytes(32).toString("hex");
		process.env.UPLOADS_DIR = tmp;
		process.env.NODE_ENV = "test";
		process.env.RECEIPT_SYNC_DISABLED = "true";
		require("node:net").Socket.prototype.connect = function () {
			throw new Error("Network unavailable during contract collection");
		};
		const routes = collect();
		const keys = Object.keys(routes);
		const urls = new Set(keys.map((key) => key.split(" ")[1]));
		const implicit = {
			head: keys.filter(
				(key) => key.startsWith("GET ") && !routes["HEAD " + key.slice(4)],
			).length,
			options: [...urls].filter((url) => !routes["OPTIONS " + url]).length,
		};
		const filename = path.join(__dirname, "api-classification.json");
		const hash = (keys) =>
			crypto.createHash("sha256").update(JSON.stringify(keys)).digest("hex");
		console.log(
			JSON.stringify({
				declared: keys.length,
				paths: urls.size,
				implicit,
				hash: hash(keys),
			}),
		);
		const policies = JSON.parse(fs.readFileSync(filename, "utf8"));
		const sources = sourceDigest();
		console.log("API source revision:", sources);
		assert.equal(sources, policies.sourceDigest, "Review API implementation changes");
		if (process.argv[2] === "--report") {
			const dir = fs.mkdtempSync(path.resolve(process.argv[3], "revo-api-"));
			const classification = Object.fromEntries(
				keys.map((key) => [key, policies.reviewed[key] || null]),
			);
			fs.writeFileSync(
				path.join(dir, "contracts.json"),
				JSON.stringify({ implicit, routes, classification }, null, 2),
			);
			fs.writeFileSync(
				path.join(dir, "contracts.md"),
				[
					"# REVO | Contratos HTTP declarados",
					"Registro local em modo teste. Sem certificação de autorização ou persistência.",
					"Cadeias locais não incluem controles herdados. HEAD e OPTIONS automáticos não são declarações.",
					...keys.map(
						(key) =>
							"- " +
							key +
							" [" +
							(classification[key]?.access || "pendente") +
							"] : " +
							routes[key].map((chain) => chain.join(", ")).join("; "),
					),
				].join("\n"),
			);
			console.log(dir);
		}
		{
			const legacy = keys.filter((key) => !Object.hasOwn(policies.reviewed, key));
			assert.equal(hash(legacy), policies.baseline, "Unclassified API change");
			for (const [key, policy] of Object.entries(policies.reviewed)) {
				assert(routes[key], "Missing reviewed contract");
				assert(
					["public", "authenticated", "administrative", "internal", "webhook"].includes(policy.access),
				);
				for (const field of ["scope", "permission", "input", "output", "evidence"]) {
					assert(typeof policy[field] === "string" && policy[field].trim());
				}
				assert.deepEqual(routes[key], policy.handlers);
				for (const field of ["risk", "personalData", "writes", "effects", "impact", "inherited", "test"]) {
					assert(typeof policy[field] === "string" && policy[field].trim(), field);
				}
				assert(["critical", "high", "medium", "low"].includes(policy.risk));
				assert.equal(policy.evidence, "api/src/notifications/ownership.integration.test.js");
				const suite = fs.readFileSync(path.resolve(__dirname, "..", policy.evidence), "utf8");
				assert(suite.includes(policy.test), "Missing linked integration test");
			}
		}
	} finally {
		fs.rmSync(tmp, { recursive: true });
	}
}
try {
	run();
	process.exit(0);
} catch (error) {
	console.error(error.message);
	process.exit(1);
}
