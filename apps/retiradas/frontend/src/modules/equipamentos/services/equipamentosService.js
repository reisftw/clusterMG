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
export const buscarCatalogoPatrimonial = () => requestVpsApi("/equipment-inventory/catalog-options");
export const salvarOpcaoCatalogoPatrimonial = (type, code, data) => requestVpsApi(`/equipment-inventory/catalog-options/${encodeURIComponent(type)}/${encodeURIComponent(code || data.code)}`, { method: "PUT", body: JSON.stringify(data) });
export const buscarClientesPatrimoniais = (filters = {}) => requestVpsApi(`/equipment-inventory/clients?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined)).toString()}`);
export const buscarAtivosPatrimoniais = (filters = {}) => requestVpsApi(`/equipment-inventory/assets?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined)).toString()}`);
export const atualizarDestinoPatrimonial = (identity, data) => requestVpsApi(`/equipment-inventory/assets/${encodeURIComponent(identity)}/disposition`, { method: "PUT", body: JSON.stringify(data) });
export const buscarPrioridadesPatrimoniais = (filters = {}) => requestVpsApi(`/equipment-inventory/priorities?${new URLSearchParams(filters).toString()}`);
export const buscarMetasPatrimoniais = () => requestVpsApi("/equipment-inventory/goals");
export const salvarMetaPatrimonial = (data) => requestVpsApi("/equipment-inventory/goals", { method: "PUT", body: JSON.stringify(data) });
export const buscarClientePatrimonial = (identifier) => requestVpsApi(`/equipment-inventory/clients/${encodeURIComponent(identifier)}`);
export const sincronizarMovimentosPatrimoniaisCliente = (identifier) => requestVpsApi(`/equipment-inventory/clients/${encodeURIComponent(identifier)}/movements/sync`, { method: "POST" });
export const buscarAnalyticsPatrimonial = () => requestVpsApi("/equipment-inventory/analytics");
export const buscarMovimentacoesPatrimoniais = (filters = {}) => requestVpsApi(`/equipment-inventory/movements?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined)).toString()}`);
export const buscarConciliacaoPatrimonial = () => requestVpsApi("/equipment-inventory/reconciliation");
export const aplicarEdicaoMassaPatrimonial = (data) => requestVpsApi("/equipment-inventory/bulk", { method: "POST", body: JSON.stringify(data) });
export const buscarAliasesPatrimoniais = () => requestVpsApi("/equipment-inventory/aliases");
export const salvarAliasPatrimonial = (data) => requestVpsApi("/equipment-inventory/aliases", { method: "PUT", body: JSON.stringify(data) });
export const buscarBalancoPatrimonial = (filters = {}) => requestVpsApi(`/equipment-inventory/balance?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString()}`);
export const buscarHistoricoPatrimonial = (limit = 90) => requestVpsApi(`/equipment-inventory/history/snapshots?limit=${encodeURIComponent(limit)}`);
export const buscarFilaPatrimonial = (filters = {}) => requestVpsApi(`/equipment-inventory/sync/queue?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined)).toString()}`);
export const buscarMonitoramentoPatrimonial = () => requestVpsApi("/equipment-inventory/monitoring");
export const buscarAuditoriaPatrimonial = (filters = {}) => requestVpsApi(`/equipment-inventory/audit?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== undefined)).toString()}`);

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
