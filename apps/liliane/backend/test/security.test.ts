import test from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgres://test:test@127.0.0.1:5432/test";
process.env.APP_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
process.env.INTEGRITY_KEY ||= "test-integrity-key";
process.env.EVOLUTION_WEBHOOK_SECRET ||= "test-webhook-secret";

test("TOTP segue o vetor oficial e aceita apenas a janela permitida", async () => {
  const { totp, verifyTotp } = await import("../src/totp.js");
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totp(secret, 59_000), "287082");
  assert.equal(verifyTotp(secret, "287082", 59_000), true);
  assert.equal(verifyTotp(secret, "287082", 180_000), false);
});

test("segredos são cifrados com autenticação e não aceitam adulteração", async () => {
  const { decrypt, encrypt } = await import("../src/crypto.js");
  const encrypted = encrypt("segredo-totp");
  assert.notEqual(encrypted, "segredo-totp");
  assert.equal(decrypt(encrypted), "segredo-totp");
  const [iv, tag, data] = encrypted.split(".");
  const tampered = Buffer.from(data, "base64url");
  tampered[0] ^= 1;
  assert.throws(() => decrypt(`${iv}.${tag}.${tampered.toString("base64url")}`));
});

test("identificador da mensagem aceita os formatos da Evolution", async () => {
  const { providerMessageId } = await import("../src/evolution.js");
  assert.equal(providerMessageId({ key: { id: "poll-1" } }), "poll-1");
  assert.equal(providerMessageId({ message: { key: { id: "poll-2" } } }), "poll-2");
  assert.equal(providerMessageId({}), "");
});

test("RBAC bloqueia operador em rota administrativa", async () => {
  const { requireRole } = await import("../src/auth.js");
  const response = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
  let called = false;
  requireRole("ADMIN")({ authUser: { role: "OPERATOR" } } as never, response as never, () => { called = true; });
  assert.equal(response.statusCode, 403);
  assert.equal(called, false);
});

test("webhook reconhece voto verificável sem confiar no nome do contato", async () => {
  const { decisionFromSelected, parseVoteEvent } = await import("../src/app.js");
  assert.deepEqual(parseVoteEvent({ data: {
    key: { remoteJid: "5531999999999@s.whatsapp.net" },
    message: { pollUpdateMessage: { pollCreationMessageKey: { id: "poll-42" }, vote: { name: "✅ Aprovar" } } },
  } }), { pollId: "poll-42", voter: "5531999999999@s.whatsapp.net", selected: "✅ aprovar" });
  assert.deepEqual(parseVoteEvent({ data: {
    pollId: "poll-43",
    pollUpdates: [
      { name: "✅ Aprovar", voters: [] },
      { name: "❌ Reprovar", voters: ["5531999999999@s.whatsapp.net"] },
    ],
  } }), { pollId: "poll-43", voter: "5531999999999@s.whatsapp.net", selected: "❌ reprovar" });
  assert.equal(decisionFromSelected("❌ reprovar"), "REJECTED");
  assert.equal(decisionFromSelected("✅ aprovar"), "APPROVED");
});

test("webhook reconhece pollUpdates real da Evolution e acompanhamento", async () => {
  const { parseVoteEvent } = await import("../src/app.js");
  assert.deepEqual(parseVoteEvent({ data: {
    remoteJid: "5531984667498@s.whatsapp.net",
    pollUpdates: [{ pollUpdateMessageKey: { id: "poll-43" }, vote: { selectedOptions: ["🔎 Acompanhar tratativa"] } }],
  } }), { pollId: "poll-43", voter: "5531984667498@s.whatsapp.net", selected: "🔎 acompanhar tratativa" });
});

test("decisões da enquete têm estados distintos", async () => {
  const { decisionFromSelection } = await import("../src/app.js");
  assert.equal(decisionFromSelection("✅ aprovar"), "APPROVED");
  assert.equal(decisionFromSelection("❌ reprovar"), "REJECTED");
  assert.equal(decisionFromSelection("🔎 acompanhar tratativa"), "FOLLOW_UP");
  assert.equal(decisionFromSelection("opção desconhecida"), null);
});

test("webhook aceita opção da Evolution representada como objeto", async () => {
  const { parseVoteEvent } = await import("../src/app.js");
  const parsed = parseVoteEvent({ data: {
    participant: "5531984667498:12@s.whatsapp.net",
    pollUpdates: [{ pollCreationMessageKey: { id: "poll-44" }, vote: { selectedOptions: [{ name: "❌ Reprovar" }] } }],
  } });
  assert.equal(parsed.pollId, "poll-44");
  assert.equal(parsed.selected, "❌ reprovar");
});

test("webhook reconhece messages.update com data em lista e update aninhado", async () => {
  const { parseVoteEvent } = await import("../src/app.js");
  const parsed = parseVoteEvent({ data: [{
    key: { remoteJid: "553195965027@s.whatsapp.net" },
    update: {
      pollUpdates: [{
        pollUpdateMessageKey: { id: "poll-lista" },
        voters: ["553195965027@s.whatsapp.net"],
        vote: { selectedOptions: [{ name: "✅ Aprovar" }] },
      }],
    },
  }] });
  assert.deepEqual(parsed, { pollId: "poll-lista", voter: "553195965027@s.whatsapp.net", selected: "✅ aprovar" });
});

test("identidade brasileira aceita JID com ou sem o nono dígito", async () => {
  const { sameVoteIdentity } = await import("../src/app.js");
  assert.equal(sameVoteIdentity("+5531995965027", "553195965027@s.whatsapp.net"), true);
  assert.equal(sameVoteIdentity("5531984667498", "553184667498@s.whatsapp.net"), true);
  assert.equal(sameVoteIdentity("5531995965027", "553195965028@s.whatsapp.net"), false);
});

test("webhook decodifica hash binário da opção da enquete", async () => {
  const crypto = await import("node:crypto");
  const { parseVoteEvent } = await import("../src/app.js");
  const optionHash = [...crypto.createHash("sha256").update("🔎 Acompanhar tratativa").digest()];
  const parsed = parseVoteEvent({ data: {
    remoteJid: "5531984667498@s.whatsapp.net",
    pollUpdates: [{ pollUpdateMessageKey: { id: "poll-45" }, vote: { selectedOptions: [{ type: "Buffer", data: optionHash }] } }],
  } });
  assert.equal(parsed.pollId, "poll-45");
  assert.equal(parsed.selected, "🔎 acompanhar tratativa");
});

test("webhook aceita decisão textual com protocolo e número autorizado", async () => {
  const { parseTextDecision } = await import("../src/app.js");
  assert.deepEqual(parseTextDecision({ data: {
    key: { remoteJid: "5531984667498@s.whatsapp.net" },
    message: { conversation: "APR-000005 ACOMPANHAR tratativa" },
  } }), { protocol: "APR-000005", voter: "5531984667498@s.whatsapp.net", decision: "FOLLOW_UP" });
  assert.equal(parseTextDecision({ data: { message: { conversation: "APROVAR" } } }), null);
});

test("reenvio preserva o destinatário congelado da solicitação", async () => {
  const source = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../src/app.ts", import.meta.url), "utf8"));
  assert.match(source, /m\.recipient_snapshot phone_e164/);
  assert.doesNotMatch(source, /a\.phone_e164 from approval_requests/);
});

test("alteração de voto registra a transição no histórico", async () => {
  const { decisionEvent } = await import("../src/app.js");
  assert.deepEqual(decisionEvent(null, "APPROVED"), { type: "APPROVED", metadata: {} });
  assert.deepEqual(decisionEvent("APPROVED", "REJECTED"), { type: "DECISION_CHANGED", metadata: { from: "APPROVED", to: "REJECTED" } });
});

test("troca de senha persiste e mantém somente a sessão atual", async () => {
  const source = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../src/auth.ts", import.meta.url), "utf8"));
  assert.match(source, /must_change_password=false/);
  assert.match(source, /id<>\$2/);
  assert.match(source, /password\.length > 0/);
});

test("solicitação permite valor ausente e rejeita valor inválido quando informado", async () => {
  const source = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../src/app.ts", import.meta.url), "utf8"));
  assert.match(source, /amountProvided && \(amountCents === null \|\| amountCents <= 0\)/);
  assert.match(source, /row\.amount_cents === null \? ""/);
});
