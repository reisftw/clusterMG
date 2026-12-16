import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AgendamentosV2Page from "./AgendamentosV2Page";
import { formatDailyAppointmentsWhatsapp } from "./agendamentosDaily";

vi.mock("../../../context/AuthContext", () => ({ useAuthContext: () => ({ currentUser: {} }) }));
vi.mock("../../../constants/roles", () => ({ hasPermission: () => true }));
vi.mock("../services/agendamentosService", () => ({
	buscarAgendamentosDominio: async () => {
		const now = new Date();
		const month = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
		return [
			{ id: "a", cliente_nome: "Cliente teste", data: month + "-17", status: "Enviado ao tecnico" },
			{ id: "wa_b", cliente_nome: "Cliente teste", data: month + "-20", status: "Aguardando dia" },
		];
	},
	buscarAgendamentosPaginados: async () => ({ items: [], total: 0, totalPages: 1 }),
	buscarResumoAgendamentos: async () => ({}),
	buscarMetricasAgendamentos: async () => ({}),
	buscarStatusVerificacaoAgendamentos: async () => ({}),
}));

describe("AgendamentosV2Page calendário diário", () => {
	it.each([
		[/^17\/.*: 1 agendamentos/, "Enviado à regional", "Enviado ao tecnico"],
		[/^20\/.*: 1 agendamentos/, "Aguardando dia", "Aguardando dia"],
	])("abre o dia %s e exibe o status atual no seletor", async (day, label, value) => {
		render(<AgendamentosV2Page />);
		fireEvent.click(await screen.findByRole("button", { name: day }));
		expect(screen.getByText(/Cliente teste/)).toBeTruthy();
		expect(screen.getByRole("option", { name: label, selected: true }).value).toBe(value);
	});

	it("gera a lista de WhatsApp ordenada com código, nome, horário e cidade", () => {
		const text = formatDailyAppointmentsWhatsapp(
			[
				{
					codigo_cliente: "200",
					cliente_nome: "Cliente Tarde",
					hora: "16:00:00",
					cidade: "Lavras",
				},
				{
					codigo_cliente: "100",
					cliente_nome: "Cliente Manhã",
					hora: "09:10:00",
					cidade: "Betim",
				},
			],
			"2026-12-07",
		);

		expect(text).toBe(
			"*Agendamentos de 07/12/2026*\n\n" +
				"• 09:10 | (100) Cliente Manhã | Betim\n" +
				"• 16:00 | (200) Cliente Tarde | Lavras",
		);
	});
});
