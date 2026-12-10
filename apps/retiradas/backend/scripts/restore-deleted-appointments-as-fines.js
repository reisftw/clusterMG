const db = require("../api/src/db");
const repository = require("../api/src/agendamentosRepository");
const workflow = require("../api/src/agendamentos/agendamentoWorkflow");

function argument(name, fallback = "") {
	const index = process.argv.indexOf(`--${name}`);
	return index >= 0 ? String(process.argv[index + 1] || fallback) : fallback;
}

async function main() {
	const date = argument("date", new Intl.DateTimeFormat("en-CA", {
		timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
	}).format(new Date()));
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Use --date no formato AAAA-MM-DD.");
	const apply = process.argv.includes("--apply");
	const result = await db.query(
		`select distinct on (record_id) record_id,before_data,created_at,user_id,user_name,user_email
		   from audit_logs
		  where module='agendamentos' and entity='agendamentos' and action='delete'
		    and created_at >= ($1::date::timestamp at time zone 'America/Sao_Paulo')
		    and created_at < (($1::date + 1)::timestamp at time zone 'America/Sao_Paulo')
		  order by record_id,created_at desc`,
		[date],
	);
	const summary = { date, found: result.rows.length, restored: 0, existing: 0, invalid: 0, apply };
	for (const row of result.rows) {
		const snapshot = row.before_data && typeof row.before_data === "object" ? row.before_data : null;
		const id = String(row.record_id || snapshot?.id || "").trim();
		if (!id || !snapshot) { summary.invalid += 1; continue; }
		if (await repository.getAppointment(id)) { summary.existing += 1; continue; }
		if (!apply) continue;
		const restored = await repository.createAppointment({
			...snapshot,
			id,
			status: workflow.STATUS.RECONTACT,
			observacao: [snapshot.observacao, `Restaurado em ${new Date().toISOString()} após exclusão em ${date}.`].filter(Boolean).join("\n"),
			atualizado_em: new Date().toISOString(),
		}, { id });
		await workflow.transition(restored.id || id, {
			status: workflow.STATUS.FINE,
			reason: "Agendamento excluído recuperado administrativamente e encerrado como multa.",
			source: "recuperacao_exclusoes",
			data: { deletedAt: row.created_at, deletedBy: row.user_name || row.user_email || "" },
		}, {
			uid: row.user_id || row.user_email || "system:restore-deleted-fines",
			nome: row.user_name || row.user_email || "Recuperação administrativa",
		});
		summary.restored += 1;
	}
	console.log(JSON.stringify(summary, null, 2));
}

main().then(() => db.closePool()).catch(async (error) => {
	console.error(error);
	await db.closePool().catch(() => {});
	process.exitCode = 1;
});
