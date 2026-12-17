import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuthContext } from "../../context/AuthContext";
import { useLayoutMode } from "../../context/LayoutModeContext";
import { ROLES } from "../../constants/roles";
import { getAppClientContext } from "../../services/vpsApiClient";
import TrocarSenhaModal from "../../modules/auth/components/TrocarSenhaModal";
import WelcomeModal from "../../modules/auth/components/WelcomeModal";
import RetorninhoAssistant from "../../modules/serviceOrders/requests/components/RetorninhoAssistant";
import { obterStatusAutenticador } from "../../modules/auth/services/authService";
import {
	hasSeenWelcomeModal,
	WELCOME_MODAL_EVENT,
} from "../../modules/auth/utils/welcomeModalStorage";
import { ROUTES } from "../../router/routes";
import AuthenticatorModal from "./AuthenticatorModal";
import MelzFooter from "./MelzFooter";
import Sidebar from "./Sidebar";
import TechnicianPushPermissionPrompt from "./TechnicianPushPermissionPrompt";
import TechnicianLocationPresence from "./TechnicianLocationPresence";
import NativeLocationEnrollment from "./NativeLocationEnrollment";
import Topbar from "./Topbar";
import ViewportDiagnostics from "./ViewportDiagnostics";

const PAGE_TITLES = {
	[ROUTES.DASHBOARD]: "Dashboard",
	[ROUTES.ACERTO_ESTOQUE]: "Acerto de Estoque",
	[ROUTES.ESTOQUE_INTEGRADO]: "Estoque",
	[ROUTES.ESTOQUE_EQUIPAMENTOS]: "Equipamentos",
	[ROUTES.ESTOQUE_ONNET]: "Estoque Onnet",
	[ROUTES.ESTOQUE_BOLSA_TECNICO]: "Bolsa Técnico",
	[ROUTES.TECNICOS_AUDITORIA_BOLSA]: "Auditoria de Bolsa Técnico",
	[ROUTES.TECNICOS_AUDITORIA_RELATORIOS]: "Relatórios de Bolsa Técnico",
	[ROUTES.ESTOQUE_CONSULTA]: "Consulta de Estoque",
	[ROUTES.MAPA]: "Mapa O.S",
	[ROUTES.MAPS]: "Retiradas Maps",
	[ROUTES.MAPA_HISTORICO]: "Histórico do Mapa",
	[ROUTES.COLABORADORES]: "Colaboradores",
	[ROUTES.FERIAS]: "Gestão de Férias",
	[ROUTES.EQUIPAMENTOS]: "Equipamentos",
	[ROUTES.FERRAMENTAS]: "Ferramentas",
	[ROUTES.REGIONAIS]: "Regionais",
	[ROUTES.AGENTES]: "Agentes Autorizados",
	[ROUTES.AGENDA]: "Agenda",
	[ROUTES.AGENDAMENTOS]: "Central de Agendamentos",
	[ROUTES.ENTREGAS_TECNICOS]: "Entrega",
	[ROUTES.LOGISTICA]: "Logística",
	[ROUTES.VISITAS]: "Central de Visitas",
	[ROUTES.GESTAO_DUVIDAS]: "Gestão de Dúvidas",
	[ROUTES.RETIRADAS]: "Retiradas",
	[ROUTES.INTEGRACOES]: "Central de Integrações",
	[ROUTES.MENSAGERIA]: "Mensageria",
	[ROUTES.MENSAGERIA_API]: "API da Mensageria",
	[ROUTES.MENSAGERIA_FILA]: "Fila da Mensageria",
	[ROUTES.MENSAGERIA_ENVIADOS]: "Enviados da Mensageria",
	[ROUTES.MENSAGERIA_RELATORIOS]: "Relatórios da Mensageria",
	[ROUTES.MENSAGERIA_CONFIRMACAO_AGENDAMENTOS]: "Confirmação de Agendamentos",
	[ROUTES.MENSAGERIA_BACKLOG]: "Backlog da Mensageria",
	[ROUTES.MENSAGERIA_CALLBACK]: "Callback da Mensageria",
	[ROUTES.EVIDENCIAS]: "Evidências",
	[ROUTES.API_STATUS]: "APIs",
	[ROUTES.HUBSOFT_SETTINGS]: "Hubsoft",
	[ROUTES.CVORTEX_SETTINGS]: "Cvortex",
	[ROUTES.SENIOR_SETTINGS]: "Senior / Sapiens",
	[ROUTES.DATABASE_BACKUPS]: "Banco de Dados",
	[ROUTES.EMAIL_SETTINGS]: "E-mail do Sistema",
	[ROUTES.MERCADO_SETTINGS]: "Mercado",
	[ROUTES.AUDITORIA_LOGS]: "Logs de Auditoria",
	[ROUTES.EMPRESAS_TECNICOS]: "Empresas",
	[ROUTES.METAS]: "Metas",
	[ROUTES.RANKING]: "Ranking",
	[ROUTES.NOTIFICACOES]: "Notificações",
	[ROUTES.PUSH_SETTINGS]: "Push",
	[ROUTES.RELATORIOS]: "Central de Relatorios",
	[ROUTES.FERIADOS]: "Feriados e Calendario",
	[ROUTES.USUARIOS]: "Usuários",
	[ROUTES.REGRAS]: "Regras",
	[ROUTES.ORDENS_SERVICO_SOLICITACAO]: "Solicitação de O.S",
	[ROUTES.ORDENS_SERVICO_MACS]: "Atualizar MACs",
	[ROUTES.ORDENS_SERVICO_COMPROVANTE]: "Comprovante de devolução",
	[ROUTES.ENTREGA_LOJA]: "Entrega em Loja",
	[ROUTES.LOJA_HISTORICO]: "Histórico de entregas em loja",
	[ROUTES.LOJA_PROTOCOLOS]: "Protocolos de entrega em loja",
	[ROUTES.LOJA_LOJAS]: "Lojas",
	[ROUTES.ORDENS_SERVICO_LIBERACAO_PORTAS]: "Liberação de Portas",
};

const SIDEBAR_COLLAPSED_KEY = "retiradas-sidebar-collapsed";

const PageWrapper = ({ children }) => {
	const { pathname } = useLocation();
	const isAndroidApp = getAppClientContext().mode === "android";
	const title = PAGE_TITLES[pathname] ?? "Gestão Retiradas";
	const { currentUser, trocarSenhaObrigatorio } = useAuthContext();
	const isTechnician =
		String(currentUser?.role || "")
			.trim()
			.toLowerCase() === ROLES.TECNICO;
	const { isModernLayout } = useLayoutMode();
	const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
	const [authenticatorRequiredOpen, setAuthenticatorRequiredOpen] =
		useState(false);
	const [forcedWelcomeOpen, setForcedWelcomeOpen] = useState(false);
	const [welcomeClosedForUser, setWelcomeClosedForUser] = useState("");
	const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
		try {
			return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
		} catch {
			return false;
		}
	});

	useEffect(() => {
		try {
			window.localStorage.setItem(
				SIDEBAR_COLLAPSED_KEY,
				String(sidebarCollapsed),
			);
		} catch {
			// LocalStorage pode estar indisponível em modo privado/restrito.
		}
	}, [sidebarCollapsed]);

	useEffect(() => {
		const openWelcomeModal = () => setForcedWelcomeOpen(true);
		window.addEventListener(WELCOME_MODAL_EVENT, openWelcomeModal);
		return () => {
			window.removeEventListener(WELCOME_MODAL_EVENT, openWelcomeModal);
		};
	}, []);

	const content = children || <Outlet />;
	const currentWelcomeUserKey =
		currentUser?.uid || currentUser?.id || currentUser?.email || "";

	useEffect(() => {
		if (!currentUser || trocarSenhaObrigatorio || isTechnician) {
			Promise.resolve().then(() => setAuthenticatorRequiredOpen(false));
			return undefined;
		}
		let active = true;
		obterStatusAutenticador()
			.then((status) => {
				if (active) setAuthenticatorRequiredOpen(!status?.totpEnabled);
			})
			.catch(() => {
				if (active) setAuthenticatorRequiredOpen(false);
			});
		return () => {
			active = false;
		};
	}, [currentUser, isTechnician, trocarSenhaObrigatorio]);

	const showWelcomeModal =
		Boolean(currentUser) &&
		!trocarSenhaObrigatorio &&
		!authenticatorRequiredOpen &&
		(forcedWelcomeOpen ||
			(welcomeClosedForUser !== currentWelcomeUserKey &&
				!hasSeenWelcomeModal(currentUser)));

	return (
		<div
			className={
				isModernLayout
					? "flex min-h-dvh overflow-x-hidden bg-slate-100 lg:h-dvh lg:overflow-hidden"
					: "flex min-h-dvh overflow-x-hidden bg-gray-50 lg:h-dvh lg:overflow-hidden"
			}
		>
			<div
				className={`${sidebarCollapsed ? "w-16" : "w-60"} hidden h-full shrink-0 ${isModernLayout ? "shadow-sidebar" : "shadow-sm"} transition-[width] duration-200 lg:block`}
			>
				<Sidebar
					collapsed={sidebarCollapsed}
					onToggleCollapsed={() => setSidebarCollapsed((current) => !current)}
				/>
			</div>

			{mobileSidebarOpen ? (
				<div
					className="fixed inset-0 z-layout-sidebar lg:hidden"
					role="dialog"
					aria-modal="true"
				>
					<button
						type="button"
						className="absolute inset-0 bg-slate-950/55 backdrop-blur-sm"
						aria-label="Fechar menu"
						onClick={() => setMobileSidebarOpen(false)}
					/>
					<aside className="absolute inset-y-0 left-0 w-[min(86vw,320px)] max-w-full shadow-2xl">
						<Sidebar
							collapsed={false}
							onToggleCollapsed={() => setMobileSidebarOpen(false)}
							onNavigate={() => setMobileSidebarOpen(false)}
							variant="mobile"
						/>
					</aside>
					<button
						type="button"
						onClick={() => setMobileSidebarOpen(false)}
						className="absolute right-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/15 bg-white/15 text-white shadow-lg backdrop-blur"
						aria-label="Fechar menu"
						title="Fechar menu"
					>
						<X size={20} />
					</button>
				</div>
			) : null}

			<div className="flex min-h-dvh min-w-0 flex-1 flex-col overflow-hidden lg:min-h-0">
				<Topbar
					title={title}
					onOpenMobileMenu={() => setMobileSidebarOpen(true)}
				/>
				<main
					className={
						isModernLayout
							? "min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[radial-gradient(circle_at_top_left,rgba(255,107,0,0.08),transparent_34%),linear-gradient(180deg,#f8fafc_0%,#eef3f8_100%)] p-3 sm:p-4 lg:p-6"
							: "min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-4 lg:p-6"
					}
				>
					{content}
				</main>
				<MelzFooter
					className={isModernLayout ? "" : "border-gray-100 bg-white"}
				/>
			</div>

			{trocarSenhaObrigatorio && (
				<TrocarSenhaModal obrigatorio={true} onClose={() => {}} />
			)}
			{!isTechnician ? (
				<AuthenticatorModal
					open={authenticatorRequiredOpen}
					required={true}
					onClose={() => {}}
					onConfigured={() => setAuthenticatorRequiredOpen(false)}
				/>
			) : null}
			<WelcomeModal
				open={showWelcomeModal}
				user={currentUser}
				onClose={() => {
					setForcedWelcomeOpen(false);
					setWelcomeClosedForUser(currentWelcomeUserKey);
				}}
			/>
			{isAndroidApp && pathname !== ROUTES.APP && !trocarSenhaObrigatorio && !showWelcomeModal ? (
				<>
					<TechnicianPushPermissionPrompt />
					{isTechnician ? <NativeLocationEnrollment /> : null}
				</>
			) : null}
			{isAndroidApp ? <TechnicianLocationPresence /> : null}
			{isAndroidApp ? <RetorninhoAssistant /> : null}
			<ViewportDiagnostics />
		</div>
	);
};

export default PageWrapper;
