-- Shared bounded request protocol for the confirmed B5/B6 isolated business fixture.
-- Existing migrations are immutable. No bucket, business table or runtime switch.
DO $card_business_shared$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130113000' AND name='card_identity' AND application_table_count=21 AND schema_contract_version=1) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_BUSINESS_IDENTITY_REQUIRED';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130120000' OR name='card_business_shared')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='card_app' AND p.proname ~ '^business_v1_') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_BUSINESS_SHARED_COLLISION';
  END IF;

  EXECUTE $business_ddl_0$
    CREATE FUNCTION card_app.business_v1_raise_error(p_code text,p_message_key text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $business_body_0$
    DECLARE v_status integer;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT e.status INTO v_status FROM (VALUES
        ('business_rpc_invalid','default',400),
        ('business_source_changed','default',409),
        ('development_auth_disabled','default',403),
        ('blob_store_unavailable','default',503)
      ) AS e(code,message_key,status) WHERE e.code=p_code AND e.message_key=p_message_key;
      IF v_status IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CARD_ERROR_PROTOCOL_INVALID';
      END IF;
      RAISE EXCEPTION USING ERRCODE='PT'||v_status::text,
        MESSAGE='CARD_ERROR_V1:'||pg_catalog.jsonb_build_object('code',p_code,'messageKey',p_message_key)::text;
    END
    $business_body_0$;
  $business_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.business_v1_raise_error(text,text) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.business_v1_raise_error(text,text) TO service_role;

  EXECUTE $business_ddl_1$
    CREATE FUNCTION card_app.business_v1_request(p_context jsonb,p_operation text,p_args jsonb,p_request jsonb,p_scope text,p_limit_bytes integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp
    AS $business_body_1$
    DECLARE v_canonical jsonb; v_existing card_app.operation_requests%ROWTYPE;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_context(p_context);
      PERFORM card_app.identity_v1_shape(p_request,ARRAY['requestId','issuedAtMs','canonicalText','requestHash'],ARRAY['requestId','issuedAtMs','canonicalText','requestHash']);
      IF p_scope IS NULL OR p_scope NOT LIKE 'business:%' OR pg_catalog.octet_length(p_scope)>2048
        OR p_operation IS NULL OR p_operation !~ '^card_[a-z_][a-z0-9_]{0,57}$'
        OR p_limit_bytes IS NULL OR p_limit_bytes<1 OR p_limit_bytes>536870912
        OR pg_catalog.jsonb_typeof(p_args) IS DISTINCT FROM 'object'
        OR pg_catalog.jsonb_typeof(p_request->'requestId') IS DISTINCT FROM 'string'
        OR (p_request->>'requestId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        OR pg_catalog.jsonb_typeof(p_request->'requestHash') IS DISTINCT FROM 'string'
        OR (p_request->>'requestHash') !~ '^[0-9a-f]{64}$'
        OR pg_catalog.jsonb_typeof(p_request->'canonicalText') IS DISTINCT FROM 'string'
        OR pg_catalog.octet_length(p_request->>'canonicalText')>p_limit_bytes THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      PERFORM card_app.identity_v1_time(p_request->'issuedAtMs');
      BEGIN v_canonical:=(p_request->>'canonicalText')::jsonb;
      EXCEPTION WHEN invalid_text_representation THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END;
      IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_request->>'canonicalText','UTF8')),'hex') IS DISTINCT FROM p_request->>'requestHash'
        OR v_canonical IS DISTINCT FROM pg_catalog.jsonb_build_object('v',1,'operation',p_operation,'actor',p_context->'actor','args',p_args,'issuedAtMs',p_request->'issuedAtMs') THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      SELECT * INTO v_existing FROM card_app.operation_requests
        WHERE scope=p_scope AND operation=p_operation AND request_id=p_request->>'requestId';
      IF FOUND THEN
        IF v_existing.request_hash<>p_request->>'requestHash' THEN
          PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default');
        END IF;
        RETURN v_existing.result;
      END IF;
      RETURN NULL;
    END
    $business_body_1$;
  $business_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.business_v1_request(jsonb,text,jsonb,jsonb,text,integer) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.business_v1_request(jsonb,text,jsonb,jsonb,text,integer) TO service_role;

  EXECUTE $business_ddl_2$
    CREATE FUNCTION card_app.business_v1_complete(p_scope text,p_operation text,p_request jsonb,p_result jsonb,p_now timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $business_body_2$
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      PERFORM card_app.identity_v1_shape(p_request,ARRAY['requestId','issuedAtMs','canonicalText','requestHash'],ARRAY['requestId','issuedAtMs','canonicalText','requestHash']);
      IF p_scope IS NULL OR p_scope NOT LIKE 'business:%' OR pg_catalog.octet_length(p_scope)>2048
        OR p_operation IS NULL OR p_operation !~ '^card_[a-z_][a-z0-9_]{0,57}$'
        OR p_now IS NULL OR pg_catalog.jsonb_typeof(p_result) IS DISTINCT FROM 'object'
        OR pg_catalog.octet_length(p_result::text)>65536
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
    $business_body_2$;
  $business_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.business_v1_complete(text,text,jsonb,jsonb,timestamp with time zone) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.business_v1_complete(text,text,jsonb,jsonb,timestamp with time zone) TO service_role;

  -- The immutable identity-v1 configuration RPC predates publication source
  -- versions. Extend its row update without replacing the accepted RPC body.
  EXECUTE $config_version_ddl$
    CREATE FUNCTION card_app.business_v1_config_version() RETURNS trigger
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
    AS $config_version_body$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF NEW.scene_type IS DISTINCT FROM OLD.scene_type
        OR NEW.expire_at IS DISTINCT FROM OLD.expire_at
        OR NEW.ui_config IS DISTINCT FROM OLD.ui_config THEN
        NEW.data_version:=GREATEST(NEW.data_version,OLD.data_version+1);
      END IF;
      RETURN NEW;
    END
    $config_version_body$;
  $config_version_ddl$;
  REVOKE ALL ON FUNCTION card_app.business_v1_config_version() FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION card_app.business_v1_config_version() TO service_role;
  EXECUTE 'CREATE TRIGGER card_business_config_version BEFORE UPDATE OF scene_type,expire_at,ui_config ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.business_v1_config_version()';

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261130120000','card_business_shared',1,21);
END
$card_business_shared$;
