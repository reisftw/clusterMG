export const AGENDAMENTO_STATUS = [
	"Aguardando dia",
	"Enviado ao tecnico",
	"Entregue",
	"Concluido",
	"Nao recolhido",
	"Aguardando recontato",
	"Aguardando cliente",
	"Cancelado",
	"Multa",
];

// A API e o histórico usam o identificador original.
export const STATUS_ENVIO_REGIONAL = "Enviado ao tecnico";
export function rotuloStatusAgendamento(status) {
	return status === STATUS_ENVIO_REGIONAL || status === "Enviado ao técnico" ? "Enviado à regional" : status;
}

export const AGENDAMENTO_TURNOS = ["Manha", "Tarde", "Noite", "Integral"];

export const STATUS_STYLES = {
	"Aguardando dia": "bg-amber-50 text-amber-700 border-amber-200",
	"Enviado ao tecnico": "bg-blue-50 text-blue-700 border-blue-200",
	Entregue: "bg-emerald-50 text-emerald-700 border-emerald-200",
	Concluido: "bg-emerald-50 text-emerald-700 border-emerald-200",
	"Nao recolhido": "bg-orange-50 text-orange-700 border-orange-200",
	"Aguardando recontato": "bg-orange-50 text-orange-700 border-orange-300",
	"Aguardando cliente": "bg-yellow-50 text-yellow-800 border-yellow-300",
	Cancelado: "bg-red-50 text-red-700 border-red-200",
	Multa: "bg-violet-50 text-violet-700 border-violet-200",
};
