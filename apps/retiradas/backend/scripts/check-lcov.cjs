const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

function check(file, root, output, required = []) {
	const seen = new Set();
	let current;
	let hits = 0;
	const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
	const normalized = lines.map((line) => {
		if (line.startsWith("SF:")) {
			assert(!current, "Incomplete LCOV record");
			const src = line.slice(3).replaceAll("\\", "/");
			const resolved = src.startsWith("src/") ? path.resolve(root, src) : path.resolve(src);
			current = path.relative(process.cwd(), resolved).replaceAll("\\", "/");
			assert(current.startsWith(root + "/src/") && fs.statSync(resolved).isFile(), current);
			return "SF:" + current;
		}
		if (line === "end_of_record") current = null;
		if (/^DA:\d+,[1-9]/.test(line)) {
			assert(current, "Missing source file");
			seen.add(current);
			hits++;
		}
		return line;
	});
	assert(!current && hits > 0, "Empty or incomplete coverage: " + file);
	for (const name of required) assert(seen.has(root + "/src/" + name), name);
	fs.writeFileSync(output, normalized.join("\n"));
	console.log(output, seen.size, "files with executed lines");
}

const front = "apps/retiradas/frontend";
check(front + "/coverage-ci/lcov.info", front, "coverage/frontend.info");
for (const suite of ["unit", "pg"]) {
	const file = "coverage/backend-" + suite + ".info";
	check(file, "apps/retiradas/backend/api", file,
		suite === "pg" ? ["auth.js", "app.js", "rolePermissions.js"] : []);
}
