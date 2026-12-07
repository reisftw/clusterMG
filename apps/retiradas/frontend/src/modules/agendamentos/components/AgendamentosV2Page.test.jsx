import { describe, expect, it } from "vitest";
import { formatDailyAppointmentsWhatsapp } from "./agendamentosDaily";

describe("AgendamentosV2Page calendário diário", () => {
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
