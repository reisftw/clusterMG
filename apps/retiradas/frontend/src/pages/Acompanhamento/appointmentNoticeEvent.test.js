import { describe, expect, it } from "vitest";
import { normalizeAppointmentNotice } from "./appointmentNoticeEvent";

describe("normalizeAppointmentNotice", () => {
	it("gera um novo aviso para cada reagendamento e usa a atualizacao recente", () => {
		const base = {
			collectionPath: "agendamentos",
			action: "rescheduled",
			documentId: "agendamento-1",
			data: {
				id: "agendamento-1",
				cliente_nome: "Cliente Teste",
				criado_em: "2026-01-02T10:00:00.000Z",
				atualizado_em: new Date().toISOString(),
				atualizado_por_nome: "PAMELA GONCALVES SILVA",
				status: "Aguardando dia",
			},
		};

		const first = normalizeAppointmentNotice({
			...base,
			data: { ...base.data, reagendamento_numero: 1 },
		});
		const second = normalizeAppointmentNotice({
			...base,
			data: { ...base.data, reagendamento_numero: 2 },
		});

		expect(first).toMatchObject({
			id: "agendamento-1",
			noticeKey: "agendamento-1:attempt:1",
			agendadoPor: "PAMELA GONCALVES SILVA",
		});
		expect(second.noticeKey).toBe("agendamento-1:attempt:2");
	});

	it("ignora evento antigo sem impedir um reagendamento atualizado", () => {
		const oldCreatedAt = "2026-01-02T10:00:00.000Z";
		const oldEvent = normalizeAppointmentNotice({
			collectionPath: "agendamentos",
			documentId: "agendamento-2",
			data: { criado_em: oldCreatedAt },
		});
		const rescheduled = normalizeAppointmentNotice({
			collectionPath: "agendamentos",
			documentId: "agendamento-2",
			action: "rescheduled",
			data: {
				criado_em: oldCreatedAt,
				atualizado_em: new Date().toISOString(),
				reagendamento_numero: 1,
			},
		});

		expect(oldEvent).toBeNull();
		expect(rescheduled?.noticeKey).toBe("agendamento-2:attempt:1");
	});
});
