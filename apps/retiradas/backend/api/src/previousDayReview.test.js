const test = require("node:test");
const assert = require("node:assert/strict");
const { planReview, reviewPreviousDay, verifySource } = require("./previousDayReview");

const profiles = ["META_D_MINUS_ONE", "LOJA", "MULTAS"];
const yesterday = "2026-12-31";
const sixHours = 6 * 3600_000;

function fixture() {
	const calls = [];
	let saved;
	const client = {
		query: async sql => sql.includes("select data") ? { rows: [{ data: saved }] } : { rows: [{ acquired: true }] },
		release() {},
	};
	const options = {
		db: { connect: async () => client },
		documents: { upsertDocument: async doc => { saved = structuredClone(doc.data); } },
		yesterday,
		config: { autoMetaEnabled: true, autoDailyEnabled: true, autoFinesEnabled: true },
		retryMinutes: 15,
		run: async (profile, { date }) => {
			calls.push([profile, date]);
			return { status: "COMPLETE", unique_rows: 3, result_summary: { date, reviewed: true } };
		},
		refresh: async () => {},
	};
	return { calls, options, state: () => saved };
}

test("six-hour review only reopens the last closed date when due", () => {
	const initial = planReview({}, yesterday, 1, profiles);
	assert.equal(initial.due, yesterday);
	const saved = { ...initial.state, pending: {} };
	assert.equal(planReview(saved, yesterday, sixHours, profiles).due, undefined);
	assert.equal(planReview(saved, yesterday, sixHours + 1, profiles).due, yesterday);
});

test("a missed date survives a restart, a year change and multiple missed days", () => {
	const saved = planReview({}, yesterday, 1, profiles).state;
	const next = planReview(saved, "2027-01-02", 2, profiles);
	assert.deepEqual(Object.keys(next.state.pending), [yesterday, "2027-01-01", "2027-01-02"]);
	assert.equal(next.due, yesterday);
});

test("retry only failed profiles, without counting an unrelated run as a successful check", async () => {
	const { options, calls, state } = fixture();
	const run = options.run;
	await reviewPreviousDay({
		...options, run: async (profile, args) => {
			const result = await run(profile, args);
			if (profile === "LOJA") result.result_summary.date = "2027-01-01";
			if (profile === "MULTAS") result.status = "FAILED";
			return result;
		},
	});
	assert.deepEqual(state().pending[yesterday].profiles, ["LOJA", "MULTAS"]);
	await reviewPreviousDay(options);
	assert.equal(calls.length, 3);
	state().pending[yesterday].retryAt = 0;
	await reviewPreviousDay(options);
	assert.deepEqual(calls.slice(3), [["LOJA", yesterday], ["MULTAS", yesterday]]);
	assert.deepEqual(state().pending, {});
});

test("an interrupted review retains its pending work before the first request", async () => {
	const { options, state } = fixture();
	await assert.rejects(reviewPreviousDay({ ...options, run: async () => { throw Error("offline"); } }));
	assert.deepEqual(state().pending[yesterday].profiles, profiles);
});

test("empty or replaced IDs never erase known records; additions must persist", async () => {
	const records = [{ hubsoft_id: "101" }, { hubsoft_id: "102" }];
	const db = { query: async () => ({ rows: records.slice(0, 1) }) };
	const verify = (items, after) => verifySource(db, "LOJA", yesterday, items, after);
	await assert.rejects(verify([], false));
	await assert.rejects(verify(records.slice(1), false));
	await verify(records, false);
	await assert.rejects(verify(records, true));
	await verify(records.slice(0, 1), true);
});
