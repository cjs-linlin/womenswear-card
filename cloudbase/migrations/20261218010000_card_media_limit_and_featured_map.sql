-- card_media_limit_and_featured_map / contract 2 / 31 application tables / 88 public RPCs.
-- Raise the media object ceiling from 16 MiB to 18 MiB to match the CloudBase Run
-- 20M gateway request body limit, and expose featured item -> product mappings on
-- mobile home and visitor overview reads. Existing migrations stay byte-for-byte
-- unchanged.
BEGIN;
DO $card_media_limit_and_featured_map$
DECLARE
  v_chain integer;
  v_count integer;
  v_def text;
  v_next text;
  v_marker text;
  r record;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261218010000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 36 OR v_chain <> 36
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261217020000'
      AND name='card_mobile_video' AND schema_contract_version=2 AND application_table_count=31) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE name='card_media_limit_and_featured_map') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_GUARD';
  END IF;

  ALTER TABLE card_app.ui2_media_objects DROP CONSTRAINT ui2_media_objects_bytes_check;
  ALTER TABLE card_app.ui2_media_objects ADD CONSTRAINT ui2_media_objects_bytes_check CHECK(bytes>0 AND bytes<=18874368);

  SELECT count(*) INTO v_count FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='card_app' AND p.proname IN ('media_v1_objects','media_v2_refs','ui2_media_inventory'))
       OR (n.nspname='public' AND p.proname IN ('card_media_v2_stage','card_media_v1_finalize'));
  IF v_count <> 5 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  FOR r IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='card_app' AND p.proname IN ('media_v1_objects','media_v2_refs','ui2_media_inventory'))
       OR (n.nspname='public' AND p.proname IN ('card_media_v2_stage','card_media_v1_finalize'))
    ORDER BY 1
  LOOP
    SELECT pg_catalog.pg_get_functiondef(r.signature) INTO v_def;
    IF pg_catalog.strpos(v_def,'16777216')=0 THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
    END IF;
    v_next := pg_catalog.replace(v_def,'16777216','18874368');
    EXECUTE v_next;
  END LOOP;

  SELECT pg_catalog.pg_get_functiondef('card_app.mobile_v1_home(text)'::regprocedure) INTO v_def;
  v_marker := '''assets'',card_app.content_v1_assets(p_merchant_id,card_app.ui2_content_media_ids(h),NULL)';
  v_next := pg_catalog.replace(v_def,v_marker,v_marker||',''featuredProductIds'',COALESCE((SELECT pg_catalog.jsonb_object_agg(l.item_id,l.product_id) FROM card_app.mobile_featured_links l WHERE l.merchant_id=p_merchant_id),''{}''::jsonb)');
  IF v_next=v_def OR pg_catalog.strpos(v_next,'featuredProductIds')=0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('public.card_visitor_v1_read(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := '''contactLocked'',(v_card->''questionnaire''->>''enabled'')::boolean,';
  v_next := pg_catalog.replace(v_def,v_marker,v_marker||'''featuredProductIds'',COALESCE((SELECT pg_catalog.jsonb_object_agg(l.item_id,l.product_id) FROM card_app.mobile_featured_links l WHERE l.merchant_id=v_mid),''{}''::jsonb),');
  IF v_next=v_def OR pg_catalog.strpos(v_next,'featuredProductIds')=0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  CREATE OR REPLACE FUNCTION public.card_visitor_v1_command(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  SET statement_timeout = '35s'
  SET lock_timeout = '30s'
  AS $visitor_public_command$
  DECLARE
    v_now timestamp with time zone; v_op text; v_input jsonb; v_card jsonb; v_mid text; v_slug text;
    v_lead_id text; v_unlock_digest text; v_answers jsonb; v_scope text; v_cache jsonb;
    v_expires timestamp with time zone; v_binding text; v_mode text; v_questions jsonb; v_name text;
    v_outbox_id text; v_payload jsonb; v_intent jsonb := '[]'::jsonb; v_intent_ids text[] := ARRAY[]::text[];
    v_fav jsonb; v_fav_id text; v_fav_name text; v_fav_sku text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_args IS NULL OR pg_catalog.jsonb_typeof(p_args) IS DISTINCT FROM 'object'
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_args) k WHERE k NOT IN ('operation','input'))
      OR NOT (p_args ? 'operation') OR NOT (p_args ? 'input')
      OR pg_catalog.jsonb_typeof(p_args->'operation') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(p_args->'input') IS DISTINCT FROM 'object' THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    v_op := p_args->>'operation'; v_input := p_args->'input';
    IF v_op <> 'lead.submit' THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    IF p_request IS NULL OR pg_catalog.jsonb_typeof(p_request) IS DISTINCT FROM 'object'
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_request) k WHERE k NOT IN ('requestId','issuedAtMs','canonicalText','requestHash'))
      OR NOT (p_request ?& ARRAY['requestId','issuedAtMs','canonicalText','requestHash']) THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_input) k WHERE k NOT IN ('slug','leadId','unlockDigest','answers','favoriteProductIds'))
      OR NOT (v_input ?& ARRAY['slug','leadId','unlockDigest','answers']) THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    IF v_input ? 'favoriteProductIds'
      AND (pg_catalog.jsonb_typeof(v_input->'favoriteProductIds') IS DISTINCT FROM 'array'
        OR pg_catalog.jsonb_array_length(v_input->'favoriteProductIds') > 200) THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
    p_context := card_app.identity_v1_fresh_context(p_context);
    v_now := card_app.identity_v1_context(p_context);
    IF p_context->'actor'->>'kind' IS DISTINCT FROM 'public' THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    v_card := card_app.visitor_v1_card(v_input->'slug', v_now);
    v_mid := v_card->>'merchantId'; v_slug := v_card->>'slug';
    IF (v_card->'questionnaire'->>'enabled')::boolean IS NOT TRUE THEN
      PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
    END IF;
    IF pg_catalog.jsonb_typeof(v_input->'leadId') IS DISTINCT FROM 'string'
      OR (v_input->>'leadId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    IF pg_catalog.jsonb_typeof(v_input->'unlockDigest') IS DISTINCT FROM 'string'
      OR (v_input->>'unlockDigest') !~ '^[0-9a-f]{64}$' THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    v_lead_id := v_input->>'leadId'; v_unlock_digest := v_input->>'unlockDigest';
    v_answers := card_app.visitor_v1_answers(v_card->'questionnaire', v_input->'answers');
    v_scope := 'business:visitor:' || v_slug;
    v_cache := card_app.business_v1_request(p_context, 'card_visitor_v1_command', p_args, p_request, v_scope, 65536);
    IF v_cache IS NOT NULL THEN
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,
        'value',pg_catalog.jsonb_build_object('leadId',v_cache->>'leadId','expiresAt',v_cache->>'expiresAt',
          'contact',v_card->'contact'));
    END IF;
    IF EXISTS (SELECT 1 FROM card_app.visitor_h5_leads l WHERE l.id=v_lead_id) THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    IF v_input ? 'favoriteProductIds' AND pg_catalog.jsonb_typeof(v_input->'favoriteProductIds')='array' THEN
      FOR v_fav IN SELECT e.value FROM pg_catalog.jsonb_array_elements(v_input->'favoriteProductIds') WITH ORDINALITY e(value,ord) ORDER BY e.ord LOOP
        IF pg_catalog.jsonb_typeof(v_fav) IS DISTINCT FROM 'string' THEN CONTINUE; END IF;
        v_fav_id := v_fav#>>'{}';
        IF v_fav_id !~ '^[A-Za-z0-9_-]{1,128}$' OR v_fav_id = ANY(v_intent_ids)
          OR pg_catalog.array_length(v_intent_ids,1) >= 200 THEN CONTINUE; END IF;
        SELECT p.name, p.sku INTO v_fav_name, v_fav_sku FROM card_app.catalog_products p
          WHERE p.merchant_id=v_mid AND p.id=v_fav_id AND NOT p.archived AND p.deleted_at IS NULL;
        IF FOUND THEN
          v_intent := v_intent || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'id', v_fav_id,
            'name', card_app.mobile_v1_utf16_prefix(COALESCE(v_fav_name,''),100),
            'sku', card_app.mobile_v1_utf16_prefix(COALESCE(v_fav_sku,''),80)));
          v_intent_ids := pg_catalog.array_append(v_intent_ids, v_fav_id);
        END IF;
      END LOOP;
    END IF;
    v_expires := v_now + INTERVAL '7 days';
    INSERT INTO card_app.visitor_h5_leads(id,merchant_id,slug,answers,fields,submitted_at)
      VALUES (v_lead_id, v_mid, v_slug, v_answers, v_card->'questionnaire'->'fields', v_now);
    INSERT INTO card_app.visitor_h5_unlocks(token_digest,merchant_id,slug,lead_id,created_at,expires_at)
      VALUES (v_unlock_digest, v_mid, v_slug, v_lead_id, v_now, v_expires);
    v_binding := NULL; v_mode := NULL;
    SELECT s.binding_id, s.mode INTO v_binding, v_mode
      FROM card_app.notification_settings s
      JOIN card_app.merchants m ON m.id=s.merchant_id
      WHERE s.merchant_id=v_mid AND s.enabled AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>v_now);
    IF v_binding IS NOT NULL THEN
      SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',f.value->>'id','title',f.value->>'label',
          'type','text','required',(f.value->>'required')::boolean,'placeholder','','options','[]'::jsonb) ORDER BY f.ord),'[]'::jsonb)
        INTO v_questions
        FROM pg_catalog.jsonb_array_elements(v_card->'questionnaire'->'fields') WITH ORDINALITY f(value,ord);
      v_name := card_app.mobile_v1_utf16_prefix(v_card->>'merchantName', 100);
      v_outbox_id := 'lead:' || v_lead_id;
      v_payload := pg_catalog.jsonb_build_object('card',v_slug,'revision',v_slug,'cardName',v_name,'merchantName',v_name,
        'submittedAt',card_app.identity_v1_ms(v_now),'questions',v_questions,'answers',v_answers);
      IF pg_catalog.jsonb_array_length(v_intent) > 0 THEN
        v_payload := v_payload || pg_catalog.jsonb_build_object('intentProducts', v_intent);
      END IF;
      INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,available_at,payload,visitor_lead_id)
        VALUES (v_outbox_id, v_mid, v_binding, 'lead', v_mode, 'pending', v_now, v_payload, v_lead_id)
        ON CONFLICT (visitor_lead_id) WHERE visitor_lead_id IS NOT NULL DO NOTHING;
    END IF;
    PERFORM card_app.business_v1_complete(v_scope,'card_visitor_v1_command',p_request,
      pg_catalog.jsonb_build_object('leadId',v_lead_id,'expiresAt',card_app.mobile_v1_iso(v_expires)), v_now);
    RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,
      'value',pg_catalog.jsonb_build_object('leadId',v_lead_id,'expiresAt',card_app.mobile_v1_iso(v_expires),
        'contact',v_card->'contact'));
  END
  $visitor_public_command$;
  REVOKE ALL ON FUNCTION public.card_visitor_v1_command(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_visitor_v1_command(jsonb, jsonb, jsonb) TO service_role;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := '"20261217020000"]''::jsonb';
  v_next := pg_catalog.replace(v_def,v_marker,'"20261217020000", "20261218010000"]''::jsonb');
  IF v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := '{"name": "card_mobile_video", "version": "20261217020000", "application_table_count": 31, "schema_contract_version": 2}]''::jsonb';
  v_next := pg_catalog.replace(v_def,v_marker,'{"name": "card_mobile_video", "version": "20261217020000", "application_table_count": 31, "schema_contract_version": 2}, {"name": "card_media_limit_and_featured_map", "version": "20261218010000", "application_table_count": 31, "schema_contract_version": 2}]''::jsonb');
  IF v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261218010000','card_media_limit_and_featured_map',2,31);
END
$card_media_limit_and_featured_map$;
COMMIT;
