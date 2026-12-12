import { describe, expect, it } from "vitest";
import {
	backofficeWhatsappUrl,
	buildBackofficeDispatchPlan,
} from "./backofficeDispatch";

const regionais = [
	{
		id: "triangulo",
		nome: "Triângulo Mineiro",
		cidades: [{ nome: "Uberlândia" }, { nome: "Araguari" }],
		gruposOperacionais: {
			delivery: {
				backoffices: [
					{ nome: "Ana", telefone: "34999990000", cidades: ["Uberlândia"] },
					{ nome: "Bruno", telefone: "34988880000", cidades: ["Araguari"] },
				],
			},
			field_service: {
				backoffices: [
					{ nome: "Carla", telefone: "34977770000", cidades: ["Uberlândia"] },
				],
			},
		},
	},
];

describe("distribuição diária para BackOffice", () => {
	it("separa agendamentos por regional, cidade e responsável", () => {
		const plan = buildBackofficeDispatchPlan(
			[
				{ codigo_cliente: "1", cliente_nome: "Cliente A", cidade: "Uberlandia", hora: "10:00", os: "OS-1" },
				{ codigo_cliente: "2", cliente_nome: "Cliente B", cidade: "Araguari", hora: "09:00", os: "OS-2" },
			],
			"2026-12-11",
			regionais,
		);

		expect(plan.groups).toHaveLength(3);
		const bruno = plan.groups.find((group) => group.backoffice.nome === "Bruno");
		const ana = plan.groups.find((group) => group.backoffice.nome === "Ana");
		const carla = plan.groups.find((group) => group.backoffice.nome === "Carla");
		expect(bruno.message).toContain("(2) Cliente B");
		expect(ana.message).toContain("O.S. OS-1");
		expect(ana.areaLabel).toBe("Delivery");
		expect(carla.message).toContain("*Área:* Field Service");
		expect(plan.unassigned).toHaveLength(0);
	});

	it("destaca cidades sem responsável cadastrado", () => {
		const plan = buildBackofficeDispatchPlan(
			[{ codigo_cliente: "3", cliente_nome: "Cliente C", cidade: "Patos de Minas" }],
			"2026-12-11",
			regionais,
		);

		expect(plan.groups).toHaveLength(0);
		expect(plan.unassigned[0].reason).toBe("Cidade sem regional cadastrada");
	});

	it("gera link do WhatsApp com a mensagem pronta", () => {
		const url = backofficeWhatsappUrl("(34) 99999-0000", "Olá, Ana!");
		expect(url).toBe("https://wa.me/5534999990000?text=Ol%C3%A1%2C%20Ana!");
	});

	it("inclui o agente autorizado da cidade como destinatário", () => {
		const plan = buildBackofficeDispatchPlan(
			[{ id: "agenda-1", codigo_cliente: "4", cliente_nome: "Cliente D", cidade: "Uberlândia" }],
			"2026-12-11",
			regionais,
			[{ cidade: "Uberlandia", responsavel: { nome: "Agente Centro", telefone: "34966660000" } }],
		);

		const agent = plan.groups.find((group) => group.area === "authorized_agent");
		expect(agent).toBeTruthy();
		expect(agent.areaLabel).toBe("Agente autorizado");
		expect(agent.message).toContain("Cliente D");
	});
});
