// ExcelJS 3 tenta criar o runtime com Function() quando ele está ausente, bloqueado pela CSP.
import "regenerator-runtime/runtime.js";

const palette = {
	navy: "102C50",
	blue: "1457C5",
	white: "FFFFFF",
	slate: "485F7B",
	green: "00734F",
	red: "B43027",
	amber: "9C5308",
};
const labels = {
	registered: "Abertura registrada",
	closed: "Finalizada",
	ports: "Liberação de portas",
	missing: "Sem O.S. · operação",
	cleanup: "Sem O.S. · limpeza de base",
	review: "Em revisão",
};
const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb: "FF" + argb } });
function font(color, size = 10, bold = false) {
	return { name: "Calibri", size, bold, color: { argb: "FF" + color } };
}
function band(sheet, row, first, last, value, bg, fg, size = 11) {
	sheet.mergeCells(row, first, row, last);
	const cell = sheet.getCell(row, first);
	cell.value = value;
	cell.fill = fill(bg);
	cell.font = font(fg, size, true);
	cell.alignment = { vertical: "middle", indent: 1, wrapText: true };
}
function header(sheet, n, values) {
	const row = sheet.getRow(n);
	row.values = values;
	row.height = 28;
	row.eachCell((cell) => {
		cell.fill = fill(palette.blue);
		cell.font = font(palette.white, 10, true);
		cell.alignment = { vertical: "middle", indent: 1 };
	});
}
function tab(book, name, columns, color, frozen) {
	const s = book.addWorksheet(name, {
		views: [{ state: "frozen", ySplit: frozen, xSplit: frozen ? 2 : 0, showGridLines: false }],
		properties: { tabColor: { argb: "FF" + color } },
		pageSetup: {
			paperSize: 9,
			orientation: "landscape",
			fitToPage: true,
			fitToWidth: 1,
			fitToHeight: 0,
		},
	});
	s.columns = columns.map((width) => ({ width }));
	s.headerFooter.oddFooter = "&LREVO  |  Uso interno&R&P / &N";
	s.getRow(1).height = 37;
	s.getRow(2).height = 27;
	return s;
}
function info(r) {
	if (r.reason) return r.reason;
	if (r.kind === "missing")
		return "Sem retirada, cancelamento ou liberação no histórico do cliente.";
	if (r.earlier) return "Abertura anterior ao cancelamento.";
	return "Mesmo cliente e contrato.";
}
function details(book, rows, title, subtitle) {
	const s = tab(book, "Contratos", [16, 39, 22, 18, 20, 25, 32, 16, 55, 48], palette.blue, 4);
	band(s, 1, 1, 10, "REVO    /    " + title, palette.navy, palette.white, 16);
	band(s, 2, 1, 10, subtitle, "EAF2FF", palette.blue);
	header(s, 4, [
		"Cliente",
		"Nome",
		"Cidade",
		"Contrato",
		"Cancelamento",
		"Situação",
		"O.S. localizadas",
		"Loja",
		"Evidência",
		"Motivo do cancelamento",
	]);
	const clear = fill("FFFFFF"),
		tint = fill("F1F6FC"),
		body = font(palette.navy);
	const align = { vertical: "middle", indent: 1, wrapText: true };
	const colors = {
		missing: font(palette.red, 10, true),
		review: font(palette.amber, 10, true),
		ok: font(palette.green, 10, true),
	};
	rows.forEach((r, i) => {
		const row = s.addRow([
			String(r.code),
			r.name,
			r.city,
			String(r.contract),
			new Date(r.cancelled + "T00:00:00Z"),
			labels[r.kind],
			r.numbers.join("\n") || "—",
			r.store ? "Sim" : "Não",
			info(r),
			r.motive || "—",
		]);
		row.height = Math.max(
			38,
			r.numbers.length * 16,
			16 * Math.ceil(info(r).length / 46),
			16 * Math.ceil((r.name || "").length / 30),
		);
		row.eachCell((cell) => {
			cell.font = body;
			cell.fill = i % 2 ? tint : clear;
			cell.alignment = align;
		});
		row.getCell(5).numFmt = "dd/mm/yyyy";
		row.getCell(6).font = colors[r.kind] || colors.ok;
	});
	s.autoFilter = "A4:J" + (4 + rows.length);
	s.pageSetup.printTitlesRow = "1:4";
}
export async function buildCoverageBook(rows, period, scope) {
	const { default: Excel } = await import("exceljs");
	const book = new Excel.Workbook();
	book.creator = "REVO";
	const date = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
	const note =
		period + "    |    " + scope + "    |    Gerado em " + date + " (Brasília)    |    Uso interno";
	const s = tab(book, "Resumo", [22, 19, 20, 23, 22, 22, 19, 21, 21], palette.green, 0);
	band(
		s,
		1,
		1,
		6,
		"REVO     /     Cancelamentos FTTH e ordens de serviço",
		palette.navy,
		palette.white,
		17,
	);
	band(s, 2, 1, 6, note, "EAF2FF", palette.blue, 10);
	const months = new Map();
	let cleanup = 0,
		missing = 0,
		review = 0;
	const codes = new Set(),
		cleanCodes = new Set();
	for (const r of rows) {
		const key = r.cancelled.slice(0, 7);
		if (!months.has(key)) months.set(key, [0, 0, 0, 0, 0, new Set(), new Set()]);
		const group = months.get(key);
		group[0]++;
		if (r.kind === "missing") {
			missing++;
			codes.add(r.code);
			group[2]++;
			group[5].add(r.code);
		} else if (r.kind === "cleanup") {
			cleanup++;
			group[4]++;
			group[6].add(r.code);
			cleanCodes.add(r.code);
		} else if (r.kind === "review") {
			review++;
			group[3]++;
		} else group[1]++;
	}
	const cards = [
		["Contratos cancelados", rows.length, palette.blue, "EAF2FF"],
		["Sem O.S. · operação", missing, palette.red, "FFF0EE"],
		["Clientes · operação", codes.size, palette.red, "FFF0EE"],
	];
	cards.forEach(([key, n, fg, bg], i) => {
		band(s, 4, 1 + i * 2, 2 + i * 2, key, bg, fg);
		band(s, 5, 1 + i * 2, 2 + i * 2, n, bg, fg, 20);
	});
	s.getRow(4).height = 24;
	s.getRow(5).height = 34;
	header(s, 7, [
		"Mês",
		"Cancelados",
		"Com O.S.",
		"Sem O.S. · operação",
		"Em revisão",
		"Limpeza sem O.S.",
		"Cobertura",
		"Clientes · operação",
		"Clientes · limpeza",
	]);
	let index = 8;
	function totals(label, values, bold) {
		const row = s.getRow(index++);
		row.values = [
			label,
			...values.slice(0, 5),
			values[1] / values[0],
			values[5].size,
			values[6].size,
		];
		row.height = 24;
		row.eachCell((cell) => {
			cell.font = font(bold ? palette.white : palette.navy, 11, bold);
			cell.fill = fill(bold ? palette.navy : index % 2 ? "F1F6FC" : "FFFFFF");
			cell.alignment = { horizontal: "center", vertical: "middle" };
		});
		row.getCell(7).numFmt = "0.00%";
	}
	for (const key of [...months.keys()].sort((a, b) => a.localeCompare(b)))
		totals(key.split("-").reverse().join("/"), months.get(key), false);
	totals(
		"Total da seleção",
		[
			rows.length,
			rows.length - missing - review - cleanup,
			missing,
			review,
			cleanup,
			codes,
			cleanCodes,
		],
		true,
	);
	for (const line of [
		"Sem O.S.: operação exclui limpeza de base. Clientes únicos por grupo, sem somar clientes de contratos diferentes.",
		"Em revisão = vínculo incerto, ordem de outro contrato ou leitura incompleta. Atendimento em loja não substitui uma O.S.",
		"Cobertura = contratos com O.S. vinculada ÷ cancelamentos da seleção. Consulte a aba Contratos para ver os detalhes.",
	]) {
		band(s, ++index, 1, 6, line, "F1F6FC", palette.slate, 10);
		s.getRow(index).height = 28;
	}
	details(book, rows, "Evidências por contrato", note);
	return book.xlsx.writeBuffer();
}
