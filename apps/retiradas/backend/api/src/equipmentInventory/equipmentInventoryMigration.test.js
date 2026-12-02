const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const sql = fs.readFileSync(path.resolve(__dirname, "../../../sql/131_patrimonial_management.sql"), "utf8");
const phase2 = fs.readFileSync(path.resolve(__dirname, "../../../sql/132_patrimonial_phase2.sql"), "utf8");
const rbac = fs.readFileSync(path.resolve(__dirname, "../../../sql/133_patrimonial_rbac_and_indexes.sql"), "utf8");
const movements = fs.readFileSync(path.resolve(__dirname, "../../../sql/134_patrimonial_hubsoft_movements.sql"), "utf8");
const leastPrivilege = fs.readFileSync(path.resolve(__dirname, "../../../sql/136_patrimonial_least_privilege.sql"), "utf8");

test("patrimonial migration is additive and idempotent", () => {
	assert.doesNotMatch(sql, /\bdrop\s+(table|schema|column)\b/i);
	assert.match(sql, /create table if not exists patrimonial_model_values/i);
	assert.match(sql, /create table if not exists patrimonial_asset_events/i);
	assert.match(sql, /event_key text not null unique/i);
	assert.match(sql, /on conflict \(policy_key\) do nothing/i);
});

test("phase 2 migration remains additive and creates operational foundations", () => {
	assert.doesNotMatch(phase2, /\bdrop\s+(table|schema|column)\b/i);
	assert.match(phase2, /create table if not exists patrimonial_catalog_options/i);
	assert.match(phase2, /create table if not exists patrimonial_model_aliases/i);
	assert.match(phase2, /create table if not exists patrimonial_sync_queue/i);
	assert.match(phase2, /create table if not exists patrimonial_assets/i);
	assert.match(phase2, /create table if not exists patrimonial_admin_audit/i);
});

test("patrimonial history freezes financial event values", () => {
	assert.match(sql, /reference_value numeric\(14,2\)/i);
	assert.match(sql, /depreciated_value numeric\(14,2\)/i);
	assert.match(sql, /valuation_snapshot jsonb not null/i);
});

test("patrimonial RBAC migration is additive and separates financial access", () => {
	assert.doesNotMatch(rbac, /\bdrop\s+(table|schema|column)\b/i);
	assert.match(rbac, /patrimonio\.finance\.view/i);
	assert.match(rbac, /patrimonio\.export/i);
	assert.match(rbac, /create index if not exists patrimonial_assets_client_value_idx/i);
	assert.doesNotMatch(rbac, /\('(?:backoffice_retirada|supervisor)','patrimonio\.manage'\)/i);
});

test("patrimonial privilege correction removes administrative access from operational roles", () => {
	assert.doesNotMatch(leastPrivilege, /\bdrop\s+(table|schema|column)\b/i);
	assert.match(leastPrivilege, /delete from app_role_permissions/i);
	assert.match(leastPrivilege, /patrimonio\.values\.manage/i);
	assert.match(leastPrivilege, /patrimonio\.manage/i);
	assert.match(leastPrivilege, /backoffice_retirada.*patrimonio\.view/is);
	assert.match(leastPrivilege, /supervisor.*patrimonio\.view/is);
});

test("HubSoft movement migration is additive and deduplicates source evidence", () => {
	assert.doesNotMatch(movements, /\bdrop\s+(table|schema|column)\b/i);
	assert.match(movements, /create table if not exists patrimonial_hubsoft_movements/i);
	assert.match(movements, /movement_id bigint primary key/i);
	assert.match(movements, /primary key \(movement_id, movement_product_id\)/i);
});
