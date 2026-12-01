-- Immutable private-media manifests and deletion fences; no new application tables.
-- Node verifies full bytes/SHA. SQL corroborates Storage size/MIME and commits
-- the business metadata and journal result under the existing business lock.
DO $card_media_runtime$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201090000' AND name='card_publication_runtime' AND application_table_count=21) THEN RAISE EXCEPTION 'CARD_MEDIA_RUNTIME_PUBLICATION_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201091000' OR name='card_media_runtime') OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','public') AND p.proname ~ '^(media_v2_|card_media_v2_)') THEN RAISE EXCEPTION 'CARD_MEDIA_RUNTIME_COLLISION'; END IF;

  EXECUTE $media_runtime_ddl_0$
    CREATE FUNCTION card_app.media_v2_check(p_condition boolean) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_0$
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_condition IS DISTINCT FROM true THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
END
    $media_runtime_body_0$;
  $media_runtime_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.media_v2_check(boolean) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_check(boolean) TO service_role;

  EXECUTE $media_runtime_ddl_1$
    CREATE FUNCTION card_app.media_v2_shape(p_value jsonb,p_allowed text[],p_required text[]) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_1$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_value)='object');
  PERFORM card_app.media_v2_check(NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE NOT k=ANY(p_allowed)) AND p_value ?& p_required);
END
    $media_runtime_body_1$;
  $media_runtime_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.media_v2_shape(jsonb,text[],text[]) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_shape(jsonb,text[],text[]) TO service_role;

  EXECUTE $media_runtime_ddl_2$
    CREATE FUNCTION card_app.media_v2_json(p_value jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_2$
DECLARE v_kind text; v_result text;
BEGIN
  PERFORM card_app.assert_service_role();
  v_kind:=pg_catalog.jsonb_typeof(p_value);
  IF v_kind='object' THEN
    SELECT '{'||COALESCE(pg_catalog.string_agg(pg_catalog.to_jsonb(key)::text||':'||card_app.media_v2_json(value),',' ORDER BY key COLLATE "C"),'')||'}' INTO v_result FROM pg_catalog.jsonb_each(p_value);
  ELSIF v_kind='array' THEN
    SELECT '['||COALESCE(pg_catalog.string_agg(card_app.media_v2_json(value),',' ORDER BY ordinal),'')||']' INTO v_result FROM pg_catalog.jsonb_array_elements(p_value) WITH ORDINALITY e(value,ordinal);
  ELSIF v_kind='number' THEN
    PERFORM card_app.media_v2_check(pg_catalog.trunc((p_value::text)::numeric)=(p_value::text)::numeric AND pg_catalog.abs((p_value::text)::numeric)<=9007199254740991);
    v_result:=((p_value::text)::numeric)::bigint::text;
  ELSIF v_kind IN ('string','boolean','null') THEN v_result:=p_value::text;
  ELSE PERFORM card_app.media_v2_check(false);
  END IF;
  RETURN v_result;
END
    $media_runtime_body_2$;
  $media_runtime_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.media_v2_json(jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_json(jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_3$
    CREATE FUNCTION card_app.media_v2_hash(p_value jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_3$
BEGIN
  PERFORM card_app.assert_service_role();
  RETURN pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(card_app.media_v2_json(p_value),'UTF8')),'hex');
END
    $media_runtime_body_3$;
  $media_runtime_ddl_3$;
  REVOKE ALL ON FUNCTION card_app.media_v2_hash(jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_hash(jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_4$
    CREATE FUNCTION card_app.media_v2_fail(p_code text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_4$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.media_v2_check(p_code IN ('runtime_operation_expired','runtime_operation_sealed'));
  RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='CARD_ERROR_V1:'||pg_catalog.jsonb_build_object('code',p_code,'messageKey','default')::text;
END
    $media_runtime_body_4$;
  $media_runtime_ddl_4$;
  REVOKE ALL ON FUNCTION card_app.media_v2_fail(text) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_fail(text) TO service_role;

  EXECUTE $media_runtime_ddl_5$
    CREATE FUNCTION card_app.media_v2_refs(p_objects jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_5$
DECLARE v_ref jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.media_v2_shape(p_objects,ARRAY['main','poster'],ARRAY['main']);
  FOR v_ref IN SELECT value FROM pg_catalog.jsonb_each(p_objects) LOOP
    PERFORM card_app.media_v2_shape(v_ref,ARRAY['bucket','objectKey','contentType','bytes','sha256'],ARRAY['bucket','objectKey','contentType','bytes','sha256']);
    PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(v_ref->'bytes')='number');
    PERFORM card_app.media_v2_check(v_ref->>'bucket'='card-business-private' AND pg_catalog.jsonb_typeof(v_ref->'bucket')='string'
      AND pg_catalog.jsonb_typeof(v_ref->'objectKey')='string' AND ((v_ref->>'objectKey') ~ '^business/v1/merchant/[A-Za-z0-9_-]{1,128}/[A-Za-z0-9_-]{1,128}/(main|poster)$' OR (v_ref->>'objectKey') ~ '^business/v1/platform/[A-Za-z0-9_-]{1,128}/main$')
      AND pg_catalog.jsonb_typeof(v_ref->'contentType')='string' AND v_ref->>'contentType' IN ('image/png','image/jpeg','image/gif','image/webp','video/mp4')
      AND pg_catalog.jsonb_typeof(v_ref->'bytes')='number' AND pg_catalog.trunc((v_ref->>'bytes')::numeric)=(v_ref->>'bytes')::numeric AND (v_ref->>'bytes')::numeric BETWEEN 1 AND 16777216
      AND pg_catalog.jsonb_typeof(v_ref->'sha256')='string' AND v_ref->>'sha256' ~ '^[0-9a-f]{64}$');
  END LOOP;
  PERFORM card_app.media_v2_check(NOT p_objects ? 'poster' OR p_objects->'main'->>'objectKey'<>p_objects->'poster'->>'objectKey');
END
    $media_runtime_body_5$;
  $media_runtime_ddl_5$;
  REVOKE ALL ON FUNCTION card_app.media_v2_refs(jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_refs(jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_6$
    CREATE FUNCTION card_app.media_v2_handle(p_args jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_6$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'issuedAtMs')='number');
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'operationId')='string' AND p_args->>'operationId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND pg_catalog.jsonb_typeof(p_args->'issuedAtMs')='number' AND (p_args->>'issuedAtMs')::numeric BETWEEN 0 AND 8640000000000000 AND pg_catalog.trunc((p_args->>'issuedAtMs')::numeric)=(p_args->>'issuedAtMs')::numeric
    AND pg_catalog.jsonb_typeof(p_args->'stageHash')='string' AND p_args->>'stageHash' ~ '^[0-9a-f]{64}$');
END
    $media_runtime_body_6$;
  $media_runtime_ddl_6$;
  REVOKE ALL ON FUNCTION card_app.media_v2_handle(jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_handle(jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_7$
    CREATE FUNCTION card_app.media_v2_principal(p_context jsonb,p_manifest jsonb,p_service boolean) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_7$
DECLARE v_owner jsonb; v_principal text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_context(p_context);
  IF p_service AND p_context->'actor'->>'kind'='service' THEN PERFORM card_app.identity_v1_service(p_context); RETURN 'service'; END IF;
  IF p_manifest->>'kind'='owner' THEN
    PERFORM card_app.media_v1_owner(p_context,p_manifest->>'merchantId');
    v_owner:=card_app.identity_v1_owner(p_context,true);
    v_principal:=card_app.media_v2_hash(pg_catalog.jsonb_build_array(v_owner->>'appId',v_owner->>'openId'));
  ELSIF p_manifest->>'kind'='platform' THEN
    PERFORM card_app.identity_v1_admin(p_context);
    v_principal:=card_app.media_v2_hash(pg_catalog.jsonb_build_array('admin',p_context->'actor'->>'epoch'));
  ELSE PERFORM card_app.media_v2_check(false);
  END IF;
  RETURN v_principal;
END
    $media_runtime_body_7$;
  $media_runtime_ddl_7$;
  REVOKE ALL ON FUNCTION card_app.media_v2_principal(jsonb,jsonb,boolean) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_principal(jsonb,jsonb,boolean) TO service_role;

  EXECUTE $media_runtime_ddl_8$
    CREATE FUNCTION card_app.media_v2_result(p_row jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_8$
BEGIN
  PERFORM card_app.assert_service_role();
  RETURN pg_catalog.jsonb_build_object('state',p_row->'state','operationId',p_row->'manifest'->'operationId','issuedAtMs',p_row->'manifest'->'issuedAtMs',
    'stageHash',p_row->'stageHash','leaseUntilMs',p_row->'leaseUntilMs','mediaId',p_row->'manifest'->'mediaId','objects',p_row->'manifest'->'objects')
    || CASE WHEN p_row->>'state'='committed' THEN pg_catalog.jsonb_build_object('result',p_row->'result') ELSE '{}'::jsonb END;
END
    $media_runtime_body_8$;
  $media_runtime_ddl_8$;
  REVOKE ALL ON FUNCTION card_app.media_v2_result(jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_result(jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_9$
    CREATE FUNCTION card_app.media_v2_referenced(p_objects jsonb,p_media_id text) RETURNS boolean
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_9$
DECLARE v_ref jsonb; v_count bigint;
BEGIN
  PERFORM card_app.assert_service_role();
  -- Matching any metadata retains the whole manifest, even when a different
  -- hash is declared. A contradictory reference is quarantined, never deleted.
  FOR v_ref IN SELECT value FROM pg_catalog.jsonb_each(p_objects) LOOP
    SELECT pg_catalog.count(*) INTO v_count FROM (
      SELECT objects FROM card_app.merchant_media UNION ALL SELECT objects FROM card_app.platform_media
    ) m CROSS JOIN LATERAL pg_catalog.jsonb_each(m.objects) part
    WHERE part.value->>'bucket'=v_ref->>'bucket' AND part.value->>'objectKey'=v_ref->>'objectKey';
    IF v_count>0 THEN RETURN true; END IF;
  END LOOP;
  IF p_media_id IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM card_app.merchant_media WHERE id=p_media_id OR source_id=p_media_id)
      OR EXISTS(SELECT 1 FROM card_app.platform_media WHERE id=p_media_id)
      OR EXISTS(SELECT 1 FROM card_app.system_settings WHERE qr_asset_id=p_media_id)
      OR EXISTS(SELECT 1 FROM card_app.catalog_products WHERE media_ids @> pg_catalog.jsonb_build_array(p_media_id))
      OR EXISTS(SELECT 1 FROM card_app.merchants m WHERE pg_catalog.jsonb_path_exists(m.profile,'$.** ? (@ == $id)',pg_catalog.jsonb_build_object('id',p_media_id)) OR pg_catalog.jsonb_path_exists(COALESCE(m.contact,'{}'::jsonb),'$.** ? (@ == $id)',pg_catalog.jsonb_build_object('id',p_media_id)))
      OR EXISTS(SELECT 1 FROM card_app.card_publications p WHERE pg_catalog.jsonb_path_exists(p.snapshot,'$.** ? (@ == $id)',pg_catalog.jsonb_build_object('id',p_media_id)) OR pg_catalog.jsonb_path_exists(p.private_snapshot,'$.** ? (@ == $id)',pg_catalog.jsonb_build_object('id',p_media_id))) THEN RETURN true; END IF;
  END IF;
  RETURN false;
END
    $media_runtime_body_9$;
  $media_runtime_ddl_9$;
  REVOKE ALL ON FUNCTION card_app.media_v2_referenced(jsonb,text) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_referenced(jsonb,text) TO service_role;

  EXECUTE $media_runtime_ddl_10$
    CREATE FUNCTION card_app.media_v2_inspect(p_context jsonb,p_selector jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_10$
DECLARE v_ref jsonb; v_stage jsonb; v_id text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_service(p_context);
  PERFORM card_app.media_v2_shape(p_selector,ARRAY['bucket','objectKey'],ARRAY['bucket','objectKey']);
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_selector->'bucket')='string' AND p_selector->>'bucket'='card-business-private'
    AND pg_catalog.jsonb_typeof(p_selector->'objectKey')='string' AND ((p_selector->>'objectKey') ~ '^business/v1/merchant/[A-Za-z0-9_-]{1,128}/[A-Za-z0-9_-]{1,128}/(main|poster)$' OR (p_selector->>'objectKey') ~ '^business/v1/platform/[A-Za-z0-9_-]{1,128}/main$'));
  v_id:=pg_catalog.split_part(p_selector->>'objectKey','/',CASE WHEN p_selector->>'objectKey' LIKE 'business/v1/merchant/%' THEN 5 ELSE 4 END);
  -- Stable media IDs are the normal indexed retention path. Reserve the full
  -- contradictory/dangling-reference quarantine scan for unknown IDs only.
  IF EXISTS(SELECT 1 FROM card_app.merchant_media WHERE id=v_id) OR EXISTS(SELECT 1 FROM card_app.platform_media WHERE id=v_id) THEN
    RETURN pg_catalog.jsonb_build_object('state','retained','ref',NULL,'handle',NULL);
  END IF;
  -- This helper only asks whether bucket/key or its media ID is referenced.
  -- It neither declares nor fabricates a complete ref/SHA for an unknown key.
  IF card_app.media_v2_referenced(pg_catalog.jsonb_build_object('main',p_selector),v_id) THEN
    RETURN pg_catalog.jsonb_build_object('state','retained','ref',NULL,'handle',NULL);
  END IF;
  SELECT r.result,part.value INTO v_stage,v_ref FROM card_app.operation_requests r
    CROSS JOIN LATERAL pg_catalog.jsonb_each(r.result->'manifest'->'objects') part
    WHERE r.operation IN ('card_media_v2_stage','card_media_v2_orphan') AND r.scope LIKE 'runtime:media:v2:%'
      AND part.value->>'bucket'=p_selector->>'bucket' AND part.value->>'objectKey'=p_selector->>'objectKey'
    ORDER BY r.created_at,r.request_id COLLATE "C" LIMIT 1;
  IF v_stage IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('state','staged','ref',v_ref,'handle',pg_catalog.jsonb_build_object('operationId',v_stage->'manifest'->'operationId','issuedAtMs',v_stage->'manifest'->'issuedAtMs','stageHash',v_stage->'stageHash'));
  END IF;
  RETURN pg_catalog.jsonb_build_object('state','untracked','ref',NULL,'handle',NULL);
END
    $media_runtime_body_10$;
  $media_runtime_ddl_10$;
  REVOKE ALL ON FUNCTION card_app.media_v2_inspect(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_inspect(jsonb,jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_11$
    CREATE FUNCTION card_app.media_v2_scan_state(p_value jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_11$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.media_v2_shape(p_value,ARRAY['cursor','afterKey','version'],ARRAY['cursor','afterKey','version']);
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_value->'version')='number');
  PERFORM card_app.media_v2_check((p_value->>'version')::numeric BETWEEN 0 AND 9007199254740990 AND pg_catalog.trunc((p_value->>'version')::numeric)=(p_value->>'version')::numeric
    AND (p_value->'cursor'='null'::jsonb OR pg_catalog.jsonb_typeof(p_value->'cursor')='string' AND pg_catalog.octet_length(p_value->>'cursor') BETWEEN 1 AND 8192 AND (p_value->>'cursor') !~ '[[:cntrl:]]' AND (p_value->>'cursor') !~* '^https?:')
    AND (p_value->'afterKey'='null'::jsonb OR pg_catalog.jsonb_typeof(p_value->'afterKey')='string' AND ((p_value->>'afterKey') ~ '^business/v1/merchant/[A-Za-z0-9_-]{1,128}/[A-Za-z0-9_-]{1,128}/(main|poster)$' OR (p_value->>'afterKey') ~ '^business/v1/platform/[A-Za-z0-9_-]{1,128}/main$')));
END
    $media_runtime_body_11$;
  $media_runtime_ddl_11$;
  REVOKE ALL ON FUNCTION card_app.media_v2_scan_state(jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_scan_state(jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_12$
    CREATE FUNCTION public.card_media_v2_stage(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_12$
DECLARE v_now timestamptz; v_ms bigint; v_issued bigint; v_scope text; v_hash text; v_principal text; v_row card_app.operation_requests%ROWTYPE; v_ref jsonb; v_part text; v_manifest jsonb; v_expected text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context); v_ms:=card_app.identity_v1_ms(v_now);
  PERFORM card_app.media_v2_shape(p_args,ARRAY['operationId','issuedAtMs','kind','merchantId','mediaId','mediaKind','contentType','bytes','sourceMediaId','objects'],ARRAY['operationId','issuedAtMs','kind','merchantId','mediaId','mediaKind','contentType','bytes','sourceMediaId','objects']);
  PERFORM card_app.media_v2_handle(p_args||pg_catalog.jsonb_build_object('stageHash',pg_catalog.repeat('0',64)));
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'kind')='string' AND p_args->>'kind' IN ('owner','platform')
    AND pg_catalog.jsonb_typeof(p_args->'mediaId')='string' AND p_args->>'mediaId' ~ '^[A-Za-z0-9_-]{1,128}$'
    AND (p_args->'sourceMediaId'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'sourceMediaId')='string' AND p_args->>'sourceMediaId' ~ '^[A-Za-z0-9_-]{1,128}$'));
  IF p_args->>'kind'='owner' THEN
    PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'merchantId')='string' AND p_args->>'merchantId' ~ '^[A-Za-z0-9_-]{1,128}$');
  ELSE PERFORM card_app.media_v2_check(p_args->'merchantId'='null'::jsonb AND p_args->'sourceMediaId'='null'::jsonb AND p_args->>'mediaKind'='image' AND NOT (p_args->'objects' ? 'poster'));
  END IF;
  v_principal:=card_app.media_v2_principal(p_context,p_args,false);
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'bytes')='number' AND pg_catalog.jsonb_typeof(p_args->'mediaKind')='string' AND pg_catalog.jsonb_typeof(p_args->'contentType')='string');
  PERFORM card_app.media_v2_check((p_args->>'bytes')::numeric BETWEEN 1 AND 16777216 AND pg_catalog.trunc((p_args->>'bytes')::numeric)=(p_args->>'bytes')::numeric);
  PERFORM card_app.media_v2_refs(p_args->'objects');
  PERFORM card_app.media_v1_objects(p_args->'objects',p_args->>'mediaKind',p_args->>'contentType',(p_args->>'bytes')::bigint);
  FOR v_part,v_ref IN SELECT key,value FROM pg_catalog.jsonb_each(p_args->'objects') LOOP
    v_expected:='business/v1/'||CASE WHEN p_args->>'kind'='owner' THEN 'merchant/'||(p_args->>'merchantId') ELSE 'platform' END||'/'||(p_args->>'mediaId')||'/'||v_part;
    PERFORM card_app.media_v2_check(v_ref->>'objectKey'=v_expected);
    IF EXISTS(SELECT 1 FROM card_app.operation_requests WHERE scope='runtime:media:v2:object' AND operation='card_media_v2_fence' AND request_id=card_app.media_v2_hash(pg_catalog.jsonb_build_array(v_ref->>'bucket',v_ref->>'objectKey'))) THEN PERFORM card_app.media_v2_fail('runtime_operation_sealed'); END IF;
  END LOOP;
  v_issued:=(p_args->>'issuedAtMs')::bigint; v_hash:=card_app.media_v2_hash(p_args);
  v_scope:='runtime:media:v2:'||(p_args->>'kind')||':'||COALESCE(p_args->>'merchantId','platform');
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_media_v2_stage' AND scope LIKE 'runtime:media:v2:%' AND request_id=p_args->>'operationId';
  IF FOUND THEN
    IF v_row.scope<>v_scope OR v_row.request_hash<>v_hash OR v_row.result->>'principal'<>v_principal THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
    RETURN card_app.media_v2_result(v_row.result);
  END IF;
  IF pg_catalog.abs(v_ms-v_issued)>300000 THEN PERFORM card_app.media_v2_fail('runtime_operation_expired'); END IF;
  v_manifest:=pg_catalog.jsonb_build_object('state','uploading','manifest',p_args,'principal',v_principal,'stageHash',v_hash,'leaseUntilMs',v_ms+900000);
  INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at) VALUES(v_scope,'card_media_v2_stage',p_args->>'operationId',v_hash,v_manifest,v_now,card_app.identity_v1_time(pg_catalog.to_jsonb(v_issued+172800000)));
  RETURN card_app.media_v2_result(v_manifest);
END
    $media_runtime_body_12$;
  $media_runtime_ddl_12$;
  REVOKE ALL ON FUNCTION public.card_media_v2_stage(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v2_stage(jsonb,jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_13$
    CREATE FUNCTION public.card_media_v2_reconcile(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_13$
DECLARE v_row jsonb; v_principal text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.media_v2_shape(p_args,ARRAY['operationId','issuedAtMs','stageHash'],ARRAY['operationId','issuedAtMs','stageHash']);
  PERFORM card_app.media_v2_handle(p_args);
  SELECT result INTO v_row FROM card_app.operation_requests WHERE operation='card_media_v2_stage' AND scope LIKE 'runtime:media:v2:%' AND request_id=p_args->>'operationId';
  IF v_row IS NULL THEN PERFORM card_app.raise_business_error('media_not_found','media_missing'); END IF;
  v_principal:=card_app.media_v2_principal(p_context,v_row->'manifest',true);
  IF v_row->>'stageHash'<>p_args->>'stageHash' OR v_row->'manifest'->'issuedAtMs'<>p_args->'issuedAtMs' OR (v_principal<>'service' AND v_principal<>v_row->>'principal') THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
  RETURN card_app.media_v2_result(v_row);
END
    $media_runtime_body_13$;
  $media_runtime_ddl_13$;
  REVOKE ALL ON FUNCTION public.card_media_v2_reconcile(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v2_reconcile(jsonb,jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_14$
    CREATE FUNCTION public.card_media_v2_commit(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_14$
DECLARE v_now timestamptz; v_ms bigint; v_row card_app.operation_requests%ROWTYPE; v_data jsonb; v_manifest jsonb; v_ref jsonb; v_part text; v_principal text; v_source text; v_old text; v_kind text; v_result jsonb; v_storage jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context); v_ms:=card_app.identity_v1_ms(v_now);
  PERFORM card_app.media_v2_shape(p_args,ARRAY['operationId','issuedAtMs','stageHash'],ARRAY['operationId','issuedAtMs','stageHash']); PERFORM card_app.media_v2_handle(p_args);
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_media_v2_stage' AND scope LIKE 'runtime:media:v2:%' AND request_id=p_args->>'operationId';
  IF NOT FOUND THEN PERFORM card_app.media_v2_fail('runtime_operation_sealed'); END IF;
  v_data:=v_row.result; v_manifest:=v_data->'manifest'; v_principal:=card_app.media_v2_principal(p_context,v_manifest,false);
  IF v_data->>'stageHash'<>p_args->>'stageHash' OR v_manifest->'issuedAtMs'<>p_args->'issuedAtMs' OR v_principal<>v_data->>'principal' THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
  IF v_ms-(p_args->>'issuedAtMs')::bigint>86400000 OR v_ms<(p_args->>'issuedAtMs')::bigint-300000 THEN PERFORM card_app.media_v2_fail('runtime_operation_expired'); END IF;
  IF v_data->>'state'='committed' THEN RETURN v_data->'result'; END IF;
  IF v_data->>'state'<>'uploading' THEN PERFORM card_app.media_v2_fail('runtime_operation_sealed'); END IF;
  IF v_ms>(v_data->>'leaseUntilMs')::bigint THEN PERFORM card_app.media_v2_fail('runtime_operation_expired'); END IF;
  FOR v_part,v_ref IN SELECT key,value FROM pg_catalog.jsonb_each(v_manifest->'objects') LOOP
    IF EXISTS(SELECT 1 FROM card_app.operation_requests WHERE scope='runtime:media:v2:object' AND operation='card_media_v2_fence' AND request_id=card_app.media_v2_hash(pg_catalog.jsonb_build_array(v_ref->>'bucket',v_ref->>'objectKey'))) THEN PERFORM card_app.media_v2_fail('runtime_operation_sealed'); END IF;
    SELECT metadata INTO v_storage FROM storage.objects WHERE bucket_id=v_ref->>'bucket' AND name=v_ref->>'objectKey';
    -- Storage metadata corroborates existence/length/MIME only. Full SHA was
    -- checked in Node before dispatch; no claim that SQL inspected the bytes.
    IF v_storage IS NULL OR pg_catalog.jsonb_typeof(v_storage->'size') IS DISTINCT FROM 'number' OR v_storage->'size'<>v_ref->'bytes' OR v_storage->>'mimetype' IS DISTINCT FROM v_ref->>'contentType' THEN PERFORM card_app.business_v1_raise_error('blob_store_unavailable','default'); END IF;
  END LOOP;
  IF v_manifest->>'kind'='owner' THEN
    IF v_manifest->'sourceMediaId'<>'null'::jsonb THEN
      SELECT kind,source_id INTO v_kind,v_old FROM card_app.merchant_media WHERE id=v_manifest->>'sourceMediaId' AND merchant_id=v_manifest->>'merchantId';
      IF NOT FOUND OR v_kind<>'image' OR v_manifest->>'mediaKind'<>'image' THEN PERFORM card_app.raise_business_error('invalid_input','source_image_missing'); END IF;
      v_source:=COALESCE(v_old,v_manifest->>'sourceMediaId');
    END IF;
    INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,source_id,objects) VALUES(v_manifest->>'mediaId',v_manifest->>'merchantId',v_manifest->>'mediaKind',v_manifest->>'contentType',(v_manifest->>'bytes')::bigint,v_source,v_manifest->'objects');
    UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_manifest->>'merchantId';
    v_result:=card_app.media_v1_asset(v_manifest->>'mediaId');
  ELSE
    INSERT INTO card_app.platform_media(id,kind,content_type,bytes,objects) VALUES(v_manifest->>'mediaId','image',v_manifest->>'contentType',(v_manifest->>'bytes')::bigint,v_manifest->'objects');
    v_result:=pg_catalog.jsonb_build_object('id',v_manifest->>'mediaId','kind','image','contentType',v_manifest->'contentType','bytes',v_manifest->'bytes','previewUrl','/api/admin/platform-contact/media/'||(v_manifest->>'mediaId'));
  END IF;
  UPDATE card_app.operation_requests SET result=v_data||pg_catalog.jsonb_build_object('state','committed','result',v_result) WHERE scope=v_row.scope AND operation=v_row.operation AND request_id=v_row.request_id;
  RETURN v_result;
END
    $media_runtime_body_14$;
  $media_runtime_ddl_14$;
  REVOKE ALL ON FUNCTION public.card_media_v2_commit(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v2_commit(jsonb,jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_15$
    CREATE FUNCTION public.card_media_v2_gc_page(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_15$
DECLARE v_items jsonb; v_count integer; v_last text; v_scan jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_service(p_context);
  PERFORM card_app.media_v2_shape(p_args,ARRAY['after','limit'],ARRAY['after','limit']);
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'limit')='number');
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'limit')='number' AND (p_args->>'limit')::numeric BETWEEN 1 AND 100 AND pg_catalog.trunc((p_args->>'limit')::numeric)=(p_args->>'limit')::numeric
    AND (p_args->'after'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'after')='string' AND p_args->>'after' ~ '^[0-9a-f-]{36}$'));
  WITH candidates AS (SELECT request_id,result FROM card_app.operation_requests WHERE operation IN ('card_media_v2_stage','card_media_v2_orphan') AND scope LIKE 'runtime:media:v2:%' AND (result->>'state' IN ('sealed','deleting') OR result->>'state'='uploading' AND (result->>'leaseUntilMs')::bigint<=card_app.identity_v1_ms(card_app.identity_v1_context(p_context))) AND COALESCE(result->'gcKeep','false'::jsonb)<>'true'::jsonb AND (p_args->'after'='null'::jsonb OR request_id COLLATE "C">(p_args->>'after') COLLATE "C") ORDER BY request_id COLLATE "C" LIMIT (p_args->>'limit')::integer+1), chosen AS (SELECT * FROM candidates ORDER BY request_id COLLATE "C" LIMIT (p_args->>'limit')::integer)
  SELECT COALESCE((SELECT pg_catalog.jsonb_agg(card_app.media_v2_result(result) ORDER BY request_id COLLATE "C") FROM chosen),'[]'::jsonb),(SELECT pg_catalog.count(*) FROM candidates),(SELECT request_id FROM chosen ORDER BY request_id COLLATE "C" DESC LIMIT 1) INTO v_items,v_count,v_last;
  SELECT result INTO v_scan FROM card_app.operation_requests WHERE scope='runtime:media:v2:gc-scan' AND operation='card_media_v2_scan_checkpoint' AND request_id='storage';
  v_scan:=COALESCE(v_scan,'{"cursor":null,"afterKey":null,"version":0}'::jsonb); PERFORM card_app.media_v2_scan_state(v_scan);
  RETURN pg_catalog.jsonb_build_object('items',v_items,'after',CASE WHEN v_count>(p_args->>'limit')::integer THEN v_last ELSE NULL END,'done',v_count<=(p_args->>'limit')::integer,'scan',v_scan);
END
    $media_runtime_body_15$;
  $media_runtime_ddl_15$;
  REVOKE ALL ON FUNCTION public.card_media_v2_gc_page(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v2_gc_page(jsonb,jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_16$
    CREATE FUNCTION public.card_media_v2_gc_claim(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_16$
DECLARE v_now timestamptz; v_ms bigint; v_row card_app.operation_requests%ROWTYPE; v_data jsonb; v_objects jsonb; v_ref jsonb; v_id text; v_scope text; v_claim text; v_created timestamptz; v_meta jsonb; v_media_id text; v_stage jsonb; v_staged_ref jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context); v_ms:=card_app.identity_v1_ms(v_now); PERFORM card_app.identity_v1_service(p_context);
  PERFORM card_app.media_v2_shape(p_args,ARRAY['operationId','issuedAtMs','stageHash','objects'],ARRAY['operationId','issuedAtMs','stageHash','objects']); PERFORM card_app.media_v2_handle(p_args);
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation IN ('card_media_v2_stage','card_media_v2_orphan') AND scope LIKE 'runtime:media:v2:%' AND request_id=p_args->>'operationId';
  IF FOUND THEN
    v_data:=v_row.result; v_objects:=v_data->'manifest'->'objects'; v_media_id:=v_data->'manifest'->>'mediaId';
    IF v_data->>'stageHash'<>p_args->>'stageHash' OR v_data->'manifest'->'issuedAtMs'<>p_args->'issuedAtMs' OR (p_args->'objects'<>'null'::jsonb AND p_args->'objects'<>v_objects) THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
  ELSE
    PERFORM card_app.media_v2_refs(p_args->'objects'); v_objects:=p_args->'objects';
    PERFORM card_app.media_v2_check((SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v_objects))=1);
    IF card_app.media_v2_hash(v_objects)<>p_args->>'stageHash' THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
    v_ref:=v_objects->'main'; v_media_id:=pg_catalog.split_part(v_ref->>'objectKey','/',CASE WHEN v_ref->>'objectKey' LIKE 'business/v1/merchant/%' THEN 5 ELSE 4 END);
    v_id:=card_app.media_v2_hash(pg_catalog.jsonb_build_array(v_ref->>'bucket',v_ref->>'objectKey'));
    PERFORM card_app.media_v2_check(p_args->>'operationId'=pg_catalog.substr(v_id,1,8)||'-'||pg_catalog.substr(v_id,9,4)||'-'||pg_catalog.substr(v_id,13,4)||'-'||pg_catalog.substr(v_id,17,4)||'-'||pg_catalog.substr(v_id,21,12));
    SELECT r.result,part.value INTO v_stage,v_staged_ref FROM card_app.operation_requests r CROSS JOIN LATERAL pg_catalog.jsonb_each(r.result->'manifest'->'objects') part WHERE r.operation='card_media_v2_stage' AND r.scope LIKE 'runtime:media:v2:%' AND part.value->>'bucket'=v_ref->>'bucket' AND part.value->>'objectKey'=v_ref->>'objectKey';
    IF v_stage IS NOT NULL THEN
      IF v_staged_ref IS DISTINCT FROM v_ref THEN RETURN pg_catalog.jsonb_build_object('state','keep','claimId',NULL,'operationId',p_args->'operationId','stageHash',p_args->'stageHash','objects',v_objects); END IF;
      -- A remote POST may finish after the uploader timed out and a DELETE was
      -- confirmed. Reuse its already sealed claim; never strand it as pending.
      RETURN public.card_media_v2_gc_claim(p_context,pg_catalog.jsonb_build_object('operationId',v_stage->'manifest'->'operationId','issuedAtMs',v_stage->'manifest'->'issuedAtMs','stageHash',v_stage->'stageHash','objects',NULL));
    END IF;
    SELECT created_at,metadata INTO v_created,v_meta FROM storage.objects WHERE bucket_id=v_ref->>'bucket' AND name=v_ref->>'objectKey';
    IF v_created IS NULL OR v_created>v_now-interval '30 minutes' OR pg_catalog.jsonb_typeof(v_meta->'size') IS DISTINCT FROM 'number' OR v_meta->'size' IS DISTINCT FROM v_ref->'bytes' OR v_meta->>'mimetype' IS DISTINCT FROM v_ref->>'contentType' THEN RETURN pg_catalog.jsonb_build_object('state','pending','claimId',NULL,'operationId',p_args->'operationId','stageHash',p_args->'stageHash','objects',v_objects); END IF;
    IF (p_args->>'issuedAtMs')::bigint>v_ms+300000 THEN PERFORM card_app.media_v2_fail('runtime_operation_expired'); END IF;
    v_scope:='runtime:media:v2:orphan:'||v_id;
    v_data:=pg_catalog.jsonb_build_object('state','sealed','manifest',pg_catalog.jsonb_build_object('operationId',p_args->'operationId','issuedAtMs',p_args->'issuedAtMs','mediaId',v_media_id,'objects',v_objects),'stageHash',p_args->'stageHash','leaseUntilMs',0);
    INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at) VALUES(v_scope,'card_media_v2_orphan',p_args->>'operationId',p_args->>'stageHash',v_data,v_now,card_app.identity_v1_time(pg_catalog.to_jsonb((p_args->>'issuedAtMs')::bigint+172800000))) RETURNING * INTO v_row;
  END IF;
  IF card_app.media_v2_referenced(v_objects,v_media_id) OR v_data->>'state'='committed' THEN
    UPDATE card_app.operation_requests SET result=result||'{"gcKeep":true}'::jsonb WHERE scope=v_row.scope AND operation=v_row.operation AND request_id=v_row.request_id;
    RETURN pg_catalog.jsonb_build_object('state','keep','claimId',NULL,'operationId',p_args->'operationId','stageHash',p_args->'stageHash','objects',v_objects);
  END IF;
  -- A service caller may present the exact staged manifest only for a known
  -- pre-commit upload failure. It seals immediately. Unknown commit outcomes
  -- always use objects=null and retain the unexpired upload lease.
  IF v_data->>'state'='uploading' AND (v_data->>'leaseUntilMs')::bigint>v_ms AND p_args->'objects'='null'::jsonb THEN RETURN pg_catalog.jsonb_build_object('state','pending','claimId',NULL,'operationId',p_args->'operationId','stageHash',p_args->'stageHash','objects',v_objects); END IF;
  v_claim:=COALESCE(v_data->>'claimId',card_app.media_v2_hash(pg_catalog.jsonb_build_array(p_args->>'operationId',p_args->>'stageHash','delete')));
  FOR v_ref IN SELECT value FROM pg_catalog.jsonb_each(v_objects) LOOP
    v_id:=card_app.media_v2_hash(pg_catalog.jsonb_build_array(v_ref->>'bucket',v_ref->>'objectKey'));
    INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at) VALUES('runtime:media:v2:object','card_media_v2_fence',v_id,p_args->>'stageHash',pg_catalog.jsonb_build_object('objectKey',v_ref->>'objectKey','operationId',p_args->>'operationId'),v_now,GREATEST(v_now+interval '48 hours',v_row.expires_at)) ON CONFLICT(scope,operation,request_id) DO NOTHING;
  END LOOP;
  v_data:=v_data||pg_catalog.jsonb_build_object('state','deleting','claimId',v_claim,'remaining',CASE WHEN v_data->>'state'='deleted' THEN v_objects ELSE COALESCE(v_data->'remaining',v_objects) END);
  UPDATE card_app.operation_requests SET result=v_data WHERE scope=v_row.scope AND operation=v_row.operation AND request_id=v_row.request_id;
  RETURN pg_catalog.jsonb_build_object('state','delete_claimed','claimId',v_claim,'operationId',p_args->'operationId','stageHash',p_args->'stageHash','objects',v_data->'remaining');
END
    $media_runtime_body_16$;
  $media_runtime_ddl_16$;
  REVOKE ALL ON FUNCTION public.card_media_v2_gc_claim(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v2_gc_claim(jsonb,jsonb) TO service_role;

  EXECUTE $media_runtime_ddl_17$
    CREATE FUNCTION public.card_media_v2_gc_finish(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $media_runtime_body_17$
DECLARE v_row card_app.operation_requests%ROWTYPE; v_data jsonb; v_remaining jsonb; v_ref jsonb; v_part text; v_scan jsonb; v_next jsonb; v_now timestamptz;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.identity_v1_service(p_context);
  IF p_args ? 'scan' THEN
    PERFORM card_app.media_v2_shape(p_args,ARRAY['scan','next'],ARRAY['scan','next']);
    PERFORM card_app.media_v2_scan_state(p_args->'scan');
    PERFORM card_app.media_v2_shape(p_args->'next',ARRAY['cursor','afterKey'],ARRAY['cursor','afterKey']);
    v_next:=p_args->'next'||pg_catalog.jsonb_build_object('version',(p_args->'scan'->>'version')::bigint+1); PERFORM card_app.media_v2_scan_state(v_next);
    SELECT result INTO v_scan FROM card_app.operation_requests WHERE scope='runtime:media:v2:gc-scan' AND operation='card_media_v2_scan_checkpoint' AND request_id='storage';
    v_scan:=COALESCE(v_scan,'{"cursor":null,"afterKey":null,"version":0}'::jsonb); PERFORM card_app.media_v2_scan_state(v_scan);
    IF v_scan IS DISTINCT FROM p_args->'scan' THEN RETURN pg_catalog.jsonb_build_object('scan',v_scan,'updated',false); END IF;
    v_now:=card_app.identity_v1_context(p_context);
    INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at)
      VALUES('runtime:media:v2:gc-scan','card_media_v2_scan_checkpoint','storage',card_app.media_v2_hash(v_next),v_next,v_now,v_now+interval '48 hours')
      ON CONFLICT(scope,operation,request_id) DO UPDATE SET request_hash=excluded.request_hash,result=excluded.result,expires_at=excluded.expires_at;
    RETURN pg_catalog.jsonb_build_object('scan',v_next,'updated',true);
  END IF;
  PERFORM card_app.media_v2_shape(p_args,ARRAY['operationId','claimId','stageHash','deleted'],ARRAY['operationId','claimId','stageHash','deleted']);
  PERFORM card_app.media_v2_check(pg_catalog.jsonb_typeof(p_args->'operationId')='string' AND p_args->>'operationId' ~ '^[0-9a-f-]{36}$' AND pg_catalog.jsonb_typeof(p_args->'claimId')='string' AND p_args->>'claimId' ~ '^[0-9a-f]{64}$' AND pg_catalog.jsonb_typeof(p_args->'stageHash')='string' AND p_args->>'stageHash' ~ '^[0-9a-f]{64}$' AND pg_catalog.jsonb_typeof(p_args->'deleted')='array' AND pg_catalog.jsonb_array_length(p_args->'deleted')<=2);
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation IN ('card_media_v2_stage','card_media_v2_orphan') AND scope LIKE 'runtime:media:v2:%' AND request_id=p_args->>'operationId'; v_data:=v_row.result;
  IF v_data IS NULL OR v_data->>'state' NOT IN ('deleting','deleted') OR v_data->>'stageHash'<>p_args->>'stageHash' OR v_data->>'claimId'<>p_args->>'claimId' THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
  v_remaining:=v_data->'remaining';
  FOR v_ref IN SELECT value FROM pg_catalog.jsonb_array_elements(p_args->'deleted') LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_each(v_data->'manifest'->'objects') p WHERE p.value=v_ref) THEN PERFORM card_app.media_v2_check(false); END IF;
    -- Never accept a delete acknowledgement while Storage still reports it.
    IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id=v_ref->>'bucket' AND name=v_ref->>'objectKey') THEN PERFORM card_app.media_v2_check(false); END IF;
    FOR v_part IN SELECT key FROM pg_catalog.jsonb_each(v_remaining) p WHERE p.value=v_ref LOOP v_remaining:=v_remaining-v_part; END LOOP;
  END LOOP;
  v_data:=v_data||pg_catalog.jsonb_build_object('state',CASE WHEN v_remaining='{}'::jsonb THEN 'deleted' ELSE 'deleting' END,'remaining',v_remaining);
  UPDATE card_app.operation_requests SET result=v_data WHERE scope=v_row.scope AND operation=v_row.operation AND request_id=v_row.request_id;
  RETURN pg_catalog.jsonb_build_object('state',v_data->'state','remaining',v_remaining);
END
    $media_runtime_body_17$;
  $media_runtime_ddl_17$;
  REVOKE ALL ON FUNCTION public.card_media_v2_gc_finish(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v2_gc_finish(jsonb,jsonb) TO service_role;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261201091000','card_media_runtime',1,21);
END
$card_media_runtime$;
