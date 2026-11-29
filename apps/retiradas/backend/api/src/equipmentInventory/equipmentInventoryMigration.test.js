const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const sql = fs.readFileSync(path.resolve(__dirname, "../../../sql/131_patrimonial_management.sql"), "utf8");

test("patrimonial migration is additive and idempotent", () => {
	assert.doesNotMatch(sql, /\bdrop\s+(table|schema|column)\b/i);
	assert.match(sql, /create table if not exists patrimonial_model_values/i);
	assert.match(sql, /create table if not exists patrimonial_asset_events/i);
	assert.match(sql, /event_key text not null unique/i);
	assert.match(sql, /on conflict \(policy_key\) do nothing/i);
});

test("patrimonial history freezes financial event values", () => {
	assert.match(sql, /reference_value numeric\(14,2\)/i);
	assert.match(sql, /depreciated_value numeric\(14,2\)/i);
	assert.match(sql, /valuation_snapshot jsonb not null/i);
});
