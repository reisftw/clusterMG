const express = require("express");
const service = require("../equipmentInventoryService");

module.exports = function createEquipmentInventoryRouter({ requireAnyPermission, requireAuthenticated, requireCsrfToken, adminRoles }) {
	const router = express.Router();
	const view = requireAnyPermission(["estoque.consulta.view", "estoque.equipamentos.view", "estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	const manage = requireAnyPermission(["estoque.equipamentos.manage", "manage_equipamentos"], adminRoles);
	router.get("/dashboard", requireAuthenticated, view, async (req, res, next) => { try { res.json(await service.dashboard(req.query)); } catch (error) { next(error); } });
	router.get("/sync/status", requireAuthenticated, view, (_req, res) => res.json(service.status()));
	router.post("/sync", requireAuthenticated, requireCsrfToken, manage, (_req, res) => res.status(202).json(service.startSync()));
	router.put("/valuations/:key", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.json(await service.saveValue(req.params.key, req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/catalog-options", requireAuthenticated, view, async (_req, res, next) => { try { res.json({ items: await service.listCatalogOptions() }); } catch (error) { next(error); } });
	router.put("/catalog-options/:type/:code", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.json(await service.saveCatalogOption(req.params.type, req.params.code, req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/clients", requireAuthenticated, view, async (req, res, next) => { try { res.json(await service.listClients(req.query)); } catch (error) { next(error); } });
	router.get("/clients/:identifier", requireAuthenticated, view, async (req, res, next) => { try { res.json(await service.clientDetails(req.params.identifier)); } catch (error) { next(error); } });
	router.get("/aliases", requireAuthenticated, view, async (_req, res, next) => { try { res.json({ items: await service.listAliases() }); } catch (error) { next(error); } });
	router.put("/aliases", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.json(await service.saveAlias(req.body || {}, req.user)); } catch (error) { next(error); } });
	router.post("/bulk", requireAuthenticated, requireCsrfToken, manage, async (req, res, next) => { try { res.json(await service.bulkUpdate(req.body || {}, req.user)); } catch (error) { next(error); } });
	router.get("/history", requireAuthenticated, manage, async (req, res, next) => { try { res.json(await service.valueHistory(req.query)); } catch (error) { next(error); } });
	router.get("/analytics", requireAuthenticated, view, async (_req, res, next) => { try { res.json(await service.analytics()); } catch (error) { next(error); } });
	router.get("/movements", requireAuthenticated, view, async (req, res, next) => { try { res.json(await service.listMovements(req.query)); } catch (error) { next(error); } });
	router.get("/reconciliation", requireAuthenticated, manage, async (_req, res, next) => { try { res.json(await service.reconciliationSummary()); } catch (error) { next(error); } });
	router.get("/history/snapshots", requireAuthenticated, view, async (req, res, next) => { try { res.json({ items: await service.historicalSnapshots(req.query) }); } catch (error) { next(error); } });
	router.get("/balance", requireAuthenticated, view, async (req, res, next) => { try { res.json(await service.patrimonialBalance(req.query)); } catch (error) { next(error); } });
	router.get("/reports/clients.csv", requireAuthenticated, view, async (req, res, next) => { try { const csv=await service.clientsCsv(req.query); res.setHeader("Content-Type","text/csv; charset=utf-8"); res.setHeader("Content-Disposition",'attachment; filename="clientes-patrimoniais.csv"'); res.send(`\ufeff${csv}`); } catch (error) { next(error); } });
	router.get("/market", requireAuthenticated, view, (req, res) => res.json({ suggestion: service.marketSuggestion(req.query.model) }));
	return router;
};
