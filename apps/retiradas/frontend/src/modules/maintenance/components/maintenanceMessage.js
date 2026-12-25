export const DEFAULT_MAINTENANCE_MESSAGE =
	"Estamos realizando uma manutenção programada. Voltaremos em breve.";

// A base já contém janelas cadastradas com a mensagem padrão sem acentos.
const LEGACY_MESSAGE = "Estamos realizando uma manutencao programada. Voltaremos em breve.";

export function publicMaintenanceMessage(message) {
	if (message === LEGACY_MESSAGE) return DEFAULT_MAINTENANCE_MESSAGE;
	return message || "O site está temporariamente indisponível enquanto nossa equipe trabalha para normalizar tudo.";
}
