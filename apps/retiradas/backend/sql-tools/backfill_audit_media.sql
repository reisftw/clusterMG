-- Run only after deploying the reader. Backfill is atomic and repeatable.
BEGIN;
SET LOCAL lock_timeout='500ms';
SET LOCAL statement_timeout='180s';
DO $$
DECLARE
  original record;
  packed record;
  converted int := 0;
BEGIN
  FOR original IN
    SELECT id,before_data,after_data FROM audit_logs a
    WHERE module='acompanhamento_config' AND entity=module AND record_id='painel'
      AND NOT EXISTS (SELECT FROM audit_media_links l WHERE l.event_id=a.id)
      AND (pg_column_size(before_data)>4096 OR pg_column_size(after_data)>4096)
    ORDER BY id FOR UPDATE
  LOOP
    SELECT audit_pack_media(original.id,false,original.before_data) AS b,
           audit_pack_media(original.id,true,original.after_data) AS a INTO packed;
    IF original.before_data IS DISTINCT FROM packed.b OR original.after_data IS DISTINCT FROM packed.a THEN
      IF audit_read_media(original.id,false,packed.b) IS DISTINCT FROM original.before_data
         OR audit_read_media(original.id,true,packed.a) IS DISTINCT FROM original.after_data THEN
        RAISE EXCEPTION 'Audit reconstruction failed: %',original.id;
      END IF;
      UPDATE audit_logs SET before_data=packed.b,after_data=packed.a WHERE id=original.id;
      converted := converted+1;
    END IF;
  END LOOP;
  RAISE NOTICE 'Converted % events',converted;
END;
$$;
COMMIT;
