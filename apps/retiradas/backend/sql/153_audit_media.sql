-- Retiradas only, 153. No changes to live Acompanhamento documents.
-- Preflight and rollback: docs/AUDIT_MEDIA_153.md.
CREATE TABLE IF NOT EXISTS audit_media (
  digest bytea PRIMARY KEY,
  src text NOT NULL CHECK (sha256(convert_to(src, 'UTF8')) = digest)
);
CREATE TABLE IF NOT EXISTS audit_media_links (
  event_id text NOT NULL REFERENCES audit_logs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  is_after boolean NOT NULL,
  location text[] NOT NULL,
  digest bytea NOT NULL REFERENCES audit_media(digest),
  PRIMARY KEY (event_id, is_after, location)
);

-- Only links created by the writer are trusted, never references supplied in JSON.
CREATE OR REPLACE FUNCTION audit_pack_media(eid text, side boolean, doc jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT AS $$
DECLARE
  item record;
  h bytea;
  packed jsonb := doc;
BEGIN
  FOR item IN
    SELECT path || ARRAY[(pos-1)::text, 'src'] AS loc, val->>'src' AS content
    FROM (VALUES (ARRAY['appointmentNotice','customSounds']), (ARRAY['ads','images'])) AS paths(path)
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(doc #> path)='array' THEN doc #> path ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS elems(val,pos)
    WHERE jsonb_typeof(val->'src')='string' AND octet_length(val->>'src') > 4096
    ORDER BY sha256(convert_to(val->>'src','UTF8'))
  LOOP
    h := sha256(convert_to(item.content,'UTF8'));
    IF NOT EXISTS (SELECT FROM audit_media WHERE digest=h) THEN
      INSERT INTO audit_media VALUES(h,item.content) ON CONFLICT DO NOTHING;
    END IF;
    IF NOT EXISTS (SELECT FROM audit_media WHERE digest=h AND src COLLATE "C" = item.content) THEN
      CONTINUE; -- keep the original inline on a collision
    END IF;
    INSERT INTO audit_media_links VALUES(eid,side,item.loc,h);
    packed := jsonb_set(packed,item.loc,'null'::jsonb,false);
  END LOOP;
  RETURN packed;
END;
$$;

CREATE OR REPLACE FUNCTION audit_read_media(eid text, side boolean, doc jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE STRICT AS $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT l.location,m.src FROM audit_media_links l JOIN audit_media m USING(digest)
    WHERE l.event_id=eid AND l.is_after=side
  LOOP
    IF (doc #> item.location) IS DISTINCT FROM 'null'::jsonb THEN
      RAISE EXCEPTION 'Invalid audit media location';
    END IF;
    doc := jsonb_set(doc,item.location,to_jsonb(item.src),false);
  END LOOP;
  RETURN doc;
END;
$$;
