-- Retiradas only; derived from receipt_notes by the regular projection.
-- Preflight: receipt_custody exists. Rollback: retain nullable column on previous release.
ALTER TABLE receipt_custody ADD COLUMN IF NOT EXISTS technology text;
