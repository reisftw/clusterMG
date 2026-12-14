-- Retiradas only. Preflight: 143 unused, existing snapshots and sync records.
-- Rollback: restore previous release, retain isolated cache and checkpoints.
CREATE TABLE IF NOT EXISTS receipt_notes (
  note_id bigint PRIMARY KEY,
  created_at timestamptz NOT NULL,
  entries jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS receipt_runs (
  job text PRIMARY KEY,
  state jsonb NOT NULL,
  touched_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS receipt_cases (
  case_key text PRIMARY KEY,
  closed_at timestamptz NOT NULL,
  details jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS receipt_cases_period ON receipt_cases(closed_at DESC);
