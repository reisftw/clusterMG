-- Retiradas only. Preflight: check source tables and verify backup via release workflow.
-- Rollback: keep ledger and views. Restore excluded days via the UI before reverting
-- application code if subsequent syncs should include the removed numbers.
CREATE TABLE IF NOT EXISTS service_order_confirmations (
 number text NOT NULL, source_id text NOT NULL, closed_at timestamptz NOT NULL,
 actor_id text NOT NULL, actor_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 500),
 PRIMARY KEY(number,source_id,closed_at)
);
CREATE TABLE IF NOT EXISTS delivery_removal_events (
 id bigserial PRIMARY KEY, number text NOT NULL, removed boolean NOT NULL,
 reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 500),
 actor_id text NOT NULL, actor_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 client_code text NOT NULL, client_name text NOT NULL, closed_at timestamptz NOT NULL,
 channel text NOT NULL, city text NOT NULL,
 before_day integer NOT NULL, after_day integer NOT NULL, before_month integer NOT NULL, after_month integer NOT NULL
);
CREATE INDEX IF NOT EXISTS delivery_removal_number_idx ON delivery_removal_events(number,id DESC);
CREATE OR REPLACE VIEW removed_deliveries AS
 SELECT * FROM (SELECT DISTINCT ON(number) * FROM delivery_removal_events ORDER BY number,id DESC) latest WHERE removed;
CREATE OR REPLACE VIEW counted_hubsoft_sync_records AS SELECT r.* FROM hubsoft_sync_records r
 WHERE NOT EXISTS (SELECT FROM removed_deliveries e WHERE e.number=r.hubsoft_number);
CREATE OR REPLACE VIEW counted_recovery_snapshots AS SELECT s.* FROM equipment_recovery_snapshots s
 WHERE NOT EXISTS (SELECT FROM removed_deliveries e WHERE e.number=s.os_number);
CREATE OR REPLACE VIEW counted_cad_orders AS SELECT o.* FROM cad_orders o
 WHERE NOT EXISTS (SELECT FROM removed_deliveries e WHERE e.number=o.number);
