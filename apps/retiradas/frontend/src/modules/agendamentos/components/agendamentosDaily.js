function formatDate(value) {
	return value
		? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR")
		: "-";
}

export function appointmentTime(item = {}) {
	return String(item.hora || item.turno || "Sem horário").slice(0, 5);
}

export function formatDailyAppointmentsWhatsapp(items = [], selectedDay = "") {
	const rows = items
		.slice()
		.sort((a, b) => appointmentTime(a).localeCompare(appointmentTime(b), "pt-BR"))
		.map((item) => {
			const code = String(item.codigo_cliente || "Sem código").trim();
			const name = String(item.cliente_nome || "Cliente sem nome").trim();
			const city = String(item.cidade || "Cidade não informada").trim();
			return `• ${appointmentTime(item)} | (${code}) ${name} | ${city}`;
		});
	return [`*Agendamentos de ${formatDate(selectedDay)}*`, "", ...rows].join("\n");
}
