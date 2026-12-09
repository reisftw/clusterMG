const crypto = require("node:crypto");
const db = require("../../db");
const hubsoftSyncProfiles = require("../../hubsoftSyncProfiles");
const {
	generateReturnReceiptPdf,
	isOnnet,
	safeFilename,
} = require("./returnReceiptPdf");

const CREATE_PERMISSIONS = ["service_orders.return_receipts.create"];
const HISTORY_PERMISSIONS = ["service_orders.return_receipts.history"];
const ALLOWED_ORDER_TYPES = [
	"RETIRADA FTTH",
	"RETIRADA - OUTROS",
	"CANCELAMENTO FTTH",
	"CANCELAMENTO - OUTROS",
	"CANCELAMENTO & RETIRADA - SEGUNDA TENTATIVA",
	"RETIRADA & CANCELAMENTO - SEGUNDA TENTATIVA",
	"CANCELAMENTO LOJA",
];
const OPEN_ORDER_STATUSES = new Set([
	"PENDENTE",
	"AGUARDANDOAGENDAMENTO",
]);
const FINALIZED_ORDER_STATUSES = new Set([
	"FINALIZADO",
	"CONCLUIDO",
	"FECHADO",
]);

function text(value) {
	return String(value ?? "").trim();
}

function digits(value) {
	return text(value).replace(/\D/g, "");
}

function rowsOf(payload = {}) {
	const rows =
		payload?.acessos_cliente?.data || payload?.data?.data || payload?.data || payload?.dados || [];
	return Array.isArray(rows) ? rows : [];
}

function mapContract(row = {}) {
	if (row.id && row.clientCode) {
		return {
			id: text(row.id),
			clientCode: digits(row.clientCode),
			number: text(row.number || row.id),
			serviceId: text(row.serviceId),
			serviceName: text(row.serviceName),
			status: text(row.status),
		};
	}
	const service = row.cliente_servico || row.acesso || row.servico || row;
	const plan = service.servico || service.plano || {};
	const client = row.cliente || service.cliente || row;
	const id = text(service.id_cliente_servico || service.id_contrato || service.id);
	const number = text(service.numero_plano || service.contrato || id);
	return {
		id: id || number,
		clientCode: digits(client.codigo_cliente || row.codigo_cliente),
		number,
		serviceId: text(service.id_servico || plan.id_servico || plan.id),
		serviceName: text(plan.descricao || service.display || service.descricao || service.nome),
		status: text(
			service.status ||
				service.status_contrato ||
				service.servico_status?.descricao ||
				service.servico_status?.display ||
				row.status,
		),
	};
}

function dedupeContracts(rows = []) {
	const seen = new Set();
	return rows.map(mapContract).filter((contract) => {
		if (!contract.id) return false;
		const key = `${contract.id}:${contract.serviceId}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function normalize(value) {
	return text(value)
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-zA-Z0-9]+/g, "")
		.toUpperCase();
}

function profileOf(user = {}) {
	return user.profile || user;
}

function userUid(user = {}) {
	const profile = profileOf(user);
	return text(user.uid || profile.uid || user.email || profile.email);
}

function userName(user = {}) {
	const profile = profileOf(user);
	return text(
		profile.nome ||
			profile.displayName ||
			profile.display_name ||
			user.nome ||
			user.email ||
			profile.email,
	);
}

function userEmail(user = {}) {
	const profile = profileOf(user);
	return text(user.email || profile.email).toLowerCase();
}

function linkedTechnician(user = {}) {
	const profile = profileOf(user);
	return text(profile.metasTecnicoNome || profile.metas_tecnico_nome);
}

function isAdmin(user = {}) {
	return text(user.role || profileOf(user).role).toLowerCase() === "admin";
}

function errorWithStatus(message, statusCode) {
	const error = new Error(message);
	error.statusCode = statusCode;
	return error;
}

function parseTechnician(raw = {}) {
	const technicians = Array.isArray(raw.tecnicos) ? raw.tecnicos : [];
	return text(
		technicians[0]?.name ||
			technicians[0]?.nome ||
			raw.usuario_fechamento ||
			raw.usuarios_responsaveis,
	);
}

function allowedOrderType(value) {
	return ALLOWED_ORDER_TYPES.some((type) => normalize(type) === normalize(value));
}

function liveOrderPayload(payload = {}) {
	return payload?.ordem_servico || payload?.data?.ordem_servico || payload?.data || payload;
}

function liveOrderStatus(order = {}) {
	return normalize(
		order.status?.valor ||
			order.status?.value ||
			order.status?.descricao ||
			order.status_ordem_servico ||
			order.source_status ||
			order.status,
	).replace(/_/g, " ");
}

function liveOrderType(order = {}) {
	const type = order.tipo_ordem_servico || order.ordem_servico_tipo || {};
	return text(
		type.descricao ||
			type.display ||
			type.name ||
			(typeof type === "string" ? type : "") ||
			order.tipo ||
			order.tipo_os,
	);
}

function liveClientCode(order = {}) {
	return digits(
		order.codigo_cliente ||
			order.cliente?.codigo_cliente ||
			order.cliente_servico?.cliente?.codigo_cliente,
	);
}

function liveClientName(order = {}) {
	return text(
		order.nome_razaosocial ||
			order.cliente?.nome_razaosocial ||
			order.cliente?.nome ||
			order.cliente_servico?.cliente?.nome_razaosocial ||
			order.cliente_servico?.cliente?.nome,
	);
}

function liveOrderNumber(order = {}) {
	return digits(order.numero_ordem_servico || order.num_os || order.numero_os);
}

function liveOrderDate(order = {}) {
	return (
		order.data_termino_executado ||
		order.data_fechamento ||
		order.data_resolucao ||
		order.updated_at ||
		order.data_cadastro ||
		null
	);
}

function mapLiveOrder(order, tracked = {}) {
	const sourceType = liveOrderType(order) || text(tracked.source_type);
	return {
		hubsoft_id: text(order.id_ordem_servico || order.id || tracked.hubsoft_id),
		hubsoft_number: liveOrderNumber(order) || text(tracked.hubsoft_number),
		source_type: sourceType,
		source_status: liveOrderStatus(order),
		source_date: liveOrderDate(order) || tracked.source_date || null,
		updated_at: new Date(),
		raw_excerpt: {
			...(tracked.raw_excerpt || {}),
			...order,
			codigo_cliente:
				liveClientCode(order) || tracked.raw_excerpt?.codigo_cliente,
			cliente_nome: liveClientName(order) || tracked.raw_excerpt?.cliente_nome,
		},
	};
}

async function findTrackedOrders(code) {
	const result = await db.query(
		`with latest_orders as (
		  select hubsoft_id, hubsoft_number, source_type, source_status, source_date,
		         updated_at, raw_excerpt,
		         row_number() over (
		           partition by coalesce(nullif(hubsoft_id, ''), nullif(hubsoft_number, ''), id::text)
		           order by updated_at desc nulls last, source_date desc nulls last
		         ) as state_rank
		    from hubsoft_sync_records
		   where regexp_replace(coalesce(raw_excerpt->>'codigo_cliente', ''), '\\D', '', 'g') = $1
		     and upper(trim(coalesce(source_type, ''))) = any($2::text[])
		)
		select hubsoft_id, hubsoft_number, source_type, source_status, source_date,
		       updated_at, raw_excerpt
		  from latest_orders
		 where state_rank = 1
		 order by source_date desc nulls last, updated_at desc
		 limit 10`,
		[code, ALLOWED_ORDER_TYPES],
	);
	return result.rows;
}

async function verifyOrdersInHubsoft(code) {
	const trackedOrders = await findTrackedOrders(code);
	const verifiable = trackedOrders.filter((order) => text(order.hubsoft_id));
	if (!verifiable.length) return { checked: false, orders: [] };

	let session;
	try {
		session = await hubsoftSyncProfiles.createAutomationSession();
	} catch (error) {
		throw errorWithStatus(
			`Nao foi possivel conectar ao HubSoft para confirmar a O.S. Tente novamente em instantes. (${text(error?.message) || "servico indisponivel"})`,
			503,
		);
	}

	const orders = [];
	for (const tracked of verifiable) {
		try {
			const payload = await hubsoftSyncProfiles.automationRequest(
				session,
				`/api/v1/ordem_servico/${encodeURIComponent(tracked.hubsoft_id)}`,
			);
			const live = liveOrderPayload(payload);
			if (!live || typeof live !== "object") {
				throw new Error("O HubSoft nao retornou os dados da O.S.");
			}
			const mapped = mapLiveOrder(live, tracked);
			if (liveClientCode(live) && liveClientCode(live) !== code) {
				throw new Error("O codigo do cliente divergiu na verificacao da O.S.");
			}
			if (allowedOrderType(mapped.source_type)) orders.push(mapped);
		} catch (error) {
			throw errorWithStatus(
				`Nao foi possivel confirmar a O.S ${digits(tracked.hubsoft_number) || "do cliente"} no HubSoft. Tente novamente em instantes. (${text(error?.message) || "consulta indisponivel"})`,
				503,
			);
		}
	}
	return { checked: true, orders };
}

function mapEquipment(row = {}) {
	return {
		id: row.id,
		productName: text(row.produto_nome) || "Equipamento",
		productCode: text(row.produto_codigo),
		serial: text(row.serie),
		movementNumber: text(row.numero),
		movementId: text(row.movimento_estoque_id),
		returnedAt: row.emitido_em || null,
		registeredBy: text(row.registrado_por),
		company: text(row.empresa_nome),
		source: "MOVIMENTACAO",
		sourceLabel: "Estoque / Movimentacoes",
	};
}

function equipmentTypeLabel(value) {
	const type = text(value).toUpperCase();
	if (type === "FAST") return "Equipamento FAST";
	if (type === "AC") return "Equipamento AC";
	if (type === "AX") return "Equipamento AX";
	return type ? `Equipamento ${type}` : "Equipamento do cliente";
}

function mapFallbackEquipment({ id, type, source, sourceLabel }) {
	return {
		id,
		productName: equipmentTypeLabel(type),
		productCode: "",
		serial: "",
		movementNumber: "",
		movementId: "",
		returnedAt: null,
		registeredBy: "",
		company: "",
		source,
		sourceLabel,
	};
}

function manualEquipmentFromPayload(payload = {}, serviceOrderNumber = "") {
	const productName = text(payload.equipmentName || payload.nomeEquipamento).replace(
		/\s+/g,
		" ",
	);
	const serial = text(payload.equipmentMac || payload.mac || payload.serial)
		.toUpperCase()
		.replace(/\s+/g, "");
	const compactSerial = serial.replace(/[^A-Z0-9]/g, "");
	if (productName.length < 2 || productName.length > 120) {
		throw errorWithStatus(
			"Informe o nome ou modelo do equipamento recolhido.",
			400,
		);
	}
	if (
		compactSerial.length < 8 ||
		compactSerial.length > 64 ||
		!/^[A-Z0-9:.-]+$/.test(serial)
	) {
		throw errorWithStatus("Informe um MAC ou serial valido.", 400);
	}
	return {
		id: `manual-${serviceOrderNumber || crypto.randomUUID()}`,
		productName,
		productCode: "",
		serial,
		movementNumber: "",
		movementId: "",
		returnedAt: null,
		registeredBy: "",
		company: "",
		source: "MANUAL",
		sourceLabel: "Informado pelo tecnico",
	};
}

function dedupeEquipment(rows = []) {
	const seen = new Set();
	return rows.reduce((items, row) => {
		const item = mapEquipment(row);
		const key = `${normalize(item.productName)}:${normalize(item.serial)}:${item.id}`;
		if (seen.has(key)) return items;
		seen.add(key);
		items.push(item);
		return items;
	}, []);
}

function mapReceipt(row = {}) {
	return {
		id: row.id,
		clientCode: row.client_code,
		clientName: row.client_name,
		serviceOrderNumber: row.service_order_number,
		serviceOrderType: row.service_order_type,
		contract: row.contract_id || row.contract_number ? {
			id: row.contract_id || "",
			number: row.contract_number || "",
			serviceId: row.contract_service_id || "",
			serviceName: row.contract_service_name || "",
			status: row.contract_status || "",
		} : null,
		company: row.company,
		technicianName: row.technician_name,
		completedAt: row.completed_at,
		equipment: Array.isArray(row.equipment) ? row.equipment : [],
		generatedByUid: row.generated_by_uid,
		generatedByName: row.generated_by_name,
		generatedByEmail: row.generated_by_email || "",
		filename: row.pdf_filename,
		createdAt: row.created_at,
		downloadUrl: `/api/service-orders/return-receipts/${row.id}/download`,
	};
}

function contractsFromOrders(orders = [], code = "") {
	return orders
		.map((order) => order?.raw_excerpt || order)
		.map(mapContract)
		.filter(
			(contract) =>
				contract.id &&
				contract.clientCode &&
				contract.clientCode === code,
		);
}

function clientIdsFromOrders(orders = []) {
	return [...new Set(orders.map((order) => {
		const raw = order?.raw_excerpt || order || {};
		return text(
			raw.id_cliente ||
				raw.cliente?.id_cliente ||
				raw.cliente_servico?.id_cliente ||
				raw.cliente_servico?.cliente?.id_cliente,
		);
	}).filter(Boolean))];
}

async function findContracts(code, verifiedOrders = []) {
	const session = await hubsoftSyncProfiles.createAutomationSession();
	const clientContracts = [];
	for (const clientId of clientIdsFromOrders(verifiedOrders)) {
		const payload = await hubsoftSyncProfiles.automationRequest(
			session,
			`/api/v1/cliente/${encodeURIComponent(clientId)}`,
		);
		const client = payload?.cliente || payload?.data?.cliente || {};
		if (digits(client.codigo_cliente) !== code) continue;
		const services = Array.isArray(client.servicos) ? client.servicos : [];
		clientContracts.push(...services.map((service) => ({
			cliente: client,
			cliente_servico: service,
		})));
	}
	const activePayload = await hubsoftSyncProfiles.automationRequest(
		session,
		`/api/v1/cliente/acesso/paginado/100?page=1&busca=cliente&termo_busca=${encodeURIComponent(code)}`,
	);
	const activeContracts = dedupeContracts(rowsOf(activePayload)).filter(
		(contract) => contract.clientCode === code,
	);
	return dedupeContracts([
		...clientContracts,
		...activeContracts,
		...contractsFromOrders(verifiedOrders, code),
	]);
}

function selectContract(contracts, requestedId) {
	if (contracts.length === 1) return contracts[0];
	const id = text(requestedId);
	if (!id) throw errorWithStatus("Selecione o contrato ao qual esta devolucao pertence.", 400);
	const selected = contracts.find((contract) => contract.id === id);
	if (!selected) throw errorWithStatus("O contrato selecionado nao pertence a este cliente.", 400);
	return selected;
}

async function findFinalizedOrder(code) {
	const result = await db.query(
		`select hubsoft_id, hubsoft_number, source_type, source_date, updated_at,
		        raw_excerpt
		   from hubsoft_sync_records
		  where lower(coalesce(source_status, '')) = 'finalizado'
		    and regexp_replace(coalesce(raw_excerpt->>'codigo_cliente', ''), '\\D', '', 'g') = $1
		    and upper(trim(coalesce(source_type, ''))) = any($2::text[])
		  order by source_date desc nulls last, updated_at desc
		  limit 1`,
		[code, ALLOWED_ORDER_TYPES],
	);
	return result.rows[0] || null;
}

async function findOpenOrder(code) {
	const result = await db.query(
		`with latest_orders as (
		  select hubsoft_number, source_type, source_status, active, source_date, updated_at,
		         row_number() over (
		           partition by coalesce(nullif(hubsoft_id, ''), nullif(hubsoft_number, ''), id::text)
		           order by updated_at desc nulls last, source_date desc nulls last
		         ) as state_rank
		    from hubsoft_sync_records
		   where regexp_replace(coalesce(raw_excerpt->>'codigo_cliente', ''), '\\D', '', 'g') = $1
		     and upper(trim(coalesce(source_type, ''))) = any($2::text[])
		)
		select hubsoft_number, source_type, source_status
		  from latest_orders
		 where state_rank = 1
		   and active = true
		   and lower(coalesce(source_status, '')) in ('pendente', 'aguardando_agendamento', 'aguardando agendamento')
		 order by source_date desc nulls last, updated_at desc
		 limit 1`,
		[code, ALLOWED_ORDER_TYPES],
	);
	return result.rows[0] || null;
}

async function findEquipment(order) {
	const orderNumber = digits(order.hubsoft_number);
	const completedAt = order.source_date || order.updated_at;
	const clientName = text(order.raw_excerpt?.cliente_nome);
	const normalizedName = normalize(clientName);
	let candidates = [];

	if (orderNumber) {
		const exact = await db.query(
			`select * from movimentacoes_estoque
			  where regexp_replace(coalesce(os_numero, ''), '\\D', '', 'g') = $1
			  order by emitido_em desc nulls last, criado_em desc`,
			[orderNumber],
		);
		candidates = exact.rows;
	}

	if (!candidates.length && normalizedName) {
		const byName = await db.query(
			`select *
			   from movimentacoes_estoque
			  where regexp_replace(
			          translate(
			            upper(regexp_replace(coalesce(parceiro_nome, ''), '^\\s*\\([0-9]+\\)\\s*', '')),
			            'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇ',
			            'AAAAAEEEEIIIIOOOOOUUUUC'
			          ),
			          '[^A-Z0-9]', '', 'g'
			        ) = $1
			    and ($2::timestamptz is null or emitido_em between $2::timestamptz - interval '30 days' and $2::timestamptz + interval '7 days')
			  order by abs(extract(epoch from (emitido_em - $2::timestamptz))) asc nulls last,
			           emitido_em desc nulls last
			  limit 50`,
			[normalizedName, completedAt || null],
		);
		candidates = byName.rows;
	}

	if (candidates.length) {
		const primary = candidates[0];
		const grouped = candidates.filter((row) => {
			if (primary.movimento_estoque_id) {
				return text(row.movimento_estoque_id) === text(primary.movimento_estoque_id);
			}
			if (primary.nota_id) return text(row.nota_id) === text(primary.nota_id);
			return row.id === primary.id;
		});
		return dedupeEquipment(grouped.length ? grouped : [primary]);
	}

	if (orderNumber) {
		const snapshot = await db.query(
			`select id, equipment_type, equipment_source
			   from equipment_recovery_snapshots
			  where regexp_replace(coalesce(os_number, ''), '\\D', '', 'g') = $1
			    and coalesce(equipment_type, '') <> ''
			  order by calculated_at desc nulls last, updated_at desc
			  limit 1`,
			[orderNumber],
		);
		if (snapshot.rows[0]) {
			return [
				mapFallbackEquipment({
					id: `snapshot-${snapshot.rows[0].id}`,
					type: snapshot.rows[0].equipment_type,
					source: "MAPA_OS",
					sourceLabel: "Mapa de O.S",
				}),
			];
		}
	}

	const rawType = text(order.raw_excerpt?.equipment_type);
	return [
		mapFallbackEquipment({
			id: `service-order-${orderNumber || order.hubsoft_id || "unknown"}`,
			type: rawType,
			source: "ORDEM_SERVICO",
			sourceLabel: rawType ? "Dados da O.S" : "O.S finalizada",
		}),
	];
}

function assertTechnicianAccess(order, user) {
	if (isAdmin(user)) return;
	const configured = linkedTechnician(user);
	const responsible = parseTechnician(order.raw_excerpt || {});
	if (!configured) {
		throw errorWithStatus(
			"Seu usuario nao possui tecnico HubSoft vinculado. Solicite ao administrador a configuracao do nome em Metas.",
			422,
		);
	}
	if (!responsible || normalize(configured) !== normalize(responsible)) {
		throw errorWithStatus(
			"Este comprovante pertence a uma O.S finalizada por outro tecnico.",
			403,
		);
	}
}

async function findExistingReceipt(serviceOrderNumber) {
	const result = await db.query(
		"select * from service_order_return_receipts where service_order_number = $1",
		[serviceOrderNumber],
	);
	return result.rows[0] || null;
}

async function buildReceiptCandidate(rawCode, user = {}) {
	const code = digits(rawCode);
	if (!code || code !== text(rawCode) || code.length > 20) {
		throw errorWithStatus("Informe somente o codigo numerico do cliente.", 400);
	}
	const liveState = await verifyOrdersInHubsoft(code);
	const liveOpenOrder = liveState.orders.find((order) =>
		OPEN_ORDER_STATUSES.has(liveOrderStatus(order)),
	);
	const openOrder = liveState.checked ? liveOpenOrder : await findOpenOrder(code);
	if (openOrder) {
		throw errorWithStatus(
			`A O.S ${digits(openOrder.hubsoft_number) || "de retirada"} ainda esta aberta. Finalize a O.S. no HubSoft e depois solicite o comprovante.`,
			409,
		);
	}
	const order =
		liveState.orders.find((item) =>
			FINALIZED_ORDER_STATUSES.has(liveOrderStatus(item)),
		) || (liveState.checked ? null : await findFinalizedOrder(code));
	if (!order) {
		throw errorWithStatus(
			"Nenhuma O.S de retirada finalizada foi encontrada para este codigo de cliente.",
			404,
		);
	}
	assertTechnicianAccess(order, user);
	let equipment = await findEquipment(order);
	const raw = order.raw_excerpt || {};
	const technicianName = parseTechnician(raw) || equipment[0].registeredBy;
	const companySource =
		equipment.find((item) => item.company)?.company ||
		text(raw.empresa) ||
		text(raw.servico) ||
		"SEMPRE";
	const company = isOnnet(companySource) ? "ONNET" : "SEMPRE";
	const serviceOrderNumber = digits(order.hubsoft_number);
	const existing = await findExistingReceipt(serviceOrderNumber);
	const existingReceipt = existing ? mapReceipt(existing) : null;
	if (existingReceipt?.equipment?.length) equipment = existingReceipt.equipment;
	const requiresManualEquipment = !existingReceipt && !equipment.some(
		(item) => item.source === "MOVIMENTACAO",
	);
	const contracts = await findContracts(code, liveState.orders);
	if (!contracts.length) {
		throw errorWithStatus("Nenhum contrato foi encontrado para este cliente no HubSoft.", 422);
	}
	return {
		clientCode: code,
		clientName: text(raw.cliente_nome) || "Cliente",
		serviceOrderId: text(order.hubsoft_id),
		serviceOrderNumber,
		serviceOrderType: text(order.source_type),
		company,
		technicianName: technicianName || "Nao identificado",
		completedAt: order.source_date || order.updated_at,
		equipment,
		requiresManualEquipment,
		contracts,
		contract: existingReceipt?.contract || (contracts.length === 1 ? contracts[0] : null),
		existingReceipt,
	};
}

async function lookup(rawCode, user = {}) {
	return { item: await buildReceiptCandidate(rawCode, user) };
}

async function createReceipt(payload = {}, user = {}) {
	const candidate = await buildReceiptCandidate(
		payload.clientCode || payload.codigoCliente,
		user,
	);
	const legacyReceipt = candidate.existingReceipt;
	candidate.contract = selectContract(candidate.contracts, payload.contractId);
	if (candidate.requiresManualEquipment) {
		candidate.equipment = [
			manualEquipmentFromPayload(payload, candidate.serviceOrderNumber),
		];
	}
	const uid = userUid(user);
	const name = userName(user);
	if (!uid || !name) throw errorWithStatus("Usuario autenticado nao identificado.", 401);
	const id = crypto.randomUUID();
	const generatedAt = new Date();
	const filename = safeFilename(candidate.clientName);
	const snapshot = {
		...candidate,
		contracts: undefined,
		existingReceipt: undefined,
		requiresManualEquipment: undefined,
		receiptId: id,
		generatedAt,
	};
	const pdf = await generateReturnReceiptPdf(snapshot);
	try {
		if (legacyReceipt) {
			const updated = await db.query(
				`update service_order_return_receipts
				    set contract_id = $2,
				        contract_number = $3,
				        contract_service_id = $4,
				        contract_service_name = $5,
				        contract_status = $6,
				        source_snapshot = coalesce(source_snapshot, '{}'::jsonb) || jsonb_build_object('contract', $7::jsonb),
				        pdf_filename = $8,
				        pdf_data = $9
				  where id = $1
				  returning *`,
				[
					legacyReceipt.id,
					candidate.contract.id,
					candidate.contract.number,
					candidate.contract.serviceId || null,
					candidate.contract.serviceName || null,
					candidate.contract.status || null,
					JSON.stringify(candidate.contract),
					filename,
					pdf,
				],
			);
			return { item: mapReceipt(updated.rows[0]), reused: false, updated: true };
		}
		const result = await db.query(
			`insert into service_order_return_receipts
			 (id, client_code, client_name, service_order_number, service_order_type,
			  contract_id, contract_number, contract_service_id, contract_service_name, contract_status,
			  company, technician_name, completed_at, equipment, source_snapshot,
			  generated_by_uid, generated_by_name, generated_by_email,
			  pdf_filename, pdf_data, created_at)
			 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17,$18,$19,$20,$21)
			 returning *`,
			[
				id,
				candidate.clientCode,
				candidate.clientName,
				candidate.serviceOrderNumber,
				candidate.serviceOrderType,
				candidate.contract.id,
				candidate.contract.number,
				candidate.contract.serviceId || null,
				candidate.contract.serviceName || null,
				candidate.contract.status || null,
				candidate.company,
				candidate.technicianName,
				candidate.completedAt,
				JSON.stringify(candidate.equipment),
				JSON.stringify({
					serviceOrderId: candidate.serviceOrderId,
					serviceOrderNumber: candidate.serviceOrderNumber,
					company: candidate.company,
					contract: candidate.contract,
					equipment: candidate.equipment,
				}),
				uid,
				name,
				userEmail(user) || null,
				filename,
				pdf,
				generatedAt,
			],
		);
		return { item: mapReceipt(result.rows[0]), reused: false };
	} catch (error) {
		if (error?.code === "23505") {
			const existing = await findExistingReceipt(candidate.serviceOrderNumber);
			if (existing) return { item: mapReceipt(existing), reused: true };
		}
		throw error;
	}
}

function receiptAccessClause(user = {}, startIndex = 1) {
	if (isAdmin(user)) return { sql: "", params: [] };
	const uid = userUid(user);
	const technician = linkedTechnician(user);
	return {
		sql: `(generated_by_uid = $${startIndex} or ($${startIndex + 1} <> '' and regexp_replace(translate(upper(technician_name), 'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC'), '[^A-Z0-9]', '', 'g') = $${startIndex + 1}))`,
		params: [uid, normalize(technician)],
	};
}

async function listMine(user = {}, options = {}) {
	const limit = Math.min(100, Math.max(1, Number(options.limit || 20)));
	const access = receiptAccessClause(user, 1);
	const result = await db.query(
		`select * from service_order_return_receipts
		  where ${access.sql || "true"}
		  order by created_at desc
		  limit $${access.params.length + 1}`,
		[...access.params, limit],
	);
	return { items: result.rows.map(mapReceipt) };
}

async function listHistory(options = {}) {
	const page = Math.max(1, Number(options.page || 1));
	const limit = Math.min(100, Math.max(1, Number(options.limit || 20)));
	const offset = (page - 1) * limit;
	const search = text(options.q);
	const params = [];
	const where = [];
	if (search) {
		params.push(`%${search}%`);
		where.push(`(client_code ilike $1 or client_name ilike $1 or service_order_number ilike $1 or technician_name ilike $1)`);
	}
	const clause = where.length ? `where ${where.join(" and ")}` : "";
	const count = await db.query(
		`select count(*)::int as total from service_order_return_receipts ${clause}`,
		params,
	);
	params.push(limit, offset);
	const result = await db.query(
		`select * from service_order_return_receipts ${clause}
		  order by created_at desc
		  limit $${params.length - 1} offset $${params.length}`,
		params,
	);
	const total = Number(count.rows[0]?.total || 0);
	return {
		items: result.rows.map(mapReceipt),
		pagination: {
			page,
			limit,
			total,
			totalPages: Math.max(1, Math.ceil(total / limit)),
		},
	};
}

async function getDownload(id, user = {}) {
	const access = receiptAccessClause(user, 2);
	const result = await db.query(
		`select id, pdf_filename, pdf_data
		   from service_order_return_receipts
		  where id = $1
		    and (${access.sql || "true"})`,
		[id, ...access.params],
	);
	const row = result.rows[0];
	if (!row) throw errorWithStatus("Comprovante nao encontrado.", 404);
	return {
		filename: row.pdf_filename,
		data: row.pdf_data,
	};
}

module.exports = {
	ALLOWED_ORDER_TYPES,
	CREATE_PERMISSIONS,
	HISTORY_PERMISSIONS,
	__testables: {
		dedupeEquipment,
		equipmentTypeLabel,
		mapContract,
		mapFallbackEquipment,
		manualEquipmentFromPayload,
		mapReceipt,
		normalize,
		parseTechnician,
		selectContract,
	},
	createReceipt,
	getDownload,
	listHistory,
	listMine,
	lookup,
};
