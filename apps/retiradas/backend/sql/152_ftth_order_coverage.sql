-- Retiradas only. Preflight: service_order_cancellation_records available.
-- Rollback: restore the previous app and leave this independent table unused.
CREATE TABLE IF NOT EXISTS ftth_order_coverage (
  month text PRIMARY KEY CHECK (month ~ '^20[0-9]{2}-(0[1-9]|1[012])$'),
  report jsonb,
  checked_at timestamptz,
  retry_after timestamptz,
  lease_until timestamptz,
  lease_id uuid
);
