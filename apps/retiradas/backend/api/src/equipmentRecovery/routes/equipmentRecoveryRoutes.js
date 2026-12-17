const express = require("express");

function createEquipmentRecoveryRouter({
	equipmentRecoveryService,
	requireAuthenticated,
	requireRoles,
	fullOperationRoles,
} = {}) {
	const router = express.Router();
	const authorize = [
		requireAuthenticated,
		requireRoles(fullOperationRoles || ["admin", "supervisor", "backoffice"]),
	];

	const audit = require("../../orderAudit/report");
	router.get("/audit", ...authorize, audit.report);
	router.get("/audit/photos", ...authorize, audit.photos);
	router.get("/receipts", ...authorize, require("../../receiptReconciliation/report"));
	router.get("/impact", ...authorize, async (req, res, next) => {
		try {
			res.json(await equipmentRecoveryService.getImpact(req.query || {}));
		} catch (error) {
			next(error);
		}
	});

	router.get("/summary", ...authorize, async (req, res, next) => {
		try {
			res.json(await equipmentRecoveryService.getSummary(req.query || {}));
		} catch (error) {
			next(error);
		}
	});

	router.get("/technicians", ...authorize, async (req, res, next) => {
		try {
			res.json(await equipmentRecoveryService.listTechnicians(req.query || {}));
		} catch (error) {
			next(error);
		}
	});

	router.get("/records", ...authorize, async (req, res, next) => {
		try {
			res.json(await equipmentRecoveryService.listRecords(req.query || {}));
		} catch (error) {
			next(error);
		}
	});

	router.get("/options", ...authorize, async (req, res, next) => {
		try {
			res.json(await equipmentRecoveryService.getOptions(req.query || {}));
		} catch (error) {
			next(error);
		}
	});

	router.get("/pending", ...authorize, async (req, res, next) => {
		try {
			res.json(await equipmentRecoveryService.listPending(req.query || {}));
		} catch (error) {
			next(error);
		}
	});

	router.get("/pending.csv", ...authorize, async (req, res, next) => {
		try {
			const csv = await equipmentRecoveryService.exportCsv(req.query || {});
			res.setHeader("Content-Type", "text/csv; charset=utf-8");
			res.setHeader(
				"Content-Disposition",
				'attachment; filename="equipamentos-pendentes.csv"',
			);
			res.send(`\ufeff${csv}`);
		} catch (error) {
			next(error);
		}
	});

	router.get("/jobs/latest", ...authorize, async (_req, res, next) => {
		try {
			res.json(await equipmentRecoveryService.getLatestJob());
		} catch (error) {
			next(error);
		}
	});

	router.get("/jobs/:id", ...authorize, async (req, res, next) => {
		try {
			const job = await equipmentRecoveryService.getJob(req.params.id);
			if (!job) {
				res.status(404).json({ error: "Job não encontrado." });
				return;
			}
			res.json(job);
		} catch (error) {
			next(error);
		}
	});

	router.post("/reprocess", ...authorize, async (req, res, next) => {
		try {
			res.json(
				await equipmentRecoveryService.reprocess(req.body || {}, req.user || {}),
			);
		} catch (error) {
			next(error);
		}
	});

	return router;
}

module.exports = createEquipmentRecoveryRouter;
