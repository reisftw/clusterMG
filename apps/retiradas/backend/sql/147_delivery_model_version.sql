-- Retiradas only. Re-read derived days lazily. Rollback retains cached data.
ALTER TABLE delivery_models_daily ADD COLUMN IF NOT EXISTS parser_version integer NOT NULL DEFAULT 1;
