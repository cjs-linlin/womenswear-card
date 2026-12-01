-- Equivalent inline capacity path; preserve all prior applied migration bytes.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201100100' AND name='card_rpc_timeout_probe_cleanup') OR EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201120000' OR name='card_runtime_linear')
    OR pg_catalog.to_regprocedure('public.card_cd1_timeout_probe()') IS NOT NULL OR pg_catalog.to_regprocedure('public.card_cd1_timeout_probe_short()') IS NOT NULL
    OR pg_catalog.to_regprocedure('public.card_runtime_v2_query(jsonb,jsonb)') IS NOT NULL OR pg_catalog.to_regprocedure('public.card_cards_v3_prepare(jsonb,jsonb)') IS NOT NULL THEN RAISE EXCEPTION 'CARD_RUNTIME_LINEAR_GUARD'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION card_app.cards_v2_products(p_merchant_id text,p_template jsonb)
RETURNS TABLE(category_ordinal bigint,category_name text,product_id text,created_at timestamp with time zone,selected_limit integer)
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  -- Materialize narrow category scalars once: selection may contain 20,000 IDs.
  RETURN QUERY WITH groups AS MATERIALIZED (
    SELECT c.ordinal,c.name,c.id,c.selection->'productIds' AS ids,
      CASE WHEN c.selection->'limit'='null'::jsonb THEN NULL
        ELSE LEAST((c.selection->>'limit')::numeric,pg_catalog.jsonb_array_length(c.selection->'productIds'))::integer END AS cap
    FROM card_app.cards_v2_categories(p_merchant_id,p_template) c
  ) SELECT c.ordinal,c.name,p.id,p.created_at,c.cap FROM groups c
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(c.ids) ids(id)
    JOIN card_app.catalog_products p ON p.id=ids.id AND p.merchant_id=p_merchant_id AND NOT p.archived AND COALESCE(p.category_id,'')=c.id
    ORDER BY c.ordinal,p.created_at DESC,p.id COLLATE "C" DESC;
END $$;

CREATE FUNCTION card_app.cards_v3_identity(p_mid text,p_template jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
DECLARE b jsonb; qr text; products_text text; assets_text text; product_count bigint; valid boolean; result_text text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.cards_v1_template(p_template,true);
  -- Preserve full owner-source media checks without constructing product DTOs.
  PERFORM card_app.content_v1_profile_input(card_app.content_v1_profile(p_mid)-'merchantId'-'assets'-'uiConfig');
  IF EXISTS(SELECT 1 FROM card_app.cards_v2_products(p_mid,p_template) s JOIN card_app.catalog_products p ON p.id=s.product_id
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(p.media_ids) x(id)
    LEFT JOIN card_app.merchant_media m ON m.id=x.id AND m.merchant_id=p_mid
    WHERE m.id IS NULL OR m.kind<>'image' OR pg_catalog.jsonb_typeof(m.objects->'main') IS DISTINCT FROM 'object') THEN
    PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind'); END IF;
  b:=card_app.cards_v2_snapshot(p_mid,jsonb_set(p_template,'{categories}','[]'::jsonb));
  PERFORM card_app.content_v1_questionnaire_input(pg_catalog.jsonb_build_object('questions',b->'questions'));
  IF b#>>'{contact,phone}'<>'' THEN PERFORM card_app.content_v1_contact_input(b->'contact'); END IF;
  qr:=b#>>'{contact,qrMediaId}';
  WITH ranked AS (
    SELECT s.*,row_number() OVER(PARTITION BY category_ordinal ORDER BY created_at DESC,product_id COLLATE "C" DESC) rank
    FROM card_app.cards_v2_products(p_mid,p_template) s
  ), chosen AS MATERIALIZED (
    SELECT r.*,p.*,ARRAY(SELECT x FROM jsonb_array_elements_text(p.media_ids) x WHERE x<>qr) AS public_media
    FROM ranked r JOIN card_app.catalog_products p ON p.id=r.product_id
    WHERE r.selected_limit IS NULL OR r.rank<=r.selected_limit
  ), tagged AS (
    SELECT p.*,ARRAY(SELECT t.name FROM card_app.catalog_terms t JOIN jsonb_array_elements_text(p.tag_ids) ids(id) ON t.id=ids.id
      WHERE t.merchant_id=p_mid AND t.kind='tag' ORDER BY t.name_key COLLATE "C",t.id COLLATE "C") names
    FROM chosen p WHERE cardinality(public_media)>0
  ) SELECT count(*),'['||COALESCE(string_agg(
    '{"categoryId":'||to_json(COALESCE(p.category_id,''))::text||',"categoryName":'||to_json(p.category_name)::text||
    ',"description":'||to_json(p.description)::text||',"id":'||to_json(p.id)::text||',"mediaIds":'||array_to_json(p.public_media)::text||
    ',"name":'||to_json(p.name)::text||',"sku":'||to_json(p.sku)::text||',"tagNames":'||array_to_json(p.names)::text||'}',','
    ORDER BY p.category_ordinal,p.rank),'')||']' INTO product_count,products_text FROM tagged p;
  WITH ranked AS (
    SELECT s.*,row_number() OVER(PARTITION BY category_ordinal ORDER BY created_at DESC,product_id COLLATE "C" DESC) rank
    FROM card_app.cards_v2_products(p_mid,p_template) s
  ), chosen AS MATERIALIZED (
    SELECT r.*,p.media_ids,ARRAY(SELECT x FROM jsonb_array_elements_text(p.media_ids) x WHERE x<>qr) public_media
    FROM ranked r JOIN card_app.catalog_products p ON p.id=r.product_id
    WHERE r.selected_limit IS NULL OR r.rank<=r.selected_limit
  ), used AS (
    SELECT x.value->>'id' id,0::bigint s,0::bigint i,x.ord m FROM jsonb_array_elements(b#>'{snapshot,assets}') WITH ORDINALITY x(value,ord)
    UNION ALL
    SELECT x.value#>>'{}',1,p.category_ordinal*20001+p.rank,x.ord FROM chosen p
    CROSS JOIN LATERAL jsonb_array_elements(p.media_ids) WITH ORDINALITY x(value,ord)
    WHERE cardinality(p.public_media)>0 AND x.value#>>'{}'<>qr
  ), unique_ids AS (
    SELECT DISTINCT ON (id COLLATE "C") * FROM used ORDER BY id COLLATE "C",s,i,m
  ), resolved AS MATERIALIZED (
    SELECT u.*,m.kind,m.content_type,m.bytes,m.objects FROM unique_ids u LEFT JOIN card_app.merchant_media m ON m.merchant_id=p_mid AND m.id=u.id
  ) SELECT '['||COALESCE(string_agg('{"bytes":'||m.bytes::text||',"contentType":'||to_json(m.content_type)::text||
    ',"hasPoster":'||(m.objects?'poster')::text||',"id":'||to_json(m.id)::text||',"kind":'||to_json(m.kind)::text||'}',',' ORDER BY s,i,m),'')||']',
    COALESCE(bool_and(m.kind IS NOT NULL AND jsonb_typeof(m.objects->'main')='object' AND m.bytes BETWEEN 1 AND 9007199254740991),true)
    INTO assets_text,valid FROM resolved m;
  IF NOT valid THEN PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind'); END IF;
  result_text:='[{"assets":'||assets_text||',"company":'||card_app.runtime_v1_canonical_value(b#>'{snapshot,company}')||
    ',"contact":'||card_app.runtime_v1_canonical_value(b#>'{snapshot,contact}')||',"moduleCount":'||(b#>>'{snapshot,moduleCount}')||
    ',"productCount":'||product_count::text||',"products":'||products_text||',"sceneType":'||card_app.runtime_v1_canonical_value(b#>'{snapshot,sceneType}')||
    ',"uiConfig":'||card_app.runtime_v1_canonical_value(b#>'{snapshot,uiConfig}')||'},'||card_app.runtime_v1_canonical_value(b->'contact')||
    ','||card_app.runtime_v1_canonical_value(b->'questions')||','||card_app.runtime_v1_canonical_value(b->'cardName')||']';
  PERFORM card_app.cards_v1_check(result_text IS NOT NULL AND pg_catalog.octet_length(result_text)<=402653184);
  RETURN result_text;
END $$;


CREATE FUNCTION card_app.cards_v3_template_projection(p_mid text,p_template jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
DECLARE b jsonb; root jsonb; qr text; n bigint; cover text; valid boolean; sections jsonb; categories jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.cards_v1_template(p_template,true);
  -- Small modules use precisely the original path; products never become DTOs here.
  PERFORM card_app.content_v1_profile_input(card_app.content_v1_profile(p_mid)-'merchantId'-'assets'-'uiConfig');
  IF EXISTS(SELECT 1 FROM card_app.cards_v2_products(p_mid,p_template) s JOIN card_app.catalog_products p ON p.id=s.product_id
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(p.media_ids) x(id)
    LEFT JOIN card_app.merchant_media m ON m.id=x.id AND m.merchant_id=p_mid
    WHERE m.id IS NULL OR m.kind<>'image' OR pg_catalog.jsonb_typeof(m.objects->'main') IS DISTINCT FROM 'object') THEN
    PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind'); END IF;
  b:=card_app.cards_v2_snapshot(p_mid,pg_catalog.jsonb_set(p_template,'{categories}','[]'::jsonb));
  qr:=b#>>'{contact,qrMediaId}';
  WITH ranked AS (SELECT s.*,pg_catalog.row_number() OVER(PARTITION BY category_ordinal ORDER BY created_at DESC,product_id COLLATE "C" DESC) AS rank
      FROM card_app.cards_v2_products(p_mid,p_template) s),
  chosen AS MATERIALIZED (SELECT r.category_ordinal,r.rank,p.id,p.media_ids,
      ARRAY(SELECT x FROM pg_catalog.jsonb_array_elements_text(p.media_ids) x WHERE x<>qr) AS public_media
    FROM ranked r JOIN card_app.catalog_products p ON p.id=r.product_id WHERE r.selected_limit IS NULL OR r.rank<=r.selected_limit),
  published AS MATERIALIZED (SELECT * FROM chosen WHERE cardinality(public_media)>0)
  SELECT count(*),(pg_catalog.array_agg(public_media[1] ORDER BY category_ordinal,rank))[1],
    NOT EXISTS(SELECT 1 FROM published p CROSS JOIN LATERAL pg_catalog.unnest(p.public_media) x(id)
      LEFT JOIN card_app.merchant_media m ON m.merchant_id=p_mid AND m.id=x.id WHERE m.id IS NULL OR pg_catalog.jsonb_typeof(m.objects->'main') IS DISTINCT FROM 'object')
    INTO n,cover,valid FROM published;
  IF NOT valid THEN PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind'); END IF;
  SELECT m.profile INTO root FROM card_app.merchants m WHERE m.id=p_mid;
  sections:=pg_catalog.jsonb_build_object('intro',pg_catalog.jsonb_build_object('selected',b#>'{snapshot,company,intro,enabled}'));
  SELECT sections||pg_catalog.jsonb_object_agg(s.key,pg_catalog.jsonb_build_object('itemIds',
    COALESCE((SELECT pg_catalog.jsonb_agg(i.value->'id' ORDER BY i.ord)
      FROM pg_catalog.jsonb_array_elements(root->s.key->'items') WITH ORDINALITY i(value,ord)
      WHERE (root->s.key->>'enabled')::boolean AND p_template->'sections'->s.key->'itemIds' ? (i.value->>'id')
        AND (s.key<>'qualifications' OR pg_catalog.jsonb_array_length(i.value->'mediaIds')>0)),'[]'::jsonb),
    'limit',p_template->'sections'->s.key->'limit')) INTO sections
    FROM (VALUES('services'),('series'),('cases'),('qualifications')) s(key);
  WITH groups AS MATERIALIZED (SELECT g.value,g.ord FROM pg_catalog.jsonb_array_elements(p_template->'categories') WITH ORDINALITY g(value,ord)
      WHERE EXISTS(SELECT 1 FROM card_app.catalog_terms c WHERE c.id=g.value->>'categoryId' AND c.merchant_id=p_mid AND c.kind='category') OR g.value->>'categoryId'=''),
  selected AS MATERIALIZED (SELECT s.* FROM card_app.cards_v2_products(p_mid,p_template) s)
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('categoryId',g.value->'categoryId','limit',g.value->'limit',
    'productIds',COALESCE((SELECT pg_catalog.jsonb_agg(p.product_id ORDER BY p.created_at DESC,p.product_id COLLATE "C" DESC) FROM selected p
      JOIN card_app.catalog_products cp ON cp.id=p.product_id WHERE COALESCE(cp.category_id,'')=g.value->>'categoryId'),'[]'::jsonb)) ORDER BY g.ord),'[]'::jsonb)
    INTO categories FROM groups g;
  cover:=COALESCE(NULLIF(b#>>'{snapshot,company,series,items,0,mediaIds,0}',''),NULLIF(b#>>'{snapshot,company,cases,items,0,mediaIds,0}',''),cover,
    (SELECT x.value->>'id' FROM pg_catalog.jsonb_array_elements(b#>'{snapshot,assets}') WITH ORDINALITY x(value,ord) WHERE x.value->>'kind'='image' ORDER BY x.ord LIMIT 1),'');
  RETURN pg_catalog.jsonb_build_object('name',p_template->'name','companyName',b#>'{snapshot,company,name}',
    'productCount',n,'moduleCount',b#>'{snapshot,moduleCount}','coverMediaId',cover,'sections',sections,'categories',categories);
END $$;

CREATE FUNCTION public.card_cards_v3_prepare(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan SET statement_timeout='35s' AS $$
DECLARE v_scope text; v_row card_app.operation_requests%ROWTYPE; v_now timestamptz; v_issued timestamptz; v_hash text; v_value jsonb;
  v_intent jsonb; v_fp text; v_data bigint; v_template bigint; v_sync_empty boolean; v_error_code text; v_error_message text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','templateId','operation','operationId','issuedAtMs','revisionId','card'],ARRAY[]::text[]);
  -- Reuse the original complete input validator before any owner/source read.
  PERFORM card_app.cards_v2_operation_args(p_args||pg_catalog.jsonb_build_object('expectedDataVersion',0,'expectedTemplateVersion',0,'fingerprint','v2:'||pg_catalog.repeat('0',64)),true);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_scope:=card_app.cards_v2_scope(p_context,p_args->>'merchantId'); v_now:=card_app.identity_v1_context(p_context);
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  IF FOUND THEN
    -- The old prepare owns first-state/expiry/replay semantics, without new source work.
    RETURN public.card_cards_v2_prepare(p_context,(v_row.result->'intent')||pg_catalog.jsonb_build_object('merchantId',p_args->'merchantId','templateId',p_args->'templateId','operation',p_args->'operation','operationId',p_args->'operationId','issuedAtMs',p_args->'issuedAtMs'));
  END IF;
  v_issued:=card_app.identity_v1_time(p_args->'issuedAtMs');
  IF v_now-v_issued>INTERVAL '5 minutes' OR v_issued-v_now>INTERVAL '5 minutes' THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_expired'); END IF;
  -- A single STABLE expression sees one SQL snapshot, including captured versions.
  BEGIN
  SELECT m.data_version,t.version,p_args->>'operation'='sync' AND NOT EXISTS(SELECT 1 FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active),
    CASE WHEN p_args->>'operation'='sync' AND NOT EXISTS(SELECT 1 FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active) THEN NULL ELSE
      'v2:'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(card_app.cards_v3_identity(m.id,t.selection||pg_catalog.jsonb_build_object('name',t.name)),'UTF8')),'hex') END
    INTO v_data,v_template,v_sync_empty,v_fp FROM card_app.card_templates t JOIN card_app.merchants m ON m.id=t.merchant_id WHERE m.id=p_args->>'merchantId' AND t.id=p_args->>'templateId';
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_error_code=RETURNED_SQLSTATE,v_error_message=MESSAGE_TEXT;
  END;
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  IF card_app.cards_v2_scope(p_context,p_args->>'merchantId') IS DISTINCT FROM v_scope THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF; v_now:=card_app.identity_v1_context(p_context);
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  IF FOUND THEN RETURN public.card_cards_v2_prepare(p_context,(v_row.result->'intent')||pg_catalog.jsonb_build_object('merchantId',p_args->'merchantId','templateId',p_args->'templateId','operation',p_args->'operation','operationId',p_args->'operationId','issuedAtMs',p_args->'issuedAtMs')); END IF;
  IF v_now-v_issued>INTERVAL '5 minutes' OR v_issued-v_now>INTERVAL '5 minutes' THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_expired'); END IF;
  IF v_error_code IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE=v_error_code,MESSAGE=v_error_message; END IF;
  IF NOT EXISTS(SELECT 1 FROM card_app.card_templates t JOIN card_app.merchants m ON m.id=t.merchant_id WHERE m.id=p_args->>'merchantId' AND t.id=p_args->>'templateId' AND m.data_version=v_data AND t.version=v_template)
    OR v_sync_empty AND EXISTS(SELECT 1 FROM card_app.shared_cards s WHERE s.template_id=p_args->>'templateId' AND s.active) THEN
    PERFORM card_app.business_v1_raise_error('business_source_changed','default'); END IF;
  v_intent:=p_args||pg_catalog.jsonb_build_object('expectedDataVersion',v_data,'expectedTemplateVersion',v_template,'fingerprint',v_fp);
  RETURN public.card_cards_v2_prepare(p_context,v_intent);
END $$;

CREATE OR REPLACE FUNCTION public.card_cards_v2_commit(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan SET statement_timeout='35s' AS $$
DECLARE v_scope text; v_row card_app.operation_requests%ROWTYPE; v_now timestamp with time zone; v_intent jsonb; v_t card_app.card_templates%ROWTYPE;
  v_expected jsonb; v_identity jsonb; v_data bigint; v_version bigint; v_error_code text; v_error_message text; v_canonical text; v_fingerprint text; v_revision text; v_card text; v_result jsonb; v_updated bigint;
BEGIN
  PERFORM card_app.assert_service_role();
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.cards_v2_operation_args(p_args,false);
  v_scope:=card_app.cards_v2_scope(p_context,p_args->>'merchantId'); v_now:=card_app.identity_v1_context(p_context);
  IF v_now>=card_app.identity_v1_time(p_args->'issuedAtMs')+INTERVAL '24 hours' OR card_app.identity_v1_time(p_args->'issuedAtMs')>v_now+INTERVAL '5 minutes' THEN
    PERFORM card_app.runtime_v1_raise_error('runtime_operation_expired');
  END IF;
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  IF NOT FOUND THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_sealed'); END IF;
  IF v_row.scope<>v_scope OR v_row.request_hash<>p_args->>'intentHash' OR v_row.result->'intent'->'templateId' IS DISTINCT FROM p_args->'templateId'
    OR v_row.result->'intent'->'operation' IS DISTINCT FROM p_args->'operation' OR v_row.result->'issuedAtMs' IS DISTINCT FROM p_args->'issuedAtMs' THEN
    PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default');
  END IF;
  IF v_row.result->>'state'='committed' THEN RETURN v_row.result->'result'; END IF;
  IF v_row.result->>'state'<>'prepared' THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_sealed'); END IF;
  v_intent:=v_row.result->'intent';
  -- Lock-free read uses a single STABLE SQL snapshot. No durable payload/cache.
  BEGIN
  SELECT m.data_version,t.version,CASE WHEN t.version IS DISTINCT FROM (v_intent->>'expectedTemplateVersion')::bigint OR m.data_version IS DISTINCT FROM (v_intent->>'expectedDataVersion')::bigint THEN NULL
    WHEN p_args->>'operation'='sync' AND NOT EXISTS(SELECT 1 FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active) THEN NULL
    ELSE card_app.cards_v3_identity(m.id,t.selection||pg_catalog.jsonb_build_object('name',t.name)) END
    INTO v_data,v_version,v_canonical FROM card_app.card_templates t JOIN card_app.merchants m ON m.id=t.merchant_id
    WHERE m.id=p_args->>'merchantId' AND t.id=p_args->>'templateId';
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  IF v_canonical IS NOT NULL THEN
    v_fingerprint:='v2:'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_canonical,'UTF8')),'hex');
    v_identity:=v_canonical::jsonb;
    v_expected:=pg_catalog.jsonb_build_object('snapshot',v_identity->0,'contact',v_identity->1,'questions',v_identity->2,'cardName',v_identity->3,'dataVersion',v_data);
    v_identity:=NULL;
  END IF;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_error_code=RETURNED_SQLSTATE,v_error_message=MESSAGE_TEXT;
  END;
  -- Original global-before-unique-key lock order. Abort/sweep may have won meanwhile.
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  IF card_app.cards_v2_scope(p_context,p_args->>'merchantId') IS DISTINCT FROM v_scope THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF; v_now:=card_app.identity_v1_context(p_context);
  IF v_now>=card_app.identity_v1_time(p_args->'issuedAtMs')+INTERVAL '24 hours' OR card_app.identity_v1_time(p_args->'issuedAtMs')>v_now+INTERVAL '5 minutes' THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_expired'); END IF;
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  IF NOT FOUND THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_sealed'); END IF;
  IF v_row.scope<>v_scope OR v_row.request_hash<>p_args->>'intentHash' OR v_row.result->'intent'->'templateId' IS DISTINCT FROM p_args->'templateId' OR v_row.result->'intent'->'operation' IS DISTINCT FROM p_args->'operation' OR v_row.result->'issuedAtMs' IS DISTINCT FROM p_args->'issuedAtMs' THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF;
  IF v_row.result->>'state'='committed' THEN RETURN v_row.result->'result'; END IF;
  IF v_row.result->>'state'<>'prepared' THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_sealed'); END IF;
  SELECT * INTO v_t FROM card_app.card_templates WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'templateId';
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  IF p_args->>'operation'='sync' AND NOT EXISTS(SELECT 1 FROM card_app.shared_cards WHERE template_id=v_t.id AND active) THEN
    v_result:='{"updated":0,"revision":null}'::jsonb;
  ELSE
    IF v_intent->'fingerprint'='null'::jsonb THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default'); END IF;
    IF v_t.version IS DISTINCT FROM (v_intent->>'expectedTemplateVersion')::bigint
      OR (SELECT data_version FROM card_app.merchants WHERE id=p_args->>'merchantId') IS DISTINCT FROM (v_intent->>'expectedDataVersion')::bigint THEN
      PERFORM card_app.business_v1_raise_error('business_source_changed','default');
    END IF;
    IF v_error_code IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE=v_error_code,MESSAGE=v_error_message; END IF;
    IF v_canonical IS NULL OR v_data IS DISTINCT FROM (v_intent->>'expectedDataVersion')::bigint OR v_version IS DISTINCT FROM (v_intent->>'expectedTemplateVersion')::bigint THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default'); END IF;
    PERFORM card_app.cards_v1_check(v_fingerprint=v_intent->>'fingerprint');
    v_revision:=card_app.cards_v1_revision(p_args->>'merchantId',v_t.id,v_intent->>'revisionId',v_canonical,v_fingerprint,v_expected);
    IF p_args->>'operation'='publish' THEN
      SELECT card INTO v_card FROM card_app.shared_cards WHERE template_id=v_t.id AND revision_id=v_revision AND active ORDER BY created_at,card COLLATE "C" LIMIT 1;
      IF v_card IS NULL THEN
        v_card:=v_intent->>'card';
        INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES(v_card,p_args->>'merchantId',v_t.id,v_revision,v_now);
      END IF;
      v_result:=pg_catalog.jsonb_build_object('card',v_card,'revision',v_revision,'path','/pages/card/index?card='||v_card,'title',v_expected->'snapshot'->'company'->'name');
    ELSE
      UPDATE card_app.shared_cards SET revision_id=v_revision WHERE template_id=v_t.id AND active AND revision_id<>v_revision;
      GET DIAGNOSTICS v_updated=ROW_COUNT;
      v_result:=pg_catalog.jsonb_build_object('updated',v_updated,'revision',v_revision);
    END IF;
  END IF;
  UPDATE card_app.operation_requests SET result=v_row.result||pg_catalog.jsonb_build_object('state','committed','result',v_result)
    WHERE scope=v_scope AND operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION card_app.runtime_v1_rows(p_dataset text,p_selector jsonb,p_template jsonb,p_snapshot jsonb,p_after jsonb)
RETURNS refcursor
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
DECLARE v_cursor refcursor; v_id text:=p_selector->>'merchantId'; v_filter jsonb; v_operation text:=p_selector->>'operation';
  v_after_category bigint; v_after_time timestamp with time zone; v_after_id text;
  v_array jsonb; v_start bigint; v_args jsonb; v_ids_json jsonb; v_ids text[]; v_category text; v_limit integer; v_filter_ids text[]; v_archived boolean; v_exact boolean; v_tag text; v_keyword text;
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_dataset='owner_templates' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id),
      pg_catalog.jsonb_build_object('id',t.id,'name',t.name,'sections',t.selection->'sections','templateVersion',t.version,
        'sentCount',(SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active))
      FROM card_app.card_templates t WHERE t.merchant_id=v_id AND card_app.runtime_v1_after(p_dataset,
        pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id),p_after)
      ORDER BY t.updated_at DESC,t.id COLLATE "C" LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='owner_groups' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(g.ord),pg_catalog.jsonb_build_object('ordinal',g.ord,'categoryId',g.value->'categoryId','limit',g.value->'limit')
      FROM pg_catalog.jsonb_array_elements(p_template->'categories') WITH ORDINALITY g(value,ord)
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(g.ord),p_after) ORDER BY g.ord LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='owner_group_products' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(g.ord,p.ord),pg_catalog.jsonb_build_object('groupOrdinal',g.ord,'ordinal',p.ord,'productId',p.value)
      FROM pg_catalog.jsonb_array_elements(p_template->'categories') WITH ORDINALITY g(value,ord)
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(g.value->'productIds') WITH ORDINALITY p(value,ord)
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(g.ord,p.ord),p_after) ORDER BY g.ord,p.ord LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset IN ('owner_profile_items','public_section_items') THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(s.ord,i.ord),pg_catalog.jsonb_build_object('section',s.key,'ordinal',i.ord,'item',i.value)
      FROM (SELECT m.profile AS doc FROM card_app.merchants m WHERE m.id=v_id AND p_dataset='owner_profile_items'
        UNION ALL SELECT p_snapshot->'company' WHERE p_dataset='public_section_items') d
      CROSS JOIN(VALUES('services',1),('series',2),('cases',3),('qualifications',4)) s(key,ord)
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(d.doc->s.key->'items') WITH ORDINALITY i(value,ord)
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(s.ord,i.ord),p_after) ORDER BY s.ord,i.ord LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='owner_profile_assets' THEN
    OPEN v_cursor FOR WITH document AS (SELECT m.profile FROM card_app.merchants m WHERE m.id=v_id), ids AS (
      SELECT x.value#>>'{}' AS id,0::bigint AS s,0::bigint AS i,x.ord AS m FROM document d
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(COALESCE(d.profile->'intro'->'mediaIds','[]'::jsonb)) WITH ORDINALITY x(value,ord)
      UNION ALL SELECT x.value#>>'{}',s.ord,i.ord,x.ord FROM document d
        CROSS JOIN(VALUES('services',1),('series',2),('cases',3),('qualifications',4)) s(key,ord)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(d.profile->s.key->'items') WITH ORDINALITY i(value,ord)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(i.value->'mediaIds') WITH ORDINALITY x(value,ord)),
    unique_ids AS (SELECT DISTINCT ON (id COLLATE "C") * FROM ids ORDER BY id COLLATE "C",s,i,m),
    ordered AS (SELECT u.*,pg_catalog.row_number() OVER(ORDER BY s,i,m) AS ord FROM unique_ids u)
    SELECT pg_catalog.jsonb_build_array(u.ord),card_app.content_v1_assets(v_id,pg_catalog.jsonb_build_array(u.id),CASE WHEN u.s=0 THEN NULL ELSE 'image' END)->0
      FROM ordered u WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(u.ord),p_after) ORDER BY u.ord LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='owner_categories' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(c.name_key,c.id),pg_catalog.jsonb_build_object('id',c.id,'name',c.name)
      FROM card_app.cards_v2_categories(v_id,p_template) c WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(c.name_key,c.id),p_after) ORDER BY c.ordinal LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='owner_products' THEN
    v_after_category:=CASE WHEN p_after='null'::jsonb THEN 0 ELSE (p_after->>0)::bigint END;
    v_after_time:=CASE WHEN p_after='null'::jsonb THEN 'infinity'::timestamptz ELSE (p_after->>1)::timestamptz END;
    v_after_id:=CASE WHEN p_after='null'::jsonb THEN '' ELSE p_after->>2 END;
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(p.category_ordinal,pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.product_id),
      card_app.content_v1_product(v_id,p.product_id) FROM card_app.cards_v2_products(v_id,p_template) p
      WHERE p.category_ordinal>v_after_category OR p.category_ordinal=v_after_category
        AND ROW(p.created_at,p.product_id COLLATE "C")<ROW(v_after_time,v_after_id COLLATE "C")
      ORDER BY p.category_ordinal,p.created_at DESC,p.product_id COLLATE "C" DESC LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='owner_tags' THEN
    OPEN v_cursor FOR WITH tags AS (SELECT DISTINCT ids.id FROM card_app.cards_v2_products(v_id,p_template) s JOIN card_app.catalog_products p ON p.id=s.product_id
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(p.tag_ids) ids(id))
      SELECT pg_catalog.jsonb_build_array(t.name_key,t.id),pg_catalog.jsonb_build_object('id',t.id,'name',t.name) FROM tags ids
      JOIN card_app.catalog_terms t ON t.merchant_id=v_id AND t.kind='tag' AND t.id=ids.id
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(t.name_key,t.id),p_after) ORDER BY t.name_key COLLATE "C",t.id COLLATE "C" LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset IN ('public_products','public_assets') THEN
    -- Extract once, then visit only this immutable revision's ordinal window.
    -- jsonb_array_elements would materialize the complete 181,520-asset array
    -- and invoke the cursor predicate for every element on every page.
    v_array:=p_snapshot->CASE WHEN p_dataset='public_products' THEN 'products' ELSE 'assets' END;
    v_start:=CASE WHEN p_after='null'::jsonb THEN 0 ELSE (p_after->>0)::bigint END;
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(g.n+1),v_array->g.n::integer
      FROM pg_catalog.generate_series(v_start,LEAST(v_start+16383,pg_catalog.jsonb_array_length(v_array)::bigint-1)) g(n) ORDER BY g.n;
    RETURN v_cursor;
  ELSIF p_dataset='content_terms' THEN
    PERFORM card_app.content_v1_shape(p_selector->'args',ARRAY['type'],ARRAY['type']);
    PERFORM card_app.cards_v1_check(p_selector->'args'->>'type' IN ('categories','tags'));
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(t.name_key,t.id),pg_catalog.jsonb_build_object('id',t.id,'name',t.name)
      FROM card_app.catalog_terms t WHERE t.merchant_id=v_id AND t.kind=CASE WHEN p_selector->'args'->>'type'='categories' THEN 'category' ELSE 'tag' END
        AND card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(t.name_key,t.id),p_after) ORDER BY t.name_key COLLATE "C",t.id COLLATE "C" LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='content_category_counts' THEN
    PERFORM card_app.content_v1_shape(p_selector->'args',ARRAY[]::text[],ARRAY[]::text[]);
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(t.name_key,t.id),pg_catalog.jsonb_build_object('id',t.id,'name',t.name,
        'total',(SELECT count(*) FROM card_app.catalog_products p WHERE p.merchant_id=v_id AND p.category_id=t.id AND NOT p.archived))
      FROM card_app.catalog_terms t WHERE t.merchant_id=v_id AND t.kind='category'
        AND card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(t.name_key,t.id),p_after) ORDER BY t.name_key COLLATE "C",t.id COLLATE "C" LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='content_selected_products' THEN
    v_args:=p_selector->'args';
    PERFORM card_app.content_v1_shape(v_args,ARRAY['categoryId','productIds','limit'],ARRAY['categoryId','productIds','limit']);
    v_ids_json:=v_args->'productIds';
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(v_ids_json)='array'
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_ids_json) x(value) WHERE pg_catalog.jsonb_typeof(value)<>'string'));
    v_category:=card_app.content_v1_text(v_args->'categoryId',128,false);
    PERFORM card_app.cards_v1_check(v_args->'limit'='null'::jsonb OR pg_catalog.jsonb_typeof(v_args->'limit')='number'
      AND (v_args->>'limit') ~ '^[0-9]+$' AND (v_args->>'limit')::numeric<=2147483647);
    v_limit:=CASE WHEN v_args->'limit'='null'::jsonb THEN NULL ELSE (v_args->>'limit')::integer END;
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT (value#>>'{}') COLLATE "C"),'{}'::text[]) INTO v_ids FROM pg_catalog.jsonb_array_elements(v_ids_json);
    v_after_time:=CASE WHEN p_after='null'::jsonb THEN 'infinity'::timestamptz ELSE (p_after->>0)::timestamptz END;
    v_after_id:=CASE WHEN p_after='null'::jsonb THEN '' ELSE p_after->>1 END;
    OPEN v_cursor FOR WITH ids AS MATERIALIZED (SELECT pg_catalog.unnest(v_ids) AS id), selected AS MATERIALIZED (
      SELECT p.id,p.created_at FROM ids JOIN card_app.catalog_products p ON p.id=ids.id AND p.merchant_id=v_id AND NOT p.archived
        AND COALESCE(p.category_id,'')=v_category ORDER BY p.created_at DESC,p.id COLLATE "C" DESC LIMIT v_limit)
    SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),card_app.content_v1_product(v_id,p.id)
      FROM selected p WHERE ROW(p.created_at,p.id COLLATE "C")<ROW(v_after_time,v_after_id COLLATE "C")
      ORDER BY p.created_at DESC,p.id COLLATE "C" DESC LIMIT 16384;
    RETURN v_cursor;
  ELSIF p_dataset='content_product_ids' THEN
    PERFORM card_app.content_v1_shape(p_selector->'args',ARRAY['filter'],ARRAY['filter']);
    v_filter:=card_app.content_v1_filter(p_selector#>'{args,filter}');
    v_archived:=(v_filter->>'archived')::boolean; v_exact:=(v_filter->>'exactCategory')::boolean;
    v_category:=v_filter->>'categoryId'; v_tag:=v_filter->>'tagId';
    v_keyword:=pg_catalog.translate(v_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz');
    IF v_filter->'productIds'='null'::jsonb THEN v_filter_ids:=NULL;
    ELSE SELECT COALESCE(pg_catalog.array_agg(DISTINCT value#>>'{}'),'{}'::text[]) INTO v_filter_ids FROM pg_catalog.jsonb_array_elements(v_filter->'productIds'); END IF;
    OPEN v_cursor FOR WITH ids AS MATERIALIZED (SELECT pg_catalog.unnest(v_filter_ids) AS id)
    SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),pg_catalog.jsonb_build_object('id',p.id)
      FROM card_app.catalog_products p LEFT JOIN ids ON ids.id=p.id WHERE p.merchant_id=v_id AND p.archived=v_archived
        AND (CASE WHEN v_exact THEN COALESCE(p.category_id,'')=v_category ELSE v_category='' OR p.category_id=v_category END)
        AND (v_tag='' OR p.tag_ids ? v_tag) AND (v_filter_ids IS NULL OR ids.id IS NOT NULL)
        AND (v_keyword='' OR pg_catalog.strpos(pg_catalog.translate(p.name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),v_keyword)>0
          OR pg_catalog.strpos(pg_catalog.translate(p.sku,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),v_keyword)>0
          OR EXISTS(SELECT 1 FROM card_app.catalog_terms t WHERE t.merchant_id=v_id AND t.kind='tag' AND p.tag_ids ? t.id AND pg_catalog.strpos(t.name_key,v_keyword)>0))
        AND card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),p_after)
      ORDER BY p.created_at DESC,p.id COLLATE "C" DESC LIMIT 16384;
    RETURN v_cursor;
  ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION card_app.cards_v1_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $$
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
    WHERE p.template_id=p_template_id AND p.fingerprint NOT LIKE 'v2:%' AND p.canonical_fingerprint=p_fingerprint
      AND pg_catalog.jsonb_build_array(p.snapshot,p.private_snapshot->'contact',p.private_snapshot->'questions',p.private_snapshot->'cardName')=p_canonical_text::jsonb
    ORDER BY s.card IS NULL,s.created_at,s.card COLLATE "C",p.id COLLATE "C" LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
    VALUES(p_revision_id,p_merchant_id,p_template_id,p_fingerprint,p_expected->'snapshot',
      pg_catalog.jsonb_build_object('contact',p_expected->'contact','questions',p_expected->'questions','cardName',p_expected->'cardName'),p_canonical_text,p_fingerprint);
  RETURN p_revision_id;
    END
    $$;

CREATE OR REPLACE FUNCTION public.card_runtime_v1_query(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
DECLARE v_dataset text; v_selector jsonb; v_version jsonb; v_template jsonb; v_snapshot jsonb; v_manifest jsonb;
  v_merchant card_app.merchants%ROWTYPE; v_t card_app.card_templates%ROWTYPE; v_share card_app.shared_cards%ROWTYPE;
  v_pub card_app.card_publications%ROWTYPE; v_count bigint; v_section text; v_row record; v_items jsonb:='[]'::jsonb; v_batches text[]:='{}'::text[]; v_batch text:=''; v_batch_count integer:=0; v_item_count integer:=0; v_text text; v_row_bytes bigint; v_meta_bytes bigint;
  v_key jsonb; v_item jsonb; v_cursor refcursor; v_after jsonb:='null'::jsonb; v_done boolean:=true; v_bytes bigint:=0; v_result jsonb; v_versions jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.content_v1_shape(p_args,ARRAY['dataset','selector','version','after'],ARRAY['dataset','selector','version','after']);
  v_dataset:=p_args->>'dataset'; v_selector:=p_args->'selector';
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'dataset')='string' AND pg_catalog.jsonb_typeof(v_selector)='object'
    AND (p_args->'version'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'version')='object')
    AND (p_args->'after'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'after')='array')
    AND (p_args->'version'<>'null'::jsonb OR p_args->'after'='null'::jsonb));
  IF v_dataset='readiness' THEN
    PERFORM card_app.identity_v1_service(p_context);
    PERFORM card_app.content_v1_shape(v_selector,ARRAY[]::text[],ARRAY[]::text[]);
    PERFORM card_app.cards_v1_check(p_args->'version'='null'::jsonb AND p_args->'after'='null'::jsonb);
    SELECT pg_catalog.jsonb_agg(version ORDER BY version) INTO v_versions FROM card_meta.schema_migrations;
    PERFORM card_app.cards_v1_check(v_versions='["20261130093226","20261130113000","20261130120000","20261130121000","20261130122000","20261130123000","20261130124000","20261201090000","20261201091000","20261201093000","20261201100000","20261201100100","20261201120000"]'::jsonb
      AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r')=21
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_')=78);
    PERFORM card_app.cards_v1_check((SELECT count(*)=15 AND pg_catalog.bool_and(p.prosecdef=false AND p.proconfig=CASE WHEN p.proname IN ('card_cards_v2_commit','card_cards_v3_prepare') THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s'] WHEN p.proname IN ('card_runtime_v1_query','card_runtime_v2_query') THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan'] ELSE ARRAY['search_path=pg_catalog, pg_temp'] END
      AND pg_catalog.pg_get_function_identity_arguments(p.oid)=CASE WHEN p.proname='card_cards_v2_template_write' THEN 'p_context jsonb, p_args jsonb, p_request jsonb' ELSE 'p_context jsonb, p_args jsonb' END
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee<>p.proowner AND (a.grantee=0 OR pg_catalog.pg_get_userbyid(a.grantee)<>'service_role' OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
      AND EXISTS(SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE pg_catalog.pg_get_userbyid(a.grantee)='service_role' AND a.privilege_type='EXECUTE' AND NOT a.is_grantable))
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY(ARRAY[
        'card_runtime_v1_query','card_runtime_v2_query','card_cards_v3_prepare','card_runtime_v1_sweep','card_cards_v2_prepare','card_cards_v2_commit','card_cards_v2_recover','card_cards_v2_abort','card_cards_v2_template_write',
        'card_media_v2_stage','card_media_v2_commit','card_media_v2_reconcile','card_media_v2_gc_page','card_media_v2_gc_claim','card_media_v2_gc_finish'])));
    PERFORM card_app.cards_v1_check((SELECT count(*)=2 AND pg_catalog.bool_and(c.relrowsecurity) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='storage' AND c.relname IN ('objects','buckets')));
    -- No low-role permissive access is accepted by this conservative first runtime.
    PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='storage' AND c.relname IN ('objects','buckets') AND p.polpermissive
        AND (0=ANY(p.polroles) OR EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.oid=ANY(p.polroles) AND r.rolname IN ('anon','authenticated')))));
    IF pg_catalog.to_regclass('storage.buckets') IS NULL THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    PERFORM card_app.cards_v1_check(EXISTS(SELECT 1 FROM storage.buckets WHERE id='card-business-private' AND public=false));
    v_version:='{"kind":"readiness"}'::jsonb;
    v_manifest:=pg_catalog.jsonb_build_object('ready',true,'migrations',v_versions,'rpcCount',78);
  ELSIF v_dataset='media_inspect' THEN
    PERFORM card_app.identity_v1_service(p_context);
    PERFORM card_app.cards_v1_check(p_args->'version'='null'::jsonb AND p_args->'after'='null'::jsonb);
    v_manifest:=card_app.media_v2_inspect(p_context,v_selector);
    v_version:='{"kind":"media_inspect"}'::jsonb;
  ELSIF v_dataset LIKE 'owner_%' THEN
    PERFORM card_app.content_v1_shape(v_selector,ARRAY['merchantId','mode','templateId','draft'],ARRAY['merchantId','mode','templateId','draft']);
    PERFORM card_app.cards_v1_owner(p_context,v_selector->>'merchantId');
    PERFORM card_app.cards_v1_check(v_selector->>'mode' IN ('list','get','preview','publish','sync') AND v_dataset IN
      ('owner_templates','owner_manifest','owner_groups','owner_group_products','owner_profile_items','owner_profile_assets','owner_categories','owner_products','owner_tags'));
    SELECT * INTO v_merchant FROM card_app.merchants WHERE id=v_selector->>'merchantId';
    IF v_selector->>'mode'='list' THEN
      PERFORM card_app.cards_v1_check(v_dataset='owner_templates' AND v_selector->'templateId'='null'::jsonb AND v_selector->'draft'='null'::jsonb);
      v_version:=pg_catalog.jsonb_build_object('kind','owner','merchantId',v_merchant.id,'dataVersion',v_merchant.data_version,
        'templateId',NULL,'templateVersion',NULL,'visibility',pg_catalog.pg_current_snapshot()::text);
    ELSE
      PERFORM card_app.cards_v1_check(v_dataset<>'owner_templates');
      IF v_selector->>'mode'='preview' THEN
        PERFORM card_app.cards_v1_check(v_selector->'templateId'='null'::jsonb);
        PERFORM card_app.cards_v1_template(v_selector->'draft',true);
        v_template:=v_selector->'draft'; v_t.id:=''; v_t.version:=0; v_count:=0;
      ELSE
        PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(v_selector->'templateId')='string' AND v_selector->'draft'='null'::jsonb);
        SELECT * INTO v_t FROM card_app.card_templates WHERE merchant_id=v_merchant.id AND id=v_selector->>'templateId';
        IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
        v_template:=v_t.selection||pg_catalog.jsonb_build_object('name',v_t.name);
        SELECT count(*) INTO v_count FROM card_app.shared_cards WHERE template_id=v_t.id AND active;
      END IF;
      v_version:=pg_catalog.jsonb_build_object('kind','owner','merchantId',v_merchant.id,'dataVersion',v_merchant.data_version,
        'templateId',v_selector->'templateId','templateVersion',v_t.version);
      IF v_dataset='owner_manifest' THEN
        v_manifest:=pg_catalog.jsonb_build_object('id',v_t.id,'name',v_template->'name','sections',v_template->'sections',
          'templateVersion',v_t.version,'dataVersion',v_merchant.data_version,'sentCount',v_count,
          'merchant',pg_catalog.jsonb_build_object('id',v_merchant.id,'sceneType',v_merchant.scene_type,'uiConfig',card_app.content_v1_ui(v_merchant.scene_type,v_merchant.ui_config),'dataVersion',v_merchant.data_version),
          'profileRoot',CASE WHEN v_selector->>'mode'='sync' AND v_count=0 THEN NULL ELSE card_app.runtime_v1_profile_root(v_merchant.id) END,
          'contact',CASE WHEN v_selector->>'mode'='sync' AND v_count=0 THEN NULL ELSE card_app.content_v1_contact(v_merchant.id)-'assets' END,
          'questions',CASE WHEN v_selector->>'mode'='sync' AND v_count=0 THEN NULL ELSE card_app.content_v1_questionnaire(v_merchant.id)->'questions' END);
      END IF;
    END IF;
  ELSIF v_dataset LIKE 'public_%' THEN
    PERFORM card_app.content_v1_shape(v_selector,ARRAY['card','version','kind','id','section'],ARRAY['card','version','kind','id','section']);
    PERFORM card_app.cards_v1_check(v_dataset IN ('public_manifest','public_section_items','public_products','public_assets')
      AND pg_catalog.jsonb_typeof(v_selector->'card')='string' AND (v_selector->'version'='null'::jsonb OR pg_catalog.jsonb_typeof(v_selector->'version')='string')
      AND CASE v_selector->>'kind' WHEN 'card' THEN v_selector->'id'='null'::jsonb AND v_selector->'section'='null'::jsonb
        WHEN 'product' THEN v_dataset='public_manifest' AND pg_catalog.jsonb_typeof(v_selector->'id')='string' AND v_selector->'section'='null'::jsonb
        WHEN 'section' THEN v_dataset='public_manifest' AND pg_catalog.jsonb_typeof(v_selector->'id')='string' AND v_selector->>'section' IN ('services','series','cases','qualifications') ELSE false END);
    SELECT * INTO v_share FROM card_app.shared_cards WHERE card=v_selector->>'card' AND active;
    IF NOT FOUND OR v_selector->'version'<>'null'::jsonb AND v_share.revision_id IS DISTINCT FROM v_selector->>'version'
      OR p_args->'version'<>'null'::jsonb AND v_share.revision_id IS DISTINCT FROM p_args->'version'->>'revision' THEN
      PERFORM card_app.raise_business_error('card_not_found','card_inactive');
    END IF;
    SELECT * INTO v_pub FROM card_app.card_publications WHERE id=v_share.revision_id AND merchant_id=v_share.merchant_id AND template_id=v_share.template_id;
    IF NOT FOUND THEN PERFORM card_app.raise_business_error('card_not_found','card_inactive'); END IF;
    v_snapshot:=v_pub.snapshot;
    v_version:=pg_catalog.jsonb_build_object('kind','public','card',v_share.card,'revision',v_share.revision_id);
    IF v_dataset='public_manifest' THEN
      IF v_selector->>'kind'='card' THEN
        v_manifest:=v_snapshot-'products'-'assets';
        FOREACH v_section IN ARRAY ARRAY['services','series','cases','qualifications'] LOOP
          v_manifest:=pg_catalog.jsonb_set(v_manifest,ARRAY['company',v_section,'items'],'[]'::jsonb);
        END LOOP;
        IF v_snapshot->'uiConfig'->'contact'->>'questionnaireMode'<>'required' THEN
          v_manifest:=v_manifest||pg_catalog.jsonb_build_object('contact',v_pub.private_snapshot->'contact'||pg_catalog.jsonb_build_object('maskedPhone',card_app.cards_v1_mask(v_pub.private_snapshot->'contact'->>'phone'),'locked',false));
        END IF;
        v_manifest:=v_manifest||pg_catalog.jsonb_build_object('card',v_share.card,'revision',v_share.revision_id);
      ELSIF v_selector->>'kind'='product' THEN
        SELECT value INTO v_manifest FROM pg_catalog.jsonb_array_elements(v_snapshot->'products') WHERE value->>'id'=v_selector->>'id';
        IF v_manifest IS NULL THEN PERFORM card_app.raise_business_error('product_not_found','card_product_missing'); END IF;
      ELSE
        SELECT value INTO v_manifest FROM pg_catalog.jsonb_array_elements(v_snapshot->'company'->(v_selector->>'section')->'items') WHERE value->>'id'=v_selector->>'id';
        IF v_manifest IS NULL THEN PERFORM card_app.raise_business_error('company_item_not_found','default'); END IF;
      END IF;
    END IF;
  ELSIF v_dataset LIKE 'content_%' THEN
    PERFORM card_app.content_v1_shape(v_selector,ARRAY['merchantId','operation','args'],ARRAY['merchantId','operation','args']);
    PERFORM card_app.content_v1_owner(p_context,v_selector->>'merchantId');
    PERFORM card_app.cards_v1_check(v_dataset=CASE v_selector->>'operation' WHEN 'terms_list' THEN 'content_terms' WHEN 'product_ids' THEN 'content_product_ids'
      WHEN 'selected_products' THEN 'content_selected_products' WHEN 'category_counts' THEN 'content_category_counts' END);
    SELECT * INTO v_merchant FROM card_app.merchants WHERE id=v_selector->>'merchantId';
    v_version:=pg_catalog.jsonb_build_object('kind','content','merchantId',v_merchant.id,'dataVersion',v_merchant.data_version);
  ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
  END IF;
  IF p_args->'version'<>'null'::jsonb AND p_args->'version' IS DISTINCT FROM v_version THEN
    PERFORM card_app.runtime_v1_raise_error('runtime_page_changed');
  END IF;
  IF p_args->'after'<>'null'::jsonb THEN
    IF v_dataset IN ('owner_templates','content_selected_products','content_product_ids') THEN
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=2 AND pg_catalog.jsonb_typeof(p_args->'after'->0)='string'
        AND (p_args->'after'->>0) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
        AND pg_catalog.jsonb_typeof(p_args->'after'->1)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>1) BETWEEN 1 AND 128);
    ELSIF v_dataset='owner_products' THEN
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=3 AND pg_catalog.jsonb_typeof(p_args->'after'->0)='number'
        AND (p_args->'after'->>0)::numeric BETWEEN 1 AND 9007199254740991 AND (p_args->'after'->>0)::numeric=pg_catalog.trunc((p_args->'after'->>0)::numeric)
        AND pg_catalog.jsonb_typeof(p_args->'after'->1)='string' AND (p_args->'after'->>1) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
        AND pg_catalog.jsonb_typeof(p_args->'after'->2)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>2) BETWEEN 1 AND 128);
    ELSIF v_dataset IN ('owner_categories','owner_tags','content_terms','content_category_counts') THEN
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=2
        AND (pg_catalog.jsonb_typeof(p_args->'after'->0)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>0)<=40 OR v_dataset='owner_categories' AND p_args->'after'->0='null'::jsonb)
        AND pg_catalog.jsonb_typeof(p_args->'after'->1)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>1)<=128);
    ELSE
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=CASE WHEN v_dataset IN ('owner_group_products','owner_profile_items','public_section_items') THEN 2 ELSE 1 END
        AND NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(p_args->'after') x(value) WHERE pg_catalog.jsonb_typeof(value)<>'number'
          OR (value#>>'{}')::numeric NOT BETWEEN 1 AND 9007199254740991 OR (value#>>'{}')::numeric<>pg_catalog.trunc((value#>>'{}')::numeric)));
    END IF;
  END IF;
  IF v_manifest IS NOT NULL THEN
    PERFORM card_app.cards_v1_check(p_args->'after'='null'::jsonb OR p_args->'after'='[1]'::jsonb);
    IF p_args->'after'='null'::jsonb THEN v_items:=pg_catalog.jsonb_build_array(v_manifest); END IF;
  ELSE
    v_meta_bytes:=pg_catalog.octet_length(pg_catalog.jsonb_build_object('v',1,'dataset',v_dataset,'version',v_version,'items','[]'::jsonb,'after','null'::jsonb,'done',false)::text)-4;
    v_cursor:=card_app.runtime_v1_rows(v_dataset,v_selector,v_template,v_snapshot,p_args->'after');
    LOOP
      FETCH v_cursor INTO v_key,v_item;
      EXIT WHEN NOT FOUND;
      v_text:=v_item::text;
      v_row_bytes:=pg_catalog.octet_length(v_text);
      IF v_item_count>=16384 OR v_meta_bytes+pg_catalog.octet_length(v_key::text)+v_bytes+v_row_bytes+(CASE WHEN v_item_count>0 THEN 2 ELSE 0 END)>4194240 THEN
        v_done:=false; EXIT;
      END IF;
      v_batch:=CASE WHEN v_batch_count=0 THEN v_text ELSE v_batch||', '||v_text END;
      v_batch_count:=v_batch_count+1;
      IF v_batch_count=32 THEN v_batches:=pg_catalog.array_append(v_batches,v_batch); v_batch:=''; v_batch_count:=0; END IF;
      v_bytes:=v_bytes+v_row_bytes+(CASE WHEN v_item_count>0 THEN 2 ELSE 0 END);
      v_item_count:=v_item_count+1; v_after:=v_key;
      IF v_item_count=16384 THEN v_done:=false; EXIT; END IF;
    END LOOP;
    CLOSE v_cursor;
    IF v_batch_count>0 THEN v_batches:=pg_catalog.array_append(v_batches,v_batch); END IF;
    v_items:=('['||COALESCE(pg_catalog.array_to_string(v_batches,', '),'')||']')::jsonb;
    PERFORM card_app.cards_v1_check(v_done OR v_item_count>0);
  END IF;
  v_result:=pg_catalog.jsonb_build_object('v',1,'dataset',v_dataset,'version',v_version,'items',v_items,
    'after',CASE WHEN v_done THEN 'null'::jsonb ELSE v_after END,'done',v_done);
  PERFORM card_app.cards_v1_check(pg_catalog.octet_length(v_result::text)<=4194304);
  RETURN v_result;
END $$;

CREATE FUNCTION card_app.runtime_v2_rows(p_dataset text,p_selector jsonb,p_template jsonb,p_window jsonb,p_after jsonb) RETURNS refcursor
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
DECLARE c refcursor; mid text; category text; ids text[]; cap integer; a_time timestamptz; a_id text; arr jsonb; first_n integer; last_n integer;
BEGIN
  PERFORM card_app.assert_service_role();
  mid:=p_selector->>'merchantId';
  IF p_dataset IN ('content_selected_products','owner_products') THEN
    category:=card_app.content_v1_text(p_selector#>'{args,categoryId}',128,false);
    SELECT pg_catalog.array_agg(DISTINCT value#>>'{}') INTO ids FROM pg_catalog.jsonb_array_elements(p_selector#>'{args,productIds}');
    cap:=CASE WHEN p_selector#>'{args,limit}'='null'::jsonb THEN cardinality(ids) ELSE LEAST((p_selector#>>'{args,limit}')::integer,cardinality(ids)) END;
    a_time:=CASE WHEN p_after='null'::jsonb THEN 'infinity'::timestamptz ELSE (p_after->>0)::timestamptz END;
    a_id:=CASE WHEN p_after='null'::jsonb THEN '' ELSE p_after->>1 END;
    OPEN c FOR WITH selected AS MATERIALIZED (
      SELECT p.id,p.created_at FROM pg_catalog.unnest(ids) x(id) JOIN card_app.catalog_products p ON p.id=x.id
      WHERE p.merchant_id=mid AND NOT p.archived AND COALESCE(p.category_id,'')=category
      ORDER BY p.created_at DESC,p.id COLLATE "C" DESC LIMIT cap
    ) SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),
      pg_catalog.jsonb_build_object('key',pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),
        'value',card_app.content_v1_product(mid,p.id)) FROM selected p
      WHERE ROW(p.created_at,p.id COLLATE "C")<ROW(a_time,a_id COLLATE "C") ORDER BY p.created_at DESC,p.id COLLATE "C" DESC;
  ELSIF p_dataset='owner_template_summaries' THEN
    OPEN c FOR SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id),
      (card_app.cards_v3_template_projection(mid,t.selection||pg_catalog.jsonb_build_object('name',t.name))-'sections'-'categories')||
        pg_catalog.jsonb_build_object('id',t.id,'sentCount',(SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active))
      FROM card_app.card_templates t WHERE t.merchant_id=mid AND card_app.runtime_v1_after('owner_templates',
        pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id),p_after)
      ORDER BY t.updated_at DESC,t.id COLLATE "C" LIMIT 16384;
  ELSIF p_dataset IN ('public_products','public_assets') THEN
    -- Select only the necessary array once; no snapshot-wide subtraction/copy.
    IF p_dataset='public_products' THEN SELECT p.snapshot->'products' INTO arr FROM card_app.card_publications p WHERE p.id=p_selector->>'revision';
    ELSE SELECT p.snapshot->'assets' INTO arr FROM card_app.card_publications p WHERE p.id=p_selector->>'revision'; END IF;
    first_n:=GREATEST((p_window->>'start')::integer,CASE WHEN p_after='null'::jsonb THEN 0 ELSE (p_after->>0)::integer END);
    last_n:=LEAST((p_window->>'start')::integer+(p_window->>'count')::integer-1,pg_catalog.jsonb_array_length(arr)-1);
    OPEN c FOR SELECT pg_catalog.jsonb_build_array(g.n+1),pg_catalog.jsonb_build_object('ordinal',g.n+1,'value',arr->g.n)
      FROM pg_catalog.generate_series(first_n,last_n) g(n) ORDER BY g.n;
  ELSIF p_dataset='public_section_items' THEN
    SELECT p.snapshot->'company' INTO arr FROM card_app.card_publications p WHERE p.id=p_selector->>'revision';
    OPEN c FOR SELECT pg_catalog.jsonb_build_array(s.ord,i.ord),pg_catalog.jsonb_build_object('section',s.key,'ordinal',i.ord,'item',i.value)
      FROM (VALUES('services',1),('series',2),('cases',3),('qualifications',4)) s(key,ord)
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(arr->s.key->'items') WITH ORDINALITY i(value,ord)
      WHERE card_app.runtime_v1_after('public_section_items',pg_catalog.jsonb_build_array(s.ord,i.ord),p_after) ORDER BY s.ord,i.ord;
  ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
  END IF;
  RETURN c;
END $$;

CREATE FUNCTION public.card_runtime_v2_query(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
DECLARE ds text; selector jsonb; ver jsonb; win jsonb; aft jsonb; result jsonb; one jsonb; legacy jsonb; templ jsonb;
  mid text; dv bigint; tv bigint; v_card text; v_revision text; company jsonb; contact jsonb; ui jsonb; scene text; section_key text; product_count bigint; module_count bigint; asset_count bigint;
  arr jsonb; found_item jsonb; i integer; c refcursor; k jsonb; item jsonb; row_text text; rows_text text[]:='{}'::text[]; batch text:=''; batch_n integer:=0;
  n integer:=0; used_bytes bigint:=0; row_bytes bigint; meta_bytes bigint; done boolean:=true; last_key jsonb:='null'::jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.identity_v1_context(p_context);
  PERFORM card_app.content_v1_shape(p_args,ARRAY['dataset','selector','version','window','after'],ARRAY[]::text[]);
  ds:=p_args->>'dataset'; selector:=p_args->'selector'; ver:=p_args->'version'; win:=p_args->'window'; aft:=p_args->'after';
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'dataset')='string' AND pg_catalog.jsonb_typeof(selector)='object'
    AND (ver='null'::jsonb OR pg_catalog.jsonb_typeof(ver)='object') AND (aft='null'::jsonb OR pg_catalog.jsonb_typeof(aft)='array')
    AND (ver<>'null'::jsonb OR aft='null'::jsonb));
  IF ds IN ('readiness','media_inspect','owner_manifest','owner_groups','owner_group_products','owner_profile_items','owner_profile_assets','owner_categories','owner_tags','content_terms','content_product_ids','content_category_counts') THEN
    PERFORM card_app.cards_v1_check(win='null'::jsonb);
    legacy:=public.card_runtime_v1_query(p_context,p_args-'window');
    result:=legacy||pg_catalog.jsonb_build_object('v',2,'window',NULL);
    PERFORM card_app.cards_v1_check(pg_catalog.octet_length(result::text)<=4194304);
    RETURN result;
  ELSIF ds IN ('owner_template_summaries','owner_template_detail') THEN
    PERFORM card_app.content_v1_shape(selector,ARRAY['merchantId','templateId'],ARRAY[]::text[]);
    mid:=selector->>'merchantId'; PERFORM card_app.cards_v1_owner(p_context,mid);
    SELECT data_version INTO dv FROM card_app.merchants WHERE id=mid;
    PERFORM card_app.cards_v1_check(win='null'::jsonb);
    IF ds='owner_template_summaries' THEN
      PERFORM card_app.cards_v1_check(selector->'templateId'='null'::jsonb);
      result:=pg_catalog.jsonb_build_object('kind','owner','merchantId',mid,'dataVersion',dv,'templateId',NULL,'templateVersion',NULL,'visibility',pg_catalog.pg_current_snapshot()::text);
    ELSE
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(selector->'templateId')='string');
      SELECT t.version,card_app.cards_v3_template_projection(mid,t.selection||pg_catalog.jsonb_build_object('name',t.name))||
        pg_catalog.jsonb_build_object('id',t.id,'sentCount',(SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active)) INTO tv,one
        FROM card_app.card_templates t WHERE t.id=selector->>'templateId' AND t.merchant_id=mid;
      IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
      result:=pg_catalog.jsonb_build_object('kind','owner','merchantId',mid,'dataVersion',dv,'templateId',selector->'templateId','templateVersion',tv);
    END IF;
  ELSIF ds IN ('content_manifest','content_selected_products','owner_products') THEN
    PERFORM card_app.content_v1_shape(selector,ARRAY['merchantId','args'],ARRAY[]::text[]);
    mid:=selector->>'merchantId'; PERFORM card_app.content_v1_owner(p_context,mid);
    SELECT data_version INTO dv FROM card_app.merchants WHERE id=mid;
    result:=pg_catalog.jsonb_build_object('kind','content','merchantId',mid,'dataVersion',dv);
    IF ds='content_manifest' THEN
      PERFORM card_app.content_v1_shape(selector->'args',ARRAY[]::text[],ARRAY[]::text[]);
      PERFORM card_app.cards_v1_check(win='null'::jsonb); one:=pg_catalog.jsonb_build_object('dataVersion',dv);
    ELSE
      PERFORM card_app.content_v1_shape(selector->'args',ARRAY['categoryId','productIds','limit'],ARRAY[]::text[]);
      PERFORM card_app.content_v1_text(selector#>'{args,categoryId}',128,false);
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(selector#>'{args,productIds}')='array' AND pg_catalog.jsonb_array_length(selector#>'{args,productIds}')<=128
        AND NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(selector#>'{args,productIds}') x(value) WHERE pg_catalog.jsonb_typeof(value)<>'string'));
      PERFORM card_app.cards_v1_check(selector#>'{args,limit}'='null'::jsonb OR pg_catalog.jsonb_typeof(selector#>'{args,limit}')='number' AND (selector#>>'{args,limit}') ~ '^[0-9]+$' AND (selector#>>'{args,limit}')::numeric<=2147483647);
    END IF;
  ELSIF ds IN ('public_manifest','public_products','public_assets','public_section_items') THEN
    PERFORM card_app.content_v1_shape(selector,ARRAY['card','version','kind','id','section'],ARRAY[]::text[]);
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(selector->'card')='string' AND (selector->'version'='null'::jsonb OR pg_catalog.jsonb_typeof(selector->'version')='string')
      AND CASE selector->>'kind' WHEN 'card' THEN selector->'id'='null'::jsonb AND selector->'section'='null'::jsonb
        WHEN 'product' THEN ds='public_manifest' AND pg_catalog.jsonb_typeof(selector->'id')='string' AND selector->'section'='null'::jsonb
        WHEN 'section' THEN ds='public_manifest' AND pg_catalog.jsonb_typeof(selector->'id')='string' AND selector->>'section' IN ('services','series','cases','qualifications') ELSE false END);
    SELECT s.card,s.revision_id INTO v_card,v_revision FROM card_app.shared_cards s WHERE s.card=selector->>'card' AND s.active;
    IF NOT FOUND OR selector->'version'<>'null'::jsonb AND v_revision IS DISTINCT FROM selector->>'version' OR ver<>'null'::jsonb AND v_revision IS DISTINCT FROM ver->>'revision' THEN PERFORM card_app.raise_business_error('card_not_found','card_inactive'); END IF;
    IF NOT EXISTS(SELECT 1 FROM card_app.card_publications p JOIN card_app.shared_cards s ON s.card=v_card WHERE p.id=v_revision AND p.merchant_id=s.merchant_id AND p.template_id=s.template_id) THEN PERFORM card_app.raise_business_error('card_not_found','card_inactive'); END IF;
    result:=pg_catalog.jsonb_build_object('kind','public','card',v_card,'revision',v_revision);
    IF ds='public_manifest' THEN
      PERFORM card_app.cards_v1_check(win='null'::jsonb);
      IF selector->>'kind'='card' THEN
        SELECT p.snapshot,p.private_snapshot->'contact' INTO arr,legacy FROM card_app.card_publications p WHERE p.id=v_revision;
        company:=arr->'company'; contact:=arr->'contact'; ui:=arr->'uiConfig'; scene:=arr->>'sceneType';
        product_count:=(arr->>'productCount')::bigint; module_count:=(arr->>'moduleCount')::bigint; asset_count:=pg_catalog.jsonb_array_length(arr->'assets');
        arr:=NULL;
        FOREACH section_key IN ARRAY ARRAY['services','series','cases','qualifications'] LOOP company:=pg_catalog.jsonb_set(company,ARRAY[section_key,'items'],'[]'::jsonb); END LOOP;
        IF ui#>>'{contact,questionnaireMode}'<>'required' THEN contact:=legacy||pg_catalog.jsonb_build_object('maskedPhone',card_app.cards_v1_mask(legacy->>'phone'),'locked',false); END IF;
        one:=pg_catalog.jsonb_build_object('value',pg_catalog.jsonb_build_object('company',company,'contact',contact,'uiConfig',ui,'sceneType',scene,'productCount',product_count,'moduleCount',module_count,'card',v_card,'revision',v_revision),'productTotal',product_count,'assetTotal',asset_count);
      ELSIF selector->>'kind'='product' THEN
        SELECT p.snapshot->'products' INTO arr FROM card_app.card_publications p WHERE p.id=v_revision;
        FOR i IN 0..pg_catalog.jsonb_array_length(arr)-1 LOOP
          found_item:=arr->i; IF found_item->>'id'=selector->>'id' THEN one:=found_item; EXIT; END IF;
        END LOOP;
        IF one IS NULL THEN PERFORM card_app.raise_business_error('product_not_found','card_product_missing'); END IF;
      ELSE
        SELECT x.value INTO one FROM card_app.card_publications p CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.snapshot->'company'->(selector->>'section')->'items') x(value) WHERE p.id=v_revision AND x.value->>'id'=selector->>'id';
        IF one IS NULL THEN PERFORM card_app.raise_business_error('company_item_not_found','default'); END IF;
      END IF;
    END IF;
    selector:=selector||pg_catalog.jsonb_build_object('revision',v_revision);
  ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
  END IF;
  IF ver<>'null'::jsonb AND ver IS DISTINCT FROM result THEN PERFORM card_app.runtime_v1_raise_error('runtime_page_changed'); END IF;
  ver:=result;
  IF ds IN ('content_selected_products','owner_products','public_products','public_assets') THEN
    PERFORM card_app.content_v1_shape(win,ARRAY['start','count'],ARRAY[]::text[]);
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(win->'start')='number' AND (win->>'start') ~ '^[0-9]+$' AND (win->>'start')::numeric<=9007199254740991
      AND pg_catalog.jsonb_typeof(win->'count')='number' AND (win->>'count') ~ '^[0-9]+$' AND (win->>'count')::integer BETWEEN 1 AND CASE WHEN ds='public_assets' THEN 8192 ELSE 128 END);
    IF ds IN ('public_products','public_assets') THEN PERFORM card_app.cards_v1_check((win->>'start')::numeric<=181520);
    ELSE PERFORM card_app.cards_v1_check((win->>'count')::integer=pg_catalog.jsonb_array_length(selector#>'{args,productIds}')); END IF;
  ELSE PERFORM card_app.cards_v1_check(win='null'::jsonb); END IF;
  IF aft<>'null'::jsonb THEN
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(aft)='array');
    IF ds IN ('content_selected_products','owner_products','owner_template_summaries') THEN
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(aft)=2 AND pg_catalog.jsonb_typeof(aft->0)='string' AND (aft->>0) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' AND pg_catalog.jsonb_typeof(aft->1)='string' AND card_app.identity_v1_utf16_length(aft->>1) BETWEEN 1 AND 128);
    ELSE
      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(aft)=CASE WHEN ds='public_section_items' THEN 2 ELSE 1 END AND NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(aft) x(value) WHERE pg_catalog.jsonb_typeof(value)<>'number' OR (value#>>'{}') !~ '^[0-9]+$' OR (value#>>'{}')::numeric NOT BETWEEN 1 AND 181520));
      IF ds IN ('public_products','public_assets') THEN PERFORM card_app.cards_v1_check((aft->>0)::bigint BETWEEN (win->>'start')::bigint+1 AND (win->>'start')::bigint+(win->>'count')::bigint); END IF;
    END IF;
  END IF;
  IF one IS NOT NULL THEN
    PERFORM card_app.cards_v1_check(aft='null'::jsonb OR aft='[1]'::jsonb);
    arr:=CASE WHEN aft='null'::jsonb THEN pg_catalog.jsonb_build_array(one) ELSE '[]'::jsonb END;
  ELSE
    meta_bytes:=pg_catalog.octet_length(pg_catalog.jsonb_build_object('v',2,'dataset',ds,'version',ver,'window',win,'items','[]'::jsonb,'after','null'::jsonb,'done',false)::text)-4;
    c:=card_app.runtime_v2_rows(ds,selector,templ,win,aft);
    LOOP
      FETCH c INTO k,item; EXIT WHEN NOT FOUND;
      row_text:=item::text; row_bytes:=pg_catalog.octet_length(row_text);
      IF n>=16384 OR meta_bytes+pg_catalog.octet_length(k::text)+used_bytes+row_bytes+(CASE WHEN n>0 THEN 2 ELSE 0 END)>4194304 THEN done:=false; EXIT; END IF;
      batch:=CASE WHEN batch_n=0 THEN row_text ELSE batch||', '||row_text END; batch_n:=batch_n+1;
      IF batch_n=32 THEN rows_text:=pg_catalog.array_append(rows_text,batch); batch:=''; batch_n:=0; END IF;
      used_bytes:=used_bytes+row_bytes+CASE WHEN n>0 THEN 2 ELSE 0 END; n:=n+1; last_key:=k;
    END LOOP;
    CLOSE c;
    IF batch_n>0 THEN rows_text:=pg_catalog.array_append(rows_text,batch); END IF;
    arr:=('['||COALESCE(pg_catalog.array_to_string(rows_text,', '),'')||']')::jsonb;
    PERFORM card_app.cards_v1_check(done OR n>0);
  END IF;
  result:=pg_catalog.jsonb_build_object('v',2,'dataset',ds,'version',ver,'window',win,'items',arr,'after',CASE WHEN done THEN 'null'::jsonb ELSE last_key END,'done',done);
  PERFORM card_app.cards_v1_check(pg_catalog.octet_length(result::text)<=4194304);
  RETURN result;
END $$;


REVOKE ALL ON FUNCTION card_app.cards_v2_products(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_products(text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v3_identity(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v3_identity(text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v3_template_projection(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v3_template_projection(text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v3_prepare(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v3_prepare(jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v2_commit(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v2_commit(jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.runtime_v1_rows(text,jsonb,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v1_rows(text,jsonb,jsonb,jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v1_revision(text,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v1_revision(text,text,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.runtime_v2_rows(text,jsonb,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v2_rows(text,jsonb,jsonb,jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_runtime_v2_query(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v2_query(jsonb,jsonb) TO service_role;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261201120000','card_runtime_linear',1,21);
COMMIT;
