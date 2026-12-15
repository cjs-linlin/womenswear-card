-- card_mobile_identity / contract 2 / 27 application tables.
-- Additive mobile identity tables, strict mobile actor context and auth RPC.
-- Existing migrations stay byte-for-byte unchanged.
BEGIN;
DO $card_mobile_identity$
DECLARE
  v_chain integer;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_IDENTITY_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261214010000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000',
    '20261130123000','20261130124000','20261201090000','20261201091000','20261201093000',
    '20261201100000','20261201100100','20261201120000','20261201123000','20261201130000',
    '20261201133000','20261201140000','20261201143000','20261201150000','20261201153000',
    '20261211100000','20261211101000','20261211102000','20261211103000','20261211104000',
    '20261211110000','20261211112000','20261212010000','20261212020000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 29 OR v_chain <> 29
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261212020000'
      AND name='card_ui4_brand_header' AND schema_contract_version=2 AND application_table_count=24) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_IDENTITY_GUARD';
  END IF;
  IF pg_catalog.to_regclass('card_app.merchant_mobile_credentials') IS NOT NULL
    OR pg_catalog.to_regclass('card_app.merchant_mobile_sessions') IS NOT NULL
    OR pg_catalog.to_regclass('card_app.mobile_featured_links') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='card_app' AND p.proname IN ('mobile_v1_raise_error','mobile_v1_reject_legacy',
          'mobile_v1_shape','mobile_v1_phone','mobile_v1_iso','mobile_v1_merchant','mobile_v1_session',
          'mobile_v1_authorize','mobile_v1_summary','mobile_v1_complete','mobile_v1_merchant_status'))
        OR (n.nspname='public' AND p.proname='card_mobile_v1_auth')) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_IDENTITY_GUARD';
  END IF;

  ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_application_table_count_check;
  ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_application_table_count_check CHECK(application_table_count BETWEEN 21 AND 30);

  CREATE TABLE card_app.merchant_mobile_credentials (
    merchant_id text COLLATE "C" NOT NULL PRIMARY KEY REFERENCES card_app.merchants(id),
    phone text NOT NULL,
    password_verifier text NOT NULL,
    credential_epoch text NOT NULL,
    updated_at timestamptz NOT NULL,
    CONSTRAINT merchant_mobile_credentials_phone_key UNIQUE(phone),
    CONSTRAINT merchant_mobile_credentials_phone_check CHECK (phone ~ '^1[3-9][0-9]{9}$'),
    CONSTRAINT merchant_mobile_credentials_verifier_check CHECK (password_verifier ~ '^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{21}[AQgw]\$[A-Za-z0-9_-]{85}[AQgw]$'),
    CONSTRAINT merchant_mobile_credentials_epoch_check CHECK (credential_epoch ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  );

  CREATE TABLE card_app.merchant_mobile_sessions (
    token_digest text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    credential_epoch text NOT NULL,
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz NULL,
    CONSTRAINT merchant_mobile_sessions_merchant_fk FOREIGN KEY(merchant_id) REFERENCES card_app.merchants(id),
    CONSTRAINT merchant_mobile_sessions_digest_check CHECK (token_digest ~ '^[0-9a-f]{64}$'),
    CONSTRAINT merchant_mobile_sessions_epoch_check CHECK (credential_epoch ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    CONSTRAINT merchant_mobile_sessions_ttl_check CHECK (expires_at = created_at + INTERVAL '30 days'),
    CONSTRAINT merchant_mobile_sessions_revoked_check CHECK (revoked_at IS NULL OR revoked_at >= created_at)
  );
  CREATE INDEX merchant_mobile_sessions_merchant_idx ON card_app.merchant_mobile_sessions(merchant_id);
  CREATE INDEX merchant_mobile_sessions_expiry_idx ON card_app.merchant_mobile_sessions(expires_at);

  CREATE TABLE card_app.mobile_featured_links (
    merchant_id text COLLATE "C" NOT NULL,
    product_id text COLLATE "C" NOT NULL,
    item_id text COLLATE "C" NOT NULL,
    PRIMARY KEY(merchant_id, product_id),
    CONSTRAINT mobile_featured_links_merchant_item_unique UNIQUE(merchant_id, item_id),
    CONSTRAINT mobile_featured_links_item_check CHECK (item_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT mobile_featured_links_product_fk FOREIGN KEY(merchant_id, product_id) REFERENCES card_app.catalog_products(merchant_id, id)
  );

  ALTER TABLE card_app.merchant_mobile_credentials ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.merchant_mobile_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.mobile_featured_links ENABLE ROW LEVEL SECURITY;
  CREATE POLICY merchant_mobile_credentials_service ON card_app.merchant_mobile_credentials TO service_role USING(true) WITH CHECK(true);
  CREATE POLICY merchant_mobile_sessions_service ON card_app.merchant_mobile_sessions TO service_role USING(true) WITH CHECK(true);
  CREATE POLICY mobile_featured_links_service ON card_app.mobile_featured_links TO service_role USING(true) WITH CHECK(true);
  REVOKE ALL ON card_app.merchant_mobile_credentials, card_app.merchant_mobile_sessions, card_app.mobile_featured_links FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON card_app.merchant_mobile_credentials, card_app.merchant_mobile_sessions, card_app.mobile_featured_links TO service_role;

  EXECUTE $mobile_ddl_0$
    CREATE FUNCTION card_app.mobile_v1_raise_error(p_code text, p_message_key text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_0$
    DECLARE
      v_status integer;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT e.status INTO v_status FROM (VALUES
        ('mobile_rpc_invalid','default',400),
        ('invalid_mobile_input','default',400),
        ('mobile_session_required','default',401),
        ('mobile_login_failed','default',401),
        ('mobile_phone_in_use','default',409),
        ('mobile_featured_unavailable','default',409),
        ('mobile_featured_full','default',409)
      ) AS e(code,message_key,status) WHERE e.code=p_code AND e.message_key=p_message_key;
      IF v_status IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='MOBILE_ERROR_PROTOCOL_INVALID';
      END IF;
      RAISE EXCEPTION USING ERRCODE='PT'||v_status::text,
        MESSAGE='CARD_ERROR_V1:'||pg_catalog.jsonb_build_object('code',p_code,'messageKey',p_message_key)::text;
    END
    $mobile_body_0$;
  $mobile_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_raise_error(text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_raise_error(text, text) TO service_role;

  EXECUTE $mobile_ddl_1$
    CREATE FUNCTION card_app.mobile_v1_reject_legacy(p_context jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_1$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF pg_catalog.jsonb_typeof(p_context)='object' AND p_context->'actor'->>'kind'='mobile' THEN
        PERFORM card_app.identity_v1_raise_error('identity_rpc_invalid','default');
      END IF;
    END
    $mobile_body_1$;
  $mobile_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_reject_legacy(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_reject_legacy(jsonb) TO service_role;

  EXECUTE $mobile_ddl_2$
    CREATE FUNCTION card_app.mobile_v1_shape(p_value jsonb, p_allowed text[], p_required text[]) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_2$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'object'
        OR p_allowed IS NULL OR p_required IS NULL THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE NOT (k=ANY(p_allowed)))
        OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_required) k WHERE NOT (p_value ? k)) THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
    END
    $mobile_body_2$;
  $mobile_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_shape(jsonb, text[], text[]) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_shape(jsonb, text[], text[]) TO service_role;

  EXECUTE $mobile_ddl_3$
    CREATE FUNCTION card_app.mobile_v1_phone(p_value jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_3$
    DECLARE
      v_phone text;
    BEGIN
      PERFORM card_app.assert_service_role();
      IF pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_phone:=card_app.identity_v1_trim(p_value #>> '{}');
      IF v_phone !~ '^1[3-9][0-9]{9}$' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      RETURN v_phone;
    END
    $mobile_body_3$;
  $mobile_ddl_3$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_phone(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_phone(jsonb) TO service_role;

  EXECUTE $mobile_ddl_4$
    CREATE FUNCTION card_app.mobile_v1_iso(p_time timestamp with time zone) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_4$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_time IS NULL THEN RETURN NULL; END IF;
      RETURN pg_catalog.to_char(p_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    END
    $mobile_body_4$;
  $mobile_ddl_4$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_iso(timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_iso(timestamp with time zone) TO service_role;

  EXECUTE $mobile_ddl_5$
    CREATE FUNCTION card_app.mobile_v1_merchant(p_id text, p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_5$
    DECLARE
      v_m card_app.merchants%ROWTYPE;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT * INTO v_m FROM card_app.merchants WHERE id=p_id;
      IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      RETURN pg_catalog.jsonb_build_object('id',v_m.id,'name',v_m.name,'enabled',v_m.enabled,'sceneType',v_m.scene_type,
        'expireAt',card_app.mobile_v1_iso(v_m.expire_at),
        'isExpired',(v_m.expire_at IS NOT NULL AND v_m.expire_at<=p_now),
        'uiConfig',card_app.content_v1_ui(v_m.scene_type,v_m.ui_config));
    END
    $mobile_body_5$;
  $mobile_ddl_5$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_merchant(text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_merchant(text, timestamp with time zone) TO service_role;

  EXECUTE $mobile_ddl_6$
    CREATE FUNCTION card_app.mobile_v1_session(p_context jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_6$
    DECLARE
      v_now timestamptz; v_digest text; v_mid text; v_epoch text; v_expires timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_now:=card_app.identity_v1_context(p_context);
      IF p_context->'actor'->>'kind' IS DISTINCT FROM 'mobile' THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_session_required','default');
      END IF;
      v_digest:=p_context->'actor'->>'tokenDigest';
      SELECT s.merchant_id,s.credential_epoch,s.expires_at INTO v_mid,v_epoch,v_expires
        FROM card_app.merchant_mobile_sessions s
        JOIN card_app.merchant_mobile_credentials c ON c.merchant_id=s.merchant_id
        JOIN card_app.merchants m ON m.id=s.merchant_id
        WHERE s.token_digest=v_digest AND s.revoked_at IS NULL AND s.expires_at>v_now
          AND s.credential_epoch=c.credential_epoch AND m.enabled
          AND (m.expire_at IS NULL OR m.expire_at>v_now);
      IF NOT FOUND THEN RETURN NULL; END IF;
      RETURN pg_catalog.jsonb_build_object('merchantId',v_mid,'credentialEpoch',v_epoch,'tokenDigest',v_digest,
        'expiresAt',card_app.mobile_v1_iso(v_expires));
    END
    $mobile_body_6$;
  $mobile_ddl_6$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_session(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_session(jsonb) TO service_role;

  EXECUTE $mobile_ddl_7$
    CREATE FUNCTION card_app.mobile_v1_authorize(p_context jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_7$
    DECLARE
      v_session jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_session:=card_app.mobile_v1_session(p_context);
      IF v_session IS NULL THEN PERFORM card_app.mobile_v1_raise_error('mobile_session_required','default'); END IF;
      RETURN v_session;
    END
    $mobile_body_7$;
  $mobile_ddl_7$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_authorize(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_authorize(jsonb) TO service_role;

  EXECUTE $mobile_ddl_8$
    CREATE FUNCTION card_app.mobile_v1_summary(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_8$
    DECLARE
      v_phone text; v_updated timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      IF NOT EXISTS (SELECT 1 FROM card_app.merchants WHERE id=p_merchant_id) THEN
        PERFORM card_app.raise_business_error('merchant_not_found','default');
      END IF;
      SELECT phone,updated_at INTO v_phone,v_updated FROM card_app.merchant_mobile_credentials WHERE merchant_id=p_merchant_id;
      IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('configured',false,'phone','','updatedAt',NULL);
      END IF;
      RETURN pg_catalog.jsonb_build_object('configured',true,'phone',v_phone,'updatedAt',card_app.mobile_v1_iso(v_updated));
    END
    $mobile_body_8$;
  $mobile_ddl_8$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_summary(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_summary(text) TO service_role;

  EXECUTE $mobile_ddl_9$
    CREATE FUNCTION card_app.mobile_v1_complete(p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_9$
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      IF p_scope IS NULL OR p_scope NOT LIKE 'business:%' OR pg_catalog.octet_length(p_scope)>2048
        OR p_operation IS NULL OR p_operation !~ '^card_[a-z_][a-z0-9_]{0,57}$'
        OR p_now IS NULL OR pg_catalog.jsonb_typeof(p_result) IS DISTINCT FROM 'object'
        OR pg_catalog.octet_length(p_result::text)>4194304
        OR p_result ?| ARRAY['token','inviteCode','password','verifier','secret','secretHex','contact','answers','canonicalText']
        OR pg_catalog.jsonb_typeof(p_request->'requestId') IS DISTINCT FROM 'string'
        OR pg_catalog.jsonb_typeof(p_request->'requestHash') IS DISTINCT FROM 'string'
        OR (p_request->>'requestId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        OR (p_request->>'requestHash') !~ '^[0-9a-f]{64}$' THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at)
        VALUES(p_scope,p_operation,p_request->>'requestId',p_request->>'requestHash',p_result,p_now,p_now+INTERVAL '24 hours');
    END
    $mobile_body_9$;
  $mobile_ddl_9$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_complete(text, text, jsonb, jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_complete(text, text, jsonb, jsonb, timestamp with time zone) TO service_role;

  EXECUTE $mobile_ddl_10$
    CREATE FUNCTION card_app.mobile_v1_merchant_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $mobile_body_10$
    DECLARE
      v_now timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_now:=pg_catalog.clock_timestamp();
      IF NOT OLD.enabled
        OR (OLD.expire_at IS NOT NULL AND OLD.expire_at<=v_now)
        OR NOT NEW.enabled
        OR (NEW.expire_at IS NOT NULL AND NEW.expire_at<=v_now) THEN
        UPDATE card_app.merchant_mobile_sessions SET revoked_at=COALESCE(revoked_at,v_now)
          WHERE merchant_id=NEW.id AND revoked_at IS NULL;
      END IF;
      RETURN NEW;
    END
    $mobile_body_10$;
  $mobile_ddl_10$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_merchant_status() FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_merchant_status() TO service_role;
  CREATE TRIGGER mobile_merchant_status_revoke
    AFTER UPDATE OF enabled, expire_at ON card_app.merchants
    FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_merchant_status();

  CREATE OR REPLACE FUNCTION card_app.identity_v1_context(p_context jsonb) RETURNS timestamp with time zone
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $mobile_body_11$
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
        ELSIF v_kind='mobile' THEN
          PERFORM card_app.identity_v1_shape(v_actor,ARRAY['kind','tokenDigest'],ARRAY['kind','tokenDigest']);
          IF pg_catalog.jsonb_typeof(v_actor->'tokenDigest') IS DISTINCT FROM 'string'
            OR (v_actor->>'tokenDigest') !~ '^[0-9a-f]{64}$' THEN
            PERFORM card_app.mobile_v1_raise_error('mobile_session_required','default');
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
    $mobile_body_11$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_context(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_context(jsonb) TO service_role;

  EXECUTE $mobile_ddl_12$
    CREATE FUNCTION public.card_mobile_v1_auth(p_context jsonb, p_args jsonb, p_request jsonb DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    SET statement_timeout = '35s'
    SET lock_timeout = '30s'
    AS $mobile_body_12$
    DECLARE
      v_now timestamptz; v_op text; v_input jsonb; v_value jsonb; v_sess jsonb; v_mid text;
      v_phone text; v_verifier text; v_epoch text; v_scope text; v_replay jsonb; v_digest text;
      v_issued timestamptz; v_expires timestamptz;
      v_cred card_app.merchant_mobile_credentials%ROWTYPE;
      v_session card_app.merchant_mobile_sessions%ROWTYPE;
      v_merchant card_app.merchants%ROWTYPE;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_now:=card_app.identity_v1_context(p_context);
      IF p_args IS NULL OR pg_catalog.jsonb_typeof(p_args) IS DISTINCT FROM 'object'
        OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_args) k WHERE k NOT IN ('operation','input'))
        OR NOT (p_args ? 'operation') OR NOT (p_args ? 'input')
        OR pg_catalog.jsonb_typeof(p_args->'operation') IS DISTINCT FROM 'string'
        OR pg_catalog.jsonb_typeof(p_args->'input') IS DISTINCT FROM 'object' THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
      END IF;
      v_op:=p_args->>'operation'; v_input:=p_args->'input';
      IF v_op NOT IN ('credentials.summary','credentials.set','login.prepare','login.commit','session.get','session.logout') THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
      END IF;
      IF v_op IN ('credentials.summary','login.prepare','session.get') THEN
        IF NOT (p_request IS NULL OR p_request='null'::jsonb) THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
        END IF;
      ELSE
        IF p_request IS NULL OR pg_catalog.jsonb_typeof(p_request) IS DISTINCT FROM 'object' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
        END IF;
        IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_request) k WHERE k NOT IN ('requestId','issuedAtMs','canonicalText','requestHash'))
          OR NOT (p_request ?& ARRAY['requestId','issuedAtMs','canonicalText','requestHash']) THEN
          PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
        END IF;
      END IF;

      IF v_op='credentials.summary' THEN
        PERFORM card_app.identity_v1_admin(p_context);
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['merchantId'],ARRAY['merchantId']);
        v_mid:=card_app.identity_v1_merchant_id(v_input->'merchantId');
        v_value:=card_app.mobile_v1_summary(v_mid);
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
      ELSIF v_op='credentials.set' THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
        p_context:=card_app.identity_v1_fresh_context(p_context);
        PERFORM card_app.identity_v1_admin(p_context);
        v_now:=card_app.identity_v1_context(p_context);
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['merchantId','phone','verifier','epoch'],ARRAY['merchantId','phone','verifier','epoch']);
        v_mid:=card_app.identity_v1_merchant_id(v_input->'merchantId');
        v_phone:=card_app.mobile_v1_phone(v_input->'phone');
        IF pg_catalog.jsonb_typeof(v_input->'verifier') IS DISTINCT FROM 'string'
          OR (v_input->>'verifier') !~ '^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{21}[AQgw]\$[A-Za-z0-9_-]{85}[AQgw]$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        IF pg_catalog.jsonb_typeof(v_input->'epoch') IS DISTINCT FROM 'string'
          OR (v_input->>'epoch') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        PERFORM card_app.identity_v1_merchant(v_mid,v_now,false);
        v_scope:='business:mobile:credentials:'||v_mid;
        v_replay:=card_app.business_v1_request(p_context,'card_mobile_v1_auth',p_args,p_request,v_scope,262144);
        IF v_replay IS NOT NULL THEN
          SELECT * INTO v_cred FROM card_app.merchant_mobile_credentials WHERE merchant_id=v_mid;
          IF NOT FOUND OR v_cred.phone<>v_phone
            OR v_cred.password_verifier<>v_input->>'verifier'
            OR v_cred.credential_epoch<>v_input->>'epoch' THEN
            PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default');
          END IF;
          v_value:=card_app.mobile_v1_summary(v_mid);
          RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
        END IF;
        IF EXISTS (SELECT 1 FROM card_app.merchant_mobile_credentials WHERE phone=v_phone AND merchant_id<>v_mid) THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_phone_in_use','default');
        END IF;
        INSERT INTO card_app.merchant_mobile_credentials(merchant_id,phone,password_verifier,credential_epoch,updated_at)
          VALUES(v_mid,v_phone,v_input->>'verifier',v_input->>'epoch',v_now)
          ON CONFLICT(merchant_id) DO UPDATE SET phone=EXCLUDED.phone,password_verifier=EXCLUDED.password_verifier,
            credential_epoch=EXCLUDED.credential_epoch,updated_at=EXCLUDED.updated_at;
        UPDATE card_app.merchant_mobile_sessions SET revoked_at=COALESCE(revoked_at,v_now) WHERE merchant_id=v_mid;
        v_value:=card_app.mobile_v1_summary(v_mid);
        PERFORM card_app.mobile_v1_complete(v_scope,'card_mobile_v1_auth',p_request,v_value,v_now);
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
      ELSIF v_op='login.prepare' THEN
        IF p_context->'actor'->>'kind' IS DISTINCT FROM 'public' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
        END IF;
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['phone'],ARRAY['phone']);
        v_phone:=card_app.mobile_v1_phone(v_input->'phone');
        SELECT merchant_id,password_verifier,credential_epoch INTO v_mid,v_verifier,v_epoch
          FROM card_app.merchant_mobile_credentials WHERE phone=v_phone;
        IF NOT FOUND THEN
          v_value:=NULL;
        ELSE
          v_value:=pg_catalog.jsonb_build_object('verifier',v_verifier,'epoch',v_epoch,'merchantId',v_mid);
        END IF;
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
      ELSIF v_op='login.commit' THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
        p_context:=card_app.identity_v1_fresh_context(p_context);
        v_now:=card_app.identity_v1_context(p_context);
        IF p_context->'actor'->>'kind' IS DISTINCT FROM 'public' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
        END IF;
        PERFORM card_app.mobile_v1_shape(v_input,
          ARRAY['phone','expectedEpoch','expectedVerifierDigest','tokenDigest','previousTokenDigest'],
          ARRAY['phone','expectedEpoch','expectedVerifierDigest','tokenDigest','previousTokenDigest']);
        v_phone:=card_app.mobile_v1_phone(v_input->'phone');
        IF pg_catalog.jsonb_typeof(v_input->'expectedEpoch') IS DISTINCT FROM 'string'
          OR (v_input->>'expectedEpoch') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        IF pg_catalog.jsonb_typeof(v_input->'expectedVerifierDigest') IS DISTINCT FROM 'string'
          OR (v_input->>'expectedVerifierDigest') !~ '^[0-9a-f]{64}$'
          OR pg_catalog.jsonb_typeof(v_input->'tokenDigest') IS DISTINCT FROM 'string'
          OR (v_input->>'tokenDigest') !~ '^[0-9a-f]{64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        IF NOT (v_input->'previousTokenDigest'='null'::jsonb
          OR (pg_catalog.jsonb_typeof(v_input->'previousTokenDigest')='string'
            AND (v_input->>'previousTokenDigest') ~ '^[0-9a-f]{64}$')) THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        SELECT merchant_id INTO v_mid FROM card_app.merchant_mobile_credentials WHERE phone=v_phone;
        IF NOT FOUND THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_login_failed','default');
        END IF;
        PERFORM 1 FROM card_app.merchants WHERE id=v_mid FOR UPDATE;
        SELECT * INTO v_cred FROM card_app.merchant_mobile_credentials WHERE merchant_id=v_mid FOR UPDATE;
        SELECT * INTO v_merchant FROM card_app.merchants WHERE id=v_mid;
        IF v_cred.merchant_id IS NULL OR v_cred.phone<>v_phone THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_login_failed','default');
        END IF;
        IF v_cred.credential_epoch<>v_input->>'expectedEpoch'
          OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_cred.password_verifier,'UTF8')),'hex')<>v_input->>'expectedVerifierDigest' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_login_failed','default');
        END IF;
        IF NOT v_merchant.enabled THEN
          PERFORM card_app.raise_business_error('merchant_disabled','default');
        END IF;
        IF v_merchant.expire_at IS NOT NULL AND v_merchant.expire_at<=v_now THEN
          PERFORM card_app.raise_business_error('merchant_expired','default');
        END IF;
        v_issued:=card_app.identity_v1_time(p_request->'issuedAtMs');
        v_expires:=v_issued+INTERVAL '30 days';
        IF v_expires<=v_now THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_login_failed','default');
        END IF;
        v_scope:='business:mobile:login:'||v_mid;
        v_replay:=card_app.business_v1_request(p_context,'card_mobile_v1_auth',p_args,p_request,v_scope,262144);
        IF v_replay IS NOT NULL THEN
          SELECT * INTO v_session FROM card_app.merchant_mobile_sessions
            WHERE token_digest=v_input->>'tokenDigest';
          IF NOT FOUND OR v_session.merchant_id<>v_mid
            OR v_session.credential_epoch<>v_cred.credential_epoch
            OR v_session.created_at<>v_issued OR v_session.expires_at<>v_expires
            OR v_session.revoked_at IS NOT NULL OR v_session.expires_at<=v_now THEN
            PERFORM card_app.mobile_v1_raise_error('mobile_session_required','default');
          END IF;
          RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_replay);
        END IF;
        IF v_input->'previousTokenDigest'<>'null'::jsonb THEN
          UPDATE card_app.merchant_mobile_sessions SET revoked_at=COALESCE(revoked_at,v_now)
            WHERE token_digest=v_input->>'previousTokenDigest' AND merchant_id=v_mid;
        END IF;
        IF EXISTS (SELECT 1 FROM card_app.merchant_mobile_sessions WHERE token_digest=v_input->>'tokenDigest') THEN
          PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default');
        END IF;
        INSERT INTO card_app.merchant_mobile_sessions(token_digest,merchant_id,credential_epoch,created_at,expires_at,revoked_at)
          VALUES(v_input->>'tokenDigest',v_mid,v_cred.credential_epoch,v_issued,v_expires,NULL);
        v_value:=pg_catalog.jsonb_build_object('merchant',card_app.mobile_v1_merchant(v_mid,v_now),
          'expiresAt',card_app.mobile_v1_iso(v_expires));
        PERFORM card_app.mobile_v1_complete(v_scope,'card_mobile_v1_auth',p_request,v_value,v_now);
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
      ELSIF v_op='session.get' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        v_sess:=card_app.mobile_v1_session(p_context);
        IF v_sess IS NULL THEN
          v_value:=NULL;
        ELSE
          v_now:=card_app.identity_v1_context(p_context);
          v_value:=pg_catalog.jsonb_build_object('merchant',card_app.mobile_v1_merchant(v_sess->>'merchantId',v_now),
            'expiresAt',v_sess->>'expiresAt');
        END IF;
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
      ELSE
        PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
        p_context:=card_app.identity_v1_fresh_context(p_context);
        v_now:=card_app.identity_v1_context(p_context);
        IF p_context->'actor'->>'kind' IS DISTINCT FROM 'mobile' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_session_required','default');
        END IF;
        v_digest:=p_context->'actor'->>'tokenDigest';
        IF pg_catalog.jsonb_typeof(p_context->'actor'->'tokenDigest') IS DISTINCT FROM 'string'
          OR v_digest !~ '^[0-9a-f]{64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_session_required','default');
        END IF;
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        v_scope:='business:mobile:logout:'||v_digest;
        v_replay:=card_app.business_v1_request(p_context,'card_mobile_v1_auth',p_args,p_request,v_scope,262144);
        IF v_replay IS NOT NULL THEN
          RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_replay);
        END IF;
        UPDATE card_app.merchant_mobile_sessions SET revoked_at=COALESCE(revoked_at,v_now)
          WHERE token_digest=v_digest;
        v_value:=pg_catalog.jsonb_build_object('loggedOut',true);
        PERFORM card_app.mobile_v1_complete(v_scope,'card_mobile_v1_auth',p_request,v_value,v_now);
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
      END IF;
    END
    $mobile_body_12$;
  $mobile_ddl_12$;
  REVOKE ALL ON FUNCTION public.card_mobile_v1_auth(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_mobile_v1_auth(jsonb, jsonb, jsonb) TO service_role;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261214010000','card_mobile_identity',2,27);
END
$card_mobile_identity$;
COMMIT;
