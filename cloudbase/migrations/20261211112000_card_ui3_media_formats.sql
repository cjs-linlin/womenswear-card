-- P3 upload correction: additive MOV MIME compatibility in existing validators.
-- No publication, content, binding, quota, function signature or ACL changes.
BEGIN;
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261211110000' AND name='card_ui3_owner_bridge') THEN RAISE EXCEPTION 'CARD_UI3_MEDIA_BRIDGE_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261211112000' AND (name<>'card_ui3_media_formats' OR schema_contract_version<>2 OR application_table_count<>24)) THEN RAISE EXCEPTION 'CARD_UI3_MEDIA_COLLISION'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION card_app.media_v1_objects(p_objects jsonb,p_kind text,p_type text,p_bytes bigint) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $body$
DECLARE v_ref jsonb; v_part text; v_n numeric;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_shape(p_objects,ARRAY['main','poster'],ARRAY['main']);
  IF p_kind NOT IN ('image','video') OR p_type NOT IN ('image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime')
    OR p_bytes IS NULL OR p_bytes<1 OR p_bytes>(CASE WHEN p_kind='image' THEN 5242880 ELSE 16777216 END)
    OR (p_kind='image' AND p_type IN ('video/mp4','video/quicktime')) OR (p_kind='video' AND p_type NOT IN ('video/mp4','video/quicktime')) THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  FOR v_part,v_ref IN SELECT key,value FROM pg_catalog.jsonb_each(p_objects) LOOP
    PERFORM card_app.identity_v1_shape(v_ref,ARRAY['bucket','objectKey','contentType','bytes','sha256'],ARRAY['bucket','objectKey','contentType','bytes','sha256']);
    IF pg_catalog.jsonb_typeof(v_ref->'bucket') IS DISTINCT FROM 'string' OR (v_ref->>'bucket') !~ '^[a-z0-9][a-z0-9_-]{0,62}$'
      OR pg_catalog.jsonb_typeof(v_ref->'objectKey') IS DISTINCT FROM 'string' OR pg_catalog.length(v_ref->>'objectKey') NOT BETWEEN 1 AND 2048
      OR pg_catalog.jsonb_typeof(v_ref->'contentType') IS DISTINCT FROM 'string'
      OR (v_ref->>'contentType') NOT IN ('image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime')
      OR pg_catalog.jsonb_typeof(v_ref->'sha256') IS DISTINCT FROM 'string' OR (v_ref->>'sha256') !~ '^[0-9a-f]{64}$'
      OR pg_catalog.jsonb_typeof(v_ref->'bytes') IS DISTINCT FROM 'number' THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    v_n:=(v_ref->>'bytes')::numeric;
    IF v_n<1 OR v_n>16777216 OR pg_catalog.trunc(v_n)<>v_n THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    IF v_part='main' AND (v_ref->>'contentType'<>p_type OR v_n<>p_bytes) THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    IF v_part='poster' AND (p_kind<>'video' OR v_n>5242880 OR v_ref->>'contentType' IN ('video/mp4','video/quicktime')) THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  END LOOP;
END $body$;

CREATE OR REPLACE FUNCTION card_app.media_v2_refs(p_objects jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $body$
DECLARE v_ref jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.media_v2_shape(p_objects,ARRAY['main','poster'],ARRAY['main']);
  FOR v_ref IN SELECT value FROM pg_catalog.jsonb_each(p_objects) LOOP
    PERFORM card_app.media_v2_shape(v_ref,ARRAY['bucket','objectKey','contentType','bytes','sha256'],ARRAY['bucket','objectKey','contentType','bytes','sha256']);
    PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(v_ref->'bytes')='number');
    PERFORM card_app.media_v2_check(v_ref->>'bucket'='card-business-private' AND pg_catalog.jsonb_typeof(v_ref->'bucket')='string'
      AND pg_catalog.jsonb_typeof(v_ref->'objectKey')='string' AND ((v_ref->>'objectKey') ~ '^business/v1/merchant/[A-Za-z0-9_-]{1,128}/[A-Za-z0-9_-]{1,128}/(main|poster)$' OR (v_ref->>'objectKey') ~ '^business/v1/platform/[A-Za-z0-9_-]{1,128}/main$')
      AND pg_catalog.jsonb_typeof(v_ref->'contentType')='string' AND v_ref->>'contentType' IN ('image/png','image/jpeg','image/gif','image/webp','video/mp4','video/quicktime')
      AND pg_catalog.jsonb_typeof(v_ref->'bytes')='number' AND pg_catalog.trunc((v_ref->>'bytes')::numeric)=(v_ref->>'bytes')::numeric AND (v_ref->>'bytes')::numeric BETWEEN 1 AND 16777216
      AND pg_catalog.jsonb_typeof(v_ref->'sha256')='string' AND v_ref->>'sha256' ~ '^[0-9a-f]{64}$');
  END LOOP;
  PERFORM card_app.media_v2_check(NOT p_objects ? 'poster' OR p_objects->'main'->>'objectKey'<>p_objects->'poster'->>'objectKey');
END $body$;

DO $version_vectors$
DECLARE v_old_versions jsonb; v_versions jsonb; v_definition text; v_marker text; v_tail text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261211112000') THEN
  SELECT jsonb_agg(version ORDER BY version) INTO v_old_versions FROM card_meta.schema_migrations;
  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
   VALUES('20261211112000','card_ui3_media_formats',2,24);
  SELECT jsonb_agg(version ORDER BY version) INTO v_versions FROM card_meta.schema_migrations;
  SELECT pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_definition;
  v_marker:=quote_literal(v_old_versions::text)||'::jsonb';
  IF strpos(v_definition,v_marker)=0 THEN RAISE EXCEPTION 'CARD_UI3_MEDIA_READINESS_GUARD'; END IF;
  EXECUTE replace(v_definition,v_marker,quote_literal(v_versions::text)||'::jsonb');
  SELECT pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_definition;
  v_marker:='{"version":"20261211110000","name":"card_ui3_owner_bridge","schema_contract_version":2,"application_table_count":24}]';
  v_tail:='{"version":"20261211110000","name":"card_ui3_owner_bridge","schema_contract_version":2,"application_table_count":24},{"version":"20261211112000","name":"card_ui3_media_formats","schema_contract_version":2,"application_table_count":24}]';
  IF strpos(v_definition,v_marker)=0 THEN RAISE EXCEPTION 'CARD_UI3_MEDIA_MANIFEST_GUARD'; END IF;
  EXECUTE replace(v_definition,v_marker,v_tail);
 END IF;
END $version_vectors$;
COMMIT;
