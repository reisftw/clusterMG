import {
	buildCacheKey,
	getOrLoadCachedValue,
	invalidateCache,
} from "../../../services/dataCache";
import {
	deleteVpsDocument,
	getVpsDocument,
	setVpsDocument,
} from "../../../services/vpsApiClient";

const CITY_DISPLAY_ALIASES = {
	AGUIANIL: "Aguanil",
};

function normalizaTexto(valor) {
	return String(valor ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-zA-Z0-9]+/g, " ")
		.trim()
		.replace(/\s+/g, " ")
		.toUpperCase();
}

function normalizaCidade(valor) {
	const cidade = String(valor ?? "").trim();
	if (!cidade) return "";
	return CITY_DISPLAY_ALIASES[normalizaTexto(cidade)] || cidade;
}

function deduplicarCidades(cidades = []) {
	const map = new Map();

	cidades.forEach((cidade) => {
		const nome = normalizaCidade(cidade?.cidade || cidade?.nome);
		const key = normalizaTexto(nome);
		if (!key) return;
		map.set(key, { ...cidade, cidade: nome });
	});

	return [...map.values()];
}

const MONTHORDER = [
	"Janeiro",
	"Fevereiro",
	"Marco",
	"Abril",
	"Maio",
	"Junho",
	"Julho",
	"Agosto",
	"Setembro",
	"Outubro",
	"Novembro",
	"Dezembro",
];

const CACHE_KEYS = {
	todos: (year) => `metas-dashboard-agentes:todos:${year}`,
};

const LEGACY_YEAR = 2026;
const documentId = (month, year) => Number(year) === LEGACY_YEAR ? month : `${year}-${month}`;

function normalizeDashboardAgenteRow(row = {}) {
	const cidade = normalizaCidade(row.cidade || row.nome || row.name);
	return {
		...row,
		cidade,
		name: cidade,
		total: Number(row.total ?? row.realizado ?? 0),
		meta: Number(row.meta ?? row.meta80 ?? 0),
		pct: Number(row.pct ?? row.percent ?? 0),
		daily: Array.isArray(row.daily) ? row.daily : [],
		lojaAgentesTotal: Number(row.lojaAgentesTotal || 0),
		lojaAgentesDaily: Array.isArray(row.lojaAgentesDaily)
			? row.lojaAgentesDaily
			: [],
	};
}

export async function buscarTodosDashboardAgentes(force = false, year = new Date().getFullYear()) {
	const { data } = await getOrLoadCachedValue(
		CACHE_KEYS.todos(year),
		async () => {
			const entries = await Promise.all(
				MONTHORDER.map(async (mes) => {
					const doc = await getVpsDocument(`dashboardagentes/${documentId(mes, year)}`).catch(
						() => null,
					);
					// Extraido pra achado javascript:S3358 (ternario aninhado).
					let cidades = [];
					if (Array.isArray(doc?.cidades)) cidades = doc.cidades;
					else if (Array.isArray(doc?.cidadesRanking)) cidades = doc.cidadesRanking;
					return [
						mes,
						deduplicarCidades(cidades).map(normalizeDashboardAgenteRow),
					];
				}),
			);
			return Object.fromEntries(entries.filter(([, rows]) => rows.length > 0));
		},
		{ ttlMs: 10 * 60 * 1000, force },
	);

	return data || {};
}

export function invalidateDashboardAgentesCache() {
	const currentYear = new Date().getFullYear();
	[LEGACY_YEAR, currentYear, currentYear + 1].forEach((year) => invalidateCache(CACHE_KEYS.todos(year)));
}

export async function salvarDashboardAgentes(agentesData, year = new Date().getFullYear()) {
	try {
		await Promise.all(
			MONTHORDER.map(async (mes) => {
				const cidades = agentesData[mes];

				if (!cidades || cidades.length === 0) {
					await deleteVpsDocument(`dashboardagentes/${documentId(mes, year)}`).catch(() => {});
					return;
				}

				const cidadesNorm = deduplicarCidades(cidades).map((c) => ({
					nome: normalizaCidade(c.cidade),
					cancelamentos: c.cancelamentos,
					meta80: c.meta,
					realizado: c.total,
					falta: c.meta - c.total,
					pct: c.pct,
					daily: c.daily,
					lojaAgentesTotal: Number(c.lojaAgentesTotal || 0),
					lojaAgentesDaily: Array.isArray(c.lojaAgentesDaily)
						? c.lojaAgentesDaily
						: [],
				}));

				const cidadesRanking = [...cidadesNorm].sort(
					(a, b) => b.realizado - a.realizado,
				);
				const totalRealizado = cidadesNorm.reduce((s, c) => s + c.realizado, 0);
				const totalMeta = cidadesNorm.reduce((s, c) => s + c.meta80, 0);
				const totalCancelamentos = cidadesNorm.reduce(
					(s, c) => s + c.cancelamentos,
					0,
				);
				const totalFalta = totalMeta - totalRealizado;
				const percentAchieved =
					totalCancelamentos > 0
						? Number.parseFloat(
								((totalRealizado / totalCancelamentos) * 100).toFixed(1),
							)
						: 0;

				const dayCount = cidadesNorm[0]?.daily?.length ?? 31;
				const totalDaily = Array.from({ length: dayCount }, (_, i) =>
					cidadesNorm.reduce((s, c) => s + (c.daily[i] || 0), 0),
				);

				await setVpsDocument(`dashboardagentes/${documentId(mes, year)}`, {
					month: mes,
					ano: year,
					year,
					cidades: cidadesNorm,
					cidadesRanking,
					dayCount,
					totalCancelamentos,
					totalMeta,
					totalRealizado,
					totalFalta,
					percentAchieved,
					totalDaily,
					status:
						percentAchieved >= 100
							? "Meta atingida!"
							: `Faltam ${Math.max(0, Math.round(totalFalta))} retiradas`,
					updatedAt: new Date().toISOString(),
				});
			}),
		);
	} finally {
		invalidateCache(buildCacheKey(["painel-publico", "agentes"]));
		invalidateCache(buildCacheKey(["painel-publico", "agentes", "v2"]));
		invalidateDashboardAgentesCache();
	}
}
