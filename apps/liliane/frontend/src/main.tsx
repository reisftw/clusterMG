import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  EyeOff,
  FileCheck2,
  FilePlus2,
  KeyRound,
  LockKeyhole,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  UserRound,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { api } from "./api";
import loginBackground from "./assets/cenario-login.webp";
import tributeImage from "./assets/homenagem-lili.webp";
import "./styles.css";

if ("serviceWorker" in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!reloading) {
      reloading = true;
      window.location.reload();
    }
  });
  void navigator.serviceWorker.getRegistrations().then((registrations) =>
    registrations.forEach((registration) => {
      registration.waiting?.postMessage({ type: "SKIP_WAITING" });
      registration.addEventListener("updatefound", () =>
        registration.installing?.addEventListener("statechange", () =>
          registration.waiting?.postMessage({ type: "SKIP_WAITING" }),
        ),
      );
      void registration.update();
    }),
  );
  void navigator.serviceWorker.register("/liliane/liliane-sw.js", {
    scope: "/liliane/",
  });
}

type User = {
  id: string;
  username: string;
  displayName: string;
  role: "ADMIN" | "OPERATOR";
  mustChangePassword: boolean;
};
type RequestItem = {
  id: string;
  protocol: string;
  subject: string;
  status: string;
  priority: string;
  created_at: string;
  deadline_at?: string;
};
type RequestDetail = RequestItem & {
  description: string;
  amount_cents: number | null;
  category?: string;
  notes?: string;
  requester_name: string;
  approver_name: string;
};
type RequestEvent = {
  event_type: string;
  actor_type: string;
  metadata?: { from?: string; to?: string };
  created_at: string;
};
type Approver = {
  id: string;
  full_name: string;
  internal_id: string;
  phone_e164: string;
  kind: string;
  active: boolean;
  identity_confirmed_at?: string;
};
type SystemUser = {
  id: string;
  username: string;
  display_name: string;
  role: string;
  active: boolean;
  totp_enabled: boolean;
  must_change_password: boolean;
};
type Substitution = {
  id: string;
  primary_approver_id: string;
  substitute_approver_id: string;
  primary_name: string;
  substitute_name: string;
  starts_at: string;
  ends_at: string;
  active: boolean;
};
type WhatsAppStatus = {
  configured: boolean;
  decisionsEnabled: boolean;
  connected: boolean;
  state: string;
  error?: string;
};

const statusLabel: Record<string, string> = {
  PENDING: "Pendente",
  APPROVED: "Aprovada",
  REJECTED: "Reprovada",
  FOLLOW_UP: "Em acompanhamento",
  EXPIRED: "Expirada",
  CANCELLED: "Cancelada",
  SEND_FAILED: "Falha no envio",
};
const formatDate = (value?: string) =>
  value ? new Date(value).toLocaleString("pt-BR") : "-";

function Login({ onReady }: { onReady: () => void }) {
  const [step, setStep] = useState<"login" | "setup" | "totp" | "reset">(
    "login",
  );
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setError("");
    setMessage("");
    const data = new FormData(event.currentTarget);
    setSaving(true);
    try {
      if (step === "reset") {
        const next = String(data.get("newPassword"));
        if (next !== data.get("confirmPassword"))
          throw new Error("As novas senhas não coincidem.");
        await api("/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({
            username: data.get("username"),
            code: data.get("code"),
            newPassword: next,
          }),
        });
        setMessage("Senha alterada. Entre com a nova senha.");
        setStep("login");
        event.currentTarget.reset();
        return;
      }
      if (step === "login") {
        const result = await api<{ requiresMfaSetup: boolean }>("/auth/login", {
          method: "POST",
          body: JSON.stringify({
            username: data.get("username"),
            password: data.get("password"),
          }),
        });
        if (result.requiresMfaSetup) {
          const setup = await api<{ qrCode: string }>("/auth/mfa/setup", {
            method: "POST",
          });
          setQr(setup.qrCode);
          setStep("setup");
        } else setStep("totp");
        return;
      }
      await api("/auth/mfa/confirm", {
        method: "POST",
        body: JSON.stringify({ code: data.get("code") }),
      });
      onReady();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <main
      className="lili-login-shell"
      style={{ "--lili-login-background": `url(${loginBackground})` } as React.CSSProperties}
    >
      <section
        className="lili-login-tribute"
        aria-label="Uma homenagem à Liliane, referência de dedicação, organização e confiança em nossos processos."
      >
        <img
          src={tributeImage}
          alt="Ilustração de Liliane, homenageada pelo Aprovações Lili."
        />
      </section>
      <section
        className={`lili-login-panel${step === "login" ? "" : " secondary-step"}`}
        aria-labelledby="lili-login-title"
      >
        <header className="lili-login-heading">
          <div className="lili-login-shield" aria-hidden="true">
          <ShieldCheck />
          </div>
          <p className="lili-login-eyebrow">CONTROLE INTERNO</p>
          <h1 id="lili-login-title">Aprovações Lili</h1>
          <p>Solicitações e decisões registradas com segurança.</p>
        </header>
        <form className="lili-login-form" onSubmit={submit} aria-busy={saving}>
          {step === "login" ? (
            <>
              <label className="lili-login-field">
                <span>Usuário</span>
                <span className="lili-login-input">
                  <UserRound aria-hidden="true" />
                  <input
                    name="username"
                    autoComplete="username"
                    placeholder="Digite seu usuário"
                    autoFocus
                    required
                  />
                </span>
              </label>
              <label className="lili-login-field">
                <span>Senha</span>
                <span className="lili-login-input">
                  <LockKeyhole aria-hidden="true" />
                  <input
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Digite sua senha"
                    required
                  />
                  <button
                    className="lili-password-toggle"
                    type="button"
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((visible) => !visible)}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </button>
                </span>
              </label>
            </>
          ) : step === "reset" ? (
            <>
              <h2>Redefinir senha</h2>
              <label>
                Usuário
                <input name="username" autoComplete="username" required />
              </label>
              <label>
                Código do autenticador
                <input
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                />
              </label>
              <label>
                Nova senha
                <input name="newPassword" type="password" required />
              </label>
              <label>
                Confirme a nova senha
                <input name="confirmPassword" type="password" required />
              </label>
            </>
          ) : (
            <>
              <h2>
                {step === "setup"
                  ? "Ative o segundo fator"
                  : "Confirme seu acesso"}
              </h2>
              {qr && (
                <img className="qr" src={qr} alt="QR Code para autenticador" />
              )}
              <label>
                Código de 6 dígitos
                <input
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                />
              </label>
            </>
          )}
          {message && <p className="success">{message}</p>}
          {error && <p className="error">{error}</p>}
          <button className="lili-login-submit" type="submit" disabled={saving}>
            <span>
              {saving
                ? "Aguarde..."
                : step === "reset"
                  ? "Alterar senha"
                  : "Continuar"}
            </span>
            {!saving && <ArrowRight aria-hidden="true" />}
          </button>
          {step === "login" && (
            <button
              className="lili-login-link"
              type="button"
              onClick={() => {
                setError("");
                setStep("reset");
              }}
            >
              Esqueci minha senha
            </button>
          )}
          {step === "reset" && (
            <button
              className="lili-login-link"
              type="button"
              onClick={() => {
                setError("");
                setStep("login");
              }}
            >
              Voltar ao login
            </button>
          )}
        </form>
      </section>
    </main>
  );
}

function ChangePassword({ done }: { done: () => void }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const next = String(data.get("newPassword"));
    if (next !== data.get("confirmPassword"))
      return setError("As novas senhas não coincidem.");
    setSaving(true);
    try {
      await api("/auth/password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: data.get("currentPassword"),
          newPassword: next,
        }),
      });
      done();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <main className="login-shell">
      <section className="login-panel">
        <div className="brand-mark">
          <ShieldCheck />
        </div>
        <p className="eyebrow">PRIMEIRO ACESSO</p>
        <h1>Crie sua senha definitiva</h1>
        <p className="muted">
          Defina a senha que deseja usar nos próximos acessos.
        </p>
        <form onSubmit={submit}>
          <label>
            Senha provisória
            <input name="currentPassword" type="password" required />
          </label>
          <label>
            Nova senha
            <input name="newPassword" type="password" required />
          </label>
          <label>
            Confirme a nova senha
            <input name="confirmPassword" type="password" required />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" disabled={saving}>
            {saving ? "Alterando..." : "Alterar senha"}
          </button>
        </form>
      </section>
    </main>
  );
}

function NewRequest({
  close,
  saved,
}: {
  close: () => void;
  saved: () => void;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [description, setDescription] = useState("");
  const [amountDigits, setAmountDigits] = useState("");
  const [noAmount, setNoAmount] = useState(false);
  const [priority, setPriority] = useState<"NORMAL" | "URGENT">("NORMAL");
  const formattedAmount = amountDigits
    ? `R$ ${(
        amountDigits
          .padStart(3, "0")
          .slice(0, -2)
          .replace(/^0+(?=\d)/, "") || "0"
      ).replace(
        /\B(?=(\d{3})+(?!\d))/g,
        ".",
      )},${amountDigits.padStart(2, "0").slice(-2)}`
    : "";
  const requestClose = () => {
    if (!dirty || window.confirm("Descartar as informações preenchidas?"))
      close();
  };
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!noAmount && (!amountDigits || Number(amountDigits) <= 0)) {
      setError("Informe um valor maior que zero ou marque Não há valor.");
      return;
    }
    setSaving(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      const created = await api<RequestItem>("/requests", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          subject: data.get("subject"),
          description,
          category: data.get("category"),
            amountCents: noAmount ? null : Number(amountDigits),
          priority,
          deadlineAt: data.get("deadlineDate")
            ? `${data.get("deadlineDate")}T23:59:00`
            : null,
          notes: data.get("notes"),
        }),
      });
      await api(`/requests/${created.id}/send`, { method: "POST" });
      saved();
      close();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const today = new Date();
  const minDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return (
    <div className="modal-backdrop">
      <section
        className="modal request-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-request-title"
      >
        <header>
          <div className="modal-title">
            <span className="panel-icon">
              <FilePlus2 />
            </span>
            <div>
              <p className="eyebrow">NOVA SOLICITAÇÃO</p>
              <h2 id="new-request-title">Solicitar aprovação</h2>
              <p className="muted">
                Preencha as informações abaixo para encaminhar sua solicitação
                para aprovação.
              </p>
            </div>
          </div>
          <button
            className="icon"
            type="button"
            onClick={requestClose}
            aria-label="Fechar"
          >
            <X />
          </button>
        </header>
        <form onSubmit={submit} onChange={() => setDirty(true)}>
          <section className="form-section">
            <h3>Informações da solicitação</h3>
            <label>
              Assunto
              <input
                name="subject"
                maxLength={180}
                placeholder="Ex.: Aquisição de equipamentos para operação"
                autoFocus
                required
              />
            </label>
            <label>
              Descrição
              <textarea
                name="description"
                rows={4}
                maxLength={8000}
                value={description}
                placeholder="Descreva o que está sendo solicitado e a justificativa da necessidade."
                onChange={(event) => {
                  setDescription(event.target.value);
                  setDirty(true);
                  event.currentTarget.style.height = "auto";
                  event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 180)}px`;
                }}
                required
              />
              <span className="field-help">
                {description.length}/8.000 caracteres
              </span>
            </label>
            <label>
              Categoria
              <input
                name="category"
                maxLength={120}
                placeholder="Digite a categoria da solicitação"
                required
              />
            </label>
          </section>
          <section className="form-section">
            <h3>Dados financeiros e prioridade</h3>
            <div className="form-grid">
              <label>
                Valor (R$)
                <input
                  name="amountDisplay"
                  inputMode="numeric"
                  value={formattedAmount}
                  placeholder="R$ 0,00"
                  onChange={(event) => {
                    setAmountDigits(
                      event.target.value.replace(/\D/g, "").slice(0, 13),
                    );
                    setDirty(true);
                  }}
                  disabled={noAmount}
                />
                {!noAmount && formattedAmount && (
                  <span className="amount-preview">
                    Valor solicitado: <strong>{formattedAmount}</strong>
                  </span>
                )}
                <span className="check">
                  <input
                    type="checkbox"
                    checked={noAmount}
                    onChange={(event) => {
                      setNoAmount(event.target.checked);
                      if (event.target.checked) setAmountDigits("");
                      setDirty(true);
                    }}
                  />
                  Não há valor
                </span>
              </label>
              <label>
                Prazo desejado
                <input name="deadlineDate" type="date" min={minDate} />
                <span className="field-help">
                  Data desejada, sujeita à aprovação.
                </span>
              </label>
            </div>
            <fieldset>
              <legend>Prioridade</legend>
              <div className="priority-toggle">
                <button
                  type="button"
                  className={priority === "NORMAL" ? "active" : ""}
                  onClick={() => {
                    setPriority("NORMAL");
                    setDirty(true);
                  }}
                >
                  Normal
                </button>
                <button
                  type="button"
                  className={priority === "URGENT" ? "active urgent" : ""}
                  onClick={() => {
                    setPriority("URGENT");
                    setDirty(true);
                  }}
                >
                  Urgente
                </button>
              </div>
            </fieldset>
          </section>
          <section className="form-section">
            <h3>Informações complementares</h3>
            <label>
              Observações adicionais
              <textarea
                name="notes"
                rows={3}
                maxLength={8000}
                placeholder="Inclua informações adicionais que possam ajudar na análise."
              />
            </label>
          </section>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <footer>
            <button type="button" className="secondary" onClick={requestClose}>
              Cancelar
            </button>
            <button className="primary" disabled={saving}>
              {saving ? "Criando e enviando..." : "Criar e enviar"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

function EditApprover({
  item,
  close,
  saved,
}: {
  item: Approver;
  close: () => void;
  saved: () => void;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      await api(`/approvers/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          fullName: data.get("fullName"),
          internalId: data.get("internalId"),
          phone: data.get("phone"),
          kind: data.get("kind"),
          active: data.get("active") === "on",
          identityConfirmed: data.get("identityConfirmed") === "on",
        }),
      });
      saved();
      close();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="modal-backdrop">
      <section className="modal">
        <header>
          <div>
            <p className="eyebrow">APROVADOR</p>
            <h2>Editar cadastro</h2>
          </div>
          <button className="icon" onClick={close} aria-label="Fechar">
            <X />
          </button>
        </header>
        <form onSubmit={submit}>
          <label>
            Nome completo
            <input name="fullName" defaultValue={item.full_name} required />
          </label>
          <label>
            Identificação interna
            <input name="internalId" defaultValue={item.internal_id} required />
          </label>
          <label>
            WhatsApp
            <input
              name="phone"
              inputMode="tel"
              defaultValue={item.phone_e164}
              required
            />
          </label>
          <label>
            Tipo
            <select name="kind" defaultValue={item.kind}>
              <option value="PRIMARY">Titular</option>
              <option value="SUBSTITUTE">Substituto</option>
            </select>
          </label>
          <label className="check">
            <input name="active" type="checkbox" defaultChecked={item.active} />{" "}
            Cadastro ativo
          </label>
          <label className="check">
            <input
              name="identityConfirmed"
              type="checkbox"
              defaultChecked={Boolean(item.identity_confirmed_at)}
            />{" "}
            Identidade e autorização confirmadas
          </label>
          {error && <p className="error">{error}</p>}
          <footer>
            <button type="button" className="secondary" onClick={close}>
              Cancelar
            </button>
            <button className="primary" disabled={saving}>
              {saving ? "Salvando..." : "Salvar alterações"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

async function downloadReceipt(item: RequestItem) {
  const response = await fetch(`/liliane/api/requests/${item.id}/receipt.pdf`, {
    cache: "no-store",
    credentials: "include",
  });
  if (!response.ok)
    throw new Error(
      ((await response.json().catch(() => ({}))) as { error?: string }).error ||
        "Não foi possível gerar o PDF.",
    );
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = `${item.protocol}.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}

function RequestDetails({
  id,
  close,
  deleted,
}: {
  id: string;
  close: () => void;
  deleted: () => void;
}) {
  const [data, setData] = useState<{
    request: RequestDetail;
    events: RequestEvent[];
  } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resending, setResending] = useState(false);
  useEffect(() => {
    void api<{ request: RequestDetail; events: RequestEvent[] }>(
      `/requests/${id}`,
    )
      .then(setData)
      .catch((caught) => setError((caught as Error).message));
  }, [id]);
  const resend = async () => {
    setResending(true);
    setError("");
    setNotice("");
    try {
      await api(`/requests/${id}/send`, { method: "POST" });
      setNotice("Nova enquete enviada ao aprovador.");
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setResending(false);
    }
  };
  const remove = async () => {
    if (
      !window.confirm(
        "Excluir esta solicitação e todo o histórico relacionado?",
      )
    )
      return;
    setError("");
    try {
      await api(`/requests/${id}`, { method: "DELETE" });
      deleted();
      close();
    } catch (caught) {
      setError((caught as Error).message);
    }
  };
  const item = data?.request;
  const eventLabel = (event: RequestEvent) =>
    event.event_type === "DECISION_CHANGED"
      ? `Voto alterado: ${statusLabel[event.metadata?.from || ""] || event.metadata?.from} → ${statusLabel[event.metadata?.to || ""] || event.metadata?.to}`
      : statusLabel[event.event_type] || event.event_type.replaceAll("_", " ");
  return (
    <div className="modal-backdrop">
      <section
        className="modal detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-detail-title"
      >
        <header>
          <div>
            <p className="eyebrow">{item?.protocol || "SOLICITAÇÃO"}</p>
            <h2 id="request-detail-title">
              {item?.subject || "Carregando detalhes..."}
            </h2>
          </div>
          <button className="icon" onClick={close} aria-label="Fechar">
            <X />
          </button>
        </header>
        {notice && <p className="success">{notice}</p>}
        {error && <p className="error">{error}</p>}
        {item && (
          <>
            <div className="detail-summary">
              <span className={`badge ${item.status.toLowerCase()}`}>
                {statusLabel[item.status] || item.status}
              </span>
              <span>
                {item.priority === "URGENT"
                  ? "Prioridade urgente"
                  : "Prioridade normal"}
              </span>
            </div>
            <section className="detail-description">
              <h3>Descrição</h3>
              <p>{item.description}</p>
            </section>
            <dl className="detail-grid">
              <div>
                <dt>Valor solicitado</dt>
                <dd>
                  {item.amount_cents == null
                    ? "Não informado"
                    : new Intl.NumberFormat("pt-BR", {
                        style: "currency",
                        currency: "BRL",
                      }).format(Number(item.amount_cents) / 100)}
                </dd>
              </div>
              <div>
                <dt>Categoria</dt>
                <dd>{item.category || "Não informada"}</dd>
              </div>
              <div>
                <dt>Solicitante</dt>
                <dd>{item.requester_name}</dd>
              </div>
              <div>
                <dt>Aprovador</dt>
                <dd>{item.approver_name}</dd>
              </div>
              <div>
                <dt>Prazo</dt>
                <dd>{formatDate(item.deadline_at)}</dd>
              </div>
              <div>
                <dt>Criada em</dt>
                <dd>{formatDate(item.created_at)}</dd>
              </div>
            </dl>
            {item.notes && (
              <section className="detail-description">
                <h3>Observações</h3>
                <p>{item.notes}</p>
              </section>
            )}
            <section className="event-list">
              <h3>Histórico</h3>
              {data.events.map((event, index) => (
                <div key={`${event.created_at}-${index}`}>
                  <span>{eventLabel(event)}</span>
                  <small>{formatDate(event.created_at)}</small>
                </div>
              ))}
            </section>
            <footer>
              <button
                className="secondary danger"
                onClick={() => void remove()}
              >
                <Trash2 />
                Excluir
              </button>
              <button className="secondary" onClick={close}>
                Fechar
              </button>
              {item.status === "PENDING" && (
                <button
                  className="secondary"
                  disabled={resending}
                  onClick={() => void resend()}
                >
                  {resending ? "Reenviando..." : "Reenviar enquete"}
                </button>
              )}
              {["APPROVED", "REJECTED", "FOLLOW_UP"].includes(item.status) && (
                <button
                  className="primary"
                  onClick={() =>
                    void downloadReceipt(item).catch((caught) =>
                      setError((caught as Error).message),
                    )
                  }
                >
                  Baixar PDF
                </button>
              )}
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

function RequestTable({
  items,
  changed,
}: {
  items: RequestItem[];
  changed: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Protocolo</th>
              <th>Assunto</th>
              <th>Prioridade</th>
              <th>Status</th>
              <th>Prazo</th>
              <th>Criada em</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr
                className="request-row"
                key={item.id}
                tabIndex={0}
                onClick={() => setSelectedId(item.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ")
                    setSelectedId(item.id);
                }}
              >
                <td>
                  <strong>{item.protocol}</strong>
                </td>
                <td>{item.subject}</td>
                <td>{item.priority === "URGENT" ? "Urgente" : "Normal"}</td>
                <td>
                  <span className={`badge ${item.status.toLowerCase()}`}>
                    {statusLabel[item.status] || item.status}
                  </span>
                </td>
                <td>{formatDate(item.deadline_at)}</td>
                <td>{formatDate(item.created_at)}</td>
                <td>
                  {["APPROVED", "REJECTED", "FOLLOW_UP"].includes(
                    item.status,
                  ) && (
                    <button
                      className="link"
                      onClick={(event) => {
                        event.stopPropagation();
                        void downloadReceipt(item).catch((error) =>
                          window.alert(error.message),
                        );
                      }}
                    >
                      PDF
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && (
          <div className="empty">Nenhuma solicitação encontrada.</div>
        )}
      </div>
      {selectedId && (
        <RequestDetails
          id={selectedId}
          close={() => setSelectedId(null)}
          deleted={changed}
        />
      )}
    </>
  );
}

function AdminPanel() {
  const [section, setSection] = useState<
    "whatsapp" | "users" | "approvers" | "substitutions"
  >("whatsapp");
  const [status, setStatus] = useState<WhatsAppStatus>({
    configured: false,
    decisionsEnabled: false,
    connected: false,
    state: "loading",
  });
  const [qr, setQr] = useState("");
  const [users, setUsers] = useState<SystemUser[]>([]);
  const [approvers, setApprovers] = useState<Approver[]>([]);
  const [subs, setSubs] = useState<Substitution[]>([]);
  const [editingApprover, setEditingApprover] = useState<Approver | null>(null);
  const [resettingUser, setResettingUser] = useState<SystemUser | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const loadStatus = useCallback(async () => {
    const next = await api<WhatsAppStatus>("/whatsapp/status");
    setStatus(next);
    if (next.connected) setQr("");
  }, []);
  const load = useCallback(async () => {
    try {
      const [nextStatus, nextUsers, nextApprovers, nextSubs] =
        await Promise.all([
          api<WhatsAppStatus>("/whatsapp/status"),
          api<SystemUser[]>("/users"),
          api<Approver[]>("/approvers"),
          api<Substitution[]>("/substitutions"),
        ]);
      setStatus(nextStatus);
      setUsers(nextUsers);
      setApprovers(nextApprovers);
      setSubs(nextSubs);
    } catch (caught) {
      setError((caught as Error).message);
    }
  }, []);
  useEffect(() => {
    const refresh = () => void load();
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [load]);
  const submit = (
    endpoint: string,
    body: Record<string, unknown>,
    form: HTMLFormElement,
  ) =>
    api(endpoint, { method: "POST", body: JSON.stringify(body) })
      .then(() => {
        form.reset();
        setMessage("Cadastro salvo com sucesso.");
        return load();
      })
      .catch((caught) => setError((caught as Error).message));
  const tabs = [
    { id: "whatsapp", label: "WhatsApp", icon: MessageCircle },
    { id: "users", label: "Usuários", icon: Users },
    { id: "approvers", label: "Aprovadores", icon: ShieldCheck },
    { id: "substitutions", label: "Substituições", icon: RefreshCw },
  ] as const;
  return (
    <div className="admin-stack">
      <div className="segmented">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={section === id ? "active" : ""}
            onClick={() => setSection(id)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      {message && <p className="success">{message}</p>}
      {error && <p className="error">{error}</p>}
      {section === "whatsapp" && (
        <section className="panel admin-card">
          <header>
            <div className="panel-icon">
              <MessageCircle />
            </div>
            <div>
              <h2>Integração WhatsApp</h2>
              <p className="muted">
                Instância exclusiva e decisões por enquete.
              </p>
            </div>
          </header>
          <div className="status-box">
            <span>Estado atual</span>
            <strong
              className={`dot-label ${status.connected ? "online" : "offline"}`}
            >
              {status.connected
                ? "Conectado"
                : status.state === "loading"
                  ? "Verificando..."
                  : "Desconectado"}
            </strong>
            {status.error && <p className="error">{status.error}</p>}
          </div>
          <div className="actions">
            {status.connected ? (
              <button
                className="secondary"
                onClick={() => {
                  if (!window.confirm("Deseja desconectar este WhatsApp?"))
                    return;
                  setError("");
                  void api("/whatsapp/disconnect", { method: "POST" })
                    .then(() => {
                      setMessage("WhatsApp desconectado com sucesso.");
                      return loadStatus();
                    })
                    .catch((caught) => setError((caught as Error).message));
                }}
              >
                Desconectar WhatsApp
              </button>
            ) : (
              <button
                className="primary"
                onClick={() =>
                  api<Record<string, string>>("/whatsapp/connect", {
                    method: "POST",
                  })
                    .then((result) => {
                      setQr(
                        result.base64 || result.qrcode || result.code || "",
                      );
                      return loadStatus();
                    })
                    .catch((caught) => setError(caught.message))
                }
              >
                Conectar por QR Code
              </button>
            )}
            <button className="secondary" onClick={() => void loadStatus()}>
              Atualizar status
            </button>
          </div>
          {qr && !status.connected && (
            <img
              className="qr whatsapp-qr"
              src={qr.startsWith("data:") ? qr : `data:image/png;base64,${qr}`}
              alt="QR Code do WhatsApp"
            />
          )}
        </section>
      )}
      {section === "users" && (
        <div className="admin-grid">
          <section className="panel">
            <h2>Novo usuário</h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                void submit(
                  "/users",
                  {
                    username: data.get("username"),
                    displayName: data.get("displayName"),
                    temporaryPassword: data.get("temporaryPassword"),
                    role: data.get("role"),
                  },
                  event.currentTarget,
                );
              }}
            >
              <label>
                Usuário
                <input name="username" required />
              </label>
              <label>
                Nome completo
                <input name="displayName" required />
              </label>
              <label>
                Senha provisória
                <input name="temporaryPassword" type="password" required />
              </label>
              <label>
                Perfil
                <select name="role">
                  <option value="OPERATOR">Operador</option>
                  <option value="ADMIN">Administrador</option>
                </select>
              </label>
              <button className="primary">
                <UserPlus />
                Cadastrar
              </button>
            </form>
          </section>
          <section className="panel">
            <h2>Usuários cadastrados</h2>
            <div className="list">
              {users.map((item) => (
                <article key={item.id}>
                  <div>
                    <strong>{item.display_name}</strong>
                    <span>
                      @{item.username} · {item.role} · MFA{" "}
                      {item.totp_enabled ? "ativo" : "pendente"}
                      {item.must_change_password
                        ? " · troca de senha pendente"
                        : ""}
                    </span>
                  </div>
                  <div className="item-actions">
                    <button
                      className="icon"
                      title="Redefinir senha"
                      aria-label={`Redefinir senha de ${item.display_name}`}
                      onClick={() => setResettingUser(item)}
                    >
                      <KeyRound />
                    </button>
                    <button
                      className="secondary small"
                      onClick={() =>
                        api(`/users/${item.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ active: !item.active }),
                        }).then(load)
                      }
                    >
                      {item.active ? "Desativar" : "Ativar"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
      {section === "approvers" && (
        <div className="admin-grid">
          <section className="panel">
            <h2>Novo aprovador</h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                void submit(
                  "/approvers",
                  {
                    fullName: data.get("fullName"),
                    internalId: data.get("internalId"),
                    phone: data.get("phone"),
                    kind: data.get("kind"),
                    identityConfirmed: data.get("identityConfirmed") === "on",
                  },
                  event.currentTarget,
                );
              }}
            >
              <label>
                Nome completo
                <input name="fullName" required />
              </label>
              <label>
                Identificação interna
                <input name="internalId" required />
              </label>
              <label>
                WhatsApp
                <input
                  name="phone"
                  inputMode="tel"
                  placeholder="5531999999999"
                  required
                />
              </label>
              <label>
                Tipo
                <select name="kind">
                  <option value="PRIMARY">Titular</option>
                  <option value="SUBSTITUTE">Substituto</option>
                </select>
              </label>
              <label className="check">
                <input name="identityConfirmed" type="checkbox" /> Identidade e
                autorização confirmadas
              </label>
              <button className="primary">Cadastrar aprovador</button>
            </form>
          </section>
          <section className="panel">
            <h2>Aprovadores</h2>
            <div className="list">
              {approvers.map((item) => (
                <article key={item.id}>
                  <div>
                    <strong>{item.full_name}</strong>
                    <span>
                      {item.phone_e164} ·{" "}
                      {item.kind === "PRIMARY" ? "Titular" : "Substituto"}
                    </span>
                  </div>
                  <div className="item-actions">
                    <span
                      className={`dot-label ${item.active && item.identity_confirmed_at ? "online" : "offline"}`}
                    >
                      {item.active && item.identity_confirmed_at
                        ? "Habilitado"
                        : "Pendente"}
                    </span>
                    <button
                      className="icon"
                      title="Editar aprovador"
                      aria-label={`Editar ${item.full_name}`}
                      onClick={() => setEditingApprover(item)}
                    >
                      <Pencil />
                    </button>
                    {item.active && (
                      <button
                        className="icon danger"
                        title="Excluir aprovador"
                        aria-label={`Excluir ${item.full_name}`}
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Excluir o aprovador ${item.full_name}?`,
                            )
                          )
                            return;
                          void api(`/approvers/${item.id}`, {
                            method: "DELETE",
                          })
                            .then(() => {
                              setMessage("Aprovador excluído com sucesso.");
                              return load();
                            })
                            .catch((caught) =>
                              setError((caught as Error).message),
                            );
                        }}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
      {section === "substitutions" && (
        <div className="admin-grid">
          <section className="panel">
            <h2>Nova substituição</h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                void submit(
                  "/substitutions",
                  Object.fromEntries(data),
                  event.currentTarget,
                );
              }}
            >
              <label>
                Titular
                <select name="primaryApproverId" required>
                  <option value="">Selecione</option>
                  {approvers
                    .filter((item) => item.kind === "PRIMARY")
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.full_name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Substituto
                <select name="substituteApproverId" required>
                  <option value="">Selecione</option>
                  {approvers
                    .filter((item) => item.kind === "SUBSTITUTE")
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.full_name}
                      </option>
                    ))}
                </select>
              </label>
              <div className="form-grid">
                <label>
                  Início
                  <input name="startsAt" type="datetime-local" required />
                </label>
                <label>
                  Fim
                  <input name="endsAt" type="datetime-local" required />
                </label>
              </div>
              <label>
                Justificativa
                <textarea name="reason" rows={3} required />
              </label>
              <button className="primary">Programar substituição</button>
            </form>
          </section>
          <section className="panel">
            <h2>Substituições</h2>
            <div className="list">
              {subs.map((item) => (
                <article key={item.id}>
                  <div>
                    <strong>
                      {item.primary_name} → {item.substitute_name}
                    </strong>
                    <span>
                      {formatDate(item.starts_at)} até{" "}
                      {formatDate(item.ends_at)}
                    </span>
                  </div>
                  <span
                    className={`dot-label ${item.active ? "online" : "offline"}`}
                  >
                    {item.active ? "Ativa" : "Encerrada"}
                  </span>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
      {editingApprover && (
        <EditApprover
          item={editingApprover}
          close={() => setEditingApprover(null)}
          saved={() => void load()}
        />
      )}
      {resettingUser && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-password-title"
          >
            <header>
              <div>
                <p className="eyebrow">USUÁRIO</p>
                <h2 id="reset-password-title">
                  Redefinir senha de {resettingUser.display_name}
                </h2>
              </div>
              <button
                className="icon"
                onClick={() => setResettingUser(null)}
                aria-label="Fechar"
              >
                <X />
              </button>
            </header>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const data = new FormData(form);
                setError("");
                void api(`/users/${resettingUser.id}/reset-password`, {
                  method: "POST",
                  body: JSON.stringify({
                    temporaryPassword: data.get("temporaryPassword"),
                    forcePasswordChange:
                      data.get("forcePasswordChange") === "on",
                  }),
                })
                  .then(() => {
                    setMessage(
                      "Senha redefinida. As sessões anteriores foram encerradas.",
                    );
                    setResettingUser(null);
                    return load();
                  })
                  .catch((caught) => setError((caught as Error).message));
              }}
            >
              <label>
                Nova senha
                <input
                  name="temporaryPassword"
                  type="password"
                  autoComplete="new-password"
                  required
                />
              </label>
              <label className="check">
                <input
                  name="forcePasswordChange"
                  type="checkbox"
                  defaultChecked
                />{" "}
                Pedir que a pessoa crie outra senha no próximo acesso
              </label>
              <footer>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setResettingUser(null)}
                >
                  Cancelar
                </button>
                <button className="primary">
                  <KeyRound />
                  Redefinir senha
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("dashboard");
  const [open, setOpen] = useState(false);
  const [dashboard, setDashboard] = useState<{
    stats: Record<string, number>;
    recent: RequestItem[];
  }>({ stats: {}, recent: [] });
  const [items, setItems] = useState<RequestItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadMe = useCallback(
    () =>
      api<{ user: User }>("/auth/me")
        .then((result) => setUser(result.user))
        .catch(() => setUser(null))
        .finally(() => setLoading(false)),
    [],
  );
  const refresh = useCallback(() => {
    api<typeof dashboard>("/dashboard")
      .then(setDashboard)
      .catch((caught) => setError(caught.message));
    api<{ items: RequestItem[]; pagination: { total: number } }>(
      `/requests?page=${page}&limit=25`,
    )
      .then((result) => {
        setItems(result.items);
        setTotal(result.pagination.total);
      })
      .catch(() => undefined);
  }, [page]);
  useEffect(() => {
    void loadMe();
  }, [loadMe]);
  useEffect(() => {
    if (user && !user.mustChangePassword) {
      const sync = () => {
        if (document.visibilityState === "visible") refresh();
      };
      sync();
      const timer = window.setInterval(sync, 5_000);
      window.addEventListener("focus", sync);
      document.addEventListener("visibilitychange", sync);
      return () => {
        window.clearInterval(timer);
        window.removeEventListener("focus", sync);
        document.removeEventListener("visibilitychange", sync);
      };
    }
  }, [user, refresh]);
  const nav = useMemo(
    () => [
      { id: "dashboard", label: "Visão geral", icon: LayoutDashboard },
      { id: "requests", label: "Solicitações", icon: FileCheck2 },
      ...(user?.role === "ADMIN"
        ? [{ id: "admin", label: "Administração", icon: Settings }]
        : []),
    ],
    [user],
  );
  if (loading) return <div className="loading">Carregando...</div>;
  if (!user) return <Login onReady={loadMe} />;
  if (user.mustChangePassword) return <ChangePassword done={loadMe} />;
  const cards = [
    { key: "PENDING", label: "Pendentes", icon: Clock3 },
    { key: "APPROVED", label: "Aprovadas", icon: CheckCircle2 },
    { key: "REJECTED", label: "Reprovadas", icon: XCircle },
    { key: "FOLLOW_UP", label: "Em acompanhamento", icon: RefreshCw },
    { key: "EXPIRED", label: "Expiradas", icon: Clock3 },
  ];
  return (
    <div className="app-shell">
      <aside>
        <div className="brand">
          <div className="brand-mark small">
            <ShieldCheck />
          </div>
          <div>
            <strong>Aprovações Lili</strong>
            <span>Controle interno</span>
          </div>
        </div>
        <nav>
          {nav.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              onClick={() => setTab(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        <div className="profile">
          <div className="avatar">{user.displayName.slice(0, 1)}</div>
          <div>
            <strong>{user.displayName}</strong>
            <span>{user.role}</span>
          </div>
          <button
            className="icon"
            aria-label="Sair"
            onClick={async () => {
              await api("/auth/logout", { method: "POST" });
              setUser(null);
            }}
          >
            <LogOut />
          </button>
        </div>
      </aside>
      <main className="content">
        <header className="topbar">
          <div>
            <p className="eyebrow">APROVAÇÕES</p>
            <h1>
              {tab === "dashboard"
                ? "Visão geral"
                : tab === "requests"
                  ? "Solicitações"
                  : "Administração"}
            </h1>
          </div>
          {tab !== "admin" && (
            <button
              className="primary"
              onClick={() => {
                setNotice("");
                setOpen(true);
              }}
            >
              <Plus />
              Nova aprovação
            </button>
          )}
        </header>
        {notice && <p className="success">{notice}</p>}
        {error && <p className="error">{error}</p>}
        {tab === "dashboard" && (
          <>
            <section className="stats">
              {cards.map(({ key, label, icon: Icon }) => (
                <article key={key}>
                  <div className={`stat-icon ${key.toLowerCase()}`}>
                    <Icon />
                  </div>
                  <div>
                    <span>{label}</span>
                    <strong>{dashboard.stats[key] || 0}</strong>
                  </div>
                </article>
              ))}
            </section>
            <section className="panel">
              <header>
                <h2>Solicitações recentes</h2>
                <button className="link" onClick={() => setTab("requests")}>
                  Ver histórico
                </button>
              </header>
              <RequestTable items={dashboard.recent} changed={refresh} />
            </section>
          </>
        )}
        {tab === "requests" && (
          <section className="panel">
            <header>
              <div>
                <h2>Histórico completo</h2>
                <p className="muted">
                  Acompanhe decisões, prazos e comprovantes.
                </p>
              </div>
            </header>
            <RequestTable items={items} changed={refresh} />
            <footer className="pagination">
              <span>{total} solicitação(ões)</span>
              <div>
                <button
                  className="icon"
                  disabled={page === 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  <ChevronLeft />
                </button>
                <span>Página {page}</span>
                <button
                  className="icon"
                  disabled={page * 25 >= total}
                  onClick={() => setPage((value) => value + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            </footer>
          </section>
        )}
        {tab === "admin" && <AdminPanel />}
        {open && (
          <NewRequest
            close={() => setOpen(false)}
            saved={() => {
              setNotice("Solicitação criada e encaminhada para aprovação.");
              refresh();
            }}
          />
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
