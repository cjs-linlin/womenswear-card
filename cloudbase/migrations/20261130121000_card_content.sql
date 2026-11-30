-- card_content / contract 1 / existing 21 application tables.
-- Shared pure Node rules preserve SQLite input behavior; SQL independently checks
-- normalized values, references and authorization inside the actual transaction.
DO $card_content$
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_CONTENT_SHARED_REQUIRED';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130120000'
    AND name='card_business_shared' AND schema_contract_version=1 AND application_table_count=21) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_CONTENT_SHARED_REQUIRED';
  END IF;
  IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130121000' OR name='card_content')
    OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='card_app' AND p.proname ~ '^content_v1_') OR (n.nspname='public' AND p.proname ~ '^card_content_v1_')) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_CONTENT_OBJECT_COLLISION';
  END IF;
  EXECUTE $content_ddl_0$
    CREATE FUNCTION card_app.content_v1_valid(p_condition boolean) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_0$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_condition IS NOT TRUE THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    END
    $content_body_0$;
  $content_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.content_v1_valid(boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_valid(boolean) TO service_role;

  EXECUTE $content_ddl_1$
    CREATE FUNCTION card_app.content_v1_shape(p_value jsonb, p_keys text[], p_optional text[]) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_1$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_value)='object');
      PERFORM card_app.content_v1_valid(NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) key WHERE NOT key=ANY(p_keys||p_optional))
        AND NOT EXISTS(SELECT 1 FROM pg_catalog.unnest(p_keys) key WHERE NOT p_value ? key));
    END
    $content_body_1$;
  $content_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.content_v1_shape(jsonb, text[], text[]) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_shape(jsonb, text[], text[]) TO service_role;

  EXECUTE $content_ddl_2$
    CREATE FUNCTION card_app.content_v1_text(p_value jsonb, p_max integer, p_required boolean) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_2$
    DECLARE v_text text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_value)='string');
      v_text:=p_value#>>'{}';
      PERFORM card_app.content_v1_valid(v_text=card_app.identity_v1_trim(v_text) AND card_app.identity_v1_utf16_length(v_text)<=p_max
        AND (NOT p_required OR v_text<>''));
      RETURN v_text;
    END
    $content_body_2$;
  $content_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.content_v1_text(jsonb, integer, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_text(jsonb, integer, boolean) TO service_role;

  EXECUTE $content_ddl_3$
    CREATE FUNCTION card_app.content_v1_ids(p_value jsonb, p_max integer, p_required boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_3$
    DECLARE v_id jsonb; v_text text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_value)='array');
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_array_length(p_value)<=p_max AND (NOT p_required OR pg_catalog.jsonb_array_length(p_value)>0));
      FOR v_id IN SELECT value FROM pg_catalog.jsonb_array_elements(p_value) LOOP
        v_text:=card_app.content_v1_text(v_id,128,true);
        PERFORM card_app.content_v1_valid(v_text ~ '^[A-Za-z0-9_-]+$');
      END LOOP;
      PERFORM card_app.content_v1_valid((SELECT pg_catalog.count(DISTINCT value) FROM pg_catalog.jsonb_array_elements(p_value))=pg_catalog.jsonb_array_length(p_value));
      RETURN p_value;
    END
    $content_body_3$;
  $content_ddl_3$;
  REVOKE ALL ON FUNCTION card_app.content_v1_ids(jsonb, integer, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_ids(jsonb, integer, boolean) TO service_role;

  EXECUTE $content_ddl_4$
    CREATE FUNCTION card_app.content_v1_owner(p_context jsonb, p_merchant_id text) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_4$
    DECLARE v_owner jsonb; v_id text;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_id:=card_app.identity_v1_merchant_id(pg_catalog.to_jsonb(p_merchant_id));
      v_owner:=card_app.identity_v1_owner(p_context,true);
      IF v_owner->'merchant'->>'id' IS DISTINCT FROM v_id THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      RETURN 'business:owner:'||v_id||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
    END
    $content_body_4$;
  $content_ddl_4$;
  REVOKE ALL ON FUNCTION card_app.content_v1_owner(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_owner(jsonb, text) TO service_role;

  EXECUTE $content_ddl_5$
    CREATE FUNCTION card_app.content_v1_ui(p_scene text, p_raw jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_5$
    DECLARE v_result jsonb; v_group text; v_defaults jsonb; v_key text; v_value jsonb; v_text text;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_result:=CASE WHEN p_scene='personal' THEN '{"tabs":{"company":"首页","products":"作品集","contact":"联系"},"introModules":{"intro":"关于我","services":"擅长领域","series":"精选作品","cases":"项目经历","qualifications":"合作流程"},"showcase":{"showCode":false,"codeLabel":"编号","codePlaceholder":"选填","searchPlaceholder":"搜索作品名称或标签"},"contact":{"cardStyle":"personal","questionnaireMode":"off"}}'::jsonb ELSE '{"tabs":{"company":"介绍","products":"展示","contact":"联系"},"introModules":{"intro":"关于我们","services":"主营业务","series":"主打款式","cases":"工厂实力","qualifications":"合作须知"},"showcase":{"showCode":true,"codeLabel":"款号","codePlaceholder":"例如：C123","searchPlaceholder":"搜索款式名称或款号"},"contact":{"cardStyle":"company","questionnaireMode":"required"}}'::jsonb END;
      FOR v_group,v_defaults IN SELECT key,value FROM pg_catalog.jsonb_each(v_result) LOOP
        IF pg_catalog.jsonb_typeof(p_raw->v_group) IS DISTINCT FROM 'object' THEN CONTINUE; END IF;
        FOR v_key IN SELECT pg_catalog.jsonb_object_keys(v_defaults) LOOP
          v_value:=p_raw->v_group->v_key;
          IF v_key='showCode' THEN
            IF pg_catalog.jsonb_typeof(v_value)='boolean' THEN v_result:=pg_catalog.jsonb_set(v_result,ARRAY[v_group,v_key],v_value); END IF;
          ELSIF v_key='cardStyle' THEN
            IF v_value IN ('"company"'::jsonb,'"personal"'::jsonb) THEN v_result:=pg_catalog.jsonb_set(v_result,ARRAY[v_group,v_key],v_value); END IF;
          ELSIF v_key='questionnaireMode' THEN
            IF v_value IN ('"required"'::jsonb,'"optional"'::jsonb,'"off"'::jsonb) THEN v_result:=pg_catalog.jsonb_set(v_result,ARRAY[v_group,v_key],v_value); END IF;
          ELSIF pg_catalog.jsonb_typeof(v_value)='string' THEN
            v_text:=card_app.identity_v1_trim(v_value#>>'{}');
            IF v_text<>'' AND pg_catalog.length(v_text)<=(CASE WHEN v_key IN ('codePlaceholder','searchPlaceholder') THEN 100 ELSE 20 END)
              THEN v_result:=pg_catalog.jsonb_set(v_result,ARRAY[v_group,v_key],pg_catalog.to_jsonb(v_text)); END IF;
          END IF;
        END LOOP;
      END LOOP;
      RETURN v_result;
    END
    $content_body_5$;
  $content_ddl_5$;
  REVOKE ALL ON FUNCTION card_app.content_v1_ui(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_ui(text, jsonb) TO service_role;

  EXECUTE $content_ddl_6$
    CREATE FUNCTION card_app.content_v1_assets(p_merchant_id text, p_ids jsonb, p_kind text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_6$
    DECLARE v_result jsonb; v_valid boolean;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_ids)='array' AND (p_kind IS NULL OR p_kind IN ('image','video')));
      WITH ids AS (SELECT value#>>'{}' AS id,pg_catalog.min(ord) AS ord FROM pg_catalog.jsonb_array_elements(p_ids) WITH ORDINALITY e(value,ord) GROUP BY value),
      rows AS (SELECT i.ord,m.* FROM ids i LEFT JOIN card_app.merchant_media m ON m.merchant_id=p_merchant_id AND m.id=i.id)
      SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',id,'kind',kind,'contentType',content_type,'bytes',bytes,'hasPoster',objects ? 'poster')
        || CASE WHEN source_id IS NOT NULL THEN pg_catalog.jsonb_build_object('sourceMediaId',source_id) ELSE '{}'::jsonb END ORDER BY ord),'[]'::jsonb),
        COALESCE(pg_catalog.bool_and(id IS NOT NULL AND (p_kind IS NULL OR kind=p_kind)
          AND pg_catalog.jsonb_typeof(objects->'main')='object'),true)
      INTO v_result,v_valid FROM rows;
      IF NOT v_valid THEN PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind'); END IF;
      RETURN v_result;
    END
    $content_body_6$;
  $content_ddl_6$;
  REVOKE ALL ON FUNCTION card_app.content_v1_assets(text, jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_assets(text, jsonb, text) TO service_role;

  EXECUTE $content_ddl_7$
    CREATE FUNCTION card_app.content_v1_profile(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_7$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      WITH document AS (SELECT '{"englishName":"","slogan":"","intro":{"enabled":true,"mediaIds":[]},"services":{"enabled":true,"items":[]},"series":{"enabled":true,"items":[]},"cases":{"enabled":false,"items":[]},"qualifications":{"enabled":false,"items":[]}}'::jsonb || m.profile AS doc,m.scene_type,m.ui_config FROM card_app.merchants m WHERE id=p_merchant_id),
      detail_ids AS (SELECT media.value AS id,sections.ord AS section_ord,items.ord AS item_ord,media.ord AS media_ord
        FROM document d CROSS JOIN (VALUES ('services',1),('series',2),('cases',3),('qualifications',4)) sections(key,ord)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(d.doc->sections.key->'items') WITH ORDINALITY items(value,ord)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(items.value->'mediaIds') WITH ORDINALITY media(value,ord)),
      detail_assets AS (SELECT card_app.content_v1_assets(p_merchant_id,COALESCE((SELECT pg_catalog.jsonb_agg(id ORDER BY section_ord,item_ord,media_ord) FROM detail_ids),'[]'::jsonb),'image') AS assets),
      all_assets AS (SELECT entry.value,entry.ord FROM document d CROSS JOIN detail_assets photos
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(card_app.content_v1_assets(p_merchant_id,d.doc->'intro'->'mediaIds',NULL)||photos.assets) WITH ORDINALITY entry(value,ord)),
      unique_assets AS (SELECT DISTINCT ON (value->>'id') value,ord FROM all_assets ORDER BY value->>'id',ord)
      SELECT d.doc || pg_catalog.jsonb_build_object('merchantId',p_merchant_id,'uiConfig',card_app.content_v1_ui(d.scene_type,d.ui_config),
        'assets',COALESCE((SELECT pg_catalog.jsonb_agg(value ORDER BY ord) FROM unique_assets),'[]'::jsonb)) INTO v_result FROM document d;
      IF v_result IS NULL THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      RETURN v_result;
    END
    $content_body_7$;
  $content_ddl_7$;
  REVOKE ALL ON FUNCTION card_app.content_v1_profile(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_profile(text) TO service_role;

  EXECUTE $content_ddl_8$
    CREATE FUNCTION card_app.content_v1_contact(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_8$
    DECLARE v_contact jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT COALESCE(contact,'{"name":"","phone":"","address":"","qrMediaId":""}'::jsonb) INTO v_contact FROM card_app.merchants WHERE id=p_merchant_id;
      IF v_contact IS NULL THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      RETURN v_contact||pg_catalog.jsonb_build_object('assets',card_app.content_v1_assets(p_merchant_id,
        CASE WHEN v_contact->>'qrMediaId'<>'' THEN pg_catalog.jsonb_build_array(v_contact->>'qrMediaId') ELSE '[]'::jsonb END,'image'));
    END
    $content_body_8$;
  $content_ddl_8$;
  REVOKE ALL ON FUNCTION card_app.content_v1_contact(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_contact(text) TO service_role;

  EXECUTE $content_ddl_9$
    CREATE FUNCTION card_app.content_v1_questionnaire(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_9$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT COALESCE(questionnaire,'{"questions":[{"id":"businessType","title":"来访目的","type":"select","required":true,"placeholder":"请选择来访目的","options":["了解资料","交流沟通","分享建议","其他"]},{"id":"requirement","title":"留言内容","type":"textarea","required":true,"placeholder":"写下想交流的内容","options":[]},{"id":"quantity","title":"补充信息","type":"text","required":false,"placeholder":"选填","options":[]},{"id":"contact","title":"联系方式","type":"text","required":false,"placeholder":"手机号或微信号","options":[]}]}'::jsonb) INTO v_result FROM card_app.merchants WHERE id=p_merchant_id;
      IF v_result IS NULL THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      RETURN v_result;
    END
    $content_body_9$;
  $content_ddl_9$;
  REVOKE ALL ON FUNCTION card_app.content_v1_questionnaire(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_questionnaire(text) TO service_role;

  EXECUTE $content_ddl_10$
    CREATE FUNCTION card_app.content_v1_terms(p_merchant_id text, p_type text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_10$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_valid(p_type IN ('categories','tags'));
      RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',id,'name',name) ORDER BY name_key COLLATE "C",id COLLATE "C")
        FROM card_app.catalog_terms WHERE merchant_id=p_merchant_id AND kind=CASE WHEN p_type='categories' THEN 'category' ELSE 'tag' END),'[]'::jsonb);
    END
    $content_body_10$;
  $content_ddl_10$;
  REVOKE ALL ON FUNCTION card_app.content_v1_terms(text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_terms(text, text) TO service_role;

  EXECUTE $content_ddl_11$
    CREATE FUNCTION card_app.content_v1_product(p_merchant_id text, p_product_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_11$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT pg_catalog.jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'description',p.description,'categoryId',COALESCE(p.category_id,''),
        'tagIds',COALESCE((SELECT pg_catalog.jsonb_agg(t.id ORDER BY t.name_key COLLATE "C",t.id COLLATE "C") FROM card_app.catalog_terms t
          WHERE t.merchant_id=p.merchant_id AND t.kind='tag' AND p.tag_ids ? t.id),'[]'::jsonb),
        'mediaIds',p.media_ids,'archived',p.archived,'assets',card_app.content_v1_assets(p_merchant_id,p.media_ids,'image'))
      INTO v_result FROM card_app.catalog_products p WHERE merchant_id=p_merchant_id AND id=p_product_id;
      IF v_result IS NULL THEN PERFORM card_app.raise_business_error('product_not_found','product_missing'); END IF;
      RETURN v_result;
    END
    $content_body_11$;
  $content_ddl_11$;
  REVOKE ALL ON FUNCTION card_app.content_v1_product(text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_product(text, text) TO service_role;

  EXECUTE $content_ddl_12$
    CREATE FUNCTION card_app.content_v1_filter(p_filter jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_12$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_filter,ARRAY['keyword','categoryId','tagId','archived','exactCategory','productIds'],'{}'::text[]);
      PERFORM card_app.content_v1_text(p_filter->'keyword',100,false);
      PERFORM card_app.content_v1_text(p_filter->'categoryId',128,false);
      PERFORM card_app.content_v1_text(p_filter->'tagId',128,false);
      PERFORM card_app.content_v1_valid((p_filter->>'categoryId'='' OR (p_filter->>'categoryId') ~ '^[A-Za-z0-9_-]+$')
        AND (p_filter->>'tagId'='' OR (p_filter->>'tagId') ~ '^[A-Za-z0-9_-]+$')
        AND pg_catalog.jsonb_typeof(p_filter->'archived')='boolean' AND pg_catalog.jsonb_typeof(p_filter->'exactCategory')='boolean');
      IF p_filter->'productIds'<>'null'::jsonb THEN
        PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_filter->'productIds')='array'
          AND NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(p_filter->'productIds') x WHERE pg_catalog.jsonb_typeof(x)<>'string'));
      END IF;
      RETURN p_filter;
    END
    $content_body_12$;
  $content_ddl_12$;
  REVOKE ALL ON FUNCTION card_app.content_v1_filter(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_filter(jsonb) TO service_role;

  EXECUTE $content_ddl_13$
    CREATE FUNCTION card_app.content_v1_products(p_merchant_id text, p_filter jsonb, p_page integer, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_13$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_filter(p_filter);
      PERFORM card_app.content_v1_valid(p_page>=1 AND p_page<=1000000 AND p_limit>=1 AND p_limit<=100);
      WITH filtered AS MATERIALIZED (SELECT p.id,p.created_at FROM card_app.catalog_products p WHERE p.merchant_id=p_merchant_id AND p.archived=(p_filter->>'archived')::boolean
        AND (CASE WHEN (p_filter->>'exactCategory')::boolean THEN COALESCE(p.category_id,'')=p_filter->>'categoryId'
          ELSE p_filter->>'categoryId'='' OR p.category_id=p_filter->>'categoryId' END)
        AND (p_filter->>'tagId'='' OR p.tag_ids ? (p_filter->>'tagId'))
        AND (p_filter->'productIds'='null'::jsonb OR p_filter->'productIds' ? p.id)
        AND (p_filter->>'keyword'='' OR pg_catalog.strpos(pg_catalog.translate(p.name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),
            pg_catalog.translate(p_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0
          OR pg_catalog.strpos(pg_catalog.translate(p.sku,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),pg_catalog.translate(p_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0
          OR EXISTS (SELECT 1 FROM card_app.catalog_terms t WHERE t.merchant_id=p.merchant_id AND t.kind='tag' AND p.tag_ids ? t.id
            AND pg_catalog.strpos(t.name_key,pg_catalog.translate(p_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0))),
      selected AS (SELECT * FROM filtered ORDER BY created_at DESC,id COLLATE "C" DESC LIMIT p_limit OFFSET (p_page::bigint-1)*p_limit)
      SELECT pg_catalog.jsonb_build_object('items',COALESCE((SELECT pg_catalog.jsonb_agg(card_app.content_v1_product(p_merchant_id,id) ORDER BY created_at DESC,id COLLATE "C" DESC) FROM selected),'[]'::jsonb),
        'total',(SELECT pg_catalog.count(*) FROM filtered),'page',p_page,'limit',p_limit) INTO v_result;
      RETURN v_result;
    END
    $content_body_13$;
  $content_ddl_13$;
  REVOKE ALL ON FUNCTION card_app.content_v1_products(text, jsonb, integer, integer) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_products(text, jsonb, integer, integer) TO service_role;

  EXECUTE $content_ddl_14$
    CREATE FUNCTION card_app.content_v1_product_ids(p_merchant_id text, p_filter jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_14$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_filter(p_filter);
      RETURN COALESCE((SELECT pg_catalog.jsonb_agg(p.id ORDER BY p.created_at DESC,p.id COLLATE "C" DESC)
        FROM card_app.catalog_products p WHERE p.merchant_id=p_merchant_id AND p.archived=(p_filter->>'archived')::boolean
        AND (CASE WHEN (p_filter->>'exactCategory')::boolean THEN COALESCE(p.category_id,'')=p_filter->>'categoryId'
          ELSE p_filter->>'categoryId'='' OR p.category_id=p_filter->>'categoryId' END)
        AND (p_filter->>'tagId'='' OR p.tag_ids ? (p_filter->>'tagId'))
        AND (p_filter->'productIds'='null'::jsonb OR p_filter->'productIds' ? p.id)
        AND (p_filter->>'keyword'='' OR pg_catalog.strpos(pg_catalog.translate(p.name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),
            pg_catalog.translate(p_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0
          OR pg_catalog.strpos(pg_catalog.translate(p.sku,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),pg_catalog.translate(p_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0
          OR EXISTS (SELECT 1 FROM card_app.catalog_terms t WHERE t.merchant_id=p.merchant_id AND t.kind='tag' AND p.tag_ids ? t.id
            AND pg_catalog.strpos(t.name_key,pg_catalog.translate(p_filter->>'keyword','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))>0))),'[]'::jsonb);
    END
    $content_body_14$;
  $content_ddl_14$;
  REVOKE ALL ON FUNCTION card_app.content_v1_product_ids(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_product_ids(text, jsonb) TO service_role;

  EXECUTE $content_ddl_15$
    CREATE FUNCTION card_app.content_v1_selected_products(p_merchant_id text, p_category_id text, p_product_ids jsonb, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_15$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_product_ids)='array' AND (p_limit IS NULL OR p_limit>=0));
      RETURN COALESCE((SELECT pg_catalog.jsonb_agg(card_app.content_v1_product(p_merchant_id,id) ORDER BY created_at DESC,id COLLATE "C" DESC)
        FROM (SELECT p.id,p.created_at FROM card_app.catalog_products p WHERE p.merchant_id=p_merchant_id AND NOT p.archived
          AND COALESCE(p.category_id,'')=p_category_id AND p_product_ids ? p.id ORDER BY p.created_at DESC,p.id COLLATE "C" DESC
          LIMIT LEAST(COALESCE(p_limit,pg_catalog.jsonb_array_length(p_product_ids)),pg_catalog.jsonb_array_length(p_product_ids))) chosen),'[]'::jsonb);
    END
    $content_body_15$;
  $content_ddl_15$;
  REVOKE ALL ON FUNCTION card_app.content_v1_selected_products(text, text, jsonb, integer) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_selected_products(text, text, jsonb, integer) TO service_role;

  EXECUTE $content_ddl_16$
    CREATE FUNCTION card_app.content_v1_category_counts(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_16$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',t.id,'name',t.name,'total',t.total) ORDER BY t.name_key COLLATE "C",t.id COLLATE "C")
        FROM (SELECT c.id,c.name,c.name_key,pg_catalog.count(p.id) AS total FROM card_app.catalog_terms c LEFT JOIN card_app.catalog_products p
          ON p.merchant_id=c.merchant_id AND p.category_id=c.id AND NOT p.archived WHERE c.merchant_id=p_merchant_id AND c.kind='category'
          GROUP BY c.id,c.name,c.name_key) t),'[]'::jsonb);
    END
    $content_body_16$;
  $content_ddl_16$;
  REVOKE ALL ON FUNCTION card_app.content_v1_category_counts(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_category_counts(text) TO service_role;

  EXECUTE $content_ddl_17$
    CREATE FUNCTION card_app.content_v1_uncategorized_count(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_17$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      RETURN pg_catalog.to_jsonb((SELECT pg_catalog.count(*) FROM card_app.catalog_products WHERE merchant_id=p_merchant_id AND category_id IS NULL AND NOT archived));
    END
    $content_body_17$;
  $content_ddl_17$;
  REVOKE ALL ON FUNCTION card_app.content_v1_uncategorized_count(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_uncategorized_count(text) TO service_role;

  EXECUTE $content_ddl_18$
    CREATE FUNCTION card_app.content_v1_source(p_merchant_id text, p_selection jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_18$
    DECLARE v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_selection) IN ('array','object'));
      WITH account AS MATERIALIZED (SELECT m.* FROM card_app.merchants m WHERE id=p_merchant_id),
      categories AS MATERIALIZED (SELECT card_app.content_v1_terms(p_merchant_id,'categories')||'[ {"id":"","name":"未分类"} ]'::jsonb AS entries),
      selections AS MATERIALIZED (SELECT c.value AS category,c.ord AS category_ord,s.value AS selection FROM categories
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(categories.entries) WITH ORDINALITY c(value,ord)
        JOIN LATERAL pg_catalog.jsonb_array_elements(CASE WHEN pg_catalog.jsonb_typeof(p_selection)='array' THEN p_selection ELSE COALESCE(p_selection->'categories','[]'::jsonb) END) s(value)
          ON s.value->>'categoryId'=c.value->>'id'),
      selected AS (SELECT selection.category_ord,p.value AS product,p.ord AS product_ord FROM selections selection
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(card_app.content_v1_selected_products(p_merchant_id,selection.category->>'id',
          selection.selection->'productIds',CASE WHEN selection.selection->'limit'='null'::jsonb OR NOT selection.selection ? 'limit' THEN NULL ELSE LEAST((selection.selection->>'limit')::numeric,pg_catalog.jsonb_array_length(selection.selection->'productIds'))::integer END)) WITH ORDINALITY p(value,ord))
      SELECT pg_catalog.jsonb_build_object('merchant',pg_catalog.jsonb_build_object('id',m.id,'sceneType',m.scene_type,
          'uiConfig',card_app.content_v1_ui(m.scene_type,m.ui_config),'dataVersion',m.data_version),
        'profile',card_app.content_v1_profile(p_merchant_id),'contact',card_app.content_v1_contact(p_merchant_id)-'assets',
        'questions',card_app.content_v1_questionnaire(p_merchant_id)->'questions',
        'categories',(SELECT entries FROM categories),'tags',card_app.content_v1_terms(p_merchant_id,'tags'),
        'products',COALESCE((SELECT pg_catalog.jsonb_agg(product ORDER BY category_ord,product_ord) FROM selected),'[]'::jsonb))
      INTO v_result FROM account m;
      IF v_result IS NULL THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      RETURN v_result;
    END
    $content_body_18$;
  $content_ddl_18$;
  REVOKE ALL ON FUNCTION card_app.content_v1_source(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_source(text, jsonb) TO service_role;

  EXECUTE $content_ddl_19$
    CREATE FUNCTION card_app.content_v1_profile_input(p_value jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_19$
    DECLARE v_section text; v_max integer; v_module jsonb; v_item jsonb; v_seen jsonb; v_id text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_value,ARRAY['name','description','englishName','slogan','intro','services','series','cases','qualifications'],'{}'::text[]);
      PERFORM card_app.content_v1_text(p_value->'name',100,true);
      PERFORM card_app.content_v1_text(p_value->'description',1000,false);
      PERFORM card_app.content_v1_text(p_value->'englishName',100,false);
      PERFORM card_app.content_v1_text(p_value->'slogan',160,false);
      FOR v_section,v_max IN SELECT * FROM (VALUES ('intro',20),('services',9),('series',20),('cases',20),('qualifications',1)) s(section,maximum) LOOP
        v_module:=p_value->v_section;
        PERFORM card_app.content_v1_shape(v_module,CASE WHEN v_section='intro' THEN ARRAY['enabled','mediaIds'] ELSE ARRAY['enabled','items'] END,ARRAY['title']);
        PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(v_module->'enabled')='boolean');
        IF v_module ? 'title' THEN
          PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(v_module->'title')='string' AND pg_catalog.length(v_module->>'title')<=20
            AND v_module->>'title'=card_app.identity_v1_trim(v_module->>'title'));
        END IF;
        IF v_section='intro' THEN PERFORM card_app.content_v1_ids(v_module->'mediaIds',20,false); CONTINUE; END IF;
        PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(v_module->'items')='array' AND pg_catalog.jsonb_array_length(v_module->'items')<=30);
        v_seen:='[]'::jsonb;
        FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_module->'items') LOOP
          PERFORM card_app.content_v1_shape(v_item,ARRAY['id','title','description','mediaIds'],'{}'::text[]);
          v_id:=card_app.content_v1_text(v_item->'id',128,true);
          PERFORM card_app.content_v1_valid(v_id ~ '^[A-Za-z0-9_-]+$' AND NOT v_seen ? v_id);
          v_seen:=v_seen||pg_catalog.jsonb_build_array(v_id);
          PERFORM card_app.content_v1_text(v_item->'title',100,true); PERFORM card_app.content_v1_text(v_item->'description',1000,false);
          PERFORM card_app.content_v1_ids(v_item->'mediaIds',v_max,false);
        END LOOP;
      END LOOP;
      RETURN p_value;
    END
    $content_body_19$;
  $content_ddl_19$;
  REVOKE ALL ON FUNCTION card_app.content_v1_profile_input(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_profile_input(jsonb) TO service_role;

  EXECUTE $content_ddl_20$
    CREATE FUNCTION card_app.content_v1_contact_input(p_value jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_20$
    DECLARE v_phone text; v_qr text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_value,ARRAY['name','phone','address','qrMediaId'],'{}'::text[]);
      PERFORM card_app.content_v1_text(p_value->'name',100,false); PERFORM card_app.content_v1_text(p_value->'address',240,false);
      v_phone:=card_app.content_v1_text(p_value->'phone',40,true); v_qr:=card_app.content_v1_text(p_value->'qrMediaId',128,false);
      PERFORM card_app.content_v1_valid(v_phone ~ '[0-9]' AND v_phone !~ '[^0-9+()[:space:]-]' AND (v_qr='' OR v_qr ~ '^[A-Za-z0-9_-]+$'));
      RETURN p_value;
    END
    $content_body_20$;
  $content_ddl_20$;
  REVOKE ALL ON FUNCTION card_app.content_v1_contact_input(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_contact_input(jsonb) TO service_role;

  EXECUTE $content_ddl_21$
    CREATE FUNCTION card_app.content_v1_questionnaire_input(p_value jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_21$
    DECLARE v_question jsonb; v_option jsonb; v_seen jsonb; v_options jsonb; v_id text; v_text text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_value,ARRAY['questions'],'{}'::text[]);
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_value->'questions')='array' AND pg_catalog.jsonb_array_length(p_value->'questions') BETWEEN 1 AND 20);
      v_seen:='[]'::jsonb;
      FOR v_question IN SELECT value FROM pg_catalog.jsonb_array_elements(p_value->'questions') LOOP
        PERFORM card_app.content_v1_shape(v_question,ARRAY['id','title','type','required','placeholder','options'],'{}'::text[]);
        v_id:=card_app.content_v1_text(v_question->'id',128,true);
        PERFORM card_app.content_v1_valid(v_id ~ '^[A-Za-z0-9_-]+$' AND NOT v_seen ? v_id); v_seen:=v_seen||pg_catalog.jsonb_build_array(v_id);
        PERFORM card_app.content_v1_text(v_question->'title',100,true); PERFORM card_app.content_v1_text(v_question->'placeholder',160,false);
        PERFORM card_app.content_v1_valid(v_question->>'type' IN ('select','multiple','text','textarea') AND pg_catalog.jsonb_typeof(v_question->'required')='boolean'
          AND (v_id<>'contact' OR v_question->'required'='false'::jsonb) AND pg_catalog.jsonb_typeof(v_question->'options')='array');
        IF v_question->>'type' IN ('select','multiple') THEN
          PERFORM card_app.content_v1_valid(pg_catalog.jsonb_array_length(v_question->'options') BETWEEN 1 AND 30);
          v_options:='[]'::jsonb;
          FOR v_option IN SELECT value FROM pg_catalog.jsonb_array_elements(v_question->'options') LOOP
            v_text:=card_app.content_v1_text(v_option,80,true); PERFORM card_app.content_v1_valid(NOT v_options ? v_text);
            v_options:=v_options||pg_catalog.jsonb_build_array(v_text);
          END LOOP;
        ELSE PERFORM card_app.content_v1_valid(v_question->'options'='[]'::jsonb); END IF;
      END LOOP;
      RETURN p_value;
    END
    $content_body_21$;
  $content_ddl_21$;
  REVOKE ALL ON FUNCTION card_app.content_v1_questionnaire_input(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_questionnaire_input(jsonb) TO service_role;

  EXECUTE $content_ddl_22$
    CREATE FUNCTION card_app.content_v1_product_input(p_value jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_22$
    
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_value,ARRAY['name','sku','description','categoryId','tagIds','mediaIds'],'{}'::text[]);
      PERFORM card_app.content_v1_text(p_value->'name',100,true); PERFORM card_app.content_v1_text(p_value->'sku',80,false); PERFORM card_app.content_v1_text(p_value->'description',1000,false);
      PERFORM card_app.content_v1_valid(p_value->'categoryId'='null'::jsonb OR (pg_catalog.jsonb_typeof(p_value->'categoryId')='string'
        AND card_app.identity_v1_utf16_length(p_value->>'categoryId')<=128 AND (p_value->>'categoryId') ~ '^[A-Za-z0-9_-]+$'));
      PERFORM card_app.content_v1_ids(p_value->'tagIds',30,false); PERFORM card_app.content_v1_ids(p_value->'mediaIds',9,true);
      RETURN p_value;
    END
    $content_body_22$;
  $content_ddl_22$;
  REVOKE ALL ON FUNCTION card_app.content_v1_product_input(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_product_input(jsonb) TO service_role;

  EXECUTE $content_ddl_23$
    CREATE FUNCTION public.card_content_v1_company_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_23$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN (SELECT pg_catalog.jsonb_build_object('merchantId',id,'name',profile->>'name','description',profile->>'description') FROM card_app.merchants WHERE id=v_id);
    END
    $content_body_23$;
  $content_ddl_23$;
  REVOKE ALL ON FUNCTION public.card_content_v1_company_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_company_get(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_24$
    CREATE FUNCTION public.card_content_v1_company_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_24$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','company'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      PERFORM card_app.content_v1_shape(p_args->'company',ARRAY['name','description'],'{}'::text[]);
      PERFORM card_app.content_v1_text(p_args->'company'->'name',100,true);
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_args->'company'->'description')='string' AND card_app.identity_v1_utf16_length(p_args->'company'->>'description')<=1000);
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_company_save',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        UPDATE card_app.merchants SET profile=profile||(p_args->'company'),data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_company_save',p_request,pg_catalog.jsonb_build_object('merchantId',v_id),v_now);
      END IF;
      RETURN (SELECT pg_catalog.jsonb_build_object('merchantId',id,'name',profile->>'name','description',profile->>'description') FROM card_app.merchants WHERE id=v_id);
    END
    $content_body_24$;
  $content_ddl_24$;
  REVOKE ALL ON FUNCTION public.card_content_v1_company_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_company_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_25$
    CREATE FUNCTION public.card_content_v1_profile_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_25$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN card_app.content_v1_profile(v_id);
    END
    $content_body_25$;
  $content_ddl_25$;
  REVOKE ALL ON FUNCTION public.card_content_v1_profile_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_profile_get(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_26$
    CREATE FUNCTION public.card_content_v1_profile_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_26$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; v_profile jsonb; v_intro_assets jsonb; v_intro_ids jsonb; v_key text; v_item jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','profile'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      v_profile:=card_app.content_v1_profile_input(p_args->'profile');
      v_intro_assets:=card_app.content_v1_assets(v_id,v_profile->'intro'->'mediaIds',NULL);
      FOR v_key IN SELECT pg_catalog.unnest(ARRAY['services','series','cases','qualifications']) LOOP
        FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_profile->v_key->'items') LOOP
          PERFORM card_app.content_v1_assets(v_id,v_item->'mediaIds','image');
        END LOOP;
      END LOOP;
      SELECT COALESCE(pg_catalog.jsonb_agg(x.value ORDER BY CASE WHEN a.value->>'kind'='video' THEN 1 ELSE 0 END,x.ord),'[]'::jsonb)
      INTO v_intro_ids FROM pg_catalog.jsonb_array_elements(v_profile->'intro'->'mediaIds') WITH ORDINALITY x(value,ord)
        JOIN pg_catalog.jsonb_array_elements(v_intro_assets) a(value) ON a.value->>'id'=x.value#>>'{}';
      v_profile:=pg_catalog.jsonb_set(v_profile,'{intro,mediaIds}',v_intro_ids);
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_profile_save',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        UPDATE card_app.merchants SET profile=v_profile,data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_profile_save',p_request,pg_catalog.jsonb_build_object('merchantId',v_id),v_now);
      END IF;
      RETURN card_app.content_v1_profile(v_id);
    END
    $content_body_26$;
  $content_ddl_26$;
  REVOKE ALL ON FUNCTION public.card_content_v1_profile_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_profile_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_27$
    CREATE FUNCTION public.card_content_v1_contact_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_27$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN card_app.content_v1_contact(v_id);
    END
    $content_body_27$;
  $content_ddl_27$;
  REVOKE ALL ON FUNCTION public.card_content_v1_contact_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_contact_get(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_28$
    CREATE FUNCTION public.card_content_v1_contact_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_28$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; v_value jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','contact'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      v_value:=card_app.content_v1_contact_input(p_args->'contact');
      PERFORM card_app.content_v1_assets(v_id,CASE WHEN v_value->>'qrMediaId'='' THEN '[]'::jsonb ELSE pg_catalog.jsonb_build_array(v_value->>'qrMediaId') END,'image');
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_contact_save',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        UPDATE card_app.merchants SET contact=v_value,data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_contact_save',p_request,pg_catalog.jsonb_build_object('merchantId',v_id),v_now);
      END IF;
      RETURN card_app.content_v1_contact(v_id);
    END
    $content_body_28$;
  $content_ddl_28$;
  REVOKE ALL ON FUNCTION public.card_content_v1_contact_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_contact_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_29$
    CREATE FUNCTION public.card_content_v1_questionnaire_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_29$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN card_app.content_v1_questionnaire(v_id);
    END
    $content_body_29$;
  $content_ddl_29$;
  REVOKE ALL ON FUNCTION public.card_content_v1_questionnaire_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_questionnaire_get(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_30$
    CREATE FUNCTION public.card_content_v1_questionnaire_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_30$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; v_value jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','questionnaire'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      v_value:=card_app.content_v1_questionnaire_input(p_args->'questionnaire');
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_questionnaire_save',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        UPDATE card_app.merchants SET questionnaire=v_value,data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_questionnaire_save',p_request,pg_catalog.jsonb_build_object('merchantId',v_id),v_now);
      END IF;
      RETURN card_app.content_v1_questionnaire(v_id);
    END
    $content_body_30$;
  $content_ddl_30$;
  REVOKE ALL ON FUNCTION public.card_content_v1_questionnaire_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_questionnaire_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_31$
    CREATE FUNCTION public.card_content_v1_terms_list(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_31$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','type'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN pg_catalog.jsonb_build_object('items',card_app.content_v1_terms(v_id,p_args->>'type'));
    END
    $content_body_31$;
  $content_ddl_31$;
  REVOKE ALL ON FUNCTION public.card_content_v1_terms_list(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_terms_list(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_32$
    CREATE FUNCTION public.card_content_v1_term_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_32$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; v_kind text; v_name text; v_term text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','type','termId','id','name'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      PERFORM card_app.content_v1_valid(p_args->>'type' IN ('categories','tags'));
      v_kind:=CASE WHEN p_args->>'type'='categories' THEN 'category' ELSE 'tag' END;
      v_name:=card_app.content_v1_text(p_args->'name',40,true);
      v_term:=card_app.content_v1_text(p_args->'id',128,true);
      PERFORM card_app.content_v1_valid(p_args->'termId'='null'::jsonb OR p_args->'termId'=p_args->'id');
      IF EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=v_id AND kind=v_kind AND id<>v_term
        AND name_key=pg_catalog.translate(v_name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')) THEN
        PERFORM card_app.raise_business_error('duplicate_term',CASE WHEN v_kind='category' THEN 'duplicate_category' ELSE 'duplicate_tag' END);
      END IF;
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_term_save',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        IF p_args->'termId'<>'null'::jsonb THEN
          UPDATE card_app.catalog_terms SET name=v_name WHERE merchant_id=v_id AND kind=v_kind AND id=v_term;
          IF NOT FOUND THEN PERFORM card_app.raise_business_error('term_not_found',CASE WHEN v_kind='category' THEN 'category_missing' ELSE 'tag_missing' END); END IF;
        ELSE INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES(v_id,v_kind,v_term,v_name); END IF;
        UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_term_save',p_request,pg_catalog.jsonb_build_object('id',v_term,'kind',v_kind),v_now);
      END IF;
      SELECT pg_catalog.jsonb_build_object('id',id,'name',name) INTO v_result FROM card_app.catalog_terms WHERE merchant_id=v_id AND kind=v_kind AND id=v_term;
      IF v_result IS NULL THEN PERFORM card_app.raise_business_error('term_not_found','term_missing'); END IF;
      RETURN v_result;
    END
    $content_body_32$;
  $content_ddl_32$;
  REVOKE ALL ON FUNCTION public.card_content_v1_term_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_term_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_33$
    CREATE FUNCTION public.card_content_v1_term_delete(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_33$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; v_kind text; v_term text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','type','termId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      PERFORM card_app.content_v1_valid(p_args->>'type' IN ('categories','tags') AND pg_catalog.jsonb_typeof(p_args->'termId')='string');
      v_kind:=CASE WHEN p_args->>'type'='categories' THEN 'category' ELSE 'tag' END; v_term:=p_args->>'termId';
      IF v_kind='category' AND EXISTS(SELECT 1 FROM card_app.catalog_products WHERE merchant_id=v_id AND category_id=v_term) THEN
        PERFORM card_app.raise_business_error('category_in_use','default'); END IF;
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_term_delete',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        DELETE FROM card_app.catalog_terms WHERE merchant_id=v_id AND kind=v_kind AND id=v_term;
        IF NOT FOUND THEN PERFORM card_app.raise_business_error('term_not_found','term_missing'); END IF;
        IF v_kind='tag' THEN UPDATE card_app.catalog_products p SET tag_ids=COALESCE((SELECT pg_catalog.jsonb_agg(x.value ORDER BY x.ord)
          FROM pg_catalog.jsonb_array_elements(p.tag_ids) WITH ORDINALITY x(value,ord) WHERE x.value<>pg_catalog.to_jsonb(v_term)),'[]'::jsonb)
          WHERE merchant_id=v_id AND tag_ids ? v_term; END IF;
        UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_term_delete',p_request,pg_catalog.jsonb_build_object('id',v_term),v_now);
      END IF;
      RETURN pg_catalog.jsonb_build_object('id',v_term);
    END
    $content_body_33$;
  $content_ddl_33$;
  REVOKE ALL ON FUNCTION public.card_content_v1_term_delete(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_term_delete(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_34$
    CREATE FUNCTION public.card_content_v1_products_list(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_34$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','filter','page','limit'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_args->'page')='number' AND (p_args->>'page') ~ '^[0-9]+$'
        AND pg_catalog.jsonb_typeof(p_args->'limit')='number' AND (p_args->>'limit') ~ '^[0-9]+$'
        AND (p_args->>'page')::numeric BETWEEN 1 AND 1000000 AND (p_args->>'limit')::numeric BETWEEN 1 AND 100);
      RETURN card_app.content_v1_products(v_id,p_args->'filter',(p_args->>'page')::integer,(p_args->>'limit')::integer);
    END
    $content_body_34$;
  $content_ddl_34$;
  REVOKE ALL ON FUNCTION public.card_content_v1_products_list(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_products_list(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_35$
    CREATE FUNCTION public.card_content_v1_product_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_35$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','productId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_args->'productId')='string');
      RETURN card_app.content_v1_product(v_id,p_args->>'productId');
    END
    $content_body_35$;
  $content_ddl_35$;
  REVOKE ALL ON FUNCTION public.card_content_v1_product_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_product_get(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_36$
    CREATE FUNCTION public.card_content_v1_product_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_36$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; v_value jsonb; v_product text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','productId','id','product'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      v_value:=card_app.content_v1_product_input(p_args->'product');
      v_product:=card_app.content_v1_text(p_args->'id',128,true);
      PERFORM card_app.content_v1_valid(p_args->'productId'='null'::jsonb OR p_args->'productId'=p_args->'id');
      PERFORM card_app.content_v1_assets(v_id,v_value->'mediaIds','image');
      IF v_value->'categoryId'<>'null'::jsonb AND NOT EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=v_id AND kind='category' AND id=v_value->>'categoryId') THEN
        PERFORM card_app.raise_business_error('invalid_input','product_category_missing'); END IF;
      IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements_text(v_value->'tagIds') tag WHERE NOT EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=v_id AND kind='tag' AND id=tag)) THEN
        PERFORM card_app.raise_business_error('invalid_input','product_tag_missing'); END IF;
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_product_save',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        IF p_args->'productId'<>'null'::jsonb THEN
          UPDATE card_app.catalog_products SET name=v_value->>'name',sku=v_value->>'sku',description=v_value->>'description',category_id=v_value->>'categoryId',
            media_ids=v_value->'mediaIds',tag_ids=v_value->'tagIds' WHERE merchant_id=v_id AND id=v_product;
          IF NOT FOUND THEN PERFORM card_app.raise_business_error('product_not_found','product_missing'); END IF;
        ELSE INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at)
          VALUES(v_product,v_id,v_value->>'name',v_value->>'sku',v_value->>'description',v_value->>'categoryId',v_value->'mediaIds',v_value->'tagIds',v_now); END IF;
        UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_product_save',p_request,pg_catalog.jsonb_build_object('id',v_product),v_now);
      END IF;
      RETURN card_app.content_v1_product(v_id,v_product);
    END
    $content_body_36$;
  $content_ddl_36$;
  REVOKE ALL ON FUNCTION public.card_content_v1_product_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_product_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_37$
    CREATE FUNCTION public.card_content_v1_product_archive(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_37$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','productId','archived'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_args->'productId')='string' AND pg_catalog.jsonb_typeof(p_args->'archived')='boolean');
      IF NOT EXISTS(SELECT 1 FROM card_app.catalog_products WHERE merchant_id=v_id AND id=p_args->>'productId') THEN PERFORM card_app.raise_business_error('product_not_found','product_missing'); END IF;
      v_replay:=card_app.business_v1_request(p_context,'card_content_v1_product_archive',p_args,p_request,v_scope,2097152);
      IF v_replay IS NULL THEN
        UPDATE card_app.catalog_products SET archived=(p_args->>'archived')::boolean WHERE merchant_id=v_id AND id=p_args->>'productId';
        UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_id;
      PERFORM card_app.business_v1_complete(v_scope,'card_content_v1_product_archive',p_request,pg_catalog.jsonb_build_object('id',p_args->>'productId'),v_now);
      END IF;
      RETURN card_app.content_v1_product(v_id,p_args->>'productId');
    END
    $content_body_37$;
  $content_ddl_37$;
  REVOKE ALL ON FUNCTION public.card_content_v1_product_archive(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_product_archive(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_38$
    CREATE FUNCTION public.card_content_v1_product_ids(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_38$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','filter'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN card_app.content_v1_product_ids(v_id,p_args->'filter');
    END
    $content_body_38$;
  $content_ddl_38$;
  REVOKE ALL ON FUNCTION public.card_content_v1_product_ids(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_product_ids(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_39$
    CREATE FUNCTION public.card_content_v1_selected_products(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_39$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId','categoryId','productIds','limit'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_args->'categoryId')='string' AND pg_catalog.jsonb_typeof(p_args->'productIds')='array'
        AND (p_args->'limit'='null'::jsonb OR (pg_catalog.jsonb_typeof(p_args->'limit')='number' AND (p_args->>'limit') ~ '^[0-9]+$' AND (p_args->>'limit')::numeric<=2147483647)));
      RETURN card_app.content_v1_selected_products(v_id,p_args->>'categoryId',p_args->'productIds',CASE WHEN p_args->'limit'='null'::jsonb THEN NULL ELSE (p_args->>'limit')::integer END);
    END
    $content_body_39$;
  $content_ddl_39$;
  REVOKE ALL ON FUNCTION public.card_content_v1_selected_products(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_selected_products(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_40$
    CREATE FUNCTION public.card_content_v1_category_counts(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_40$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN card_app.content_v1_category_counts(v_id);
    END
    $content_body_40$;
  $content_ddl_40$;
  REVOKE ALL ON FUNCTION public.card_content_v1_category_counts(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_category_counts(jsonb, jsonb) TO service_role;

  EXECUTE $content_ddl_41$
    CREATE FUNCTION public.card_content_v1_uncategorized_count(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $content_body_41$
    DECLARE v_id text; v_scope text; v_now timestamptz; v_result jsonb; v_replay jsonb; 
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_args,ARRAY['merchantId'],'{}'::text[]);
      v_id:=card_app.identity_v1_merchant_id(p_args->'merchantId');
      v_scope:=card_app.content_v1_owner(p_context,v_id);
      v_now:=card_app.identity_v1_context(p_context);
      RETURN card_app.content_v1_uncategorized_count(v_id);
    END
    $content_body_41$;
  $content_ddl_41$;
  REVOKE ALL ON FUNCTION public.card_content_v1_uncategorized_count(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_content_v1_uncategorized_count(jsonb, jsonb) TO service_role;
  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261130121000','card_content',1,21);
END
$card_content$;
