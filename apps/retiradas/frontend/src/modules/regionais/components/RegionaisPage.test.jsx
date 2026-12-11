import { buildBackofficeSearchResults } from "../utils/regionaisSearch";
import { whatsappUrl } from "../utils/regionaisUtils";

describe("busca de BackOffice por pessoa e cidade", () => {
	const regionais = [{
		id: "regional-1",
		nome: "CENTRAL MINEIRA",
		cidades: [{ nome: "SETE LAGOAS" }, { nome: "CURVELO" }],
		gruposOperacionais: {
			delivery: { backoffices: [{ nome: "Maria Silva", telefone: "31999990000", cidades: ["CURVELO"] }] },
			field_service: { backoffices: [{ nome: "João Souza", telefone: "31988880000" }] },
		},
	}];

	it("encontra por nome e por cidade vinculada", () => {
		expect(buildBackofficeSearchResults(regionais, "maria")[0].backoffice.nome).toBe("Maria Silva");
		expect(buildBackofficeSearchResults(regionais, "curvelo").some((item) => item.backoffice.nome === "Maria Silva")).toBe(true);
	});

	it("considera toda a regional para cadastro legado sem cidades", () => {
		const result = buildBackofficeSearchResults(regionais, "sete lagoas");
		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({ allRegionalCities: true, backoffice: { nome: "João Souza" } });
	});

	it("gera conversa do WhatsApp ao clicar no telefone", () => {
		expect(whatsappUrl("(31) 99999-0000")).toBe("https://wa.me/5531999990000");
	});
});
