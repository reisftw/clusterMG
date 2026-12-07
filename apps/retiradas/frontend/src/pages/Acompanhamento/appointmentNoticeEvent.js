import { COLLECTIONS } from "../../constants/dataCollections";

function isCurrentNotice(value, action, now = Date.now()) {
	if (action === "delete") return false;
	if (!value) return true;
	const timestamp = new Date(value).getTime();
	return !Number.isFinite(timestamp) || now - timestamp <= 90_000;
}

function resolveNoticeId(event, data) {
	if (event.documentId || data.id) return event.documentId || data.id;
	return [
		data.codigo_cliente || "",
		data.data || "",
		data.hora || data.turno || "",
	].join("-");
}

export function normalizeAppointmentNotice(event = {}) {
	if (event.collectionPath !== COLLECTIONS.AGENDAMENTOS) return null;
	const data = event.data && typeof event.data === "object" ? event.data : {};
	const rescheduleAttempt = Number(data.reagendamento_numero || 0);
	const createdAt =
		(rescheduleAttempt > 0 &&
			(data.atualizado_em || data.updatedAt || data.updated_at)) ||
		data.criado_em ||
		data.createdAt ||
		data.created_at ||
		event.emittedAt;
	if (!isCurrentNotice(createdAt, event.action)) return null;

	const id = resolveNoticeId(event, data);
	const date = data.data || data.data_agendamento || "";
	const time = data.hora || data.hora_agendamento || data.turno || "";

	return {
		id,
		noticeKey: `${id}:attempt:${rescheduleAttempt}`,
		key: `${date || "-"}|${time || "-"}`,
		cliente:
			data.cliente_nome ||
			data.cliente ||
			data.nome_cliente ||
			(data.codigo_cliente
				? `Cliente ${data.codigo_cliente}`
				: "Cliente não informado"),
		codigo: data.codigo_cliente || data.contrato || data.os || "",
		data: date,
		hora: time || "Sem horário",
		agendadoPor:
			(rescheduleAttempt > 0 && data.atualizado_por_nome) ||
			data.agendado_por_nome ||
			data.atendente_nome ||
			data.criado_por_nome ||
			data.usuario_nome ||
			"Não informado",
		cidade: data.cidade || "",
	};
}
