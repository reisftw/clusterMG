export function appointmentNoticeAttempt(data = {}) {
	return Number(data.reagendamento_numero || 0);
}

export function appointmentNoticeTimestamp(data = {}, emittedAt = "") {
	return (
		(appointmentNoticeAttempt(data) > 0 &&
			(data.atualizado_em || data.updatedAt || data.updated_at)) ||
		data.criado_em ||
		data.createdAt ||
		data.created_at ||
		emittedAt
	);
}

export function appointmentNoticeIdentity(id, data = {}) {
	return `${id}:attempt:${appointmentNoticeAttempt(data)}`;
}

export function appointmentNoticeActor(data = {}) {
	return (
		(appointmentNoticeAttempt(data) > 0 && data.atualizado_por_nome) ||
		data.agendado_por_nome ||
		data.atendente_nome ||
		data.criado_por_nome ||
		data.usuario_nome ||
		"Não informado"
	);
}
