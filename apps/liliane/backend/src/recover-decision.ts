import { hmac, sha256 } from "./crypto.js";
import { pool, transaction } from "./db.js";

const protocol = String(process.argv[2] || "").trim().toUpperCase();
const decision = String(process.argv[3] || "").trim().toUpperCase();
const reason = String(process.argv.slice(4).join(" ") || "").trim();

if (!/^APR-\d{6}$/.test(protocol) || !["APPROVED", "REJECTED", "FOLLOW_UP"].includes(decision) || reason.length < 10) {
  console.error("Uso: node dist/recover-decision.js APR-000001 APPROVED 'Motivo auditável da recuperação'");
  process.exit(2);
}

try {
  const recovered = await transaction(async (client) => {
    const result = await client.query(
      `select r.id,r.protocol,r.status,r.approver_id,a.phone_e164,d.decision previous_decision
         from approval_requests r
         join approvers a on a.id=r.approver_id
         left join approval_decisions d on d.request_id=r.id
        where r.protocol=$1
        for update of r`,
      [protocol],
    );
    const row = result.rows[0];
    if (!row) throw new Error("Solicitação não encontrada.");
    if (row.previous_decision) throw new Error(`Solicitação já possui decisão: ${row.previous_decision}.`);
    const eventId = `manual-recovery:${protocol}:${Date.now()}`;
    const integrity = hmac(`${row.id}|${decision}|${eventId}`);
    await client.query(
      `insert into approval_decisions(request_id,approver_id,decision,voter_identifier_hash,provider_event_id,provider_message_id,integrity_hash)
       values($1,$2,$3,$4,$5,$5,$6)`,
      [row.id, row.approver_id, decision, sha256(row.phone_e164), eventId, integrity],
    );
    await client.query("update approval_requests set status=$2,decided_at=now(),updated_at=now() where id=$1", [row.id, decision]);
    await client.query(
      "insert into approval_events(request_id,event_type,actor_type,metadata) values($1,'DECISION_RECOVERED','SYSTEM',$2)",
      [row.id, { from: row.status, to: decision, reason, evidence: "Confirmação administrativa após falha de captura da Evolution" }],
    );
    return { protocol: row.protocol, previousStatus: row.status, decision };
  });
  console.log(JSON.stringify({ ok: true, ...recovered }));
} finally {
  await pool.end();
}
