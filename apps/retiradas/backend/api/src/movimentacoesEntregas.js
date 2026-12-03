// Feature: Movimentacoes — concilia devolucoes de equipamento (comodato)
// registradas no Portal de Movimentacoes (hoje: Playground/Sempre, via
// sempreIntegration.js) contra as O.S. abertas no mapa/match
// (ordensRepository.js). Quando acha o par (mesmo cliente + mesma
// serie/MAC), marca a devolucao como "casada" e remove a O.S. do
// mapa/match, deixando o dado pronto para o dia em que o proprio Hubsoft
// passar a fazer essa baixa nativamente — o ponto de troca de fonte fica
// isolado em fetchNotasDevolucaoComodato().
const sempreIntegration = require("./sempreIntegration");
const ordensRepository = require("./ordensRepository");
const movimentacoesRepository = require("./movimentacoesRepository");
const { buildDateWindows } = require("./movimentacoesDateWindows");

const NOTES_TIMEOUT_MS = 60 * 1000;
const NOTES_PAGE_LIMIT = 100;
// Teto de seguranca por JANELA (ver WINDOW_DAYS abaixo), nao um alvo
// esperado. Confirmado direto na API (teste manual, janeiro/2026 sozinho:
// 29408 notas, 295 paginas) que o volume real e grande demais pra paginar
// um periodo largo de uma vez so — uma varredura de "ano todo" parava
// sempre por volta de ~800-850 devolucoes encontradas, bem antes do fim
// real dos dados. Nao era um bug de contagem daqui; e volume/tempo.
const NOTES_MAX_PAGES = 5000;
// Quebra o periodo pedido em janelas de 15 dias (sugestao validada com o
// time) e processa uma de cada vez, salvando o resultado de cada janela
// antes de seguir pra proxima — se uma janela futura falhar, o que ja foi
// encontrado continua salvo.
const WINDOW_DAYS = 15;

function cleanText(value) {
	return String(value || "").trim();
}

function normalizeText(value) {
	return cleanText(value)
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();
}

function extractArray(payload, keys = ["data"]) {
	if (Array.isArray(payload)) return payload;
	for (const key of keys) {
		if (Array.isArray(payload?.[key])) return payload[key];
	}
	return [];
}

// Extrai o campo "Operacao" de dentro da observacao livre da nota (mesmo
// formato usado por tecnicosBolsaAuditoria.js: "Operacao: Retirada | Origem:
// ... | Destino: ...").
function extractOperacaoDaObservacao(observacao) {
	const match = cleanText(observacao).match(/Operacao:\s*([^|\n]+)/i);
	return cleanText(match?.[1]);
}

// O Playground usa duas operacoes para a mesma entrada fisica no estoque:
// "Retirada" e "Retorno ao Estoque". Ambas precisam alimentar Movimentacoes.
function isDevolucaoComodato(note = {}) {
	const tipoOperacao = normalizeText(note.tipo_operacao?.descricao);
	const tipoOperacaoOk = tipoOperacao.includes("devolucao de comodato");
	const operacao = normalizeText(extractOperacaoDaObservacao(note.observacao));
	const operacaoOk = ["retirada", "retorno ao estoque"].includes(operacao);
	return tipoOperacaoOk && operacaoOk;
}

// Categorias de equipamento que a feature acompanha — o resto (insumos,
// cabos, etc.) nao entra em Movimentacoes/ranking de produtos.
const EQUIPAMENTO_TERMS = ["ont", "onu", "gpon", "xpon", "epon", "roteador", "router", "camera", "câmera"];

function isEquipamentoRelevante(produtoNome) {
	const nome = normalizeText(produtoNome);
	return EQUIPAMENTO_TERMS.some((term) => nome.includes(term));
}

// Extrai os movimentos de nivel "item" de uma nota (uma nota de devolucao
// pode carregar mais de um equipamento). So considera ONT/ONU, roteador e
// camera de video — os demais itens da nota (insumos, cabos) sao ignorados.
function extractMovimentos(note = {}) {
	const itens = Array.isArray(note.itens) ? note.itens : [];
	return itens
		.filter((item) => cleanText(item.serie))
		.filter((item) =>
			isEquipamentoRelevante(item.produto?.descricao || item.descricao),
		)
		.map((item) => ({
			notaId: note.id ? String(note.id) : "",
			numero: cleanText(note.numero),
			movimentoEstoqueId: cleanText(note.externo_id).replace(
				/^movimento_estoque_id=/i,
				"",
			),
			tipoOperacao: cleanText(note.tipo_operacao?.descricao),
			emitidoEm: note.emitido_em || null,
			empresaNome: cleanText(note.empresa?.nome_razaosocial),
			parceiroNome: cleanText(
				note.parceiro?.nome_razaosocial || note.parceiro?.nome,
			),
			registradoPor: cleanText(
				note.usuario_cadastro?.email || note.usuario_recebedor?.email,
			),
			produtoNome: cleanText(item.produto?.descricao || item.descricao),
			produtoCodigo: cleanText(item.produto?.codigo || item.produto_id),
			serie: cleanText(item.serie),
			observacaoRaw: cleanText(note.observacao),
			estoqueDestino: cleanText(
				item.estoque_local_destino?.descricao ||
					item.estoque_local_destino?.display,
			),
			rawPayload: {
				nota: note.id,
				status: cleanText(note.status),
				situacao: cleanText(note.situacao),
				clientId: note.parceiro?.id || null,
				clientExternalId: cleanText(note.parceiro?.externo_id),
				item,
			},
		}));
}

async function fetchNotesPage({ page, start, end }) {
	const params = new URLSearchParams({
		page: String(page),
		limit: String(NOTES_PAGE_LIMIT),
	});
	params.append("filter.emitido_em", `$gte:${start.toISOString()}`);
	params.append("filter.emitido_em", `$lte:${end.toISOString()}`);
	params.append("filter.status", "$eq:rejeitado");
	params.append("filter.tipo_operacao.id", "$eq:7");
	return sempreIntegration.requestSempreRaw(`/nota?${params.toString()}`, {
		timeoutMs: NOTES_TIMEOUT_MS,
	});
}

// Ponto unico de acesso ao "Portal de Movimentacoes" pra UMA janela (ver
// WINDOW_DAYS) — quem varre o periodo inteiro em janelas e chama isso
// repetidas vezes e executeScanJob. Hoje aponta pro Playground/Sempre;
// quando o Hubsoft nativo expuser o mesmo dado, troca so aqui (mantendo o
// formato de retorno: lista de movimentos por item).
// onProgress (opcional) e chamado a cada pagina consultada — usado pelo job
// pra mostrar "pagina X de Y" em vez de parecer travado numa varredura longa.
async function fetchNotasDevolucaoComodatoJanela({ start, end, onProgress }) {
	const movimentos = [];
	let ignoradas = 0;
	let rejeitadas = 0;
	let page = 1;
	let totalPages = 1;
	let notasConsultadas = 0;
	while (page <= NOTES_MAX_PAGES) {
		const payload = await fetchNotesPage({ page, start, end });
		const notes = extractArray(payload, ["data"]);
		notasConsultadas += notes.length;
		for (const note of notes) {
			if (!isDevolucaoComodato(note)) {
				ignoradas += 1;
				continue;
			}
			const extracted = extractMovimentos(note);
			if (!extracted.length) rejeitadas += 1;
			movimentos.push(...extracted);
		}
		totalPages = Number(payload?.meta?.totalPages || 1);
		if (onProgress) {
			await onProgress({
				page,
				totalPages,
				notasConsultadas,
				devolucoesEncontradas: movimentos.length,
			});
		}
		if (!notes.length || page >= totalPages) break;
		page += 1;
	}
	const limiteAtingido = page >= NOTES_MAX_PAGES && page < totalPages;
	return { movimentos, limiteAtingido, paginasConsultadas: page, totalPages, ignoradas, rejeitadas };
}

// Confronta uma devolucao contra as O.S. abertas no mapa/match: mesma
// serie/MAC do equipamento (obrigatorio) + nome do cliente compativel
// (parceiro da devolucao == nome_cliente da O.S., comparacao tolerante).
async function matchMovimentoComOrdens(movimento) {
	const candidatas = await ordensRepository.findOrdensAbertasBySerie(
		movimento.serie,
	);
	if (!candidatas.length) return null;
	const parceiro = normalizeText(movimento.parceiroNome);
	const compativel = candidatas.find((ordem) => {
		const cliente = normalizeText(ordem.data?.nome_cliente);
		return (
			cliente &&
			parceiro &&
			(cliente.includes(parceiro) || parceiro.includes(cliente))
		);
	});
	return compativel || null;
}

async function removerOrdemDoMapaEMatch(ordem) {
	const collectionPath = ordem.collectionPath;
	const documentPath = ordem.path;
	await ordensRepository.deleteDocument(documentPath);
	return {
		osNumero: ordem.data?.num_os || "",
		osCollection: collectionPath,
		cidade: ordem.data?.cidade || "",
	};
}

async function processarMovimento(movimento) {
	const salvo = await movimentacoesRepository.upsertMovimentacao(movimento);
	if (salvo.statusMatch !== "pendente") {
		// Ja processado em varredura anterior (idempotencia).
		return salvo;
	}
	const ordem = await matchMovimentoComOrdens(movimento);
	if (!ordem) {
		return movimentacoesRepository.marcarComoSemMatch(salvo.id);
	}
	const { osNumero, osCollection, cidade } = await removerOrdemDoMapaEMatch(ordem);
	return movimentacoesRepository.marcarComoCasada(salvo.id, {
		osNumero,
		osCollection,
		cidade,
	});
}

const SCAN_WINDOW_MAX_DAYS = 366;

// Janela padrao (rotina diaria e botao manual sem periodo escolhido): so as
// ultimas 24h. Quando vem dataInicio/dataFim (ex.: filtro "Ano" na tela),
// usa o intervalo pedido — permite reprocessar o historico inteiro e achar
// O.S. que ficaram abertas mesmo com o equipamento ja retirado ha tempos.
function getScanWindow({ dataInicio, dataFim } = {}) {
	const normalized = movimentacoesRepository.normalizeDateRange
		? movimentacoesRepository.normalizeDateRange({ dataInicio, dataFim })
		: { dataInicio, dataFim };
	const end = normalized.dataFim ? new Date(normalized.dataFim) : new Date();
	const defaultStart = new Date(end.getTime() - 48 * 60 * 60 * 1000);
	const start = normalized.dataInicio ? new Date(normalized.dataInicio) : defaultStart;
	const maxRangeMs = SCAN_WINDOW_MAX_DAYS * 24 * 60 * 60 * 1000;
	const boundedStart =
		end.getTime() - start.getTime() > maxRangeMs
			? new Date(end.getTime() - maxRangeMs)
			: start;
	return { start: boundedStart, end };
}

async function runScan({
	user = {},
	manual = false,
	dataInicio,
	dataFim,
	anoTodo = false,
	recovery2026 = false,
	scheduledDate = "",
} = {}) {
	const { start, end } = getScanWindow({ dataInicio, dataFim });
	const job = await movimentacoesRepository.createScanJob({
		manual,
		user,
		requestedStart: start.toISOString(),
		requestedEnd: end.toISOString(),
	});
	setImmediate(() => {
		executeScanJob(job.id, { dataInicio: start.toISOString(), dataFim: end.toISOString(), anoTodo, recovery2026, scheduledDate, user }).catch((error) => {
			console.error(
				`[movimentacoesEntregas] Falha no job de varredura ${job.id}:`,
				error?.message || error,
			);
		});
	});
	return job;
}

// anoTodo marca que essa varredura e o backfill do historico (periodo
// largo, disparado pelo botao "Varredura do ano todo" — visivel so pra
// admin, ver Sidebar/MovimentacoesPage). Quando ELA termina com sucesso a
// gente grava backfillAnualConcluidoEm na config, so como informacao (a
// tela mostra "ultima varredura completa em: DD/MM") — o botao continua
// disponivel pra admin rodar de novo se precisar, nao some.
async function executeScanJob(jobId, { dataInicio, dataFim, anoTodo = false, recovery2026 = false, scheduledDate = "", user = {} } = {}) {
	await movimentacoesRepository.updateScanJob(jobId, {
		status: "running",
		stage: "Consultando devoluções no Portal de Movimentações",
		percent: 10,
		startedAt: new Date().toISOString(),
	});

	try {
		let { start, end } = getScanWindow({ dataInicio, dataFim });
		const requestedStart = start.toISOString();
		const requestedEnd = end.toISOString();

		// Retomada: se essa e a varredura do ano (anoTodo) e uma rodada
		// anterior ja tinha avancado ate uma certa janela antes de parar (erro,
		// timeout etc.), comeca dali em vez de do zero — evita reprocessar
		// meses inteiros que ja foram consultados com sucesso.
		let retomandoDe = null;
		if (anoTodo) {
			const config = await movimentacoesRepository.readConfig();
			if (config.backfillUltimaJanelaFim) {
				const ultimaJanelaFim = new Date(config.backfillUltimaJanelaFim);
				if (ultimaJanelaFim > start && ultimaJanelaFim < end) {
					retomandoDe = ultimaJanelaFim;
					start = new Date(ultimaJanelaFim.getTime() + 1);
				}
			}
		}
		if (!retomandoDe) {
			const checkpoint = await movimentacoesRepository.getResumeCheckpoint?.({ requestedStart, requestedEnd });
			if (checkpoint) {
				const checkpointDate = new Date(checkpoint);
				if (checkpointDate >= start && checkpointDate < end) {
					retomandoDe = checkpointDate;
					start = new Date(checkpointDate.getTime() + 1);
				}
			}
		}

		const janelas = buildDateWindows(start, end, WINDOW_DAYS);
		if (retomandoDe) {
			await movimentacoesRepository.updateScanJob(jobId, {
				stage: `Retomando de onde parou (já processado até ${retomandoDe.toLocaleDateString("pt-BR")})`,
			});
		}

		let totalEncontradas = 0;
		let processed = 0;
		let casadas = 0;
		let semMatch = 0;
		let algumLimiteAtingido = false;
		let ignored = 0;
		let rejected = 0;

		for (const [indiceJanela, janela] of janelas.entries()) {
			const rotuloJanela = `${janela.start.toLocaleDateString("pt-BR")} a ${janela.end.toLocaleDateString("pt-BR")}`;
			const { movimentos, limiteAtingido, ignoradas, rejeitadas } = await fetchNotasDevolucaoComodatoJanela({
				start: janela.start,
				end: janela.end,
				onProgress: async ({ page, totalPages: total }) => {
					await movimentacoesRepository.updateScanJob(jobId, {
						stage: `Período ${indiceJanela + 1} de ${janelas.length} (${rotuloJanela}) — página ${page} de ${total || "?"}`,
						percent: Math.min(
							95,
							Math.round(((indiceJanela + page / Math.max(total, page)) / janelas.length) * 95),
						),
					});
				},
			});
			if (limiteAtingido) algumLimiteAtingido = true;
			ignored += ignoradas;
			rejected += rejeitadas;
			totalEncontradas += movimentos.length;

			// Salva o resultado de cada movimento assim que a janela termina de
			// ser consultada, em vez de acumular tudo em memoria pro fim da
			// varredura — se uma janela mais pra frente falhar, o que ja foi
			// processado continua valendo.
			for (const movimento of movimentos) {
				const resultado = await processarMovimento(movimento);
				processed += 1;
				if (resultado?.statusMatch === "casada") casadas += 1;
				if (resultado?.statusMatch === "sem_match") semMatch += 1;
			}
			await movimentacoesRepository.updateScanJob(jobId, {
				stage: `Período ${indiceJanela + 1} de ${janelas.length} concluído (${rotuloJanela})`,
				total: totalEncontradas,
				processed,
				casadas,
				semMatch,
				ignored,
				rejected,
				checkpointWindowStart: janela.start.toISOString(),
				checkpointWindowEnd: limiteAtingido ? undefined : janela.end.toISOString(),
				checkpoint: { window: indiceJanela + 1, windows: janelas.length, complete: !limiteAtingido },
			});

			// So marca o "ponto de retomada" quando a janela NAO bateu no teto
			// de paginas — se bateu, ela pode ter ficado incompleta e vale a
			// pena reprocessar essa mesma janela na proxima tentativa.
			if (anoTodo && !limiteAtingido) {
				await movimentacoesRepository.saveConfig(
					{ backfillUltimaJanelaFim: janela.end.toISOString() },
					user,
				);
			}
		}

		if (algumLimiteAtingido) {
			const error = new Error(
				`Varredura incompleta: uma janela atingiu o teto de ${NOTES_MAX_PAGES} paginas.`,
			);
			error.code = "INCOMPLETE_PAGINATION";
			throw error;
		}

		const resultadoFinal = {
			totalMovimentacoes: totalEncontradas,
			totalCasadas: casadas,
			totalSemMatch: semMatch,
			periodo: { inicio: start.toISOString(), fim: end.toISOString() },
			janelasProcessadas: janelas.length,
			limiteAtingido: algumLimiteAtingido,
			ignored,
			rejected,
		};
		await movimentacoesRepository.updateScanJob(jobId, {
			status: "completed",
			stage: "Varredura concluída",
			percent: 100,
			resultado: resultadoFinal,
			finishedAt: new Date().toISOString(),
		});
		if (anoTodo && !algumLimiteAtingido) {
			// Terminou o periodo inteiro com sucesso — limpa o ponto de
			// retomada (nao ha mais nada pra continuar) e marca a conclusao.
			await movimentacoesRepository.saveConfig(
				{
					backfillAnualConcluidoEm: new Date().toISOString(),
					backfillUltimaJanelaFim: null,
				},
				user,
			);
		}
		if (recovery2026 && !algumLimiteAtingido) {
			await movimentacoesRepository.saveConfig({ historicalRecovery2026At: new Date().toISOString(), lastSuccessAt: new Date().toISOString() }, user);
		}
		if (scheduledDate && !algumLimiteAtingido) {
			await movimentacoesRepository.saveConfig({ lastRunDate: scheduledDate, lastRunAt: new Date().toISOString(), lastSuccessAt: new Date().toISOString() }, user);
		}
		return resultadoFinal;
	} catch (error) {
		await movimentacoesRepository.updateScanJob(jobId, {
			status: "failed",
			stage: "Falha na varredura",
			percent: 100,
			error: error?.message || "Falha ao consultar o Portal de Movimentações.",
			finishedAt: new Date().toISOString(),
		});
		throw error;
	}
}

async function getScanJob(jobId) {
	return movimentacoesRepository.getScanJob(jobId);
}

const HOURLY_SCAN_INTERVAL_MS = 60 * 60 * 1000;

// A consulta usa uma sobreposicao de 48 horas e e idempotente. Assim uma
// nota que entrou atrasada no Playground ou uma O.S. encerrada poucos
// minutos antes volta a ser conciliada sem esperar a rotina do dia seguinte.
async function runHourlyIfDue(user = {}) {
	const config = await movimentacoesRepository.readConfig();
	if (!config.enabled) {
		return { ok: true, skipped: true, reason: "Rotina desativada." };
	}
	const formatter = new Intl.DateTimeFormat("en-CA", {
		timeZone: config.timezone || "America/Sao_Paulo",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
	const parts = Object.fromEntries(
		formatter.formatToParts(new Date()).map((part) => [part.type, part.value]),
	);
	const today = `${parts.year}-${parts.month}-${parts.day}`;
	if (!config.historicalRecovery2026At) {
		if (await movimentacoesRepository.hasActiveScanJob?.()) {
			return { ok: true, skipped: true, reason: "Recuperacao historica em andamento." };
		}
		const recoveryEnd = today < "2026-12-31" ? today : "2026-12-31";
		const job = await runScan({
			user,
			manual: false,
			dataInicio: "2026-01-01",
			dataFim: recoveryEnd,
			recovery2026: true,
		});
		return { ok: true, jobId: job.id, recovery: `2026-01-01/${recoveryEnd}` };
	}
	const lastRunAt = config.lastSuccessAt || config.lastRunAt;
	if (lastRunAt && Date.now() - new Date(lastRunAt).getTime() < HOURLY_SCAN_INTERVAL_MS) {
		return {
			ok: true,
			skipped: true,
			reason: "Rotina horária já executada.",
		};
	}
	if (await movimentacoesRepository.hasActiveScanJob?.()) {
		return { ok: true, skipped: true, reason: "Varredura em andamento." };
	}
	const job = await runScan({ user, manual: false, scheduledDate: today });
	return { ok: true, jobId: job.id };
}

const runDailyIfDue = runHourlyIfDue;

module.exports = {
	getScanJob,
	runDailyIfDue,
	runHourlyIfDue,
	runScan,
};
