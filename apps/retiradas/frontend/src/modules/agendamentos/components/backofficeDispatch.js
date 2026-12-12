function text(value) {
	return String(value ?? "").trim();
}

function normalize(value) {
	return text(value)
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-zA-Z0-9]+/g, " ")
		.toLowerCase()
		.trim();
}

function formatDate(value) {
	return value
		? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR")
		: "-";
}

function appointmentTime(item = {}) {
	return text(item.hora || item.turno || "Sem horário").slice(0, 5);
}

const OPERATIONAL_AREAS = [
	{ key: "delivery", label: "Delivery" },
	{ key: "field_service", label: "Field Service" },
];

function backofficesForArea(regional = {}, area) {
	const groups = regional.gruposOperacionais || regional.grupos_operacionais || {};
	const group = groups[area] || {};
	if (Array.isArray(group.backoffices) && group.backoffices.length) {
		return group.backoffices;
	}
	if (group.backoffice?.nome) return [group.backoffice];
	if (area === "delivery" && Array.isArray(regional.backoffices) && regional.backoffices.length) {
		return regional.backoffices;
	}
	return area === "delivery" && regional.backoffice?.nome ? [regional.backoffice] : [];
}

function regionalForCity(regionais, city) {
	const key = normalize(city);
	if (!key) return null;
	return regionais.find((regional) =>
		(regional.cidades || []).some((item) => normalize(item?.nome) === key),
	);
}

function backofficesForCity(regional, city, area) {
	const cityKey = normalize(city);
	return backofficesForArea(regional, area).filter((backoffice) => {
		const assigned = Array.isArray(backoffice.cidades)
			? backoffice.cidades.filter(Boolean)
			: [];
		return !assigned.length || assigned.some((item) => normalize(item) === cityKey);
	});
}

export function formatBackofficeDispatchMessage(group, selectedDay) {
	const sorted = group.items
		.slice()
		.sort((left, right) => appointmentTime(left).localeCompare(appointmentTime(right), "pt-BR"));
	const lines = sorted.map((item) => {
		const code = text(item.codigo_cliente) || "Sem código";
		const name = text(item.cliente_nome) || "Cliente sem nome";
		const city = text(item.cidade) || "Cidade não informada";
		const order = text(item.os);
		return `• ${appointmentTime(item)} | (${code}) ${name} | ${city}${order ? ` | O.S. ${order}` : ""}`;
	});
	return [
		`Olá, ${text(group.backoffice.nome) || "BackOffice"}!`,
		"",
		`*Retiradas agendadas · ${formatDate(selectedDay)}*`,
		`*Regional:* ${group.regional}`,
		`*Área:* ${group.areaLabel}`,
		`*Cidades:* ${group.cities.join(" · ")}`,
		"",
		...lines,
		"",
		`*Total:* ${sorted.length} retirada(s).`,
		"Favor encaminhar aos técnicos responsáveis.",
	].join("\n");
}

export function buildBackofficeDispatchPlan(items = [], selectedDay = "", regionais = [], agentes = []) {
	const groups = new Map();
	const unassigned = [];

	for (const item of items) {
		const city = text(item.cidade);
		const regional = regionalForCity(regionais, city);
		if (!regional) {
			unassigned.push({ item, reason: city ? "Cidade sem regional cadastrada" : "Cidade não informada" });
			continue;
		}
		let matched = false;
		for (const area of OPERATIONAL_AREAS) {
			const backoffices = backofficesForCity(regional, city, area.key);
			for (const [index, backoffice] of backoffices.entries()) {
				matched = true;
				const identity = normalize(backoffice.telefone || backoffice.email || backoffice.nome) || `backoffice-${index}`;
				const key = `${selectedDay}:${regional.id || normalize(regional.nome)}:${area.key}:${identity}`;
				if (!groups.has(key)) {
					groups.set(key, {
						id: key,
						regional: text(regional.nome) || "Regional não informada",
						area: area.key,
						areaLabel: area.label,
						backoffice,
						cities: [],
						items: [],
					});
				}
				const group = groups.get(key);
				if (city && !group.cities.includes(city)) group.cities.push(city);
				group.items.push(item);
			}
		}
		const cityAgents = agentes.filter((agent) => normalize(agent.cidade) === normalize(city));
		for (const [index, agent] of cityAgents.entries()) {
			const responsible = agent.responsavel || agent;
			const identity = normalize(responsible.telefone || responsible.email || responsible.nome) || `agente-${index}`;
			const key = `${selectedDay}:${regional.id || normalize(regional.nome)}:authorized_agent:${identity}`;
			matched = true;
			if (!groups.has(key)) groups.set(key, { id: key, regional: text(regional.nome) || text(agent.regional_nome) || "Regional não informada", area: "authorized_agent", areaLabel: "Agente autorizado", backoffice: responsible, cities: [], items: [] });
			const group = groups.get(key);
			if (city && !group.cities.includes(city)) group.cities.push(city);
			group.items.push(item);
		}
		if (!matched) unassigned.push({ item, reason: "Regional sem BackOffice ou agente autorizado para a cidade" });
	}

	const result = [...groups.values()]
		.map((group) => ({
			...group,
			cities: group.cities.sort((a, b) => a.localeCompare(b, "pt-BR")),
			message: formatBackofficeDispatchMessage(group, selectedDay),
		}))
		.sort((a, b) => `${a.regional} ${a.areaLabel} ${a.backoffice.nome}`.localeCompare(`${b.regional} ${b.areaLabel} ${b.backoffice.nome}`, "pt-BR"));
	return { groups: result, unassigned };
}

export function backofficeWhatsappUrl(phone, message) {
	const digits = text(phone).replace(/\D/g, "");
	if (!digits) return "";
	const number = digits.startsWith("55") ? digits : `55${digits}`;
	return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
