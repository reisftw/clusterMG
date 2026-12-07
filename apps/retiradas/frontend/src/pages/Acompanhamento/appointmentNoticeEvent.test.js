import { describe, expect, it } from "vitest";
import {
	appointmentNoticeActor,
	appointmentNoticeIdentity,
	appointmentNoticeTimestamp,
} from "./appointmentNoticeEvent";

describe("normalizeAppointmentNotice", () => {
	it("gera um novo aviso para cada reagendamento e usa a atualizacao recente", () => {
		const base = {
				id: "agendamento-1",
				cliente_nome: "Cliente Teste",
				criado_em: "2026-01-02T10:00:00.000Z",
				atualizado_em: new Date().toISOString(),
				atualizado_por_nome: "PAMELA GONCALVES SILVA",
				status: "Aguardando dia",
		};

		const first = { ...base, reagendamento_numero: 1 };
		const second = { ...base, reagendamento_numero: 2 };

		expect(appointmentNoticeTimestamp(first)).toBe(first.atualizado_em);
		expect(appointmentNoticeIdentity(first.id, first)).toBe("agendamento-1:attempt:1");
		expect(appointmentNoticeIdentity(second.id, second)).toBe("agendamento-1:attempt:2");
		expect(appointmentNoticeActor(first)).toBe("PAMELA GONCALVES SILVA");
	});
});
