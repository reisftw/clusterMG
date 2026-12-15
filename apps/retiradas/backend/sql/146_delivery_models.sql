-- Retiradas. Cache isolado, sem alterar as entregas. Rollback: manter a tabela sem uso.
CREATE TABLE IF NOT EXISTS delivery_models_daily (
 day date PRIMARY KEY,
 records jsonb NOT NULL,
 refreshed_at timestamptz NOT NULL DEFAULT now()
);
