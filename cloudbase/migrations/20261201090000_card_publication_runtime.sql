-- Immutable publication runtime: bounded reads and durable small intents.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130124000' AND name='card_media_interfaces') THEN
    RAISE EXCEPTION 'CARD_RUNTIME_BASE_REQUIRED';
  END IF;
  IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201090000' OR name='card_publication_runtime')
    OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='card_app' AND (p.proname ~ '^runtime_v1_' OR p.proname ~ '^cards_v2_')
        OR n.nspname='public' AND (p.proname ~ '^card_runtime_v1_' OR p.proname ~ '^card_cards_v2_')) THEN
    RAISE EXCEPTION 'CARD_RUNTIME_COLLISION';
  END IF;
END $guard$;

-- Runtime readiness can inspect the immutable migration ledger, never write it.
GRANT USAGE ON SCHEMA card_meta TO service_role;
GRANT SELECT ON card_meta.schema_migrations TO service_role;

CREATE FUNCTION card_app.runtime_v1_raise_error(p_code text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_code NOT IN ('runtime_operation_expired','runtime_operation_sealed','runtime_page_changed') OR p_code IS NULL THEN
    RAISE EXCEPTION 'CARD_ERROR_PROTOCOL_INVALID';
  END IF;
  RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='CARD_ERROR_V1:'||pg_catalog.jsonb_build_object('code',p_code,'messageKey','default')::text;
END $$;

CREATE FUNCTION card_app.runtime_v1_after(p_dataset text,p_key jsonb,p_after jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_after='null'::jsonb THEN RETURN true; END IF;
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_after)='array' AND pg_catalog.jsonb_array_length(p_key)=pg_catalog.jsonb_array_length(p_after));
  IF p_dataset IN ('owner_templates') THEN
    RETURN p_key->>0<p_after->>0 OR p_key->>0=p_after->>0 AND (p_key->>1) COLLATE "C">(p_after->>1) COLLATE "C";
  ELSIF p_dataset='owner_products' THEN
    RETURN (p_key->>0)::bigint>(p_after->>0)::bigint OR p_key->0=p_after->0 AND
      (p_key->>1<p_after->>1 OR p_key->>1=p_after->>1 AND (p_key->>2) COLLATE "C"<(p_after->>2) COLLATE "C");
  ELSIF p_dataset IN ('content_selected_products','content_product_ids') THEN
    RETURN p_key->>0<p_after->>0 OR p_key->>0=p_after->>0 AND (p_key->>1) COLLATE "C"<(p_after->>1) COLLATE "C";
  ELSIF p_dataset IN ('content_terms','content_category_counts','owner_tags','owner_categories') THEN
    RETURN p_key->0='null'::jsonb AND p_after->0<>'null'::jsonb OR p_key->0<>'null'::jsonb AND p_after->0<>'null'::jsonb AND
      ROW((p_key->>0) COLLATE "C",(p_key->>1) COLLATE "C")>ROW((p_after->>0) COLLATE "C",(p_after->>1) COLLATE "C");
  ELSIF pg_catalog.jsonb_array_length(p_key)=2 THEN
    RETURN ROW((p_key->>0)::bigint,(p_key->>1)::bigint)>ROW((p_after->>0)::bigint,(p_after->>1)::bigint);
  ELSE RETURN (p_key->>0)::bigint>(p_after->>0)::bigint;
  END IF;
END $$;

CREATE FUNCTION card_app.runtime_v1_rows(p_dataset text,p_selector jsonb,p_template jsonb,p_snapshot jsonb,p_after jsonb)
RETURNS refcursor
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_cursor refcursor; v_id text:=p_selector->>'merchantId'; v_filter jsonb; v_operation text:=p_selector->>'operation';
  v_after_category bigint; v_after_time timestamp with time zone; v_after_id text;
  v_array jsonb; v_start bigint;
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_dataset='owner_templates' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id),
      pg_catalog.jsonb_build_object('id',t.id,'name',t.name,'sections',t.selection->'sections','templateVersion',t.version,
        'sentCount',(SELECT count(*) FROM card_app.shared_cards s WHERE s.template_id=t.id AND s.active))
      FROM card_app.card_templates t WHERE t.merchant_id=v_id AND card_app.runtime_v1_after(p_dataset,
        pg_catalog.jsonb_build_array(pg_catalog.to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),t.id),p_after)
      ORDER BY t.updated_at DESC,t.id COLLATE "C" LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='owner_groups' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(g.ord),pg_catalog.jsonb_build_object('ordinal',g.ord,'categoryId',g.value->'categoryId','limit',g.value->'limit')
      FROM pg_catalog.jsonb_array_elements(p_template->'categories') WITH ORDINALITY g(value,ord)
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(g.ord),p_after) ORDER BY g.ord LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='owner_group_products' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(g.ord,p.ord),pg_catalog.jsonb_build_object('groupOrdinal',g.ord,'ordinal',p.ord,'productId',p.value)
      FROM pg_catalog.jsonb_array_elements(p_template->'categories') WITH ORDINALITY g(value,ord)
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(g.value->'productIds') WITH ORDINALITY p(value,ord)
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(g.ord,p.ord),p_after) ORDER BY g.ord,p.ord LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset IN ('owner_profile_items','public_section_items') THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(s.ord,i.ord),pg_catalog.jsonb_build_object('section',s.key,'ordinal',i.ord,'item',i.value)
      FROM (SELECT m.profile AS doc FROM card_app.merchants m WHERE m.id=v_id AND p_dataset='owner_profile_items'
        UNION ALL SELECT p_snapshot->'company' WHERE p_dataset='public_section_items') d
      CROSS JOIN(VALUES('services',1),('series',2),('cases',3),('qualifications',4)) s(key,ord)
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(d.doc->s.key->'items') WITH ORDINALITY i(value,ord)
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(s.ord,i.ord),p_after) ORDER BY s.ord,i.ord LIMIT 2048;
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
      FROM ordered u WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(u.ord),p_after) ORDER BY u.ord LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='owner_categories' THEN
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(c.name_key,c.id),pg_catalog.jsonb_build_object('id',c.id,'name',c.name)
      FROM card_app.cards_v2_categories(v_id,p_template) c WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(c.name_key,c.id),p_after) ORDER BY c.ordinal LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='owner_products' THEN
    v_after_category:=CASE WHEN p_after='null'::jsonb THEN 0 ELSE (p_after->>0)::bigint END;
    v_after_time:=CASE WHEN p_after='null'::jsonb THEN 'infinity'::timestamptz ELSE (p_after->>1)::timestamptz END;
    v_after_id:=CASE WHEN p_after='null'::jsonb THEN '' ELSE p_after->>2 END;
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(p.category_ordinal,pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.product_id),
      card_app.content_v1_product(v_id,p.product_id) FROM card_app.cards_v2_products(v_id,p_template) p
      WHERE p.category_ordinal>v_after_category OR p.category_ordinal=v_after_category
        AND ROW(p.created_at,p.product_id COLLATE "C")<ROW(v_after_time,v_after_id COLLATE "C")
      ORDER BY p.category_ordinal,p.created_at DESC,p.product_id COLLATE "C" DESC LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='owner_tags' THEN
    OPEN v_cursor FOR WITH tags AS (SELECT DISTINCT ids.id FROM card_app.cards_v2_products(v_id,p_template) s JOIN card_app.catalog_products p ON p.id=s.product_id
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(p.tag_ids) ids(id))
      SELECT pg_catalog.jsonb_build_array(t.name_key,t.id),pg_catalog.jsonb_build_object('id',t.id,'name',t.name) FROM tags ids
      JOIN card_app.catalog_terms t ON t.merchant_id=v_id AND t.kind='tag' AND t.id=ids.id
      WHERE card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(t.name_key,t.id),p_after) ORDER BY t.name_key COLLATE "C",t.id COLLATE "C" LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset IN ('public_products','public_assets') THEN
    -- Extract once, then visit only this immutable revision's ordinal window.
    -- jsonb_array_elements would materialize the complete 181,520-asset array
    -- and invoke the cursor predicate for every element on every page.
    v_array:=p_snapshot->CASE WHEN p_dataset='public_products' THEN 'products' ELSE 'assets' END;
    v_start:=CASE WHEN p_after='null'::jsonb THEN 0 ELSE (p_after->>0)::bigint END;
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(g.n+1),v_array->g.n::integer
      FROM pg_catalog.generate_series(v_start,LEAST(v_start+2047,pg_catalog.jsonb_array_length(v_array)::bigint-1)) g(n) ORDER BY g.n;
    RETURN v_cursor;
  ELSIF p_dataset='content_terms' THEN
    PERFORM card_app.content_v1_shape(p_selector->'args',ARRAY['type'],ARRAY['type']);
    PERFORM card_app.cards_v1_check(p_selector->'args'->>'type' IN ('categories','tags'));
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(t.name_key,t.id),pg_catalog.jsonb_build_object('id',t.id,'name',t.name)
      FROM card_app.catalog_terms t WHERE t.merchant_id=v_id AND t.kind=CASE WHEN p_selector->'args'->>'type'='categories' THEN 'category' ELSE 'tag' END
        AND card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(t.name_key,t.id),p_after) ORDER BY t.name_key COLLATE "C",t.id COLLATE "C" LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='content_category_counts' THEN
    PERFORM card_app.content_v1_shape(p_selector->'args',ARRAY[]::text[],ARRAY[]::text[]);
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(t.name_key,t.id),pg_catalog.jsonb_build_object('id',t.id,'name',t.name,
        'total',(SELECT count(*) FROM card_app.catalog_products p WHERE p.merchant_id=v_id AND p.category_id=t.id AND NOT p.archived))
      FROM card_app.catalog_terms t WHERE t.merchant_id=v_id AND t.kind='category'
        AND card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(t.name_key,t.id),p_after) ORDER BY t.name_key COLLATE "C",t.id COLLATE "C" LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='content_selected_products' THEN
    PERFORM card_app.content_v1_shape(p_selector->'args',ARRAY['categoryId','productIds','limit'],ARRAY['categoryId','productIds','limit']);
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_selector->'args'->'productIds')='array'
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(p_selector->'args'->'productIds') x(value) WHERE pg_catalog.jsonb_typeof(value)<>'string'));
    PERFORM card_app.content_v1_text(p_selector->'args'->'categoryId',128,false);
    PERFORM card_app.cards_v1_check(p_selector->'args'->'limit'='null'::jsonb OR pg_catalog.jsonb_typeof(p_selector->'args'->'limit')='number'
      AND (p_selector->'args'->>'limit') ~ '^[0-9]+$' AND (p_selector->'args'->>'limit')::numeric<=2147483647);
    v_after_time:=CASE WHEN p_after='null'::jsonb THEN 'infinity'::timestamptz ELSE (p_after->>0)::timestamptz END;
    v_after_id:=CASE WHEN p_after='null'::jsonb THEN '' ELSE p_after->>1 END;
    OPEN v_cursor FOR WITH ids AS MATERIALIZED (SELECT DISTINCT value#>>'{}' AS id FROM pg_catalog.jsonb_array_elements(p_selector->'args'->'productIds')),
      selected AS MATERIALIZED (SELECT p.id,p.created_at FROM ids
      JOIN card_app.catalog_products p ON p.id=ids.id AND p.merchant_id=v_id AND NOT p.archived AND COALESCE(p.category_id,'')=p_selector->'args'->>'categoryId'
      ORDER BY p.created_at DESC,p.id COLLATE "C" DESC LIMIT CASE WHEN p_selector->'args'->'limit'='null'::jsonb THEN NULL ELSE (p_selector->'args'->>'limit')::integer END)
    SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),card_app.content_v1_product(v_id,p.id)
      FROM selected p WHERE ROW(p.created_at,p.id COLLATE "C")<ROW(v_after_time,v_after_id COLLATE "C")
      ORDER BY p.created_at DESC,p.id COLLATE "C" DESC LIMIT 2048;
    RETURN v_cursor;
  ELSIF p_dataset='content_product_ids' THEN
    PERFORM card_app.content_v1_shape(p_selector->'args',ARRAY['filter'],ARRAY['filter']);
    v_filter:=card_app.content_v1_filter(p_selector->'args'->'filter');
    OPEN v_cursor FOR SELECT pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),pg_catalog.jsonb_build_object('id',p.id)
      FROM card_app.catalog_products p WHERE p.merchant_id=v_id AND p.archived=(v_filter->>'archived')::boolean
        AND (CASE WHEN (v_filter->>'exactCategory')::boolean THEN COALESCE(p.category_id,'')=v_filter->>'categoryId' ELSE v_filter->>'categoryId'='' OR p.category_id=v_filter->>'categoryId' END)
        AND (v_filter->>'tagId'='' OR p.tag_ids ? (v_filter->>'tagId')) AND (v_filter->'productIds'='null'::jsonb OR v_filter->'productIds' ? p.id)
        AND (v_filter->>'keyword'='' OR pg_catalog.strpos(pg_catalog.translate(p.name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),pg_catalog.translate(v_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0
          OR pg_catalog.strpos(pg_catalog.translate(p.sku,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),pg_catalog.translate(v_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0
          OR EXISTS(SELECT 1 FROM card_app.catalog_terms t WHERE t.merchant_id=v_id AND t.kind='tag' AND p.tag_ids ? t.id AND pg_catalog.strpos(t.name_key,pg_catalog.translate(v_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0))
        AND card_app.runtime_v1_after(p_dataset,pg_catalog.jsonb_build_array(pg_catalog.to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),p.id),p_after)
      ORDER BY p.created_at DESC,p.id COLLATE "C" DESC LIMIT 2048;
    RETURN v_cursor;
  ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
  END IF;
END $$;

CREATE FUNCTION card_app.runtime_v1_profile_root(p_merchant_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_doc jsonb; v_section text;
BEGIN
  PERFORM card_app.assert_service_role();
  SELECT '{"englishName":"","slogan":"","intro":{"enabled":true,"mediaIds":[]},"services":{"enabled":true,"items":[]},"series":{"enabled":true,"items":[]},"cases":{"enabled":false,"items":[]},"qualifications":{"enabled":false,"items":[]}}'::jsonb
    ||profile||pg_catalog.jsonb_build_object('merchantId',id,'uiConfig',card_app.content_v1_ui(scene_type,ui_config)) INTO v_doc FROM card_app.merchants WHERE id=p_merchant_id;
  IF v_doc IS NULL THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
  FOREACH v_section IN ARRAY ARRAY['services','series','cases','qualifications'] LOOP
    v_doc:=pg_catalog.jsonb_set(v_doc,ARRAY[v_section,'items'],'[]'::jsonb);
  END LOOP;
  RETURN v_doc-'assets';
END $$;

CREATE FUNCTION card_app.cards_v2_categories(p_merchant_id text,p_template jsonb)
RETURNS TABLE(ordinal bigint,id text,name text,name_key text,selection jsonb)
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  RETURN QUERY WITH categories AS (
    SELECT t.id,t.name,t.name_key,false AS last FROM card_app.catalog_terms t WHERE t.merchant_id=p_merchant_id AND t.kind='category'
    UNION ALL SELECT ''::text,'未分类'::text,NULL::text,true
  ), chosen AS (
    SELECT c.*,s.value AS selection FROM categories c JOIN pg_catalog.jsonb_array_elements(p_template->'categories') s(value) ON s.value->>'categoryId'=c.id
  ) SELECT pg_catalog.row_number() OVER(ORDER BY c.last,c.name_key COLLATE "C",c.id COLLATE "C"),c.id,c.name,c.name_key,c.selection FROM chosen c
    ORDER BY c.last,c.name_key COLLATE "C",c.id COLLATE "C";
END $$;

CREATE FUNCTION card_app.cards_v2_products(p_merchant_id text,p_template jsonb)
RETURNS TABLE(category_ordinal bigint,category_name text,product_id text,created_at timestamp with time zone,selected_limit integer)
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  RETURN QUERY SELECT c.ordinal,c.name,p.id,p.created_at,
    CASE WHEN c.selection->'limit'='null'::jsonb THEN NULL ELSE LEAST((c.selection->>'limit')::numeric,pg_catalog.jsonb_array_length(c.selection->'productIds'))::integer END
    FROM card_app.cards_v2_categories(p_merchant_id,p_template) c
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(c.selection->'productIds') ids(id)
    JOIN card_app.catalog_products p ON p.id=ids.id AND p.merchant_id=p_merchant_id AND NOT p.archived AND COALESCE(p.category_id,'')=c.id
    ORDER BY c.ordinal,p.created_at DESC,p.id COLLATE "C" DESC;
END $$;

-- All keys in a validated publication belong to this fixed ASCII domain.
-- JSONB's string/numeric rendering is deliberately never used as canonical JSON.
CREATE FUNCTION card_app.runtime_v1_canonical_value(p_value jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_type text; v_text text; v_number numeric;
BEGIN
  PERFORM card_app.assert_service_role();
  v_type:=pg_catalog.jsonb_typeof(p_value);
  IF v_type='string' THEN
    v_text:=p_value#>>'{}';
    IF pg_catalog.strpos(v_text,'"')=0 AND pg_catalog.strpos(v_text,E'\\')=0 AND v_text !~ '[[:cntrl:]]' THEN
      RETURN '"'||v_text||'"';
    END IF;
    RETURN '"'||COALESCE((SELECT pg_catalog.string_agg(CASE pg_catalog.ascii(c)
      WHEN 34 THEN E'\\"' WHEN 92 THEN E'\\\\' WHEN 8 THEN E'\\b' WHEN 9 THEN E'\\t'
      WHEN 10 THEN E'\\n' WHEN 12 THEN E'\\f' WHEN 13 THEN E'\\r'
      ELSE CASE WHEN pg_catalog.ascii(c)<32 THEN E'\\u00'||pg_catalog.lpad(pg_catalog.to_hex(pg_catalog.ascii(c)),2,'0') ELSE c END END,'' ORDER BY n)
      FROM pg_catalog.generate_series(1,pg_catalog.length(v_text)) n CROSS JOIN LATERAL (SELECT pg_catalog.substr(v_text,n,1) c) chars),'')||'"';
  ELSIF v_type='number' THEN
    v_number:=(p_value#>>'{}')::numeric;
    PERFORM card_app.cards_v1_check(v_number=pg_catalog.trunc(v_number) AND pg_catalog.abs(v_number)<=9007199254740991);
    RETURN v_number::bigint::text;
  ELSIF v_type IN ('null','boolean') THEN RETURN p_value#>>'{}';
  ELSIF v_type='array' THEN
    RETURN '['||COALESCE((SELECT pg_catalog.string_agg(COALESCE(card_app.runtime_v1_canonical_value(e.value),'null'),',' ORDER BY e.ord)
      FROM pg_catalog.jsonb_array_elements(p_value) WITH ORDINALITY e(value,ord)),'')||']';
  ELSIF v_type='object' THEN
    PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE NOT k=ANY(ARRAY[
      'company','products','contact','assets','productCount','moduleCount','sceneType','uiConfig','name','englishName','slogan','description',
      'intro','services','series','cases','qualifications','enabled','mediaIds','title','items','id','sku','categoryId','categoryName','tagNames',
      'maskedPhone','locked','phone','address','qrMediaId','kind','contentType','bytes','hasPoster','tabs','introModules','showcase',
      'showCode','codeLabel','codePlaceholder','searchPlaceholder','cardStyle','questionnaireMode','type','required','placeholder','options'])));
    RETURN '{'||COALESCE((SELECT pg_catalog.string_agg(card_app.runtime_v1_canonical_value(pg_catalog.to_jsonb(e.key))||':'||
      COALESCE(card_app.runtime_v1_canonical_value(e.value),'null'),',' ORDER BY e.key COLLATE "C") FROM pg_catalog.jsonb_each(p_value) e),'')||'}';
  END IF;
  PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); RETURN NULL;
END $$;

CREATE FUNCTION card_app.cards_v2_canonical(p_publication jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_text text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.content_v1_shape(p_publication,ARRAY['snapshot','contact','questions','cardName','dataVersion'],ARRAY['snapshot','contact','questions','cardName','dataVersion']);
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_publication->'snapshot')='object' AND pg_catalog.jsonb_typeof(p_publication->'contact')='object'
    AND pg_catalog.jsonb_typeof(p_publication->'questions')='array' AND pg_catalog.jsonb_typeof(p_publication->'cardName')='string');
  v_text:=card_app.runtime_v1_canonical_value(pg_catalog.jsonb_build_array(p_publication->'snapshot',p_publication->'contact',p_publication->'questions',p_publication->'cardName'));
  PERFORM card_app.cards_v1_check(pg_catalog.octet_length(v_text)<=402653184);
  RETURN v_text;
END $$;

-- A single set pipeline: choose/rank/filter once, aggregate once per array.
CREATE FUNCTION card_app.cards_v2_snapshot(p_merchant_id text,p_template jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.cards_v1_template(p_template,true);
  WITH account AS MATERIALIZED (SELECT m.*,card_app.runtime_v1_profile_root(m.id) AS root,
      card_app.content_v1_contact(m.id)-'assets' AS private_contact,
      card_app.content_v1_questionnaire(m.id)->'questions' AS questions FROM card_app.merchants m WHERE m.id=p_merchant_id),
  intro AS MATERIALIZED (SELECT a.*,(p_template->'sections'->'intro'->>'selected')::boolean AND (a.root->'intro'->>'enabled')::boolean
      AND (a.root->>'description'<>'' OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements_text(a.root->'intro'->'mediaIds') x(id) WHERE x.id<>a.private_contact->>'qrMediaId')) AS show_intro FROM account a),
  section_candidates AS MATERIALIZED (SELECT s.key,s.ord,i.ord AS item_ord,i.value||pg_catalog.jsonb_build_object('mediaIds',
      COALESCE((SELECT pg_catalog.jsonb_agg(m.value ORDER BY m.ord) FROM pg_catalog.jsonb_array_elements(i.value->'mediaIds') WITH ORDINALITY m(value,ord)
        WHERE m.value#>>'{}'<>a.private_contact->>'qrMediaId'),'[]'::jsonb)) AS item
    FROM account a CROSS JOIN (VALUES('services',1),('series',2),('cases',3),('qualifications',4)) s(key,ord)
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(a.profile->s.key->'items') WITH ORDINALITY i(value,ord)
    WHERE (a.root->s.key->>'enabled')::boolean AND p_template->'sections'->s.key->'itemIds' ? (i.value->>'id')
      AND (s.key<>'qualifications' OR pg_catalog.jsonb_array_length(i.value->'mediaIds')>0)),
  section_ranked AS (SELECT c.*,pg_catalog.row_number() OVER(PARTITION BY c.key ORDER BY c.item_ord) AS rank FROM section_candidates c
    WHERE c.key<>'qualifications' OR pg_catalog.jsonb_array_length(c.item->'mediaIds')>0),
  section_selected AS MATERIALIZED (SELECT r.* FROM section_ranked r WHERE p_template->'sections'->r.key->'limit'='null'::jsonb
    OR r.rank<=(p_template->'sections'->r.key->>'limit')::numeric),
  modules AS (SELECT s.key,s.ord,pg_catalog.jsonb_build_object('enabled',count(i.key)>0,'items',
      COALESCE(pg_catalog.jsonb_agg(i.item ORDER BY i.item_ord) FILTER(WHERE i.key IS NOT NULL),'[]'::jsonb))
      ||CASE WHEN a.root->s.key ? 'title' THEN pg_catalog.jsonb_build_object('title',a.root->s.key->'title') ELSE '{}'::jsonb END AS value
    FROM account a CROSS JOIN(VALUES('services',1),('series',2),('cases',3),('qualifications',4)) s(key,ord)
    LEFT JOIN section_selected i ON i.key=s.key GROUP BY s.key,s.ord,a.root),
  ranked_products AS (SELECT s.*,pg_catalog.row_number() OVER(PARTITION BY s.category_ordinal ORDER BY s.created_at DESC,s.product_id COLLATE "C" DESC) AS rank
    FROM card_app.cards_v2_products(p_merchant_id,p_template) s),
  chosen_products AS MATERIALIZED (SELECT r.*,p.*,
      COALESCE((SELECT pg_catalog.jsonb_agg(m.value ORDER BY m.ord) FROM pg_catalog.jsonb_array_elements(p.media_ids) WITH ORDINALITY m(value,ord)
        WHERE m.value#>>'{}'<>a.private_contact->>'qrMediaId'),'[]'::jsonb) AS public_media
    FROM ranked_products r JOIN card_app.catalog_products p ON p.id=r.product_id CROSS JOIN account a WHERE r.selected_limit IS NULL OR r.rank<=r.selected_limit),
  published_products AS MATERIALIZED (SELECT p.category_ordinal,p.rank,p.id,pg_catalog.jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'description',p.description,
      'categoryId',COALESCE(p.category_id,''),'categoryName',p.category_name,'mediaIds',p.public_media,
      'tagNames',COALESCE((SELECT pg_catalog.jsonb_agg(t.name ORDER BY t.name_key COLLATE "C",t.id COLLATE "C") FROM card_app.catalog_terms t
        JOIN pg_catalog.jsonb_array_elements_text(p.tag_ids) ids(id) ON ids.id=t.id WHERE t.merchant_id=p_merchant_id AND t.kind='tag'),'[]'::jsonb)) AS value,
      p.media_ids FROM chosen_products p WHERE pg_catalog.jsonb_array_length(p.public_media)>0),
  used_media AS (SELECT m.value#>>'{}' AS id,0::bigint AS section_ord,0::bigint AS item_ord,m.ord AS media_ord FROM intro a
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(a.root->'intro'->'mediaIds') WITH ORDINALITY m(value,ord) WHERE a.show_intro AND m.value#>>'{}'<>a.private_contact->>'qrMediaId'
    UNION ALL SELECT m.value#>>'{}',s.ord,s.item_ord,m.ord FROM section_selected s CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(s.item->'mediaIds') WITH ORDINALITY m(value,ord)
    UNION ALL SELECT m.value#>>'{}',5,p.category_ordinal*20001+p.rank,m.ord FROM published_products p CROSS JOIN account a
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.media_ids) WITH ORDINALITY m(value,ord) WHERE m.value#>>'{}'<>a.private_contact->>'qrMediaId'),
  unique_media AS (SELECT DISTINCT ON(id COLLATE "C") * FROM used_media ORDER BY id COLLATE "C",section_ord,item_ord,media_ord),
  resolved_media AS MATERIALIZED (SELECT u.*,m.kind,m.content_type,m.bytes,m.objects FROM unique_media u LEFT JOIN card_app.merchant_media m ON m.merchant_id=p_merchant_id AND m.id=u.id),
  company AS (SELECT pg_catalog.jsonb_build_object('name',a.root->'name','englishName',a.root->'englishName','slogan',a.root->'slogan',
      'description',CASE WHEN a.show_intro THEN a.root->'description' ELSE '""'::jsonb END,
      'intro',(a.root->'intro')||pg_catalog.jsonb_build_object('enabled',a.show_intro,'mediaIds',CASE WHEN a.show_intro THEN
        COALESCE((SELECT pg_catalog.jsonb_agg(m.value ORDER BY m.ord) FROM pg_catalog.jsonb_array_elements(a.root->'intro'->'mediaIds') WITH ORDINALITY m(value,ord)
          WHERE m.value#>>'{}'<>a.private_contact->>'qrMediaId'),'[]'::jsonb) ELSE '[]'::jsonb END))
      ||(SELECT pg_catalog.jsonb_object_agg(m.key,m.value) FROM modules m) AS value,a.* FROM intro a)
  SELECT pg_catalog.jsonb_build_object('snapshot',pg_catalog.jsonb_build_object('company',c.value,
    'products',COALESCE((SELECT pg_catalog.jsonb_agg(p.value ORDER BY p.category_ordinal,p.rank) FROM published_products p),'[]'::jsonb),
    'contact',pg_catalog.jsonb_build_object('maskedPhone',card_app.cards_v1_mask(c.private_contact->>'phone'),'locked',true),
    'assets',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.id,'kind',m.kind,'contentType',m.content_type,'bytes',m.bytes,'hasPoster',m.objects ? 'poster')
      ORDER BY m.section_ord,m.item_ord,m.media_ord) FROM resolved_media m),'[]'::jsonb),
    'productCount',(SELECT count(*) FROM published_products),'moduleCount',2+c.show_intro::integer+(SELECT count(*) FROM modules m WHERE (m.value->>'enabled')::boolean),
    'sceneType',c.scene_type,'uiConfig',card_app.content_v1_ui(c.scene_type,c.ui_config)),
    'contact',c.private_contact,'questions',c.questions,'cardName',p_template->'name','dataVersion',c.data_version)
    INTO v_result FROM company c WHERE NOT EXISTS(SELECT 1 FROM resolved_media WHERE kind IS NULL OR pg_catalog.jsonb_typeof(objects->'main') IS DISTINCT FROM 'object');
  IF v_result IS NULL THEN PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind'); END IF;
  RETURN v_result;
END $$;

CREATE FUNCTION public.card_runtime_v1_query(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_dataset text; v_selector jsonb; v_version jsonb; v_template jsonb; v_snapshot jsonb; v_manifest jsonb;
  v_merchant card_app.merchants%ROWTYPE; v_t card_app.card_templates%ROWTYPE; v_share card_app.shared_cards%ROWTYPE;
  v_pub card_app.card_publications%ROWTYPE; v_count bigint; v_section text; v_row record; v_items jsonb[]:='{}'::jsonb[];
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
    PERFORM card_app.cards_v1_check(v_versions='["20261130093226","20261130113000","20261130120000","20261130121000","20261130122000","20261130123000","20261130124000","20261201090000","20261201091000"]'::jsonb
      AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r')=21
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_')=76);
    PERFORM card_app.cards_v1_check((SELECT count(*)=13 AND pg_catalog.bool_and(p.prosecdef=false AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
      AND pg_catalog.pg_get_function_identity_arguments(p.oid)=CASE WHEN p.proname='card_cards_v2_template_write' THEN 'p_context jsonb, p_args jsonb, p_request jsonb' ELSE 'p_context jsonb, p_args jsonb' END
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee<>p.proowner AND (a.grantee=0 OR pg_catalog.pg_get_userbyid(a.grantee)<>'service_role' OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
      AND EXISTS(SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE pg_catalog.pg_get_userbyid(a.grantee)='service_role' AND a.privilege_type='EXECUTE' AND NOT a.is_grantable))
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY(ARRAY[
        'card_runtime_v1_query','card_runtime_v1_sweep','card_cards_v2_prepare','card_cards_v2_commit','card_cards_v2_recover','card_cards_v2_abort','card_cards_v2_template_write',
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
    v_manifest:=pg_catalog.jsonb_build_object('ready',true,'migrations',v_versions,'rpcCount',76);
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
    IF p_args->'after'='null'::jsonb THEN v_items:=ARRAY[v_manifest]; END IF;
  ELSE
    v_cursor:=card_app.runtime_v1_rows(v_dataset,v_selector,v_template,v_snapshot,p_args->'after');
    LOOP
      FETCH v_cursor INTO v_key,v_item;
      EXIT WHEN NOT FOUND;
      IF pg_catalog.cardinality(v_items)>=2048 OR v_bytes+pg_catalog.octet_length(v_item::text)+2>1044480 THEN v_done:=false; EXIT; END IF;
      v_items:=pg_catalog.array_append(v_items,v_item); v_after:=v_key;
      v_bytes:=v_bytes+pg_catalog.octet_length(v_item::text)+2;
      IF pg_catalog.cardinality(v_items)=2048 THEN v_done:=false; EXIT; END IF;
    END LOOP;
    CLOSE v_cursor;
    PERFORM card_app.cards_v1_check(v_done OR pg_catalog.cardinality(v_items)>0);
  END IF;
  v_result:=pg_catalog.jsonb_build_object('v',1,'dataset',v_dataset,'version',v_version,'items',pg_catalog.to_jsonb(v_items),
    'after',CASE WHEN v_done THEN 'null'::jsonb ELSE v_after END,'done',v_done);
  PERFORM card_app.cards_v1_check(pg_catalog.octet_length(v_result::text)<=1048576);
  RETURN v_result;
END $$;

CREATE FUNCTION card_app.cards_v2_scope(p_context jsonb,p_merchant_id text) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_open_id text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.cards_v1_owner(p_context,p_merchant_id);
  SELECT open_id INTO v_open_id FROM card_app.wechat_sessions WHERE token_digest=p_context->'actor'->>'tokenDigest' AND app_id=p_context->'actor'->>'appId';
  PERFORM card_app.cards_v1_check(v_open_id IS NOT NULL);
  RETURN 'runtime:cards:v2:'||p_merchant_id||':'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_context->'actor'->>'appId','UTF8')
    ||pg_catalog.decode('00','hex')||pg_catalog.convert_to(v_open_id,'UTF8')),'hex');
END $$;

CREATE FUNCTION card_app.cards_v2_operation_args(p_args jsonb,p_prepare boolean) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  IF p_prepare THEN
    PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','templateId','operation','operationId','issuedAtMs','expectedDataVersion','expectedTemplateVersion','fingerprint','revisionId','card'],
      ARRAY['merchantId','templateId','operation','operationId','issuedAtMs','expectedDataVersion','expectedTemplateVersion','fingerprint','revisionId','card']);
  ELSE
    PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','templateId','operation','operationId','issuedAtMs','intentHash'],ARRAY['merchantId','templateId','operation','operationId','issuedAtMs','intentHash']);
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'intentHash')='string' AND (p_args->>'intentHash') ~ '^[0-9a-f]{64}$');
  END IF;
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'issuedAtMs')='number' AND (p_args->>'issuedAtMs')::numeric=pg_catalog.trunc((p_args->>'issuedAtMs')::numeric)
    AND pg_catalog.abs((p_args->>'issuedAtMs')::numeric)<=8640000000000000);
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'merchantId')='string' AND pg_catalog.jsonb_typeof(p_args->'templateId')='string'
    AND (p_args->>'merchantId') ~ '^[A-Za-z0-9_-]{1,128}$' AND (p_args->>'templateId') ~ '^[A-Za-z0-9_-]{1,128}$'
    AND p_args->>'operation' IN ('publish','sync') AND pg_catalog.jsonb_typeof(p_args->'operationId')='string'
    AND (p_args->>'operationId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
  PERFORM card_app.identity_v1_time(p_args->'issuedAtMs');
  IF p_prepare THEN
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'expectedDataVersion')='number' AND pg_catalog.jsonb_typeof(p_args->'expectedTemplateVersion')='number'
      AND (p_args->>'expectedDataVersion')::numeric BETWEEN 0 AND 9007199254740991 AND (p_args->>'expectedDataVersion')::numeric=pg_catalog.trunc((p_args->>'expectedDataVersion')::numeric)
      AND (p_args->>'expectedTemplateVersion')::numeric BETWEEN 0 AND 9007199254740991 AND (p_args->>'expectedTemplateVersion')::numeric=pg_catalog.trunc((p_args->>'expectedTemplateVersion')::numeric)
      AND (p_args->'fingerprint'='null'::jsonb AND p_args->>'operation'='sync' OR pg_catalog.jsonb_typeof(p_args->'fingerprint')='string' AND (p_args->>'fingerprint') ~ '^v2:[0-9a-f]{64}$')
      AND pg_catalog.jsonb_typeof(p_args->'revisionId')='string' AND (p_args->>'revisionId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND CASE WHEN p_args->>'operation'='sync' THEN p_args->'card'='null'::jsonb ELSE pg_catalog.jsonb_typeof(p_args->'card')='string' AND (p_args->>'card') ~ '^[A-Za-z0-9_-]{43}$' END);
  END IF;
END $$;

CREATE FUNCTION card_app.cards_v2_operation_result(p_row jsonb,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  RETURN pg_catalog.jsonb_build_object('state',p_row->'state','operationId',p_row->'intent'->'operationId','issuedAtMs',p_row->'issuedAtMs',
    'expiresAtMs',p_row->'expiresAtMs','intentHash',p_hash)||CASE WHEN p_row->>'state'='committed' THEN pg_catalog.jsonb_build_object('result',p_row->'result') ELSE '{}'::jsonb END;
END $$;

CREATE FUNCTION public.card_cards_v2_prepare(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_scope text; v_row card_app.operation_requests%ROWTYPE; v_now timestamp with time zone; v_issued timestamp with time zone; v_hash text; v_value jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.cards_v2_operation_args(p_args,true);
  v_scope:=card_app.cards_v2_scope(p_context,p_args->>'merchantId'); v_now:=card_app.identity_v1_context(p_context);
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  IF FOUND THEN
    IF v_row.scope<>v_scope OR v_row.result->'intent'->'templateId' IS DISTINCT FROM p_args->'templateId'
      OR v_row.result->'intent'->'operation' IS DISTINCT FROM p_args->'operation' OR v_row.result->'issuedAtMs' IS DISTINCT FROM p_args->'issuedAtMs' THEN
      PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default');
    END IF;
    IF v_row.result->>'state'='prepared' AND v_now>=card_app.identity_v1_time(v_row.result->'expiresAtMs') THEN
      v_row.result:=v_row.result||'{"state":"aborted"}'::jsonb;
      UPDATE card_app.operation_requests SET result=v_row.result WHERE scope=v_scope AND operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
    END IF;
    RETURN card_app.cards_v2_operation_result(v_row.result,v_row.request_hash);
  END IF;
  v_issued:=card_app.identity_v1_time(p_args->'issuedAtMs');
  IF v_now-v_issued>INTERVAL '5 minutes' OR v_issued-v_now>INTERVAL '5 minutes' THEN PERFORM card_app.runtime_v1_raise_error('runtime_operation_expired'); END IF;
  IF NOT EXISTS(SELECT 1 FROM card_app.card_templates WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'templateId') THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  v_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('scope',v_scope,'intent',p_args)::text,'UTF8')),'hex');
  v_value:=pg_catalog.jsonb_build_object('state','prepared','issuedAtMs',p_args->'issuedAtMs','expiresAtMs',(p_args->>'issuedAtMs')::bigint+86400000,'intent',p_args);
  PERFORM card_app.cards_v1_check(pg_catalog.octet_length(v_value::text)<=8192);
  INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at)
    VALUES(v_scope,'card_cards_v2_intent',p_args->>'operationId',v_hash,v_value,v_now,v_issued+INTERVAL '48 hours');
  RETURN card_app.cards_v2_operation_result(v_value,v_hash);
END $$;

CREATE FUNCTION public.card_cards_v2_commit(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_scope text; v_row card_app.operation_requests%ROWTYPE; v_now timestamp with time zone; v_intent jsonb; v_t card_app.card_templates%ROWTYPE;
  v_expected jsonb; v_canonical text; v_fingerprint text; v_revision text; v_card text; v_result jsonb; v_updated bigint;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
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
    v_expected:=card_app.cards_v2_snapshot(p_args->>'merchantId',v_t.selection||pg_catalog.jsonb_build_object('name',v_t.name));
    v_canonical:=card_app.cards_v2_canonical(v_expected);
    v_fingerprint:='v2:'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_canonical,'UTF8')),'hex');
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

CREATE FUNCTION public.card_cards_v2_recover(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_scope text; v_row card_app.operation_requests%ROWTYPE;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM card_app.cards_v2_operation_args(p_args,false);
  v_scope:=card_app.cards_v2_scope(p_context,p_args->>'merchantId');
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  IF NOT FOUND THEN RETURN '{"state":"unresolved"}'::jsonb; END IF;
  IF v_row.scope<>v_scope OR v_row.request_hash<>p_args->>'intentHash' OR v_row.result->'intent'->'templateId' IS DISTINCT FROM p_args->'templateId'
    OR v_row.result->'intent'->'operation' IS DISTINCT FROM p_args->'operation' OR v_row.result->'issuedAtMs' IS DISTINCT FROM p_args->'issuedAtMs' THEN
    PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default');
  END IF;
  IF v_row.result->>'state'='prepared' AND card_app.identity_v1_context(p_context)>=card_app.identity_v1_time(v_row.result->'expiresAtMs') THEN
    RETURN card_app.cards_v2_operation_result(v_row.result||'{"state":"aborted"}'::jsonb,v_row.request_hash);
  END IF;
  RETURN card_app.cards_v2_operation_result(v_row.result,v_row.request_hash);
END $$;

CREATE FUNCTION public.card_cards_v2_abort(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_scope text; v_row card_app.operation_requests%ROWTYPE;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.cards_v2_operation_args(p_args,false);
  v_scope:=card_app.cards_v2_scope(p_context,p_args->>'merchantId');
  SELECT * INTO v_row FROM card_app.operation_requests WHERE operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  IF NOT FOUND THEN RETURN '{"state":"unresolved"}'::jsonb; END IF;
  IF v_row.scope<>v_scope OR v_row.request_hash<>p_args->>'intentHash' OR v_row.result->'intent'->'templateId' IS DISTINCT FROM p_args->'templateId'
    OR v_row.result->'intent'->'operation' IS DISTINCT FROM p_args->'operation' OR v_row.result->'issuedAtMs' IS DISTINCT FROM p_args->'issuedAtMs' THEN
    PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default');
  END IF;
  IF v_row.result->>'state'='prepared' THEN
    v_row.result:=v_row.result||'{"state":"aborted"}'::jsonb;
    UPDATE card_app.operation_requests SET result=v_row.result WHERE scope=v_scope AND operation='card_cards_v2_intent' AND request_id=p_args->>'operationId';
  END IF;
  RETURN card_app.cards_v2_operation_result(v_row.result,v_row.request_hash);
END $$;

CREATE FUNCTION public.card_runtime_v1_sweep(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_now timestamp with time zone; v_row record; v_sealed integer:=0; v_removed integer:=0;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  PERFORM card_app.identity_v1_service(p_context);
  PERFORM card_app.content_v1_shape(p_args,ARRAY['limit'],ARRAY['limit']);
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'limit')='number' AND (p_args->>'limit')::numeric BETWEEN 1 AND 100
    AND (p_args->>'limit')::numeric=pg_catalog.trunc((p_args->>'limit')::numeric));
  v_now:=card_app.identity_v1_context(p_context);
  FOR v_row IN SELECT * FROM card_app.operation_requests WHERE scope LIKE 'runtime:cards:v2:%' AND operation='card_cards_v2_intent'
      AND (expires_at<=v_now OR result->>'state'='prepared' AND card_app.identity_v1_time(result->'expiresAtMs')<=v_now)
      ORDER BY expires_at,scope,request_id LIMIT (p_args->>'limit')::integer LOOP
    IF v_row.expires_at<=v_now THEN
      DELETE FROM card_app.operation_requests WHERE scope=v_row.scope AND operation=v_row.operation AND request_id=v_row.request_id; v_removed:=v_removed+1;
    ELSE
      UPDATE card_app.operation_requests SET result=result||'{"state":"aborted"}'::jsonb WHERE scope=v_row.scope AND operation=v_row.operation AND request_id=v_row.request_id; v_sealed:=v_sealed+1;
    END IF;
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('sealed',v_sealed,'removed',v_removed);
END $$;

CREATE FUNCTION public.card_cards_v2_template_write(p_context jsonb,p_args jsonb,p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_scope text; v_replay jsonb; v_result jsonb; v_now timestamp with time zone;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  IF p_args->>'action'='save' THEN
    PERFORM card_app.content_v1_shape(p_args,ARRAY['action','merchantId','id','create','value'],ARRAY['action','merchantId','id','create','value']);
    PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'create')='boolean');
    PERFORM card_app.cards_v1_template(p_args->'value',false);
  ELSE
    PERFORM card_app.content_v1_shape(p_args,ARRAY['action','merchantId','id'],ARRAY['action','merchantId','id']);
    PERFORM card_app.cards_v1_check(p_args->>'action'='refresh');
  END IF;
  PERFORM card_app.cards_v1_owner(p_context,p_args->>'merchantId');
  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'id')='string' AND (p_args->>'id') ~ '^[A-Za-z0-9_-]{1,128}$');
  v_scope:='business:owner:'||(p_args->>'merchantId')||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
  v_replay:=card_app.business_v1_request(p_context,'card_cards_v2_template_write',p_args,p_request,v_scope,8388608);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;
  v_now:=card_app.identity_v1_context(p_context);
  IF p_args->>'action'='save' AND (p_args->>'create')::boolean THEN
    INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES(p_args->>'id',p_args->>'merchantId',p_args->'value'->>'name',(p_args->'value')-'name',v_now);
  ELSIF p_args->>'action'='save' THEN
    UPDATE card_app.card_templates SET name=p_args->'value'->>'name',selection=(p_args->'value')-'name',version=version+1,updated_at=v_now WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'id';
    IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  ELSE
    UPDATE card_app.card_templates SET version=version+1,updated_at=v_now WHERE merchant_id=p_args->>'merchantId' AND id=p_args->>'id';
    IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;
  END IF;
  SELECT pg_catalog.jsonb_build_object('id',t.id,'templateVersion',t.version,'dataVersion',m.data_version) INTO v_result
    FROM card_app.card_templates t JOIN card_app.merchants m ON m.id=t.merchant_id WHERE t.merchant_id=p_args->>'merchantId' AND t.id=p_args->>'id';
  PERFORM card_app.business_v1_complete(v_scope,'card_cards_v2_template_write',p_request,v_result,v_now);
  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION card_app.runtime_v1_raise_error(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v1_raise_error(text) TO service_role;
REVOKE ALL ON FUNCTION card_app.runtime_v1_after(text, jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v1_after(text, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.runtime_v1_rows(text, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v1_rows(text, jsonb, jsonb, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.runtime_v1_profile_root(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v1_profile_root(text) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v2_categories(text, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_categories(text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v2_products(text, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_products(text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.runtime_v1_canonical_value(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.runtime_v1_canonical_value(jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v2_canonical(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_canonical(jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v2_snapshot(text, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_snapshot(text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_runtime_v1_query(jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v1_query(jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v2_scope(jsonb, text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_scope(jsonb, text) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v2_operation_args(jsonb, boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_operation_args(jsonb, boolean) TO service_role;
REVOKE ALL ON FUNCTION card_app.cards_v2_operation_result(jsonb, text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v2_operation_result(jsonb, text) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v2_prepare(jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v2_prepare(jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v2_commit(jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v2_commit(jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v2_recover(jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v2_recover(jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v2_abort(jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v2_abort(jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_runtime_v1_sweep(jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v1_sweep(jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v2_template_write(jsonb, jsonb, jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v2_template_write(jsonb, jsonb, jsonb) TO service_role;

INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
  VALUES('20261201090000','card_publication_runtime',1,21);
COMMIT;
