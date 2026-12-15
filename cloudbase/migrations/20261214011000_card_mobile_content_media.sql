-- card_mobile_content_media / contract 2 / 27 application tables.
-- Narrow mobile content read/command RPCs, shared content helpers, featured
-- link synchronization, media mobile principal and explicit legacy rejection.
-- Existing migrations stay byte-for-byte unchanged.
BEGIN;
DO $card_mobile_content_media$
DECLARE
  v_chain integer;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_CONTENT_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261214011000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000',
    '20261130123000','20261130124000','20261201090000','20261201091000','20261201093000',
    '20261201100000','20261201100100','20261201120000','20261201123000','20261201130000',
    '20261201133000','20261201140000','20261201143000','20261201150000','20261201153000',
    '20261211100000','20261211101000','20261211102000','20261211103000','20261211104000',
    '20261211110000','20261211112000','20261212010000','20261212020000','20261214010000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 30 OR v_chain <> 30
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261214010000'
      AND name='card_mobile_identity' AND schema_contract_version=2 AND application_table_count=27) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_CONTENT_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='card_app' AND p.proname IN ('mobile_v1_utf16_prefix','ui5_content_apply',
          'ui5_category_save','ui5_category_delete','mobile_v1_product','mobile_v1_home',
          'mobile_v1_featured_apply_home','mobile_v1_set_featured','mobile_v1_product_featured_sync',
          'mobile_v1_home_featured_cleanup'))
        OR (n.nspname='public' AND p.proname IN ('card_mobile_v1_read','card_mobile_v1_command')))
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE (n.nspname='card_app' AND c.relname='catalog_products'
          AND t.tgname IN ('mobile_featured_product_update','mobile_featured_product_delete'))
        OR (n.nspname='card_app' AND c.relname='merchants'
          AND t.tgname IN ('mobile_featured_home_cleanup'))) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_CONTENT_GUARD';
  END IF;

  EXECUTE $cmm_ddl_0$
    CREATE FUNCTION card_app.mobile_v1_utf16_prefix(p_value text, p_limit integer) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER IMMUTABLE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_0$
    DECLARE
      v_result text := ''; v_width integer := 0; v_index integer := 1;
      v_length integer; v_char text; v_char_width integer;
    BEGIN
      IF p_value IS NULL OR p_limit IS NULL OR p_limit <= 0 THEN RETURN ''; END IF;
      v_length := pg_catalog.char_length(p_value);
      WHILE v_index <= v_length LOOP
        v_char := pg_catalog.substr(p_value, v_index, 1);
        v_char_width := CASE WHEN pg_catalog.ascii(v_char) > 65535 THEN 2 ELSE 1 END;
        EXIT WHEN v_width + v_char_width > p_limit;
        v_result := v_result || v_char;
        v_width := v_width + v_char_width;
        v_index := v_index + 1;
      END LOOP;
      RETURN v_result;
    END
    $cmm_body_0$;
  $cmm_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_utf16_prefix(text, integer) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_utf16_prefix(text, integer) TO service_role;

  EXECUTE $cmm_ddl_1$
    CREATE FUNCTION card_app.ui5_content_apply(p_mid text, p_operation text, p_input jsonb, p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_1$
    DECLARE
      m record; h jsonb; value jsonb; k text; result_id text; expected bigint; mid text := p_mid;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT * INTO m FROM card_app.merchants WHERE id=p_mid FOR UPDATE;
      IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      IF p_operation IN ('home.module.save','home.layout.save') THEN
        expected:=card_app.ui2_content_version(p_input->'expectedDataVersion');
        IF m.data_version IS DISTINCT FROM expected THEN
          PERFORM card_app.business_v1_raise_error('business_source_changed','default');
        END IF;
      END IF;
      IF p_operation='home.module.save' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['moduleId','expectedDataVersion','module'],'{}'::text[]);
        k:=card_app.content_v1_text(p_input->'moduleId',32,true);
        value:=card_app.ui2_content_module(k,p_input->'module',mid);
        h:=card_app.ui2_content_home(mid)-'legacy';
        h:=jsonb_set(h,ARRAY['modules',k],value);
        IF k='hero' THEN
          m.profile:=m.profile||jsonb_build_object('name',value->'name','description',value->'description',
            'englishName',value->'englishName','slogan',value->'slogan');
        END IF;
        h:=jsonb_set(h,'{modules,hero}',(h#>'{modules,hero}')-'name'-'englishName'-'slogan'-'description');
        UPDATE card_app.merchants SET profile=jsonb_set(m.profile,'{home}',h),data_version=data_version+1 WHERE id=mid;
      ELSIF p_operation='home.layout.save' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','moduleOrder','visibility'],'{}'::text[]);
        PERFORM card_app.content_v1_ids(p_input->'moduleOrder',6,true);
        PERFORM card_app.content_v1_valid(jsonb_array_length(p_input->'moduleOrder')=6
          AND p_input->'moduleOrder' @> '["hero","business","categories","featured","factory","cooperation"]'::jsonb);
        PERFORM card_app.content_v1_shape(p_input->'visibility',ARRAY['hero','business','categories','featured','factory','cooperation'],'{}'::text[]);
        h:=card_app.ui2_content_home(mid)-'legacy';
        FOR k,value IN SELECT kv.key,kv.value FROM pg_catalog.jsonb_each(p_input->'visibility') AS kv LOOP
          PERFORM card_app.content_v1_valid(jsonb_typeof(value)='boolean' AND (k<>'hero' OR value='true'::jsonb));
          h:=jsonb_set(h,ARRAY['modules',k,'enabled'],value);
        END LOOP;
        h:=jsonb_set(h,'{moduleOrder}',p_input->'moduleOrder');
        h:=jsonb_set(h,'{modules,hero}',(h#>'{modules,hero}')-'name'-'englishName'-'slogan'-'description');
        UPDATE card_app.merchants SET profile=jsonb_set(profile,'{home}',h),data_version=data_version+1 WHERE id=mid;
      ELSIF p_operation='contact.save' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['contact'],'{}'::text[]);
        value:=p_input->'contact';
        IF value ? 'schemaVersion' THEN
          PERFORM card_app.content_v1_shape(value,ARRAY['schemaVersion','name','phone','address','qrMediaId','wechatId'],'{}'::text[]);
          PERFORM card_app.content_v1_valid(value->'schemaVersion'='2'::jsonb);
          PERFORM card_app.content_v1_text(value->'wechatId',80,false);
          PERFORM card_app.content_v1_contact_input(value-'schemaVersion'-'wechatId');
        ELSE
          PERFORM card_app.content_v1_contact_input(value);
          value:=COALESCE(m.contact,'{}'::jsonb)||value;
        END IF;
        PERFORM card_app.content_v1_assets(mid,CASE WHEN value->>'qrMediaId'<>'' THEN jsonb_build_array(value->>'qrMediaId') ELSE '[]'::jsonb END,'image');
        UPDATE card_app.merchants SET contact=value,data_version=data_version+1 WHERE id=mid;
      ELSIF p_operation='product.save' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['productId','id','product','preserveCategory','tagOnly'],'{}'::text[]);
        PERFORM card_app.content_v1_valid(jsonb_typeof(p_input->'preserveCategory')='boolean' AND jsonb_typeof(p_input->'tagOnly')='boolean');
        value:=card_app.content_v1_product_input(p_input->'product');
        result_id:=card_app.content_v1_text(p_input->'id',128,true);
        PERFORM card_app.content_v1_valid(result_id~'^[A-Za-z0-9_-]+$');
        PERFORM card_app.content_v1_assets(mid,value->'mediaIds','image');
        IF p_input->'productId'<>'null'::jsonb THEN
          PERFORM card_app.content_v1_valid(p_input->>'productId'=result_id);
          IF NOT EXISTS(SELECT 1 FROM card_app.catalog_products WHERE merchant_id=mid AND id=result_id AND deleted_at IS NULL) THEN
            PERFORM card_app.raise_business_error('product_not_found','product_missing');
          END IF;
          IF p_input->'preserveCategory'='true'::jsonb THEN
            SELECT jsonb_set(value,'{categoryId}',COALESCE(to_jsonb(category_id),'null'::jsonb)) INTO value
              FROM card_app.catalog_products WHERE merchant_id=mid AND id=result_id;
          END IF;
        END IF;
        IF p_input->'tagOnly'='true'::jsonb THEN
          PERFORM card_app.content_v1_valid(p_input->'product'->'categoryId'='null'::jsonb);
        END IF;
        PERFORM card_app.content_v1_valid(NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(value->'tagIds') t(id)
          WHERE NOT EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=mid AND kind='tag' AND id=t.id)));
        IF value->>'categoryId' IS NOT NULL THEN
          PERFORM card_app.content_v1_valid(EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=mid AND kind='category' AND id=value->>'categoryId'));
        END IF;
        IF p_input->'productId'='null'::jsonb THEN
          INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at)
            VALUES(result_id,mid,value->>'name',value->>'sku',value->>'description',value->>'categoryId',value->'mediaIds',value->'tagIds',p_now);
        ELSE
          UPDATE card_app.catalog_products SET name=value->>'name',sku=value->>'sku',description=value->>'description',
            category_id=value->>'categoryId',media_ids=value->'mediaIds',tag_ids=value->'tagIds'
            WHERE merchant_id=mid AND id=result_id AND deleted_at IS NULL;
        END IF;
        UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=mid;
      ELSIF p_operation='product.delete' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['productId'],'{}'::text[]);
        result_id:=card_app.content_v1_text(p_input->'productId',128,true);
        UPDATE card_app.catalog_products SET deleted_at=p_now WHERE merchant_id=mid AND id=result_id AND deleted_at IS NULL;
        IF NOT FOUND THEN PERFORM card_app.raise_business_error('product_not_found','product_missing'); END IF;
        UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=mid;
      ELSE
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      SELECT data_version INTO expected FROM card_app.merchants WHERE id=mid;
      RETURN pg_catalog.jsonb_build_object('saved',true,'dataVersion',expected)
        || CASE WHEN result_id IS NOT NULL THEN pg_catalog.jsonb_build_object('id',result_id) ELSE '{}'::jsonb END;
    END
    $cmm_body_1$;
  $cmm_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.ui5_content_apply(text, text, jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.ui5_content_apply(text, text, jsonb, timestamp with time zone) TO service_role;

  EXECUTE $cmm_ddl_2$
    CREATE FUNCTION card_app.ui5_category_save(p_mid text, p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_2$
    DECLARE
      v_id text; v_name text; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_input,ARRAY['categoryId','id','name'],'{}'::text[]);
      PERFORM card_app.content_v1_valid(pg_catalog.jsonb_typeof(p_input->'categoryId') IN ('null','string')
        AND (p_input->'categoryId'='null'::jsonb OR p_input->'categoryId'=p_input->'id'));
      v_id:=card_app.content_v1_text(p_input->'id',128,true);
      PERFORM card_app.content_v1_valid(v_id~'^[A-Za-z0-9_-]+$');
      v_name:=card_app.content_v1_text(p_input->'name',40,true);
      IF EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=p_mid AND kind='category'
        AND id<>v_id AND name_key=pg_catalog.translate(v_name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')) THEN
        PERFORM card_app.raise_business_error('duplicate_term','duplicate_category');
      END IF;
      IF p_input->'categoryId'<>'null'::jsonb THEN
        UPDATE card_app.catalog_terms SET name=v_name WHERE merchant_id=p_mid AND kind='category' AND id=v_id;
        IF NOT FOUND THEN PERFORM card_app.raise_business_error('term_not_found','category_missing'); END IF;
      ELSE
        INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES(p_mid,'category',v_id,v_name);
      END IF;
      UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=p_mid;
      SELECT pg_catalog.jsonb_build_object('id',id,'name',name) INTO v_result
        FROM card_app.catalog_terms WHERE merchant_id=p_mid AND kind='category' AND id=v_id;
      RETURN v_result;
    END
    $cmm_body_2$;
  $cmm_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.ui5_category_save(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.ui5_category_save(text, jsonb) TO service_role;

  EXECUTE $cmm_ddl_3$
    CREATE FUNCTION card_app.ui5_category_delete(p_mid text, p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_3$
    DECLARE
      v_id text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.content_v1_shape(p_input,ARRAY['categoryId'],'{}'::text[]);
      v_id:=card_app.content_v1_text(p_input->'categoryId',128,true);
      PERFORM card_app.content_v1_valid(v_id~'^[A-Za-z0-9_-]+$');
      IF EXISTS(SELECT 1 FROM card_app.catalog_products WHERE merchant_id=p_mid AND category_id=v_id) THEN
        PERFORM card_app.raise_business_error('category_in_use','default');
      END IF;
      DELETE FROM card_app.catalog_terms WHERE merchant_id=p_mid AND kind='category' AND id=v_id;
      IF NOT FOUND THEN PERFORM card_app.raise_business_error('term_not_found','category_missing'); END IF;
      UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=p_mid;
      RETURN pg_catalog.jsonb_build_object('id',v_id);
    END
    $cmm_body_3$;
  $cmm_ddl_3$;
  REVOKE ALL ON FUNCTION card_app.ui5_category_delete(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.ui5_category_delete(text, jsonb) TO service_role;

  EXECUTE $cmm_ddl_4$
    CREATE FUNCTION card_app.mobile_v1_product(p_merchant_id text, p_product_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_4$
    BEGIN
      PERFORM card_app.assert_service_role();
      IF NOT EXISTS(SELECT 1 FROM card_app.catalog_products
        WHERE merchant_id=p_merchant_id AND id=p_product_id AND deleted_at IS NULL) THEN
        PERFORM card_app.raise_business_error('product_not_found','product_missing');
      END IF;
      RETURN card_app.content_v1_product(p_merchant_id,p_product_id)
        || pg_catalog.jsonb_build_object('featured',EXISTS(SELECT 1 FROM card_app.mobile_featured_links
          WHERE merchant_id=p_merchant_id AND product_id=p_product_id));
    END
    $cmm_body_4$;
  $cmm_ddl_4$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_product(text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_product(text, text) TO service_role;

  EXECUTE $cmm_ddl_5$
    CREATE FUNCTION card_app.mobile_v1_home(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_5$
    DECLARE
      v_version bigint; h jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT data_version INTO v_version FROM card_app.merchants WHERE id=p_merchant_id;
      IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      h:=card_app.ui2_content_home(p_merchant_id);
      RETURN pg_catalog.jsonb_build_object('schemaVersion',2,'dataVersion',v_version,'home',h,
        'assets',card_app.content_v1_assets(p_merchant_id,card_app.ui2_content_media_ids(h),NULL));
    END
    $cmm_body_5$;
  $cmm_ddl_5$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_home(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_home(text) TO service_role;

  EXECUTE $cmm_ddl_6$
    CREATE FUNCTION card_app.mobile_v1_featured_apply_home(p_mid text, p_item_id text, p_item jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_6$
    DECLARE
      v_m record; h jsonb; v_items jsonb; v_items_new jsonb := '[]'::jsonb; v_item jsonb;
      v_found boolean := false; v_changed boolean := false;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT * INTO v_m FROM card_app.merchants WHERE id=p_mid FOR UPDATE;
      IF NOT FOUND THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      h:=card_app.ui2_content_home(p_mid)-'legacy';
      v_items:=COALESCE(h#>'{modules,featured,items}','[]'::jsonb);
      FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) WITH ORDINALITY e(value,ord) ORDER BY ord LOOP
        IF (v_item->>'id')=p_item_id THEN
          v_found:=true;
          IF p_item IS NULL THEN
            v_changed:=true;
          ELSIF v_item=p_item THEN
            v_items_new:=v_items_new||pg_catalog.jsonb_build_array(v_item);
          ELSE
            v_items_new:=v_items_new||pg_catalog.jsonb_build_array(p_item);
            v_changed:=true;
          END IF;
        ELSE
          v_items_new:=v_items_new||pg_catalog.jsonb_build_array(v_item);
        END IF;
      END LOOP;
      IF p_item IS NOT NULL AND NOT v_found THEN
        v_items_new:=v_items_new||pg_catalog.jsonb_build_array(p_item);
        v_changed:=true;
      END IF;
      IF NOT v_changed THEN RETURN; END IF;
      h:=jsonb_set(h,'{modules,featured,items}',v_items_new);
      h:=jsonb_set(h,'{modules,hero}',(h#>'{modules,hero}')-'name'-'englishName'-'slogan'-'description');
      UPDATE card_app.merchants SET profile=jsonb_set(profile,'{home}',h),data_version=data_version+1 WHERE id=p_mid;
    END
    $cmm_body_6$;
  $cmm_ddl_6$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_featured_apply_home(text, text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_featured_apply_home(text, text, jsonb) TO service_role;

  EXECUTE $cmm_ddl_7$
    CREATE FUNCTION card_app.mobile_v1_set_featured(p_merchant_id text, p_product_id text, p_requested boolean) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_7$
    DECLARE
      v_item text; v_product card_app.catalog_products%ROWTYPE; v_home jsonb;
      v_count integer; v_media jsonb; v_item_obj jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT item_id INTO v_item FROM card_app.mobile_featured_links
        WHERE merchant_id=p_merchant_id AND product_id=p_product_id;
      IF p_requested IS NOT TRUE THEN
        IF v_item IS NULL THEN RETURN; END IF;
        PERFORM card_app.mobile_v1_featured_apply_home(p_merchant_id,v_item,NULL);
        DELETE FROM card_app.mobile_featured_links WHERE merchant_id=p_merchant_id AND product_id=p_product_id;
        RETURN;
      END IF;
      SELECT * INTO v_product FROM card_app.catalog_products WHERE merchant_id=p_merchant_id AND id=p_product_id;
      IF NOT FOUND OR v_product.deleted_at IS NOT NULL OR v_product.archived THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_featured_unavailable','default');
      END IF;
      IF v_item IS NULL THEN
        v_home:=card_app.ui2_content_home(p_merchant_id)-'legacy';
        v_count:=pg_catalog.jsonb_array_length(COALESCE(v_home#>'{modules,featured,items}','[]'::jsonb));
        IF v_count>=30 THEN PERFORM card_app.mobile_v1_raise_error('mobile_featured_full','default'); END IF;
        v_item:=pg_catalog.gen_random_uuid()::text;
      END IF;
      v_media:=CASE WHEN pg_catalog.jsonb_array_length(COALESCE(v_product.media_ids,'[]'::jsonb))>0
        THEN pg_catalog.jsonb_build_array(v_product.media_ids->0) ELSE '[]'::jsonb END;
      v_item_obj:=pg_catalog.jsonb_build_object('id',v_item,'title',v_product.name,
        'description',card_app.mobile_v1_utf16_prefix(COALESCE(v_product.description,''),20),'mediaIds',v_media);
      PERFORM card_app.mobile_v1_featured_apply_home(p_merchant_id,v_item,v_item_obj);
      INSERT INTO card_app.mobile_featured_links(merchant_id,product_id,item_id) VALUES(p_merchant_id,p_product_id,v_item)
        ON CONFLICT(merchant_id,product_id) DO UPDATE SET item_id=EXCLUDED.item_id;
    END
    $cmm_body_7$;
  $cmm_ddl_7$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_set_featured(text, text, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_set_featured(text, text, boolean) TO service_role;

  EXECUTE $cmm_ddl_8$
    CREATE FUNCTION card_app.mobile_v1_product_featured_sync() RETURNS trigger
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_8$
    DECLARE
      v_item_id text; v_media jsonb; v_item jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT item_id INTO v_item_id FROM card_app.mobile_featured_links
        WHERE merchant_id=OLD.merchant_id AND product_id=OLD.id;
      IF NOT FOUND THEN
        IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
      END IF;
      IF TG_OP='DELETE' THEN
        PERFORM card_app.mobile_v1_featured_apply_home(OLD.merchant_id,v_item_id,NULL);
        DELETE FROM card_app.mobile_featured_links WHERE merchant_id=OLD.merchant_id AND product_id=OLD.id;
        RETURN OLD;
      END IF;
      IF NEW.archived OR NEW.deleted_at IS NOT NULL THEN
        PERFORM card_app.mobile_v1_featured_apply_home(OLD.merchant_id,v_item_id,NULL);
        DELETE FROM card_app.mobile_featured_links WHERE merchant_id=OLD.merchant_id AND product_id=OLD.id;
        RETURN NEW;
      END IF;
      v_media:=CASE WHEN pg_catalog.jsonb_array_length(COALESCE(NEW.media_ids,'[]'::jsonb))>0
        THEN pg_catalog.jsonb_build_array(NEW.media_ids->0) ELSE '[]'::jsonb END;
      v_item:=pg_catalog.jsonb_build_object('id',v_item_id,'title',NEW.name,
        'description',card_app.mobile_v1_utf16_prefix(COALESCE(NEW.description,''),20),'mediaIds',v_media);
      PERFORM card_app.mobile_v1_featured_apply_home(OLD.merchant_id,v_item_id,v_item);
      RETURN NEW;
    END
    $cmm_body_8$;
  $cmm_ddl_8$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_product_featured_sync() FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_product_featured_sync() TO service_role;

  EXECUTE $cmm_ddl_9$
    CREATE FUNCTION card_app.mobile_v1_home_featured_cleanup() RETURNS trigger
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $cmm_body_9$
    DECLARE
      v_items jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_items:=CASE WHEN pg_catalog.jsonb_typeof(NEW.profile#>'{home,modules,featured,items}')='array'
        THEN NEW.profile#>'{home,modules,featured,items}' ELSE '[]'::jsonb END;
      DELETE FROM card_app.mobile_featured_links l
        WHERE l.merchant_id=NEW.id AND NOT EXISTS(
          SELECT 1 FROM pg_catalog.jsonb_array_elements(v_items) item WHERE item->>'id'=l.item_id);
      RETURN NEW;
    END
    $cmm_body_9$;
  $cmm_ddl_9$;
  REVOKE ALL ON FUNCTION card_app.mobile_v1_home_featured_cleanup() FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.mobile_v1_home_featured_cleanup() TO service_role;

  CREATE TRIGGER mobile_featured_product_update
    AFTER UPDATE OF name, description, archived, deleted_at, media_ids
    ON card_app.catalog_products FOR EACH ROW
    EXECUTE FUNCTION card_app.mobile_v1_product_featured_sync();
  CREATE TRIGGER mobile_featured_product_delete
    AFTER DELETE ON card_app.catalog_products FOR EACH ROW
    EXECUTE FUNCTION card_app.mobile_v1_product_featured_sync();
  CREATE TRIGGER mobile_featured_home_cleanup
    AFTER UPDATE OF profile ON card_app.merchants FOR EACH ROW
    EXECUTE FUNCTION card_app.mobile_v1_home_featured_cleanup();

  CREATE OR REPLACE FUNCTION card_app.identity_v1_owner(p_context jsonb, p_required boolean) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $cmm_body_10$
    DECLARE
      v_now timestamptz; v_s card_app.wechat_sessions%ROWTYPE; v_merchant_id text; v_merchant jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.mobile_v1_reject_legacy(p_context);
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
    $cmm_body_10$;
  REVOKE ALL ON FUNCTION card_app.identity_v1_owner(jsonb, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.identity_v1_owner(jsonb, boolean) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.content_v1_owner(p_context jsonb, p_merchant_id text) RETURNS text
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $cmm_body_11$
    DECLARE v_owner jsonb; v_id text;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.mobile_v1_reject_legacy(p_context);
      v_id:=card_app.identity_v1_merchant_id(pg_catalog.to_jsonb(p_merchant_id));
      v_owner:=card_app.identity_v1_owner(p_context,true);
      IF v_owner->'merchant'->>'id' IS DISTINCT FROM v_id THEN PERFORM card_app.raise_business_error('merchant_not_found','default'); END IF;
      RETURN 'business:owner:'||v_id||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
    END
    $cmm_body_11$;
  REVOKE ALL ON FUNCTION card_app.content_v1_owner(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.content_v1_owner(jsonb, text) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.cards_v1_owner(p_context jsonb, p_merchant_id text) RETURNS void
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $cmm_body_12$
    DECLARE v_owner jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.mobile_v1_reject_legacy(p_context);

      v_owner:=card_app.identity_v1_owner(p_context,true);
      IF v_owner->'merchant'->>'id' IS DISTINCT FROM p_merchant_id THEN
        PERFORM card_app.raise_business_error('merchant_not_found','default');
      END IF;
    END
    $cmm_body_12$;
  REVOKE ALL ON FUNCTION card_app.cards_v1_owner(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.cards_v1_owner(jsonb, text) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.ui2_authorize(p_context jsonb, p_merchant_id text, p_allow_admin boolean DEFAULT false) RETURNS void
  LANGUAGE plpgsql SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $cmm_body_13$
    DECLARE v_row card_app.merchants%ROWTYPE; v_now timestamptz;
    BEGIN
     PERFORM card_app.assert_service_role();
     PERFORM card_app.mobile_v1_reject_legacy(p_context);
     v_now:=card_app.identity_v1_context(p_context);
     IF p_allow_admin AND p_context->'actor'->>'kind'='admin' THEN PERFORM card_app.identity_v1_admin(p_context);
     ELSE PERFORM card_app.content_v1_owner(p_context,p_merchant_id); END IF;
     SELECT * INTO v_row FROM card_app.merchants WHERE id=p_merchant_id;
     IF NOT FOUND THEN PERFORM card_app.identity_v1_raise_error('merchant_not_found','default'); END IF;
     IF p_allow_admin AND p_context->'actor'->>'kind'='admin' THEN RETURN; END IF;
     IF NOT v_row.enabled THEN PERFORM card_app.identity_v1_raise_error('merchant_disabled','default'); END IF;
     IF v_row.expire_at IS NOT NULL AND v_row.expire_at<=v_now THEN PERFORM card_app.identity_v1_raise_error('merchant_expired','default'); END IF;
    END
    $cmm_body_13$;
  REVOKE ALL ON FUNCTION card_app.ui2_authorize(jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.ui2_authorize(jsonb, text, boolean) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.ui2_content_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $cmm_body_14$
#variable_conflict use_column
    DECLARE m record; h jsonb; value jsonb; home_config jsonb; k text; entry jsonb; mid text:=p_merchant_id;
      result_id text; expected bigint; groups jsonb; registry jsonb; now_at timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.ui2_authorize(p_context,mid,true);
      SELECT * INTO m FROM card_app.merchants WHERE id=mid FOR UPDATE;
      PERFORM card_app.ui2_authorize(p_context,mid,true);
      now_at:=card_app.identity_v1_context(p_context);
      IF p_operation IN ('home.module.save','home.layout.save','contact.save','product.save','product.delete') THEN
        RETURN card_app.ui5_content_apply(mid,p_operation,p_input,now_at);
      END IF;
      IF p_operation IN ('config.save','profile.save','company.save') THEN
        expected:=card_app.ui2_content_version(p_input->'expectedDataVersion');
        IF m.data_version IS DISTINCT FROM expected THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default');END IF;
      END IF;
      IF p_operation='questionnaire.save' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['questionnaire'],'{}'::text[]);value:=card_app.ui2_content_questionnaire_input(p_input->'questionnaire');
        UPDATE card_app.merchants SET questionnaire=value,data_version=data_version+1 WHERE id=mid;
      ELSIF p_operation='config.save' THEN
        PERFORM card_app.content_v1_valid(p_context#>>'{actor,kind}'='admin');
        PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','config'],'{}'::text[]);value:=card_app.ui2_content_config_input(p_input->'config');
        groups:=COALESCE(value->'catalogPublicGroups',m.ui_config->'catalogPublicGroups','[]'::jsonb);registry:=m.ui2_group_ids;
        FOR entry IN SELECT value FROM jsonb_array_elements(groups) LOOP
          k:=entry->>'id';PERFORM card_app.content_v1_valid(NOT registry ? k OR registry->k='true'::jsonb);
        END LOOP;
        FOR k IN SELECT jsonb_object_keys(registry) LOOP registry:=jsonb_set(registry,ARRAY[k],'false'::jsonb);END LOOP;
        FOR entry IN SELECT value FROM jsonb_array_elements(groups) LOOP registry:=jsonb_set(registry,ARRAY[entry->>'id'],'true'::jsonb);END LOOP;
        home_config:=COALESCE(m.ui_config->'homeModules','{}'::jsonb);
        FOR k,entry IN SELECT key,value FROM jsonb_each(COALESCE(value->'homeModules','{}'::jsonb)) LOOP home_config:=jsonb_set(home_config,ARRAY[k],COALESCE(home_config->k,'{}'::jsonb)||entry);END LOOP;
        value:=COALESCE(m.ui_config,'{}'::jsonb)||value||jsonb_build_object('homeModules',home_config);
        UPDATE card_app.merchants SET ui_config=value,ui2_group_ids=registry,data_version=data_version+1 WHERE id=mid;
      ELSIF p_operation='profile.save' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','profile'],'{}'::text[]);value:=card_app.content_v1_profile_input(p_input->'profile');
        PERFORM card_app.content_v1_assets(mid,card_app.ui2_content_media_ids(value),NULL);
        UPDATE card_app.merchants SET profile=profile||value,data_version=data_version+1 WHERE id=mid;
      ELSIF p_operation='company.save' THEN
        PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','company'],'{}'::text[]);value:=p_input->'company';PERFORM card_app.content_v1_shape(value,ARRAY['name','description'],'{}'::text[]);PERFORM card_app.content_v1_text(value->'name',100,true);PERFORM card_app.content_v1_text(value->'description',1000,false);
        UPDATE card_app.merchants SET profile=profile||value,data_version=data_version+1 WHERE id=mid;
      ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');END IF;
      SELECT data_version INTO expected FROM card_app.merchants WHERE id=mid;
      RETURN jsonb_build_object('saved',true,'dataVersion',expected)||CASE WHEN result_id IS NOT NULL THEN jsonb_build_object('id',result_id) ELSE '{}'::jsonb END;
    END
    $cmm_body_14$;
  REVOKE ALL ON FUNCTION card_app.ui2_content_command(jsonb, text, text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.ui2_content_command(jsonb, text, text, jsonb) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.media_v1_owner(p_context jsonb, p_merchant_id text) RETURNS void
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $cmm_body_15$
    DECLARE v_owner jsonb; v_mobile jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_context->'actor'->>'kind'='mobile' THEN
        v_mobile:=card_app.mobile_v1_authorize(p_context);
        IF p_merchant_id IS NULL OR v_mobile->>'merchantId' IS DISTINCT FROM p_merchant_id THEN
          PERFORM card_app.raise_business_error('merchant_not_found','default');
        END IF;
        RETURN;
      END IF;
      IF p_context->'actor'->>'kind'='admin' THEN
        PERFORM card_app.identity_v1_admin(p_context);
        PERFORM card_app.identity_v1_merchant(p_merchant_id,card_app.identity_v1_context(p_context),true);
      ELSE
        v_owner:=card_app.identity_v1_owner(p_context,true);
        IF p_merchant_id IS NULL OR v_owner->'merchant'->>'id' IS DISTINCT FROM p_merchant_id THEN
          PERFORM card_app.raise_business_error('merchant_not_found','default');
        END IF;
      END IF;
    END
    $cmm_body_15$;
  REVOKE ALL ON FUNCTION card_app.media_v1_owner(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v1_owner(jsonb, text) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.media_v2_principal(p_context jsonb, p_manifest jsonb, p_service boolean) RETURNS text
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $cmm_body_16$
    DECLARE v_owner jsonb; v_mobile jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      PERFORM card_app.identity_v1_context(p_context);
      IF p_service AND p_context->'actor'->>'kind'='service' THEN PERFORM card_app.identity_v1_service(p_context); RETURN 'service'; END IF;
      IF p_context->'actor'->>'kind'='mobile' THEN
        IF p_manifest->>'kind' IS DISTINCT FROM 'owner' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
        END IF;
        IF p_manifest->>'mediaKind' IS DISTINCT FROM 'image'
          OR p_manifest->>'contentType' IS NULL
          OR pg_catalog.left(p_manifest->>'contentType',6)<>'image/'
          OR COALESCE(p_manifest->'objects','{}'::jsonb) ? 'poster' THEN
          PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
        END IF;
        PERFORM card_app.media_v1_owner(p_context,p_manifest->>'merchantId');
        v_mobile:=card_app.mobile_v1_authorize(p_context);
        RETURN card_app.media_v2_hash(pg_catalog.jsonb_build_array('mobile',v_mobile->>'merchantId',
          v_mobile->>'credentialEpoch',p_context->'actor'->>'tokenDigest'));
      END IF;
      IF p_manifest->>'kind'='owner' THEN
        PERFORM card_app.media_v1_owner(p_context,p_manifest->>'merchantId');
        IF p_context->'actor'->>'kind'='admin' THEN RETURN card_app.media_v2_hash(pg_catalog.jsonb_build_array('admin',p_context->'actor'->>'epoch')); END IF;
        v_owner:=card_app.identity_v1_owner(p_context,true);
        RETURN card_app.media_v2_hash(pg_catalog.jsonb_build_array(v_owner->>'appId',v_owner->>'openId'));
      ELSIF p_manifest->>'kind'='platform' THEN
        PERFORM card_app.identity_v1_admin(p_context);
        RETURN card_app.media_v2_hash(pg_catalog.jsonb_build_array('admin',p_context->'actor'->>'epoch'));
      END IF;
      PERFORM card_app.media_v2_check(false); RETURN NULL;
    END
    $cmm_body_16$;
  REVOKE ALL ON FUNCTION card_app.media_v2_principal(jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.media_v2_principal(jsonb, jsonb, boolean) TO service_role;

  -- Explicit mobile rejection at every legacy public entry, before journal replay.
  DECLARE
    r record;
    v_definition text;
    v_marker text := 'PERFORM card_app.assert_service_role();';
  BEGIN
    FOR r IN SELECT p.oid::regprocedure AS signature, pg_get_functiondef(p.oid) AS definition
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname ~ '^card_'
        AND pg_catalog.pg_get_function_identity_arguments(p.oid) LIKE 'p_context jsonb%'
        AND p.proname NOT IN ('card_mobile_v1_auth','card_mobile_v1_read','card_mobile_v1_command',
          'card_media_v2_stage','card_media_v2_commit','card_media_v2_reconcile')
    LOOP
      v_definition:=r.definition;
      IF pg_catalog.strpos(v_definition,v_marker)=0 THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_LEGACY_PATCH_GUARD';
      END IF;
      v_definition:=pg_catalog.replace(v_definition,v_marker,
        'PERFORM card_app.assert_service_role(); PERFORM card_app.mobile_v1_reject_legacy(p_context);');
      EXECUTE v_definition;
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',r.signature);
      EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO service_role',r.signature);
    END LOOP;
  END;

  DECLARE
    r record;
  BEGIN
    FOR r IN SELECT p.oid::regprocedure AS signature, pg_get_functiondef(p.oid) AS definition
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname ~ '^card_'
        AND pg_catalog.pg_get_function_identity_arguments(p.oid) LIKE 'p_context jsonb%'
        AND p.proname NOT IN ('card_mobile_v1_auth','card_mobile_v1_read','card_mobile_v1_command',
          'card_media_v2_stage','card_media_v2_commit','card_media_v2_reconcile')
    LOOP
      IF pg_catalog.strpos(r.definition,'PERFORM card_app.mobile_v1_reject_legacy(p_context);')=0 THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_LEGACY_PATCH_GUARD';
      END IF;
    END LOOP;
  END;

  EXECUTE $cmm_ddl_17$
    CREATE FUNCTION public.card_mobile_v1_read(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    SET statement_timeout = '12s'
    AS $cmm_body_17$
    DECLARE
      v_sess jsonb; v_mid text; v_op text; v_input jsonb; v_value jsonb; v_version bigint;
      v_q text; v_cat text; v_archived boolean; v_page integer; v_limit integer;
      v_product_id text; v_media_id text; v_ref jsonb; v_result jsonb; v_items jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      v_sess:=card_app.mobile_v1_authorize(p_context);
      v_mid:=v_sess->>'merchantId';
      IF p_args IS NULL OR pg_catalog.jsonb_typeof(p_args) IS DISTINCT FROM 'object'
        OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_args) k WHERE k NOT IN ('operation','input'))
        OR NOT (p_args ? 'operation') OR NOT (p_args ? 'input')
        OR pg_catalog.jsonb_typeof(p_args->'operation') IS DISTINCT FROM 'string'
        OR pg_catalog.jsonb_typeof(p_args->'input') IS DISTINCT FROM 'object' THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
      END IF;
      v_op:=p_args->>'operation'; v_input:=p_args->'input';
      IF v_op NOT IN ('products.list','products.get','categories.list','home.get','contact.get','media.usage','media.ref') THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
      END IF;
      IF v_op='products.list' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['q','categoryId','archived','page','limit'],ARRAY[]::text[]);
        v_q:=''; v_cat:=''; v_archived:=false; v_page:=1; v_limit:=20;
        IF v_input ? 'q' THEN
          IF pg_catalog.jsonb_typeof(v_input->'q') IS DISTINCT FROM 'string' THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          v_q:=card_app.content_v1_text(v_input->'q',100,false);
        END IF;
        IF v_input ? 'categoryId' THEN
          IF pg_catalog.jsonb_typeof(v_input->'categoryId') IS DISTINCT FROM 'string' THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          v_cat:=card_app.content_v1_text(v_input->'categoryId',128,false);
          IF v_cat<>'' AND v_cat !~ '^[A-Za-z0-9_-]+$' THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
        END IF;
        IF v_input ? 'archived' THEN
          IF pg_catalog.jsonb_typeof(v_input->'archived') IS DISTINCT FROM 'boolean' THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          v_archived:=(v_input->>'archived')::boolean;
        END IF;
        IF v_input ? 'page' THEN
          IF pg_catalog.jsonb_typeof(v_input->'page') IS DISTINCT FROM 'number' THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          IF pg_catalog.trunc((v_input->>'page')::numeric)<>(v_input->>'page')::numeric
            OR (v_input->>'page')::numeric<1 OR (v_input->>'page')::numeric>1000000 THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          v_page:=(v_input->>'page')::integer;
        END IF;
        IF v_input ? 'limit' THEN
          IF pg_catalog.jsonb_typeof(v_input->'limit') IS DISTINCT FROM 'number' THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          IF pg_catalog.trunc((v_input->>'limit')::numeric)<>(v_input->>'limit')::numeric
            OR (v_input->>'limit')::numeric<1 OR (v_input->>'limit')::numeric>100 THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          v_limit:=(v_input->>'limit')::integer;
        END IF;
        v_result:=card_app.content_v1_products(v_mid,
          pg_catalog.jsonb_build_object('keyword',v_q,'categoryId',v_cat,'tagId','','archived',v_archived,
            'exactCategory',false,'productIds',NULL),
          v_page,v_limit);
        SELECT COALESCE(pg_catalog.jsonb_agg(i.value||pg_catalog.jsonb_build_object('featured',
            EXISTS(SELECT 1 FROM card_app.mobile_featured_links l WHERE l.merchant_id=v_mid AND l.product_id=i.value->>'id'))
          ORDER BY i.ord),'[]'::jsonb)
          INTO v_items
          FROM pg_catalog.jsonb_array_elements(v_result->'items') WITH ORDINALITY i(value,ord);
        SELECT data_version INTO v_version FROM card_app.merchants WHERE id=v_mid;
        v_value:=pg_catalog.jsonb_build_object('items',v_items,'total',v_result->'total','page',v_page,'limit',v_limit,'dataVersion',v_version);
      ELSIF v_op='products.get' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['productId'],ARRAY['productId']);
        v_product_id:=card_app.content_v1_text(v_input->'productId',128,true);
        PERFORM card_app.content_v1_valid(v_product_id~'^[A-Za-z0-9_-]+$');
        SELECT data_version INTO v_version FROM card_app.merchants WHERE id=v_mid;
        v_value:=pg_catalog.jsonb_build_object('product',card_app.mobile_v1_product(v_mid,v_product_id),'dataVersion',v_version);
      ELSIF v_op='categories.list' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        v_value:=pg_catalog.jsonb_build_object('items',card_app.content_v1_terms(v_mid,'categories'));
      ELSIF v_op='home.get' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        v_value:=card_app.mobile_v1_home(v_mid);
      ELSIF v_op='contact.get' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        v_value:=card_app.ui2_content_contact(v_mid);
      ELSIF v_op='media.usage' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        v_value:=card_app.ui2_media_usage(v_mid);
      ELSE
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['mediaId'],ARRAY['mediaId']);
        v_media_id:=card_app.content_v1_text(v_input->'mediaId',128,true);
        PERFORM card_app.content_v1_valid(v_media_id~'^[A-Za-z0-9_-]+$');
        SELECT objects->'main' INTO v_ref FROM card_app.merchant_media WHERE merchant_id=v_mid AND id=v_media_id;
        IF v_ref IS NULL THEN PERFORM card_app.raise_business_error('media_not_found','media_missing'); END IF;
        v_value:=pg_catalog.jsonb_build_object('ref',v_ref);
      END IF;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
    END
    $cmm_body_17$;
  $cmm_ddl_17$;
  REVOKE ALL ON FUNCTION public.card_mobile_v1_read(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_mobile_v1_read(jsonb, jsonb) TO service_role;

  EXECUTE $cmm_ddl_18$
    CREATE FUNCTION public.card_mobile_v1_command(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    SET statement_timeout = '35s'
    SET lock_timeout = '30s'
    AS $cmm_body_18$
    DECLARE
      v_sess jsonb; v_mid text; v_digest text; v_op text; v_input jsonb; v_scope text; v_prev jsonb;
      v_now timestamptz; v_value jsonb; v_version bigint;
      v_pid text; v_old card_app.catalog_products%ROWTYPE; v_old_sku text; v_old_tags jsonb;
      v_prod jsonb; v_sku jsonb; v_tags jsonb; v_full jsonb; v_ui_input jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();
      IF p_args IS NULL OR pg_catalog.jsonb_typeof(p_args) IS DISTINCT FROM 'object'
        OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_args) k WHERE k NOT IN ('operation','input'))
        OR NOT (p_args ? 'operation') OR NOT (p_args ? 'input')
        OR pg_catalog.jsonb_typeof(p_args->'operation') IS DISTINCT FROM 'string'
        OR pg_catalog.jsonb_typeof(p_args->'input') IS DISTINCT FROM 'object' THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
      END IF;
      v_op:=p_args->>'operation'; v_input:=p_args->'input';
      IF v_op NOT IN ('products.save','products.archive','products.delete','categories.save',
        'categories.delete','home.module.save','home.layout.save','contact.save') THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
      END IF;
      IF p_request IS NULL OR pg_catalog.jsonb_typeof(p_request) IS DISTINCT FROM 'object' THEN
        PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
      END IF;
      IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_request) k WHERE k NOT IN ('requestId','issuedAtMs','canonicalText','requestHash'))
        OR NOT (p_request ?& ARRAY['requestId','issuedAtMs','canonicalText','requestHash']) THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context:=card_app.identity_v1_fresh_context(p_context);
      v_sess:=card_app.mobile_v1_session(p_context);
      IF v_sess IS NULL THEN PERFORM card_app.mobile_v1_raise_error('mobile_session_required','default'); END IF;
      v_mid:=v_sess->>'merchantId';
      v_digest:=p_context->'actor'->>'tokenDigest';
      PERFORM 1 FROM card_app.merchants WHERE id=v_mid FOR UPDATE;
      PERFORM 1 FROM card_app.merchant_mobile_credentials WHERE merchant_id=v_mid FOR UPDATE;
      PERFORM 1 FROM card_app.merchant_mobile_sessions WHERE token_digest=v_digest FOR UPDATE;
      v_sess:=card_app.mobile_v1_authorize(p_context);
      v_mid:=v_sess->>'merchantId';
      v_scope:='business:mobile:'||v_mid||':'||v_digest;
      v_prev:=card_app.business_v1_request(p_context,'card_mobile_v1_command',p_args,p_request,v_scope,8388608);
      IF v_prev IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_prev);
      END IF;
      v_now:=card_app.identity_v1_context(p_context);
      IF v_op='products.save' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['productId','id','product','featured'],ARRAY['productId','id','product']);
        PERFORM card_app.mobile_v1_shape(v_input->'product',
          ARRAY['name','description','categoryId','mediaIds','sku','tagIds'],
          ARRAY['name','description','categoryId','mediaIds']);
        IF v_input ? 'featured' AND pg_catalog.jsonb_typeof(v_input->'featured') IS DISTINCT FROM 'boolean' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        IF v_input->'productId'<>'null'::jsonb AND pg_catalog.jsonb_typeof(v_input->'productId') IS DISTINCT FROM 'string' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        v_pid:=card_app.content_v1_text(v_input->'id',128,true);
        PERFORM card_app.content_v1_valid(v_pid~'^[A-Za-z0-9_-]+$');
        v_old_sku:=''; v_old_tags:='[]'::jsonb;
        IF v_input->'productId'<>'null'::jsonb THEN
          IF (v_input->>'productId') IS DISTINCT FROM v_pid THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
          SELECT * INTO v_old FROM card_app.catalog_products WHERE merchant_id=v_mid AND id=v_pid AND deleted_at IS NULL;
          IF NOT FOUND THEN PERFORM card_app.raise_business_error('product_not_found','product_missing'); END IF;
          v_old_sku:=v_old.sku; v_old_tags:=v_old.tag_ids;
        END IF;
        v_prod:=v_input->'product';
        v_sku:=CASE WHEN v_prod ? 'sku' THEN v_prod->'sku' ELSE pg_catalog.to_jsonb(v_old_sku) END;
        v_tags:=CASE WHEN v_prod ? 'tagIds' THEN v_prod->'tagIds' ELSE v_old_tags END;
        v_full:=pg_catalog.jsonb_build_object('name',v_prod->'name','sku',v_sku,'description',v_prod->'description',
          'categoryId',v_prod->'categoryId','tagIds',v_tags,'mediaIds',v_prod->'mediaIds');
        v_ui_input:=pg_catalog.jsonb_build_object('productId',v_input->'productId','id',v_pid,'product',v_full,
          'preserveCategory',false,'tagOnly',false);
        PERFORM card_app.ui5_content_apply(v_mid,'product.save',v_ui_input,v_now);
        IF v_input ? 'featured' THEN
          PERFORM card_app.mobile_v1_set_featured(v_mid,v_pid,(v_input->>'featured')::boolean);
        END IF;
        SELECT data_version INTO v_version FROM card_app.merchants WHERE id=v_mid;
        v_value:=pg_catalog.jsonb_build_object('product',card_app.mobile_v1_product(v_mid,v_pid),'dataVersion',v_version);
      ELSIF v_op='products.archive' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['productId','archived'],ARRAY['productId','archived']);
        IF pg_catalog.jsonb_typeof(v_input->'archived') IS DISTINCT FROM 'boolean' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        v_pid:=card_app.content_v1_text(v_input->'productId',128,true);
        PERFORM card_app.content_v1_valid(v_pid~'^[A-Za-z0-9_-]+$');
        UPDATE card_app.catalog_products SET archived=(v_input->>'archived')::boolean
          WHERE merchant_id=v_mid AND id=v_pid AND deleted_at IS NULL;
        IF NOT FOUND THEN PERFORM card_app.raise_business_error('product_not_found','product_missing'); END IF;
        UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_mid;
        SELECT data_version INTO v_version FROM card_app.merchants WHERE id=v_mid;
        v_value:=pg_catalog.jsonb_build_object('product',card_app.mobile_v1_product(v_mid,v_pid),'dataVersion',v_version);
      ELSIF v_op='products.delete' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['productId'],ARRAY['productId']);
        v_pid:=card_app.content_v1_text(v_input->'productId',128,true);
        PERFORM card_app.content_v1_valid(v_pid~'^[A-Za-z0-9_-]+$');
        PERFORM card_app.ui5_content_apply(v_mid,'product.delete',pg_catalog.jsonb_build_object('productId',v_pid),v_now);
        SELECT data_version INTO v_version FROM card_app.merchants WHERE id=v_mid;
        v_value:=pg_catalog.jsonb_build_object('id',v_pid,'dataVersion',v_version);
      ELSIF v_op='categories.save' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['categoryId','id','name'],ARRAY['categoryId','id','name']);
        IF NOT (v_input->'categoryId'='null'::jsonb OR pg_catalog.jsonb_typeof(v_input->'categoryId')='string')
          OR pg_catalog.jsonb_typeof(v_input->'id') IS DISTINCT FROM 'string'
          OR pg_catalog.jsonb_typeof(v_input->'name') IS DISTINCT FROM 'string' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        v_value:=card_app.ui5_category_save(v_mid,v_input);
      ELSIF v_op='categories.delete' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['categoryId'],ARRAY['categoryId']);
        IF pg_catalog.jsonb_typeof(v_input->'categoryId') IS DISTINCT FROM 'string' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        v_value:=card_app.ui5_category_delete(v_mid,v_input);
      ELSIF v_op='home.module.save' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['moduleId','expectedDataVersion','module'],ARRAY['moduleId','expectedDataVersion','module']);
        IF pg_catalog.jsonb_typeof(v_input->'moduleId') IS DISTINCT FROM 'string' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        PERFORM card_app.content_v1_text(v_input->'moduleId',32,true);
        PERFORM card_app.ui5_content_apply(v_mid,'home.module.save',v_input,v_now);
        v_value:=card_app.mobile_v1_home(v_mid);
      ELSIF v_op='home.layout.save' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['expectedDataVersion','moduleOrder','visibility'],ARRAY['expectedDataVersion','moduleOrder','visibility']);
        PERFORM card_app.ui5_content_apply(v_mid,'home.layout.save',v_input,v_now);
        v_value:=card_app.mobile_v1_home(v_mid);
      ELSE
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['schemaVersion','name','phone','address','qrMediaId','wechatId'],
          ARRAY['schemaVersion','name','phone','address','qrMediaId','wechatId']);
        IF v_input->'schemaVersion' IS DISTINCT FROM '2'::jsonb THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        PERFORM card_app.ui5_content_apply(v_mid,'contact.save',pg_catalog.jsonb_build_object('contact',v_input),v_now);
        v_value:=card_app.ui2_content_contact(v_mid);
      END IF;
      PERFORM card_app.mobile_v1_complete(v_scope,'card_mobile_v1_command',p_request,v_value,v_now);
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
    END
    $cmm_body_18$;
  $cmm_ddl_18$;
  REVOKE ALL ON FUNCTION public.card_mobile_v1_command(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_mobile_v1_command(jsonb, jsonb, jsonb) TO service_role;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261214011000','card_mobile_content_media',2,27);
END
$card_mobile_content_media$;
COMMIT;
