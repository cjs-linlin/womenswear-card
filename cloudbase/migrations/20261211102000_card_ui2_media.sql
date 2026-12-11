-- Object accounting extends the existing stage/commit/reconcile/GC journal.
-- A reservation survives uploader/process failure until the fenced GC has
-- confirmed absence in Storage. Physical object identity is (bucket,key).
BEGIN;
ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_contract_check;
ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_contract_check CHECK(schema_contract_version IN (1,2));
ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_table_count_check;
ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_table_count_check CHECK(application_table_count BETWEEN 21 AND 30);
ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_name_check;
ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_name_check CHECK(name ~ '^[a-z_][a-z_0-9]*$');
ALTER TABLE card_app.merchants ADD COLUMN IF NOT EXISTS media_limit_bytes bigint NOT NULL DEFAULT 524288000 CHECK(media_limit_bytes>=0 AND media_limit_bytes<=9007199254740991);
CREATE TABLE card_app.ui2_media_objects (
  bucket text NOT NULL, object_key text NOT NULL, merchant_id text,
  bytes bigint NOT NULL CHECK(bytes>0 AND bytes<=16777216),
  state text NOT NULL CHECK(state IN ('used','reserved')),
  PRIMARY KEY(bucket,object_key)
);
ALTER TABLE card_app.ui2_media_objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON card_app.ui2_media_objects TO service_role;
CREATE POLICY ui2_media_objects_service ON card_app.ui2_media_objects TO service_role USING(true) WITH CHECK(true);

CREATE FUNCTION card_app.ui2_media_fail(p_code text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_code='quota_exceeded' THEN RAISE EXCEPTION USING ERRCODE='PT413',MESSAGE='CARD_ERROR_V1:{"code":"quota_exceeded","messageKey":"default"}'; END IF;
  RAISE EXCEPTION USING ERRCODE='PT503',MESSAGE='CARD_ERROR_V1:{"code":"media_usage_unavailable","messageKey":"default"}';
END $$;

-- All sources are included, including pre-v2 main/poster/source objects,
-- unexpired or failed stages and untracked Storage objects. source_id is only
-- a reference; the referenced object's own row already contributes once.
CREATE FUNCTION card_app.ui2_media_inventory() RETURNS TABLE(bucket text,object_key text,merchant_id text,bytes bigint,state text,reliable boolean)
LANGUAGE sql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH candidates AS (
    SELECT o.bucket,o.object_key,o.bytes::numeric AS bytes,o.state,0 AS priority,true AS valid FROM card_app.ui2_media_objects o
    UNION ALL
    SELECT p.value->>'bucket',p.value->>'objectKey',CASE WHEN pg_catalog.jsonb_typeof(p.value->'bytes')='number' THEN (p.value->>'bytes')::numeric END,'used',30,true
      FROM card_app.merchant_media m CROSS JOIN LATERAL pg_catalog.jsonb_each(m.objects) p
    UNION ALL
    SELECT p.value->>'bucket',p.value->>'objectKey',CASE WHEN pg_catalog.jsonb_typeof(p.value->'bytes')='number' THEN (p.value->>'bytes')::numeric END,'used',30,true
      FROM card_app.platform_media m CROSS JOIN LATERAL pg_catalog.jsonb_each(m.objects) p
    UNION ALL
    SELECT p.value->>'bucket',p.value->>'objectKey',CASE WHEN pg_catalog.jsonb_typeof(p.value->'bytes')='number' THEN (p.value->>'bytes')::numeric END,
      CASE WHEN r.result->>'state'='committed' THEN 'used' ELSE 'reserved' END,20,true
      FROM card_app.operation_requests r CROSS JOIN LATERAL pg_catalog.jsonb_each(
        CASE WHEN r.result->>'state' IN ('deleting','deleted') THEN COALESCE(r.result->'remaining','{}'::jsonb) ELSE r.result->'manifest'->'objects' END) p
      WHERE r.operation IN ('card_media_v2_stage','card_media_v2_orphan') AND r.scope LIKE 'runtime:media:v2:%'
    UNION ALL
    SELECT s.bucket_id,s.name,CASE WHEN pg_catalog.jsonb_typeof(s.metadata->'size')='number' THEN (s.metadata->>'size')::numeric END,'used',10,
      pg_catalog.jsonb_typeof(s.metadata->'size')='number'
      FROM storage.objects s WHERE s.bucket_id='card-business-private' AND s.name LIKE 'business/v1/%'
  ), grouped AS (
    SELECT c.bucket,c.object_key,MAX(c.bytes) AS bytes,
      (pg_catalog.array_agg(c.state ORDER BY c.priority DESC))[1] AS state,
      pg_catalog.bool_and(COALESCE(c.valid,false) AND c.bytes BETWEEN 1 AND 16777216 AND pg_catalog.trunc(c.bytes)=c.bytes)
        AND MIN(c.bytes)=MAX(c.bytes) AS reliable
      FROM candidates c GROUP BY c.bucket,c.object_key
  ) SELECT g.bucket,g.object_key,
    CASE WHEN g.object_key ~ '^business/v1/merchant/[A-Za-z0-9_-]{1,128}/[A-Za-z0-9_-]{1,128}/(main|poster)$' THEN pg_catalog.split_part(g.object_key,'/',4) END,
    CASE WHEN g.bytes BETWEEN 1 AND 16777216 AND pg_catalog.trunc(g.bytes)=g.bytes THEN g.bytes::bigint ELSE 0 END,g.state,
    COALESCE(g.reliable,false) AND g.bucket='card-business-private' AND g.object_key ~ '^business/v1/(merchant/[A-Za-z0-9_-]{1,128}|platform)/[A-Za-z0-9_-]{1,128}/(main|poster)$'
    FROM grouped g
$$;

CREATE FUNCTION card_app.ui2_media_usage(p_merchant_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_limit bigint; v_used bigint; v_reserved bigint; v_reliable boolean;
BEGIN
  PERFORM card_app.assert_service_role();
  SELECT media_limit_bytes INTO v_limit FROM card_app.merchants WHERE id=p_merchant_id;
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_not_found','merchant_missing'); END IF;
  SELECT COALESCE(SUM(i.bytes) FILTER(WHERE i.state='used'),0),COALESCE(SUM(i.bytes) FILTER(WHERE i.state='reserved'),0),COALESCE(pg_catalog.bool_and(i.reliable),true)
    INTO v_used,v_reserved,v_reliable FROM card_app.ui2_media_inventory() i
    WHERE i.merchant_id=p_merchant_id OR i.merchant_id IS NULL AND i.object_key LIKE 'business/v1/merchant/'||p_merchant_id||'/%';
  RETURN pg_catalog.jsonb_build_object('usedBytes',v_used,'reservedBytes',v_reserved,'limitBytes',v_limit,'availableBytes',GREATEST(0,v_limit-v_used-v_reserved),'reliable',v_reliable);
END $$;

CREATE FUNCTION card_app.ui2_media_set_limit(p_merchant_id text,p_limit_bytes bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  PERFORM card_app.media_v2_check(p_limit_bytes BETWEEN 1 AND 9007199254740991);
  UPDATE card_app.merchants SET data_version=data_version+CASE WHEN media_limit_bytes<>p_limit_bytes THEN 1 ELSE 0 END,media_limit_bytes=p_limit_bytes WHERE id=p_merchant_id;
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_not_found','merchant_missing'); END IF;
  RETURN card_app.ui2_media_usage(p_merchant_id);
END $$;

CREATE FUNCTION card_app.ui2_media_account() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_manifest jsonb; v_ref jsonb; v_key text; v_merchant text; v_usage jsonb; v_extra bigint; v_total bigint; v_remaining jsonb;
BEGIN
  IF NEW.operation NOT IN ('card_media_v2_stage','card_media_v2_orphan') OR NEW.scope NOT LIKE 'runtime:media:v2:%' THEN RETURN NEW; END IF;
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  v_manifest:=NEW.result->'manifest';
  IF TG_OP='INSERT' THEN
    v_merchant:=CASE WHEN v_manifest->>'kind'='owner' THEN v_manifest->>'merchantId' ELSE NULL END;
    IF NEW.operation='card_media_v2_stage' AND v_merchant IS NOT NULL THEN
      v_usage:=card_app.ui2_media_usage(v_merchant);
      IF NOT (v_usage->>'reliable')::boolean THEN PERFORM card_app.ui2_media_fail('media_usage_unavailable'); END IF;
      SELECT COALESCE(SUM((p.value->>'bytes')::bigint),0) INTO v_extra FROM pg_catalog.jsonb_each(v_manifest->'objects') p
        WHERE NOT EXISTS(SELECT 1 FROM card_app.ui2_media_inventory() i WHERE i.bucket=p.value->>'bucket' AND i.object_key=p.value->>'objectKey');
      IF (v_usage->>'usedBytes')::bigint+(v_usage->>'reservedBytes')::bigint+v_extra>(v_usage->>'limitBytes')::bigint THEN PERFORM card_app.ui2_media_fail('quota_exceeded'); END IF;
    END IF;
    -- Capture the authoritative baseline before reserving the new manifest.
    INSERT INTO card_app.ui2_media_objects(bucket,object_key,merchant_id,bytes,state)
      SELECT i.bucket,i.object_key,i.merchant_id,i.bytes,i.state FROM card_app.ui2_media_inventory() i WHERE i.reliable
      ON CONFLICT(bucket,object_key) DO UPDATE SET state=EXCLUDED.state;
    FOR v_ref IN SELECT value FROM pg_catalog.jsonb_each(v_manifest->'objects') LOOP
      v_key:=v_ref->>'objectKey';
      INSERT INTO card_app.ui2_media_objects(bucket,object_key,merchant_id,bytes,state)
        VALUES(v_ref->>'bucket',v_key,CASE WHEN v_key LIKE 'business/v1/merchant/%' THEN pg_catalog.split_part(v_key,'/',4) END,(v_ref->>'bytes')::bigint,'reserved')
        ON CONFLICT(bucket,object_key) DO NOTHING;
    END LOOP;
  ELSIF NEW.result->>'state'='committed' THEN
    UPDATE card_app.ui2_media_objects o SET state='used' WHERE EXISTS(SELECT 1 FROM pg_catalog.jsonb_each(v_manifest->'objects') p WHERE p.value->>'bucket'=o.bucket AND p.value->>'objectKey'=o.object_key);
  ELSIF NEW.result->>'state' IN ('deleting','deleted') THEN
    v_remaining:=COALESCE(NEW.result->'remaining',v_manifest->'objects');
    FOR v_ref IN SELECT value FROM pg_catalog.jsonb_each(COALESCE(OLD.result->'remaining',v_manifest->'objects')) LOOP
      IF NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_each(v_remaining) p WHERE p.value=v_ref)
        AND NOT EXISTS(SELECT 1 FROM storage.objects s WHERE s.bucket_id=v_ref->>'bucket' AND s.name=v_ref->>'objectKey')
      THEN DELETE FROM card_app.ui2_media_objects WHERE bucket=v_ref->>'bucket' AND object_key=v_ref->>'objectKey'; END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ui2_media_reserve BEFORE INSERT ON card_app.operation_requests FOR EACH ROW EXECUTE FUNCTION card_app.ui2_media_account();
CREATE TRIGGER ui2_media_transition AFTER UPDATE OF result ON card_app.operation_requests FOR EACH ROW EXECUTE FUNCTION card_app.ui2_media_account();

-- Explicit persistent administrator identity is allowed for the approved
-- merchant content workflow. Public/service actors are never impersonated.
CREATE OR REPLACE FUNCTION card_app.media_v1_owner(p_context jsonb,p_merchant_id text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_owner jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_context->'actor'->>'kind'='admin' THEN
    PERFORM card_app.identity_v1_admin(p_context);
    PERFORM card_app.identity_v1_merchant(p_merchant_id,card_app.identity_v1_context(p_context),true);
  ELSE
    v_owner:=card_app.identity_v1_owner(p_context,true);
    IF p_merchant_id IS NULL OR v_owner->'merchant'->>'id' IS DISTINCT FROM p_merchant_id THEN
      PERFORM card_app.raise_business_error('merchant_not_found','default');
    END IF;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION card_app.media_v2_principal(p_context jsonb,p_manifest jsonb,p_service boolean) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_owner jsonb;
BEGIN
  PERFORM card_app.assert_service_role(); PERFORM card_app.identity_v1_context(p_context);
  IF p_service AND p_context->'actor'->>'kind'='service' THEN PERFORM card_app.identity_v1_service(p_context); RETURN 'service'; END IF;
  IF p_manifest->>'kind'='owner' THEN
    PERFORM card_app.media_v1_owner(p_context,p_manifest->>'merchantId');
    IF p_context->'actor'->>'kind'='admin' THEN RETURN card_app.media_v2_hash(pg_catalog.jsonb_build_array('admin',p_context->'actor'->>'epoch')); END IF;
    v_owner:=card_app.identity_v1_owner(p_context,true);
    RETURN card_app.media_v2_hash(pg_catalog.jsonb_build_array(v_owner->>'appId',v_owner->>'openId'));
  ELSIF p_manifest->>'kind'='platform' THEN
    PERFORM card_app.identity_v1_admin(p_context);
    RETURN card_app.media_v2_hash(pg_catalog.jsonb_build_array('admin',p_context->'actor'->>'epoch'));
  END IF;
  PERFORM card_app.media_v2_check(false); RETURN NULL;
END $$;

CREATE FUNCTION card_app.ui2_media_read(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
  PERFORM card_app.media_v2_check(p_operation='media_usage' AND p_input='{}'::jsonb);
  RETURN card_app.ui2_media_usage(p_merchant_id);
END $$;
CREATE FUNCTION card_app.ui2_media_command(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role(); PERFORM card_app.media_v2_check(false); RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION card_app.ui2_media_fail(text),card_app.ui2_media_inventory(),card_app.ui2_media_usage(text),card_app.ui2_media_set_limit(text,bigint),card_app.ui2_media_account(),card_app.ui2_media_read(jsonb,text,text,jsonb),card_app.ui2_media_command(jsonb,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.ui2_media_fail(text),card_app.ui2_media_inventory(),card_app.ui2_media_usage(text),card_app.ui2_media_set_limit(text,bigint),card_app.ui2_media_account(),card_app.ui2_media_read(jsonb,text,text,jsonb),card_app.ui2_media_command(jsonb,text,text,jsonb) TO service_role;
-- Seed every reliable pre-existing physical object. Invalid metadata stays in
-- the inventory as unreliable and blocks new merchant uploads until repaired.
INSERT INTO card_app.ui2_media_objects(bucket,object_key,merchant_id,bytes,state)
  SELECT i.bucket,i.object_key,i.merchant_id,i.bytes,i.state FROM card_app.ui2_media_inventory() i WHERE i.reliable;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261211102000','card_ui2_media',2,22);
COMMIT;
