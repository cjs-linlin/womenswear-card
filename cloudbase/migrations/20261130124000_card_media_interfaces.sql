-- Metadata finalization + private byte-reference authorization only; no real bucket or storage.objects writes.
DO $card_media_interfaces$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130123000' AND name='card_engagement' AND application_table_count=21) THEN RAISE EXCEPTION 'CARD_MEDIA_ENGAGEMENT_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130124000' OR name='card_media_interfaces') OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','public') AND p.proname ~ '^(media_v1_|card_media_v1_)') THEN RAISE EXCEPTION 'CARD_MEDIA_COLLISION'; END IF;

  EXECUTE $media_ddl_0$
    CREATE FUNCTION card_app.media_v1_owner(p_context jsonb,p_merchant_id text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_body_0$
DECLARE v_owner jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  v_owner:=card_app.identity_v1_owner(p_context,true);
  IF p_merchant_id IS NULL OR v_owner->'merchant'->>'id' IS DISTINCT FROM p_merchant_id THEN
    PERFORM card_app.raise_business_error('merchant_not_found','default');
  END IF;
END
    $media_body_0$;
  $media_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.media_v1_owner(jsonb,text) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v1_owner(jsonb,text) TO service_role;

  EXECUTE $media_ddl_1$
    CREATE FUNCTION card_app.media_v1_objects(p_objects jsonb,p_kind text,p_type text,p_bytes bigint) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_body_1$
DECLARE v_ref jsonb; v_part text; v_n numeric;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_shape(p_objects,ARRAY['main','poster'],ARRAY['main']);
  IF p_kind NOT IN ('image','video') OR p_type NOT IN ('image/jpeg','image/png','image/webp','image/gif','video/mp4')
    OR p_bytes IS NULL OR p_bytes<1 OR p_bytes>(CASE WHEN p_kind='image' THEN 5242880 ELSE 16777216 END)
    OR (p_kind='image' AND p_type='video/mp4') OR (p_kind='video' AND p_type<>'video/mp4') THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  FOR v_part,v_ref IN SELECT key,value FROM pg_catalog.jsonb_each(p_objects) LOOP
    PERFORM card_app.identity_v1_shape(v_ref,ARRAY['bucket','objectKey','contentType','bytes','sha256'],ARRAY['bucket','objectKey','contentType','bytes','sha256']);
    IF pg_catalog.jsonb_typeof(v_ref->'bucket') IS DISTINCT FROM 'string' OR (v_ref->>'bucket') !~ '^[a-z0-9][a-z0-9_-]{0,62}$'
      OR pg_catalog.jsonb_typeof(v_ref->'objectKey') IS DISTINCT FROM 'string' OR pg_catalog.length(v_ref->>'objectKey') NOT BETWEEN 1 AND 2048
      OR pg_catalog.jsonb_typeof(v_ref->'contentType') IS DISTINCT FROM 'string'
      OR (v_ref->>'contentType') NOT IN ('image/jpeg','image/png','image/webp','image/gif','video/mp4')
      OR pg_catalog.jsonb_typeof(v_ref->'sha256') IS DISTINCT FROM 'string' OR (v_ref->>'sha256') !~ '^[0-9a-f]{64}$'
      OR pg_catalog.jsonb_typeof(v_ref->'bytes') IS DISTINCT FROM 'number' THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    v_n:=(v_ref->>'bytes')::numeric;
    IF v_n<1 OR v_n>16777216 OR pg_catalog.trunc(v_n)<>v_n THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    IF v_part='main' AND (v_ref->>'contentType'<>p_type OR v_n<>p_bytes) THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    IF v_part='poster' AND (p_kind<>'video' OR v_n>5242880 OR v_ref->>'contentType'='video/mp4') THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  END LOOP;
END
    $media_body_1$;
  $media_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.media_v1_objects(jsonb,text,text,bigint) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v1_objects(jsonb,text,text,bigint) TO service_role;

  EXECUTE $media_ddl_2$
    CREATE FUNCTION card_app.media_v1_asset(p_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_body_2$
DECLARE v_row card_app.merchant_media%ROWTYPE;
BEGIN
  PERFORM card_app.assert_service_role();
  SELECT * INTO v_row FROM card_app.merchant_media WHERE id=p_id;
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('media_not_found','media_missing'); END IF;
  RETURN pg_catalog.jsonb_build_object('id',v_row.id,'kind',v_row.kind,'contentType',v_row.content_type,'bytes',v_row.bytes,'hasPoster',v_row.objects ? 'poster')
    || CASE WHEN v_row.source_id IS NULL THEN '{}'::jsonb ELSE pg_catalog.jsonb_build_object('sourceMediaId',v_row.source_id) END;
END
    $media_body_2$;
  $media_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.media_v1_asset(text) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v1_asset(text) TO service_role;

  EXECUTE $media_ddl_3$
    CREATE FUNCTION public.card_media_v1_owner_authorize(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_body_3$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId'],ARRAY['merchantId']);
  PERFORM card_app.media_v1_owner(p_context,p_args->>'merchantId');
  RETURN pg_catalog.jsonb_build_object('merchantId',p_args->>'merchantId');
END
    $media_body_3$;
  $media_ddl_3$;
  REVOKE ALL ON FUNCTION public.card_media_v1_owner_authorize(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v1_owner_authorize(jsonb,jsonb) TO service_role;

  EXECUTE $media_ddl_4$
    CREATE FUNCTION public.card_media_v1_owner_ref(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_body_4$
DECLARE v_objects jsonb; v_ref jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','mediaId','poster'],ARRAY['merchantId','mediaId','poster']);
  PERFORM card_app.media_v1_owner(p_context,p_args->>'merchantId');
  IF pg_catalog.jsonb_typeof(p_args->'poster') IS DISTINCT FROM 'boolean' THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  SELECT objects INTO v_objects FROM card_app.merchant_media WHERE id=p_args->>'mediaId' AND merchant_id=p_args->>'merchantId';
  v_ref:=v_objects->(CASE WHEN (p_args->>'poster')::boolean THEN 'poster' ELSE 'main' END);
  IF v_ref IS NULL THEN PERFORM card_app.raise_business_error('media_not_found',CASE WHEN (p_args->>'poster')::boolean THEN 'poster_missing' ELSE 'media_missing' END); END IF;
  RETURN pg_catalog.jsonb_build_object('ref',v_ref);
END
    $media_body_4$;
  $media_ddl_4$;
  REVOKE ALL ON FUNCTION public.card_media_v1_owner_ref(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v1_owner_ref(jsonb,jsonb) TO service_role;

  EXECUTE $media_ddl_5$
    CREATE FUNCTION public.card_media_v1_finalize(p_context jsonb,p_args jsonb,p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $media_body_5$
DECLARE v_now timestamptz; v_scope text; v_cached jsonb; v_source text; v_old_source text; v_kind text; v_bytes bigint;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','id','kind','contentType','bytes','sourceMediaId','objects'],ARRAY['merchantId','id','kind','contentType','bytes','sourceMediaId','objects']);
  PERFORM card_app.media_v1_owner(p_context,p_args->>'merchantId');
  IF pg_catalog.jsonb_typeof(p_args->'id') IS DISTINCT FROM 'string' OR (p_args->>'id') !~ '^[A-Za-z0-9_-]{1,128}$'
    OR pg_catalog.jsonb_typeof(p_args->'kind') IS DISTINCT FROM 'string' OR pg_catalog.jsonb_typeof(p_args->'contentType') IS DISTINCT FROM 'string'
    OR pg_catalog.jsonb_typeof(p_args->'bytes') IS DISTINCT FROM 'number' THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  IF (p_args->>'bytes')::numeric<1 OR (p_args->>'bytes')::numeric>16777216 OR pg_catalog.trunc((p_args->>'bytes')::numeric)<>(p_args->>'bytes')::numeric THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  v_bytes:=(p_args->>'bytes')::bigint;
  PERFORM card_app.media_v1_objects(p_args->'objects',p_args->>'kind',p_args->>'contentType',v_bytes);
  IF p_args->'sourceMediaId'<>'null'::jsonb THEN
    IF pg_catalog.jsonb_typeof(p_args->'sourceMediaId') IS DISTINCT FROM 'string' THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    SELECT kind,source_id INTO v_kind,v_old_source FROM card_app.merchant_media WHERE id=p_args->>'sourceMediaId' AND merchant_id=p_args->>'merchantId';
    IF NOT FOUND OR v_kind<>'image' OR p_args->>'kind'<>'image' THEN PERFORM card_app.raise_business_error('invalid_input','source_image_missing'); END IF;
    v_source:=COALESCE(v_old_source,p_args->>'sourceMediaId');
  END IF;
  v_scope:='business:owner:'||(p_args->>'merchantId')||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
  v_cached:=card_app.business_v1_request(p_context,'card_media_v1_finalize',p_args,p_request,v_scope,262144);
  IF v_cached IS NOT NULL THEN RETURN card_app.media_v1_asset(v_cached->>'id'); END IF;
  INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,source_id,objects)
    VALUES(p_args->>'id',p_args->>'merchantId',p_args->>'kind',p_args->>'contentType',v_bytes,v_source,p_args->'objects');
  UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=p_args->>'merchantId';
  PERFORM card_app.business_v1_complete(v_scope,'card_media_v1_finalize',p_request,pg_catalog.jsonb_build_object('id',p_args->>'id'),v_now);
  RETURN card_app.media_v1_asset(p_args->>'id');
END
    $media_body_5$;
  $media_ddl_5$;
  REVOKE ALL ON FUNCTION public.card_media_v1_finalize(jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v1_finalize(jsonb,jsonb,jsonb) TO service_role;

  EXECUTE $media_ddl_6$
    CREATE FUNCTION public.card_media_v1_platform_authorize(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_body_6$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_shape(p_args,ARRAY[]::text[],ARRAY[]::text[]);
  PERFORM card_app.identity_v1_admin(p_context);
  RETURN '{"allowed":true}'::jsonb;
END
    $media_body_6$;
  $media_ddl_6$;
  REVOKE ALL ON FUNCTION public.card_media_v1_platform_authorize(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v1_platform_authorize(jsonb,jsonb) TO service_role;

  EXECUTE $media_ddl_7$
    CREATE FUNCTION public.card_media_v1_platform_finalize(p_context jsonb,p_args jsonb,p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $media_body_7$
DECLARE v_now timestamptz; v_scope text; v_cached jsonb; v_bytes bigint;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.identity_v1_admin(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['id','contentType','bytes','objects'],ARRAY['id','contentType','bytes','objects']);
  IF pg_catalog.jsonb_typeof(p_args->'id') IS DISTINCT FROM 'string' OR (p_args->>'id') !~ '^[A-Za-z0-9_-]{1,128}$'
    OR pg_catalog.jsonb_typeof(p_args->'bytes') IS DISTINCT FROM 'number' OR pg_catalog.jsonb_typeof(p_args->'contentType') IS DISTINCT FROM 'string'
    OR (p_args->>'bytes')::numeric<1 OR (p_args->>'bytes')::numeric>5242880 OR pg_catalog.trunc((p_args->>'bytes')::numeric)<>(p_args->>'bytes')::numeric THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  v_bytes:=(p_args->>'bytes')::bigint;
  PERFORM card_app.media_v1_objects(p_args->'objects','image',p_args->>'contentType',v_bytes);
  v_scope:='business:admin:'||(p_context->'actor'->>'epoch')||':'||(p_context->'actor'->>'tokenDigest');
  v_cached:=card_app.business_v1_request(p_context,'card_media_v1_platform_finalize',p_args,p_request,v_scope,262144);
  IF v_cached IS NULL THEN
    INSERT INTO card_app.platform_media(id,kind,content_type,bytes,objects) VALUES(p_args->>'id','image',p_args->>'contentType',v_bytes,p_args->'objects');
    PERFORM card_app.business_v1_complete(v_scope,'card_media_v1_platform_finalize',p_request,pg_catalog.jsonb_build_object('id',p_args->>'id'),v_now);
  END IF;
  RETURN (SELECT pg_catalog.jsonb_build_object('id',id,'kind',kind,'contentType',content_type,'bytes',bytes,'previewUrl','/api/admin/platform-contact/media/'||id) FROM card_app.platform_media WHERE id=p_args->>'id');
END
    $media_body_7$;
  $media_ddl_7$;
  REVOKE ALL ON FUNCTION public.card_media_v1_platform_finalize(jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v1_platform_finalize(jsonb,jsonb,jsonb) TO service_role;

  EXECUTE $media_ddl_8$
    CREATE FUNCTION public.card_media_v1_platform_ref(p_context jsonb,p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $media_body_8$
DECLARE v_ref jsonb; v_selected text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['id','publicOnly'],ARRAY['id','publicOnly']);
  IF pg_catalog.jsonb_typeof(p_args->'publicOnly') IS DISTINCT FROM 'boolean' THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  IF (p_args->>'publicOnly')::boolean THEN
    SELECT qr_asset_id INTO v_selected FROM card_app.system_settings WHERE id=1;
    IF v_selected IS DISTINCT FROM p_args->>'id' THEN PERFORM card_app.raise_business_error('media_not_found','platform_qr_missing'); END IF;
  ELSE PERFORM card_app.identity_v1_admin(p_context);
  END IF;
  SELECT objects->'main' INTO v_ref FROM card_app.platform_media WHERE id=p_args->>'id';
  IF v_ref IS NULL THEN PERFORM card_app.raise_business_error('media_not_found','platform_qr_missing'); END IF;
  RETURN pg_catalog.jsonb_build_object('ref',v_ref);
END
    $media_body_8$;
  $media_ddl_8$;
  REVOKE ALL ON FUNCTION public.card_media_v1_platform_ref(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.card_media_v1_platform_ref(jsonb,jsonb) TO service_role;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261130124000','card_media_interfaces',1,21);
END
$card_media_interfaces$;
