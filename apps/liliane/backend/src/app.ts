import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import PDFDocument from "pdfkit";
import argon2 from "argon2";
import { changePassword, confirmMfa, login, logout, requireAuth, requireCsrf, requirePasswordChanged, requireRole, resetPasswordWithTotp, startMfa } from "./auth.js";
import { config } from "./config.js";
import { encrypt, hmac, sha256 } from "./crypto.js";
import { pool, transaction } from "./db.js";
import { evolution, providerMessageId } from "./evolution.js";

const asyncRoute = (handler: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => handler(req, res).catch(next);
const clean = (value: unknown, max = 8000) => String(value || "").trim().slice(0, max);
const phone = (value: unknown): string => {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length >= 10 && digits.length <= 11) digits = `55${digits}`;
  if (digits.length < 8 || digits.length > 15) throw Object.assign(new Error("Número de WhatsApp inválido."), { status: 422 });
  return `+${digits}`;
};
const money = (cents: number | null) => cents === null ? null : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const dateTime = (value: string | Date | null) => value ? new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "Não informado";
const exactCents = (amountCents: unknown, legacyAmount: unknown): number | null => {
  if (amountCents !== undefined && amountCents !== null && amountCents !== "") {
    const cents = Number(amountCents); return Number.isSafeInteger(cents) ? cents : null;
  }
  const match = String(legacyAmount ?? "").trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const cents = BigInt(match[1]!) * 100n + BigInt((match[2] || "").padEnd(2, "0"));
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
};
const providerEventId = (body: Record<string, unknown>): string => clean(body.id || (body.data as Record<string, unknown> | undefined)?.id || body.eventId || sha256(JSON.stringify(body)), 240);
const instanceOf = (body: Record<string, unknown>): string => clean(body.instance || (body.data as Record<string, unknown> | undefined)?.instance, 120);
const eventTypeOf = (body: Record<string, unknown>): string => clean(body.event || body.type, 120).toLowerCase();
const dataRecords = (body: Record<string, unknown>): Record<string, unknown>[] => {
  const data = body.data;
  const records = Array.isArray(data) ? data : data && typeof data === "object" ? [data] : [];
  return records.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object");
};
const messageKeyId = (body: Record<string, unknown>): string => {
  for (const data of dataRecords(body)) {
    const key = (data.key || {}) as Record<string, unknown>;
    const update = (data.update || {}) as Record<string, unknown>;
    const updateKey = (update.key || {}) as Record<string, unknown>;
    const id = clean(key.id || updateKey.id, 240);
    if (id) return id;
  }
  return "";
};
const param = (value: string | string[] | undefined): string => Array.isArray(value) ? value[0] || "" : value || "";
const voteIdentity = (value: unknown): string => clean(value, 240).split("@")[0]!.split(":")[0]!.replace(/\D/g, "");
const voteIdentityAliases = (value: unknown): Set<string> => {
  const digits = voteIdentity(value);
  const aliases = new Set<string>(digits ? [digits] : []);
  if (digits.startsWith("55") && digits.length === 13 && digits[4] === "9") aliases.add(`${digits.slice(0, 4)}${digits.slice(5)}`);
  if (digits.startsWith("55") && digits.length === 12) aliases.add(`${digits.slice(0, 4)}9${digits.slice(4)}`);
  return aliases;
};
export const sameVoteIdentity = (left: unknown, right: unknown): boolean => {
  const rightAliases = voteIdentityAliases(right);
  return [...voteIdentityAliases(left)].some((identity) => rightAliases.has(identity));
};
const requestScope = (req: Request, alias = "r"): { sql: string; values: unknown[] } => req.authUser?.role === "ADMIN" ? { sql: "1=1", values: [] } : { sql: `${alias}.requester_id=$1`, values: [req.authUser!.id] };
const pollOptions = ["✅ Aprovar", "❌ Reprovar", "🔎 Acompanhar tratativa"];
const pollOptionName = (value: unknown): string => {
  if (typeof value === "string") return value;
  const object = value as { name?: unknown; type?: unknown; data?: unknown } | undefined;
  if (object?.name) return clean(object.name, 120);
  const bytes = Array.isArray(value) ? value : object?.type === "Buffer" && Array.isArray(object.data) ? object.data : null;
  if (!bytes) return "";
  const selectedHash = Buffer.from(bytes).toString("hex");
  return pollOptions.find((option) => crypto.createHash("sha256").update(option).digest("hex") === selectedHash) || "";
};

function parseVoteRecord(data: Record<string, unknown>): { pollId: string; voter: string; selected: string } {
  const key = (data.key || {}) as Record<string, unknown>;
  const message = (data.message || {}) as Record<string, unknown>;
  const envelope = (data.update || {}) as Record<string, unknown>;
  const envelopeMessage = (envelope.message || {}) as Record<string, unknown>;
  const pollUpdate = (message.pollUpdateMessage || envelopeMessage.pollUpdateMessage || data.pollUpdateMessage || envelope.pollUpdateMessage || {}) as Record<string, unknown>;
  const creationKey = (pollUpdate.pollCreationMessageKey || {}) as Record<string, unknown>;
  const vote = (pollUpdate.vote || {}) as Record<string, unknown>;
  const directSelectedOptions = Array.isArray(vote.selectedOptions) ? vote.selectedOptions : [];
  const pollUpdates = (Array.isArray(data.pollUpdates) ? data.pollUpdates : Array.isArray(envelope.pollUpdates) ? envelope.pollUpdates : []) as Record<string, unknown>[];
  const selectedUpdate = pollUpdates.find((item) => Array.isArray(item.voters) && item.voters.length > 0)
    || pollUpdates.find((item) => item.vote || item.selectedOption || item.optionName)
    || pollUpdates[0]
    || {};
  const voters = Array.isArray(selectedUpdate.voters) ? selectedUpdate.voters : [];
  const updateVote = (selectedUpdate.vote || {}) as Record<string, unknown>;
  const selectedOptions = Array.isArray(updateVote.selectedOptions) ? updateVote.selectedOptions : [];
  const selectedOption = selectedOptions[0];
  const selectedOptionName = pollOptionName(selectedOption);
  const pollKey = (selectedUpdate.pollUpdateMessageKey || selectedUpdate.pollCreationMessageKey || selectedUpdate.key || {}) as Record<string, unknown>;
  return {
    pollId: clean(data.pollId || data.messageId || envelope.pollId || envelope.messageId || creationKey.id || pollKey.id || key.id, 240),
    voter: clean(data.voter || envelope.voter || data.remoteJidAlt || data.remoteJid || data.participant || key.participant || key.remoteJidAlt || key.remoteJid || voters[0], 240),
    selected: clean(data.selectedOption || data.optionName || (typeof data.vote === "string" ? data.vote : "") || vote.name || pollOptionName(directSelectedOptions[0]) || selectedOptionName || selectedUpdate.name || selectedUpdate.optionName, 120).toLowerCase(),
  };
}

export function parseVoteEvent(body: Record<string, unknown>): { pollId: string; voter: string; selected: string } {
  const records = dataRecords(body);
  let fallback = { pollId: "", voter: "", selected: "" };
  for (const record of records) {
    const parsed = parseVoteRecord(record);
    if (!fallback.pollId && (parsed.pollId || parsed.voter || parsed.selected)) fallback = parsed;
    if (parsed.pollId && parsed.voter && decisionFromSelected(parsed.selected)) return parsed;
  }
  return fallback;
}

async function resolvedVoteEvent(body: Record<string, unknown>): Promise<{ pollId: string; voter: string; selected: string }> {
  let parsed = parseVoteEvent(body);
  if (parsed.pollId && parsed.voter && decisionFromSelected(parsed.selected)) return parsed;
  const keyId = messageKeyId(body);
  if (!keyId) return parsed;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 150));
    const stored = await evolution.findMessage(keyId).catch(() => null);
    if (!stored) continue;
    parsed = parseVoteEvent({ data: stored });
    if (parsed.pollId && parsed.voter && decisionFromSelected(parsed.selected)) return parsed;
  }
  return parsed;
}

export function decisionFromSelected(selected: string): "APPROVED" | "REJECTED" | "FOLLOW_UP" | null {
  if (/acompanhar tratativa/u.test(selected)) return "FOLLOW_UP";
  if (/\breprovar\b/u.test(selected)) return "REJECTED";
  if (/\baprovar\b/u.test(selected)) return "APPROVED";
  return null;
}

export const decisionFromSelection = decisionFromSelected;

export function decisionEvent(previous: string | null, current: string): { type: string; metadata: Record<string, string> } {
  return previous
    ? { type: "DECISION_CHANGED", metadata: { from: previous, to: current } }
    : { type: current, metadata: {} };
}

export function parseTextDecision(body: Record<string, unknown>): { protocol: string; voter: string; decision: "APPROVED" | "REJECTED" | "FOLLOW_UP" } | null {
  const data = dataRecords(body)[0] || {};
  const key = (data.key || {}) as Record<string, unknown>;
  const message = (data.message || {}) as Record<string, unknown>;
  const extended = (message.extendedTextMessage || {}) as Record<string, unknown>;
  const text = clean(message.conversation || extended.text || data.text, 500);
  const protocol = text.match(/\bAPR-\d{6}\b/i)?.[0]?.toUpperCase() || "";
  const decision = decisionFromSelected(text.toLowerCase());
  const voter = clean(data.remoteJid || data.participant || key.participant || key.remoteJid, 240);
  return protocol && voter && decision ? { protocol, voter, decision } : null;
}

async function audit(userId: string | null, action: string, entity: string, entityId: string | null, req: Request, metadata: Record<string, unknown> = {}): Promise<void> {
  await pool.query("insert into audit_logs(user_id,action,entity_type,entity_id,ip_hash,metadata) values($1,$2,$3,$4,$5,$6)", [userId, action, entity, entityId, sha256(req.ip || ""), metadata]);
}

async function selectedApprover(client: { query: typeof pool.query }): Promise<{ id: string; full_name: string; phone_e164: string; primary_id: string }> {
  const result = await client.query(
    `select coalesce(s.id,p.id) id,coalesce(s.full_name,p.full_name) full_name,coalesce(s.phone_e164,p.phone_e164) phone_e164,p.id primary_id
       from approvers p left join lateral (
         select a.id,a.full_name,a.phone_e164 from approver_substitutions x join approvers a on a.id=x.substitute_approver_id
          where x.primary_approver_id=p.id and x.active and now() between x.starts_at and x.ends_at and a.active order by x.starts_at desc limit 1
       ) s on true where p.kind='PRIMARY' and p.active and p.identity_confirmed_at is not null order by p.created_at limit 1`,
  );
  if (!result.rows[0]) throw Object.assign(new Error("Nenhum aprovador confirmado está disponível."), { status: 422 });
  return result.rows[0];
}

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: "256kb" }));
  app.use((req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });

  app.get("/health", asyncRoute(async (_req, res) => {
    await pool.query("select 1");
    res.json({ ok: true, service: "aprovacoes-lili", decisionsEnabled: config.decisionsEnabled });
  }));
  app.post("/auth/login", rateLimit({ windowMs: 15 * 60_000, limit: 10 }), asyncRoute(login));
  app.post("/auth/mfa/setup", rateLimit({ windowMs: 15 * 60_000, limit: 10 }), asyncRoute(startMfa));
  app.post("/auth/mfa/confirm", rateLimit({ windowMs: 15 * 60_000, limit: 10 }), asyncRoute(confirmMfa));
  app.post("/auth/password/reset", rateLimit({ windowMs: 15 * 60_000, limit: 5 }), asyncRoute(resetPasswordWithTotp));
  app.post("/auth/logout", asyncRoute(logout));
  app.get("/auth/me", requireAuth, (req, res) => res.json({ user: req.authUser }));
  app.use((req, res, next) => req.path.startsWith("/webhooks/") ? next() : requireAuth(req, res, next));
  app.use((req, res, next) => req.path.startsWith("/webhooks/") ? next() : requireCsrf(req, res, next));
  app.post("/auth/password", asyncRoute(changePassword));
  app.use((req, res, next) => req.path.startsWith("/webhooks/") ? next() : requirePasswordChanged(req, res, next));

  app.get("/dashboard", asyncRoute(async (req, res) => {
    await pool.query(`update approval_requests r set status='EXPIRED',updated_at=now()
      where r.status='PENDING' and r.deadline_at<now()
        and not exists (
          select 1 from approval_messages m join webhook_events w on w.poll_id=m.provider_poll_id
           where m.request_id=r.id and w.received_at<=r.deadline_at and w.status in ('RECEIVED','REVIEW','FAILED')
        )`);
    const scope = requestScope(req);
    const [counts, recent] = await Promise.all([
      pool.query(`select status,count(*)::int total from approval_requests r where ${scope.sql} group by status`, scope.values),
      pool.query(`select id,protocol,subject,status,priority,deadline_at,created_at from approval_requests r where ${scope.sql} order by created_at desc limit 12`, scope.values),
    ]);
    const stats = Object.fromEntries(counts.rows.map((row) => [row.status, row.total]));
    res.json({ stats, recent: recent.rows });
  }));

  app.get("/request-options", asyncRoute(async (_req, res) => {
    const categories = await pool.query("select distinct category from approval_requests where nullif(trim(category),'') is not null order by category");
    res.json({ categories: categories.rows.map((row) => row.category) });
  }));

  app.get("/requests", asyncRoute(async (req, res) => {
    const page = Math.max(Number(req.query.page || 1), 1); const limit = Math.min(Math.max(Number(req.query.limit || 25), 1), 100);
    const status = clean(req.query.status, 30); const search = clean(req.query.search, 180);
    const scope = requestScope(req); const values: unknown[] = [...scope.values]; const clauses = [scope.sql];
    if (status) { values.push(status); clauses.push(`r.status=$${values.length}`); }
    if (search) { values.push(`%${search}%`); clauses.push(`(r.protocol ilike $${values.length} or r.subject ilike $${values.length})`); }
    const where = clauses.join(" and ");
    const count = await pool.query(`select count(*)::int total from approval_requests r where ${where}`, values);
    values.push(limit, (page - 1) * limit);
    const rows = await pool.query(`select r.*,u.display_name requester_name,a.full_name approver_name from approval_requests r join users u on u.id=r.requester_id join approvers a on a.id=r.approver_id where ${where} order by r.created_at desc limit $${values.length - 1} offset $${values.length}`, values);
    res.json({ items: rows.rows, pagination: { page, limit, total: count.rows[0].total } });
  }));

  app.get("/requests/:id", asyncRoute(async (req, res) => {
    const scope = requestScope(req); const request = await pool.query(`select r.*,u.display_name requester_name,a.full_name approver_name from approval_requests r join users u on u.id=r.requester_id join approvers a on a.id=r.approver_id where r.id=$${scope.values.length + 1} and ${scope.sql}`, [...scope.values, param(req.params.id)]);
    if (!request.rows[0]) { res.status(404).json({ error: "Solicitação não encontrada." }); return; }
    const events = await pool.query("select event_type,actor_type,metadata,created_at from approval_events where request_id=$1 order by created_at", [req.params.id]);
    res.json({ request: request.rows[0], events: events.rows });
  }));

  app.post("/requests", requireRole("OPERATOR"), asyncRoute(async (req, res) => {
    const subject = clean(req.body?.subject, 180); const description = clean(req.body?.description); const key = clean(req.get("idempotency-key"), 180);
    if (subject.length < 3 || description.length < 3 || !key) { res.status(422).json({ error: "Assunto, descrição e chave de idempotência são obrigatórios." }); return; }
    const amountProvided = ![undefined, null, ""].includes(req.body?.amountCents) || ![undefined, null, ""].includes(req.body?.amount);
    const amountCents = exactCents(req.body?.amountCents, req.body?.amount);
    if (amountProvided && (amountCents === null || amountCents <= 0)) { res.status(422).json({ error: "Quando informado, o valor deve ser maior que zero." }); return; }
    const deadlineAt = req.body?.deadlineAt ? new Date(req.body.deadlineAt) : null;
    if (deadlineAt && (Number.isNaN(deadlineAt.getTime()) || deadlineAt <= new Date())) { res.status(422).json({ error: "O prazo deve ser uma data futura." }); return; }
    const record = await transaction(async (client) => {
      const duplicate = await client.query("select * from approval_requests where requester_id=$1 and idempotency_key=$2", [req.authUser!.id, key]);
      if (duplicate.rows[0]) return duplicate.rows[0];
      const approver = await selectedApprover(client as never);
      const sequence = await client.query("select nextval('approval_protocol_seq') value");
      const protocol = `APR-${String(sequence.rows[0].value).padStart(6, "0")}`;
      const inserted = await client.query(
        `insert into approval_requests(protocol,subject,description,amount_cents,category,priority,deadline_at,notes,requester_id,approver_id,primary_approver_id,idempotency_key)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
        [protocol, subject, description, amountCents, clean(req.body?.category, 120) || null, req.body?.priority === "URGENT" ? "URGENT" : "NORMAL", deadlineAt, clean(req.body?.notes) || null, req.authUser!.id, approver.id, approver.primary_id, key],
      );
      await client.query("insert into approval_events(request_id,event_type,actor_type,actor_id,metadata) values($1,'CREATED','USER',$2,$3)", [inserted.rows[0].id, req.authUser!.id, { approver: approver.full_name }]);
      await client.query("insert into approval_messages(request_id,kind,recipient_snapshot) values($1,'POLL',$2)", [inserted.rows[0].id, approver.phone_e164]);
      return inserted.rows[0];
    });
    await audit(req.authUser!.id, "CREATE", "approval_request", record.id, req, { protocol: record.protocol });
    res.status(201).json(record);
  }));

  app.post("/requests/:id/send", requireRole("OPERATOR"), asyncRoute(async (req, res) => {
    const result = await transaction(async (client) => {
      const scope = requestScope(req);
      const selected = await client.query(`select r.*,a.full_name approver_name,m.recipient_snapshot phone_e164 from approval_requests r join approvers a on a.id=r.approver_id join approval_messages m on m.request_id=r.id and m.kind='POLL' where r.id=$${scope.values.length + 1} and ${scope.sql} for update`, [...scope.values, param(req.params.id)]);
      const row = selected.rows[0]; if (!row || row.status !== "PENDING") throw Object.assign(new Error("Solicitação não está pendente."), { status: 409 });
      const message = `*${row.subject}*\n${row.description}\n\n*Protocolo:* ${row.protocol}${row.amount_cents === null ? "" : `\n*Valor:* ${money(Number(row.amount_cents))}`}\n*Solicitante:* ${req.authUser!.displayName}${row.deadline_at ? `\n*Prazo:* ${dateTime(row.deadline_at)}` : ""}`;
      if (message.length > 900) await evolution.sendText(row.phone_e164, message);
      const sent = await evolution.sendPoll(row.phone_e164, message.length > 900 ? `${row.protocol} — Selecione a decisão` : `${message}\n\nSelecione a decisão.`);
      const messageId = providerMessageId(sent);
      await client.query("update approval_messages set status='SENT',provider_message_id=$2,provider_poll_id=$2,attempts=attempts+1,sent_at=now() where request_id=$1 and kind='POLL'", [row.id, messageId]);
      await client.query("insert into approval_events(request_id,event_type,actor_type,actor_id,metadata) values($1,'SENT','SYSTEM',null,$2)", [row.id, { messageId }]);
      return { protocol: row.protocol, messageId };
    });
    res.json(result);
  }));

  app.post("/requests/:id/cancel", requireRole("OPERATOR"), asyncRoute(async (req, res) => {
    const scope = requestScope(req, "approval_requests");
    const result = await pool.query(`update approval_requests set status='CANCELLED',cancelled_at=now(),updated_at=now() where id=$${scope.values.length + 1} and ${scope.sql} and status in ('PENDING','SEND_FAILED') returning id,protocol`, [...scope.values, param(req.params.id)]);
    if (!result.rows[0]) { res.status(409).json({ error: "Solicitação não pode ser cancelada." }); return; }
    await audit(req.authUser!.id, "CANCEL", "approval_request", param(req.params.id), req);
    res.json(result.rows[0]);
  }));

  app.delete("/requests/:id", requireRole("OPERATOR"), asyncRoute(async (req, res) => {
    const deleted = await transaction(async (client) => {
      const scope = requestScope(req, "r");
      const found = await client.query(`select r.id,r.protocol from approval_requests r where r.id=$${scope.values.length + 1} and ${scope.sql} for update`, [...scope.values, param(req.params.id)]);
      if (!found.rows[0]) throw Object.assign(new Error("Solicitação não encontrada."), { status: 404 });
      await client.query("update approval_requests set replaces_request_id=null where replaces_request_id=$1", [found.rows[0].id]);
      await client.query("delete from approval_decisions where request_id=$1", [found.rows[0].id]);
      await client.query("delete from approval_requests where id=$1", [found.rows[0].id]);
      return found.rows[0];
    });
    await audit(req.authUser!.id, "DELETE", "approval_request", deleted.id, req, { protocol: deleted.protocol });
    res.json({ ok: true });
  }));

  app.get("/approvers", requireRole("ADMIN"), asyncRoute(async (_req, res) => { res.json((await pool.query("select * from approvers order by full_name")).rows); }));
  app.post("/approvers", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const fullName = clean(req.body?.fullName, 180); const internalId = clean(req.body?.internalId, 100);
    if (!fullName || !internalId) { res.status(422).json({ error: "Nome e identificação interna são obrigatórios." }); return; }
    const result = await pool.query("insert into approvers(full_name,internal_id,phone_e164,kind,active,identity_confirmed_at,created_by) values($1,$2,$3,$4,true,$5,$6) returning *", [fullName, internalId, phone(req.body?.phone), req.body?.kind === "SUBSTITUTE" ? "SUBSTITUTE" : "PRIMARY", req.body?.identityConfirmed ? new Date() : null, req.authUser!.id]);
    await audit(req.authUser!.id, "CREATE", "approver", result.rows[0].id, req); res.status(201).json(result.rows[0]);
  }));
  app.patch("/approvers/:id", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const result = await pool.query("update approvers set full_name=coalesce(nullif($2,''),full_name),internal_id=coalesce(nullif($3,''),internal_id),phone_e164=coalesce($4,phone_e164),kind=coalesce($5,kind),active=coalesce($6,active),identity_confirmed_at=case when $7::boolean then coalesce(identity_confirmed_at,now()) else identity_confirmed_at end,updated_at=now() where id=$1 returning *", [param(req.params.id), clean(req.body?.fullName, 180), clean(req.body?.internalId, 100), req.body?.phone ? phone(req.body.phone) : null, ["PRIMARY", "SUBSTITUTE"].includes(req.body?.kind) ? req.body.kind : null, typeof req.body?.active === "boolean" ? req.body.active : null, Boolean(req.body?.identityConfirmed)]);
    if (!result.rows[0]) { res.status(404).json({ error: "Aprovador não encontrado." }); return; }
    await audit(req.authUser!.id, "UPDATE", "approver", param(req.params.id), req); res.json(result.rows[0]);
  }));
  app.delete("/approvers/:id", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const result = await pool.query("update approvers set active=false,updated_at=now() where id=$1 and active=true returning id", [param(req.params.id)]);
    if (!result.rows[0]) { res.status(404).json({ error: "Aprovador não encontrado ou já excluído." }); return; }
    await pool.query("update approver_substitutions set active=false where (primary_approver_id=$1 or substitute_approver_id=$1) and active=true", [param(req.params.id)]);
    await audit(req.authUser!.id, "DELETE", "approver", param(req.params.id), req); res.json({ ok: true });
  }));
  app.get("/substitutions", requireRole("ADMIN"), asyncRoute(async (_req, res) => { res.json((await pool.query("select s.*,p.full_name primary_name,a.full_name substitute_name from approver_substitutions s join approvers p on p.id=s.primary_approver_id join approvers a on a.id=s.substitute_approver_id order by s.created_at desc")).rows); }));
  app.post("/substitutions", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const result = await pool.query("insert into approver_substitutions(primary_approver_id,substitute_approver_id,starts_at,ends_at,reason,created_by) values($1,$2,$3,$4,$5,$6) returning *", [req.body?.primaryApproverId, req.body?.substituteApproverId, req.body?.startsAt, req.body?.endsAt, clean(req.body?.reason, 1000), req.authUser!.id]);
    await audit(req.authUser!.id, "CREATE", "approver_substitution", result.rows[0].id, req); res.status(201).json(result.rows[0]);
  }));
  app.patch("/substitutions/:id", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const result = await pool.query("update approver_substitutions set active=$2 where id=$1 returning *", [param(req.params.id), Boolean(req.body?.active)]);
    if (!result.rows[0]) { res.status(404).json({ error: "Substituição não encontrada." }); return; }
    await audit(req.authUser!.id, "UPDATE", "approver_substitution", param(req.params.id), req); res.json(result.rows[0]);
  }));

  app.get("/users", requireRole("ADMIN"), asyncRoute(async (_req, res) => { res.json((await pool.query("select id,username,display_name,role,permissions,active,totp_enabled,must_change_password,created_at from users order by display_name")).rows); }));
  app.post("/users", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const password = String(req.body?.temporaryPassword || ""); if (!password) { res.status(422).json({ error: "Informe a senha provisória." }); return; }
    const result = await pool.query("insert into users(username,display_name,password_hash,role,permissions) values($1,$2,$3,$4,$5) returning id,username,display_name,role,active", [clean(req.body?.username, 80).toLowerCase(), clean(req.body?.displayName, 180), await argon2.hash(password, { type: argon2.argon2id }), req.body?.role === "ADMIN" ? "ADMIN" : "OPERATOR", Array.isArray(req.body?.permissions) ? req.body.permissions : []]);
    await audit(req.authUser!.id, "CREATE", "user", result.rows[0].id, req); res.status(201).json(result.rows[0]);
  }));
  app.patch("/users/:id", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const result = await pool.query("update users set display_name=coalesce(nullif($2,''),display_name),role=coalesce($3,role),active=coalesce($4,active),updated_at=now() where id=$1 returning id,username,display_name,role,active,totp_enabled", [param(req.params.id), clean(req.body?.displayName, 180), ["ADMIN", "OPERATOR"].includes(req.body?.role) ? req.body.role : null, typeof req.body?.active === "boolean" ? req.body.active : null]);
    if (!result.rows[0]) { res.status(404).json({ error: "Usuário não encontrado." }); return; }
    await audit(req.authUser!.id, "UPDATE", "user", param(req.params.id), req); res.json(result.rows[0]);
  }));
  app.post("/users/:id/reset-mfa", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    await pool.query("update users set totp_enabled=false,totp_secret_encrypted=null,updated_at=now() where id=$1", [param(req.params.id)]);
    await pool.query("update user_sessions set revoked_at=now() where user_id=$1", [param(req.params.id)]);
    await audit(req.authUser!.id, "RESET_MFA", "user", param(req.params.id), req); res.json({ ok: true });
  }));
  app.post("/users/:id/reset-password", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    const password = String(req.body?.temporaryPassword || "");
    if (!password) { res.status(422).json({ error: "Informe a senha provisória." }); return; }
    const result = await pool.query("update users set password_hash=$2,must_change_password=$3,failed_attempts=0,locked_until=null,updated_at=now() where id=$1 returning id,username,display_name,must_change_password", [param(req.params.id), await argon2.hash(password, { type: argon2.argon2id }), req.body?.forcePasswordChange !== false]);
    if (!result.rows[0]) { res.status(404).json({ error: "Usuário não encontrado." }); return; }
    await pool.query("update user_sessions set revoked_at=now() where user_id=$1 and revoked_at is null", [param(req.params.id)]);
    await audit(req.authUser!.id, "RESET_PASSWORD", "user", param(req.params.id), req, { forcePasswordChange: result.rows[0].must_change_password });
    res.json(result.rows[0]);
  }));

  app.get("/whatsapp/status", requireRole("ADMIN"), asyncRoute(async (_req, res) => {
    try {
      const provider = await evolution.status();
      const first = Array.isArray(provider) ? provider[0] as Record<string, unknown> | undefined : undefined;
      const instance = (provider.instance || first?.instance || first || {}) as Record<string, unknown>;
      const state = clean(instance.state || provider.state, 40).toLowerCase();
      res.json({ configured: Boolean(config.evolutionApiKey), decisionsEnabled: config.decisionsEnabled, connected: ["open", "connected"].includes(state), state: state || "unknown" });
    } catch (error) { res.json({ configured: Boolean(config.evolutionApiKey), decisionsEnabled: config.decisionsEnabled, connected: false, state: "unavailable", error: (error as Error).message }); }
  }));
  app.post("/whatsapp/connect", requireRole("ADMIN"), asyncRoute(async (_req, res) => { try { await evolution.create(); } catch { /* existing instance */ } await evolution.configureWebhook(`${config.publicBaseUrl}/api/webhooks/evolution/${config.webhookSecret}`); res.json(await evolution.qr()); }));
  app.post("/whatsapp/disconnect", requireRole("ADMIN"), asyncRoute(async (req, res) => {
    await evolution.disconnect();
    await audit(req.authUser!.id, "DISCONNECT", "whatsapp_instance", config.evolutionInstance, req);
    res.json({ ok: true });
  }));
  app.post("/whatsapp/test", requireRole("ADMIN"), asyncRoute(async (req, res) => { res.json(await evolution.sendText(phone(req.body?.phone), "Teste da integração Aprovações Lili.")); }));

  app.post("/webhooks/evolution/:secret", rateLimit({ windowMs: 60_000, limit: 300 }), asyncRoute(async (req, res) => {
    if (req.params.secret !== config.webhookSecret) { res.status(404).end(); return; }
    const body = req.body as Record<string, unknown>; const eventId = providerEventId(body); const instance = instanceOf(body); const eventType = eventTypeOf(body);
    if (instance !== config.evolutionInstance) { res.status(202).json({ ignored: true }); return; }
    const serializedBody = JSON.stringify(body);
    const inserted = await pool.query(`insert into webhook_events(provider_event_id,instance_name,event_type,payload_hash,payload_encrypted,status,attempts,last_attempt_at)
      values($1,$2,$3,$4,$5,'RECEIVED',1,now())
      on conflict(provider_event_id) do update set
        payload_hash=excluded.payload_hash,
        payload_encrypted=excluded.payload_encrypted,
        attempts=webhook_events.attempts+1,
        last_attempt_at=now()
      returning id,received_at,status`, [eventId, instance, eventType, sha256(serializedBody), encrypt(serializedBody)]);
    if (inserted.rows[0]?.status === "PROCESSED") { res.status(200).json({ duplicate: true, processed: true }); return; }
    if (!config.decisionsEnabled) { await pool.query("update webhook_events set status='REVIEW',reason='Decisões bloqueadas até homologação real',processed_at=now() where provider_event_id=$1", [eventId]); res.status(202).json({ review: true }); return; }
    const { pollId, voter, selected } = await resolvedVoteEvent(body); const textDecision = parseTextDecision(body); const parsedDecision = decisionFromSelected(selected) || textDecision?.decision;
    await pool.query("update webhook_events set poll_id=$2,voter_identity=$3,selected_decision=$4 where provider_event_id=$1", [eventId, pollId || null, voteIdentity(voter || textDecision?.voter) || null, parsedDecision || null]);
    if ((!pollId && !textDecision?.protocol) || !(voter || textDecision?.voter) || !parsedDecision) { await pool.query("update webhook_events set status='REVIEW',reason='Evento de voto não verificável',processed_at=now() where provider_event_id=$1", [eventId]); res.status(202).json({ review: true }); return; }
    await pool.query("update webhook_events set status='REVIEW',reason='Voto extraído aguardando validação',processed_at=null where provider_event_id=$1", [eventId]);
    const finalized = await transaction(async (client) => {
      const lookup = textDecision
        ? await client.query("select r.*,a.id approver_id,m.recipient_snapshot,d.decision previous_decision from approval_messages m join approval_requests r on r.id=m.request_id join approvers a on a.id=r.approver_id left join approval_decisions d on d.request_id=r.id where r.protocol=$1 and m.kind='POLL' for update of r,m", [textDecision.protocol])
        : await client.query("select r.*,a.id approver_id,m.recipient_snapshot,d.decision previous_decision from approval_messages m join approval_requests r on r.id=m.request_id join approvers a on a.id=r.approver_id left join approval_decisions d on d.request_id=r.id where m.provider_poll_id=$1 for update of r,m", [pollId]);
      const row = lookup.rows[0];
      const receivedAt = inserted.rows[0]?.received_at ? new Date(inserted.rows[0].received_at) : new Date();
      const receivedBeforeDeadline = !row?.deadline_at || receivedAt <= new Date(row.deadline_at);
      if (!row || !["PENDING", "APPROVED", "REJECTED", "FOLLOW_UP", "EXPIRED"].includes(row.status) || (!row.previous_decision && !receivedBeforeDeadline)) throw Object.assign(new Error("Solicitação não está aberta."), { status: 409 });
      const verifiedVoter = textDecision?.voter || voter;
      if (!sameVoteIdentity(verifiedVoter, row.recipient_snapshot)) throw Object.assign(new Error("Votante não autorizado."), { status: 403 });
      const decision = parsedDecision; const integrity = hmac(`${row.id}|${decision}|${eventId}`);
      if (row.previous_decision === decision) {
        await client.query("update webhook_events set status='PROCESSED',reason='Voto repetido sem alteração',processed_at=now() where provider_event_id=$1", [eventId]);
        return { requestId: row.id, protocol: row.protocol, phone: row.recipient_snapshot, decision, changed: false, unchanged: true };
      }
      if (row.previous_decision) {
        await client.query("update approval_decisions set decision=$2,voter_identifier_hash=$3,provider_event_id=$4,provider_message_id=$5,integrity_hash=$6,decided_at=now() where request_id=$1", [row.id, decision, sha256(verifiedVoter), eventId, pollId || eventId, integrity]);
      } else {
        await client.query("insert into approval_decisions(request_id,approver_id,decision,voter_identifier_hash,provider_event_id,provider_message_id,integrity_hash) values($1,$2,$3,$4,$5,$6,$7)", [row.id, row.approver_id, decision, sha256(verifiedVoter), eventId, pollId || eventId, integrity]);
      }
      await client.query("update approval_requests set status=$2,decided_at=now(),updated_at=now() where id=$1", [row.id, decision]);
      const transition = decisionEvent(row.previous_decision || null, decision);
      await client.query("insert into approval_events(request_id,event_type,actor_type,actor_id,metadata) values($1,$2,'APPROVER',$3,$4)", [row.id, transition.type, row.approver_id, { ...transition.metadata, providerEventId: eventId }]);
      await client.query("update webhook_events set status='PROCESSED',processed_at=now() where provider_event_id=$1", [eventId]);
      return { requestId: row.id, protocol: row.protocol, phone: row.recipient_snapshot, decision, changed: Boolean(row.previous_decision), unchanged: false };
    });
    const decisionLabel = finalized.decision === "APPROVED" ? "APROVADA" : finalized.decision === "REJECTED" ? "REPROVADA" : "EM ACOMPANHAMENTO";
    if (finalized.unchanged) { res.json({ ok: true, unchanged: true }); return; }
    await evolution.sendText(finalized.phone, `${finalized.protocol} ${finalized.changed ? "alterada" : "registrada"} como ${decisionLabel}.`).catch(async (error) => {
      await pool.query("insert into approval_events(request_id,event_type,actor_type,metadata) values($1,'CONFIRMATION_FAILED','SYSTEM',$2)", [finalized.requestId, { error: clean((error as Error).message, 300) }]);
    });
    res.json({ ok: true });
  }));

  app.get("/requests/:id/receipt.pdf", asyncRoute(async (req, res) => {
    const scope = requestScope(req); const result = await pool.query(`select r.*,u.display_name requester_name,a.full_name approver_name,a.internal_id approver_internal_id,a.phone_e164 approver_phone,a.identity_confirmed_at,d.id decision_id,d.decision,d.decided_at,d.provider_message_id,d.integrity_hash from approval_requests r join users u on u.id=r.requester_id join approvers a on a.id=r.approver_id join approval_decisions d on d.request_id=r.id where r.id=$${scope.values.length + 1} and ${scope.sql}`, [...scope.values, param(req.params.id)]);
    const row = result.rows[0]; if (!row) { res.status(404).json({ error: "Comprovante indisponível." }); return; }
    const logo = fileURLToPath(new URL("../assets/sempre-logo.png", import.meta.url));
    res.type("application/pdf").attachment(`${row.protocol}.pdf`); const pdf = new PDFDocument({ size: "A4", margin: 48, info: { Title: `${row.protocol} - ${row.subject}`, Author: "Sempre Internet" } }); pdf.pipe(res);
    const navy = "#102A43"; const blue = "#155EEF"; const border = "#D9E2EC"; const soft = "#F5F8FC"; const green = "#067647"; const red = "#B42318";
    if (existsSync(logo)) pdf.image(logo, 48, 35, { fit: [115, 58] });
    else pdf.fillColor(navy).fontSize(19).text("SEMPRE", 48, 45, { width: 115 });
    pdf.fillColor(navy).fontSize(9).text("COMPROVANTE DE DECISÃO", 330, 45, { width: 217, align: "right" }).fillColor("#667085").fontSize(8).text(row.protocol, 330, 62, { width: 217, align: "right" });
    pdf.moveTo(48, 100).lineTo(547, 100).strokeColor(border).stroke();
    pdf.fillColor(navy).fontSize(21).text(row.subject, 48, 122, { width: 385 });
    const decision = row.decision === "APPROVED" ? "APROVADA" : row.decision === "REJECTED" ? "REPROVADA" : "EM ACOMPANHAMENTO";
    const decisionColor = row.decision === "APPROVED" ? green : row.decision === "REJECTED" ? red : "#B54708";
    const decisionBackground = row.decision === "APPROVED" ? "#ECFDF3" : row.decision === "REJECTED" ? "#FEF3F2" : "#FFFAEB";
    pdf.roundedRect(405, 118, 142, 30, 6).fill(decisionBackground).fillColor(decisionColor).fontSize(9).text(decision, 405, 128, { width: 142, align: "center" });
    const fullDescription = String(row.description || ""); const description = fullDescription.length > 900 ? `${fullDescription.slice(0, 897)}...` : fullDescription;
    pdf.fillColor("#475467").fontSize(9).text(description, 48, 160, { width: 499, height: 92, lineGap: 2, ellipsis: true });
    if (fullDescription.length > 900) pdf.fillColor("#667085").fontSize(7).text("Descrição resumida no comprovante. O conteúdo integral permanece registrado no sistema.", 48, 255, { width: 499 });
    let y = 278;
    const section = (title: string) => { pdf.fillColor(blue).fontSize(9).text(title.toUpperCase(), 48, y); y += 20; };
    const pair = (leftLabel: string, leftValue: string, rightLabel: string, rightValue: string) => {
      pdf.roundedRect(48, y, 499, 45, 5).fillAndStroke(soft, border);
      pdf.fillColor("#667085").fontSize(7).text(leftLabel.toUpperCase(), 60, y + 9, { width: 220 }).fillColor(navy).fontSize(10).text(leftValue, 60, y + 22, { width: 220 });
      pdf.moveTo(297, y + 7).lineTo(297, y + 38).strokeColor(border).stroke();
      pdf.fillColor("#667085").fontSize(7).text(rightLabel.toUpperCase(), 310, y + 9, { width: 225 }).fillColor(navy).fontSize(10).text(rightValue, 310, y + 22, { width: 225 }); y += 53;
    };
    section("Dados da solicitação");
    pair("Protocolo", row.protocol, "Valor", row.amount_cents === null ? "Não informado" : money(Number(row.amount_cents))!);
    pair("Solicitante", row.requester_name, "Prazo", dateTime(row.deadline_at));
    pair("Categoria", row.category || "Não informada", "Prioridade", row.priority === "URGENT" ? "Urgente" : "Normal");
    y += 5; section("Confirmação pelo WhatsApp");
    pair("Decisão", decision, "Data e hora", dateTime(row.decided_at));
    pair("Aprovador", row.approver_name, "Identificação interna", row.approver_internal_id);
    pair("WhatsApp validado", row.approver_phone, "Identidade", row.identity_confirmed_at ? "Cadastro confirmado" : "Número conferido no voto");
    pdf.roundedRect(48, y, 499, 54, 5).fillAndStroke("#FFFFFF", border).fillColor("#667085").fontSize(7).text("EVIDÊNCIA DO PROVEDOR", 60, y + 9).fillColor(navy).fontSize(8).text(`Mensagem: ${row.provider_message_id || "Não disponível"}\nDecisão: ${row.decision_id}`, 60, y + 22, { width: 475 }); y += 69;
    pdf.moveTo(48, y).lineTo(547, y).strokeColor(border).stroke(); y += 12;
    pdf.fillColor("#667085").fontSize(7).text(`Código de integridade: ${row.integrity_hash}`, 48, y, { width: 499 });
    pdf.fontSize(7).text("Registro eletrônico interno de aprovação via WhatsApp. A identidade foi validada pelo número cadastrado do aprovador. Este documento não equivale automaticamente a uma assinatura digital certificada.", 48, y + 18, { width: 499, align: "justify" });
    pdf.end();
  }));

  app.get("/receipts/:decisionId/verify", asyncRoute(async (req, res) => {
    const result = await pool.query("select d.id,d.integrity_hash,r.protocol,r.status,d.decided_at from approval_decisions d join approval_requests r on r.id=d.request_id where d.id=$1", [req.params.decisionId]);
    if (!result.rows[0]) { res.status(404).json({ valid: false }); return; } res.json({ valid: true, protocol: result.rows[0].protocol, status: result.rows[0].status, decidedAt: result.rows[0].decided_at });
  }));

  app.use((error: Error & { status?: number; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    console.error(JSON.stringify({ level: "error", message: error.message, stack: config.production ? undefined : error.stack }));
    if (error.code === "23505") { res.status(409).json({ error: "Já existe um cadastro com essa identificação ou WhatsApp." }); return; }
    if (error.code === "23514") { res.status(422).json({ error: "Os dados informados não atendem ao formato esperado." }); return; }
    res.status(error.status || 500).json({ error: error.status ? error.message : "Erro interno." });
  });
  return app;
}
