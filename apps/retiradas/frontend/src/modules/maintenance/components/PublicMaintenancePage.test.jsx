import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicMaintenancePage from "./PublicMaintenancePage";
import { getPublicMaintenanceStatus } from "../services/maintenanceService";
import { DEFAULT_MAINTENANCE_MESSAGE } from "./maintenanceMessage";

vi.mock("../services/maintenanceService", () => ({ getPublicMaintenanceStatus: vi.fn() }));

describe("Aviso público de manutenção", () => {
	beforeEach(() => vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-24T12:00:00Z")));
	afterEach(() => vi.restoreAllMocks());

	it("exibe a mensagem antiga com acentos e mantém a consulta de retorno", async () => {
		const onStatusChange = vi.fn();
		getPublicMaintenanceStatus.mockResolvedValue({ active: false });
		render(
			<PublicMaintenancePage
				status={{
					message: "Estamos realizando uma manutencao programada. Voltaremos em breve.",
					scheduledEndAt: "2026-12-24T12:02:00Z",
				}}
				onStatusChange={onStatusChange}
			/>,
		);
		expect(screen.getByText("Manutenção em andamento")).toBeInTheDocument();
		expect(screen.getByText(DEFAULT_MAINTENANCE_MESSAGE)).toBeInTheDocument();
		expect(screen.getByText("Já estamos trabalhando")).toBeInTheDocument();
		expect(screen.getByText(/Previsão: 2 min\. Consulte pelo botão/)).toBeInTheDocument();
		expect(screen.getByRole("region", { name: "Informações da manutenção" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Verificar novamente" }));
		await waitFor(() => expect(onStatusChange).toHaveBeenCalledWith({ active: false }));
	});

	it("respeita mensagens personalizadas, inclusive sem previsão", () => {
		const message = "A manutenção da unidade São João terminará às 18h.";
		const { rerender } = render(<PublicMaintenancePage status={{ message }} />);
		expect(screen.getByText(message)).toBeInTheDocument();
		expect(screen.getByText(/ajustes forem concluídos/)).toBeInTheDocument();
		rerender(<PublicMaintenancePage status={{ scheduledEndAt: "2026-12-24T13:17:00Z" }} />);
		expect(screen.getByText(/Previsão: 1h 17min/)).toBeInTheDocument();
		expect(screen.getByText(/temporariamente indisponível/)).toBeInTheDocument();
	});
});
