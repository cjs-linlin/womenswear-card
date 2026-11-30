-- card_cards / contract 1 / existing 21 application tables.
-- New immutable migration: fixed private snapshots plus eight guarded RPCs.
DO $card_cards$
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL
    OR NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130121000' AND name='card_content' AND schema_contract_version=1 AND application_table_count=21)
    OR pg_catalog.to_regprocedure('card_app.content_v1_source(text,jsonb)') IS NULL
    OR pg_catalog.to_regprocedure('card_app.business_v1_request(jsonb,text,jsonb,jsonb,text,integer)') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CARD_CARDS_CONTENT_REQUIRED';
  END IF;
  IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130122000' OR name='card_cards')
    OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='card_app' AND p.proname ~ '^cards_v1_') OR (n.nspname='public' AND p.proname ~ '^card_cards_v1_')) THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CARD_CARDS_OBJECT_COLLISION';
  END IF;

  EXECUTE $cards_ddl_0$
    CREATE FUNCTION card_app.cards_v1_check(p_condition boolean) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_0$
    
    BEGIN
      PERFORM card_app.assert_service_role();

  IF p_condition IS DISTINCT FROM true THEN
    PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
  END IF;
    END
    $cards_body_0$;
  $cards_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_check(boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_check(boolean) TO service_role;

  EXECUTE $cards_ddl_1$
    CREATE FUNCTION card_app.cards_v1_owner(p_context jsonb, p_merchant_id text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_1$
    DECLARE v_owner jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  v_owner:=card_app.identity_v1_owner(p_context,true);
  IF v_owner->'merchant'->>'id' IS DISTINCT FROM p_merchant_id THEN
    PERFORM card_app.raise_business_error('merchant_not_found','default');
  END IF;
    END
    $cards_body_1$;
  $cards_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_owner(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_owner(jsonb, text) TO service_role;

  EXECUTE $cards_ddl_2$
    CREATE FUNCTION card_app.cards_v1_template(p_template jsonb, p_draft boolean) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_2$
    DECLARE v_group jsonb; v_section text; v_total integer:=0;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.identity_v1_shape(p_template,ARRAY['name','sections','categories'],ARRAY['name','sections','categories']);
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_template->'name')='string'
    AND p_template->>'name'=card_app.identity_v1_trim(p_template->>'name')
    AND card_app.identity_v1_utf16_length(p_template->>'name')<=100
    AND (p_draft OR p_template->>'name'<>''));
  PERFORM card_app.identity_v1_shape(p_template->'sections',ARRAY['intro','services','series','cases','qualifications'],ARRAY['intro','services','series','cases','qualifications']);
  PERFORM card_app.identity_v1_shape(p_template->'sections'->'intro',ARRAY['selected'],ARRAY['selected']);
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_template->'sections'->'intro'->'selected')='boolean');
  FOREACH v_section IN ARRAY ARRAY['services','series','cases','qualifications'] LOOP
    v_group:=p_template->'sections'->v_section;
    PERFORM card_app.identity_v1_shape(v_group,ARRAY['itemIds','limit'],ARRAY['itemIds','limit']);
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(v_group->'itemIds')='array');
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(v_group->'itemIds')<=30);
    PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_group->'itemIds') i
      WHERE pg_catalog.jsonb_typeof(i)<>'string' OR (i#>>'{}') !~ '^[A-Za-z0-9_-]{1,128}$'));
    PERFORM card_app.cards_v1_check((SELECT count(*)=count(DISTINCT i) FROM pg_catalog.jsonb_array_elements(v_group->'itemIds') i));
    IF v_group->'limit'<>'null'::jsonb THEN
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(v_group->'limit')='number');
      PERFORM card_app.cards_v1_check((v_group->>'limit')::numeric BETWEEN 1 AND 9007199254740991 AND (v_group->>'limit')::numeric=pg_catalog.trunc((v_group->>'limit')::numeric));
    END IF;
  END LOOP;
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_template->'categories')='array');
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_template->'categories')<=2000);
  FOR v_group IN SELECT value FROM pg_catalog.jsonb_array_elements(p_template->'categories') LOOP
    PERFORM card_app.identity_v1_shape(v_group,ARRAY['categoryId','productIds','limit'],ARRAY['categoryId','productIds','limit']);
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(v_group->'categoryId')='string' AND (v_group->>'categoryId') ~ '^[A-Za-z0-9_-]{0,128}$'
      AND pg_catalog.jsonb_typeof(v_group->'productIds')='array');
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(v_group->'productIds')<=20000);
    PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_group->'productIds') i
      WHERE pg_catalog.jsonb_typeof(i)<>'string' OR (i#>>'{}') !~ '^[A-Za-z0-9_-]{1,128}$'));
    PERFORM card_app.cards_v1_check((SELECT count(*)=count(DISTINCT i) FROM pg_catalog.jsonb_array_elements(v_group->'productIds') i));
    v_total:=v_total+pg_catalog.jsonb_array_length(v_group->'productIds');
    IF v_group->'limit'<>'null'::jsonb THEN
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(v_group->'limit')='number');
      PERFORM card_app.cards_v1_check((v_group->>'limit')::numeric BETWEEN 1 AND 9007199254740991 AND (v_group->>'limit')::numeric=pg_catalog.trunc((v_group->>'limit')::numeric));
    END IF;
  END LOOP;
  PERFORM card_app.cards_v1_check(v_total<=20000 AND (SELECT count(*)=count(DISTINCT value->>'categoryId') FROM pg_catalog.jsonb_array_elements(p_template->'categories')));
    END
    $cards_body_2$;
  $cards_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_template(jsonb, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_template(jsonb, boolean) TO service_role;

  EXECUTE $cards_ddl_3$
    CREATE FUNCTION card_app.cards_v1_mask(p_phone text) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_3$
    DECLARE v_digits text;
    BEGIN
      PERFORM card_app.assert_service_role();

  v_digits:=pg_catalog.regexp_replace(p_phone,'[^0-9]','','g');
  RETURN CASE WHEN v_digits='' THEN '' WHEN pg_catalog.length(v_digits)>7
    THEN pg_catalog.substr(v_digits,1,3)||'****'||pg_catalog.right(v_digits,4) ELSE '****' END;
    END
    $cards_body_3$;
  $cards_ddl_3$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_mask(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_mask(text) TO service_role;

  EXECUTE $cards_ddl_4$
    CREATE FUNCTION card_app.cards_v1_public_media(p_ids jsonb, p_private_qr text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_4$
    
    BEGIN
      PERFORM card_app.assert_service_role();

  RETURN (SELECT COALESCE(pg_catalog.jsonb_agg(value ORDER BY ord),'[]'::jsonb)
    FROM pg_catalog.jsonb_array_elements(p_ids) WITH ORDINALITY i(value,ord) WHERE value#>>'{}'<>p_private_qr);
    END
    $cards_body_4$;
  $cards_ddl_4$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_public_media(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_public_media(jsonb, text) TO service_role;

  EXECUTE $cards_ddl_5$
    CREATE FUNCTION card_app.cards_v1_resolve(p_template jsonb, p_source jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_5$
    DECLARE v_profile jsonb; v_private jsonb; v_qr text; v_show boolean; v_intro jsonb; v_company jsonb; v_used jsonb;
  v_modules integer; v_section text; v_items jsonb; v_item jsonb; v_module jsonb; v_id text;
  v_category jsonb; v_selection jsonb; v_product jsonb; v_media jsonb; v_asset jsonb; v_tags jsonb;
  v_products jsonb:='[]'::jsonb; v_assets jsonb:='[]'::jsonb; v_count integer;
    BEGIN
      PERFORM card_app.assert_service_role();

  v_profile:=p_source->'profile'; v_private:=p_source->'contact'; v_qr:=v_private->>'qrMediaId';
  v_show:=(p_template->'sections'->'intro'->>'selected')::boolean AND (v_profile->'intro'->>'enabled')::boolean
    AND (v_profile->>'description'<>'' OR pg_catalog.jsonb_array_length(card_app.cards_v1_public_media(v_profile->'intro'->'mediaIds',v_qr))>0);
  v_intro:=pg_catalog.jsonb_build_object('enabled',v_show,'mediaIds',CASE WHEN v_show THEN card_app.cards_v1_public_media(v_profile->'intro'->'mediaIds',v_qr) ELSE '[]'::jsonb END);
  IF v_profile->'intro' ? 'title' THEN v_intro:=v_intro||pg_catalog.jsonb_build_object('title',v_profile->'intro'->'title'); END IF;
  v_company:=pg_catalog.jsonb_build_object('name',v_profile->'name','englishName',v_profile->'englishName','slogan',v_profile->'slogan',
    'description',CASE WHEN v_show THEN v_profile->>'description' ELSE '' END,'intro',v_intro);
  v_used:=v_intro->'mediaIds'; v_modules:=2+v_show::integer;
  FOREACH v_section IN ARRAY ARRAY['services','series','cases','qualifications'] LOOP
    v_items:='[]'::jsonb;
    IF (v_profile->v_section->>'enabled')::boolean THEN
      FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_profile->v_section->'items') LOOP
        IF NOT (p_template->'sections'->v_section->'itemIds' ? (v_item->>'id')) THEN CONTINUE; END IF;
        IF v_section='qualifications' AND pg_catalog.jsonb_array_length(v_item->'mediaIds')=0 THEN CONTINUE; END IF;
        v_item:=v_item||pg_catalog.jsonb_build_object('mediaIds',card_app.cards_v1_public_media(v_item->'mediaIds',v_qr));
        IF v_section='qualifications' AND pg_catalog.jsonb_array_length(v_item->'mediaIds')=0 THEN CONTINUE; END IF;
        IF p_template->'sections'->v_section->'limit'<>'null'::jsonb
          AND pg_catalog.jsonb_array_length(v_items)>=(p_template->'sections'->v_section->>'limit')::numeric THEN EXIT; END IF;
        v_items:=v_items||pg_catalog.jsonb_build_array(v_item);
        FOR v_id IN SELECT value#>>'{}' FROM pg_catalog.jsonb_array_elements(v_item->'mediaIds') LOOP
          IF NOT v_used ? v_id THEN v_used:=v_used||pg_catalog.jsonb_build_array(v_id); END IF;
        END LOOP;
      END LOOP;
    END IF;
    v_module:=pg_catalog.jsonb_build_object('enabled',pg_catalog.jsonb_array_length(v_items)>0,'items',v_items);
    IF v_profile->v_section ? 'title' THEN v_module:=v_module||pg_catalog.jsonb_build_object('title',v_profile->v_section->'title'); END IF;
    v_company:=v_company||pg_catalog.jsonb_build_object(v_section,v_module);
    v_modules:=v_modules+(pg_catalog.jsonb_array_length(v_items)>0)::integer;
  END LOOP;
  FOR v_category IN SELECT value FROM pg_catalog.jsonb_array_elements(p_source->'categories') LOOP
    SELECT value INTO v_selection FROM pg_catalog.jsonb_array_elements(p_template->'categories') WHERE value->>'categoryId'=v_category->>'id';
    IF v_selection IS NULL OR pg_catalog.jsonb_array_length(v_selection->'productIds')=0 THEN CONTINUE; END IF;
    v_count:=0;
    FOR v_product IN SELECT value FROM pg_catalog.jsonb_array_elements(p_source->'products')
      WHERE value->>'categoryId'=v_category->>'id' AND v_selection->'productIds' ? (value->>'id') LOOP
      IF v_selection->'limit'<>'null'::jsonb AND v_count>=(v_selection->>'limit')::numeric THEN EXIT; END IF;
      v_count:=v_count+1;
      v_media:=card_app.cards_v1_public_media(v_product->'mediaIds',v_qr);
      IF pg_catalog.jsonb_array_length(v_media)=0 THEN CONTINUE; END IF;
      FOR v_asset IN SELECT value FROM pg_catalog.jsonb_array_elements(v_product->'assets') LOOP
        IF v_asset->>'id'=v_qr THEN CONTINUE; END IF;
        IF NOT v_used ? (v_asset->>'id') THEN v_used:=v_used||pg_catalog.jsonb_build_array(v_asset->>'id'); END IF;
      END LOOP;
      SELECT COALESCE(pg_catalog.jsonb_agg(tag->'name' ORDER BY ids.ord),'[]'::jsonb) INTO v_tags
        FROM pg_catalog.jsonb_array_elements(v_product->'tagIds') WITH ORDINALITY ids(id,ord)
        JOIN pg_catalog.jsonb_array_elements(p_source->'tags') tags(tag) ON tag->>'id'=ids.id#>>'{}';
      v_products:=v_products||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',v_product->'id','name',v_product->'name',
        'sku',v_product->'sku','description',v_product->'description','categoryId',v_product->'categoryId','categoryName',v_category->'name','mediaIds',v_media,'tagNames',v_tags));
    END LOOP;
  END LOOP;
  FOR v_id IN SELECT value#>>'{}' FROM pg_catalog.jsonb_array_elements(v_used) LOOP
    SELECT value INTO v_asset FROM pg_catalog.jsonb_array_elements(v_profile->'assets') WHERE value->>'id'=v_id;
    IF v_asset IS NULL THEN
      SELECT a.value INTO v_asset FROM pg_catalog.jsonb_array_elements(p_source->'products') p
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'assets') a WHERE a.value->>'id'=v_id LIMIT 1;
    END IF;
    IF v_asset IS NULL THEN PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind'); END IF;
    v_assets:=v_assets||pg_catalog.jsonb_build_array(v_asset-'sourceMediaId');
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('snapshot',pg_catalog.jsonb_build_object('company',v_company,'products',v_products,
    'contact',pg_catalog.jsonb_build_object('maskedPhone',card_app.cards_v1_mask(v_private->>'phone'),'locked',true),
    'assets',v_assets,'productCount',pg_catalog.jsonb_array_length(v_products),'moduleCount',v_modules,
    'sceneType',p_source->'merchant'->'sceneType','uiConfig',p_source->'merchant'->'uiConfig'),
    'contact',v_private,'questions',p_source->'questions','cardName',p_template->'name','dataVersion',p_source->'merchant'->'dataVersion');
    END
    $cards_body_5$;
  $cards_ddl_5$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_resolve(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_resolve(jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_6$
    CREATE FUNCTION card_app.cards_v1_snapshot(p_merchant_id text, p_template jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_6$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.cards_v1_template(p_template,false);
  SELECT card_app.cards_v1_resolve(p_template,s.source) INTO v_result
    FROM (SELECT card_app.content_v1_source(p_merchant_id,p_template) AS source) s;
  RETURN v_result;
    END
    $cards_body_6$;
  $cards_ddl_6$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_snapshot(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_snapshot(text, jsonb) TO service_role;

  EXECUTE $cards_ddl_7$
    CREATE FUNCTION card_app.cards_v1_current(p_card text, p_expected_revision text, p_mismatch text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_7$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.cards_v1_check(p_mismatch IN ('public','contact','submission'));
  SELECT pg_catalog.jsonb_build_object('merchantId',s.merchant_id,'templateId',s.template_id,'revision',p.id,
    'snapshot',p.snapshot,'contact',p.private_snapshot->'contact','questions',p.private_snapshot->'questions',
    'cardName',p.private_snapshot->'cardName','merchantName',p.snapshot->'company'->'name','uiConfig',p.snapshot->'uiConfig',
    'maskedPhone',card_app.cards_v1_mask(p.private_snapshot->'contact'->>'phone'))
    INTO v_result FROM card_app.shared_cards s JOIN card_app.card_publications p
      ON (p.merchant_id,p.template_id,p.id)=(s.merchant_id,s.template_id,s.revision_id)
      WHERE s.card=p_card AND s.active;
  IF v_result IS NULL THEN PERFORM card_app.raise_business_error('card_not_found','card_inactive'); END IF;
  IF (p_mismatch='submission' AND p_expected_revision IS NULL) OR (p_expected_revision IS NOT NULL AND p_expected_revision IS DISTINCT FROM v_result->>'revision') THEN
    IF p_mismatch='public' THEN PERFORM card_app.raise_business_error('card_not_found','card_inactive');
    ELSIF p_mismatch='contact' THEN PERFORM card_app.raise_business_error('card_revision_changed','card_changed');
    ELSE PERFORM card_app.raise_business_error('card_revision_changed','questionnaire_changed'); END IF;
  END IF;
  RETURN v_result;
    END
    $cards_body_7$;
  $cards_ddl_7$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_current(text, text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_current(text, text, text) TO service_role;

  EXECUTE $cards_ddl_8$
    CREATE FUNCTION card_app.cards_v1_inputs(p_merchant_id text, p_id text, p_template jsonb, p_version bigint, p_sent_count bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_8$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  SELECT pg_catalog.jsonb_build_object('template',p_template||pg_catalog.jsonb_build_object('id',p_id),'templateVersion',p_version,
    'dataVersion',s.source->'merchant'->'dataVersion','sentCount',p_sent_count,'source',s.source,
    'publication',card_app.cards_v1_resolve(p_template,s.source)) INTO v_result
    FROM (SELECT card_app.content_v1_source(p_merchant_id,pg_catalog.jsonb_build_object('categories',
      (SELECT COALESCE(pg_catalog.jsonb_agg(value||pg_catalog.jsonb_build_object('limit',NULL) ORDER BY ord),'[]'::jsonb)
        FROM pg_catalog.jsonb_array_elements(p_template->'categories') WITH ORDINALITY g(value,ord)))) AS source) s;
  RETURN v_result;
    END
    $cards_body_8$;
  $cards_ddl_8$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_inputs(text, text, jsonb, bigint, bigint) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_inputs(text, text, jsonb, bigint, bigint) TO service_role;

  EXECUTE $cards_ddl_9$
    CREATE FUNCTION card_app.cards_v1_detail(p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_9$
    DECLARE v_t jsonb; v_source jsonb; v_snapshot jsonb; v_cover text; v_sections jsonb; v_section text;
  v_ids jsonb; v_group jsonb; v_categories jsonb:='[]'::jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  v_t:=p_input->'template'; v_source:=p_input->'source'; v_snapshot:=p_input->'publication'->'snapshot';
  v_cover:=COALESCE(v_snapshot->'company'->'series'->'items'->0->'mediaIds'->>0,
    v_snapshot->'company'->'cases'->'items'->0->'mediaIds'->>0,v_snapshot->'products'->0->'mediaIds'->>0,
    (SELECT value->>'id' FROM pg_catalog.jsonb_array_elements(v_snapshot->'assets') WITH ORDINALITY a(value,ord) WHERE value->>'kind'='image' ORDER BY ord LIMIT 1),'');
  v_sections:=pg_catalog.jsonb_build_object('intro',pg_catalog.jsonb_build_object('selected',
    (v_t->'sections'->'intro'->>'selected')::boolean AND (v_source->'profile'->'intro'->>'enabled')::boolean
    AND (v_source->'profile'->>'description'<>'' OR pg_catalog.jsonb_array_length(card_app.cards_v1_public_media(v_source->'profile'->'intro'->'mediaIds',v_source->'contact'->>'qrMediaId'))>0)));
  FOREACH v_section IN ARRAY ARRAY['services','series','cases','qualifications'] LOOP
    SELECT COALESCE(pg_catalog.jsonb_agg(value->'id' ORDER BY ord),'[]'::jsonb) INTO v_ids
      FROM pg_catalog.jsonb_array_elements(v_source->'profile'->v_section->'items') WITH ORDINALITY i(value,ord)
      WHERE (v_source->'profile'->v_section->>'enabled')::boolean AND v_t->'sections'->v_section->'itemIds' ? (value->>'id')
        AND (v_section<>'qualifications' OR pg_catalog.jsonb_array_length(value->'mediaIds')>0);
    v_sections:=v_sections||pg_catalog.jsonb_build_object(v_section,pg_catalog.jsonb_build_object('itemIds',v_ids,'limit',v_t->'sections'->v_section->'limit'));
  END LOOP;
  FOR v_group IN SELECT value FROM pg_catalog.jsonb_array_elements(v_t->'categories') LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_source->'categories') WHERE value->>'id'=v_group->>'categoryId') THEN CONTINUE; END IF;
    SELECT COALESCE(pg_catalog.jsonb_agg(value->'id' ORDER BY ord),'[]'::jsonb) INTO v_ids
      FROM pg_catalog.jsonb_array_elements(v_source->'products') WITH ORDINALITY p(value,ord) WHERE value->>'categoryId'=v_group->>'categoryId';
    v_categories:=v_categories||pg_catalog.jsonb_build_array(v_group||pg_catalog.jsonb_build_object('productIds',v_ids));
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('id',v_t->'id','name',v_t->'name','companyName',v_snapshot->'company'->'name',
    'productCount',v_snapshot->'productCount','moduleCount',v_snapshot->'moduleCount','coverMediaId',v_cover,'sentCount',p_input->'sentCount','sections',v_sections,'categories',v_categories);
    END
    $cards_body_9$;
  $cards_ddl_9$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_detail(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_detail(jsonb) TO service_role;

  EXECUTE $cards_ddl_10$
    CREATE FUNCTION public.card_cards_v1_owner_inputs(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_10$
    DECLARE v_mode text; v_items jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','mode','templateId','draft'],ARRAY['merchantId','mode','templateId','draft']);
  PERFORM card_app.cards_v1_owner(p_context,p_args->>'merchantId');
  v_mode:=p_args->>'mode';
  PERFORM card_app.cards_v1_check(v_mode IN ('list','get','preview','publish','sync'));
  IF v_mode='preview' THEN
    PERFORM card_app.cards_v1_check(p_args->'templateId'='null'::jsonb);
    PERFORM card_app.cards_v1_template(p_args->'draft',true);
    SELECT pg_catalog.jsonb_build_array(card_app.cards_v1_inputs(p_args->>'merchantId','',p_args->'draft',0,0)) INTO v_items;
  ELSE
    PERFORM card_app.cards_v1_check(p_args->'draft'='null'::jsonb AND (CASE WHEN v_mode='list' THEN p_args->'templateId'='null'::jsonb ELSE pg_catalog.jsonb_typeof(p_args->'templateId')='string' END));
    WITH templates AS MATERIALIZED (SELECT t.*,
      (SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active) AS sent_count,
      (SELECT m.data_version FROM card_app.merchants m WHERE m.id=t.merchant_id) AS data_version
      FROM card_app.card_templates t WHERE t.merchant_id=p_args->>'merchantId' AND (v_mode='list' OR t.id=p_args->>'templateId'))
    SELECT COALESCE(pg_catalog.jsonb_agg(CASE WHEN v_mode='sync' AND t.sent_count=0 THEN
      pg_catalog.jsonb_build_object('template',t.selection||pg_catalog.jsonb_build_object('name',t.name,'id',t.id),
        'templateVersion',t.version,'dataVersion',t.data_version,'sentCount',0,'source',NULL,'publication',NULL)
      ELSE card_app.cards_v1_inputs(t.merchant_id,t.id,t.selection||pg_catalog.jsonb_build_object('name',t.name),t.version,t.sent_count) END
      ORDER BY t.updated_at DESC,t.id COLLATE "C"),'[]'::jsonb) INTO v_items FROM templates t;
    IF v_mode<>'list' AND pg_catalog.jsonb_array_length(v_items)=0 THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('items',v_items);
    END
    $cards_body_10$;
  $cards_ddl_10$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_owner_inputs(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_owner_inputs(jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_11$
    CREATE FUNCTION public.card_cards_v1_template_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_11$
    DECLARE v_scope text; v_replay jsonb; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','id','create','value'],ARRAY['merchantId','id','create','value']);
  PERFORM card_app.cards_v1_owner(p_context,p_args->>'merchantId');
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'create')='boolean' AND pg_catalog.jsonb_typeof(p_args->'id')='string' AND (p_args->>'id') ~ '^[A-Za-z0-9_-]{1,128}$');
  PERFORM card_app.cards_v1_template(p_args->'value',false);
  IF NOT (p_args->>'create')::boolean AND NOT EXISTS(SELECT 1 FROM card_app.card_templates WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'id') THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  v_scope:='business:owner:'||(p_args->>'merchantId')||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
  v_replay:=card_app.business_v1_request(p_context,'card_cards_v1_template_save',p_args,p_request,v_scope,8388608);
  IF v_replay IS NULL THEN
    IF (p_args->>'create')::boolean THEN
      INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES(p_args->>'id',p_args->>'merchantId',p_args->'value'->>'name',(p_args->'value')-'name',card_app.identity_v1_context(p_context));
    ELSE
      UPDATE card_app.card_templates SET name=p_args->'value'->>'name',selection=(p_args->'value')-'name',updated_at=card_app.identity_v1_context(p_context),version=version+1 WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'id';
      IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
    END IF;
    PERFORM card_app.business_v1_complete(v_scope,'card_cards_v1_template_save',p_request,pg_catalog.jsonb_build_object('id',p_args->>'id'),card_app.identity_v1_context(p_context));
  END IF;
  SELECT card_app.cards_v1_detail(card_app.cards_v1_inputs(t.merchant_id,t.id,t.selection||pg_catalog.jsonb_build_object('name',t.name),t.version,
    (SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active))) INTO v_result FROM card_app.card_templates t WHERE t.merchant_id=p_args->>'merchantId' AND t.id=p_args->>'id';
  IF v_result IS NULL THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  RETURN v_result;
    END
    $cards_body_11$;
  $cards_ddl_11$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_template_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_template_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_12$
    CREATE FUNCTION public.card_cards_v1_template_refresh(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_12$
    DECLARE v_scope text; v_replay jsonb; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','id'],ARRAY['merchantId','id']);
  PERFORM card_app.cards_v1_owner(p_context,p_args->>'merchantId');
  IF NOT EXISTS(SELECT 1 FROM card_app.card_templates WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'id') THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  v_scope:='business:owner:'||(p_args->>'merchantId')||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
  v_replay:=card_app.business_v1_request(p_context,'card_cards_v1_template_refresh',p_args,p_request,v_scope,8388608);
  IF v_replay IS NULL THEN
    UPDATE card_app.card_templates SET updated_at=card_app.identity_v1_context(p_context),version=version+1 WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'id';
    PERFORM card_app.business_v1_complete(v_scope,'card_cards_v1_template_refresh',p_request,pg_catalog.jsonb_build_object('id',p_args->>'id'),card_app.identity_v1_context(p_context));
  END IF;
  SELECT card_app.cards_v1_detail(card_app.cards_v1_inputs(t.merchant_id,t.id,t.selection||pg_catalog.jsonb_build_object('name',t.name),t.version,
    (SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active))) INTO v_result FROM card_app.card_templates t WHERE t.merchant_id=p_args->>'merchantId' AND t.id=p_args->>'id';
  RETURN v_result;
    END
    $cards_body_12$;
  $cards_ddl_12$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_template_refresh(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_template_refresh(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_13$
    CREATE FUNCTION card_app.cards_v1_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_13$
    DECLARE v_existing record; v_id text;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  SELECT id,snapshot,private_snapshot INTO v_existing FROM card_app.card_publications WHERE template_id=p_template_id AND fingerprint=p_fingerprint;
  IF FOUND THEN
    IF pg_catalog.jsonb_build_array(v_existing.snapshot,v_existing.private_snapshot->'contact',v_existing.private_snapshot->'questions',v_existing.private_snapshot->'cardName') IS DISTINCT FROM p_canonical_text::jsonb THEN
      PERFORM card_app.raise_business_error('card_revision_conflict','default');
    END IF;
    RETURN v_existing.id;
  END IF;
  SELECT p.id INTO v_id FROM card_app.card_publications p LEFT JOIN card_app.shared_cards s ON s.revision_id=p.id AND s.active
    WHERE p.template_id=p_template_id AND p.fingerprint NOT LIKE 'v2:%'
      AND pg_catalog.jsonb_build_array(p.snapshot,p.private_snapshot->'contact',p.private_snapshot->'questions',p.private_snapshot->'cardName')=p_canonical_text::jsonb
    ORDER BY s.card IS NULL,s.created_at,s.card COLLATE "C",p.id COLLATE "C" LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
    VALUES(p_revision_id,p_merchant_id,p_template_id,p_fingerprint,p_expected->'snapshot',
      pg_catalog.jsonb_build_object('contact',p_expected->'contact','questions',p_expected->'questions','cardName',p_expected->'cardName'),p_canonical_text,p_fingerprint);
  RETURN p_revision_id;
    END
    $cards_body_13$;
  $cards_ddl_13$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_revision(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_revision(text, text, text, text, text, jsonb) TO service_role;

  EXECUTE $cards_ddl_14$
    CREATE FUNCTION public.card_cards_v1_publish(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_14$
    DECLARE v_t card_app.card_templates%ROWTYPE; v_scope text; v_replay jsonb; v_expected jsonb; v_identity jsonb; v_revision text; v_card text; v_updated bigint; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','templateId','expectedDataVersion','expectedTemplateVersion','canonicalText','fingerprint','revisionId','card'],ARRAY['merchantId','templateId','expectedDataVersion','expectedTemplateVersion','canonicalText','fingerprint','revisionId','card']);
  PERFORM card_app.cards_v1_owner(p_context,p_args->>'merchantId');
  SELECT * INTO v_t FROM card_app.card_templates WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'templateId';
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  v_scope:='business:owner:'||(p_args->>'merchantId')||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'expectedDataVersion')='number' AND pg_catalog.jsonb_typeof(p_args->'expectedTemplateVersion')='number'
    AND pg_catalog.jsonb_typeof(p_args->'canonicalText')='string' AND pg_catalog.jsonb_typeof(p_args->'fingerprint')='string'
    AND pg_catalog.jsonb_typeof(p_args->'revisionId')='string' AND (p_args->>'revisionId') ~ '^[A-Za-z0-9_-]{1,128}$');
  PERFORM card_app.cards_v1_check((p_args->>'expectedDataVersion')::numeric BETWEEN 0 AND 9007199254740991 AND (p_args->>'expectedDataVersion')::numeric=pg_catalog.trunc((p_args->>'expectedDataVersion')::numeric)
    AND (p_args->>'expectedTemplateVersion')::numeric BETWEEN 0 AND 9007199254740991 AND (p_args->>'expectedTemplateVersion')::numeric=pg_catalog.trunc((p_args->>'expectedTemplateVersion')::numeric));
  v_expected:=card_app.cards_v1_snapshot(p_args->>'merchantId',v_t.selection||pg_catalog.jsonb_build_object('name',v_t.name));
  IF p_args->'expectedDataVersion' IS DISTINCT FROM v_expected->'dataVersion' OR p_args->'expectedTemplateVersion' IS DISTINCT FROM pg_catalog.to_jsonb(v_t.version) THEN
    PERFORM card_app.business_v1_raise_error('business_source_changed','default');
  END IF;
  BEGIN v_identity:=(p_args->>'canonicalText')::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END;
  PERFORM card_app.cards_v1_check(v_identity=pg_catalog.jsonb_build_array(v_expected->'snapshot',v_expected->'contact',v_expected->'questions',v_expected->'cardName')
    AND p_args->>'fingerprint'='v2:'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_args->>'canonicalText','UTF8')),'hex'));
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'card')='string' AND (p_args->>'card') ~ '^[A-Za-z0-9_-]{43}$');

  v_replay:=card_app.business_v1_request(p_context,'card_cards_v1_publish',p_args,p_request,v_scope,536870912);
  IF v_replay IS NOT NULL THEN
    SELECT pg_catalog.jsonb_build_object('card',s.card,'revision',s.revision_id,'path','/pages/card/index?card='||s.card,'title',p.snapshot->'company'->'name') INTO v_result
      FROM card_app.shared_cards s JOIN card_app.card_publications p ON p.id=s.revision_id
      WHERE s.card=v_replay->>'card' AND s.merchant_id=p_args->>'merchantId' AND s.template_id=v_t.id AND s.active;
    IF v_result IS NULL THEN PERFORM card_app.raise_business_error('card_not_found','card_inactive'); END IF;
    RETURN v_result;
  END IF;
  
  v_revision:=card_app.cards_v1_revision(p_args->>'merchantId',v_t.id,p_args->>'revisionId',p_args->>'canonicalText',p_args->>'fingerprint',v_expected);

  SELECT card INTO v_card FROM card_app.shared_cards WHERE template_id=v_t.id AND revision_id=v_revision AND active ORDER BY created_at,card COLLATE "C" LIMIT 1;
  IF v_card IS NULL THEN
    v_card:=p_args->>'card';
    INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES(v_card,p_args->>'merchantId',v_t.id,v_revision,card_app.identity_v1_context(p_context));
  END IF;
  v_result:=pg_catalog.jsonb_build_object('card',v_card,'revision',v_revision,'path','/pages/card/index?card='||v_card,'title',v_expected->'snapshot'->'company'->'name');

  PERFORM card_app.business_v1_complete(v_scope,'card_cards_v1_publish',p_request,pg_catalog.jsonb_build_object('card',v_card,'revision',v_revision),card_app.identity_v1_context(p_context));
  RETURN v_result;
    END
    $cards_body_14$;
  $cards_ddl_14$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_publish(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_publish(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_15$
    CREATE FUNCTION public.card_cards_v1_sync(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_15$
    DECLARE v_t card_app.card_templates%ROWTYPE; v_scope text; v_replay jsonb; v_expected jsonb; v_identity jsonb; v_revision text; v_card text; v_updated bigint; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['merchantId','templateId','expectedDataVersion','expectedTemplateVersion','canonicalText','fingerprint','revisionId'],ARRAY['merchantId','templateId','expectedDataVersion','expectedTemplateVersion','canonicalText','fingerprint','revisionId']);
  PERFORM card_app.cards_v1_owner(p_context,p_args->>'merchantId');
  SELECT * INTO v_t FROM card_app.card_templates WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'templateId';
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  v_scope:='business:owner:'||(p_args->>'merchantId')||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
  IF NOT EXISTS(SELECT 1 FROM card_app.shared_cards WHERE template_id=v_t.id AND active) THEN
    v_replay:=card_app.business_v1_request(p_context,'card_cards_v1_sync',p_args,p_request,v_scope,536870912);
    IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
    v_result:=pg_catalog.jsonb_build_object('updated',0,'revision',NULL);
    PERFORM card_app.business_v1_complete(v_scope,'card_cards_v1_sync',p_request,v_result,card_app.identity_v1_context(p_context));
    RETURN v_result;
  END IF;

  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'expectedDataVersion')='number' AND pg_catalog.jsonb_typeof(p_args->'expectedTemplateVersion')='number'
    AND pg_catalog.jsonb_typeof(p_args->'canonicalText')='string' AND pg_catalog.jsonb_typeof(p_args->'fingerprint')='string'
    AND pg_catalog.jsonb_typeof(p_args->'revisionId')='string' AND (p_args->>'revisionId') ~ '^[A-Za-z0-9_-]{1,128}$');
  PERFORM card_app.cards_v1_check((p_args->>'expectedDataVersion')::numeric BETWEEN 0 AND 9007199254740991 AND (p_args->>'expectedDataVersion')::numeric=pg_catalog.trunc((p_args->>'expectedDataVersion')::numeric)
    AND (p_args->>'expectedTemplateVersion')::numeric BETWEEN 0 AND 9007199254740991 AND (p_args->>'expectedTemplateVersion')::numeric=pg_catalog.trunc((p_args->>'expectedTemplateVersion')::numeric));
  v_expected:=card_app.cards_v1_snapshot(p_args->>'merchantId',v_t.selection||pg_catalog.jsonb_build_object('name',v_t.name));
  IF p_args->'expectedDataVersion' IS DISTINCT FROM v_expected->'dataVersion' OR p_args->'expectedTemplateVersion' IS DISTINCT FROM pg_catalog.to_jsonb(v_t.version) THEN
    PERFORM card_app.business_v1_raise_error('business_source_changed','default');
  END IF;
  BEGIN v_identity:=(p_args->>'canonicalText')::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END;
  PERFORM card_app.cards_v1_check(v_identity=pg_catalog.jsonb_build_array(v_expected->'snapshot',v_expected->'contact',v_expected->'questions',v_expected->'cardName')
    AND p_args->>'fingerprint'='v2:'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_args->>'canonicalText','UTF8')),'hex'));

  v_replay:=card_app.business_v1_request(p_context,'card_cards_v1_sync',p_args,p_request,v_scope,536870912);
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;
  
  v_revision:=card_app.cards_v1_revision(p_args->>'merchantId',v_t.id,p_args->>'revisionId',p_args->>'canonicalText',p_args->>'fingerprint',v_expected);

  UPDATE card_app.shared_cards SET revision_id=v_revision WHERE template_id=v_t.id AND active AND revision_id<>v_revision;
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  v_result:=pg_catalog.jsonb_build_object('updated',v_updated,'revision',v_revision);

  PERFORM card_app.business_v1_complete(v_scope,'card_cards_v1_sync',p_request,v_result,card_app.identity_v1_context(p_context));
  RETURN v_result;
    END
    $cards_body_15$;
  $cards_ddl_15$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_sync(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_sync(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_16$
    CREATE FUNCTION public.card_cards_v1_public_view(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_16$
    DECLARE v_kind text; v_current jsonb; v_value jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['kind','card','version','id','section'],ARRAY['kind','card','version','id','section']);
  v_kind:=p_args->>'kind';
  PERFORM card_app.cards_v1_check(v_kind IN ('card','product','section') AND pg_catalog.jsonb_typeof(p_args->'card')='string'
    AND (p_args->'version'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'version')='string'));
  PERFORM card_app.cards_v1_check(CASE v_kind WHEN 'card' THEN p_args->'id'='null'::jsonb AND p_args->'section'='null'::jsonb
    WHEN 'product' THEN pg_catalog.jsonb_typeof(p_args->'id')='string' AND p_args->'section'='null'::jsonb
    ELSE pg_catalog.jsonb_typeof(p_args->'id')='string' AND p_args->>'section' IN ('services','series','cases','qualifications') END);
  v_current:=card_app.cards_v1_current(p_args->>'card',p_args->>'version','public');
  IF v_kind='card' THEN
    v_value:=v_current->'snapshot';
    IF v_current->'uiConfig'->'contact'->>'questionnaireMode'<>'required' THEN
      v_value:=v_value||pg_catalog.jsonb_build_object('contact',v_current->'contact'||pg_catalog.jsonb_build_object('maskedPhone',card_app.cards_v1_mask(v_current->'contact'->>'phone'),'locked',false));
    END IF;
    v_value:=v_value||pg_catalog.jsonb_build_object('card',p_args->'card','revision',v_current->'revision');
  ELSIF v_kind='product' THEN
    SELECT value INTO v_value FROM pg_catalog.jsonb_array_elements(v_current->'snapshot'->'products') WHERE value->>'id'=p_args->>'id';
    IF v_value IS NULL THEN PERFORM card_app.raise_business_error('product_not_found','card_product_missing'); END IF;
  ELSE
    SELECT value INTO v_value FROM pg_catalog.jsonb_array_elements(v_current->'snapshot'->'company'->(p_args->>'section')->'items') WHERE value->>'id'=p_args->>'id';
    IF v_value IS NULL THEN PERFORM card_app.raise_business_error('company_item_not_found','default'); END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('kind',v_kind,'value',v_value);
    END
    $cards_body_16$;
  $cards_ddl_16$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_public_view(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_public_view(jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_17$
    CREATE FUNCTION public.card_cards_v1_media_ref(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_17$
    DECLARE v_current jsonb; v_ref jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['card','mediaId','version','poster'],ARRAY['card','mediaId','version','poster']);
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'card')='string' AND pg_catalog.jsonb_typeof(p_args->'mediaId')='string'
    AND pg_catalog.jsonb_typeof(p_args->'poster')='boolean' AND (p_args->'version'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'version')='string'));
  v_current:=card_app.cards_v1_current(p_args->>'card',p_args->>'version','public');
  IF v_current->'contact'->>'qrMediaId'=p_args->>'mediaId' OR NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_current->'snapshot'->'assets') WHERE value->>'id'=p_args->>'mediaId') THEN
    PERFORM card_app.raise_business_error('media_not_found','card_media_missing');
  END IF;
  SELECT objects->(CASE WHEN (p_args->>'poster')::boolean THEN 'poster' ELSE 'main' END) INTO v_ref FROM card_app.merchant_media
    WHERE merchant_id=v_current->>'merchantId' AND id=p_args->>'mediaId';
  IF v_ref IS NULL THEN PERFORM card_app.raise_business_error('media_not_found',CASE WHEN (p_args->>'poster')::boolean THEN 'poster_missing' ELSE 'media_missing' END); END IF;
  RETURN pg_catalog.jsonb_build_object('ref',v_ref);
    END
    $cards_body_17$;
  $cards_ddl_17$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_media_ref(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_media_ref(jsonb, jsonb) TO service_role;

  EXECUTE $cards_ddl_18$
    CREATE FUNCTION public.card_cards_v1_lead_context(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cards_body_18$
    DECLARE v_current jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.identity_v1_shape(p_args,ARRAY['card','expectedRevision'],ARRAY['card','expectedRevision']);
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'card')='string' AND (p_args->'expectedRevision'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'expectedRevision')='string'));
  v_current:=card_app.cards_v1_current(p_args->>'card',p_args->>'expectedRevision','contact');
  RETURN (v_current-'templateId'-'snapshot')||pg_catalog.jsonb_build_object('maskedPhone',card_app.cards_v1_mask(v_current->'contact'->>'phone'));
    END
    $cards_body_18$;
  $cards_ddl_18$;
  REVOKE ALL ON FUNCTION public.card_cards_v1_lead_context(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_cards_v1_lead_context(jsonb, jsonb) TO service_role;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261130122000','card_cards',1,21);
END
$card_cards$;
