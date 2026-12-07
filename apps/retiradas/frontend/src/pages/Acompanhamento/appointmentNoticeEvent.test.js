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
				data: "2026-12-08",
				hora: "16:00:00",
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
			data: { criado_em: oldCreatedAt, data: "2026-12-08", turno: "Integral" },
		});
		const rescheduled = normalizeAppointmentNotice({
			collectionPath: "agendamentos",
			documentId: "agendamento-2",
			action: "rescheduled",
			data: {
				criado_em: oldCreatedAt,
				atualizado_em: new Date().toISOString(),
				reagendamento_numero: 1,
				data: "2026-12-08",
				turno: "Integral",
			},
		});

		expect(oldEvent).toBeNull();
		expect(rescheduled?.noticeKey).toBe("agendamento-2:attempt:1");
		expect(rescheduled?.hora).toBe("Integral");
	});

	it("aguarda o evento completo antes de exibir data e horário", () => {
		const event = {
			collectionPath: "agendamentos",
			documentId: "agendamento-3",
			data: { criado_em: new Date().toISOString() },
		};

		expect(normalizeAppointmentNotice(event)).toBeNull();
		expect(
			normalizeAppointmentNotice({
				...event,
				data: {
					...event.data,
					data: "08/12/2026",
					hora: "09:30:00",
				},
			}),
		).toMatchObject({ data: "2026-12-08", hora: "09:30" });
	});
});
