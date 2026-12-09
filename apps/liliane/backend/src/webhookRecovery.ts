import { config } from "./config.js";
import { decrypt } from "./crypto.js";
import { pool } from "./db.js";

let running = false;

export async function reprocessReviewWebhooks(): Promise<void> {
  if (running || !config.decisionsEnabled) return;
  running = true;
  try {
    const result = await pool.query(
      `select provider_event_id,payload_encrypted
         from webhook_events
        where status in ('REVIEW','FAILED')
          and payload_encrypted is not null
          and attempts < 10
          and coalesce(last_attempt_at,received_at) < now()-interval '1 minute'
        order by received_at
        limit 20`,
    );
    for (const row of result.rows) {
      try {
        const payload = decrypt(row.payload_encrypted);
        await fetch(`http://127.0.0.1:${config.port}/webhooks/evolution/${config.webhookSecret}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        await pool.query(
          "update webhook_events set status='FAILED',reason=$2,last_attempt_at=now() where provider_event_id=$1 and status<>'PROCESSED'",
          [row.provider_event_id, String((error as Error).message || error).slice(0, 300)],
        );
      }
    }
  } finally {
    running = false;
  }
}
