-- Retiradas only. Preflight: verify snapshots, backup and release role permissions.
-- Rollback: restore prior application and leave this independent cache in place.
CREATE TABLE IF NOT EXISTS service_order_audit (
 number text PRIMARY KEY, source_id text NOT NULL, closed timestamptz NOT NULL,
 evidence jsonb, checked timestamptz, attempted timestamptz NOT NULL DEFAULT now(),
 failed boolean NOT NULL DEFAULT false
);
