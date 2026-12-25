const REVIEW = Symbol("previous-day-review");
const PATH = "hubsoft_config/previous-day-review";
const LOCK = 2026122501;
const SIX_HOURS = 6 * 60 * 60 * 1000;

function dayAfter(date) {
	const next = new Date(date + "T12:00:00Z");
	next.setUTCDate(next.getUTCDate() + 1);
	return next.toISOString().slice(0, 10);
}

function planReview(state, yesterday, now, profiles) {
	const pending = { ...state.pending };
	let lastDay = state.lastDay;
	let nextReviewAt = state.nextReviewAt;
	// Persist missed dates, not only the last tick: an outage can span midnight.
	if (!lastDay || lastDay < yesterday || now >= nextReviewAt) {
		const first = lastDay && lastDay < yesterday ? dayAfter(lastDay) : yesterday;
		for (let day = first; day <= yesterday; day = dayAfter(day)) {
			pending[day] = { profiles, retryAt: 0 };
		}
		lastDay = yesterday;
		nextReviewAt = now + SIX_HOURS;
	}
	const due = Object.keys(pending)
		.sort((a, b) => a.localeCompare(b))
		.find(day => pending[day].retryAt <= now);
	return { state: { ...state, pending, lastDay, nextReviewAt }, due };
}

async function checkDay({ date, profiles, run, refresh }) {
	const failed = [];
	const counts = {};
	for (const profile of profiles) {
		const result = await run(profile, {
			date, [REVIEW]: true, skipFineFinanceEnrichment: true,
		});
		const summary = result?.result_summary;
		if (summary?.date !== date || !summary.reviewed ||
			!["COMPLETE", "VALID_EMPTY_RESULT"].includes(result.status)) {
			failed.push(profile);
			continue;
		}
		counts[profile] = Number(result.unique_rows);
	}
	if (Object.keys(counts).length) await refresh();
	return { date, failed, counts };
}

async function reviewPreviousDay({ db, documents, yesterday, config, run, refresh, retryMinutes }) {
	const profiles = [];
	if (config.autoMetaEnabled) profiles.push("META_D_MINUS_ONE");
	if (config.autoDailyEnabled || config.autoMetaEnabled) profiles.push("LOJA");
	if (config.autoFinesEnabled) profiles.push("MULTAS");
	if (!profiles.length) return;
	const client = await db.connect();
	let locked = false;
	try {
		const lock = await client.query("select pg_try_advisory_lock($1) acquired", [LOCK]);
		locked = lock.rows[0].acquired;
		if (!locked) return;
		const saved = (await client.query("select data from app_documents where path = $1", [PATH])).rows[0]?.data || {};
		const { state, due } = planReview(saved, yesterday, Date.now(), profiles);
		if (!due) return;
		const save = () => documents.upsertDocument({
			path: PATH, collectionPath: "hubsoft_config", documentId: "previous-day-review",
			parentPath: null, data: state,
		}, { audit: false, broadcast: false, normalized: false });
		const task = state.pending[due];
		task.retryAt = Date.now() + retryMinutes * 60_000;
		await save();
		const result = await checkDay({
			date: due, run, refresh, profiles: task.profiles.filter(p => profiles.includes(p)),
		});
		result.failed.push(...task.profiles.filter(p => !profiles.includes(p)));
		state.lastCheck = { ...result, checkedAt: new Date().toISOString() };
		if (result.failed.length) {
			state.pending[due] = { profiles: result.failed, retryAt: Date.now() + retryMinutes * 60_000 };
		} else {
			delete state.pending[due];
		}
		await save();
		console.info("[hubsoft-review]", state.lastCheck);
	} finally {
		let unlockError;
		try {
			if (locked) await client.query("select pg_advisory_unlock($1)", [LOCK]);
		} catch (error) {
			unlockError = error;
			console.error("[hubsoft-review] Falha ao liberar trava", error.code);
		}
		client.release(unlockError);
	}
}

async function verifySource(db, profile, date, records, afterWrite) {
	const profiles = !afterWrite && profile === "META_D_MINUS_ONE" ? [profile, "META_D0"] : [profile];
	const result = await db.query(
		`select distinct hubsoft_id from hubsoft_sync_records
		 where profile = any($1::text[]) and active
		   and source_date >= ($2::date::timestamp at time zone 'America/Sao_Paulo')
		   and source_date < (($2::date + 1)::timestamp at time zone 'America/Sao_Paulo')`,
		[profiles, date],
	);
	const incoming = new Set(records.map(record => String(record.hubsoft_id)));
	if (result.rows.some(row => !incoming.has(row.hubsoft_id)) ||
		(afterWrite && result.rows.length !== incoming.size)) {
		throw new Error("Identificadores divergentes na revisão de " + profile + " em " + date);
	}
}

module.exports = { REVIEW, reviewPreviousDay, verifySource, planReview, checkDay };
