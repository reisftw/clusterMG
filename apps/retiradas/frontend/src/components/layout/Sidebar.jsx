import {
	BadgeDollarSign,
	BarChart3,
	BellRing,
	Bot,
	Boxes,
	Building2,
	CalendarCheck,
	CalendarClock,
	CalendarDays,
	CalendarRange,
	ChevronDown,
	ClipboardCheck,
	ClipboardList,
	Clock,
	Database,
	DoorOpen,
	FileCheck2,
	FileClock,
	FileSearch,
	FileText,
	Files,
	History,
	LayoutDashboard,
	ListChecks,
	Mail,
	Map,
	MapPin,
	MapPinned,
	MessageCircle,
	MessageCircleReply,
	MessagesSquare,
	MonitorPlay,
	PackageCheck,
	PackagePlus,
	PackageSearch,
	PanelLeftClose,
	PanelLeftOpen,
	Phone,
	Plug,
	Search,
	Send,
	Server,
	Settings,
	ShieldCheck,
	SlidersHorizontal,
	Star,
	Store,
	Target,
	Truck,
	Trophy,
	UserCog,
	UserSquare2,
	Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { getRoleLabel, hasAnyPermission } from "../../constants/roles";
import { useAuthContext } from "../../context/AuthContext";
import { useLayoutMode } from "../../context/LayoutModeContext";
import { buscarEstatisticasAtendimento } from "../../modules/atendimento/services/atendimentoService";
import { ROUTES, cityPages } from "../../router/routes";
import { obterContadoresNotificacoes } from "../../services/internalNotificationsService";
import { subscribeRealtimeTopics } from "../../services/realtimeEvents";

const NAV_ITEMS = [
	...cityPages.map(page=>({...page,cityPage:true,icon:MapPin})),
	{
		label: "Acerto de Estoque",
		path: ROUTES.ACERTO_ESTOQUE,
		icon: Boxes,
		permission: [
			"view_acerto_estoque",
			"estoque.acerto_estoque.view",
			"estoque.acerto_estoque.manage",
		],
	},
	{
		label: "Equipamentos",
		path: ROUTES.ESTOQUE_EQUIPAMENTOS,
		icon: PackageSearch,
		permission: [
			"view_estoque_integrado",
			"estoque.equipamentos.view",
			"estoque.equipamentos.manage",
		],
	},
	{
		label: "Visão patrimonial",
		path: ROUTES.PATRIMONIO_VISAO_GERAL,
		icon: LayoutDashboard,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Clientes patrimoniais",
		path: ROUTES.PATRIMONIO_CLIENTES,
		icon: Users,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Movimentações",
		path: ROUTES.PATRIMONIO_MOVIMENTACOES,
		icon: History,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Mapa patrimonial",
		path: ROUTES.PATRIMONIO_MAPA,
		icon: MapPinned,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Inteligência patrimonial",
		path: ROUTES.PATRIMONIO_INTELIGENCIA,
		icon: Target,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Administração patrimonial",
		path: ROUTES.PATRIMONIO_ADMINISTRACAO,
		icon: ShieldCheck,
		permission: ["patrimonio.audit.view", "patrimonio.manage", "estoque.equipamentos.manage"],
	},
	{
		label: "Relatórios",
		path: ROUTES.PATRIMONIO_RELATORIOS,
		icon: FileText,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Equipamentos recebidos",
		path: ROUTES.RECEBIMENTOS_CAD,
		icon: PackageCheck,
		permission: ["estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Auditoria de MACs",
		path: ROUTES.AUDITORIA_MAC,
		icon: FileCheck2,
		permission: ["patrimonio.view","estoque.equipamentos.view","estoque.equipamentos.manage","manage_equipamentos"],
	},
	{
		label: "Conciliação",
		path: ROUTES.PATRIMONIO_CONCILIACAO,
		icon: FileCheck2,
		permission: ["patrimonio.view","estoque.equipamentos.view","estoque.equipamentos.manage","patrimonio.manage","manage_equipamentos"],
	},
	{
		label: "Modelos",
		path: ROUTES.PATRIMONIO_MODELOS,
		icon: PackageCheck,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Equipamentos recuperados",
		path: ROUTES.PATRIMONIO_RECUPERADOS,
		icon: PackageCheck,
		permission: ["view_estoque_integrado", "estoque.equipamentos.view", "estoque.equipamentos.manage"],
	},
	{
		label: "Onnet",
		path: ROUTES.ESTOQUE_ONNET,
		icon: PackagePlus,
		permission: [
			"view_estoque_integrado",
			"estoque.equipamentos.view",
			"estoque.equipamentos.manage",
		],
	},
	{
		label: "Bolsa Técnico",
		path: ROUTES.TECNICOS_AUDITORIA_BOLSA,
		icon: PackageSearch,
		permission: [
			"tecnicos.auditoria_bolsa.view",
			"tecnicos.auditoria_bolsa.manage",
		],
	},
	{
		label: "Relatórios",
		path: ROUTES.TECNICOS_AUDITORIA_RELATORIOS,
		icon: BarChart3,
		permission: [
			"tecnicos.auditoria_bolsa.view",
			"tecnicos.auditoria_bolsa.manage",
		],
	},
	{
		label: "Consulta",
		path: ROUTES.ESTOQUE_CONSULTA,
		icon: Search,
		permission: ["view_estoque_integrado", "estoque.consulta.view"],
	},
	{
		label: "Dashboard",
		path: ROUTES.DASHBOARD,
		icon: LayoutDashboard,
		permission: ["view_dashboard", "destaque.dashboard.view"],
		featured: true,
	},
	{
		label: "Maps",
		path: ROUTES.MAPS,
		icon: MapPin,
		permission: ["retiradas.maps.v2.access"],
		featured: true,
	},
	{
		label: "Diário",
		path: ROUTES.DIARIO,
		icon: ClipboardList,
		permission: [
			"view_diario",
			"destaque.diario.view",
			"destaque.diario.manage",
		],
		featured: true,
	},
	{
		label: "Mapa O.S",
		path: ROUTES.MAPA,
		icon: Map,
		permission: ["view_mapa", "destaque.mapa_os.view"],
		featured: true,
	},
	{
		label: "Central de visitas",
		path: ROUTES.MAPS_VISITS,
		icon: MapPinned,
		permission: ["retiradas.maps.v2.view_tracks"],
	},
	{
		label: "Atualizações",
		path: ROUTES.MAPAS_ATUALIZACOES,
		icon: Clock,
		permission: ["view_mapa", "destaque.mapa_os.view"],
	},
	{
		label: "Histórico do Mapa",
		path: ROUTES.MAPA_HISTORICO,
		icon: FileClock,
		permission: ["view_mapa", "destaque.mapa_os.view"],
	},
	{
		label: "Metas",
		path: ROUTES.METAS,
		icon: Target,
		permission: ["view_metas", "destaque.metas.view", "destaque.metas.manage"],
		featured: true,
	},
	{
		label: "Ranking",
		path: ROUTES.RANKING,
		icon: Trophy,
		permission: ["view_metas", "destaque.metas.view", "destaque.metas.manage"],
		featured: true,
	},
	{
		label: "Colaboradores",
		path: ROUTES.COLABORADORES,
		icon: UserSquare2,
		permission: [
			"manage_colaboradores",
			"equipe.colaboradores.view",
			"equipe.colaboradores.manage",
		],
	},
	{
		label: "Férias",
		path: ROUTES.FERIAS,
		icon: CalendarDays,
		permission: [
			"request_ferias",
			"equipe.ferias.view",
			"equipe.ferias.manage",
		],
	},
	{
		label: "Regionais",
		path: ROUTES.REGIONAIS,
		icon: MapPin,
		permission: [
			"view_regionais",
			"configuracao.regionais.view",
			"configuracao.regionais.manage",
		],
	},
	{
		label: "Agentes",
		path: ROUTES.AGENTES,
		icon: Star,
		permission: [
			"view_agentes",
			"configuracao.agentes.view",
			"configuracao.agentes.manage",
		],
	},
	{
		label: "Agenda da Equipe",
		path: ROUTES.AGENDA,
		icon: CalendarRange,
		permission: ["view_agenda", "equipe.agenda.view", "equipe.agenda.manage"],
	},
	{
		label: "Agendamentos",
		path: ROUTES.AGENDAMENTOS,
		icon: CalendarClock,
		permission: [
			"view_agendamentos",
			"cliente.agendamentos.view",
			"cliente.agendamentos.manage",
		],
		featured: true,
	},
	{
		label: "Entrega",
		path: ROUTES.ENTREGAS_TECNICOS,
		icon: PackageCheck,
		permission: [
			"view_entregas_tecnicos",
			"tecnicos.entrega_tecnicos.view",
			"tecnicos.entrega_tecnicos.manage",
		],
	},
	{
		label: "Movimentações",
		path: ROUTES.MOVIMENTACOES,
		icon: PackageSearch,
		permission: ["movimentacoes.view", "movimentacoes.manage"],
	},
	{
		label: "Solicitação",
		path: ROUTES.ORDENS_SERVICO_SOLICITACAO,
		icon: Send,
		permission: ["service_orders.requests.create"],
	},
	{
		label: "Atualizar MACs",
		path: ROUTES.ORDENS_SERVICO_MACS,
		icon: FileCheck2,
		permission: ["patrimonio.manage","estoque.equipamentos.manage","manage_equipamentos"],
	},
	{
		label: "Comprovante",
		path: ROUTES.ORDENS_SERVICO_COMPROVANTE,
		icon: FileCheck2,
		permission: ["service_orders.return_receipts.create"],
	},
	{
		label: "Nova entrega",
		path: ROUTES.LOJA_NOVA_ENTREGA,
		icon: Building2,
		permission: ["loja.entregas.create"],
	},
	{
		label: "Minhas entregas",
		path: ROUTES.LOJA_MINHAS_ENTREGAS,
		icon: History,
		permission: ["loja.entregas.mine"],
	},
	{
		label: "Entregas da loja",
		path: ROUTES.LOJA_ENTREGAS,
		icon: Store,
		permission: ["loja.entregas.store", "loja.historico.view"],
	},
	{
		label: "Lojas",
		path: ROUTES.LOJA_LOJAS,
		icon: Building2,
		permission: ["loja.lojas.manage"],
	},
	{
		label: "Cancelamentos",
		path: ROUTES.ORDENS_SERVICO_CANCELAMENTOS,
		icon: ClipboardCheck,
		permission: [
			"service_orders.cancellations.view",
			"service_orders.cancellations.manage",
			"manage_metas",
			"view_metas",
		],
	},
	{
		label: "Multas",
		path: ROUTES.ORDENS_SERVICO_MULTAS,
		icon: BadgeDollarSign,
		permission: [
			"service_orders.fines.view",
			"service_orders.fines.simulate",
			"manage_metas",
			"view_metas",
		],
	},
	{
		label: "Recuperação de ativos",
		path: ROUTES.ORDENS_SERVICO_RECUPERACAO_ATIVOS,
		icon: PackageCheck,
		permission: [
			"service_orders.asset_recovery.view",
			"tecnicos.auditoria_bolsa.view",
			"tecnicos.auditoria_bolsa.manage",
			"movimentacoes.view",
			"movimentacoes.manage",
		],
	},
	{
		label: "Remoção",
		path: ROUTES.ORDENS_SERVICO_REMOCAO,
		icon: ClipboardList,
		permission: ["manage_metas","destaque.metas.manage"],
	},
	{
		label: "Auditoria",
		path: ROUTES.ORDENS_SERVICO_AUDITORIA,
		icon: ClipboardCheck,
		permission: [
			"service_orders.asset_recovery.view",
			"tecnicos.auditoria_bolsa.view",
			"tecnicos.auditoria_bolsa.manage",
			"movimentacoes.view",
			"movimentacoes.manage",
		],
	},
	{
		label: "Liberação de Portas",
		path: ROUTES.ORDENS_SERVICO_LIBERACAO_PORTAS,
		icon: DoorOpen,
		permission: ["liberacao_portas.view"],
	},
	{
		label: "Logística",
		path: ROUTES.LOGISTICA,
		icon: Truck,
		permission: [
			"view_logistica",
			"logistica.logistica.view",
			"logistica.logistica.manage",
		],
	},
	{
		label: "Casos",
		path: ROUTES.ATENDIMENTO_CASOS,
		icon: MessagesSquare,
		permission: ["atendimento.casos.view", "atendimento.casos.manage"],
	},
	{
		label: "Técnicos WhatsApp",
		path: ROUTES.ATENDIMENTO_TECNICOS,
		icon: UserCog,
		permission: ["atendimento.tecnicos.view", "atendimento.tecnicos.manage"],
	},
	{
		label: "Avaliação",
		path: ROUTES.ATENDIMENTO_AVALIACOES,
		icon: Star,
		permission: ["atendimento.avaliacoes.manage"],
	},
	{
		label: "Configurações",
		path: ROUTES.ATENDIMENTO_CONFIGURACOES,
		icon: Settings,
		permission: [
			"atendimento.configuracoes.view",
			"atendimento.configuracoes.manage",
		],
	},
	{
		label: "Templates",
		path: ROUTES.ATENDIMENTO_TEMPLATES,
		icon: Files,
		permission: ["atendimento.templates.manage"],
	},
	{
		label: "Logs",
		path: ROUTES.ATENDIMENTO_LOGS,
		icon: ClipboardList,
		permission: ["atendimento.logs.view"],
	},
	{
		label: "Mensagens",
		path: ROUTES.ATENDIMENTO_MENSAGENS,
		icon: MessagesSquare,
		permission: ["atendimento.logs.view"],
	},
	{
		label: "Feriados",
		path: ROUTES.FERIADOS,
		icon: CalendarCheck,
		permission: [
			"manage_feriados",
			"equipe.feriados.view",
			"equipe.feriados.manage",
		],
	},
	{
		label: "Usuários",
		path: ROUTES.USUARIOS,
		icon: Users,
		permission: [
			"manage_users",
			"configuracao.usuarios.view",
			"configuracao.usuarios.manage",
		],
	},
	{
		label: "Cargos e Permissões",
		path: ROUTES.CARGOS_PERMISSOES,
		icon: ShieldCheck,
		permission: [
			"manage_roles",
			"configuracao.cargos_permissoes.view",
			"configuracao.cargos_permissoes.manage",
		],
	},
	{
		label: "Integrações",
		path: ROUTES.INTEGRACOES,
		icon: Plug,
		permission: [
			"view_integracoes",
			"configuracao.integracoes.view",
			"configuracao.integracoes.manage",
		],
	},
	{
		label: "Configurações de Envio",
		path: ROUTES.MENSAGERIA,
		icon: MessageCircle,
		permission: [
			"manage_mensageria",
			"mensageria.email_config.view",
			"mensageria.email_config.manage",
		],
	},
	{
		label: "API",
		path: ROUTES.MENSAGERIA_API,
		icon: Server,
		permission: [
			"manage_mensageria",
			"mensageria.api.view",
			"mensageria.api.manage",
		],
	},
	{
		label: "Fila",
		path: ROUTES.MENSAGERIA_FILA,
		icon: Clock,
		permission: [
			"manage_mensageria",
			"mensageria.fila.view",
			"mensageria.fila.manage",
		],
	},
	{
		label: "Enviados",
		path: ROUTES.MENSAGERIA_ENVIADOS,
		icon: Send,
		permission: ["view_mensageria", "mensageria.enviados.view"],
	},
	{
		label: "Evidências",
		path: ROUTES.EVIDENCIAS,
		icon: FileSearch,
		permission: [
			"evidencias.view",
			"evidencias.manage",
			"view_mensageria",
			"manage_mensageria",
		],
	},
	{
		label: "Relatórios",
		path: ROUTES.MENSAGERIA_RELATORIOS,
		icon: BarChart3,
		permission: ["view_mensageria_relatorios", "mensageria.relatorios.view"],
	},
	{
		label: "Confirmação de Agendamentos",
		path: ROUTES.MENSAGERIA_CONFIRMACAO_AGENDAMENTOS,
		icon: ShieldCheck,
		permission: [
			"view_confirmacao_agendamentos",
			"mensageria.confirmacao_agendamentos.view",
			"mensageria.confirmacao_agendamentos.manage",
		],
	},
	{
		label: "Backlog",
		path: ROUTES.MENSAGERIA_BACKLOG,
		icon: ListChecks,
		permission: [
			"view_mensageria",
			"mensageria.backlog.view",
			"mensageria.backlog.manage",
		],
	},
	{
		label: "Callback",
		path: ROUTES.MENSAGERIA_CALLBACK,
		icon: MessageCircleReply,
		permission: [
			"manage_mensageria",
			"mensageria.callback.view",
			"mensageria.callback.manage",
		],
	},
	{
		label: "Tentativas",
		path: ROUTES.TENTATIVAS,
		icon: Phone,
		permission: [
			"tentativas.visualizar",
			"tentativas.executar",
			"tentativas.distribuir",
		],
		featured: true,
	},
	{
		label: "Visão geral",
		path: ROUTES.RETORNINHO,
		icon: Bot,
		permission: ["retorninho.view"],
	},
	{
		label: "Notificações",
		path: ROUTES.NOTIFICACOES,
		icon: BellRing,
		permission: [
			"manage_general_settings",
			"configuracao.notificacoes.view",
			"configuracao.notificacoes.manage",
		],
	},
	{
		label: "Push",
		path: ROUTES.PUSH_SETTINGS,
		icon: Send,
		permission: ["configuracao.push.view", "configuracao.push.manage"],
	},
	{
		label: "Geral",
		path: ROUTES.CONFIGURACOES_GERAIS,
		icon: SlidersHorizontal,
		permission: [
			"manage_general_settings",
			"configuracao.geral.view",
			"configuracao.geral.manage",
		],
	},
	{
		label: "APIs",
		path: ROUTES.API_STATUS,
		icon: Server,
		permission: [
			"manage_api_status",
			"configuracao.apis.view",
			"configuracao.apis.manage",
		],
	},
	{
		label: "Hubsoft",
		path: ROUTES.HUBSOFT_SETTINGS,
		icon: Plug,
		permission: [
			"manage_integracoes",
			"configuracao.hubsoft.view",
			"configuracao.hubsoft.manage",
		],
	},
	{
		label: "Cvortex",
		path: ROUTES.CVORTEX_SETTINGS,
		icon: MessageCircle,
		permission: [
			"manage_integracoes",
			"configuracao.cvortex.view",
			"configuracao.cvortex.manage",
		],
	},
	{
		label: "Senior / Sapiens",
		path: ROUTES.SENIOR_SETTINGS,
		icon: Database,
		permission: [
			"manage_integracoes",
			"configuracao.senior.view",
			"configuracao.senior.manage",
		],
	},
	{
		label: "Banco de Dados",
		path: ROUTES.DATABASE_BACKUPS,
		icon: Database,
		permission: [
			"manage_database_backups",
			"configuracao.banco_dados.view",
			"configuracao.banco_dados.manage",
		],
	},
	{
		label: "E-mail",
		path: ROUTES.EMAIL_SETTINGS,
		icon: Mail,
		permission: [
			"manage_email",
			"configuracao.email.view",
			"configuracao.email.manage",
		],
	},
	{
		label: "WhatsApp",
		path: ROUTES.WHATSAPP_SETTINGS,
		icon: MessageCircle,
		permission: ["whatsapp.visualizar", "whatsapp.diagnostico"],
	},
	{
		label: "Logs de Auditoria",
		path: ROUTES.AUDITORIA_LOGS,
		icon: FileSearch,
		permission: ["configuracao.auditoria.view"],
	},
	{
		label: "Cadastro",
		path: ROUTES.EMPRESAS_TECNICOS,
		icon: Building2,
		permission: [
			"view_empresas_tecnicos",
			"empresas.cadastro.view",
			"empresas.cadastro.manage",
		],
	},
	{
		label: "Documentos Pendentes",
		path: ROUTES.DOCUMENTOS_PENDENTES,
		icon: FileClock,
		permission: [
			"view_documentos",
			"administrativo.documentos.view",
			"administrativo.documentos.manage",
		],
	},
	{
		label: "Tratativas",
		path: ROUTES.DOCUMENTOS_TRATATIVAS,
		icon: FileClock,
		permission: [
			"view_documentos_tratativas",
			"administrativo.documentos.view",
			"administrativo.documentos.manage",
		],
	},
	{
		label: "Documentos - Histórico",
		path: ROUTES.DOCUMENTOS_HISTORICO,
		icon: Files,
		permission: [
			"view_documentos",
			"administrativo.documentos.view",
			"administrativo.documentos.manage",
		],
	},
	{
		label: "Documentos Aprovados",
		path: ROUTES.DOCUMENTOS_APROVADOS,
		icon: FileCheck2,
		permission: [
			"view_documentos",
			"administrativo.documentos.view",
			"administrativo.documentos.manage",
		],
	},
	{
		label: "Documentos - Regras de Aprovação",
		path: ROUTES.DOCUMENTOS_CONFIGURACAO,
		icon: Settings,
		permission: ["manage_documentos", "administrativo.documentos.manage"],
	},
	{
		label: "Relatórios",
		path: ROUTES.DOCUMENTOS_RELATORIOS,
		icon: BarChart3,
		permission: [
			"view_documentos_relatorios",
			"administrativo.relatorios.view",
		],
	},
	{
		label: "Insumos - Estoque",
		path: ROUTES.INSUMOS_ADMINISTRATIVOS,
		icon: PackagePlus,
		permission: [
			"manage_insumos_administrativos",
			"administrativo.insumos.manage",
		],
	},
	{
		label: "Insumos - Requisições",
		path: ROUTES.INSUMOS_REQUISICOES,
		icon: ClipboardList,
		permission: ["view_insumos_requisicoes"],
	},
	{
		label: "Imóveis",
		path: ROUTES.IMOVEIS_ADMINISTRATIVOS,
		icon: Building2,
		permission: [
			"view_imoveis_administrativos",
			"administrativo.imoveis.view",
			"administrativo.imoveis.manage",
		],
	},
	{
		label: "Imóveis - Contratos",
		path: ROUTES.IMOVEIS_ADMINISTRATIVOS_CONTRATOS,
		icon: Files,
		permission: [
			"view_imoveis_administrativos",
			"administrativo.imoveis.view",
			"administrativo.imoveis.manage",
		],
	},
	{
		label: "Imóveis - Histórico",
		path: ROUTES.IMOVEIS_ADMINISTRATIVOS_HISTORICO,
		icon: FileClock,
		permission: [
			"view_imoveis_administrativos",
			"administrativo.imoveis.view",
			"administrativo.imoveis.manage",
		],
	},
	{
		label: "Imóveis - Relatórios",
		path: ROUTES.IMOVEIS_ADMINISTRATIVOS_RELATORIOS,
		icon: BarChart3,
		permission: [
			"view_imoveis_administrativos",
			"administrativo.imoveis.view",
			"administrativo.imoveis.manage",
		],
	},
];

const MODERN_FEATURED_ORDER = [
	ROUTES.DASHBOARD,
	ROUTES.MAPS,
	ROUTES.DIARIO,
	ROUTES.MAPA,
	ROUTES.METAS,
	ROUTES.RANKING,
];
const MODERN_MENU_ORDER = [
	ROUTES.MAPA,
	ROUTES.MAPS,
	ROUTES.MAPS_VISITS,
	ROUTES.MAPAS_ATUALIZACOES,
	ROUTES.MAPA_HISTORICO,
	ROUTES.EMPRESAS_TECNICOS,
	ROUTES.AGENDAMENTOS,
	ROUTES.ORDENS_SERVICO_SOLICITACAO,
	ROUTES.ORDENS_SERVICO_MACS,
	ROUTES.ORDENS_SERVICO_COMPROVANTE,
	ROUTES.ORDENS_SERVICO_CANCELAMENTOS,
	ROUTES.ORDENS_SERVICO_MULTAS,
	ROUTES.ORDENS_SERVICO_RECUPERACAO_ATIVOS,
	ROUTES.ORDENS_SERVICO_AUDITORIA,
	ROUTES.ORDENS_SERVICO_REMOCAO,
	ROUTES.ENTREGAS_TECNICOS,
	ROUTES.MOVIMENTACOES,
	ROUTES.TECNICOS_AUDITORIA_BOLSA,
	ROUTES.TECNICOS_AUDITORIA_RELATORIOS,
	ROUTES.ESTOQUE_BOLSA_TECNICO,
	ROUTES.LOGISTICA,
	ROUTES.ATENDIMENTO_CASOS,
	ROUTES.ATENDIMENTO_TECNICOS,
	ROUTES.ATENDIMENTO_AVALIACOES,
	ROUTES.ATENDIMENTO_CONFIGURACOES,
	ROUTES.ATENDIMENTO_TEMPLATES,
	ROUTES.ATENDIMENTO_LOGS,
	ROUTES.ATENDIMENTO_MENSAGENS,
	ROUTES.ESTOQUE_EQUIPAMENTOS,
	ROUTES.PATRIMONIO_VISAO_GERAL,
	ROUTES.PATRIMONIO_CLIENTES,
	ROUTES.PATRIMONIO_MOVIMENTACOES,
	ROUTES.PATRIMONIO_MAPA,
	ROUTES.PATRIMONIO_INTELIGENCIA,
	ROUTES.PATRIMONIO_ADMINISTRACAO,
	ROUTES.PATRIMONIO_RELATORIOS,
	ROUTES.PATRIMONIO_RECUPERADOS,
	ROUTES.PATRIMONIO_CONCILIACAO,
	ROUTES.AUDITORIA_MAC,
	ROUTES.PATRIMONIO_MODELOS,
	ROUTES.RECEBIMENTOS_CAD,
	ROUTES.ESTOQUE_CONSULTA,
	ROUTES.ESTOQUE_ONNET,
	ROUTES.ACERTO_ESTOQUE,
	ROUTES.DOCUMENTOS_PENDENTES,
	ROUTES.DOCUMENTOS_TRATATIVAS,
	ROUTES.DOCUMENTOS_HISTORICO,
	ROUTES.DOCUMENTOS_APROVADOS,
	ROUTES.DOCUMENTOS_CONFIGURACAO,
	ROUTES.DOCUMENTOS_RELATORIOS,
	ROUTES.INSUMOS_ADMINISTRATIVOS,
	ROUTES.INSUMOS_REQUISICOES,
	ROUTES.IMOVEIS_ADMINISTRATIVOS,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_CONTRATOS,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_HISTORICO,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_RELATORIOS,
	ROUTES.COLABORADORES,
	ROUTES.AGENDA,
	ROUTES.FERIADOS,
	ROUTES.FERIAS,
	ROUTES.MENSAGERIA_ENVIADOS,
	ROUTES.EVIDENCIAS,
	ROUTES.MENSAGERIA_RELATORIOS,
	ROUTES.MENSAGERIA_CONFIRMACAO_AGENDAMENTOS,
	ROUTES.MENSAGERIA_FILA,
	ROUTES.MENSAGERIA_BACKLOG,
	ROUTES.MENSAGERIA_CALLBACK,
	ROUTES.MENSAGERIA_API,
	ROUTES.MENSAGERIA,
	ROUTES.CONFIGURACOES_GERAIS,
	ROUTES.NOTIFICACOES,
	ROUTES.PUSH_SETTINGS,
	ROUTES.REGIONAIS,
	ROUTES.USUARIOS,
	ROUTES.AGENTES,
	ROUTES.INTEGRACOES,
	ROUTES.API_STATUS,
	ROUTES.HUBSOFT_SETTINGS,
	ROUTES.CVORTEX_SETTINGS,
	ROUTES.SENIOR_SETTINGS,
	ROUTES.DATABASE_BACKUPS,
	ROUTES.EMAIL_SETTINGS,
	ROUTES.WHATSAPP_SETTINGS,
	ROUTES.AUDITORIA_LOGS,
];

const ADMINISTRATIVO_DOCUMENTOS_PATHS = [
	ROUTES.DOCUMENTOS_PENDENTES,
	ROUTES.DOCUMENTOS_TRATATIVAS,
	ROUTES.DOCUMENTOS_HISTORICO,
	ROUTES.DOCUMENTOS_APROVADOS,
	ROUTES.DOCUMENTOS_CONFIGURACAO,
];

const ADMINISTRATIVO_IMOVEIS_PATHS = [
	ROUTES.IMOVEIS_ADMINISTRATIVOS,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_CONTRATOS,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_HISTORICO,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_RELATORIOS,
];

const ADMINISTRATIVO_INSUMOS_PATHS = [
	ROUTES.INSUMOS_ADMINISTRATIVOS,
];

const TECNICOS_AUDITORIA_PATHS = [
	ROUTES.TECNICOS_AUDITORIA_BOLSA,
	ROUTES.TECNICOS_AUDITORIA_RELATORIOS,
];

const TECNICOS_EMPRESAS_PATHS = [ROUTES.EMPRESAS_TECNICOS];

const LOGISTICA_EQUIPAMENTOS_PATHS = [
	ROUTES.ESTOQUE_EQUIPAMENTOS,
	ROUTES.PATRIMONIO_VISAO_GERAL,
	ROUTES.PATRIMONIO_CLIENTES,
	ROUTES.PATRIMONIO_MOVIMENTACOES,
	ROUTES.PATRIMONIO_MAPA,
	ROUTES.PATRIMONIO_INTELIGENCIA,
	ROUTES.PATRIMONIO_ADMINISTRACAO,
	ROUTES.PATRIMONIO_RELATORIOS,
	ROUTES.PATRIMONIO_RECUPERADOS,
	ROUTES.PATRIMONIO_CONCILIACAO,
	ROUTES.AUDITORIA_MAC,
	ROUTES.PATRIMONIO_MODELOS,
	ROUTES.RECEBIMENTOS_CAD,
];

const LOGISTICA_ESTOQUE_PATHS = [
	ROUTES.ESTOQUE_CONSULTA,
	ROUTES.ESTOQUE_ONNET,
	ROUTES.ACERTO_ESTOQUE,
	ROUTES.INSUMOS_REQUISICOES,
];

const HIDDEN_RETIRADAS_MENU_PATHS = new Set([
	ROUTES.EMPRESAS_TECNICOS,
	ROUTES.ENTREGAS_TECNICOS,
	ROUTES.TECNICOS_AUDITORIA_BOLSA,
	ROUTES.TECNICOS_AUDITORIA_RELATORIOS,
	ROUTES.ACERTO_ESTOQUE,
	ROUTES.INSUMOS_REQUISICOES,
	ROUTES.DOCUMENTOS_PENDENTES,
	ROUTES.DOCUMENTOS_TRATATIVAS,
	ROUTES.DOCUMENTOS_HISTORICO,
	ROUTES.DOCUMENTOS_APROVADOS,
	ROUTES.DOCUMENTOS_CONFIGURACAO,
	ROUTES.DOCUMENTOS_RELATORIOS,
	ROUTES.INSUMOS_ADMINISTRATIVOS,
	ROUTES.IMOVEIS_ADMINISTRATIVOS,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_CONTRATOS,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_HISTORICO,
	ROUTES.IMOVEIS_ADMINISTRATIVOS_RELATORIOS,
]);

const CLIENTE_MENSAGERIA_PATHS = [
	ROUTES.MENSAGERIA_ENVIADOS,
	ROUTES.EVIDENCIAS,
	ROUTES.MENSAGERIA_RELATORIOS,
	ROUTES.MENSAGERIA_CONFIRMACAO_AGENDAMENTOS,
	ROUTES.MENSAGERIA_FILA,
	ROUTES.MENSAGERIA_BACKLOG,
	ROUTES.MENSAGERIA_CALLBACK,
	ROUTES.MENSAGERIA_API,
	ROUTES.MENSAGERIA,
];

const ATENDIMENTO_PATHS = [
	ROUTES.ATENDIMENTO_CASOS,
	ROUTES.ATENDIMENTO_TECNICOS,
	ROUTES.ATENDIMENTO_AVALIACOES,
	ROUTES.ATENDIMENTO_CONFIGURACOES,
	ROUTES.ATENDIMENTO_TEMPLATES,
	ROUTES.ATENDIMENTO_LOGS,
	ROUTES.ATENDIMENTO_MENSAGENS,
];

const LOJA_PATHS = [
	ROUTES.ENTREGA_LOJA,
	ROUTES.LOJA_NOVA_ENTREGA,
	ROUTES.LOJA_MINHAS_ENTREGAS,
	ROUTES.LOJA_ENTREGAS,
	ROUTES.LOJA_HISTORICO,
	ROUTES.LOJA_PROTOCOLOS,
	ROUTES.LOJA_LOJAS,
];

const DEVELOPMENT_PATHS = [
	ROUTES.RETORNINHO,
	...LOJA_PATHS,
	...ATENDIMENTO_PATHS,
];

const MENU_GROUPS = [
	{
		id: "mapas",
		label: "Mapas",
		icon: Map,
		paths: [ROUTES.MAPA, ROUTES.MAPS, ROUTES.MAPS_VISITS, ROUTES.MAPAS_ATUALIZACOES, ROUTES.MAPA_HISTORICO],
	},
	{
		id: "cliente",
		label: "Cliente",
		icon: Users,
		paths: [ROUTES.AGENDAMENTOS],
	},
	{
		id: "mensageria",
		label: "Mensageria",
		icon: MessageCircle,
		paths: CLIENTE_MENSAGERIA_PATHS,
	},
	{
		id: "tentativas",
		label: "Tentativas",
		icon: Phone,
		paths: [ROUTES.TENTATIVAS],
	},
	{
		id: "ordens_servico",
		label: "Ordem de Serviço",
		icon: ClipboardCheck,
		paths: [
			...cityPages.map(page=>page.path),
			ROUTES.ORDENS_SERVICO_SOLICITACAO,
			ROUTES.ORDENS_SERVICO_MACS,
			ROUTES.ORDENS_SERVICO_COMPROVANTE,
			ROUTES.ORDENS_SERVICO_CANCELAMENTOS,
			ROUTES.ORDENS_SERVICO_MULTAS,
			ROUTES.ORDENS_SERVICO_LIBERACAO_PORTAS,
			ROUTES.ORDENS_SERVICO_RECUPERACAO_ATIVOS,
			ROUTES.ORDENS_SERVICO_AUDITORIA,
			ROUTES.ORDENS_SERVICO_REMOCAO,
		],
	},
	{
		id: "tecnicos",
		label: "Técnicos",
		icon: UserSquare2,
		// Empresas entrou aqui dentro (pedido do time).
		paths: [
			ROUTES.EMPRESAS_TECNICOS,
			ROUTES.ENTREGAS_TECNICOS,
			ROUTES.TECNICOS_AUDITORIA_BOLSA,
			ROUTES.TECNICOS_AUDITORIA_RELATORIOS,
		],
	},
	{
		id: "logistica",
		label: "Logística",
		icon: Truck,
		// Estoque entrou aqui dentro (pedido do time).
		paths: [
			ROUTES.LOGISTICA,
			ROUTES.ESTOQUE_EQUIPAMENTOS,
			ROUTES.PATRIMONIO_VISAO_GERAL,
			ROUTES.PATRIMONIO_CLIENTES,
			ROUTES.PATRIMONIO_MOVIMENTACOES,
			ROUTES.PATRIMONIO_MAPA,
			ROUTES.PATRIMONIO_INTELIGENCIA,
			ROUTES.PATRIMONIO_ADMINISTRACAO,
			ROUTES.PATRIMONIO_RELATORIOS,
			ROUTES.PATRIMONIO_RECUPERADOS,
			ROUTES.PATRIMONIO_CONCILIACAO,
			ROUTES.AUDITORIA_MAC,
			ROUTES.PATRIMONIO_MODELOS,
			ROUTES.RECEBIMENTOS_CAD,
			ROUTES.ESTOQUE_CONSULTA,
			ROUTES.ESTOQUE_ONNET,
			ROUTES.ACERTO_ESTOQUE,
			ROUTES.INSUMOS_REQUISICOES,
		],
	},
	{
		id: "equipe",
		label: "Equipe",
		icon: UserSquare2,
		paths: [
			ROUTES.COLABORADORES,
			ROUTES.AGENDA,
			ROUTES.FERIADOS,
			ROUTES.FERIAS,
		],
	},
	{
		id: "administrativo",
		label: "Administrativo",
		icon: Files,
		paths: [
			ROUTES.DOCUMENTOS_PENDENTES,
			ROUTES.DOCUMENTOS_TRATATIVAS,
			ROUTES.DOCUMENTOS_HISTORICO,
			ROUTES.DOCUMENTOS_APROVADOS,
			ROUTES.DOCUMENTOS_CONFIGURACAO,
			ROUTES.DOCUMENTOS_RELATORIOS,
			ROUTES.INSUMOS_ADMINISTRATIVOS,
			ROUTES.IMOVEIS_ADMINISTRATIVOS,
			ROUTES.IMOVEIS_ADMINISTRATIVOS_CONTRATOS,
			ROUTES.IMOVEIS_ADMINISTRATIVOS_HISTORICO,
			ROUTES.IMOVEIS_ADMINISTRATIVOS_RELATORIOS,
		],
	},
	{
		id: "configuracao",
		label: "Configuração",
		icon: Settings,
		paths: [
			...DEVELOPMENT_PATHS,
			ROUTES.CONFIGURACOES_GERAIS,
			ROUTES.NOTIFICACOES,
			ROUTES.PUSH_SETTINGS,
			ROUTES.REGIONAIS,
			ROUTES.USUARIOS,
			ROUTES.CARGOS_PERMISSOES,
			ROUTES.AGENTES,
			ROUTES.INTEGRACOES,
			ROUTES.API_STATUS,
			ROUTES.HUBSOFT_SETTINGS,
			ROUTES.CVORTEX_SETTINGS,
			ROUTES.SENIOR_SETTINGS,
			ROUTES.DATABASE_BACKUPS,
			ROUTES.EMAIL_SETTINGS,
			ROUTES.WHATSAPP_SETTINGS,
			ROUTES.AUDITORIA_LOGS,
		],
	},
];

const sortByPathOrder = (items, order) =>
	[...items].sort((a, b) => {
		const posA = order.indexOf(a.path);
		const posB = order.indexOf(b.path);
		return (posA === -1 ? 999 : posA) - (posB === -1 ? 999 : posB);
	});

const isMenuPathActive = (pathname, item) =>
	item.path === ROUTES.DASHBOARD || item.path === ROUTES.PATRIMONIO_VISAO_GERAL
		? pathname === item.path
		: pathname === item.path || pathname.startsWith(`${item.path}/`);

const stripDocumentLabel = (label) =>
	String(label || "")
		.replace(/^Documentos\s+-\s+/i, "")
		.replace(/^Documentos\s+/i, "");

const stripImovelLabel = (label) =>
	String(label || "")
		.replace(/^Imóveis\s+-\s+/i, "")
		.replace(/^Imóveis\s+/i, "");

const stripInsumosLabel = (label) =>
	String(label || "")
		.replace(/^Insumos\s+-\s+/i, "")
		.replace(/^Insumos\s+/i, "");

const stripTecnicosAuditoriaLabel = (label) =>
	String(label || "")
		.replace(/^Auditoria\s+-\s+/i, "")
		.replace(/^Auditoria\s+/i, "");

function SidebarNavLink({
	item,
	className,
	onNavigate,
	displayLabel,
	labelClass = "truncate",
}) {
	const { label, path, icon: IconComponent } = item;
	return (
		<NavLink
			key={path}
			to={path}
			onClick={onNavigate}
			className={className}
			title={label}
		>
			<IconComponent size={16} className="shrink-0" />
			<span className={labelClass}>{displayLabel(label, path)}</span>
		</NavLink>
	);
}

function SidebarSectionLabel({
	children,
	collapsed,
	isModernLayout,
	tone = "default",
}) {
	let colorClass = "text-gray-400";
	if (isModernLayout) {
		colorClass = "text-slate-400";
	} else if (tone === "blue") {
		colorClass = "text-blue-500";
	}
	return (
		<p
			className={`${collapsed ? "sr-only" : ""} mb-2 px-4 text-[10px] font-bold uppercase tracking-wider ${colorClass}`}
		>
			{children}
		</p>
	);
}

// Extraido pra achado javascript:S3358 (ternario aninhado).
function resolveFeaturedNavClassName(state, isModernLayout, navClass) {
	if (isModernLayout) return navClass(state);
	return `nav-item ${
		state.isActive
			? "nav-item-active"
			: "border border-blue-100 bg-blue-50/70 text-blue-700 hover:bg-blue-100"
	}`;
}

function FeaturedMenuItems({
	items,
	collapsed,
	isModernLayout,
	navClass,
	onNavigate,
	displayLabel,
}) {
	if (!items.length) return null;
	return (
		<>
			<SidebarSectionLabel
				collapsed={collapsed}
				isModernLayout={isModernLayout}
				tone="blue"
			>
				Em destaque
			</SidebarSectionLabel>
			{items.map((item) => (
				<SidebarNavLink
					key={item.path}
					item={item}
					onNavigate={onNavigate}
					displayLabel={displayLabel}
					labelClass={collapsed ? "sr-only" : "truncate"}
					className={(state) =>
						resolveFeaturedNavClassName(state, isModernLayout, navClass)
					}
				/>
			))}
			<div
				className={
					isModernLayout
						? "my-3 border-t border-white/10"
						: "my-3 border-t border-gray-100"
				}
			/>
		</>
	);
}

function AdminNestedSection({
	title,
	icon: Icon,
	items,
	open,
	active,
	toggleKey,
	labelFormatter,
	setClickedGroups,
	nestedButtonClass,
	submenuClass,
	submenuWrapClass,
	onNavigate,
	displayLabel,
	labelClass = "min-w-0 flex-1 truncate text-left",
	badge,
}) {
	if (!items.length) return null;
	return (
		<div>
			<button
				type="button"
				onClick={() =>
					setClickedGroups((current) => ({
						...current,
						[toggleKey]: !current[toggleKey],
					}))
				}
				className={nestedButtonClass(active, open)}
				aria-expanded={open}
				title={title}
			>
				<Icon size={15} className="shrink-0" />
				<span className={labelClass}>
					{title}
					{badge > 0 ? (
						<>
							{" "}
							(<span className="text-red-500">{badge}</span>)
						</>
					) : null}
				</span>
				<ChevronDown
					size={14}
					className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
				/>
			</button>
			{open ? (
				<div className={submenuWrapClass}>
					{items.map((item) => {
						const ChildIcon = item.icon;
						return (
							<NavLink
								key={item.path}
								to={item.path}
								end={item.path === ROUTES.PATRIMONIO_VISAO_GERAL}
								onClick={onNavigate}
								className={submenuClass}
							>
								<ChildIcon size={15} className="shrink-0" />
								<span className={labelClass}>
									{displayLabel(labelFormatter(item.label, item), item.path)}
								</span>
							</NavLink>
						);
					})}
				</div>
			) : null}
		</div>
	);
}

function AdministrativeGroupItems({
	group,
	pathname,
	clickedGroups,
	setClickedGroups,
	isModernLayout,
	nestedButtonClass,
	submenuClass,
	onNavigate,
	displayLabel,
}) {
	const submenuWrapClass = isModernLayout
		? "ml-4 mt-1 space-y-1 border-l border-white/10 pl-3"
		: "ml-4 mt-1 space-y-1 border-l border-gray-100 pl-3";
	const documentItems = group.items.filter((item) =>
		ADMINISTRATIVO_DOCUMENTOS_PATHS.includes(item.path),
	);
	const imoveisItems = group.items.filter((item) =>
		ADMINISTRATIVO_IMOVEIS_PATHS.includes(item.path),
	);
	const insumosItems = group.items.filter((item) =>
		ADMINISTRATIVO_INSUMOS_PATHS.includes(item.path),
	);
	const nestedPaths = new Set([
		...ADMINISTRATIVO_DOCUMENTOS_PATHS,
		...ADMINISTRATIVO_INSUMOS_PATHS,
		...ADMINISTRATIVO_IMOVEIS_PATHS,
	]);
	const directItems = group.items.filter((item) => !nestedPaths.has(item.path));
	const isActive = (items) =>
		items.some((item) => isMenuPathActive(pathname, item));

	return (
		<>
			<AdminNestedSection
				title="Documentos"
				icon={Files}
				items={documentItems}
				open={Boolean(clickedGroups.administrativo_documentos)}
				active={isActive(documentItems)}
				toggleKey="administrativo_documentos"
				labelFormatter={stripDocumentLabel}
				setClickedGroups={setClickedGroups}
				nestedButtonClass={nestedButtonClass}
				submenuClass={submenuClass}
				submenuWrapClass={submenuWrapClass}
				onNavigate={onNavigate}
				displayLabel={displayLabel}
			/>
			<AdminNestedSection
				title="Insumos"
				icon={PackagePlus}
				items={insumosItems}
				open={Boolean(clickedGroups.administrativo_insumos)}
				active={isActive(insumosItems)}
				toggleKey="administrativo_insumos"
				labelFormatter={stripInsumosLabel}
				setClickedGroups={setClickedGroups}
				nestedButtonClass={nestedButtonClass}
				submenuClass={submenuClass}
				submenuWrapClass={submenuWrapClass}
				onNavigate={onNavigate}
				displayLabel={displayLabel}
			/>
			<AdminNestedSection
				title="Imóveis"
				icon={Building2}
				items={imoveisItems}
				open={Boolean(clickedGroups.administrativo_imoveis)}
				active={isActive(imoveisItems)}
				toggleKey="administrativo_imoveis"
				labelFormatter={stripImovelLabel}
				setClickedGroups={setClickedGroups}
				nestedButtonClass={nestedButtonClass}
				submenuClass={submenuClass}
				submenuWrapClass={submenuWrapClass}
				onNavigate={onNavigate}
				displayLabel={displayLabel}
			/>
			{directItems.map((item) => {
				const ChildIcon = item.icon;
				return (
					<NavLink
						key={item.path}
						to={item.path}
						onClick={onNavigate}
						className={submenuClass}
					>
						<ChildIcon size={15} className="shrink-0" />
						<span className="truncate">
							{displayLabel(item.label, item.path)}
						</span>
					</NavLink>
				);
			})}
		</>
	);
}

function TecnicosGroupItems({
	group,
	pathname,
	clickedGroups,
	setClickedGroups,
	isModernLayout,
	nestedButtonClass,
	submenuClass,
	onNavigate,
	displayLabel,
}) {
	const submenuWrapClass = getSubmenuWrapClass(isModernLayout);
	const auditoriaItems = group.items.filter((item) =>
		TECNICOS_AUDITORIA_PATHS.includes(item.path),
	);
	const empresasItems = group.items.filter((item) =>
		TECNICOS_EMPRESAS_PATHS.includes(item.path),
	);
	const nestedPaths = new Set([...TECNICOS_AUDITORIA_PATHS, ...TECNICOS_EMPRESAS_PATHS]);
	const directItems = group.items.filter((item) => !nestedPaths.has(item.path));
	const isActive = (items) =>
		items.some((item) => isMenuPathActive(pathname, item));

	return (
		<>
			<AdminNestedSection
				title="Empresas"
				icon={Building2}
				items={empresasItems}
				open={Boolean(clickedGroups.tecnicos_empresas)}
				active={isActive(empresasItems)}
				toggleKey="tecnicos_empresas"
				labelFormatter={(label) => label}
				setClickedGroups={setClickedGroups}
				nestedButtonClass={nestedButtonClass}
				submenuClass={submenuClass}
				submenuWrapClass={submenuWrapClass}
				onNavigate={onNavigate}
				displayLabel={displayLabel}
			/>
			{directItems.map((item) => {
				const ChildIcon = item.icon;
				return (
					<NavLink
						key={item.path}
						to={item.path}
						onClick={onNavigate}
						className={submenuClass}
					>
						<ChildIcon size={15} className="shrink-0" />
						<span className="truncate">
							{displayLabel(item.label, item.path)}
						</span>
					</NavLink>
				);
			})}
			<AdminNestedSection
				title="Auditoria"
				icon={PackageSearch}
				items={auditoriaItems}
				open={Boolean(clickedGroups.tecnicos_auditoria)}
				active={isActive(auditoriaItems)}
				toggleKey="tecnicos_auditoria"
				labelFormatter={stripTecnicosAuditoriaLabel}
				setClickedGroups={setClickedGroups}
				nestedButtonClass={nestedButtonClass}
				submenuClass={submenuClass}
				submenuWrapClass={submenuWrapClass}
				onNavigate={onNavigate}
				displayLabel={displayLabel}
			/>
		</>
	);
}

function LogisticaGroupItems({
	group,
	pathname,
	clickedGroups,
	setClickedGroups,
	isModernLayout,
	nestedButtonClass,
	submenuClass,
	onNavigate,
	displayLabel,
}) {
	const submenuWrapClass = getSubmenuWrapClass(isModernLayout);
	const estoqueItems = group.items.filter((item) =>
		LOGISTICA_ESTOQUE_PATHS.includes(item.path),
	);
	const equipamentosItems = [
		ROUTES.PATRIMONIO_VISAO_GERAL,
		ROUTES.PATRIMONIO_MOVIMENTACOES,
		ROUTES.PATRIMONIO_RELATORIOS,
		ROUTES.RECEBIMENTOS_CAD,
		ROUTES.PATRIMONIO_CONCILIACAO,
		ROUTES.AUDITORIA_MAC,
		ROUTES.PATRIMONIO_MODELOS,
	].map((path) => group.items.find((item) => item.path === path)).filter(Boolean);
	const nestedPaths = new Set([
		...LOGISTICA_EQUIPAMENTOS_PATHS,
		...LOGISTICA_ESTOQUE_PATHS,
	]);
	const directItems = group.items.filter((item) => !nestedPaths.has(item.path));
	const isActive = (items) =>
		items.some((item) => isMenuPathActive(pathname, item));

	return (
		<>
			{directItems.map((item) => {
				const ChildIcon = item.icon;
				return (
					<NavLink
						key={item.path}
						to={item.path}
						onClick={onNavigate}
						className={submenuClass}
					>
						<ChildIcon size={15} className="shrink-0" />
						<span className="truncate">
							{displayLabel(item.label, item.path)}
						</span>
					</NavLink>
				);
			})}
			<AdminNestedSection
				title="Equipamentos"
				icon={PackageSearch}
				items={equipamentosItems}
				open={Boolean(clickedGroups.logistica_equipamentos)}
				active={isActive(equipamentosItems)}
				toggleKey="logistica_equipamentos"
				labelFormatter={(label) => label}
				setClickedGroups={setClickedGroups}
				nestedButtonClass={nestedButtonClass}
				submenuClass={submenuClass}
				submenuWrapClass={submenuWrapClass}
				onNavigate={onNavigate}
				displayLabel={displayLabel}
				labelClass="min-w-0 flex-1 whitespace-normal break-words text-left leading-4"
			/>
			<AdminNestedSection
				title="Estoque"
				icon={Boxes}
				items={estoqueItems}
				open={Boolean(clickedGroups.logistica_estoque)}
				active={isActive(estoqueItems)}
				toggleKey="logistica_estoque"
				labelFormatter={(label) => label}
				setClickedGroups={setClickedGroups}
				nestedButtonClass={nestedButtonClass}
				submenuClass={submenuClass}
				submenuWrapClass={submenuWrapClass}
				onNavigate={onNavigate}
				displayLabel={displayLabel}
			/>
		</>
	);
}

function ClienteGroupItems({
	group,
	pathname,
	clickedGroups,
	setClickedGroups,
	isModernLayout,
	nestedButtonClass,
	submenuClass,
	onNavigate,
	displayLabel,
	atendimentoAbertos,
}) {
	const submenuWrapClass = getSubmenuWrapClass(isModernLayout);
	const atendimentoItems = group.items.filter((item) =>
		ATENDIMENTO_PATHS.includes(item.path),
	);
	const mensageriaItems = group.items.filter((item) =>
		CLIENTE_MENSAGERIA_PATHS.includes(item.path),
	);
	const nestedPaths = new Set([...ATENDIMENTO_PATHS, ...CLIENTE_MENSAGERIA_PATHS]);
	const directItems = group.items.filter((item) => !nestedPaths.has(item.path));
	const isActive = (items) =>
		items.some((item) => isMenuPathActive(pathname, item));

	return (
		<>
			{directItems.map((item) => {
				const ChildIcon = item.icon;
				return (
					<NavLink
						key={item.path}
						to={item.path}
						onClick={onNavigate}
						className={submenuClass}
					>
						<ChildIcon size={15} className="shrink-0" />
						<span className="truncate">
							{displayLabel(item.label, item.path)}
						</span>
					</NavLink>
				);
			})}
			{atendimentoItems.length ? (
				<AdminNestedSection
					title="Atendimento"
					icon={MessagesSquare}
					items={atendimentoItems}
					open={Boolean(clickedGroups.cliente_atendimento)}
					active={isActive(atendimentoItems)}
					toggleKey="cliente_atendimento"
					labelFormatter={(label) => label}
					setClickedGroups={setClickedGroups}
					nestedButtonClass={nestedButtonClass}
					submenuClass={submenuClass}
					submenuWrapClass={submenuWrapClass}
					onNavigate={onNavigate}
					displayLabel={displayLabel}
					badge={atendimentoAbertos}
				/>
			) : null}
			{mensageriaItems.length ? (
				<AdminNestedSection
					title="Mensageria"
					icon={MessageCircle}
					items={mensageriaItems}
					open={Boolean(clickedGroups.cliente_mensageria)}
					active={isActive(mensageriaItems)}
					toggleKey="cliente_mensageria"
					labelFormatter={(label) => label}
					setClickedGroups={setClickedGroups}
					nestedButtonClass={nestedButtonClass}
					submenuClass={submenuClass}
					submenuWrapClass={submenuWrapClass}
					onNavigate={onNavigate}
					displayLabel={displayLabel}
				/>
			) : null}
		</>
	);
}

function ConfigurationGroupItems({
	group,
	pathname,
	clickedGroups,
	setClickedGroups,
	isModernLayout,
	nestedButtonClass,
	submenuClass,
	onNavigate,
	displayLabel,
}) {
	const submenuWrapClass = getSubmenuWrapClass(isModernLayout);
	const developmentItems = group.items.filter((item) => DEVELOPMENT_PATHS.includes(item.path));
	const directItems = group.items.filter((item) => !DEVELOPMENT_PATHS.includes(item.path));
	return <>
		{directItems.map((item) => { const ChildIcon = item.icon; return <NavLink key={item.path} to={item.path} onClick={onNavigate} className={submenuClass}><ChildIcon size={15} className="shrink-0" /><span className="truncate">{displayLabel(item.label, item.path)}</span></NavLink>; })}
		<AdminNestedSection
			title="Desenvolvimento"
			icon={Bot}
			items={developmentItems}
			open={Boolean(clickedGroups.configuracao_desenvolvimento)}
			active={developmentItems.some((item) => isMenuPathActive(pathname, item))}
			toggleKey="configuracao_desenvolvimento"
			labelFormatter={(label) => label}
			setClickedGroups={setClickedGroups}
			nestedButtonClass={nestedButtonClass}
			submenuClass={submenuClass}
			submenuWrapClass={submenuWrapClass}
			onNavigate={onNavigate}
			displayLabel={displayLabel}
		/>
	</>;
}

// Extraido de MenuGroup (achado javascript:S3776, docs/SONARQUBE-MAP.md)
// — substitui a cadeia de ternarios encadeados (administrativo/tecnicos/
// fallback) por uma tabela de despacho; os 2 componentes ja recebem
// exatamente o mesmo conjunto de props.
function ServiceOrderGroupItems(props) {
	const { group, pathname, clickedGroups, isModernLayout, onNavigate, submenuClass, displayLabel } = props;
	const { search } = useLocation();
	const inside = pathname.startsWith("/ordens-servico/cidades/");
	const items = group.items.filter(item=>item.cityPage).map(item=>({...item,path:item.path+(inside?search:"")}));
	return <>
		{group.items.filter(item=>!item.cityPage).map(item=>{
			const Icon=item.icon;
			return <NavLink key={item.path} to={item.path} onClick={onNavigate} className={submenuClass}><Icon size={15}/><span>{displayLabel(item.label,item.path)}</span></NavLink>;
		})}
		<AdminNestedSection {...props} title="Cidades" icon={MapPinned} items={items}
			open={clickedGroups.serviceCities ?? inside} active={inside}
			toggleKey="serviceCities" labelFormatter={label=>label}
			submenuWrapClass={getSubmenuWrapClass(isModernLayout)} />
	</>;
}

const GROUP_ITEMS_COMPONENTS = {
	ordens_servico: ServiceOrderGroupItems,
	administrativo: AdministrativeGroupItems,
	tecnicos: TecnicosGroupItems,
	logistica: LogisticaGroupItems,
	cliente: ClienteGroupItems,
	configuracao: ConfigurationGroupItems,
};

function MenuGroup({
	group,
	collapsed,
	active,
	open,
	clickedGroups,
	setClickedGroups,
	isModernLayout,
	groupButtonClass,
	nestedButtonClass,
	submenuClass,
	submenuWrapClass,
	onNavigate,
	displayLabel,
	pathname,
	atendimentoAbertos,
}) {
	const IconComponent = group.icon;
	const label =
		group.id === "atendimento"
			? displayLabel(group.label, "__atendimento_group")
			: group.label;
	const GroupItemsComponent = GROUP_ITEMS_COMPONENTS[group.id];
	return (
		<div key={group.id}>
			<button
				type="button"
				onClick={() =>
					setClickedGroups((current) => ({
						...current,
						[group.id]: !current[group.id],
					}))
				}
				className={groupButtonClass(active, open)}
				aria-expanded={open}
				title={group.label}
			>
				<IconComponent size={16} className="shrink-0" />
				<span
					className={
						collapsed ? "sr-only" : "min-w-0 flex-1 truncate text-left"
					}
				>
					{label}
				</span>
				{!collapsed ? (
					<ChevronDown
						size={15}
						className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
					/>
				) : null}
			</button>
			{open && !collapsed ? (
				<div className={submenuWrapClass}>
					{GroupItemsComponent ? (
						<GroupItemsComponent
							group={group}
							pathname={pathname}
							clickedGroups={clickedGroups}
							setClickedGroups={setClickedGroups}
							isModernLayout={isModernLayout}
							nestedButtonClass={nestedButtonClass}
							submenuClass={submenuClass}
							onNavigate={onNavigate}
							displayLabel={displayLabel}
							atendimentoAbertos={atendimentoAbertos}
						/>
					) : (
						group.items.map((item) => {
							const ChildIcon = item.icon;
							return (
								<NavLink
									key={item.path}
									to={item.path}
									onClick={onNavigate}
									className={submenuClass}
								>
									<ChildIcon size={15} className="shrink-0" />
									<span className="truncate">
										{displayLabel(item.label, item.path)}
									</span>
								</NavLink>
							);
						})
					)}
				</div>
			) : null}
		</div>
	);
}

function getGroupButtonClass({ active, open, isModernLayout }) {
	if (!isModernLayout) {
		return `nav-item w-full ${active || open ? "nav-item-active" : "nav-item-inactive"}`;
	}
	return `nav-item-modern w-full ${
		active || open
			? "nav-item-modern-active"
			: "text-slate-300 hover:bg-white/10 hover:text-white"
	}`;
}

function getSubmenuWrapClass(isModernLayout) {
	return isModernLayout
		? "ml-3 mt-1 space-y-1 border-l border-white/10 pl-3 transition-all duration-200"
		: "ml-3 mt-1 space-y-1 border-l border-gray-100 pl-3 transition-all duration-200";
}

function getSubmenuClass({ isActive, isModernLayout }) {
	if (!isModernLayout) {
		return `relative flex min-h-9 min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition ${
			isActive
				? "bg-blue-50 text-blue-700 before:absolute before:left-0 before:top-2 before:bottom-2 before:w-1 before:rounded-r-full before:bg-blue-600"
				: "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
		}`;
	}
	return `relative flex min-h-9 min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition ${
		isActive
			? "bg-white/12 text-white before:absolute before:left-0 before:top-2 before:bottom-2 before:w-1 before:rounded-r-full before:bg-orange-400"
			: "text-slate-300 hover:bg-white/10 hover:text-white"
	}`;
}

function getNestedButtonClass({ active, open, isModernLayout }) {
	if (!isModernLayout) {
		return `flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition ${
			active || open
				? "bg-blue-50 text-blue-700"
				: "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
		}`;
	}
	return `flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition ${
		active || open
			? "bg-white/12 text-white"
			: "text-slate-300 hover:bg-white/10 hover:text-white"
	}`;
}

// Extraidos pra achado javascript:S3358 (ternario aninhado).
function resolveNavToneClass(tone) {
	if (tone === "orange") return "text-orange-500";
	if (tone === "blue") return "text-blue-600";
	return "";
}

function resolveNavModernToneClass(tone) {
	if (tone === "orange") return "text-orange-200 hover:bg-white/10 hover:text-white";
	if (tone === "blue") return "text-blue-100 hover:bg-white/10 hover:text-white";
	return "text-slate-300 hover:bg-white/10 hover:text-white";
}

function getNavClass({ isActive, tone, isModernLayout }) {
	if (!isModernLayout) {
		return `nav-item ${isActive ? "nav-item-active" : "nav-item-inactive"} ${resolveNavToneClass(tone)}`;
	}

	return `nav-item-modern ${
		isActive ? "nav-item-modern-active" : resolveNavModernToneClass(tone)
	}`;
}

// Extraido de Sidebar (achado javascript:S3776, docs/SONARQUBE-MAP.md) —
// so os contadores de badge (documentos pendentes / atendimentos abertos),
// mesmo efeito/assinaturas realtime de antes.
function useSidebarBadgeCounters(currentUser) {
	const [documentosPendentes, setDocumentosPendentes] = useState(0);
	const [atendimentoAbertos, setAtendimentoAbertos] = useState(0);
	const canViewAtendimento = hasAnyPermission(currentUser, [
		"atendimento.casos.view",
		"atendimento.casos.manage",
	]);

	useEffect(() => {
		let active = true;
		const refreshAtendimentoStats = () =>
			canViewAtendimento
				? buscarEstatisticasAtendimento()
				.then((atendimentoStats) => {
					if (active)
						setAtendimentoAbertos(Number(atendimentoStats?.openCases || 0));
				})
				.catch(() => {})
				: Promise.resolve();
		obterContadoresNotificacoes()
			.then((counters) => {
				if (active)
					setDocumentosPendentes(Number(counters?.documentosPendentes || 0));
			})
			.catch(() => {});
		refreshAtendimentoStats();
		const handleCounters = (event) => {
			setDocumentosPendentes(Number(event.detail?.documentosPendentes || 0));
		};
		const unsubscribeAtendimento = canViewAtendimento
			? subscribeRealtimeTopics("atendimento", refreshAtendimentoStats, {
					debounceMs: 300,
				})
			: () => {};
		window.addEventListener("retiradas:notification-counters", handleCounters);
		return () => {
			active = false;
			unsubscribeAtendimento();
			window.removeEventListener(
				"retiradas:notification-counters",
				handleCounters,
			);
		};
	}, [canViewAtendimento]);

	return { documentosPendentes, atendimentoAbertos };
}

// Extraido de Sidebar (achado javascript:S3776, docs/SONARQUBE-MAP.md) —
// so os useMemo de derivacao do menu (itens visiveis/destacados/
// agrupados), mesmas dependencias e mesma logica de antes.
function useSidebarMenuItems({ currentUser, isModernLayout }) {
	const visibleItems = useMemo(
		() =>
			NAV_ITEMS.filter((item) => {
				if (item.cityPage && !hasAnyPermission(currentUser, ["service_orders.cities.access.view"])) return false;
				if (HIDDEN_RETIRADAS_MENU_PATHS.has(item.path)) return false;
				return item.publicAuthenticated
					? Boolean(currentUser)
					: hasAnyPermission(currentUser, item.permission);
			}),
		[currentUser],
	);
	const featuredItems = useMemo(
		() =>
			isModernLayout
				? sortByPathOrder(
						visibleItems.filter((item) =>
							MODERN_FEATURED_ORDER.includes(item.path),
						),
						MODERN_FEATURED_ORDER,
					)
				: visibleItems.filter((item) => item.featured),
		[isModernLayout, visibleItems],
	);
	const menuItems = useMemo(
		() =>
			isModernLayout
				? sortByPathOrder(
						visibleItems.filter(
							(item) => !MODERN_FEATURED_ORDER.includes(item.path),
						),
						MODERN_MENU_ORDER,
					)
				: visibleItems.filter((item) => !item.featured),
		[isModernLayout, visibleItems],
	);
	const groupedMenu = useMemo(
		() =>
			MENU_GROUPS.map((group) => ({
				...group,
				items: group.paths
					.map((path) => visibleItems.find((item) => item.path === path))
					.filter(Boolean),
			})).filter((group) => group.items.length),
		[visibleItems],
	);
	const groupedPaths = useMemo(
		() => new Set(MENU_GROUPS.flatMap((group) => group.paths)),
		[],
	);
	const otherMenuItems = useMemo(
		() =>
			menuItems.filter(
				(item) => !groupedPaths.has(item.path),
			),
		[groupedPaths, menuItems],
	);

	return { featuredItems, groupedMenu, otherMenuItems };
}

// Extraidos de Sidebar (achado javascript:S3776, docs/SONARQUBE-MAP.md) —
// os dois blocos de cabecalho (moderno/classico) sao arvores JSX
// independentes, so um renderiza por vez.
function SidebarHeader({ collapsed, isModernLayout, isMobileDrawer, onToggleCollapsed }) {
	let toggleTitle = "Ocultar menu";
	if (isMobileDrawer) {
		toggleTitle = "Fechar menu";
	} else if (collapsed) {
		toggleTitle = "Expandir menu";
	}
	const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

	if (isModernLayout) {
		return (
			<div className={collapsed ? "flex flex-col items-center gap-3" : ""}>
				<img
					src={
						collapsed
							? "/brand/revo/revo_simbolo.svg"
							: "/brand/revo/revo_logo_horizontal_light.svg"
					}
					alt="REVO"
					className={`${collapsed ? "w-12" : "w-52"} mx-auto h-auto max-w-full object-contain drop-shadow-[0_18px_36px_rgba(0,0,0,0.28)]`}
				/>
				<p
					className={`${collapsed ? "sr-only" : "mt-5"} text-xs font-semibold text-slate-300`}
				>
					Gestão Retiradas
				</p>
				<button
					type="button"
					onClick={onToggleCollapsed}
					className="mt-3 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/10 text-white transition hover:bg-white/15"
					title={toggleTitle}
					aria-label={toggleTitle}
				>
					<ToggleIcon size={18} />
				</button>
			</div>
		);
	}

	return (
		<div className={`flex items-center ${collapsed ? "justify-center" : "gap-3"}`}>
			<img
				src={
					collapsed
						? "/brand/revo/revo_simbolo.svg"
						: "/brand/revo/revo_logo_horizontal_dark.svg"
				}
				alt="REVO"
				className={collapsed ? "h-9 w-9 object-contain" : "h-9 w-36 object-contain"}
			/>
			<button
				type="button"
				onClick={onToggleCollapsed}
				className="ml-auto inline-flex h-11 w-11 items-center justify-center rounded-xl border border-gray-100 bg-white text-gray-600 transition hover:bg-gray-50"
				title={toggleTitle}
				aria-label={toggleTitle}
			>
				<ToggleIcon size={18} />
			</button>
		</div>
	);
}

// Extraido de Sidebar (achado javascript:S3776, docs/SONARQUBE-MAP.md) —
// cartao de usuario + botao de sair, so aparece no layout classico.
function SidebarUserFooter({ currentUser, signOut }) {
	return (
		<div className="border-t border-gray-100 px-3 py-4">
			<div className="mb-2 flex items-center gap-3 rounded-xl bg-gray-50 px-4 py-3">
				<div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-blue-600">
					<span className="text-xs font-bold text-white">
						{currentUser?.nome?.charAt(0)?.toUpperCase() ?? "U"}
					</span>
				</div>
				<div className="min-w-0">
					<p className="truncate text-sm font-semibold text-gray-900">
						{currentUser?.nome}
					</p>
					<p className="truncate text-xs capitalize text-gray-400">
						{getRoleLabel(currentUser?.role)}
					</p>
				</div>
			</div>
			<button
				type="button"
				onClick={signOut}
				className="nav-item nav-item-inactive w-full text-red-400 hover:bg-red-50 hover:text-red-500"
			>
				<span>Sair</span>
			</button>
		</div>
	);
}

// Extraido pra achado javascript:S3358 (ternario aninhado dentro de
// template literal) — mesma logica de antes.
function getSidebarHeaderWrapClassName(isModernLayout, collapsed) {
	let padding = "px-3";
	if (!collapsed) {
		padding = isModernLayout ? "px-5" : "px-6";
	}
	const border = isModernLayout ? "border-white/10" : "border-gray-100";
	return `${padding} border-b ${border} py-5`;
}

const Sidebar = ({
	collapsed = false,
	onToggleCollapsed,
	onNavigate,
	variant = "desktop",
}) => {
	const { currentUser, signOut } = useAuthContext();
	const { isModernLayout } = useLayoutMode();
	const location = useLocation();
	const [clickedGroups, setClickedGroups] = useState({});
	const { documentosPendentes, atendimentoAbertos } =
		useSidebarBadgeCounters(currentUser);
	const currentRole = currentUser?.role;
	const isEstoqueOnly = ["estoque", "supervisor_estoque"].includes(
		String(currentRole || "").toLowerCase(),
	);

	const displayLabel = (label, path) => {
		if (path === ROUTES.DOCUMENTOS_PENDENTES && documentosPendentes > 0) {
			return (
				<>
					{label} (<span className="text-red-500">{documentosPendentes}</span>)
				</>
			);
		}
		if (
			(path === ROUTES.ATENDIMENTO_CASOS || path === "__atendimento_group") &&
			atendimentoAbertos > 0
		) {
			return (
				<>
					{label} (<span className="text-red-500">{atendimentoAbertos}</span>)
				</>
			);
		}
		return label;
	};

	const { featuredItems, groupedMenu, otherMenuItems } = useSidebarMenuItems({
		currentUser,
		isModernLayout,
	});
	const regularGroupedMenu = groupedMenu.filter(
		(group) => group.id !== "configuracao",
	);
	const configurationGroup = groupedMenu.find(
		(group) => group.id === "configuracao",
	);
	const isGroupActive = (group) =>
		group.items.some((item) => isMenuPathActive(location.pathname, item));
	const groupButtonClass = (active, open) =>
		getGroupButtonClass({ active, open, isModernLayout });
	const submenuWrapClass = getSubmenuWrapClass(isModernLayout);
	const submenuClass = ({ isActive }) =>
		getSubmenuClass({ isActive, isModernLayout });
	const nestedButtonClass = (active, open) =>
		getNestedButtonClass({ active, open, isModernLayout });
	const itemLabelClass = collapsed ? "sr-only" : "truncate";
	const isMobileDrawer = variant === "mobile";
	const handleNavigation = () => {
		onNavigate?.();
	};

	const navClass = ({ isActive }, tone = "default") =>
		getNavClass({ isActive, tone, isModernLayout });

	return (
		<div
			className={
				isModernLayout
					? "flex h-full flex-col border-r border-slate-950 bg-[linear-gradient(180deg,#061b38_0%,#06294d_54%,#04162c_100%)] text-white shadow-sidebar"
					: "flex h-full flex-col border-r border-gray-100 bg-white"
			}
		>
			<div
				className={getSidebarHeaderWrapClassName(isModernLayout, collapsed)}
			>
				<SidebarHeader
					collapsed={collapsed}
					isModernLayout={isModernLayout}
					isMobileDrawer={isMobileDrawer}
					onToggleCollapsed={onToggleCollapsed}
				/>
			</div>

			<nav
				className={
					isModernLayout
						? "flex-1 space-y-1 overflow-y-auto px-3 py-4"
						: "flex-1 space-y-0.5 overflow-y-auto px-3 py-4"
				}
			>
				<FeaturedMenuItems
					items={featuredItems}
					collapsed={collapsed}
					isModernLayout={isModernLayout}
					navClass={navClass}
					onNavigate={handleNavigation}
					displayLabel={displayLabel}
				/>

				<SidebarSectionLabel
					collapsed={collapsed}
					isModernLayout={isModernLayout}
				>
					Menu
				</SidebarSectionLabel>
				{regularGroupedMenu.map((group) => (
					<MenuGroup
						key={group.id}
						group={group}
						collapsed={collapsed}
						active={isGroupActive(group)}
						open={Boolean(clickedGroups[group.id]) || isGroupActive(group)}
						clickedGroups={clickedGroups}
						setClickedGroups={setClickedGroups}
						isModernLayout={isModernLayout}
						groupButtonClass={groupButtonClass}
						nestedButtonClass={nestedButtonClass}
						submenuClass={submenuClass}
						submenuWrapClass={submenuWrapClass}
						onNavigate={handleNavigation}
						displayLabel={displayLabel}
						pathname={location.pathname}
						atendimentoAbertos={atendimentoAbertos}
					/>
				))}

				{otherMenuItems.map(({ label, path, icon: IconComponent }) => (
					<NavLink
						key={path}
						to={path}
						onClick={handleNavigation}
						className={navClass}
						title={label}
					>
						<IconComponent size={16} className="shrink-0" />
						<span className={itemLabelClass}>{displayLabel(label, path)}</span>
					</NavLink>
				))}

				{configurationGroup ? (
					<MenuGroup
						key={configurationGroup.id}
						group={configurationGroup}
						collapsed={collapsed}
						active={isGroupActive(configurationGroup)}
						open={
							Boolean(clickedGroups[configurationGroup.id]) ||
							isGroupActive(configurationGroup)
						}
						clickedGroups={clickedGroups}
						setClickedGroups={setClickedGroups}
						isModernLayout={isModernLayout}
						groupButtonClass={groupButtonClass}
						nestedButtonClass={nestedButtonClass}
						submenuClass={submenuClass}
						submenuWrapClass={submenuWrapClass}
						onNavigate={handleNavigation}
						displayLabel={displayLabel}
						pathname={location.pathname}
						atendimentoAbertos={atendimentoAbertos}
					/>
				) : null}

				{!isEstoqueOnly ? (
					<>
						<div
							className={
								isModernLayout
									? "my-3 border-t border-white/10"
									: "my-3 border-t border-gray-100"
							}
						/>
						<SidebarSectionLabel
							collapsed={collapsed}
							isModernLayout={isModernLayout}
						>
							Público
						</SidebarSectionLabel>
						<a
							href={ROUTES.PAINEL_PUBLICO}
							target="_blank"
							rel="noreferrer"
							onClick={handleNavigation}
							className={navClass({ isActive: false }, "orange")}
							title="Painel Público"
						>
							<MonitorPlay size={16} className="shrink-0" />
							<span className={itemLabelClass}>Painel Público</span>
						</a>
					</>
				) : null}
			</nav>

			{!isModernLayout && (
				<SidebarUserFooter currentUser={currentUser} signOut={signOut} />
			)}
		</div>
	);
};

export default Sidebar;
