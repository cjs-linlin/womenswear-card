-- card_identity / contract 1 / existing 21 application tables.
-- One atomic migration; no production fault switch or runtime table creation.
-- B4 writes serialize on one transaction advisory lock (8042026113001).
-- This deliberate thin-slice throughput cost makes all identity/admin/merchant
-- mutation order linear, including logout, epoch rotation, and global trimming.
DO $card_identity$
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_IDENTITY_FOUNDATION_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130093226'
    AND name='card_foundation' AND schema_contract_version=1 AND application_table_count=21) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_IDENTITY_FOUNDATION_REQUIRED';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130113000' OR name='card_identity')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='public' AND p.proname ~ '^card_identity_v1_')
        OR (n.nspname IN ('card_app','card_admin') AND p.proname ~ '^identity_v1_')) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_IDENTITY_OBJECT_COLLISION';
  END IF;

  EXECUTE $identity_ddl_0$
    CREATE FUNCTION card_admin.identity_v1_raise_error(p_code text, p_message_key text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_0$
    DECLARE
      v_status integer;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT e.status INTO v_status FROM (VALUES
          ('invalid_admin_login','default',400),
          ('invalid_admin_credentials','default',401),
          ('admin_session_required','default',401),
          ('admin_origin_denied','default',403),
          ('admin_rate_limited','default',429),
          ('admin_configuration_error','default',503),
          ('admin_store_unavailable','default',503)
        ) AS e(code, message_key, status) WHERE e.code=p_code AND e.message_key=p_message_key;
        IF v_status IS NULL THEN
          RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_ERROR_PROTOCOL_INVALID';
        END IF;
        RAISE EXCEPTION USING ERRCODE='PT' || v_status::text,
          MESSAGE='CARD_ERROR_V1:' || pg_catalog.jsonb_build_object('code',p_code,'messageKey',p_message_key)::text;
    END
    $identity_body_0$;
  $identity_ddl_0$;
  REVOKE ALL ON FUNCTION card_admin.identity_v1_raise_error(text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_admin.identity_v1_raise_error(text, text) TO service_role;

  EXECUTE $identity_ddl_1$
    CREATE FUNCTION card_app.identity_v1_raise_error(p_code text, p_message_key text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_1$
    DECLARE
      v_status integer;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT e.status INTO v_status FROM (VALUES
          ('identity_rpc_invalid','default',400),
          ('idempotency_conflict','default',409),
          ('storage_capability_unimplemented','default',503)
        ) AS e(code,message_key,status) WHERE e.code=p_code AND e.message_key=p_message_key;
        IF v_status IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_ERROR_PROTOCOL_INVALID'; END IF;
        RAISE EXCEPTION USING ERRCODE='PT' || v_status::text,
          MESSAGE='CARD_ERROR_V1:' || pg_catalog.jsonb_build_object('code',p_code,'messageKey',p_message_key)::text;
    END
    $identity_body_1$;
  $identity_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_raise_error(text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_raise_error(text, text) TO service_role;

  EXECUTE $identity_ddl_2$
    CREATE FUNCTION card_app.identity_v1_shape(p_value jsonb, p_allowed text[], p_required text[]) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_2$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE NOT (k=ANY(p_allowed)))
          OR NOT (p_value ?& p_required) THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
    END
    $identity_body_2$;
  $identity_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_shape(jsonb, text[], text[]) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_shape(jsonb, text[], text[]) TO service_role;

  EXECUTE $identity_ddl_3$
    CREATE FUNCTION card_app.identity_v1_time(p_ms jsonb) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_3$
    DECLARE
      v_ms numeric;
    BEGIN
      PERFORM card_app.assert_service_role();
      IF pg_catalog.jsonb_typeof(p_ms) IS DISTINCT FROM 'number' THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        v_ms := p_ms::text::numeric;
        IF v_ms < -8640000000000000 OR v_ms>8640000000000000 OR pg_catalog.trunc(v_ms)<>v_ms THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        BEGIN RETURN pg_catalog.to_timestamp(v_ms::double precision/1000.0);
        EXCEPTION WHEN datetime_field_overflow THEN PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default'); END;
    END
    $identity_body_3$;
  $identity_ddl_3$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_time(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_time(jsonb) TO service_role;

  EXECUTE $identity_ddl_4$
    CREATE FUNCTION card_app.identity_v1_ms(p_time timestamp with time zone) RETURNS bigint
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_4$
    BEGIN
      PERFORM card_app.assert_service_role();
      RETURN (EXTRACT(epoch FROM p_time)*1000)::bigint;
    END
    $identity_body_4$;
  $identity_ddl_4$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_ms(timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_ms(timestamp with time zone) TO service_role;

  EXECUTE $identity_ddl_5$
    CREATE FUNCTION card_app.identity_v1_valid(p_condition boolean) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_5$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_condition IS NOT TRUE THEN PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default'); END IF;
    END
    $identity_body_5$;
  $identity_ddl_5$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_valid(boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_valid(boolean) TO service_role;

  EXECUTE $identity_ddl_6$
    CREATE FUNCTION card_app.identity_v1_trim(p_value text) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_6$
    BEGIN
      PERFORM card_app.assert_service_role();
      RETURN pg_catalog.btrim(p_value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
    END
    $identity_body_6$;
  $identity_ddl_6$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_trim(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_trim(text) TO service_role;

  EXECUTE $identity_ddl_7$
    CREATE FUNCTION card_app.identity_v1_utf16_length(p_value text) RETURNS integer
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_7$
    BEGIN
      PERFORM card_app.assert_service_role();
      RETURN COALESCE((SELECT pg_catalog.sum(CASE WHEN pg_catalog.ascii(x.c)>65535 THEN 2 ELSE 1 END)::integer
          FROM pg_catalog.regexp_split_to_table(p_value,'') x(c)),0);
    END
    $identity_body_7$;
  $identity_ddl_7$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_utf16_length(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_utf16_length(text) TO service_role;

  EXECUTE $identity_ddl_8$
    CREATE FUNCTION card_app.identity_v1_context(p_context jsonb) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_8$
    DECLARE
      v_actor jsonb; v_kind text; v_now_ms numeric;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_context,ARRAY['actor','nowMs','clockSampleMs'],ARRAY['actor','nowMs','clockSampleMs']);
        v_actor:=p_context->'actor'; v_kind:=v_actor->>'kind';
        IF v_kind='admin' THEN
          PERFORM card_app.identity_v1_shape(v_actor,ARRAY['kind','tokenDigest','epoch'],ARRAY['kind','tokenDigest','epoch']);
          IF pg_catalog.jsonb_typeof(v_actor->'tokenDigest') IS DISTINCT FROM 'string'
            OR (v_actor->>'tokenDigest') !~ '^[0-9a-f]{64}$'
            OR pg_catalog.jsonb_typeof(v_actor->'epoch') IS DISTINCT FROM 'string'
            OR (v_actor->>'epoch') !~ '^[A-Za-z0-9_-]{43}$' THEN
            PERFORM card_admin.identity_v1_raise_error('admin_session_required','default');
          END IF;
        ELSIF v_kind='owner' THEN
          PERFORM card_app.identity_v1_shape(v_actor,ARRAY['kind','appId','tokenDigest'],ARRAY['kind','appId','tokenDigest']);
          IF pg_catalog.jsonb_typeof(v_actor->'tokenDigest') IS DISTINCT FROM 'string'
            OR (v_actor->>'tokenDigest') !~ '^[0-9a-f]{64}$'
            OR pg_catalog.jsonb_typeof(v_actor->'appId') IS DISTINCT FROM 'string'
            OR (v_actor->>'appId') !~ '^wx[0-9a-f]{16}$' THEN
            PERFORM card_app.raise_business_error('merchant_session_required','default');
          END IF;
        ELSIF v_kind IN ('service','public') THEN
          PERFORM card_app.identity_v1_shape(v_actor,ARRAY['kind'],ARRAY['kind']);
        ELSE
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        PERFORM card_app.identity_v1_time(p_context->'nowMs');
        PERFORM card_app.identity_v1_time(p_context->'clockSampleMs');
        PERFORM card_app.identity_v1_valid((p_context->>'clockSampleMs')::numeric>=0);
        v_now_ms:=(p_context->>'nowMs')::numeric+GREATEST(0,
          pg_catalog.floor(EXTRACT(epoch FROM pg_catalog.statement_timestamp())*1000)-(p_context->>'clockSampleMs')::numeric);
        RETURN card_app.identity_v1_time(pg_catalog.to_jsonb(v_now_ms));
    END
    $identity_body_8$;
  $identity_ddl_8$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_context(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_context(jsonb) TO service_role;

  EXECUTE $identity_ddl_9$
    CREATE FUNCTION card_app.identity_v1_fresh_context(p_context jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_9$
    DECLARE
      v_clock_ms numeric; v_now_ms numeric;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_context(p_context);
        v_clock_ms:=pg_catalog.floor(EXTRACT(epoch FROM pg_catalog.clock_timestamp())*1000);
        v_now_ms:=(p_context->>'nowMs')::numeric+GREATEST(0,v_clock_ms-(p_context->>'clockSampleMs')::numeric);
        PERFORM card_app.identity_v1_time(pg_catalog.to_jsonb(v_now_ms));
        RETURN pg_catalog.jsonb_build_object('actor',p_context->'actor','nowMs',v_now_ms,'clockSampleMs',v_clock_ms);
    END
    $identity_body_9$;
  $identity_ddl_9$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_fresh_context(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_fresh_context(jsonb) TO service_role;

  EXECUTE $identity_ddl_10$
    CREATE FUNCTION card_app.identity_v1_service(p_context jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_10$
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_context(p_context);
        IF p_context->'actor'->>'kind' IS DISTINCT FROM 'service' THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
    END
    $identity_body_10$;
  $identity_ddl_10$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_service(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_service(jsonb) TO service_role;

  EXECUTE $identity_ddl_11$
    CREATE FUNCTION card_app.identity_v1_admin(p_context jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_11$
    DECLARE
      v_now timestamptz; v_username text; v_expiry timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_now:=card_app.identity_v1_context(p_context);
        IF p_context->'actor'->>'kind' IS DISTINCT FROM 'admin' THEN
          PERFORM card_admin.identity_v1_raise_error('admin_session_required','default');
        END IF;
        SELECT c.username,s.expires_at INTO v_username,v_expiry
        FROM card_admin.admin_sessions s JOIN card_admin.admin_credentials c ON c.id=1 AND c.credential_epoch=s.credential_epoch
        WHERE s.token_digest=p_context->'actor'->>'tokenDigest'
          AND s.credential_epoch=p_context->'actor'->>'epoch' AND s.expires_at>v_now;
        IF NOT FOUND THEN PERFORM card_admin.identity_v1_raise_error('admin_session_required','default'); END IF;
        RETURN pg_catalog.jsonb_build_object('admin',pg_catalog.jsonb_build_object('id',v_username,'displayName',v_username),
          'expiresAtMs',card_app.identity_v1_ms(v_expiry));
    END
    $identity_body_11$;
  $identity_ddl_11$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_admin(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_admin(jsonb) TO service_role;

  EXECUTE $identity_ddl_12$
    CREATE FUNCTION card_app.identity_v1_merchant_id(p_value jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_12$
    DECLARE
      v_text text;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_text:=card_app.identity_v1_trim(p_value #>> '{}');
        IF pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR v_text='' OR card_app.identity_v1_utf16_length(v_text)>128 THEN
          PERFORM card_app.raise_business_error('invalid_input','merchant_id_required');
        END IF;
        RETURN v_text;
    END
    $identity_body_12$;
  $identity_ddl_12$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_merchant_id(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_merchant_id(jsonb) TO service_role;

  EXECUTE $identity_ddl_13$
    CREATE FUNCTION card_app.identity_v1_ui(p_value jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_13$
    DECLARE
      v_section record; v_field record; v_limit integer; v_label text; v_output jsonb:='{}'::jsonb; v_part jsonb; v_text text;
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_value IS NULL OR p_value='null'::jsonb THEN RETURN NULL; END IF;
        IF pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        FOR v_section IN SELECT key,value FROM pg_catalog.jsonb_each(p_value) LOOP
          IF v_section.key NOT IN ('tabs','introModules','showcase','contact')
            OR pg_catalog.jsonb_typeof(v_section.value) IS DISTINCT FROM 'object' THEN
            PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
          END IF;
          v_part:='{}'::jsonb;
          FOR v_field IN SELECT key,value FROM pg_catalog.jsonb_each(v_section.value) LOOP
            v_label:=v_section.key || '.' || v_field.key;
            IF (v_section.key='tabs' AND v_field.key IN ('company','products','contact'))
              OR (v_section.key='introModules' AND v_field.key IN ('intro','services','series','cases','qualifications'))
              OR (v_section.key='showcase' AND v_field.key IN ('codeLabel','codePlaceholder','searchPlaceholder')) THEN
              v_limit:=CASE WHEN v_field.key IN ('codePlaceholder','searchPlaceholder') THEN 100 ELSE 20 END;
              v_text:=card_app.identity_v1_trim(v_field.value #>> '{}');
              IF pg_catalog.jsonb_typeof(v_field.value) IS DISTINCT FROM 'string' OR v_text='' OR pg_catalog.length(v_text)>v_limit THEN
                PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
              END IF;
              v_part:=v_part || pg_catalog.jsonb_build_object(v_field.key,v_text);
            ELSIF v_section.key='showcase' AND v_field.key='showCode' THEN
              IF pg_catalog.jsonb_typeof(v_field.value) IS DISTINCT FROM 'boolean' THEN
                PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
              END IF;
              v_part:=v_part || pg_catalog.jsonb_build_object(v_field.key,v_field.value);
            ELSIF v_section.key='contact' AND v_field.key IN ('cardStyle','questionnaireMode') THEN
              IF (v_field.key='cardStyle' AND v_field.value NOT IN ('"company"'::jsonb,'"personal"'::jsonb))
                OR (v_field.key='questionnaireMode' AND v_field.value NOT IN ('"required"'::jsonb,'"optional"'::jsonb,'"off"'::jsonb)) THEN
                PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
              END IF;
              v_part:=v_part || pg_catalog.jsonb_build_object(v_field.key,v_field.value);
            ELSE PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
            END IF;
          END LOOP;
          v_output:=v_output || pg_catalog.jsonb_build_object(v_section.key,v_part);
        END LOOP;
        RETURN v_output;
    END
    $identity_body_13$;
  $identity_ddl_13$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_ui(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_ui(jsonb) TO service_role;

  EXECUTE $identity_ddl_14$
    CREATE FUNCTION card_app.identity_v1_expiry(p_value jsonb) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_14$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_value IS NULL OR p_value='null'::jsonb THEN RETURN NULL; END IF;
        RETURN card_app.identity_v1_time(p_value);
    END
    $identity_body_14$;
  $identity_ddl_14$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_expiry(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_expiry(jsonb) TO service_role;

  EXECUTE $identity_ddl_15$
    CREATE FUNCTION card_app.identity_v1_merchant(p_id text, p_now timestamp with time zone, p_require_enabled boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_15$
    DECLARE
      v_m card_app.merchants%ROWTYPE;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT * INTO v_m FROM card_app.merchants WHERE id=p_id;
        IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
        IF p_require_enabled THEN
          IF NOT v_m.enabled THEN PERFORM card_app.raise_business_error('merchant_disabled','default'); END IF;
          IF v_m.expire_at<=p_now THEN PERFORM card_app.raise_business_error('merchant_expired','default'); END IF;
        END IF;
        RETURN pg_catalog.jsonb_build_object('id',v_m.id,'name',v_m.name,'enabled',v_m.enabled,'sceneType',v_m.scene_type,
          'expireAtMs',card_app.identity_v1_ms(v_m.expire_at),'uiConfig',v_m.ui_config);
    END
    $identity_body_15$;
  $identity_ddl_15$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_merchant(text, timestamp with time zone, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_merchant(text, timestamp with time zone, boolean) TO service_role;

  EXECUTE $identity_ddl_16$
    CREATE FUNCTION card_app.identity_v1_owner(p_context jsonb, p_required boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_16$
    DECLARE
      v_now timestamptz; v_s card_app.wechat_sessions%ROWTYPE; v_merchant_id text; v_merchant jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_now:=card_app.identity_v1_context(p_context);
        IF p_context->'actor'->>'kind'='owner' THEN
          SELECT * INTO v_s FROM card_app.wechat_sessions
            WHERE app_id=p_context->'actor'->>'appId' AND token_digest=p_context->'actor'->>'tokenDigest'
              AND expires_at>v_now AND revoked_at IS NULL;
        END IF;
        IF v_s.token_digest IS NULL THEN
          IF p_required THEN PERFORM card_app.raise_business_error('merchant_session_required','default'); END IF;
          RETURN NULL;
        END IF;
        SELECT merchant_id INTO v_merchant_id FROM card_app.wechat_identities WHERE app_id=v_s.app_id AND open_id=v_s.open_id;
        IF v_merchant_id IS NOT NULL THEN v_merchant:=card_app.identity_v1_merchant(v_merchant_id,v_now,true); END IF;
        RETURN pg_catalog.jsonb_build_object('appId',v_s.app_id,'openId',v_s.open_id,
          'expiresAtMs',card_app.identity_v1_ms(v_s.expires_at),'merchant',v_merchant);
    END
    $identity_body_16$;
  $identity_ddl_16$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_owner(jsonb, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_owner(jsonb, boolean) TO service_role;

  EXECUTE $identity_ddl_17$
    CREATE FUNCTION card_app.identity_v1_request(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_17$
    DECLARE
      v_scope text; v_kind text; v_time timestamptz; v_issued timestamptz; v_canonical jsonb; v_existing card_app.operation_requests%ROWTYPE;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_time:=card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_shape(p_request,ARRAY['requestId','issuedAtMs','canonicalText','requestHash'],ARRAY['requestId','issuedAtMs','canonicalText','requestHash']);
        IF pg_catalog.jsonb_typeof(p_request->'requestId') IS DISTINCT FROM 'string'
          OR (p_request->>'requestId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR pg_catalog.jsonb_typeof(p_request->'requestHash') IS DISTINCT FROM 'string'
          OR (p_request->>'requestHash') !~ '^[0-9a-f]{64}$'
          OR pg_catalog.jsonb_typeof(p_request->'canonicalText') IS DISTINCT FROM 'string'
          OR pg_catalog.octet_length(p_request->>'canonicalText')>131072 THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        v_issued:=card_app.identity_v1_time(p_request->'issuedAtMs');
        BEGIN v_canonical:=(p_request->>'canonicalText')::jsonb;
        EXCEPTION WHEN invalid_text_representation THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END;
        IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_request->>'canonicalText','UTF8')),'hex')<>p_request->>'requestHash'
          OR v_canonical IS DISTINCT FROM pg_catalog.jsonb_build_object('v',1,'operation',p_operation,'actor',p_context->'actor','args',p_args,'issuedAtMs',p_request->'issuedAtMs') THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        v_kind:=p_context->'actor'->>'kind';
        v_scope:=CASE v_kind WHEN 'admin' THEN 'admin:' || (p_context->'actor'->>'epoch') || ':' || (p_context->'actor'->>'tokenDigest')
          WHEN 'owner' THEN 'owner:' || (p_context->'actor'->>'appId') || ':' || (p_context->'actor'->>'tokenDigest')
          WHEN 'service' THEN CASE WHEN p_operation='card_identity_v1_owner_session_create'
            THEN 'service:owner:' || (p_args->>'appId') || ':' || (p_args->>'openId') ELSE 'service:admin' END ELSE NULL END;
        IF v_scope IS NULL THEN PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default'); END IF;
        SELECT * INTO v_existing FROM card_app.operation_requests
          WHERE scope=v_scope AND operation=p_operation AND request_id=p_request->>'requestId';
        IF FOUND THEN
          IF v_existing.request_hash<>p_request->>'requestHash' THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
          RETURN v_existing.result;
        END IF;
        RETURN NULL;
    END
    $identity_body_17$;
  $identity_ddl_17$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_request(jsonb, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_request(jsonb, jsonb, jsonb, text) TO service_role;

  EXECUTE $identity_ddl_18$
    CREATE FUNCTION card_app.identity_v1_complete(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text, p_result jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_18$
    DECLARE
      v_scope text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
        v_scope:=CASE p_context->'actor'->>'kind'
          WHEN 'admin' THEN 'admin:' || (p_context->'actor'->>'epoch') || ':' || (p_context->'actor'->>'tokenDigest')
          WHEN 'owner' THEN 'owner:' || (p_context->'actor'->>'appId') || ':' || (p_context->'actor'->>'tokenDigest')
          WHEN 'service' THEN CASE WHEN p_operation='card_identity_v1_owner_session_create'
            THEN 'service:owner:' || (p_args->>'appId') || ':' || (p_args->>'openId') ELSE 'service:admin' END ELSE NULL END;
        IF v_scope IS NULL OR pg_catalog.jsonb_typeof(p_result) IS DISTINCT FROM 'object' THEN
          PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
        END IF;
        INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at)
          VALUES(v_scope,p_operation,p_request->>'requestId',p_request->>'requestHash',p_result,
            card_app.identity_v1_time(p_request->'issuedAtMs'),card_app.identity_v1_time(p_request->'issuedAtMs')+INTERVAL '24 hours');
        RETURN p_result;
    END
    $identity_body_18$;
  $identity_ddl_18$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_complete(jsonb, jsonb, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_complete(jsonb, jsonb, jsonb, text, jsonb) TO service_role;

  EXECUTE $identity_ddl_19$
    CREATE FUNCTION card_app.identity_v1_audit(p_action text, p_merchant_id text, p_now timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_19$
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
        INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES(p_action,p_merchant_id,p_now);
        DELETE FROM card_app.admin_audit WHERE id IN (SELECT id FROM card_app.admin_audit ORDER BY id DESC OFFSET 500);
    END
    $identity_body_19$;
  $identity_ddl_19$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_audit(text, text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_audit(text, text, timestamp with time zone) TO service_role;

  EXECUTE $identity_ddl_20$
    CREATE FUNCTION public.card_identity_v1_merchant_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_20$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_owner jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','withBound','appId']::text[],ARRAY['merchantId','withBound','appId']::text[]);
        v_now:=card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'withBound')='boolean' AND (p_args->'appId'='null'::jsonb OR (pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$')));
        v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
        IF p_context->'actor'->>'kind'='owner' THEN
          PERFORM card_app.identity_v1_valid(p_args->'withBound'='false'::jsonb AND p_args->'appId'='null'::jsonb);
          v_owner:=card_app.identity_v1_owner(p_context,true);
          IF v_owner->'merchant'->>'id' IS DISTINCT FROM v_id THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
          RETURN v_owner->'merchant';
        END IF;
        PERFORM card_app.identity_v1_admin(p_context);
        IF p_args->'withBound'='true'::jsonb THEN PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$'); END IF;
        v_result:=card_app.identity_v1_merchant(v_id,v_now,false);
        IF p_args->'withBound'='true'::jsonb THEN
          v_result:=v_result || pg_catalog.jsonb_build_object('bound',EXISTS(SELECT 1 FROM card_app.wechat_identities WHERE merchant_id=v_id AND app_id=p_args->>'appId'));
        END IF;
        RETURN v_result;
    END
    $identity_body_20$;
  $identity_ddl_20$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_merchant_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_merchant_get(jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_21$
    CREATE FUNCTION public.card_identity_v1_merchant_list(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_21$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_args,ARRAY['appId']::text[],ARRAY['appId']::text[]); PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$'); PERFORM card_app.identity_v1_admin(p_context); v_now:=card_app.identity_v1_context(p_context);
        RETURN COALESCE((SELECT pg_catalog.jsonb_agg(card_app.identity_v1_merchant(m.id,v_now,false)
          || pg_catalog.jsonb_build_object('bound',EXISTS(SELECT 1 FROM card_app.wechat_identities i WHERE i.merchant_id=m.id AND i.app_id=p_args->>'appId'))
          ORDER BY m.name COLLATE "C",m.id COLLATE "C") FROM card_app.merchants m),'[]'::jsonb);
    END
    $identity_body_21$;
  $identity_ddl_21$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_merchant_list(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_merchant_list(jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_22$
    CREATE FUNCTION public.card_identity_v1_merchant_create(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_22$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_name text; v_ui jsonb; v_expiry timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['id','name','sceneType','expireAtMs','uiConfig']::text[],ARRAY['id','name','sceneType','expireAtMs','uiConfig']::text[]);
        PERFORM card_app.identity_v1_admin(p_context); v_now:=card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'id')='string' AND (p_args->>'id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND p_args->'sceneType' IN ('"merchant"'::jsonb,'"personal"'::jsonb));
        v_id:=p_args->>'id'; v_name:=card_app.identity_v1_trim(p_args->>'name');
        IF pg_catalog.jsonb_typeof(p_args->'name') IS DISTINCT FROM 'string' OR v_name='' OR card_app.identity_v1_utf16_length(v_name)>100 THEN
          PERFORM card_app.raise_business_error('invalid_input','merchant_name_required');
        END IF;
        v_ui:=card_app.identity_v1_ui(p_args->'uiConfig'); v_expiry:=card_app.identity_v1_expiry(p_args->'expireAtMs');
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_merchant_create'); IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
        INSERT INTO card_app.merchants(id,name,scene_type,expire_at,ui_config,profile)
          VALUES(v_id,v_name,p_args->>'sceneType',v_expiry,v_ui,pg_catalog.jsonb_build_object('name',v_name,'description',''));
        PERFORM card_app.identity_v1_audit('merchant_created',v_id,v_now);
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_merchant_create',card_app.identity_v1_merchant(v_id,v_now,false));
    END
    $identity_body_22$;
  $identity_ddl_22$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_merchant_create(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_merchant_create(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_23$
    CREATE FUNCTION public.card_identity_v1_merchant_configure(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_23$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_patch jsonb; v_ui jsonb; v_expiry timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','patch']::text[],ARRAY['merchantId','patch']::text[]); PERFORM card_app.identity_v1_admin(p_context); v_now:=card_app.identity_v1_context(p_context);
        v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId'); v_patch:=p_args->'patch';
        PERFORM card_app.identity_v1_shape(v_patch,ARRAY['sceneType','expireAtMs','uiConfig'],ARRAY[]::text[]);
        PERFORM card_app.identity_v1_valid(v_patch<>'{}'::jsonb AND (NOT (v_patch ? 'sceneType') OR v_patch->'sceneType' IN ('"merchant"'::jsonb,'"personal"'::jsonb)));
        IF v_patch ? 'uiConfig' THEN v_ui:=card_app.identity_v1_ui(v_patch->'uiConfig'); END IF;
        IF v_patch ? 'expireAtMs' THEN v_expiry:=card_app.identity_v1_expiry(v_patch->'expireAtMs'); END IF;
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_merchant_configure'); IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
        PERFORM card_app.identity_v1_merchant(v_id,v_now,false);
        UPDATE card_app.merchants SET scene_type=CASE WHEN v_patch ? 'sceneType' THEN v_patch->>'sceneType' ELSE scene_type END,
          expire_at=CASE WHEN v_patch ? 'expireAtMs' THEN v_expiry ELSE expire_at END,
          ui_config=CASE WHEN v_patch ? 'uiConfig' THEN v_ui ELSE ui_config END,data_version=data_version+1 WHERE id=v_id;
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_merchant_configure',card_app.identity_v1_merchant(v_id,v_now,false));
    END
    $identity_body_23$;
  $identity_ddl_23$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_merchant_configure(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_merchant_configure(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_24$
    CREATE FUNCTION public.card_identity_v1_merchant_set_enabled(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_24$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_enabled boolean;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','enabled']::text[],ARRAY['merchantId','enabled']::text[]); PERFORM card_app.identity_v1_admin(p_context); v_now:=card_app.identity_v1_context(p_context);
        v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
        IF pg_catalog.jsonb_typeof(p_args->'enabled') IS DISTINCT FROM 'boolean' THEN PERFORM card_app.raise_business_error('invalid_input','enabled_boolean'); END IF;
        v_enabled:=(p_args->>'enabled')::boolean;
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_merchant_set_enabled'); IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
        v_result:=card_app.identity_v1_merchant(v_id,v_now,false);
        IF v_result->'enabled' IS DISTINCT FROM p_args->'enabled' THEN
          UPDATE card_app.merchants SET enabled=v_enabled WHERE id=v_id;
          PERFORM card_app.identity_v1_audit(CASE WHEN v_enabled THEN 'merchant_reactivated' ELSE 'merchant_disabled' END,v_id,v_now);
        END IF;
        IF NOT v_enabled THEN
          UPDATE card_app.wechat_sessions s SET revoked_at=v_now WHERE EXISTS(
            SELECT 1 FROM card_app.wechat_identities i WHERE i.app_id=s.app_id AND i.open_id=s.open_id AND i.merchant_id=v_id);
        END IF;
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_merchant_set_enabled',card_app.identity_v1_merchant(v_id,v_now,false));
    END
    $identity_body_24$;
  $identity_ddl_24$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_merchant_set_enabled(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_merchant_set_enabled(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_25$
    CREATE FUNCTION public.card_identity_v1_invite_issue(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_25$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_expiry timestamptz; v_invite card_app.activation_invites%ROWTYPE;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','appId','codeDigest','expiresAtMs']::text[],ARRAY['merchantId','appId','codeDigest','expiresAtMs']::text[]); PERFORM card_app.identity_v1_admin(p_context); v_now:=card_app.identity_v1_context(p_context);
        v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
        IF NOT (pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$') THEN PERFORM card_app.raise_business_error('invalid_input','wechat_app_configuration'); END IF;
        PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'codeDigest')='string' AND (p_args->>'codeDigest') ~ '^[0-9a-f]{64}$');
        v_expiry:=card_app.identity_v1_time(p_args->'expiresAtMs');
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_invite_issue');
        PERFORM card_app.identity_v1_valid(v_expiry=card_app.identity_v1_time(p_request->'issuedAtMs')+INTERVAL '24 hours');
        PERFORM card_app.identity_v1_merchant(v_id,v_now,true);
        IF v_replay IS NOT NULL THEN
          SELECT * INTO v_invite FROM card_app.activation_invites WHERE code_digest=p_args->>'codeDigest';
          IF NOT FOUND OR v_invite.merchant_id<>v_id OR v_invite.app_id<>p_args->>'appId' OR v_invite.used_at IS NOT NULL OR v_invite.expires_at<=v_now THEN
            PERFORM card_app.raise_business_error('invalid_invite','invalid_or_expired');
          END IF;
          RETURN v_replay;
        END IF;
        IF v_expiry<=v_now THEN PERFORM card_app.raise_business_error('invalid_invite','invalid_or_expired'); END IF;
        INSERT INTO card_app.activation_invites(code_digest,merchant_id,auth_kind,app_id,expires_at)
          VALUES(p_args->>'codeDigest',v_id,'wechat',p_args->>'appId',v_expiry);
        PERFORM card_app.identity_v1_audit('invite_issued',v_id,v_now);
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_invite_issue',pg_catalog.jsonb_build_object('expiresAtMs',card_app.identity_v1_ms(v_expiry)));
    END
    $identity_body_25$;
  $identity_ddl_25$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_invite_issue(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_invite_issue(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_26$
    CREATE FUNCTION public.card_identity_v1_owner_session_create(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_26$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_merchant_id text; v_merchant jsonb; v_expiry timestamptz; v_ttl numeric; v_session card_app.wechat_sessions%ROWTYPE;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['appId','openId','tokenDigest','ttlMs','expiresAtMs']::text[],ARRAY['appId','openId','tokenDigest','ttlMs','expiresAtMs']::text[]); PERFORM card_app.identity_v1_service(p_context); v_now:=card_app.identity_v1_context(p_context);
        IF NOT (pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$') OR pg_catalog.jsonb_typeof(p_args->'openId') IS DISTINCT FROM 'string' OR (p_args->>'openId') !~ '^[A-Za-z0-9_-]{1,128}$'
          OR pg_catalog.jsonb_typeof(p_args->'ttlMs') IS DISTINCT FROM 'number' THEN PERFORM card_app.raise_business_error('wechat_configuration_error','default'); END IF;
        v_ttl:=(p_args->>'ttlMs')::numeric;
        IF v_ttl<1 OR v_ttl>86400000 OR pg_catalog.trunc(v_ttl)<>v_ttl THEN PERFORM card_app.raise_business_error('wechat_configuration_error','default'); END IF;
        PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'tokenDigest')='string' AND (p_args->>'tokenDigest') ~ '^[0-9a-f]{64}$');
        v_expiry:=card_app.identity_v1_time(p_args->'expiresAtMs');
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_owner_session_create');
        PERFORM card_app.identity_v1_valid(v_expiry=card_app.identity_v1_time(p_request->'issuedAtMs')+v_ttl*INTERVAL '1 millisecond');
        SELECT merchant_id INTO v_merchant_id FROM card_app.wechat_identities WHERE app_id=p_args->>'appId' AND open_id=p_args->>'openId';
        IF v_merchant_id IS NOT NULL THEN v_merchant:=card_app.identity_v1_merchant(v_merchant_id,v_now,true); END IF;
        IF v_replay IS NOT NULL THEN
          SELECT * INTO v_session FROM card_app.wechat_sessions WHERE token_digest=p_args->>'tokenDigest' AND app_id=p_args->>'appId' AND open_id=p_args->>'openId'
            AND revoked_at IS NULL AND expires_at>v_now;
          IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_session_required','default'); END IF;
          RETURN pg_catalog.jsonb_build_object('expiresAtMs',card_app.identity_v1_ms(v_session.expires_at),'merchant',v_merchant);
        END IF;
        IF v_expiry<=v_now THEN PERFORM card_app.raise_business_error('merchant_session_required','default'); END IF;
        DELETE FROM card_app.wechat_sessions WHERE expires_at<=v_now OR revoked_at IS NOT NULL;
        INSERT INTO card_app.wechat_identities(app_id,open_id) VALUES(p_args->>'appId',p_args->>'openId') ON CONFLICT(app_id,open_id) DO NOTHING;
        INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at)
          VALUES(p_args->>'tokenDigest',p_args->>'appId',p_args->>'openId',card_app.identity_v1_time(p_request->'issuedAtMs'),v_expiry);
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_owner_session_create',pg_catalog.jsonb_build_object('expiresAtMs',card_app.identity_v1_ms(v_expiry),'merchant',v_merchant));
    END
    $identity_body_26$;
  $identity_ddl_26$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_owner_session_create(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_owner_session_create(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_27$
    CREATE FUNCTION public.card_identity_v1_owner_session_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_27$
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_args,ARRAY['appId','tokenDigest']::text[],ARRAY['appId','tokenDigest']::text[]); PERFORM card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid((pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$') AND (pg_catalog.jsonb_typeof(p_args->'tokenDigest')='string' AND (p_args->>'tokenDigest') ~ '^[0-9a-f]{64}$') AND (p_context->'actor'->>'kind'='owner' AND p_args->'appId'=p_context->'actor'->'appId' AND p_args->'tokenDigest'=p_context->'actor'->'tokenDigest'));
        RETURN card_app.identity_v1_owner(p_context,false);
    END
    $identity_body_27$;
  $identity_ddl_27$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_owner_session_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_owner_session_get(jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_28$
    CREATE FUNCTION public.card_identity_v1_invite_redeem(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_28$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_owner jsonb; v_invite card_app.activation_invites%ROWTYPE; v_changed bigint;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['appId','tokenDigest','codeDigest']::text[],ARRAY['appId','tokenDigest','codeDigest']::text[]); v_now:=card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid((pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$') AND (pg_catalog.jsonb_typeof(p_args->'tokenDigest')='string' AND (p_args->>'tokenDigest') ~ '^[0-9a-f]{64}$') AND (pg_catalog.jsonb_typeof(p_args->'codeDigest')='string' AND (p_args->>'codeDigest') ~ '^[0-9a-f]{64}$') AND (p_context->'actor'->>'kind'='owner' AND p_args->'appId'=p_context->'actor'->'appId' AND p_args->'tokenDigest'=p_context->'actor'->'tokenDigest'));
        v_owner:=card_app.identity_v1_owner(p_context,true);
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_invite_redeem');
        IF v_replay IS NOT NULL THEN
          IF v_owner->'merchant'->>'id' IS DISTINCT FROM v_replay->>'merchantId' OR NOT EXISTS(
            SELECT 1 FROM card_app.activation_invites WHERE code_digest=p_args->>'codeDigest' AND merchant_id=v_replay->>'merchantId'
              AND app_id=p_args->>'appId' AND used_at IS NOT NULL) THEN PERFORM card_app.raise_business_error('identity_already_bound','identity_changed'); END IF;
          RETURN v_replay;
        END IF;
        IF v_owner->'merchant'<>'null'::jsonb THEN PERFORM card_app.raise_business_error('identity_already_bound','wechat_bound'); END IF;
        SELECT * INTO v_invite FROM card_app.activation_invites WHERE code_digest=p_args->>'codeDigest' AND auth_kind='wechat' AND app_id=p_args->>'appId';
        IF NOT FOUND OR v_invite.used_at IS NOT NULL OR v_invite.expires_at<=v_now THEN PERFORM card_app.raise_business_error('invalid_invite','invalid_or_expired'); END IF;
        PERFORM card_app.identity_v1_merchant(v_invite.merchant_id,v_now,true);
        UPDATE card_app.wechat_identities SET merchant_id=v_invite.merchant_id WHERE app_id=p_args->>'appId' AND open_id=v_owner->>'openId' AND merchant_id IS NULL;
        GET DIAGNOSTICS v_changed=ROW_COUNT;
        IF v_changed<>1 THEN PERFORM card_app.raise_business_error('identity_already_bound','identity_changed'); END IF;
        UPDATE card_app.activation_invites SET used_at=v_now WHERE code_digest=p_args->>'codeDigest' AND used_at IS NULL AND expires_at>v_now;
        GET DIAGNOSTICS v_changed=ROW_COUNT;
        IF v_changed<>1 THEN PERFORM card_app.raise_business_error('invalid_invite','invalid_or_expired'); END IF;
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_invite_redeem',pg_catalog.jsonb_build_object('merchantId',v_invite.merchant_id));
    END
    $identity_body_28$;
  $identity_ddl_28$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_invite_redeem(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_invite_redeem(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_29$
    CREATE FUNCTION public.card_identity_v1_owner_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_29$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['appId','tokenDigest']::text[],ARRAY['appId','tokenDigest']::text[]); v_now:=card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid((pg_catalog.jsonb_typeof(p_args->'appId')='string' AND (p_args->>'appId') ~ '^wx[0-9a-f]{16}$') AND (pg_catalog.jsonb_typeof(p_args->'tokenDigest')='string' AND (p_args->>'tokenDigest') ~ '^[0-9a-f]{64}$') AND (p_context->'actor'->>'kind'='owner' AND p_args->'appId'=p_context->'actor'->'appId' AND p_args->'tokenDigest'=p_context->'actor'->'tokenDigest'));
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_owner_session_revoke'); IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
        UPDATE card_app.wechat_sessions SET revoked_at=v_now WHERE token_digest=p_args->>'tokenDigest' AND app_id=p_args->>'appId';
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_owner_session_revoke','{}'::jsonb);
    END
    $identity_body_29$;
  $identity_ddl_29$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_owner_session_revoke(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_owner_session_revoke(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_30$
    CREATE FUNCTION public.card_identity_v1_owner_sessions_revoke(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_30$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId']::text[],ARRAY['merchantId']::text[]); PERFORM card_app.identity_v1_admin(p_context); v_now:=card_app.identity_v1_context(p_context);
        v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_owner_sessions_revoke'); IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
        UPDATE card_app.wechat_sessions s SET revoked_at=v_now WHERE EXISTS(
          SELECT 1 FROM card_app.wechat_identities i WHERE i.app_id=s.app_id AND i.open_id=s.open_id AND i.merchant_id=v_id);
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_owner_sessions_revoke','{}'::jsonb);
    END
    $identity_body_30$;
  $identity_ddl_30$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_owner_sessions_revoke(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_owner_sessions_revoke(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_31$
    CREATE FUNCTION card_app.identity_v1_platform_text(p_value jsonb, p_field text) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_31$
    DECLARE
      v_text text; v_maximum integer;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_maximum:=CASE p_field WHEN 'wechat_id' THEN 64 WHEN 'phone' THEN 30 WHEN 'note' THEN 100 WHEN 'qr_id' THEN 128 ELSE NULL END;
        IF v_maximum IS NULL THEN PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default'); END IF;
        IF pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN PERFORM card_app.raise_business_error('invalid_platform_contact',p_field || '_text'); END IF;
        v_text:=card_app.identity_v1_trim(p_value #>> '{}');
        IF pg_catalog.length(v_text)>v_maximum OR v_text ~ '[\x01-\x1f\x7f]' THEN
          PERFORM card_app.raise_business_error('invalid_platform_contact',p_field || '_length');
        END IF;
        RETURN v_text;
    END
    $identity_body_31$;
  $identity_ddl_31$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_platform_text(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_platform_text(jsonb, text) TO service_role;

  EXECUTE $identity_ddl_32$
    CREATE FUNCTION card_app.identity_v1_platform() RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_32$
    DECLARE
      v_contact jsonb; v_qr text;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT platform_contact,qr_asset_id INTO v_contact,v_qr FROM card_app.system_settings WHERE id=1;
        IF v_contact IS NULL OR v_contact='null'::jsonb THEN RETURN pg_catalog.jsonb_build_object('saved',false,'contact',NULL); END IF;
        RETURN pg_catalog.jsonb_build_object('saved',true,'contact',v_contact || pg_catalog.jsonb_build_object('qrAssetId',v_qr));
    END
    $identity_body_32$;
  $identity_ddl_32$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_platform() FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_platform() TO service_role;

  EXECUTE $identity_ddl_33$
    CREATE FUNCTION public.card_identity_v1_platform_contact_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_33$
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_args,ARRAY['publicOnly']::text[],ARRAY['publicOnly']::text[]); PERFORM card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'publicOnly')='boolean');
        IF p_args->'publicOnly'='false'::jsonb THEN PERFORM card_app.identity_v1_admin(p_context);
        ELSE PERFORM card_app.identity_v1_valid(p_context->'actor'->>'kind' IN ('public','admin'));
          IF p_context->'actor'->>'kind'='admin' THEN PERFORM card_app.identity_v1_admin(p_context); END IF;
        END IF;
        RETURN card_app.identity_v1_platform();
    END
    $identity_body_33$;
  $identity_ddl_33$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_platform_contact_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_platform_contact_get(jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_34$
    CREATE FUNCTION public.card_identity_v1_platform_contact_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_34$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_wechat text; v_phone text; v_note text; v_qr text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['wechatId','phone','note','qrAssetId']::text[],ARRAY['wechatId','phone','note','qrAssetId']::text[]); PERFORM card_app.identity_v1_admin(p_context);
        v_wechat:=card_app.identity_v1_platform_text(p_args->'wechatId','wechat_id');
        v_phone:=card_app.identity_v1_platform_text(p_args->'phone','phone');
        v_note:=card_app.identity_v1_platform_text(p_args->'note','note');
        IF v_wechat<>'' AND v_wechat !~ '^[A-Za-z0-9_-]+$' THEN PERFORM card_app.raise_business_error('invalid_platform_contact','wechat_id_format'); END IF;
        IF v_phone<>'' AND v_phone !~ '^\+?[0-9][0-9 ()-]{3,27}[0-9]$' THEN PERFORM card_app.raise_business_error('invalid_platform_contact','phone_format'); END IF;
        IF p_args->'qrAssetId'<>'null'::jsonb THEN v_qr:=NULLIF(card_app.identity_v1_platform_text(p_args->'qrAssetId','qr_id'),''); END IF;
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_platform_contact_save'); IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
        IF v_qr IS NOT NULL AND NOT EXISTS(SELECT 1 FROM card_app.platform_media WHERE id=v_qr) THEN
          PERFORM card_app.raise_business_error('invalid_platform_contact','qr_missing');
        END IF;
        INSERT INTO card_app.system_settings(id,platform_contact,qr_asset_id,auth_kind)
          VALUES(1,pg_catalog.jsonb_build_object('wechatId',v_wechat,'phone',v_phone,'note',v_note),v_qr,'wechat')
          ON CONFLICT(id) DO UPDATE SET platform_contact=EXCLUDED.platform_contact,qr_asset_id=EXCLUDED.qr_asset_id;
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_platform_contact_save',card_app.identity_v1_platform());
    END
    $identity_body_34$;
  $identity_ddl_34$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_platform_contact_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_platform_contact_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_35$
    CREATE FUNCTION card_app.identity_v1_queue(p_mode text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_35$
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_valid(p_mode IS NULL OR p_mode IN ('simulated','wecom'));
        RETURN (SELECT pg_catalog.jsonb_build_object(
          'pending',count(*) FILTER (WHERE state='pending' AND attempts=0),
          'retrying',count(*) FILTER (WHERE state='pending' AND attempts>0),
          'sending',count(*) FILTER (WHERE state='sending'),'delivered',count(*) FILTER (WHERE state='delivered'),
          'failed',count(*) FILTER (WHERE state='failed'),'unknown',count(*) FILTER (WHERE state='unknown'),
          'cancelled',count(*) FILTER (WHERE state='cancelled'),
          'nextAttemptAt',card_app.identity_v1_ms(min(available_at) FILTER (WHERE state='pending')))
          FROM card_app.notification_outbox WHERE kind='lead' AND (p_mode IS NULL OR mode=p_mode));
    END
    $identity_body_35$;
  $identity_ddl_35$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_queue(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_queue(text) TO service_role;

  EXECUTE $identity_ddl_36$
    CREATE FUNCTION public.card_identity_v1_admin_operations_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_36$
    DECLARE
      v_storage jsonb; v_channels jsonb; v_audit jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_args,ARRAY[]::text[],ARRAY[]::text[]); PERFORM card_app.identity_v1_admin(p_context);
        SELECT pg_catalog.jsonb_build_object(
          'databaseBytes',(SELECT COALESCE(sum(pg_catalog.pg_total_relation_size(c.oid)),0) FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r'),
          'mediaCount',count(*),'mediaBytes',COALESCE(sum(bytes+CASE WHEN pg_catalog.jsonb_typeof(objects->'poster'->'bytes')='number'
              AND (objects->'poster'->>'bytes') ~ '^[0-9]{1,15}$' THEN (objects->'poster'->>'bytes')::bigint ELSE 0 END),0),
          'imageCount',count(*) FILTER(WHERE kind='image'),'videoCount',count(*) FILTER(WHERE kind='video'))
        INTO v_storage FROM card_app.merchant_media;
        v_channels:=pg_catalog.jsonb_build_object('simulated',card_app.identity_v1_queue('simulated'));
        IF EXISTS(SELECT 1 FROM card_app.notification_settings WHERE mode='wecom')
          OR EXISTS(SELECT 1 FROM card_app.notification_outbox WHERE mode='wecom' AND kind='lead') THEN
          v_channels:=v_channels || pg_catalog.jsonb_build_object('wecom',card_app.identity_v1_queue('wecom'));
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('action',action,'merchantId',merchant_id,
          'at',card_app.identity_v1_ms(occurred_at)) ORDER BY id DESC),'[]'::jsonb) INTO v_audit
          FROM(SELECT id,action,merchant_id,occurred_at FROM card_app.admin_audit ORDER BY id DESC LIMIT 20) recent;
        RETURN pg_catalog.jsonb_build_object('storage',v_storage,'notifications',card_app.identity_v1_queue(NULL),
          'notificationChannels',v_channels,'audit',v_audit);
    END
    $identity_body_36$;
  $identity_ddl_36$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_admin_operations_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_admin_operations_get(jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_37$
    CREATE FUNCTION public.card_identity_v1_admin_credentials_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_37$
    DECLARE
      v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_args,ARRAY[]::text[],ARRAY[]::text[]); PERFORM card_app.identity_v1_service(p_context);
        SELECT pg_catalog.jsonb_build_object('username',username,'verifier',password_verifier,'source',credential_source,
          'epoch',credential_epoch,'policy',session_policy) INTO v_result FROM card_admin.admin_credentials WHERE id=1;
        RETURN v_result;
    END
    $identity_body_37$;
  $identity_ddl_37$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_admin_credentials_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_admin_credentials_get(jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_38$
    CREATE FUNCTION public.card_identity_v1_admin_credentials_configure(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_38$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_current card_admin.admin_credentials%ROWTYPE; v_policy jsonb; v_username text; v_ttl numeric;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['expectedEpoch','newEpoch','username','verifier','source','policy']::text[],ARRAY['expectedEpoch','newEpoch','username','verifier','source','policy']::text[]); PERFORM card_app.identity_v1_service(p_context);
        PERFORM card_app.identity_v1_valid((p_args->'expectedEpoch'='null'::jsonb OR (pg_catalog.jsonb_typeof(p_args->'expectedEpoch')='string' AND (p_args->>'expectedEpoch') ~ '^[A-Za-z0-9_-]{43}$')) AND (pg_catalog.jsonb_typeof(p_args->'newEpoch')='string' AND (p_args->>'newEpoch') ~ '^[A-Za-z0-9_-]{43}$')
          AND (p_args->'expectedEpoch'='null'::jsonb OR p_args->'newEpoch'<>p_args->'expectedEpoch')
          AND p_args->'source' IN ('"password"'::jsonb,'"hash"'::jsonb)
          AND pg_catalog.jsonb_typeof(p_args->'username')='string'
          AND pg_catalog.jsonb_typeof(p_args->'verifier')='string'
          AND (p_args->>'verifier') ~ '^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{21}[AQgw]\$[A-Za-z0-9_-]{85}[AQgw]$');
        v_username:=card_app.identity_v1_trim(p_args->>'username');
        PERFORM card_app.identity_v1_valid(v_username<>'' AND card_app.identity_v1_utf16_length(v_username)<=100 AND v_username !~ '[\x01-\x1f\x7f]');
        v_policy:=p_args->'policy';
        PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(v_policy)='array');
        PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_array_length(v_policy)=2 AND (v_policy->0='null'::jsonb OR pg_catalog.jsonb_typeof(v_policy->0)='string')
          AND pg_catalog.jsonb_typeof(v_policy->1)='number');
        v_ttl:=(v_policy->>1)::numeric;
        PERFORM card_app.identity_v1_valid(v_ttl>=1 AND v_ttl<=86400000 AND pg_catalog.trunc(v_ttl)=v_ttl);
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_admin_credentials_configure');
        SELECT * INTO v_current FROM card_admin.admin_credentials WHERE id=1 FOR UPDATE;
        IF v_replay IS NOT NULL THEN
          IF v_current.credential_epoch IS DISTINCT FROM p_args->>'newEpoch' OR v_current.username IS DISTINCT FROM v_username
            OR v_current.password_verifier IS DISTINCT FROM p_args->>'verifier' OR v_current.credential_source IS DISTINCT FROM p_args->>'source'
            OR v_current.session_policy IS DISTINCT FROM v_policy THEN PERFORM card_admin.identity_v1_raise_error('admin_store_unavailable','default'); END IF;
          RETURN v_replay;
        END IF;
        IF v_current.credential_epoch IS DISTINCT FROM p_args->>'expectedEpoch' THEN PERFORM card_admin.identity_v1_raise_error('admin_store_unavailable','default'); END IF;
        INSERT INTO card_admin.admin_credentials(id,username,password_verifier,credential_source,credential_epoch,session_policy)
          VALUES(1,v_username,p_args->>'verifier',p_args->>'source',p_args->>'newEpoch',v_policy)
          ON CONFLICT(id) DO UPDATE SET username=EXCLUDED.username,password_verifier=EXCLUDED.password_verifier,
            credential_source=EXCLUDED.credential_source,credential_epoch=EXCLUDED.credential_epoch,session_policy=EXCLUDED.session_policy;
        DELETE FROM card_admin.admin_sessions;
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_admin_credentials_configure',pg_catalog.jsonb_build_object('epoch',p_args->>'newEpoch'));
    END
    $identity_body_38$;
  $identity_ddl_38$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_admin_credentials_configure(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_admin_credentials_configure(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_39$
    CREATE FUNCTION public.card_identity_v1_admin_session_create(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_39$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_current card_admin.admin_credentials%ROWTYPE; v_expiry timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['expectedEpoch','tokenDigest','previousDigest','expiresAtMs']::text[],ARRAY['expectedEpoch','tokenDigest','previousDigest','expiresAtMs']::text[]); PERFORM card_app.identity_v1_service(p_context); v_now:=card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid((pg_catalog.jsonb_typeof(p_args->'expectedEpoch')='string' AND (p_args->>'expectedEpoch') ~ '^[A-Za-z0-9_-]{43}$') AND (pg_catalog.jsonb_typeof(p_args->'tokenDigest')='string' AND (p_args->>'tokenDigest') ~ '^[0-9a-f]{64}$') AND (p_args->'previousDigest'='null'::jsonb OR (pg_catalog.jsonb_typeof(p_args->'previousDigest')='string' AND (p_args->>'previousDigest') ~ '^[0-9a-f]{64}$')));
        v_expiry:=card_app.identity_v1_time(p_args->'expiresAtMs');
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_admin_session_create');
        SELECT * INTO v_current FROM card_admin.admin_credentials WHERE id=1 FOR UPDATE;
        IF NOT FOUND OR v_current.credential_epoch<>p_args->>'expectedEpoch' THEN PERFORM card_admin.identity_v1_raise_error('admin_store_unavailable','default'); END IF;
        PERFORM card_app.identity_v1_valid(v_expiry=card_app.identity_v1_time(p_request->'issuedAtMs')+(v_current.session_policy->>1)::numeric*INTERVAL '1 millisecond');
        IF v_replay IS NOT NULL THEN
          IF NOT EXISTS(SELECT 1 FROM card_admin.admin_sessions WHERE token_digest=p_args->>'tokenDigest' AND credential_epoch=v_current.credential_epoch
            AND expires_at>v_now AND expires_at=v_expiry) THEN PERFORM card_admin.identity_v1_raise_error('admin_store_unavailable','default'); END IF;
          RETURN v_replay;
        END IF;
        IF v_expiry<=v_now THEN PERFORM card_admin.identity_v1_raise_error('admin_store_unavailable','default'); END IF;
        DELETE FROM card_admin.admin_sessions WHERE expires_at<=v_now OR token_digest=p_args->>'previousDigest';
        INSERT INTO card_admin.admin_sessions(token_digest,credential_epoch,created_at,expires_at)
          VALUES(p_args->>'tokenDigest',v_current.credential_epoch,card_app.identity_v1_time(p_request->'issuedAtMs'),v_expiry);
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_admin_session_create',pg_catalog.jsonb_build_object('expiresAtMs',card_app.identity_v1_ms(v_expiry),'admin',pg_catalog.jsonb_build_object('id',v_current.username,'displayName',v_current.username)));
    END
    $identity_body_39$;
  $identity_ddl_39$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_admin_session_create(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_admin_session_create(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_40$
    CREATE FUNCTION public.card_identity_v1_admin_session_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_40$
    DECLARE
      v_now timestamptz; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_shape(p_args,ARRAY['expectedEpoch','tokenDigest']::text[],ARRAY['expectedEpoch','tokenDigest']::text[]); PERFORM card_app.identity_v1_service(p_context); v_now:=card_app.identity_v1_context(p_context);
        PERFORM card_app.identity_v1_valid((pg_catalog.jsonb_typeof(p_args->'expectedEpoch')='string' AND (p_args->>'expectedEpoch') ~ '^[A-Za-z0-9_-]{43}$') AND (pg_catalog.jsonb_typeof(p_args->'tokenDigest')='string' AND (p_args->>'tokenDigest') ~ '^[0-9a-f]{64}$'));
        SELECT pg_catalog.jsonb_build_object('expiresAtMs',card_app.identity_v1_ms(s.expires_at),
          'admin',pg_catalog.jsonb_build_object('id',c.username,'displayName',c.username)) INTO v_result
          FROM card_admin.admin_sessions s JOIN card_admin.admin_credentials c ON c.id=1 AND c.credential_epoch=s.credential_epoch
          WHERE s.token_digest=p_args->>'tokenDigest' AND s.credential_epoch=p_args->>'expectedEpoch' AND s.expires_at>v_now;
        RETURN v_result;
    END
    $identity_body_40$;
  $identity_ddl_40$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_admin_session_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_admin_session_get(jsonb, jsonb) TO service_role;

  EXECUTE $identity_ddl_41$
    CREATE FUNCTION public.card_identity_v1_admin_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $identity_body_41$
    DECLARE
      v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      
        PERFORM card_app.identity_v1_shape(p_args,ARRAY['tokenDigest']::text[],ARRAY['tokenDigest']::text[]); PERFORM card_app.identity_v1_service(p_context); PERFORM card_app.identity_v1_valid(pg_catalog.jsonb_typeof(p_args->'tokenDigest')='string' AND (p_args->>'tokenDigest') ~ '^[0-9a-f]{64}$');
        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_admin_session_revoke'); IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
        DELETE FROM card_admin.admin_sessions WHERE token_digest=p_args->>'tokenDigest';
        RETURN card_app.identity_v1_complete(p_context,p_args,p_request,'card_identity_v1_admin_session_revoke','{}'::jsonb);
    END
    $identity_body_41$;
  $identity_ddl_41$;
  REVOKE ALL ON FUNCTION public.card_identity_v1_admin_session_revoke(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_identity_v1_admin_session_revoke(jsonb, jsonb, jsonb) TO service_role;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261130113000','card_identity',1,21);
END
$card_identity$;
