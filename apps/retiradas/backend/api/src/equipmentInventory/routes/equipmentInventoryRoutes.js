const express = require("express");
const service = require("../equipmentInventoryService");

module.exports = function createEquipmentInventoryRouter({ requireAnyPermission, requireAuthenticated, requireCsrfToken, adminRoles }) {
	const router = express.Router();
	const readCache = new Map();
	const cachedRead = (handler, ttlMs = 15000) => async (req, res, next) => {
		const uid = req.user?.uid || req.user?.id;
		if (!uid) {
			try { res.json(await handler(req)); } catch (error) { next(error); }
			return;
		}
		const key = JSON.stringify([service.snapshotGeneration(), uid, req.user.role, req.user.regional, req.user.profile?.regional, req.originalUrl]);
		const cached = readCache.get(key);
		if (cached?.expiresAt > Date.now()) {
			try { res.json(await cached.promise); } catch (error) { next(error); }
			return;
		}
		const promise = Promise.resolve().then(() => handler(req));
		readCache.set(key, { promise, expiresAt: Date.now() + ttlMs });
		if (readCache.size > 100) readCache.delete(readCache.keys().next().value);
		try { res.json(await promise); } catch (error) {
			if (readCache.get(key)?.promise === promise) readCache.delete(key);
			next(error);
		}
	};
	const view = requireAnyPermission(["patrimonio.view", "estoque.consulta.view", "estoque.equipamentos.view", "estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	const manage = requireAnyPermission(["patrimonio.manage", "estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	require("../../cadReceipts/routes")(router,requireAuthenticated,requireCsrfToken,view,manage);
	const manageValues = requireAnyPermission(["patrimonio.values.manage", "patrimonio.manage", "estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	const manageCatalog = requireAnyPermission(["patrimonio.catalog.manage", "patrimonio.manage", "estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	const manageGoals = requireAnyPermission(["patrimonio.goals.manage", "patrimonio.manage", "estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	const viewAudit = requireAnyPermission(["patrimonio.audit.view", "patrimonio.manage", "estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	const viewFinancial = requireAnyPermission(["patrimonio.finance.view", "patrimonio.manage"], adminRoles);
	const exportReports = requireAnyPermission(["patrimonio.export", "patrimonio.manage"], adminRoles);
	router.get("/dashboard", requireAuthenticated, view, cachedRead((req) => service.dashboard(req.query)));
	router.get("/sync/status", requireAuthenticated, view, (_req, res) => res.json(service.status()));
	router.get("/sync/queue", requireAuthenticated, viewAudit, async (req, res, next) => { try { res.json(await service.listSyncQueue(req.query)); } catch (error) { next(error); } });
	router.post("/sync", requireAuthenticated, requireCsrfToken, manage, (_req, res) => res.status(202).json(service.startSync()));
	router.put("/valuations/:key", requireAuthenticated, requireCsrfToken, manageValues, async (req, res, next) => { try { res.json(await service.saveValue(req.params.key, req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/catalog-options", requireAuthenticated, view, async (_req, res, next) => { try { res.json({ items: await service.listCatalogOptions() }); } catch (error) { next(error); } });
	router.put("/catalog-options/:type/:code", requireAuthenticated, requireCsrfToken, manageCatalog, async (req, res, next) => { try { res.json(await service.saveCatalogOption(req.params.type, req.params.code, req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/clients", requireAuthenticated, viewFinancial, cachedRead((req) => service.listClients(req.query)));
	router.get("/clients/:identifier/hubsoft", requireAuthenticated, viewFinancial, async (req, res, next) => { try { res.redirect(await service.resolveHubsoftClientUrl(req.params.identifier)); } catch (error) { next(error); } });
	router.get("/assets", requireAuthenticated, view, cachedRead((req) => service.listAssets(req.query)));
	router.put("/assets/:identity/disposition", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.json(await service.updateAssetDisposition(req.params.identity, req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/priorities", requireAuthenticated, view, async (req, res, next) => { try { res.json(await service.recoveryPriorities(req.query)); } catch (error) { next(error); } });
	router.get("/goals", requireAuthenticated, view, async (_req, res, next) => { try { res.json({ items: await service.listGoals() }); } catch (error) { next(error); } });
	router.put("/goals", requireAuthenticated, requireCsrfToken, manageGoals, async (req, res, next) => { try { res.json(await service.saveGoal(req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/clients/:identifier", requireAuthenticated, viewFinancial, async (req, res, next) => { try { res.json(await service.clientDetails(req.params.identifier)); } catch (error) { next(error); } });
	router.post("/clients/:identifier/movements/sync", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.status(202).json(await service.syncClientMovements(req.params.identifier)); } catch (error) { next(error); } });
	router.get("/aliases", requireAuthenticated, view, async (_req, res, next) => { try { res.json({ items: await service.listAliases() }); } catch (error) { next(error); } });
	router.put("/aliases", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.json(await service.saveAlias(req.body || {}, req.user)); } catch (error) { next(error); } });
	router.post("/bulk", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.json(await service.bulkUpdate(req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/history", requireAuthenticated, viewAudit, async (req, res, next) => { try { res.json(await service.valueHistory(req.query)); } catch (error) { next(error); } });
	router.get("/audit", requireAuthenticated, viewAudit, async (req, res, next) => { try { res.json(await service.adminAudit(req.query)); } catch (error) { next(error); } });
	router.get("/monitoring", requireAuthenticated, viewAudit, cachedRead(() => service.monitoring()));
	router.get("/analytics", requireAuthenticated, viewFinancial, cachedRead(() => service.analytics()));
	router.get("/returned-models", requireAuthenticated, view, require("../../receiptReconciliation/models"));
	router.get("/returned-models/pending",requireAuthenticated,manage,require("../../receiptReconciliation/resolveModels").list);
	router.put("/returned-models/classification",requireAuthenticated,requireCsrfToken,manage,require("../../receiptReconciliation/resolveModels").save);
	router.get("/movements", requireAuthenticated, view, async (req, res, next) => { try { res.json(await service.listMovements(req.query)); } catch (error) { next(error); } });
	router.get("/reconciliation", requireAuthenticated, manage, async (_req, res, next) => { try { res.json(await service.reconciliationSummary()); } catch (error) { next(error); } });
	router.get("/history/snapshots", requireAuthenticated, view, async (req, res, next) => { try { res.json({ items: await service.historicalSnapshots(req.query) }); } catch (error) { next(error); } });
	router.get("/balance", requireAuthenticated, viewFinancial, async (req, res, next) => { try { res.json(await service.patrimonialBalance(req.query)); } catch (error) { next(error); } });
	router.get("/reports/clients.csv", requireAuthenticated, exportReports, async (req, res, next) => { try { const csv=await service.clientsCsv(req.query); res.setHeader("Content-Type","text/csv; charset=utf-8"); res.setHeader("Content-Disposition",'attachment; filename="clientes-patrimoniais.csv"'); res.send(`\ufeff${csv}`); } catch (error) { next(error); } });
	router.get("/reports/assets.xlsx", requireAuthenticated, exportReports, async (req, res, next) => { try { const file=await service.assetsXlsx(req.query); res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); res.setHeader("Content-Disposition",'attachment; filename="patrimonio-revo.xlsx"'); res.send(file); } catch (error) { next(error); } });
	router.get("/reports/executive.pdf", requireAuthenticated, exportReports, async (_req, res, next) => { try { const file=await service.executivePdf(); res.setHeader("Content-Type","application/pdf"); res.setHeader("Content-Disposition",'attachment; filename="relatorio-patrimonial-revo.pdf"'); res.send(file); } catch (error) { next(error); } });
	router.get("/market", requireAuthenticated, view, (req, res) => res.json({ suggestion: service.marketSuggestion(req.query.model) }));
	return router;
};
