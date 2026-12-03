const test = require("node:test");
const assert = require("node:assert/strict");

process.env.PGPASSWORD ||= "test";
const { __testables } = require("./equipmentInventoryService");

test("depreciates equipment using straight-line annual rate", () => {
	const value = __testables.depreciationValue(1000, 20, "2025-01-01", new Date("2026-01-01"));
	assert.ok(value > 799 && value < 801);
});

test("does not depreciate below zero", () => {
	assert.equal(__testables.depreciationValue(1000, 40, "2020-01-01", new Date("2026-01-01")), 0);
});

test("respects residual value and does not invent age", () => {
	assert.equal(__testables.depreciationValue(1000, 40, "2020-01-01", new Date("2026-01-01"), 20), 200);
	assert.equal(__testables.depreciationValue(1000, 20, null, new Date("2026-01-01"), 20), null);
});

test("normalizes weekly, monthly and annual recovered values", () => {
	assert.deepEqual(__testables.normalizeRecoveryPeriods({
		week_quantity: "3", week_value: "315.50",
		month_quantity: 8, month_value: "1200",
		year_quantity: "25", year_value: null,
	}), {
		week: { quantity: 3, value: 315.5 },
		month: { quantity: 8, value: 1200 },
		year: { quantity: 25, value: 0 },
	});
});

test("classifies network assets, consumables and technologies", () => {
	assert.equal(__testables.classifyCategory("ONT com Wi-Fi"), "ONT");
	assert.equal(__testables.classifyCategory("Cabo drop 2FO"), "INSUMO");
	assert.equal(__testables.classifyTechnology("Huawei WiFi 6 AX3000"), "AX");
	assert.equal(__testables.classifyTechnology("Roteador dual band AC1200"), "AC");
	assert.equal(__testables.classifyTechnology("ONU N300 WiFi 4"), "FAST");
	assert.equal(__testables.classifyTechnology("Equipamento sem especificacao"), "NAO_IDENTIFICADO");
});

test("builds a stable asset identity from MAC and service", () => {
	assert.equal(__testables.assetIdentity({ mac: "54:4B:54:23:57:28", serviceId: "5" }), "asset:544B54235728:5");
	assert.equal(__testables.assetIdentity({ id: "source-10", serviceId: "5", model: "ONT sem identificador" }), "source:SOURCE10:5");
	assert.equal(__testables.assetIdentity({ model: "ONT sem identificador" }), "");
});

test("accepts HubSoft paginated product payload", () => {
	assert.deepEqual(__testables.arrayFrom({ produtos: { data: [{ id: 1 }] } }), [{ id: 1 }]);
});

test("normalizes HubSoft product string and category", () => {
	const item = __testables.normalizeProduct({ produto: "ONT COM WIFI - THINK", categoria: "ONU", controle_patrimonial: true }, { clientId: "1", serviceId: "2", cidade: "Patos de Minas" });
	assert.equal(item.model, "ONT COM WIFI - THINK");
	assert.equal(item.type, "ONU");
	assert.equal(item.regional, "NOROESTE DE MINAS");
});

test("classifica modelos prioritarios sem confundir Wi-Fi 4, 5 e 6", () => {
	assert.deepEqual(__testables.technicalProfile("ONT HUAWEI EG8145X6"), {
		manufacturer: "HUAWEI", technology: "AX", wifiStandard: "WI_FI_6",
		ethernetCapacity: "GIGABIT", classificationConfidence: "CATALOG",
		classificationEvidence: "Catalogo tecnico homologado: EG8145X6", opticalTechnology: "GPON",
	});
	assert.equal(__testables.technicalProfile("ONU HUAWEI EG8145V5").technology, "AC");
	assert.equal(__testables.technicalProfile("TP-Link TL-WR840N").technology, "FAST");
	assert.equal(__testables.technicalProfile("ONU HUAWEI GPON EG 8145 X6-10").technology, "AX");
	assert.equal(__testables.technicalProfile("ROTEADOR TP LINK 840N 2 ANTENAS").technology, "FAST");
	assert.equal(__testables.technicalProfile("ROTEADOR INTELBRAS GF 1200").technology, "AC");
	assert.equal(__testables.technicalProfile("ONU GPON RAISECOM ISCOM HT803G-WS2").technology, "AC");
	assert.equal(__testables.technicalProfile("ONU INTELBRAS R1").technology, "BRIDGE");
	assert.equal(__testables.technicalProfile("conector fast azul").technology, undefined);
});

test("filters primary equipment and paginates model groups", () => {
	const items = [
		{ id: "1", model: "ONT AX", type: "ONT", technology: "AX", eligible: true, city: "Lavras", regional: "SUL", unitValue: 210, currentValue: 210 },
		{ id: "2", model: "Fonte 12V", type: "FONTE", technology: "NAO_IDENTIFICADO", eligible: false, city: "Lavras", regional: "SUL", unitValue: 0, currentValue: null },
	];
	const snapshot = { groups: __testables.aggregate(items, {}).groups };
	const primary = __testables.filterDashboard(snapshot, { page: 1, pageSize: 6 });
	assert.equal(primary.filteredItems, 1);
	assert.equal(primary.pagination.totalGroups, 1);
	const complete = __testables.filterDashboard(snapshot, { includeComplementary: "true", page: 1, pageSize: 6 });
	assert.equal(complete.filteredItems, 2);
});

test("groups operational aging without inventing missing dates", () => {
	const now = new Date("2026-11-29T12:00:00-03:00");
	assert.equal(__testables.agingBucket("2026-11-25T12:00:00-03:00", now), "ATE_7");
	assert.equal(__testables.agingBucket("2026-10-15T12:00:00-03:00", now), "31_A_60");
	assert.equal(__testables.agingBucket("2026-01-01T12:00:00-03:00", now), "ACIMA_180");
	assert.equal(__testables.agingBucket(null, now), "SEM_DATA");
});

test("reconciles dashboard deliveries without mixing store and technical channels", () => {
	const result = __testables.summarizeDashboardDocuments([
		{ documentId: "Novembro", updatedAt: "2026-11-30T12:00:00Z", data: { onnetSempre: { rawDays: [
			{ dia: 1, totalDia: 15, loja: 0 }, { dia: 2, totalDia: 129, loja: 32 },
		] } } },
	], [{ monthNumber: 11, total: 112 }]);
	assert.equal(result.panelTotal, 144);
	assert.equal(result.storeTotal, 32);
	assert.equal(result.technicalTotal, 112);
	assert.equal(result.reconciledTechnical, 112);
	assert.equal(result.difference, 0);
});

test("distributed sync lock skips a concurrent worker and always releases the connection", async () => {
	let released = false;
	let taskCalled = false;
	const database = {
		connect: async () => ({
			query: async () => ({ rows: [{ acquired: false }] }),
			release: () => { released = true; },
		}),
	};
	const result = await __testables.withDistributedSyncLock(async () => { taskCalled = true; }, database);
	assert.equal(result.acquired, false);
	assert.equal(result.reason, "SYNC_ALREADY_RUNNING");
	assert.equal(taskCalled, false);
	assert.equal(released, true);
});

test("distributed sync lock executes once and unlocks after completion", async () => {
	const calls = [];
	let released = false;
	const database = {
		connect: async () => ({
			query: async (sql) => {
				calls.push(sql);
				return { rows: [{ acquired: true }] };
			},
			release: () => { released = true; },
		}),
	};
	const result = await __testables.withDistributedSyncLock(async () => "done", database);
	assert.equal(result.acquired, true);
	assert.equal(result.value, "done");
	assert.match(calls[0], /pg_try_advisory_lock/i);
	assert.match(calls[1], /pg_advisory_unlock/i);
	assert.equal(released, true);
});
