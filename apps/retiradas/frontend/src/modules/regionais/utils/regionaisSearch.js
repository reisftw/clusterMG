const OPERATIONAL_AREAS = [
	{ value: "delivery", label: "Delivery" },
	{ value: "field_service", label: "Field Service" },
];

function normalizeSearch(value = "") {
	return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function backofficesForGroup(group = {}, fallback = []) {
	if (Array.isArray(group.backoffices) && group.backoffices.length) return group.backoffices;
	if (group.backoffice?.nome) return [group.backoffice];
	return fallback;
}

function operationalGroups(regional = {}) {
	const groups = regional.gruposOperacionais || regional.grupos_operacionais || {};
	const legacy = Array.isArray(regional.backoffices) && regional.backoffices.length
		? regional.backoffices
		: regional.backoffice?.nome ? [regional.backoffice] : [];
	return {
		delivery: { backoffices: backofficesForGroup(groups.delivery, legacy) },
		field_service: { backoffices: backofficesForGroup(groups.field_service) },
	};
}

export function buildBackofficeSearchResults(regionais = [], search = "") {
	const term = normalizeSearch(search);
	if (!term) return [];
	return regionais.flatMap((regional) => {
		const groups = operationalGroups(regional);
		const regionalCities = (regional.cidades || []).map((cidade) => cidade.nome).filter(Boolean);
		return OPERATIONAL_AREAS.flatMap((area) =>
			(groups[area.value]?.backoffices || []).flatMap((backoffice, index) => {
				if (!backoffice?.nome && !backoffice?.telefone && !backoffice?.email) return [];
				const cities = backoffice.cidades?.length ? backoffice.cidades : regionalCities;
				const searchable = normalizeSearch(`${backoffice.nome} ${backoffice.telefone} ${backoffice.email} ${cities.join(" ")} ${regional.nome}`);
				if (!searchable.includes(term)) return [];
				return [{ id: `${regional.id}-${area.value}-${index}`, regionalId: regional.id, regional: regional.nome, area: area.label, backoffice, cities, allRegionalCities: !backoffice.cidades?.length }];
			}),
		);
	}).sort((a, b) => a.backoffice.nome.localeCompare(b.backoffice.nome, "pt-BR"));
}
