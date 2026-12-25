import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MaintenancePortal from "./MaintenancePortal";
import * as api from "../services/maintenanceService";

const auth = vi.hoisted(() => ({ currentUser: null, signOut: vi.fn() }));
vi.mock("../../../context/AuthContext", () => ({ useAuthContext: () => auth }));
vi.mock("../../auth/components/LoginForm", () => ({
	default: ({ redirectTo }) => <span>Login: {redirectTo}</span>,
}));
vi.mock("../services/maintenanceService", () => ({
	getMaintenanceDashboard: vi.fn(),
	getMaintenanceHistory: vi.fn(),
	getMobileAppDashboard: vi.fn(),
	updateMobileAppReleaseNotes: vi.fn(),
	uploadMobileApp: vi.fn(),
	activateMaintenance: vi.fn(),
	deactivateMaintenance: vi.fn(),
}));

const active = { id: 15, versionName: "1.2", versionCode: 12, notes: "Correções", active: true };
const published = {
	active,
	downloadUrl: "/app/download",
	releases: [active],
	timeline: [{ day: "2026-05-12", downloads: 3 }],
};
const dashboard = {
	state: { active: false },
	status: {
		summary: { offline: 0, total: 1, online: 1 },
		services: [{ id: "api", name: "API", status: "online" }],
	},
	metrics: { timeline: [{ bucket: "2026-05-12T11:00:00Z", requests: 4, errors_5xx: 1 }] },
};
const show = () =>
	render(
		<MemoryRouter>
			<MaintenancePortal />
		</MemoryRouter>,
	);
const tab = (name) => screen.getByRole("tab", { name });
const button = (name) => screen.getByRole("button", { name });
const change = (node, value) => fireEvent.change(node, { target: { value } });
async function open(name) {
	show();
	await screen.findByText("Sistema online");
	fireEvent.click(tab(name));
}
beforeEach(() => {
	vi.resetAllMocks();
	auth.currentUser = { role: "admin" };
	api.getMaintenanceDashboard.mockResolvedValue(dashboard);
	api.getMaintenanceHistory.mockResolvedValue({ items: [], total: 11, limit: 10 });
	api.getMobileAppDashboard.mockResolvedValue(published);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("Central de manutenção", () => {
	it("distingue falha isolada do HubSoft de indisponibilidade geral", async () => {
		api.getMaintenanceDashboard.mockResolvedValueOnce({
			...dashboard,
			status: {
				summary: { total: 10, online: 9, offline: 1 },
				services: [{ id: "hubsoft", name: "API Hubsoft", status: "offline" }],
			},
		});
		show();
		expect(await screen.findByText("Sistema em operação · HubSoft indisponível")).toHaveClass("warn");
		fireEvent.click(button("Atualizar dados"));
		expect(await screen.findByText("Sistema online")).toHaveClass("success");
	});

	it("só carrega o painel com o acesso administrativo", () => {
		auth.currentUser = null;
		const page = show();
		expect(screen.getByText("Login: /maintenance")).toBeInTheDocument();
		auth.currentUser = { role: "tecnico" };
		page.rerender(
			<MemoryRouter>
				<MaintenancePortal />
			</MemoryRouter>,
		);
		expect(screen.getByText(/exclusivo para administradores/)).toBeInTheDocument();
		fireEvent.click(button("Sair desta conta"));
		expect(auth.signOut).toHaveBeenCalledOnce();
		expect(api.getMaintenanceDashboard).not.toHaveBeenCalled();
	});
	it("atualiza a cada 30 segundos, respeita o período e limpa o timer", async () => {
		vi.useFakeTimers();
		const page = show();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(29999);
		});
		expect(api.getMaintenanceDashboard).toHaveBeenCalledTimes(1);
		expect(api.getMaintenanceDashboard).toHaveBeenCalledWith(24);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1);
		});
		expect(api.getMaintenanceDashboard).toHaveBeenCalledTimes(2);
		await act(async () => change(screen.getByLabelText("Período"), "168"));
		expect(api.getMaintenanceDashboard).toHaveBeenLastCalledWith(168);
		await act(async () => fireEvent.click(button("Atualizar dados")));
		page.unmount();
		await vi.advanceTimersByTimeAsync(60000);
		expect(api.getMaintenanceDashboard).toHaveBeenCalledTimes(4);
	});
	it("expõe falhas de leitura, métricas e estados degradados sem indicar sucesso", async () => {
		api.getMaintenanceDashboard.mockRejectedValueOnce(new Error("Sem conexão")).mockResolvedValueOnce({
			...dashboard,
			status: {
				...dashboard.status,
				services: [
					{ name: "A", status: "degraded" },
					{ name: "B", status: "disabled" },
				],
			},
		});
		show();
		expect(await screen.findByRole("alert")).toHaveTextContent("Sem conexão");
		fireEvent.click(button("Atualizar dados"));
		expect(await screen.findByRole("img", { name: /4 requisições · 1 erros 5xx/ })).toBeInTheDocument();
		expect(screen.getAllByText("Fluxo degradado")).toHaveLength(2);
		expect(screen.queryByText("Sistema online")).not.toBeInTheDocument();
	});
	it("sincroniza navegação lateral, teclado e páginas do histórico", async () => {
		await open("Controle");
		fireEvent.keyDown(tab("Controle"), { key: "ArrowRight" });
		expect(tab("Histórico")).toHaveFocus();
		expect(await screen.findByText("Página 1 de 2")).toBeInTheDocument();
		fireEvent.click(button("Próxima"));
		expect(api.getMaintenanceHistory).toHaveBeenLastCalledWith({ page: 2, limit: 10 });
		fireEvent.click(button("Anterior"));
		expect(api.getMaintenanceHistory).toHaveBeenLastCalledWith({ page: 1, limit: 10 });
		fireEvent.keyDown(tab("Histórico"), { key: "Home" });
		expect(tab("Visão geral")).toHaveFocus();
		fireEvent.click(button("Controle"));
		expect(tab("Controle")).toHaveAttribute("aria-selected", "true");
		expect(api.activateMaintenance).not.toHaveBeenCalled();
		expect(api.deactivateMaintenance).not.toHaveBeenCalled();
	});
	it("alterna a prévia sem escrita, requisições extras ou interpretação de HTML", async () => {
		await open("Aplicativo");
		const phone = within(await screen.findByRole("region", { name: "Prévia no aplicativo" }));
		expect(phone.getByText("Versão 1.2")).toBeInTheDocument();
		change(screen.getByLabelText(/Novidades desta versão/), "<b>Texto</b>\nOutra linha");
		expect(phone.getByText("<b>Texto</b>")).toBeInTheDocument();
		change(screen.getByLabelText("Versão para visualizar"), "draft");
		change(screen.getByLabelText("Versão"), "2.1");
		change(screen.getByLabelText("Código"), "21");
		change(screen.getByLabelText("Notas da versão"), "Novo mapa");
		expect(phone.getByText("Novo mapa")).toBeInTheDocument();
		fireEvent.click(phone.getByText("Sobre"));
		expect(phone.getByText("2.1")).toBeInTheDocument();
		expect(phone.getByText("21")).toBeInTheDocument();
		expect(phone.getAllByText("Rascunho")).toHaveLength(2);
		fireEvent.click(phone.getByText("Novidades"));
		change(screen.getByLabelText("Versão para visualizar"), "current");
		expect(phone.getByText("Outra linha")).toBeInTheDocument();
		expect(api.getMobileAppDashboard).toHaveBeenCalledOnce();
		expect(api.uploadMobileApp).not.toHaveBeenCalled();
		expect(api.updateMobileAppReleaseNotes).not.toHaveBeenCalled();
	});
	it("preserva o link oficial e salva apenas as notas publicadas", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		await open("Aplicativo");
		const link = await screen.findByRole("link", { name: "Baixar APK atual" });
		expect(link.href).toEqual(window.location.origin + "/app/download");
		fireEvent.click(button("Copiar"));
		expect(await screen.findByText("Copiado")).toBeInTheDocument();
		expect(writeText).toHaveBeenCalledWith(link.href);
		change(screen.getByLabelText(/Novidades desta versão/), "Ajustes");
		fireEvent.click(button("Salvar novidades"));
		await waitFor(() => expect(api.updateMobileAppReleaseNotes).toHaveBeenCalledWith(15, "Ajustes"));
		expect(api.getMobileAppDashboard).toHaveBeenCalledTimes(2);
	});
	it("valida a publicação e limpa o formulário após upload simulado", async () => {
		api.getMobileAppDashboard.mockResolvedValueOnce({});
		await open("Aplicativo");
		const submit = await screen.findByRole("button", { name: "Publicar e atualizar link" });
		expect(submit.form.checkValidity()).toBe(false);
		const apk = new File(["teste"], "nova.apk");
		fireEvent.change(screen.getByLabelText(/Selecionar APK assinado/), { target: { files: [apk] } });
		change(screen.getByLabelText("Versão"), "2.0");
		change(screen.getByLabelText("Código"), "20");
		change(screen.getByLabelText("Notas da versão"), "Melhorias");
		fireEvent.submit(submit.form);
		expect(await screen.findByText(/Nova versao publicada/)).toBeInTheDocument();
		expect(api.uploadMobileApp).toHaveBeenCalledWith({
			apk,
			versionName: "2.0",
			versionCode: "20",
			notes: "Melhorias",
		});
		expect(screen.getByLabelText("Versão")).toHaveValue("");
		expect(api.getMobileAppDashboard).toHaveBeenCalledTimes(2);
	});
	it("exige confirmação, preserva o redirecionamento e encerra a janela apenas por ação explícita", async () => {
		await open("Controle");
		expect(button("Ativar manutenção")).toBeDisabled();
		change(screen.getByLabelText("Confirmação de manutenção"), "não");
		expect(button("Ativar manutenção")).toBeDisabled();
		fireEvent.click(screen.getByRole("checkbox"));
		const url = screen.getByLabelText(/Endereço de destino/);
		expect(url).toBeRequired();
		change(url, "https://exemplo.invalid/");
		change(screen.getByLabelText("Tempo automático"), "2");
		change(screen.getByLabelText("Unidade"), "hours");
		change(screen.getByLabelText("Confirmação de manutenção"), "MANUTENCAO");
		api.getMaintenanceDashboard.mockResolvedValueOnce({
			...dashboard,
			state: { active: true, message: "Atualização em curso" },
		});
		fireEvent.click(button("Ativar manutenção"));
		expect(await screen.findByText("Atualização em curso")).toBeInTheDocument();
		expect(api.activateMaintenance).toHaveBeenCalledWith(
			expect.objectContaining({
				confirmation: "MANUTENCAO",
				durationMinutes: 120,
				redirectEnabled: true,
				redirectUrl: "https://exemplo.invalid/",
			}),
		);
		expect(api.deactivateMaintenance).not.toHaveBeenCalled();
		fireEvent.click(button("Encerrar manutenção"));
		expect(await screen.findByText("Operação liberada")).toBeInTheDocument();
		expect(api.deactivateMaintenance).toHaveBeenCalledOnce();
	});
});
