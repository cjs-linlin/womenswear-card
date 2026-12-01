-- Narrow equivalent template projections; immutable publication algorithms and constraints remain unchanged.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201120000' AND name='card_runtime_linear')
    OR EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201123000' OR name='card_template_projection')
    OR pg_catalog.to_regprocedure('card_app.cards_v4_template_projection(text,jsonb,boolean)') IS NOT NULL THEN RAISE EXCEPTION 'CARD_TEMPLATE_PROJECTION_GUARD'; END IF;
END $guard$;
CREATE FUNCTION card_app.cards_v4_template_projection(p_mid text, p_template jsonb, p_detail boolean)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE b jsonb; root jsonb; qr text; n bigint; cover text; v_summary jsonb; sections jsonb; categories jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.cards_v1_check(p_detail IS NOT NULL);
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
  -- The complete candidate-media validation above dominates this same-STABLE-snapshot subset.
  -- Only existence and the first public media ID are needed by the original summary.
  WITH ranked AS (SELECT s.*,pg_catalog.row_number() OVER(PARTITION BY category_ordinal ORDER BY created_at DESC,product_id COLLATE "C" DESC) AS rank
      FROM card_app.cards_v2_products(p_mid,p_template) s),
  chosen AS MATERIALIZED (SELECT r.category_ordinal,r.rank,
      (SELECT x.id FROM pg_catalog.jsonb_array_elements_text(p.media_ids) WITH ORDINALITY x(id,ord) WHERE x.id<>qr ORDER BY x.ord LIMIT 1) AS public_first
    FROM ranked r JOIN card_app.catalog_products p ON p.id=r.product_id WHERE r.selected_limit IS NULL OR r.rank<=r.selected_limit),
  published AS (SELECT * FROM chosen WHERE public_first IS NOT NULL)
  SELECT count(*),(pg_catalog.array_agg(public_first ORDER BY category_ordinal,rank))[1] INTO n,cover FROM published;
  cover:=COALESCE(NULLIF(b#>>'{snapshot,company,series,items,0,mediaIds,0}',''),NULLIF(b#>>'{snapshot,company,cases,items,0,mediaIds,0}',''),cover,
    (SELECT x.value->>'id' FROM pg_catalog.jsonb_array_elements(b#>'{snapshot,assets}') WITH ORDINALITY x(value,ord) WHERE x.value->>'kind'='image' ORDER BY x.ord LIMIT 1),'');
  v_summary:=pg_catalog.jsonb_build_object('name',p_template->'name','companyName',b#>'{snapshot,company,name}',
    'productCount',n,'moduleCount',b#>'{snapshot,moduleCount}','coverMediaId',cover);
  IF NOT p_detail THEN RETURN v_summary; END IF;
  SELECT m.profile INTO root FROM card_app.merchants m WHERE m.id=p_mid;
  sections:=pg_catalog.jsonb_build_object('intro',pg_catalog.jsonb_build_object('selected',b#>'{snapshot,company,intro,enabled}'));
  SELECT sections||pg_catalog.jsonb_object_agg(s.key,pg_catalog.jsonb_build_object('itemIds',
    COALESCE((SELECT pg_catalog.jsonb_agg(i.value->'id' ORDER BY i.ord)
      FROM pg_catalog.jsonb_array_elements(root->s.key->'items') WITH ORDINALITY i(value,ord)
      WHERE (root->s.key->>'enabled')::boolean AND p_template->'sections'->s.key->'itemIds' ? (i.value->>'id')
        AND (s.key<>'qualifications' OR pg_catalog.jsonb_array_length(i.value->'mediaIds')>0)),'[]'::jsonb),
    'limit',p_template->'sections'->s.key->'limit')) INTO sections
    FROM (VALUES('services'),('series'),('cases'),('qualifications')) s(key);
  WITH groups AS MATERIALIZED (SELECT g.value->>'categoryId' AS category_id,g.value->'limit' AS selected_limit,g.ord
      FROM pg_catalog.jsonb_array_elements(p_template->'categories') WITH ORDINALITY g(value,ord)
      WHERE EXISTS(SELECT 1 FROM card_app.catalog_terms c WHERE c.id=g.value->>'categoryId' AND c.merchant_id=p_mid AND c.kind='category') OR g.value->>'categoryId'=''),
  selected AS MATERIALIZED (SELECT s.* FROM card_app.cards_v2_products(p_mid,p_template) s)
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('categoryId',g.category_id,'limit',g.selected_limit,
    'productIds',COALESCE((SELECT pg_catalog.jsonb_agg(p.product_id ORDER BY p.created_at DESC,p.product_id COLLATE "C" DESC) FROM selected p
      JOIN card_app.catalog_products cp ON cp.id=p.product_id WHERE COALESCE(cp.category_id,'')=g.category_id),'[]'::jsonb)) ORDER BY g.ord),'[]'::jsonb)
    INTO categories FROM groups g;
  RETURN v_summary||pg_catalog.jsonb_build_object('sections',sections,'categories',categories);
END $function$;

CREATE OR REPLACE FUNCTION card_app.cards_v3_template_projection(p_mid text,p_template jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  RETURN card_app.cards_v4_template_projection(p_mid,p_template,true);
END $$;

CREATE OR REPLACE FUNCTION card_app.runtime_v2_rows(p_dataset text,p_selector jsonb,p_template jsonb,p_window jsonb,p_after jsonb) RETURNS refcursor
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
    -- Bound computation as well as response bytes. Read one lookahead row.
    -- A complete max template occupies its own page; small templates share up to eight.
    OPEN c FOR WITH listed AS MATERIALIZED (
      SELECT t.id,t.name,t.selection,t.updated_at FROM card_app.card_templates t WHERE t.merchant_id=mid AND card_app.runtime_v1_after('owner_templates',
        pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id),p_after)
      ORDER BY t.updated_at DESC,t.id COLLATE "C" LIMIT 9
    ), ranked AS MATERIALIZED (
      SELECT t.*,pg_catalog.row_number() OVER(ORDER BY t.updated_at DESC,t.id COLLATE "C") AS ord,
        pg_catalog.sum((SELECT COALESCE(pg_catalog.sum(pg_catalog.jsonb_array_length(g.value->'productIds')),0)
          FROM pg_catalog.jsonb_array_elements(t.selection->'categories') g(value))) OVER(ORDER BY t.updated_at DESC,t.id COLLATE "C") AS work
      FROM listed t
    ), page AS MATERIALIZED (
      SELECT * FROM ranked WHERE ord<=8 AND (ord=1 OR work<=20000)
    ) SELECT q.key,q.value FROM (
      SELECT t.ord,pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id) AS key,
        card_app.cards_v4_template_projection(mid,t.selection||pg_catalog.jsonb_build_object('name',t.name),false)||
          pg_catalog.jsonb_build_object('id',t.id,'sentCount',(SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active)) AS value FROM page t
      UNION ALL
      -- Internal-only lookahead sentinel; the public query emits the last real cursor.
      SELECT 10::bigint,NULL::jsonb,NULL::jsonb WHERE EXISTS(SELECT 1 FROM ranked r WHERE r.ord>(SELECT max(p.ord) FROM page p))
    ) q ORDER BY q.ord;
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
    PERFORM card_app.cards_v1_check(v_versions='["20261130093226","20261130113000","20261130120000","20261130121000","20261130122000","20261130123000","20261130124000","20261201090000","20261201091000","20261201093000","20261201100000","20261201100100","20261201120000","20261201123000"]'::jsonb
      AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r')=21
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_')=78
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin'))=110);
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

CREATE OR REPLACE FUNCTION public.card_runtime_v2_query(p_context jsonb,p_args jsonb) RETURNS jsonb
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
      IF ds='owner_template_summaries' AND item IS NULL THEN done:=false;EXIT;END IF;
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
REVOKE ALL ON FUNCTION card_app.cards_v4_template_projection(text,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v4_template_projection(text,jsonb,boolean) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v3_template_projection(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v3_template_projection(text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.runtime_v2_rows(text,jsonb,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v2_rows(text,jsonb,jsonb,jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_runtime_v2_query(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v2_query(jsonb,jsonb) TO service_role;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261201123000','card_template_projection',1,21);
COMMIT;
