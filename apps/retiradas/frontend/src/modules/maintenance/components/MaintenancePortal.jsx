import {
	Activity,
	Network,
	Settings,
	ChevronLeft,
	ChevronRight,
	CalendarDays,
	CircleDashed,
	UsersRound,
	ScrollText,
	AlertTriangle,
	ArrowLeft,
	BarChart3,
	CheckCircle2,
	Clock3,
	Copy,
	Database,
	Download,
	ExternalLink,
	Gauge,
	History,
	LogOut,
	PackageCheck,
	Power,
	RefreshCw,
	Server,
	ShieldCheck,
	Smartphone,
	UploadCloud,
	Users,
	Eye,
	Wrench,
	XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Spinner from "../../../components/ui/Spinner";
import { useAuthContext } from "../../../context/AuthContext";
import LoginForm from "../../auth/components/LoginForm";
import {
	activateMaintenance,
	deactivateMaintenance,
	getMaintenanceDashboard,
	getMaintenanceHistory,
	getMobileAppDashboard,
	updateMobileAppReleaseNotes,
	uploadMobileApp,
} from "../services/maintenanceService";
import { getAppBuildInfo } from "../../../utils/appBuildInfo";
import AppPreview from "./AppPreview";
import { DEFAULT_MAINTENANCE_MESSAGE } from "./maintenanceMessage";
import logo from "../assets/revo-logo.webp";
import retorninho from "../assets/retorninho.png";
import "./maintenance.css";
import "./maintenanceV2.css";

function dateTime(value) {
	if (!value) return "-";
	return new Date(value).toLocaleString("pt-BR", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

function duration(seconds) {
	const value = Math.max(0, Number(seconds || 0));
	if (value < 60) return `${value}s`;
	const minutes = Math.floor(value / 60);
	if (minutes < 60) return `${minutes} min`;
	return `${Math.floor(minutes / 60)}h ${minutes % 60}min`;
}

function number(value) {
	return Number(value || 0).toLocaleString("pt-BR");
}

function fileSize(value) {
	const bytes = Number(value || 0);
	if (!bytes) return "0 B";
	const units = ["B", "KB", "MB", "GB"];
	const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
	return `${(bytes / 1024 ** index).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${units[index]}`;
}

function latencyRange(totals = {}) {
	const lower = Number(totals.p95_lower_bound_ms || 0);
	const upper = Number(totals.p95_upper_bound_ms || totals.p95_ms || 0);
	if (!upper) return "0 ms";
	if (!lower || lower >= upper) return `ate ${number(upper)} ms`;
	return `${number(lower)}-${number(upper)} ms`;
}

function Heading({ icon: Icon, title, subtitle, tone = "orange", children }) {
	return (
		<header className="panel-heading">
			<span className={"icon-tile " + tone}>
				<Icon size={20} />
			</span>
			<div>
				<h2>{title}</h2>
				<p>{subtitle}</p>
			</div>
			{children}
		</header>
	);
}

function MetricCard({ icon: Icon, label, value, note, tone = "blue" }) {
	return (
		<article className={"metric " + tone}>
			<span className={"icon-tile " + tone}>
				<Icon size={20} />
			</span>
			<div className="metric-content">
				<div className="metric-label">{label}</div>
				<strong className="metric-value">{value}</strong>
				<p className="metric-detail">{note}</p>
			</div>
		</article>
	);
}

function Bars({ items, downloads = false }) {
	const max = Math.max(1, ...items.map((item) => Number((downloads ? item.downloads : item.requests) || 0)));
	const visible = downloads ? items : items.slice(-24);
	if (!items.length) return <p className="empty">Ainda não há amostras nesta janela.</p>;
	return (
		<div
			className={downloads ? "chart downloads" : "chart"}
			role="group"
			aria-label={downloads ? "Downloads por dia" : "Requisições por hora"}
		>
			<div className="scale" aria-hidden="true">
				<span>{number(max)}</span>
				<span>0</span>
			</div>
			{visible.map((item, index) => {
				const value = Number((downloads ? item.downloads : item.requests) || 0);
				const errors = Number(item.errors_5xx || 0);
				const date = downloads ? new Date(item.day + "T12:00:00") : new Date(item.bucket);
				const label = downloads
					? date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })
					: date.toLocaleTimeString("pt-BR", { hour: "2-digit" });
				const tip = downloads
					? label + ": " + number(value) + " download(s)"
					: dateTime(item.bucket) + ": " + number(value) + " requisições · " + number(errors) + " erros 5xx";
				return (
					<div key={item.bucket || item.day} className="bar-cell" role="img" aria-label={tip} tabIndex={0}>
						<div className="bar-track">
							<span
								className="bar"
								style={{ height: Math.max(downloads ? 4 : 6, (value / max) * 100) + "%" }}
							>
								{errors > 0 ? <i /> : null}
							</span>
						</div>
						<small>{label}</small>
						<div
							className="bar-tip"
							style={{ "--position": Math.round(((index + 0.5) * 100) / visible.length) + "%" }}
							aria-hidden="true"
						>
							{tip}
						</div>
					</div>
				);
			})}
		</div>
	);
}

export function MonthlyVisitsChart({ items = [] }) {
	const max = Math.max(1, ...items.map((item) => Number(item.visits || 0)));
	return (
		<div className="month-grid" aria-label="Visitas por mês">
			{items.map((item) => (
				<div className="month-card" key={item.month}>
					<strong>{number(item.visits)}</strong>
					<small>{number(item.unique_visitors)} dispositivo(s)</small>
					<div className="progress">
						<span style={{ width: Math.max(4, (Number(item.visits || 0) / max) * 100) + "%" }} />
					</div>
					<b>
						{new Date(item.month + "-01T12:00:00").toLocaleDateString("pt-BR", {
							month: "short",
							year: "2-digit",
						})}
					</b>
				</div>
			))}
			{!items.length ? (
				<p className="empty">O histórico mensal aparecerá após os primeiros acessos.</p>
			) : null}
		</div>
	);
}

function ServiceInfo({ service }) {
	const disabled = service.status === "disabled";
	const online = service.status === "online";
	const degraded = service.status === "degraded";
	const Icon = online ? CheckCircle2 : disabled ? CircleDashed : degraded ? AlertTriangle : XCircle;
	const state = online
		? "Disponível"
		: disabled
			? "Opcional desativado"
			: degraded
				? "Degradado"
				: "Indisponível";
	return (
		<>
			<Icon className={"health-" + service.status} aria-label={state} size={16} />
			<strong>{service.name}</strong>
			<small>{online ? (service.details?.responseMs ?? "-") + " ms" : service.reason || state}</small>
		</>
	);
}

export function SystemTopology({ dashboard }) {
	const presence = dashboard?.presence || {};
	const status = dashboard?.status || {};
	const services = status.services || [];
	const onlineUsers = Number(presence.online_users || 0);
	const visibleUsers = Math.min(24, onlineUsers);
	const [selectedServiceId, setSelectedServiceId] = useState(null);
	const selectedService = services.find((service) => (service.id || service.name) === selectedServiceId);
	const offline = status.summary?.offline || services.filter((item) => item.status === "offline").length;
	const degraded = services.some((service) => service.status === "degraded");
	return (
		<section className="panel">
			<Heading
				icon={Network}
				title="Mapa operacional em tempo real"
				subtitle="Usuários ativos, entrada da aplicação e saúde dos serviços."
			>
				<span
					className={"status " + (offline ? "danger" : degraded ? "warn" : services.length ? "success" : "")}
				>
					{offline
						? offline + " indisponível(is)"
						: degraded
							? "Fluxo degradado"
							: services.length
								? "Fluxo estavel"
								: "Aguardando leitura"}
				</span>
			</Heading>
			<div className="topology">
				<div className="node users">
					<Users size={30} className="node-symbol" />
					<strong>{number(onlineUsers)} usuários online</strong>
					<div className="session-dots maintenance-user-cloud" aria-label={onlineUsers + " usuários ativos"}>
						{Array.from({ length: visibleUsers }, (_, i) => (
							<i key={i} />
						))}
						{!visibleUsers ? <small>Nenhuma sessão ativa agora</small> : null}
					</div>
				</div>
				<div className="connector" />
				<div className="core">
					<div className="node gateway">
						<img src={logo} alt="REVO" />
						<small>Gateway</small>
					</div>
					<div className="node db">
						<Database size={26} className="node-symbol" />
						<strong>PostgreSQL</strong>
						<small>
							<Server size={14} />
							API Retiradas
						</small>
					</div>
				</div>
				<div className="connector" />
				<div className="node-list">
					{services.slice(0, 6).map((service) => {
						const id = service.id || service.name;
						return (
							<button
								className="service-row"
								type="button"
								key={id}
								aria-pressed={id === selectedServiceId}
								onClick={() => setSelectedServiceId((current) => (current === id ? null : id))}
							>
								<ServiceInfo service={service} />
							</button>
						);
					})}
					{!services.length ? <p className="empty">Serviços aguardando leitura.</p> : null}
				</div>
			</div>
			{selectedService ? (
				<div className="service-detail" role="status">
					<small>SERVICO SELECIONADO</small>
					<strong>{selectedService.name}</strong>
					<p>
						{selectedService.status === "online"
							? "Resposta em " + (selectedService.details?.responseMs ?? "-") + " ms"
							: selectedService.reason || "Sem resposta disponível"}
					</p>
				</div>
			) : null}
		</section>
	);
}

function OverviewTab({ dashboard }) {
	const totals = dashboard?.metrics?.totals || {};
	const queries = dashboard?.metrics?.queries || {};
	const pool = dashboard?.metrics?.pool || {};
	const livePool = dashboard?.observability?.database || {};
	const operations = dashboard?.observability?.operations?.items || [];
	const integrations = operations.filter((item) => item.kind === "integration");
	const jobs = operations.filter((item) => item.kind === "job");
	const presence = dashboard?.presence || {};
	const status = dashboard?.status || {};
	const sw = dashboard?.serviceWorker || {};
	const p95Upper = Number(totals.p95_upper_bound_ms || totals.p95_ms || 0);
	const p95Tone = p95Upper > 2500 ? "red" : p95Upper > 1000 ? "orange" : "green";
	return (
		<div>
			<section className="metrics">
				<MetricCard
					icon={Server}
					label="APIs online"
					value={`${status.summary?.online || 0}/${status.summary?.total || 0}`}
					note={`${status.summary?.offline || 0} indisponível(is) · ${status.summary?.disabled || 0} opcional(is) desativada(s)`}
					tone={status.summary?.offline ? "red" : "green"}
				/>
				<MetricCard
					icon={Users}
					label="Usuários online"
					value={number(presence.online_users)}
					note="Ativos nos últimos 5 minutos"
					tone="green"
				/>
				<MetricCard
					icon={Eye}
					label="Visitas hoje"
					value={number(sw.visits_today)}
					note={`${number(sw.unique_visitors_today)} dispositivo(s) único(s)`}
					tone="blue"
				/>
				<MetricCard
					icon={CalendarDays}
					label="Visitas no mês"
					value={number(sw.visits_month)}
					note={`${number(sw.unique_visitors_month)} dispositivo(s) único(s)`}
					tone="blue"
				/>
				<MetricCard
					icon={ScrollText}
					label="Visitas registradas"
					value={number(sw.visits_total)}
					note={`${number(sw.unique_visitors_total)} dispositivo(s) no histórico`}
					tone="blue"
				/>
				<MetricCard
					icon={UsersRound}
					label="Pessoas no mês"
					value={number(presence.users_month)}
					note="Usuários autenticados no período"
					tone="green"
				/>
				<MetricCard
					icon={UsersRound}
					label="Pessoas no total"
					value={number(presence.users_total)}
					note="Usuários autenticados distintos"
					tone="green"
				/>
				<MetricCard
					icon={Activity}
					label="Requisições"
					value={number(totals.total_requests)}
					note={`Últimas ${dashboard.hours || 24} horas`}
				/>
				<MetricCard
					icon={Gauge}
					label="Requisições/min"
					value={number(totals.requests_per_minute)}
					note="Média da janela selecionada"
				/>
				<MetricCard
					icon={AlertTriangle}
					label="Erros 5xx"
					value={number(totals.errors_5xx)}
					note={`${number(totals.errors_4xx)} respostas 4xx operacionais · ${number(totals.expected_errors_4xx)} esperadas`}
					tone={Number(totals.errors_5xx) ? "red" : "green"}
				/>
				<MetricCard
					icon={Gauge}
					label="Latência p95"
					value={latencyRange(totals)}
					note={`Faixa estimada · média de ${number(totals.avg_ms)} ms`}
					tone={p95Tone}
				/>
				<MetricCard
					icon={Database}
					label="Consultas SQL"
					value={number(queries.total_queries)}
					note={`${number(queries.errors)} com erro`}
					tone={Number(queries.errors) ? "red" : "blue"}
				/>
				<MetricCard
					icon={Database}
					label="Pool PostgreSQL"
					value={`${number(livePool.inUse)}/${number(livePool.max)}`}
					note={`${number(livePool.waiting)} aguardando · ${number(livePool.idle)} ociosa(s)`}
					tone={Number(livePool.waiting) ? "orange" : "green"}
				/>
				<MetricCard
					icon={Clock3}
					label="Espera do pool"
					value={`${number(pool.wait_avg_ms)} ms`}
					note={`Máx. ${number(pool.wait_max_ms)} ms · ${number(pool.timeouts)} timeout(s)`}
					tone={Number(pool.timeouts) ? "red" : Number(pool.wait_max_ms) > 500 ? "orange" : "green"}
				/>
				<MetricCard
					icon={Download}
					label="Resposta HTTP"
					value={fileSize(totals.response_bytes)}
					note={`P50 ${number(totals.p50_ms)} ms · P99 ${number(totals.p99_ms)} ms`}
				/>
				<MetricCard
					icon={Smartphone}
					label="Service worker"
					value={number(sw.clients)}
					note={`${number(sw.failures)} falha(s) crítica(s) · ${number(sw.network_failures)} oscilação(ões) de rede`}
					tone={Number(sw.failures) ? "red" : Number(sw.network_failures) ? "orange" : "green"}
				/>
			</section>

			<SystemTopology dashboard={dashboard} />
			<div className="split chart-split">
				<section className="panel">
					<Heading
						icon={BarChart3}
						title="Visitas por mês"
						subtitle="Acessos consolidados sem manter logs individuais indefinidamente."
					/>
					<MonthlyVisitsChart items={sw.monthly_visits || []} />
				</section>
				<section className="panel">
					<Heading
						icon={Activity}
						title="Volume e quedas"
						subtitle="Requisições agrupadas por hora; marcação vermelha indica erro 5xx."
					/>
					<Bars items={dashboard?.metrics?.timeline || []} />
				</section>
			</div>
			<div className="split">
				<section className="panel">
					<Heading
						icon={Settings}
						title="Serviços monitorados"
						subtitle="Resposta atual das integrações e componentes internos."
					/>
					<div className="service-grid">
						{(status.services || []).map((service) => (
							<div className="service-row" key={service.id || service.name}>
								<ServiceInfo service={service} />
							</div>
						))}
						{!status.services?.length ? <p className="empty">Serviços aguardando leitura.</p> : null}
					</div>
				</section>
				<section className="panel">
					<Heading
						icon={Smartphone}
						title="PWA e service worker"
						subtitle="Versões, ativações e falhas de navegação."
					/>
					<div className="panel-body">
						<div className="mini-metrics">
							<div>
								<small>Eventos</small>
								<strong>{number(sw.total)}</strong>
							</div>
							<div>
								<small>Clientes</small>
								<strong>{number(sw.clients)}</strong>
							</div>
							<div>
								<small>Falhas críticas</small>
								<strong className={Number(sw.failures) ? "count-bad" : "green-text"}>
									{number(sw.failures)}
								</strong>
							</div>
						</div>
						<h3>Versões e últimos eventos</h3>
						<ul className="event-list">
							{(sw.versions || []).map((item) => (
								<li key={item.version}>
									<code>{item.version}</code>
									<span>{item.events} eventos</span>
									<time>{dateTime(item.last_seen_at)}</time>
								</li>
							))}
						</ul>
						{!sw.versions?.length ? (
							<p className="empty">A telemetria aparecerá quando os PWA atualizarem.</p>
						) : null}
					</div>
				</section>
			</div>
			<section className="panel">
				<Heading
					icon={Activity}
					title="Rotas com maior impacto"
					subtitle="Rotas acessadas no período, consolidadas sem registrar acessos individuais."
				/>
				<div className="table-wrap" tabIndex={0}>
					<table>
						<thead>
							<tr>
								<th scope="col">Método</th>
								<th scope="col">Rota</th>
								<th scope="col">Acessos</th>
								<th scope="col">Média</th>
								<th scope="col">P95</th>
								<th scope="col">Erros 5xx</th>
							</tr>
						</thead>
						<tbody>
							{(dashboard?.metrics?.topRoutes || []).map((item) => (
								<tr key={`${item.method}-${item.route}`}>
									<td>
										<b className={"method " + item.method.toLowerCase()}>{item.method}</b>
									</td>
									<td>
										<code className="route">{item.route}</code>
									</td>
									<td>{number(item.requests)}</td>
									<td>{number(item.avg_ms)} ms</td>
									<td className={item.p95_ms > 1000 ? "high-latency" : ""}>{number(item.p95_ms)} ms</td>
									<td className={Number(item.errors_5xx) ? "count-bad" : ""}>{number(item.errors_5xx)}</td>
								</tr>
							))}
						</tbody>
					</table>
					{!(dashboard?.metrics?.topRoutes || []).length ? (
						<p className="empty">As rotas aparecerão após os primeiros acessos ao sistema.</p>
					) : null}
				</div>
			</section>

			<div className="split">
				<section className="panel">
					<Heading
						icon={ExternalLink}
						title="Integrações externas"
						subtitle="Tempos agregados por provedor e etapa, sem payloads ou identificadores."
					/>
					<div className="table-wrap" tabIndex={0}>
						<table>
							<thead>
								<tr>
									<th scope="col">Provedor</th>
									<th scope="col">Etapa</th>
									<th scope="col">Chamadas</th>
									<th scope="col">P95</th>
									<th scope="col">Falhas</th>
									<th scope="col">Timeouts</th>
								</tr>
							</thead>
							<tbody>
								{integrations.map((item) => (
									<tr key={`${item.name}-${item.stage}`}>
										<td>
											<b>{item.name}</b>
										</td>
										<td>{item.stage}</td>
										<td>{number(item.calls)}</td>
										<td className={item.p95_ms > 1000 ? "high-latency" : ""}>{number(item.p95_ms)} ms</td>
										<td className={Number(item.failures) ? "count-bad" : ""}>{number(item.failures)}</td>
										<td className={Number(item.timeouts) ? "count-bad" : ""}>{number(item.timeouts)}</td>
									</tr>
								))}
							</tbody>
						</table>
						{!integrations.length ? (
							<p className="empty">Ainda não há execuções de integrações nesta janela.</p>
						) : null}
					</div>
				</section>
				<section className="panel">
					<Heading
						icon={Clock3}
						title="Jobs críticos"
						subtitle="Duração, volume processado e falhas das sincronizações observadas."
					/>
					<div className="table-wrap" tabIndex={0}>
						<table>
							<thead>
								<tr>
									<th scope="col">Job</th>
									<th scope="col">Etapa</th>
									<th scope="col">Execuções</th>
									<th scope="col">P95</th>
									<th scope="col">Processados</th>
									<th scope="col">Falhas</th>
								</tr>
							</thead>
							<tbody>
								{jobs.map((item) => (
									<tr key={`${item.name}-${item.stage}`}>
										<td>
											<b>{item.name}</b>
										</td>
										<td>{item.stage}</td>
										<td>{number(item.calls)}</td>
										<td className={item.p95_ms > 1000 ? "high-latency" : ""}>{number(item.p95_ms)} ms</td>
										<td>{number(item.processed)}</td>
										<td className={Number(item.failures) ? "count-bad" : ""}>{number(item.failures)}</td>
									</tr>
								))}
							</tbody>
						</table>
						{!jobs.length ? <p className="empty">Ainda não há execuções de jobs nesta janela.</p> : null}
					</div>
				</section>
			</div>
		</div>
	);
}

function ControlTab({ state, onChanged }) {
	const [form, setForm] = useState({
		message: DEFAULT_MAINTENANCE_MESSAGE,
		reason: "",
		duration: "60",
		unit: "minutes",
		redirectEnabled: false,
		redirectUrl: "",
		confirmation: "",
	});
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");

	const submit = async (event) => {
		event.preventDefault();
		setSaving(true);
		setError("");
		try {
			const multiplier = form.unit === "hours" ? 60 : 1;
			await activateMaintenance({
				...form,
				durationMinutes: form.duration ? Number(form.duration) * multiplier : null,
			});
			setForm((current) => ({ ...current, confirmation: "" }));
			await onChanged();
		} catch (caught) {
			setError(caught.message || "Não foi possível ativar a manutenção.");
		} finally {
			setSaving(false);
		}
	};

	const deactivate = async () => {
		setSaving(true);
		setError("");
		try {
			await deactivateMaintenance();
			await onChanged();
		} catch (caught) {
			setError(caught.message || "Não foi possível liberar o sistema.");
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className={state?.active ? "active-layout" : "control-layout"}>
			<section className="panel current-state">
				<Heading
					icon={state?.active ? Wrench : CheckCircle2}
					title="Estado atual"
					subtitle="Disponibilidade do sistema"
					tone={state?.active ? "amber" : "green"}
				/>
				<div className="panel-body">
					<div className={"state-display" + (state?.active ? " pending" : "")}>
						<i className="dot" />
						{state?.active ? "Site em manutenção" : "Operação liberada"}
					</div>
					{state?.active ? (
						<>
							<p>Ativa desde {dateTime(state.startedAt)}</p>
							{state.message ? <p className="active-message">{state.message}</p> : null}
							{state.scheduledEndAt ? (
								<p>
									<b>Retorno automático em {dateTime(state.scheduledEndAt)}</b>
								</p>
							) : null}
							{state.redirectEnabled ? <p>Redirecionamento: {state.redirectUrl}</p> : null}
							<button className="button primary full" type="button" onClick={deactivate} disabled={saving}>
								<Power size={19} />
								Encerrar manutenção
							</button>
							{error ? (
								<p className="alert-error" role="alert">
									{error}
								</p>
							) : null}
						</>
					) : (
						<p>Todas as páginas e APIs estão disponíveis.</p>
					)}
				</div>
			</section>
			{!state?.active ? (
				<section className="panel">
					<Heading
						icon={Power}
						title="Ativar manutenção global"
						subtitle="Todos os acessos, exceto este painel, receberão a página de manutenção."
						tone="red"
					/>
					<form className="panel-body" onSubmit={submit}>
						<label>
							<span>Mensagem para os usuários</span>
							<textarea
								value={form.message}
								onChange={(event) => setForm({ ...form, message: event.target.value })}
								rows={3}
								maxLength={600}
								required
							/>
						</label>
						<label>
							<span>Motivo interno</span>
							<input
								value={form.reason}
								onChange={(event) => setForm({ ...form, reason: event.target.value })}
								placeholder="Ex.: Atualização do banco e reinício das APIs"
								maxLength={600}
							/>
						</label>
						<div className="field-grid">
							<label>
								<span>Tempo automático</span>
								<input
									type="number"
									min="1"
									value={form.duration}
									onChange={(event) => setForm({ ...form, duration: event.target.value })}
								/>
							</label>
							<label>
								<span>Unidade</span>
								<select
									value={form.unit}
									onChange={(event) => setForm({ ...form, unit: event.target.value })}
								>
									<option value="minutes">Minutos</option>
									<option value="hours">Horas</option>
								</select>
							</label>
						</div>
						<div className="toggle-box">
							<label className="check-label">
								<input
									type="checkbox"
									checked={form.redirectEnabled}
									onChange={(event) => setForm({ ...form, redirectEnabled: event.target.checked })}
								/>
								<span>
									<b>Redirecionar usuários</b>
									<small>Use durante a migração para outro domínio.</small>
								</span>
							</label>
							{form.redirectEnabled ? (
								<label>
									<span>Endereço de destino</span>
									<div className="url-field">
										<ExternalLink size={18} />
										<input
											type="url"
											value={form.redirectUrl}
											onChange={(event) => setForm({ ...form, redirectUrl: event.target.value })}
											placeholder="https://novo-dominio.exemplo.com.br"
											required
										/>
									</div>
								</label>
							) : null}
						</div>
						<div className="danger-box">
							<div className="danger-title">
								<AlertTriangle size={21} />
								<div>
									<strong>Confirmação obrigatória</strong>
									<p>
										Digite <b>MANUTENCAO</b> para bloquear o sistema.
									</p>
								</div>
							</div>
							<input
								id="confirmation"
								aria-label="Confirmação de manutenção"
								value={form.confirmation}
								onChange={(event) => setForm({ ...form, confirmation: event.target.value })}
								placeholder="MANUTENCAO"
								autoComplete="off"
							/>
						</div>
						{error ? (
							<p className="alert-error" role="alert">
								{error}
							</p>
						) : null}
						<button
							className="button danger full"
							type="submit"
							disabled={saving || form.confirmation.trim().toUpperCase() !== "MANUTENCAO"}
						>
							<Power size={20} />
							{saving ? "Ativando..." : "Ativar manutenção"}
						</button>
					</form>
				</section>
			) : null}
		</div>
	);
}
function HistoryTab({ history, page, onPage }) {
	const pages = Math.max(1, Math.ceil(Number(history?.total || 0) / Number(history?.limit || 10)));
	return (
		<section className="panel">
			<Heading
				icon={History}
				title="Histórico de manutenções"
				subtitle="Responsável, período, duração e forma de encerramento."
			/>
			<div className="history-list">
				{(history?.items || []).map((item) => (
					<article className="history-item" key={item.id}>
						<span className={"icon-tile " + (item.ended_at ? "green" : "amber")}>
							{item.ended_at ? <CheckCircle2 size={19} /> : <Clock3 size={19} />}
						</span>
						<div className="history-content">
							<div className="history-top">
								<div>
									<h3>{item.reason || "Manutenção do sistema"}</h3>
									<p>{item.message}</p>
								</div>
								<span className={"status " + (item.ended_at ? "success" : "warn")}>
									{item.ended_at ? "Finalizada" : "Em andamento"}
								</span>
							</div>
							<dl className="history-details">
								<div>
									<dt>Início</dt>
									<dd>{dateTime(item.started_at)}</dd>
								</div>
								<div>
									<dt>Fim</dt>
									<dd>{dateTime(item.ended_at)}</dd>
								</div>
								<div>
									<dt>Duração</dt>
									<dd>{item.ended_at ? duration(item.duration_seconds) : "Em andamento"}</dd>
								</div>
								<div>
									<dt>Responsável</dt>
									<dd>{item.started_by_name || "Sistema"}</dd>
								</div>
								<div>
									<dt>Encerramento</dt>
									<dd>
										{item.ended_reason === "AUTO"
											? "Automático"
											: item.ended_reason === "MANUAL"
												? "Manual"
												: "-"}
									</dd>
								</div>
							</dl>
						</div>
					</article>
				))}
				{!history?.items?.length ? <p className="empty">Nenhuma manutenção registrada.</p> : null}
			</div>
			<footer className="pagination">
				<button
					className="button secondary"
					type="button"
					disabled={page <= 1}
					onClick={() => onPage(page - 1)}
				>
					<ChevronLeft size={16} />
					Anterior
				</button>
				<span>
					Página {page} de {pages}
				</span>
				<button
					type="button"
					className="button secondary"
					disabled={page >= pages}
					onClick={() => onPage(page + 1)}
				>
					Próxima
					<ChevronRight size={16} />
				</button>
			</footer>
		</section>
	);
}

function AppTab() {
	const [data, setData] = useState(null);
	const [loadingApp, setLoadingApp] = useState(true);
	const [uploading, setUploading] = useState(false);
	const [savingNotes, setSavingNotes] = useState(false);
	const [notesDraft, setNotesDraft] = useState("");
	const [message, setMessage] = useState("");
	const [copied, setCopied] = useState(false);
	const [form, setForm] = useState({ apk: null, versionName: "", versionCode: "", notes: "" });

	const loadApp = useCallback(async () => {
		setLoadingApp(true);
		setMessage("");
		try {
			const next = await getMobileAppDashboard();
			setData(next);
			setNotesDraft(next?.active?.notes || "");
		} catch (caught) {
			setMessage(caught.message || "Falha ao carregar os dados do aplicativo.");
		} finally {
			setLoadingApp(false);
		}
	}, []);

	useEffect(() => {
		loadApp();
	}, [loadApp]);

	const submit = async (event) => {
		event.preventDefault();
		const uploadForm = event.currentTarget;
		if (!form.apk) {
			setMessage("Selecione o arquivo APK assinado.");
			return;
		}
		setUploading(true);
		setMessage("");
		try {
			await uploadMobileApp(form);
			setForm({ apk: null, versionName: "", versionCode: "", notes: "" });
			uploadForm.reset();
			await loadApp();
			setMessage("Nova versao publicada. O link de download ja foi atualizado.");
		} catch (caught) {
			setMessage(caught.message || "Nao foi possivel publicar o APK.");
		} finally {
			setUploading(false);
		}
	};

	const saveNotes = async () => {
		if (!data?.active?.id) return;
		setSavingNotes(true);
		setMessage("");
		try {
			await updateMobileAppReleaseNotes(data.active.id, notesDraft);
			await loadApp();
			setMessage(
				"Novidades da versao atualizadas. Elas ja estao disponiveis no aplicativo e no rodape do site.",
			);
		} catch (caught) {
			setMessage(caught.message || "Nao foi possivel salvar as novidades.");
		} finally {
			setSavingNotes(false);
		}
	};

	if (loadingApp && !data) return <Spinner fullScreen={false} />;
	const metrics = data?.metrics || {};
	const active = data?.active;
	const officialDownloadUrl = data?.downloadUrl ? new URL(data.downloadUrl, window.location.origin).href : "";
	return (
		<>
			<section className="metrics app-metrics">
				<MetricCard
					icon={Download}
					label="Downloads"
					value={number(metrics.totalDownloads)}
					note={`${number(metrics.todayDownloads)} hoje`}
					tone="blue"
				/>
				<MetricCard
					icon={Smartphone}
					label="Online pelo app"
					value={number(metrics.online_android_users)}
					note="Ativos nos últimos 5 minutos"
					tone="green"
				/>
				<MetricCard
					icon={Activity}
					label="GPS em tempo real"
					value={number(metrics.live_tracking_users)}
					note={`${number(metrics.enrolled_devices)} aparelho(s) ativado(s)`}
					tone="green"
				/>
				<MetricCard
					icon={Users}
					label="Usuários no app hoje"
					value={number(metrics.android_users_today)}
					note={`${number(metrics.android_sessions_today)} sessão(ões)`}
					tone="blue"
				/>
				<MetricCard
					icon={PackageCheck}
					label="Versão publicada"
					value={active?.versionName || "Nenhuma"}
					note={
						active ? `${fileSize(active.fileSize)} · ${dateTime(active.uploadedAt)}` : "Envie o primeiro APK"
					}
					tone={active ? "green" : "orange"}
				/>
			</section>
			{message ? (
				<div className="app-feedback" role="status">
					{message}
				</div>
			) : null}
			<div className="split release-layout">
				<section className="panel">
					<Heading
						icon={Smartphone}
						title="Aplicativo publicado"
						subtitle="Este é o arquivo entregue pelo link oficial."
						tone="blue"
					>
						{active ? (
							<span className="status success">
								<CheckCircle2 size={14} />
								Atual
							</span>
						) : null}
					</Heading>
					<div className="panel-body">
						{active ? (
							<>
								<div className="release">
									<span className="icon-tile green large">
										<PackageCheck size={30} />
									</span>
									<div>
										<small>VERSÃO ATUAL</small>
										<h3 className="release-number">{active.versionName}</h3>
										<p>
											Código {active.versionCode || "-"} · {fileSize(active.fileSize)}
										</p>
									</div>
								</div>
								<dl className="detail-list">
									<div>
										<dt>SHA-256</dt>
										<dd>
											<code>{active.sha256}</code>
										</dd>
									</div>
									<div>
										<dt>Publicado por</dt>
										<dd>{active.uploadedByName}</dd>
									</div>
									<div>
										<dt>Último download</dt>
										<dd>{dateTime(active.lastDownloadAt)}</dd>
									</div>
								</dl>
								<label className="published-notes">
									<span>Novidades desta versão</span>
									<small>
										Escreva uma melhoria por linha. Este texto aparece no aplicativo após a atualização.
									</small>
									<textarea
										rows={6}
										maxLength={1000}
										value={notesDraft}
										onChange={(event) => setNotesDraft(event.target.value)}
										placeholder={"Layout móvel corrigido\nMaps mais fácil de usar\nMelhorias de estabilidade"}
									/>
								</label>
								<button
									className="button primary full"
									type="button"
									disabled={savingNotes}
									onClick={saveNotes}
								>
									<PackageCheck size={19} />
									{savingNotes ? "Salvando..." : "Salvar novidades"}
								</button>
								<div className="share-link">
									<label htmlFor="maintenance-app-link">Link oficial para compartilhar</label>
									<div className="input-group">
										<input id="maintenance-app-link" value={officialDownloadUrl} readOnly />
										<button
											className="button secondary"
											type="button"
											onClick={async () => {
												await navigator.clipboard.writeText(officialDownloadUrl);
												setCopied(true);
												window.setTimeout(() => setCopied(false), 1800);
											}}
											title="Copiar link"
										>
											<Copy size={17} />
											{copied ? "Copiado" : "Copiar"}
										</button>
									</div>
								</div>
								<a className="button primary full" href={officialDownloadUrl}>
									<Download size={19} />
									Baixar APK atual
								</a>
							</>
						) : (
							<p className="empty">
								Nenhum APK publicado. Use o formulário ao lado para liberar a primeira versão.
							</p>
						)}
					</div>
				</section>
				<AppPreview active={active} draft={form} notesDraft={notesDraft} />
				<section className="panel">
					<Heading
						icon={UploadCloud}
						title="Publicar nova versão"
						subtitle="O link muda de forma atômica e a versão anterior permanece no histórico."
						tone="blue"
					/>
					<form className="panel-body" onSubmit={submit}>
						<label className="upload-zone">
							<span className="icon-tile blue large">
								<UploadCloud size={25} />
							</span>
							<span>
								<b>{form.apk?.name || "Selecionar APK assinado"}</b>
								<small>Arquivo .apk de até 120 MB</small>
							</span>
							<input
								className="sr-only"
								type="file"
								accept=".apk,application/vnd.android.package-archive"
								onChange={(event) => setForm({ ...form, apk: event.target.files?.[0] || null })}
								required
							/>
						</label>
						<div className="field-grid">
							<label>
								<span>Versão</span>
								<input
									value={form.versionName}
									onChange={(event) => setForm({ ...form, versionName: event.target.value })}
									placeholder="Ex.: 1.0.2"
									required
								/>
							</label>
							<label>
								<span>Código</span>
								<input
									type="number"
									min="1"
									value={form.versionCode}
									onChange={(event) => setForm({ ...form, versionCode: event.target.value })}
									placeholder="Ex.: 102"
									required
								/>
							</label>
						</div>
						<label>
							<span>Notas da versão</span>
							<textarea
								rows={3}
								maxLength={1000}
								value={form.notes}
								onChange={(event) => setForm({ ...form, notes: event.target.value })}
								placeholder="Principais alterações desta versão"
							/>
						</label>
						<button className="button primary full" type="submit" disabled={uploading}>
							<UploadCloud size={19} />
							{uploading ? "Publicando..." : "Publicar e atualizar link"}
						</button>
					</form>
				</section>
			</div>
			<section className="panel">
				<Heading
					icon={BarChart3}
					title="Downloads nos últimos 14 dias"
					subtitle="Contagem agregada, sem armazenar IP ou histórico individual."
				/>
				<Bars items={data?.timeline || []} downloads />
			</section>
			<section className="panel">
				<Heading
					icon={History}
					title="Histórico de versões"
					subtitle="Auditoria das publicações e respectivos downloads."
				/>
				<div className="table-wrap" tabIndex={0}>
					<table>
						<thead>
							<tr>
								<th scope="col">Versão</th>
								<th scope="col">Publicada em</th>
								<th scope="col">Tamanho</th>
								<th scope="col">Downloads</th>
								<th scope="col">Responsável</th>
								<th scope="col">Estado</th>
							</tr>
						</thead>
						<tbody>
							{(data?.releases || []).map((item) => (
								<tr key={item.id} className={item.active ? "current-release" : ""}>
									<td>
										<b>{item.versionName}</b>
										<small className="table-small">Código {item.versionCode || "-"}</small>
									</td>
									<td>{dateTime(item.uploadedAt)}</td>
									<td>{fileSize(item.fileSize)}</td>
									<td>{number(item.downloadCount)}</td>
									<td>{item.uploadedByName}</td>
									<td>
										<span className={item.active ? "status success" : "status"}>
											{item.active ? "Atual" : "Anterior"}
										</span>
									</td>
								</tr>
							))}
						</tbody>
					</table>
					{!(data?.releases || []).length ? <p className="empty">Nenhuma versão publicada.</p> : null}
				</div>
			</section>
		</>
	);
}

function portalHealth(dashboard, error, refreshing) {
	if (dashboard?.state?.active) return ["Em manutenção", "danger"];
	const { summary, services = [] } = dashboard?.status || {};
	if (!summary?.total || error) {
		return [refreshing && !error ? "Verificando serviços" : "Sem leitura", "warn"];
	}
	const offline = Number(summary.offline);
	if (offline === 1) {
		const service = services.find((item) => item.status === "offline");
		const name = service?.id === "hubsoft" ? "HubSoft" : service?.name || "Um serviço";
		const partial = Number(summary.online) > 0 && service?.id === "hubsoft";
		return [`${partial ? "Sistema em operação · " : ""}${name} indisponível`, partial ? "warn" : "danger"];
	}
	if (offline > 1) return [`${offline} de ${summary.total} serviços indisponíveis`, "danger"];
	if (services.some((item) => item.status === "degraded")) return ["Fluxo degradado", "warn"];
	return ["Sistema online", "success"];
}

export default function MaintenancePortal() {
	const { currentUser, realUser, loading, signOut } = useAuthContext();
	const [dashboard, setDashboard] = useState(null);
	const [historyData, setHistoryData] = useState(null);
	const [historyPage, setHistoryPage] = useState(1);
	const [activeTab, setActiveTab] = useState("overview");
	const [hours, setHours] = useState(24);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState("");
	const authenticatedUser = realUser || currentUser;
	const isAdmin = String(authenticatedUser?.role || "").toLowerCase() === "admin";

	const load = useCallback(async () => {
		if (!isAdmin) return;
		setRefreshing(true);
		setError("");
		try {
			setDashboard(await getMaintenanceDashboard(hours));
		} catch (caught) {
			setError(caught.message || "Falha ao carregar o painel.");
		} finally {
			setRefreshing(false);
		}
	}, [hours, isAdmin]);

	useEffect(() => {
		load();
	}, [load]);
	useEffect(() => {
		if (!isAdmin || activeTab !== "history") return;
		getMaintenanceHistory({ page: historyPage, limit: 10 })
			.then(setHistoryData)
			.catch((caught) => setError(caught.message));
	}, [activeTab, historyPage, isAdmin]);
	useEffect(() => {
		if (!isAdmin) return undefined;
		const timer = window.setInterval(load, 30_000);
		return () => window.clearInterval(timer);
	}, [isAdmin, load]);

	const tabItems = useMemo(
		() => [
			{ id: "overview", label: "Visão geral", icon: Activity },
			{ id: "app", label: "Aplicativo", icon: Smartphone },
			{ id: "control", label: "Controle", icon: Power },
			{ id: "history", label: "Histórico", icon: History },
		],
		[],
	);

	if (loading) return <Spinner fullScreen />;
	if (!currentUser) return <LoginForm redirectTo="/maintenance" />;
	if (!isAdmin)
		return (
			<main className="maintenance-denied">
				<ShieldCheck size={42} />
				<h1>Acesso exclusivo para administradores</h1>
				<p>Sua conta esta autenticada, mas nao possui o cargo Admin.</p>
				<button type="button" onClick={signOut}>
					<LogOut size={18} />
					Sair desta conta
				</button>
			</main>
		);

	function navigateTabs(event) {
		const index = tabItems.findIndex((item) => item.id === activeTab);
		const next = {
			ArrowRight: (index + 1) % tabItems.length,
			ArrowLeft: (index + tabItems.length - 1) % tabItems.length,
			Home: 0,
			End: tabItems.length - 1,
		}[event.key];
		if (!Number.isInteger(next)) return;
		event.preventDefault();
		event.currentTarget.querySelectorAll("button")[next].focus();
		setActiveTab(tabItems[next].id);
	}
	const [status, tone] = portalHealth(dashboard, error, refreshing);
	return (
		<div className="revo-maintenance">
			<a className="skip" href="#maintenance-main">
				Ir ao conteúdo
			</a>
			<div className="shell">
				<aside className="sidebar">
					<div className="brand">
						<img src={logo} alt="REVO" />
					</div>
					<div className="sidebar-caption">CENTRAL DE MANUTENÇÃO</div>
					<nav className="side-nav" aria-label="Navegação da central">
						{tabItems.map(({ id, label, icon: Icon }) => (
							<button
								key={id}
								type="button"
								aria-current={activeTab === id ? "page" : undefined}
								className={activeTab === id ? "active" : ""}
								onClick={() => setActiveTab(id)}
							>
								<Icon size={18} />
								{label}
							</button>
						))}
					</nav>
					<div className="side-footer">
						<i className={"dot " + tone} /> REVO <span className="muted">· Central</span>
					</div>
				</aside>
				<div className="workspace">
					<header className="topbar">
						<div className="top-title">
							<span className="icon-tile blue">
								<Settings size={21} />
							</span>
							<div>
								<strong>Central de Manutenção</strong>
								<small>Retiradas · {getAppBuildInfo().environment}</small>
							</div>
						</div>
						<div className="top-actions">
							<span className={"status " + tone} role="status">
								<i className="dot" />
								{status}
							</span>
							<Link
								to="/"
								className="button secondary"
								title="Voltar ao sistema"
								aria-label="Voltar ao sistema"
							>
								<ArrowLeft size={18} />
								<span>Voltar ao sistema</span>
							</Link>
							<button
								className="button secondary icon-button"
								type="button"
								onClick={signOut}
								title="Sair"
								aria-label="Sair"
							>
								<LogOut size={19} />
							</button>
						</div>
					</header>
					<main id="maintenance-main">
						<section className="hero">
							<div className="hero-copy">
								<img src={logo} alt="REVO" className="hero-logo" />
								<h1>
									Saúde do <span>sistema</span>
								</h1>
								<p>Acompanhe APIs, banco, PWA, quedas e janelas de manutenção em um único lugar.</p>
								<div className="hero-stripe" />
							</div>
							<div className="hero-art">
								<img src={retorninho} alt="Retorninho, mascote do REVO" />
							</div>
						</section>
						<div className="toolbar">
							<div className="tabs" role="tablist" aria-label="Seções da central" onKeyDown={navigateTabs}>
								{tabItems.map(({ id, label, icon: Icon }) => (
									<button
										key={id}
										id={"tab-" + id}
										type="button"
										role="tab"
										aria-controls={"section-" + id}
										aria-selected={id === activeTab}
										tabIndex={id === activeTab ? 0 : -1}
										onClick={() => setActiveTab(id)}
									>
										<Icon size={17} />
										{label}
									</button>
								))}
							</div>
							<div className="period">
								<select
									aria-label="Período"
									value={hours}
									onChange={(event) => setHours(Number(event.target.value))}
								>
									<option value={6}>Últimas 6 horas</option>
									<option value={24}>Últimas 24 horas</option>
									<option value={168}>Últimos 7 dias</option>
									<option value={720}>Últimos 30 dias</option>
								</select>
								<button
									className="button secondary icon-button"
									type="button"
									title="Atualizar dados"
									aria-label="Atualizar dados"
									onClick={load}
									disabled={refreshing}
								>
									<RefreshCw size={18} className={refreshing ? "animate-spin" : ""} />
								</button>
							</div>
						</div>
						{error ? (
							<div className="alert-error" role="alert">
								<AlertTriangle size={18} />
								{error}
							</div>
						) : null}
						{!dashboard && refreshing ? <Spinner fullScreen={false} /> : null}
						{tabItems.map(({ id }) => (
							<section
								key={id}
								role="tabpanel"
								id={"section-" + id}
								aria-labelledby={"tab-" + id}
								hidden={activeTab !== id}
								tabIndex={0}
							>
								{activeTab === id ? (
									<>
										{dashboard && activeTab === "overview" ? <OverviewTab dashboard={dashboard} /> : null}
										{dashboard && activeTab === "control" ? (
											<ControlTab state={dashboard.state} onChanged={load} />
										) : null}
										{activeTab === "app" ? <AppTab /> : null}
										{activeTab === "history" ? (
											<HistoryTab
												history={historyData || dashboard?.history}
												page={historyPage}
												onPage={setHistoryPage}
											/>
										) : null}
									</>
								) : null}
							</section>
						))}
						<footer className="page-footer">REVO · Central de Manutenção</footer>
					</main>
				</div>
			</div>
		</div>
	);
}
