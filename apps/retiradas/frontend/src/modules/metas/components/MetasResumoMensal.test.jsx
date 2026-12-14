import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MetasResumoMensal from "./MetasResumoMensal";

it("mostra a base e o ano consultados e navega só entre meses com dados", async () => {
	const user = userEvent.setup();
	const onSelectMes = vi.fn();
	const data = { meta: 650, totalOS: 420, cancelamentos: 1000 };
	const props = {
		allData: {
			Janeiro: { ...data, mes: "Janeiro" },
			Março: { ...data, mes: "Março" },
		},
		source: "ONNET",
		onSelectMes,
		mesSelecionado: "Janeiro",
	};
	const { rerender } = render(<MetasResumoMensal {...props} year={2026} />);
	await user.click(screen.getByTitle("Janeiro"));
	expect(screen.getByText("Janeiro 2026")).toBeVisible();
	expect(screen.getByText("Retirada FTTH · ONNET")).toBeVisible();
	expect(screen.getByLabelText("Mês anterior")).toBeDisabled();
	await user.click(screen.getByLabelText("Próximo mês"));
	expect(onSelectMes).toHaveBeenLastCalledWith("Março");
	expect(screen.getByText("Março 2026")).toBeVisible();
	expect(screen.getByLabelText("Próximo mês")).toBeDisabled();
	await user.keyboard("{Escape}");
	expect(screen.queryByText("Março 2026")).not.toBeInTheDocument();
	rerender(<MetasResumoMensal {...props} year={2027} />);
	await user.click(screen.getByTitle("Janeiro"));
	expect(screen.getByText("Janeiro 2027")).toBeVisible();
});
