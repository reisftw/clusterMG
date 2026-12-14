-- Retiradas only. Preflight: receipt_notes available. Derived Playground cache.
-- Rollback: restore previous release and leave this isolated table unused.
CREATE TABLE IF NOT EXISTS receipt_custody (
 note_id bigint NOT NULL, serial text NOT NULL, moved_at timestamptz NOT NULL,
 product text, state text NOT NULL, received_at timestamptz, rejected boolean NOT NULL,
 PRIMARY KEY(note_id,serial)
);
CREATE INDEX IF NOT EXISTS receipt_custody_period ON receipt_custody(moved_at);
