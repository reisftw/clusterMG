-- psql -v ON_ERROR_STOP=1 on an isolated database after 153.
BEGIN;
DO $$
DECLARE
  eid text := gen_random_uuid()::text;
  src text := repeat(eid,200);
  doc jsonb := jsonb_build_object('ads',jsonb_build_object('images',jsonb_build_array(
    jsonb_build_object('src',src,'name','um'),jsonb_build_object('src',src,'name','dois'),
    jsonb_build_object('src',null),jsonb_build_object('src','url'))),
    'appointmentNotice',jsonb_build_object('customSounds',jsonb_build_array(jsonb_build_object('src',src))));
  b jsonb;
  a jsonb;
BEGIN
  INSERT INTO audit_logs(id,module,entity,action,record_id,before_data,after_data)
    VALUES(eid,'acompanhamento_config','acompanhamento_config','update','painel',
           audit_pack_media(eid,false,doc),audit_pack_media(eid,true,doc))
    RETURNING before_data,after_data INTO b,a;
  IF (SELECT count(*) FROM audit_media_links WHERE event_id=eid)<>6
    OR (SELECT count(DISTINCT digest) FROM audit_media_links WHERE event_id=eid)<>1
    OR audit_read_media(eid,false,b) IS DISTINCT FROM doc
    OR audit_read_media(eid,true,a) IS DISTINCT FROM doc
    OR audit_read_media('legacy',false,doc) IS DISTINCT FROM doc
    OR audit_pack_media(eid,true,'{"ads":{"images":false}}') IS DISTINCT FROM '{"ads":{"images":false}}'::jsonb
    OR audit_pack_media(eid,true,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Failed audit media round trip';
  END IF;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
