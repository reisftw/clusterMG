import { COLLECTIONS } from "../../../constants/dataCollections";
import {
	createVpsDocument,
	deleteVpsDocument,
	listVpsDocuments,
	updateVpsDocument,
} from "../../../services/vpsApiClient";
import { requestVpsApi } from "../../../services/vpsApiClient";

export const buscarInventarioEquipamentos = (filters = {}) => {
	const query = new URLSearchParams(
		Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined),
	);
	return requestVpsApi(`/equipment-inventory/dashboard?${query.toString()}`);
};
export const sincronizarInventarioEquipamentos = () => requestVpsApi("/equipment-inventory/sync", { method: "POST" });
export const salvarValorEquipamento = (key, data) => requestVpsApi(`/equipment-inventory/valuations/${encodeURIComponent(key)}`, { method: "PUT", body: JSON.stringify(data) });

export const buscarEquipamentos = async () =>
	listVpsDocuments(COLLECTIONS.EQUIPAMENTOS, { limit: 500 });

export const criarEquipamento = async (dados) =>
	createVpsDocument(COLLECTIONS.EQUIPAMENTOS, {
		...dados,
		criado_em: new Date().toISOString(),
	});

export const atualizarEquipamento = async (id, dados) =>
	updateVpsDocument(`${COLLECTIONS.EQUIPAMENTOS}/${id}`, {
		...dados,
		atualizado_em: new Date().toISOString(),
	});

export const excluirEquipamento = async (id) =>
	deleteVpsDocument(`${COLLECTIONS.EQUIPAMENTOS}/${id}`);
