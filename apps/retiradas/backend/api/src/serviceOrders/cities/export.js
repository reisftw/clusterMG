module.exports = function exportReport(data, format, res, region) {
	const rows = data.cities
		.filter((r) => !region || r.region === region)
		.sort((a, b) => b.production - a.production);
	const headers = [
		"Regional",
		"Cidade",
		"FTTH M-1",
		"Entregas",
		"Entrega %",
		"Meta %",
		"Déficit",
	];
	const values = rows.map((r) => [
		r.name,
		r.city,
		r.churn,
		r.production,
		r.rate == null ? null : Number(r.rate.toFixed(2)),
		r.target,
		r.deficit,
	]);
	res.set("Cache-Control", "private, no-store");
	if (format === "excel") {
		const xlsx = require("xlsx");
		const workbook = xlsx.utils.book_new();
		const sheet = xlsx.utils.aoa_to_sheet([headers, ...values]);
		sheet["!cols"] = headers.map((_, i) => ({ wch: i < 2 ? 34 : 16 }));
		sheet["!autofilter"] = { ref: "A1:G" + (values.length + 1) };
		xlsx.utils.book_append_sheet(workbook, sheet, data.month);
		return res
			.attachment("cidades-" + data.month + ".xlsx")
			.send(xlsx.write(workbook, { bookType: "xlsx", type: "buffer" }));
	}
	const PDF = require("pdfkit");
	const doc = new PDF({
		size: "A4",
		layout: "landscape",
		margin: 30,
		autoFirstPage: false,
	});
	doc.on("error", (error) => res.destroy(error));
	doc.pipe(res.attachment("cidades-" + data.month + ".pdf"));
	let y,
		page = 0;
	const widths = [175, 194, 85, 85, 85, 75, 75];
	function line(cells, header = false) {
		doc.font(header ? "Helvetica-Bold" : "Helvetica").fontSize(9);
		const h = Math.max(
			23,
			...cells.map(
				(v, i) =>
					doc.heightOfString(String(v ?? "—"), { width: widths[i] - 10 }) + 12,
			),
		);
		if (!header && y + h > 548) start();
		doc.rect(30, y, 774, h).fill(header ? "#14385e" : "#f2f6fa");
		let x = 30;
		cells.forEach((v, i) => {
			doc
				.fillColor(header ? "white" : "#173858")
				.text(
					typeof v === "number" ? v.toLocaleString("pt-BR") : String(v ?? "—"),
					x + 5,
					y + 6,
					{ width: widths[i] - 10, align: i < 2 ? "left" : "right" },
				);
			x += widths[i];
		});
		y += h + 2;
	}
	function start() {
		doc.addPage();
		doc
			.font("Helvetica-Bold")
			.fontSize(21)
			.fillColor("#12365f")
			.text("REVO   /   Desempenho municipal", 30, 30);
		doc
			.fontSize(10)
			.fillColor("#147765")
			.text(
				"Atuação: " +
					data.month +
					"     Churn: " +
					data.churnMonth +
					"     Página " +
					++page,
				30,
				64,
			);
		doc
			.fontSize(9)
			.text(
				"Produção municipal identificada. Traço indica indicador indisponível.",
				30,
				555,
				{ lineBreak: false },
			);
		y = 88;
		line(headers, true);
	}
	start();
	values.forEach((v) => line(v));
	doc.end();
};
