import { expect, it } from "vitest";
import { AGENDAMENTO_STATUS, STATUS_ENVIO_REGIONAL, rotuloStatusAgendamento } from "./constants";

it("preserva o identificador da API e apresenta o envio à regional", () => {
	expect(STATUS_ENVIO_REGIONAL).toBe("Enviado ao tecnico");
	expect(AGENDAMENTO_STATUS).toContain(STATUS_ENVIO_REGIONAL);
	expect(rotuloStatusAgendamento(STATUS_ENVIO_REGIONAL)).toBe("Enviado à regional");
	expect(rotuloStatusAgendamento("Enviado ao técnico")).toBe("Enviado à regional");
	for (const status of AGENDAMENTO_STATUS.filter((value) => value !== STATUS_ENVIO_REGIONAL)) {
		expect(rotuloStatusAgendamento(status)).toBe(status);
	}
});
