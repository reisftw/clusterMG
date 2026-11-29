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
	router.get("/market", requireAuthenticated, view, (req, res) => res.json({ suggestion: service.marketSuggestion(req.query.model) }));
	return router;
};
