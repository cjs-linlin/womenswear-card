-- card_visitor_h5 / contract 2 / 30 application tables / 86 public RPCs.
-- Public visitor H5 reads/lead submit, mobile visitor settings/tags/notification
-- reuse and exact readiness manifest. Existing migrations stay byte-for-byte unchanged.
BEGIN;
DO $card_visitor_h5$
DECLARE
  v_chain integer;
  v_count integer;
  v_try integer;
  v_slug text;
  v_definition text;
  v_marker text := 'PERFORM card_app.assert_service_role(); PERFORM card_app.mobile_v1_reject_legacy(p_context);';
  r record;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_VISITOR_H5_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261215010000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000',
    '20261130123000','20261130124000','20261201090000','20261201091000','20261201093000',
    '20261201100000','20261201100100','20261201120000','20261201123000','20261201130000',
    '20261201133000','20261201140000','20261201143000','20261201150000','20261201153000',
    '20261211100000','20261211101000','20261211102000','20261211103000','20261211104000',
    '20261211110000','20261211112000','20261212010000','20261212020000','20261214010000',
    '20261214011000','20261214012000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 32 OR v_chain <> 32
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261214012000'
      AND name='card_mobile_runtime' AND schema_contract_version=2 AND application_table_count=27) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_VISITOR_H5_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE name='card_visitor_h5')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='card_app' AND c.relname IN ('visitor_card_settings','visitor_h5_leads','visitor_h5_unlocks'))
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='card_app' AND c.relname='notification_outbox' AND a.attname='visitor_lead_id' AND NOT a.attisdropped)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='card_app' AND p.proname ~ '^visitor_v1_')
        OR (n.nspname='public' AND p.proname ~ '^card_visitor_v1_')) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_VISITOR_H5_GUARD';
  END IF;

  CREATE TABLE card_app.visitor_card_settings (
    merchant_id text PRIMARY KEY REFERENCES card_app.merchants(id),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[A-Za-z0-9_-]{8,32}$'),
    access_enabled boolean NOT NULL DEFAULT true,
    poster_style text NOT NULL DEFAULT 'minimal' CHECK (poster_style IN ('minimal','gallery','single')),
    showcase jsonb NOT NULL DEFAULT '{"mode":"all","tabs":[]}'::jsonb
      CHECK (pg_catalog.jsonb_typeof(showcase) = 'object'),
    questionnaire jsonb NOT NULL DEFAULT '{"enabled":true,"fields":[{"id":"name","label":"您的称呼","required":true},{"id":"wechat","label":"微信号","required":true},{"id":"channel","label":"采购渠道/店铺名","required":true}]}'::jsonb
      CHECK (pg_catalog.jsonb_typeof(questionnaire) = 'object'),
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
  );
  CREATE TABLE card_app.visitor_h5_leads (
    id text PRIMARY KEY,
    merchant_id text NOT NULL REFERENCES card_app.merchants(id),
    slug text NOT NULL,
    answers jsonb NOT NULL CHECK (pg_catalog.jsonb_typeof(answers) = 'object'),
    fields jsonb NOT NULL CHECK (pg_catalog.jsonb_typeof(fields) = 'array'),
    submitted_at timestamp with time zone NOT NULL
  );
  CREATE INDEX visitor_h5_leads_merchant ON card_app.visitor_h5_leads (merchant_id, submitted_at DESC, id);
  CREATE TABLE card_app.visitor_h5_unlocks (
    token_digest text PRIMARY KEY CHECK (token_digest ~ '^[0-9a-f]{64}$'),
    merchant_id text NOT NULL REFERENCES card_app.merchants(id),
    slug text NOT NULL,
    lead_id text NOT NULL REFERENCES card_app.visitor_h5_leads(id),
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CHECK (expires_at > created_at)
  );
  CREATE INDEX visitor_h5_unlocks_scope ON card_app.visitor_h5_unlocks (slug, token_digest, expires_at);
  ALTER TABLE card_app.visitor_card_settings ENABLE ROW LEVEL SECURITY;
  CREATE POLICY visitor_card_settings_service ON card_app.visitor_card_settings FOR ALL TO service_role USING (true) WITH CHECK (true);
  REVOKE ALL ON TABLE card_app.visitor_card_settings FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE card_app.visitor_card_settings TO service_role;
  ALTER TABLE card_app.visitor_h5_leads ENABLE ROW LEVEL SECURITY;
  CREATE POLICY visitor_h5_leads_service ON card_app.visitor_h5_leads FOR ALL TO service_role USING (true) WITH CHECK (true);
  REVOKE ALL ON TABLE card_app.visitor_h5_leads FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE card_app.visitor_h5_leads TO service_role;
  ALTER TABLE card_app.visitor_h5_unlocks ENABLE ROW LEVEL SECURITY;
  CREATE POLICY visitor_h5_unlocks_service ON card_app.visitor_h5_unlocks FOR ALL TO service_role USING (true) WITH CHECK (true);
  REVOKE ALL ON TABLE card_app.visitor_h5_unlocks FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE card_app.visitor_h5_unlocks TO service_role;

  ALTER TABLE card_app.notification_outbox ADD COLUMN visitor_lead_id text COLLATE "C";
  ALTER TABLE card_app.notification_outbox
    ADD CONSTRAINT notification_outbox_visitor_lead_fk FOREIGN KEY (visitor_lead_id) REFERENCES card_app.visitor_h5_leads(id);
  ALTER TABLE card_app.notification_outbox
    ADD CONSTRAINT notification_outbox_lead_exclusive_check CHECK (lead_id IS NULL OR visitor_lead_id IS NULL);
  CREATE UNIQUE INDEX notification_outbox_visitor_lead_unique
    ON card_app.notification_outbox (visitor_lead_id) WHERE visitor_lead_id IS NOT NULL;

  CREATE FUNCTION card_app.visitor_v1_raise(p_code text, p_message_key text) RETURNS void
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_0$
  DECLARE v_status integer;
  BEGIN
    PERFORM card_app.assert_service_role();
    SELECT e.status INTO v_status FROM (VALUES
      ('visitor_card_not_found','default',404),
      ('visitor_questionnaire_invalid','default',400),
      ('visitor_media_not_found','default',404),
      ('invalid_input','default',400),
      ('duplicate_term','default',409),
      ('term_not_found','default',404)
    ) AS e(code,message_key,status) WHERE e.code=p_code AND e.message_key=p_message_key;
    IF v_status IS NULL THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CARD_VISITOR_ERROR_PROTOCOL_INVALID';
    END IF;
    RAISE EXCEPTION USING ERRCODE='PT'||v_status::text,
      MESSAGE='CARD_ERROR_V1:'||pg_catalog.jsonb_build_object('code',p_code,'messageKey',p_message_key)::text;
  END
  $visitor_body_0$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_raise(text, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_raise(text, text) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_contact(p_mid text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_1$
  DECLARE v_c jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    SELECT m.contact INTO v_c FROM card_app.merchants m WHERE m.id=p_mid;
    IF v_c IS NULL OR pg_catalog.jsonb_typeof(v_c) IS DISTINCT FROM 'object' THEN v_c := '{}'::jsonb; END IF;
    RETURN pg_catalog.jsonb_build_object(
      'name', CASE WHEN pg_catalog.jsonb_typeof(v_c->'name')='string' THEN v_c->>'name' ELSE '' END,
      'phone', CASE WHEN pg_catalog.jsonb_typeof(v_c->'phone')='string' THEN v_c->>'phone' ELSE '' END,
      'address', CASE WHEN pg_catalog.jsonb_typeof(v_c->'address')='string' THEN v_c->>'address' ELSE '' END,
      'wechatId', CASE WHEN pg_catalog.jsonb_typeof(v_c->'wechatId')='string' THEN v_c->>'wechatId' ELSE '' END,
      'qrMediaId', CASE WHEN pg_catalog.jsonb_typeof(v_c->'qrMediaId')='string' THEN v_c->>'qrMediaId' ELSE '' END);
  END
  $visitor_body_1$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_contact(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_contact(text) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_slug(p_value jsonb) RETURNS text
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_2$
  DECLARE v_slug text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN
      PERFORM card_app.visitor_v1_raise('visitor_card_not_found','default');
    END IF;
    v_slug := p_value#>>'{}';
    IF v_slug !~ '^[A-Za-z0-9_-]{8,32}$' THEN
      PERFORM card_app.visitor_v1_raise('visitor_card_not_found','default');
    END IF;
    RETURN v_slug;
  END
  $visitor_body_2$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_slug(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_slug(jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_questionnaire(p_value jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_3$
  DECLARE
    v_enabled boolean; v_result jsonb := '[]'::jsonb; v_ids text[] := ARRAY[]::text[];
    v_labels text[] := ARRAY[]::text[]; v_field jsonb; v_id text; v_label text; v_lower text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'object'
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE k NOT IN ('enabled','fields'))
      OR NOT (p_value ? 'enabled') OR NOT (p_value ? 'fields')
      OR pg_catalog.jsonb_typeof(p_value->'enabled') IS DISTINCT FROM 'boolean'
      OR pg_catalog.jsonb_typeof(p_value->'fields') IS DISTINCT FROM 'array'
      OR pg_catalog.jsonb_array_length(p_value->'fields') > 6 THEN
      PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
    END IF;
    v_enabled := (p_value->>'enabled')::boolean;
    FOR v_field IN SELECT e.value FROM pg_catalog.jsonb_array_elements(p_value->'fields') WITH ORDINALITY e(value,ord) ORDER BY e.ord LOOP
      IF pg_catalog.jsonb_typeof(v_field) IS DISTINCT FROM 'object'
        OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_field) k WHERE k NOT IN ('id','label','required'))
        OR NOT (v_field ? 'id') OR NOT (v_field ? 'label') OR NOT (v_field ? 'required')
        OR pg_catalog.jsonb_typeof(v_field->'id') IS DISTINCT FROM 'string'
        OR pg_catalog.jsonb_typeof(v_field->'label') IS DISTINCT FROM 'string'
        OR pg_catalog.jsonb_typeof(v_field->'required') IS DISTINCT FROM 'boolean'
        OR (v_field->>'id') !~ '^[A-Za-z0-9_-]{1,64}$' THEN
        PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
      END IF;
      v_id := v_field->>'id';
      v_label := pg_catalog.translate(v_field->>'label',
        (SELECT pg_catalog.string_agg(pg_catalog.chr(i),'') FROM pg_catalog.generate_series(1,31) AS i), '');
      v_label := pg_catalog.translate(v_label, pg_catalog.chr(127), '');
      v_label := card_app.identity_v1_trim(v_label);
      IF card_app.identity_v1_utf16_length(v_label) < 1 OR card_app.identity_v1_utf16_length(v_label) > 40 THEN
        PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
      END IF;
      v_lower := pg_catalog.translate(v_label,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz');
      IF v_id = ANY(v_ids) OR v_lower = ANY(v_labels) THEN
        PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
      END IF;
      v_ids := v_ids || v_id;
      v_labels := v_labels || v_lower;
      v_result := v_result || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id',v_id,'label',v_label,'required',(v_field->>'required')::boolean));
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('enabled',v_enabled,'fields',v_result);
  END
  $visitor_body_3$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_questionnaire(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_questionnaire(jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_answers(p_questionnaire jsonb, p_value jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_4$
  DECLARE v_field jsonb; v_id text; v_norm jsonb := '{}'::jsonb; v_val text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
      PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE NOT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(p_questionnaire->'fields') f WHERE f->>'id' = k)) THEN
      PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
    END IF;
    FOR v_field IN SELECT f.value FROM pg_catalog.jsonb_array_elements(p_questionnaire->'fields') WITH ORDINALITY f(value,ord) ORDER BY f.ord LOOP
      v_id := v_field->>'id';
      IF NOT (p_value ? v_id) THEN
        IF (v_field->>'required')::boolean THEN
          PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
        END IF;
        v_norm := pg_catalog.jsonb_set(v_norm, ARRAY[v_id], pg_catalog.to_jsonb(''::text));
        CONTINUE;
      END IF;
      IF pg_catalog.jsonb_typeof(p_value -> v_id) IS DISTINCT FROM 'string' THEN
        PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
      END IF;
      v_val := card_app.identity_v1_trim(p_value ->> v_id);
      IF card_app.identity_v1_utf16_length(v_val) > 300 THEN
        PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
      END IF;
      IF (v_field->>'required')::boolean AND v_val = '' THEN
        PERFORM card_app.visitor_v1_raise('visitor_questionnaire_invalid','default');
      END IF;
      v_norm := pg_catalog.jsonb_set(v_norm, ARRAY[v_id], pg_catalog.to_jsonb(v_val));
    END LOOP;
    RETURN v_norm;
  END
  $visitor_body_4$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_answers(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_answers(jsonb, jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_showcase(p_value jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_5$
  DECLARE
    v_tabs jsonb := '[]'::jsonb; v_tab jsonb; v_seen_tags text[] := ARRAY[]::text[];
    v_hidden jsonb; v_hid jsonb; v_seen_ids text[]; v_hid_val text; v_tid text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'object'
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE k NOT IN ('mode','tabs'))
      OR NOT (p_value ? 'mode') OR NOT (p_value ? 'tabs')
      OR pg_catalog.jsonb_typeof(p_value->'mode') IS DISTINCT FROM 'string'
      OR (p_value->>'mode') NOT IN ('all','selected')
      OR pg_catalog.jsonb_typeof(p_value->'tabs') IS DISTINCT FROM 'array'
      OR pg_catalog.jsonb_array_length(p_value->'tabs') > 200 THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    FOR v_tab IN SELECT e.value FROM pg_catalog.jsonb_array_elements(p_value->'tabs') WITH ORDINALITY e(value,ord) ORDER BY e.ord LOOP
      IF pg_catalog.jsonb_typeof(v_tab) IS DISTINCT FROM 'object'
        OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_tab) k WHERE k NOT IN ('tagId','hiddenProductIds'))
        OR NOT (v_tab ? 'tagId') OR NOT (v_tab ? 'hiddenProductIds')
        OR pg_catalog.jsonb_typeof(v_tab->'tagId') IS DISTINCT FROM 'string'
        OR (v_tab->>'tagId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_tab->'hiddenProductIds') IS DISTINCT FROM 'array' THEN
        PERFORM card_app.visitor_v1_raise('invalid_input','default');
      END IF;
      v_tid := v_tab->>'tagId';
      v_hidden := '[]'::jsonb; v_seen_ids := ARRAY[]::text[];
      FOR v_hid IN SELECT h.value FROM pg_catalog.jsonb_array_elements(v_tab->'hiddenProductIds') WITH ORDINALITY h(value,ord) ORDER BY h.ord LOOP
        IF pg_catalog.jsonb_typeof(v_hid) IS DISTINCT FROM 'string' OR (v_hid#>>'{}') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
          PERFORM card_app.visitor_v1_raise('invalid_input','default');
        END IF;
        v_hid_val := v_hid#>>'{}';
        IF v_hid_val = ANY(v_seen_ids) THEN CONTINUE; END IF;
        v_seen_ids := v_seen_ids || v_hid_val;
        v_hidden := v_hidden || pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(v_hid_val));
      END LOOP;
      IF v_tid = ANY(v_seen_tags) THEN CONTINUE; END IF;
      v_seen_tags := v_seen_tags || v_tid;
      v_tabs := v_tabs || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'tagId',v_tid,'hiddenProductIds',v_hidden));
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('mode',p_value->>'mode','tabs',v_tabs);
  END
  $visitor_body_5$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_showcase(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_showcase(jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_showcase_tags(p_showcase jsonb, p_mid text) RETURNS void
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_6$
  DECLARE v_tab jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    FOR v_tab IN SELECT e.value FROM pg_catalog.jsonb_array_elements(p_showcase->'tabs') WITH ORDINALITY e(value,ord) ORDER BY e.ord LOOP
      IF NOT EXISTS (SELECT 1 FROM card_app.catalog_terms t WHERE t.merchant_id=p_mid AND t.kind='tag' AND t.id=v_tab->>'tagId') THEN
        PERFORM card_app.visitor_v1_raise('invalid_input','default');
      END IF;
    END LOOP;
  END
  $visitor_body_6$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_showcase_tags(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_showcase_tags(jsonb, text) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_ensure(p_mid text, p_now timestamp with time zone) RETURNS void
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_7$
  DECLARE v_try integer; v_slug text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF EXISTS (SELECT 1 FROM card_app.visitor_card_settings s WHERE s.merchant_id=p_mid) THEN RETURN; END IF;
    IF NOT EXISTS (SELECT 1 FROM card_app.merchants m WHERE m.id=p_mid) THEN
      PERFORM card_app.raise_business_error('merchant_not_found','default');
    END IF;
    FOR v_try IN 1..8 LOOP
      v_slug := pg_catalog.substr(pg_catalog.md5(pg_catalog.gen_random_uuid()::text), 1, 12);
      IF NOT EXISTS (SELECT 1 FROM card_app.visitor_card_settings s WHERE s.slug=v_slug) THEN
        INSERT INTO card_app.visitor_card_settings(merchant_id,slug,access_enabled,poster_style,showcase,questionnaire,created_at,updated_at)
          VALUES (p_mid, v_slug, true, 'minimal', '{"mode":"all","tabs":[]}'::jsonb,
            '{"enabled":true,"fields":[{"id":"name","label":"您的称呼","required":true},{"id":"wechat","label":"微信号","required":true},{"id":"channel","label":"采购渠道/店铺名","required":true}]}'::jsonb,
            p_now, p_now);
        RETURN;
      END IF;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_VISITOR_SLUG_COLLISION';
  END
  $visitor_body_7$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_ensure(text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_ensure(text, timestamp with time zone) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_tags(p_mid text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_8$
  BEGIN
    PERFORM card_app.assert_service_role();
    RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',t.id,'name',t.name,
        'count',(SELECT pg_catalog.count(*) FROM card_app.catalog_products p
          WHERE p.merchant_id=p_mid AND NOT p.archived AND p.deleted_at IS NULL AND p.tag_ids ? t.id))
        ORDER BY t.name_key COLLATE "C", t.id COLLATE "C")
      FROM card_app.catalog_terms t WHERE t.merchant_id=p_mid AND t.kind='tag'),'[]'::jsonb);
  END
  $visitor_body_8$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_tags(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_tags(text) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_visible_tags(p_mid text, p_showcase jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_9$
  DECLARE
    v_result jsonb := '[]'::jsonb; v_tab jsonb; v_tag record; v_hidden jsonb;
    v_count bigint; v_tid text; v_name text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_showcase->>'mode' = 'selected' THEN
      FOR v_tab IN SELECT e.value FROM pg_catalog.jsonb_array_elements(p_showcase->'tabs') WITH ORDINALITY e(value,ord) ORDER BY e.ord LOOP
        SELECT t.id,t.name INTO v_tid,v_name FROM card_app.catalog_terms t
          WHERE t.merchant_id=p_mid AND t.kind='tag' AND t.id=v_tab->>'tagId';
        IF NOT FOUND THEN CONTINUE; END IF;
        v_hidden := COALESCE(v_tab->'hiddenProductIds','[]'::jsonb);
        SELECT pg_catalog.count(*) INTO v_count FROM card_app.catalog_products p
          WHERE p.merchant_id=p_mid AND NOT p.archived AND p.deleted_at IS NULL AND p.tag_ids ? v_tid
            AND NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(v_hidden) h(id) WHERE h.id=p.id);
        v_result := v_result || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id',v_tid,'name',v_name,'count',v_count,'hiddenProductIds',v_hidden));
      END LOOP;
    ELSE
      FOR v_tag IN SELECT t.id,t.name FROM card_app.catalog_terms t
        WHERE t.merchant_id=p_mid AND t.kind='tag' ORDER BY t.name_key COLLATE "C", t.id COLLATE "C" LOOP
        SELECT COALESCE((SELECT tab.value->'hiddenProductIds' FROM pg_catalog.jsonb_array_elements(p_showcase->'tabs') AS tab(value)
          WHERE tab.value->>'tagId'=v_tag.id LIMIT 1),'[]'::jsonb) INTO v_hidden;
        SELECT pg_catalog.count(*) INTO v_count FROM card_app.catalog_products p
          WHERE p.merchant_id=p_mid AND NOT p.archived AND p.deleted_at IS NULL AND p.tag_ids ? v_tag.id
            AND NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(v_hidden) h(id) WHERE h.id=p.id);
        v_result := v_result || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id',v_tag.id,'name',v_tag.name,'count',v_count,'hiddenProductIds',v_hidden));
      END LOOP;
    END IF;
    RETURN v_result;
  END
  $visitor_body_9$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_visible_tags(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_visible_tags(text, jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_public_tags(p_internal jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_10$
  BEGIN
    PERFORM card_app.assert_service_role();
    RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',e.value->>'id','name',e.value->>'name','count',e.value->'count') ORDER BY e.ord)
      FROM pg_catalog.jsonb_array_elements(p_internal) WITH ORDINALITY e(value,ord)),'[]'::jsonb);
  END
  $visitor_body_10$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_public_tags(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_public_tags(jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_products(p_mid text, p_tag_id text, p_hidden jsonb, p_page integer, p_limit integer) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_11$
  DECLARE v_items jsonb; v_total bigint;
  BEGIN
    PERFORM card_app.assert_service_role();
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',pg.id,'name',pg.name,'sku',pg.sku,'description',pg.description,
        'tagIds',COALESCE((SELECT pg_catalog.jsonb_agg(t.id ORDER BY t.name COLLATE "C", t.id COLLATE "C")
          FROM card_app.catalog_terms t WHERE t.merchant_id=p_mid AND t.kind='tag' AND pg.tag_ids ? t.id),'[]'::jsonb),
        'mediaIds',pg.media_ids) ORDER BY pg.created_at DESC, pg.id COLLATE "C" DESC),'[]'::jsonb)
      INTO v_items
      FROM (SELECT p.* FROM card_app.catalog_products p
        WHERE p.merchant_id=p_mid AND NOT p.archived AND p.deleted_at IS NULL AND p.tag_ids ? p_tag_id
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(p_hidden) h(id) WHERE h.id=p.id)
        ORDER BY p.created_at DESC, p.id COLLATE "C" DESC
        LIMIT p_limit OFFSET (p_page - 1) * p_limit) pg;
    SELECT pg_catalog.count(*) INTO v_total FROM card_app.catalog_products p
      WHERE p.merchant_id=p_mid AND NOT p.archived AND p.deleted_at IS NULL AND p.tag_ids ? p_tag_id
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(p_hidden) h(id) WHERE h.id=p.id);
    RETURN pg_catalog.jsonb_build_object('items',v_items,'total',v_total);
  END
  $visitor_body_11$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_products(text, text, jsonb, integer, integer) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_products(text, text, jsonb, integer, integer) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_home_media(p_home jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_12$
  DECLARE v_ids jsonb := '[]'::jsonb; v_module jsonb; v_item jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_home IS NULL OR pg_catalog.jsonb_typeof(p_home) IS DISTINCT FROM 'object'
      OR pg_catalog.jsonb_typeof(p_home->'modules') IS DISTINCT FROM 'object' THEN
      RETURN v_ids;
    END IF;
    FOR v_module IN SELECT e.value FROM pg_catalog.jsonb_each(p_home->'modules') AS e(key,value) LOOP
      IF pg_catalog.jsonb_typeof(v_module) IS DISTINCT FROM 'object' OR (v_module->'enabled') IS DISTINCT FROM 'true'::jsonb THEN CONTINUE; END IF;
      IF pg_catalog.jsonb_typeof(v_module->'mediaIds') = 'array' THEN
        SELECT v_ids || COALESCE(pg_catalog.jsonb_agg(x.value),'[]'::jsonb) INTO v_ids
          FROM pg_catalog.jsonb_array_elements(v_module->'mediaIds') AS x(value)
          WHERE pg_catalog.jsonb_typeof(x.value) = 'string';
      END IF;
      IF pg_catalog.jsonb_typeof(v_module->'items') = 'array' THEN
        FOR v_item IN SELECT i.value FROM pg_catalog.jsonb_array_elements(v_module->'items') AS i(value) LOOP
          IF pg_catalog.jsonb_typeof(v_item) = 'object' AND pg_catalog.jsonb_typeof(v_item->'mediaIds') = 'array' THEN
            SELECT v_ids || COALESCE(pg_catalog.jsonb_agg(x.value),'[]'::jsonb) INTO v_ids
              FROM pg_catalog.jsonb_array_elements(v_item->'mediaIds') AS x(value)
              WHERE pg_catalog.jsonb_typeof(x.value) = 'string';
          END IF;
        END LOOP;
      END IF;
    END LOOP;
    RETURN v_ids;
  END
  $visitor_body_12$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_home_media(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_home_media(jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_visible_media(p_mid text, p_showcase jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_13$
  DECLARE v_tags jsonb; v_tag jsonb; v_media jsonb := '[]'::jsonb; v_part jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    v_tags := card_app.visitor_v1_visible_tags(p_mid,p_showcase);
    FOR v_tag IN SELECT e.value FROM pg_catalog.jsonb_array_elements(v_tags) WITH ORDINALITY e(value,ord) ORDER BY e.ord LOOP
      SELECT COALESCE(pg_catalog.jsonb_agg(m.mid),'[]'::jsonb) INTO v_part
        FROM card_app.catalog_products p
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(p.media_ids) AS m(mid)
        WHERE p.merchant_id=p_mid AND NOT p.archived AND p.deleted_at IS NULL AND p.tag_ids ? (v_tag->>'id')
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(v_tag->'hiddenProductIds') h(id) WHERE h.id=p.id);
      v_media := v_media || v_part;
    END LOOP;
    RETURN COALESCE((SELECT pg_catalog.jsonb_agg(DISTINCT x.value)
      FROM pg_catalog.jsonb_array_elements_text(v_media) AS x(value)),'[]'::jsonb);
  END
  $visitor_body_13$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_visible_media(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_visible_media(text, jsonb) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_unlocked(p_mid text, p_slug text, p_digest text, p_now timestamp with time zone) RETURNS boolean
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_14$
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
    RETURN EXISTS (SELECT 1 FROM card_app.visitor_h5_unlocks u
      WHERE u.token_digest=p_digest AND u.merchant_id=p_mid AND u.slug=p_slug AND u.expires_at>p_now);
  END
  $visitor_body_14$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_unlocked(text, text, text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_unlocked(text, text, text, timestamp with time zone) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_card(p_slug jsonb, p_now timestamp with time zone) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_15$
  DECLARE v_slug text; v_row record; v_name text;
  BEGIN
    PERFORM card_app.assert_service_role();
    v_slug := card_app.visitor_v1_slug(p_slug);
    SELECT s.merchant_id,s.slug,s.access_enabled,s.poster_style,s.showcase,s.questionnaire,
      m.profile,m.name AS merchant_name,m.data_version
      INTO v_row
      FROM card_app.visitor_card_settings s JOIN card_app.merchants m ON m.id=s.merchant_id
      WHERE s.slug=v_slug AND s.access_enabled AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>p_now);
    IF NOT FOUND THEN
      PERFORM card_app.visitor_v1_raise('visitor_card_not_found','default');
    END IF;
    v_name := COALESCE(NULLIF(v_row.profile->>'name',''), v_row.merchant_name);
    RETURN pg_catalog.jsonb_build_object('merchantId',v_row.merchant_id,'merchantName',v_name,
      'dataVersion',v_row.data_version,'slug',v_row.slug,'accessEnabled',v_row.access_enabled,
      'posterStyle',v_row.poster_style,'showcase',v_row.showcase,'questionnaire',v_row.questionnaire,
      'contact',card_app.visitor_v1_contact(v_row.merchant_id));
  END
  $visitor_body_15$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_card(jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_card(jsonb, timestamp with time zone) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_settings(p_mid text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_16$
  DECLARE v_row record;
  BEGIN
    PERFORM card_app.assert_service_role();
    SELECT s.slug,s.access_enabled,s.poster_style,s.showcase,s.questionnaire INTO v_row
      FROM card_app.visitor_card_settings s WHERE s.merchant_id=p_mid;
    IF NOT FOUND THEN
      PERFORM card_app.raise_business_error('merchant_not_found','default');
    END IF;
    RETURN pg_catalog.jsonb_build_object('slug',v_row.slug,'accessEnabled',v_row.access_enabled,
      'posterStyle',v_row.poster_style,'showcase',v_row.showcase,'questionnaire',v_row.questionnaire,
      'tags',card_app.visitor_v1_tags(p_mid));
  END
  $visitor_body_16$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_settings(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_settings(text) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_settings_save(p_mid text, p_input jsonb, p_now timestamp with time zone) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_17$
  DECLARE v_row record; v_enabled boolean; v_style text; v_showcase jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_input IS NULL OR pg_catalog.jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input = '{}'::jsonb
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_input) k
        WHERE k NOT IN ('accessEnabled','posterStyle','showcase')) THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    IF p_input ? 'accessEnabled' AND pg_catalog.jsonb_typeof(p_input->'accessEnabled') IS DISTINCT FROM 'boolean' THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    IF p_input ? 'posterStyle' AND (pg_catalog.jsonb_typeof(p_input->'posterStyle') IS DISTINCT FROM 'string'
      OR (p_input->>'posterStyle') NOT IN ('minimal','gallery','single')) THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    IF p_input ? 'showcase' THEN
      v_showcase := card_app.visitor_v1_showcase(p_input->'showcase');
      PERFORM card_app.visitor_v1_showcase_tags(v_showcase,p_mid);
    END IF;
    PERFORM card_app.visitor_v1_ensure(p_mid,p_now);
    SELECT s.access_enabled,s.poster_style,s.showcase INTO v_row
      FROM card_app.visitor_card_settings s WHERE s.merchant_id=p_mid;
    v_enabled := CASE WHEN p_input ? 'accessEnabled' THEN (p_input->>'accessEnabled')::boolean ELSE v_row.access_enabled END;
    v_style := CASE WHEN p_input ? 'posterStyle' THEN p_input->>'posterStyle' ELSE v_row.poster_style END;
    v_showcase := CASE WHEN p_input ? 'showcase' THEN v_showcase ELSE v_row.showcase END;
    UPDATE card_app.visitor_card_settings s SET access_enabled=v_enabled, poster_style=v_style,
      showcase=v_showcase, updated_at=p_now WHERE s.merchant_id=p_mid;
    RETURN card_app.visitor_v1_settings(p_mid);
  END
  $visitor_body_17$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_settings_save(text, jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_settings_save(text, jsonb, timestamp with time zone) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_questionnaire_save(p_mid text, p_input jsonb, p_now timestamp with time zone) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_18$
  DECLARE v_q jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    v_q := card_app.visitor_v1_questionnaire(p_input);
    PERFORM card_app.visitor_v1_ensure(p_mid,p_now);
    UPDATE card_app.visitor_card_settings s SET questionnaire=v_q, updated_at=p_now WHERE s.merchant_id=p_mid;
    RETURN card_app.visitor_v1_settings(p_mid);
  END
  $visitor_body_18$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_questionnaire_save(text, jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_questionnaire_save(text, jsonb, timestamp with time zone) TO service_role;

  CREATE FUNCTION card_app.visitor_v1_tag_save(p_mid text, p_input jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_body_19$
  DECLARE v_tid text; v_id text; v_name text; v_result jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_input IS NULL OR pg_catalog.jsonb_typeof(p_input) IS DISTINCT FROM 'object'
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_input) k WHERE k NOT IN ('tagId','id','name'))
      OR NOT (p_input ?& ARRAY['tagId','id','name']) THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    IF pg_catalog.jsonb_typeof(p_input->'tagId') NOT IN ('null','string')
      OR pg_catalog.jsonb_typeof(p_input->'id') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(p_input->'name') IS DISTINCT FROM 'string' THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    v_id := p_input->>'id';
    IF v_id !~ '^[A-Za-z0-9_-]{1,128}$' THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    IF pg_catalog.jsonb_typeof(p_input->'tagId') = 'string' AND (p_input->>'tagId') <> v_id THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    v_name := card_app.identity_v1_trim(p_input->>'name');
    IF card_app.identity_v1_utf16_length(v_name) < 1 OR card_app.identity_v1_utf16_length(v_name) > 40 THEN
      PERFORM card_app.visitor_v1_raise('invalid_input','default');
    END IF;
    IF EXISTS (SELECT 1 FROM card_app.catalog_terms t WHERE t.merchant_id=p_mid AND t.kind='tag'
      AND t.id<>v_id AND t.name_key=pg_catalog.translate(v_name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')) THEN
      PERFORM card_app.visitor_v1_raise('duplicate_term','default');
    END IF;
    IF pg_catalog.jsonb_typeof(p_input->'tagId') = 'string' THEN
      UPDATE card_app.catalog_terms t SET name=v_name WHERE t.merchant_id=p_mid AND t.kind='tag' AND t.id=v_id;
      IF NOT FOUND THEN
        PERFORM card_app.visitor_v1_raise('term_not_found','default');
      END IF;
    ELSE
      INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES (p_mid,'tag',v_id,v_name);
    END IF;
    UPDATE card_app.merchants m SET data_version=m.data_version+1 WHERE m.id=p_mid;
    SELECT pg_catalog.jsonb_build_object('id',t.id,'name',t.name) INTO v_result
      FROM card_app.catalog_terms t WHERE t.merchant_id=p_mid AND t.kind='tag' AND t.id=v_id;
    RETURN v_result;
  END
  $visitor_body_19$;
  REVOKE ALL ON FUNCTION card_app.visitor_v1_tag_save(text, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.visitor_v1_tag_save(text, jsonb) TO service_role;

  CREATE FUNCTION public.card_visitor_v1_read(p_context jsonb, p_args jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  SET statement_timeout = '12s'
  AS $visitor_public_read$
  DECLARE
    v_now timestamp with time zone; v_op text; v_input jsonb; v_value jsonb;
    v_card jsonb; v_mid text; v_home jsonb; v_visible jsonb; v_tags jsonb;
    v_tag_id text; v_page integer := 1; v_limit integer := 100; v_chosen jsonb; v_products jsonb;
    v_digest text; v_media_id text; v_allowed boolean; v_ref jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_context IS NULL OR pg_catalog.jsonb_typeof(p_context) IS DISTINCT FROM 'object'
      OR p_context->'actor'->>'kind' IS DISTINCT FROM 'public' THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    PERFORM card_app.identity_v1_context(p_context);
    IF p_args IS NULL OR pg_catalog.jsonb_typeof(p_args) IS DISTINCT FROM 'object'
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_args) k WHERE k NOT IN ('operation','input'))
      OR NOT (p_args ? 'operation') OR NOT (p_args ? 'input')
      OR pg_catalog.jsonb_typeof(p_args->'operation') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(p_args->'input') IS DISTINCT FROM 'object' THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    v_now := card_app.identity_v1_context(p_context);
    v_op := p_args->>'operation'; v_input := p_args->'input';
    IF v_op NOT IN ('overview','products','contact','media.ref') THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
    END IF;
    IF v_op='overview' THEN
      IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_input) k WHERE k NOT IN ('slug'))
        OR NOT (v_input ? 'slug') THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      v_card := card_app.visitor_v1_card(v_input->'slug', v_now);
      v_mid := v_card->>'merchantId';
      v_home := card_app.ui2_content_home(v_mid);
      v_visible := card_app.visitor_v1_visible_tags(v_mid, v_card->'showcase');
      v_tags := card_app.visitor_v1_public_tags(v_visible);
      v_value := pg_catalog.jsonb_build_object('slug',v_card->>'slug','posterStyle',v_card->>'posterStyle',
        'merchantName',v_card->>'merchantName','home',v_home,'tags',v_tags,
        'questionnaire',v_card->'questionnaire','contactLocked',(v_card->'questionnaire'->>'enabled')::boolean,
        'dataVersion',v_card->'dataVersion');
    ELSIF v_op='products' THEN
      IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_input) k WHERE k NOT IN ('slug','tagId','page','limit'))
        OR NOT (v_input ? 'slug') THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      v_tag_id := NULL;
      IF v_input ? 'tagId' AND v_input->'tagId' <> 'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_input->'tagId') IS DISTINCT FROM 'string'
          OR (v_input->>'tagId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
          PERFORM card_app.visitor_v1_raise('invalid_input','default');
        END IF;
        v_tag_id := v_input->>'tagId';
      END IF;
      IF v_input ? 'page' AND v_input->'page' <> 'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_input->'page') IS DISTINCT FROM 'number'
          OR (v_input->>'page') !~ '^[0-9]+$'
          OR (v_input->>'page')::numeric < 1 OR (v_input->>'page')::numeric > 1000000 THEN
          PERFORM card_app.visitor_v1_raise('invalid_input','default');
        END IF;
        v_page := (v_input->>'page')::integer;
      END IF;
      IF v_input ? 'limit' AND v_input->'limit' <> 'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_input->'limit') IS DISTINCT FROM 'number'
          OR (v_input->>'limit') !~ '^[0-9]+$'
          OR (v_input->>'limit')::numeric < 1 OR (v_input->>'limit')::numeric > 200 THEN
          PERFORM card_app.visitor_v1_raise('invalid_input','default');
        END IF;
        v_limit := (v_input->>'limit')::integer;
      END IF;
      v_card := card_app.visitor_v1_card(v_input->'slug', v_now);
      v_mid := v_card->>'merchantId';
      v_visible := card_app.visitor_v1_visible_tags(v_mid, v_card->'showcase');
      v_tags := card_app.visitor_v1_public_tags(v_visible);
      IF v_tag_id IS NOT NULL THEN
        SELECT e.value INTO v_chosen FROM pg_catalog.jsonb_array_elements(v_visible) WITH ORDINALITY e(value,ord)
          WHERE e.value->>'id'=v_tag_id LIMIT 1;
        IF v_chosen IS NULL THEN
          PERFORM card_app.visitor_v1_raise('invalid_input','default');
        END IF;
      ELSE
        SELECT e.value INTO v_chosen FROM pg_catalog.jsonb_array_elements(v_visible) WITH ORDINALITY e(value,ord)
          ORDER BY e.ord LIMIT 1;
        IF v_chosen IS NULL THEN
          v_value := pg_catalog.jsonb_build_object('slug',v_card->>'slug','tags',v_tags,'tagId',NULL,
            'items','[]'::jsonb,'total',0,'page',v_page,'limit',v_limit,'dataVersion',v_card->'dataVersion');
          RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
        END IF;
      END IF;
      v_products := card_app.visitor_v1_products(v_mid, v_chosen->>'id',
        COALESCE(v_chosen->'hiddenProductIds','[]'::jsonb), v_page, v_limit);
      v_value := pg_catalog.jsonb_build_object('slug',v_card->>'slug','tags',v_tags,'tagId',v_chosen->>'id',
        'items',v_products->'items','total',v_products->'total','page',v_page,'limit',v_limit,
        'dataVersion',v_card->'dataVersion');
    ELSIF v_op='contact' THEN
      IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_input) k WHERE k NOT IN ('slug','unlockDigest'))
        OR NOT (v_input ? 'slug') THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      v_card := card_app.visitor_v1_card(v_input->'slug', v_now);
      v_digest := NULL;
      IF v_input ? 'unlockDigest' AND pg_catalog.jsonb_typeof(v_input->'unlockDigest') = 'string'
        AND (v_input->>'unlockDigest') ~ '^[0-9a-f]{64}$' THEN
        v_digest := v_input->>'unlockDigest';
      END IF;
      IF (v_card->'questionnaire'->>'enabled')::boolean IS NOT TRUE
        OR card_app.visitor_v1_unlocked(v_card->>'merchantId', v_card->>'slug', v_digest, v_now) THEN
        v_value := pg_catalog.jsonb_build_object('locked',false,'contact',v_card->'contact');
      ELSE
        v_value := pg_catalog.jsonb_build_object('locked',true,'questionnaire',
          pg_catalog.jsonb_build_object('enabled',true,'fields',v_card->'questionnaire'->'fields'));
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_input) k WHERE k NOT IN ('slug','mediaId','unlockDigest'))
        OR NOT (v_input ? 'slug') OR NOT (v_input ? 'mediaId') THEN
        PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
      END IF;
      v_card := card_app.visitor_v1_card(v_input->'slug', v_now);
      IF pg_catalog.jsonb_typeof(v_input->'mediaId') IS DISTINCT FROM 'string'
        OR (v_input->>'mediaId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.visitor_v1_raise('visitor_media_not_found','default');
      END IF;
      v_media_id := v_input->>'mediaId';
      v_mid := v_card->>'merchantId';
      v_home := card_app.ui2_content_home(v_mid);
      v_allowed := EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(card_app.visitor_v1_home_media(v_home)) h(id)
        WHERE h.id=v_media_id);
      IF NOT v_allowed THEN
        v_allowed := EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(card_app.visitor_v1_visible_media(v_mid, v_card->'showcase')) m(id)
          WHERE m.id=v_media_id);
      END IF;
      IF NOT v_allowed AND v_card->'contact'->>'qrMediaId' = v_media_id THEN
        IF (v_card->'questionnaire'->>'enabled')::boolean IS NOT TRUE THEN
          v_allowed := true;
        ELSE
          v_digest := NULL;
          IF v_input ? 'unlockDigest' AND pg_catalog.jsonb_typeof(v_input->'unlockDigest') = 'string'
            AND (v_input->>'unlockDigest') ~ '^[0-9a-f]{64}$' THEN
            v_digest := v_input->>'unlockDigest';
          END IF;
          v_allowed := card_app.visitor_v1_unlocked(v_mid, v_card->>'slug', v_digest, v_now);
        END IF;
      END IF;
      IF NOT v_allowed THEN
        PERFORM card_app.visitor_v1_raise('visitor_media_not_found','default');
      END IF;
      SELECT m.objects->'main' INTO v_ref FROM card_app.merchant_media m
        WHERE m.merchant_id=v_mid AND m.id=v_media_id;
      IF v_ref IS NULL OR pg_catalog.jsonb_typeof(v_ref) IS DISTINCT FROM 'object' THEN
        PERFORM card_app.visitor_v1_raise('visitor_media_not_found','default');
      END IF;
      v_value := pg_catalog.jsonb_build_object('ref',v_ref);
    END IF;
    RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
  END
  $visitor_public_read$;
  REVOKE ALL ON FUNCTION public.card_visitor_v1_read(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_visitor_v1_read(jsonb, jsonb) TO service_role;

  CREATE FUNCTION public.card_visitor_v1_command(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  SET statement_timeout = '35s'
  SET lock_timeout = '30s'
  AS $visitor_public_command$
  DECLARE
    v_now timestamp with time zone; v_op text; v_input jsonb; v_card jsonb; v_mid text; v_slug text;
    v_lead_id text; v_unlock_digest text; v_answers jsonb; v_scope text; v_cache jsonb;
    v_expires timestamp with time zone; v_binding text; v_mode text; v_questions jsonb; v_name text;
    v_outbox_id text;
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
    IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_input) k WHERE k NOT IN ('slug','leadId','unlockDigest','answers'))
      OR NOT (v_input ?& ARRAY['slug','leadId','unlockDigest','answers']) THEN
      PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');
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
      INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,available_at,payload,visitor_lead_id)
        VALUES (v_outbox_id, v_mid, v_binding, 'lead', v_mode, 'pending', v_now,
          pg_catalog.jsonb_build_object('card',v_slug,'revision',v_slug,'cardName',v_name,'merchantName',v_name,
            'submittedAt',card_app.identity_v1_ms(v_now),'questions',v_questions,'answers',v_answers),
          v_lead_id)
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

  CREATE OR REPLACE FUNCTION card_app.engagement_v1_owner_scope(p_context jsonb, p_merchant_id text, p_allow_service boolean) RETURNS text
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_owner_scope$
  DECLARE v_owner jsonb; v_mobile jsonb;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_allow_service AND p_context->'actor'->>'kind'='service' THEN
      PERFORM card_app.identity_v1_service(p_context);
      RETURN 'business:service:notifications';
    END IF;
    IF p_context->'actor'->>'kind'='mobile' THEN
      v_mobile := card_app.mobile_v1_authorize(p_context);
      IF v_mobile->>'merchantId' IS DISTINCT FROM p_merchant_id THEN
        PERFORM card_app.raise_business_error('merchant_session_required','default');
      END IF;
      RETURN 'business:mobile:' || p_merchant_id || ':' || (p_context->'actor'->>'tokenDigest');
    END IF;
    v_owner := card_app.identity_v1_owner(p_context,true);
    IF v_owner->'merchant'->>'id' IS DISTINCT FROM p_merchant_id THEN
      PERFORM card_app.raise_business_error('merchant_session_required','default');
    END IF;
    RETURN 'business:owner:'||p_merchant_id||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
  END
  $visitor_owner_scope$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_owner_scope(jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_owner_scope(jsonb, text, boolean) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.engagement_v1_task_scope(p_context jsonb, p_id text) RETURNS text
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $visitor_task_scope$
  DECLARE v_owner jsonb; v_mobile jsonb; v_merchant_id text;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_context->'actor'->>'kind'='service' THEN
      PERFORM card_app.identity_v1_service(p_context);
      RETURN 'business:service:notifications';
    END IF;
    IF p_context->'actor'->>'kind'='mobile' THEN
      v_mobile := card_app.mobile_v1_authorize(p_context);
      SELECT q.merchant_id INTO v_merchant_id FROM card_app.notification_outbox q WHERE q.id=p_id;
      IF v_merchant_id IS NULL OR v_merchant_id IS DISTINCT FROM v_mobile->>'merchantId' THEN
        PERFORM card_app.raise_business_error('merchant_session_required','default');
      END IF;
      RETURN 'business:mobile:' || v_merchant_id || ':' || (p_context->'actor'->>'tokenDigest');
    END IF;
    v_owner := card_app.identity_v1_owner(p_context,true);
    SELECT q.merchant_id INTO v_merchant_id FROM card_app.notification_outbox q WHERE q.id=p_id;
    IF v_merchant_id IS NULL OR v_merchant_id IS DISTINCT FROM v_owner->'merchant'->>'id' THEN
      PERFORM card_app.raise_business_error('merchant_session_required','default');
    END IF;
    RETURN card_app.engagement_v1_owner_scope(p_context,v_merchant_id,false);
  END
  $visitor_task_scope$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_task_scope(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_task_scope(jsonb, text) TO service_role;

  v_count := 0;
  FOR r IN SELECT p.oid::regprocedure AS signature, pg_catalog.pg_get_functiondef(p.oid) AS definition
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('card_engagement_v1_notification_get',
      'card_engagement_v1_notification_save','card_engagement_v1_notification_claim',
      'card_engagement_v1_notification_check','card_engagement_v1_notification_finish') LOOP
    v_definition := r.definition;
    IF pg_catalog.strpos(v_definition, v_marker) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_VISITOR_H5_GUARD';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_marker, 'PERFORM card_app.assert_service_role();');
    EXECUTE v_definition;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated', r.signature);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.signature);
    v_count := v_count + 1;
  END LOOP;
  IF v_count <> 5 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_VISITOR_H5_GUARD';
  END IF;

  CREATE OR REPLACE FUNCTION public.card_mobile_v1_read(p_context jsonb, p_args jsonb) RETURNS jsonb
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
      IF v_op NOT IN ('products.list','products.get','categories.list','home.get','contact.get','media.usage','media.ref','tags.list') THEN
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
      ELSIF v_op='tags.list' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        v_value:=pg_catalog.jsonb_build_object('items',card_app.visitor_v1_tags(v_mid));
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
  REVOKE ALL ON FUNCTION public.card_mobile_v1_read(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_mobile_v1_read(jsonb, jsonb) TO service_role;

  CREATE OR REPLACE FUNCTION public.card_mobile_v1_command(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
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
        'categories.delete','home.module.save','home.layout.save','contact.save',
        'visitor.settings.get','visitor.settings.save','visitor.questionnaire.save','tags.save') THEN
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
      ELSIF v_op='visitor.settings.get' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
        PERFORM card_app.visitor_v1_ensure(v_mid,v_now);
        v_value:=card_app.visitor_v1_settings(v_mid);
      ELSIF v_op='visitor.settings.save' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['accessEnabled','posterStyle','showcase'],ARRAY[]::text[]);
        v_value:=card_app.visitor_v1_settings_save(v_mid,v_input,v_now);
      ELSIF v_op='visitor.questionnaire.save' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['enabled','fields'],ARRAY['enabled','fields']);
        v_value:=card_app.visitor_v1_questionnaire_save(v_mid,v_input,v_now);
      ELSIF v_op='tags.save' THEN
        PERFORM card_app.mobile_v1_shape(v_input,ARRAY['tagId','id','name'],ARRAY['tagId','id','name']);
        IF NOT (v_input->'tagId'='null'::jsonb OR pg_catalog.jsonb_typeof(v_input->'tagId')='string')
          OR pg_catalog.jsonb_typeof(v_input->'id') IS DISTINCT FROM 'string'
          OR pg_catalog.jsonb_typeof(v_input->'name') IS DISTINCT FROM 'string' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        v_value:=card_app.visitor_v1_tag_save(v_mid,v_input);
      ELSIF v_op='contact.save' THEN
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
  REVOKE ALL ON FUNCTION public.card_mobile_v1_command(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_mobile_v1_command(jsonb, jsonb, jsonb) TO service_role;

  CREATE OR REPLACE FUNCTION card_app.ui2_manifest_check(p_public jsonb, p_private jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $visitor_manifest_body$
  BEGIN
   PERFORM card_app.assert_service_role();
   PERFORM card_app.cards_v1_check(p_public='["card_cards_v1_lead_context(p_context jsonb, p_args jsonb)", "card_cards_v1_media_ref(p_context jsonb, p_args jsonb)", "card_cards_v1_owner_inputs(p_context jsonb, p_args jsonb)", "card_cards_v1_public_view(p_context jsonb, p_args jsonb)", "card_cards_v1_publish(p_context jsonb, p_args jsonb, p_request jsonb)", "card_cards_v1_sync(p_context jsonb, p_args jsonb, p_request jsonb)", "card_cards_v1_template_refresh(p_context jsonb, p_args jsonb, p_request jsonb)", "card_cards_v1_template_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_cards_v2_abort(p_context jsonb, p_args jsonb)", "card_cards_v2_commit(p_context jsonb, p_args jsonb)", "card_cards_v2_prepare(p_context jsonb, p_args jsonb)", "card_cards_v2_recover(p_context jsonb, p_args jsonb)", "card_cards_v2_template_write(p_context jsonb, p_args jsonb, p_request jsonb)", "card_cards_v3_prepare(p_context jsonb, p_args jsonb)", "card_cards_v4_public_read(p_context jsonb, p_args jsonb)", "card_content_v1_category_counts(p_context jsonb, p_args jsonb)", "card_content_v1_company_get(p_context jsonb, p_args jsonb)", "card_content_v1_company_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_contact_get(p_context jsonb, p_args jsonb)", "card_content_v1_contact_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_product_archive(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_product_get(p_context jsonb, p_args jsonb)", "card_content_v1_product_ids(p_context jsonb, p_args jsonb)", "card_content_v1_product_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_products_list(p_context jsonb, p_args jsonb)", "card_content_v1_profile_get(p_context jsonb, p_args jsonb)", "card_content_v1_profile_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_questionnaire_get(p_context jsonb, p_args jsonb)", "card_content_v1_questionnaire_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_selected_products(p_context jsonb, p_args jsonb)", "card_content_v1_term_delete(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_term_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_content_v1_terms_list(p_context jsonb, p_args jsonb)", "card_content_v1_uncategorized_count(p_context jsonb, p_args jsonb)", "card_engagement_v1_contact_get(p_context jsonb, p_args jsonb)", "card_engagement_v1_contact_prepare(p_context jsonb, p_args jsonb)", "card_engagement_v1_contact_qr_ref(p_context jsonb, p_args jsonb)", "card_engagement_v1_contact_submit(p_context jsonb, p_args jsonb, p_request jsonb)", "card_engagement_v1_notification_check(p_context jsonb, p_args jsonb)", "card_engagement_v1_notification_claim(p_context jsonb, p_args jsonb, p_request jsonb)", "card_engagement_v1_notification_enqueue(p_context jsonb, p_args jsonb, p_request jsonb)", "card_engagement_v1_notification_finish(p_context jsonb, p_args jsonb, p_request jsonb)", "card_engagement_v1_notification_get(p_context jsonb, p_args jsonb)", "card_engagement_v1_notification_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_engagement_v1_visitor_create(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_admin_credentials_configure(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_admin_credentials_get(p_context jsonb, p_args jsonb)", "card_identity_v1_admin_operations_get(p_context jsonb, p_args jsonb)", "card_identity_v1_admin_session_create(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_admin_session_get(p_context jsonb, p_args jsonb)", "card_identity_v1_admin_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_invite_issue(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_invite_redeem(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_merchant_configure(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_merchant_create(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_merchant_get(p_context jsonb, p_args jsonb)", "card_identity_v1_merchant_list(p_context jsonb, p_args jsonb)", "card_identity_v1_merchant_set_enabled(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_owner_session_create(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_owner_session_get(p_context jsonb, p_args jsonb)", "card_identity_v1_owner_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_owner_sessions_revoke(p_context jsonb, p_args jsonb, p_request jsonb)", "card_identity_v1_platform_contact_get(p_context jsonb, p_args jsonb)", "card_identity_v1_platform_contact_save(p_context jsonb, p_args jsonb, p_request jsonb)", "card_media_v1_finalize(p_context jsonb, p_args jsonb, p_request jsonb)", "card_media_v1_owner_authorize(p_context jsonb, p_args jsonb)", "card_media_v1_owner_ref(p_context jsonb, p_args jsonb)", "card_media_v1_platform_authorize(p_context jsonb, p_args jsonb)", "card_media_v1_platform_finalize(p_context jsonb, p_args jsonb, p_request jsonb)", "card_media_v1_platform_ref(p_context jsonb, p_args jsonb)", "card_media_v2_commit(p_context jsonb, p_args jsonb)", "card_media_v2_gc_claim(p_context jsonb, p_args jsonb)", "card_media_v2_gc_finish(p_context jsonb, p_args jsonb)", "card_media_v2_gc_page(p_context jsonb, p_args jsonb)", "card_media_v2_reconcile(p_context jsonb, p_args jsonb)", "card_media_v2_stage(p_context jsonb, p_args jsonb)", "card_mobile_v1_auth(p_context jsonb, p_args jsonb, p_request jsonb)", "card_mobile_v1_command(p_context jsonb, p_args jsonb, p_request jsonb)", "card_mobile_v1_read(p_context jsonb, p_args jsonb)", "card_runtime_v1_query(p_context jsonb, p_args jsonb)", "card_runtime_v1_sweep(p_context jsonb, p_args jsonb)", "card_runtime_v2_query(p_context jsonb, p_args jsonb)", "card_ui2_v1_command(p_context jsonb, p_args jsonb, p_request jsonb)", "card_ui2_v1_read(p_context jsonb, p_args jsonb)", "card_visitor_v1_command(p_context jsonb, p_args jsonb, p_request jsonb)", "card_visitor_v1_read(p_context jsonb, p_args jsonb)"]'::jsonb
     AND p_private='["identity_v1_raise_error(p_code text, p_message_key text)", "assert_service_role()", "business_v1_complete(p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone)", "business_v1_config_version()", "business_v1_raise_error(p_code text, p_message_key text)", "business_v1_request(p_context jsonb, p_operation text, p_args jsonb, p_request jsonb, p_scope text, p_limit_bytes integer)", "cards_v1_check(p_condition boolean)", "cards_v1_current(p_card text, p_expected_revision text, p_mismatch text)", "cards_v1_detail(p_input jsonb)", "cards_v1_inputs(p_merchant_id text, p_id text, p_template jsonb, p_version bigint, p_sent_count bigint)", "cards_v1_mask(p_phone text)", "cards_v1_owner(p_context jsonb, p_merchant_id text)", "cards_v1_public_media(p_ids jsonb, p_private_qr text)", "cards_v1_resolve(p_template jsonb, p_source jsonb)", "cards_v1_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb)", "cards_v1_snapshot(p_merchant_id text, p_template jsonb)", "cards_v1_template(p_template jsonb, p_draft boolean)", "cards_v2_canonical(p_publication jsonb)", "cards_v2_categories(p_merchant_id text, p_template jsonb)", "cards_v2_operation_args(p_args jsonb, p_prepare boolean)", "cards_v2_operation_result(p_row jsonb, p_hash text)", "cards_v2_products(p_merchant_id text, p_template jsonb)", "cards_v2_scope(p_context jsonb, p_merchant_id text)", "cards_v2_snapshot(p_merchant_id text, p_template jsonb)", "cards_v3_identity(p_mid text, p_template jsonb)", "cards_v3_template_projection(p_mid text, p_template jsonb)", "cards_v4_template_projection(p_mid text, p_template jsonb, p_detail boolean)", "cards_v5_revision_slots(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb)", "content_v1_assets(p_merchant_id text, p_ids jsonb, p_kind text)", "content_v1_category_counts(p_merchant_id text)", "content_v1_contact(p_merchant_id text)", "content_v1_contact_input(p_value jsonb)", "content_v1_filter(p_filter jsonb)", "content_v1_ids(p_value jsonb, p_max integer, p_required boolean)", "content_v1_owner(p_context jsonb, p_merchant_id text)", "content_v1_product(p_merchant_id text, p_product_id text)", "content_v1_product_ids(p_merchant_id text, p_filter jsonb)", "content_v1_product_input(p_value jsonb)", "content_v1_products(p_merchant_id text, p_filter jsonb, p_page integer, p_limit integer)", "content_v1_profile(p_merchant_id text)", "content_v1_profile_input(p_value jsonb)", "content_v1_questionnaire(p_merchant_id text)", "content_v1_questionnaire_input(p_value jsonb)", "content_v1_selected_products(p_merchant_id text, p_category_id text, p_product_ids jsonb, p_limit integer)", "content_v1_shape(p_value jsonb, p_keys text[], p_optional text[])", "content_v1_source(p_merchant_id text, p_selection jsonb)", "content_v1_terms(p_merchant_id text, p_type text)", "content_v1_text(p_value jsonb, p_max integer, p_required boolean)", "content_v1_ui(p_scene text, p_raw jsonb)", "content_v1_uncategorized_count(p_merchant_id text)", "content_v1_valid(p_condition boolean)", "engagement_v1_answers(p_questions jsonb, p_answers jsonb)", "engagement_v1_enqueue(p_lead_id text, p_now timestamp with time zone)", "engagement_v1_fence(p_args jsonb, p_now timestamp with time zone)", "engagement_v1_grant(p_card text, p_revision text, p_digest text, p_now timestamp with time zone)", "engagement_v1_job(p_id text)", "engagement_v1_owner_scope(p_context jsonb, p_merchant_id text, p_allow_service boolean)", "engagement_v1_prepare(p_card text, p_visitor jsonb, p_revision jsonb, p_submission_key jsonb, p_now timestamp with time zone)", "engagement_v1_projection(p_context jsonb, p_unlocked boolean)", "engagement_v1_recover(p_now timestamp with time zone)", "engagement_v1_settings(p_merchant_id text)", "engagement_v1_shape(p_value jsonb, p_fields text[])", "engagement_v1_task_scope(p_context jsonb, p_id text)", "engagement_v1_text(p_value jsonb, p_max integer, p_nullable boolean)", "engagement_v1_valid(p_condition boolean)", "engagement_v1_visitor(p_card text, p_visitor jsonb, p_now timestamp with time zone)", "engagement_v1_visitor_input(p_visitor jsonb)", "identity_v1_admin(p_context jsonb)", "identity_v1_audit(p_action text, p_merchant_id text, p_now timestamp with time zone)", "identity_v1_complete(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text, p_result jsonb)", "identity_v1_context(p_context jsonb)", "identity_v1_expiry(p_value jsonb)", "identity_v1_fresh_context(p_context jsonb)", "identity_v1_merchant(p_id text, p_now timestamp with time zone, p_require_enabled boolean)", "identity_v1_merchant_id(p_value jsonb)", "identity_v1_ms(p_time timestamp with time zone)", "identity_v1_owner(p_context jsonb, p_required boolean)", "identity_v1_platform()", "identity_v1_platform_text(p_value jsonb, p_field text)", "identity_v1_queue(p_mode text)", "identity_v1_raise_error(p_code text, p_message_key text)", "identity_v1_request(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text)", "identity_v1_service(p_context jsonb)", "identity_v1_shape(p_value jsonb, p_allowed text[], p_required text[])", "identity_v1_time(p_ms jsonb)", "identity_v1_trim(p_value text)", "identity_v1_ui(p_value jsonb)", "identity_v1_utf16_length(p_value text)", "identity_v1_valid(p_condition boolean)", "media_v1_asset(p_id text)", "media_v1_objects(p_objects jsonb, p_kind text, p_type text, p_bytes bigint)", "media_v1_owner(p_context jsonb, p_merchant_id text)", "media_v2_check(p_condition boolean)", "media_v2_fail(p_code text)", "media_v2_handle(p_args jsonb)", "media_v2_hash(p_value jsonb)", "media_v2_inspect(p_context jsonb, p_selector jsonb)", "media_v2_json(p_value jsonb)", "media_v2_principal(p_context jsonb, p_manifest jsonb, p_service boolean)", "media_v2_referenced(p_objects jsonb, p_media_id text)", "media_v2_refs(p_objects jsonb)", "media_v2_result(p_row jsonb)", "media_v2_scan_state(p_value jsonb)", "media_v2_shape(p_value jsonb, p_allowed text[], p_required text[])", "mobile_v1_authorize(p_context jsonb)", "mobile_v1_complete(p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone)", "mobile_v1_featured_apply_home(p_mid text, p_item_id text, p_item jsonb)", "mobile_v1_home(p_merchant_id text)", "mobile_v1_home_featured_cleanup()", "mobile_v1_iso(p_time timestamp with time zone)", "mobile_v1_merchant(p_id text, p_now timestamp with time zone)", "mobile_v1_merchant_status()", "mobile_v1_phone(p_value jsonb)", "mobile_v1_product(p_merchant_id text, p_product_id text)", "mobile_v1_product_featured_sync()", "mobile_v1_raise_error(p_code text, p_message_key text)", "mobile_v1_reject_legacy(p_context jsonb)", "mobile_v1_session(p_context jsonb)", "mobile_v1_set_featured(p_merchant_id text, p_product_id text, p_requested boolean)", "mobile_v1_shape(p_value jsonb, p_allowed text[], p_required text[])", "mobile_v1_summary(p_merchant_id text)", "mobile_v1_utf16_prefix(p_value text, p_limit integer)", "raise_business_error(p_code text, p_message_key text)", "runtime_v1_after(p_dataset text, p_key jsonb, p_after jsonb)", "runtime_v1_canonical_value(p_value jsonb)", "runtime_v1_profile_root(p_merchant_id text)", "runtime_v1_raise_error(p_code text)", "runtime_v1_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb)", "runtime_v2_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_window jsonb, p_after jsonb)", "ui2_admin_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_admin_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_authorize(p_context jsonb, p_merchant_id text, p_allow_admin boolean)", "ui2_cards_canonical(p_value jsonb)", "ui2_cards_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_cards_current(p_card text, p_revision text, p_mismatch text)", "ui2_cards_legacy_identity(p_mid text, p_template jsonb)", "ui2_cards_legacy_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb)", "ui2_cards_legacy_slots(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb)", "ui2_cards_media_ids(p_value jsonb)", "ui2_cards_public_legacy(p_value jsonb, p_modules jsonb, p_qr text)", "ui2_cards_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_cards_resolve(p_mid text, p_template jsonb)", "ui2_cards_source(p_mid text, p_template jsonb)", "ui2_cards_strip_qr(p_value jsonb, p_qr text)", "ui2_cards_submission_questions(p_context jsonb)", "ui2_cards_summary(p_mid text, p_id text, p_name text, p_selection jsonb, p_detail boolean)", "ui2_cards_template(p_value jsonb, p_draft boolean)", "ui2_cards_validate_answers(p_context jsonb, p_answers jsonb)", "ui2_content_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_content_config(p_mid text)", "ui2_content_config_input(p_value jsonb)", "ui2_content_contact(p_mid text)", "ui2_content_home(p_mid text)", "ui2_content_media_ids(p_value jsonb)", "ui2_content_module(p_id text, p_value jsonb, p_mid text)", "ui2_content_questionnaire(p_mid text)", "ui2_content_questionnaire_input(p_value jsonb)", "ui2_content_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_content_version(p_value jsonb)", "ui2_manifest_check(p_public jsonb, p_private jsonb)", "ui2_media_account()", "ui2_media_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_media_fail(p_code text)", "ui2_media_inventory()", "ui2_media_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)", "ui2_media_set_limit(p_merchant_id text, p_limit_bytes bigint)", "ui2_media_usage(p_merchant_id text)", "ui2_preserve_legacy_config()", "ui2_raise(p_code text, p_status integer)", "ui2_readiness(p_context jsonb, p_input jsonb)", "ui3_contact_mode_command(p_context jsonb, p_merchant_id text, p_input jsonb)", "ui5_category_delete(p_mid text, p_input jsonb)", "ui5_category_save(p_mid text, p_input jsonb)", "ui5_content_apply(p_mid text, p_operation text, p_input jsonb, p_now timestamp with time zone)", "visitor_v1_answers(p_questionnaire jsonb, p_value jsonb)", "visitor_v1_card(p_slug jsonb, p_now timestamp with time zone)", "visitor_v1_contact(p_mid text)", "visitor_v1_ensure(p_mid text, p_now timestamp with time zone)", "visitor_v1_home_media(p_home jsonb)", "visitor_v1_products(p_mid text, p_tag_id text, p_hidden jsonb, p_page integer, p_limit integer)", "visitor_v1_public_tags(p_internal jsonb)", "visitor_v1_questionnaire(p_value jsonb)", "visitor_v1_questionnaire_save(p_mid text, p_input jsonb, p_now timestamp with time zone)", "visitor_v1_raise(p_code text, p_message_key text)", "visitor_v1_settings(p_mid text)", "visitor_v1_settings_save(p_mid text, p_input jsonb, p_now timestamp with time zone)", "visitor_v1_showcase(p_value jsonb)", "visitor_v1_showcase_tags(p_showcase jsonb, p_mid text)", "visitor_v1_slug(p_value jsonb)", "visitor_v1_tag_save(p_mid text, p_input jsonb)", "visitor_v1_tags(p_mid text)", "visitor_v1_unlocked(p_mid text, p_slug text, p_digest text, p_now timestamp with time zone)", "visitor_v1_visible_media(p_mid text, p_showcase jsonb)", "visitor_v1_visible_tags(p_mid text, p_showcase jsonb)"]'::jsonb
     AND (SELECT jsonb_agg(n.nspname||'.'||c.relname ORDER BY n.nspname||'.'||c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r')='["card_admin.admin_credentials", "card_admin.admin_sessions", "card_app.activation_invites", "card_app.admin_audit", "card_app.card_leads", "card_app.card_publications", "card_app.card_templates", "card_app.card_visitors", "card_app.catalog_products", "card_app.catalog_terms", "card_app.merchant_media", "card_app.merchant_mobile_credentials", "card_app.merchant_mobile_sessions", "card_app.merchants", "card_app.mobile_featured_links", "card_app.notification_attempts", "card_app.notification_outbox", "card_app.notification_settings", "card_app.operation_requests", "card_app.platform_media", "card_app.shared_cards", "card_app.system_settings", "card_app.ui2_admin_requests", "card_app.ui2_content_previews", "card_app.ui2_media_objects", "card_app.visitor_card_settings", "card_app.visitor_h5_leads", "card_app.visitor_h5_unlocks", "card_app.wechat_identities", "card_app.wechat_sessions"]'::jsonb
     AND (SELECT jsonb_agg(jsonb_build_object('version',version,'name',name,'schema_contract_version',schema_contract_version,'application_table_count',application_table_count) ORDER BY version) FROM card_meta.schema_migrations)='[{"name": "card_foundation", "version": "20261130093226", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_identity", "version": "20261130113000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_business_shared", "version": "20261130120000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_content", "version": "20261130121000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_cards", "version": "20261130122000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_engagement", "version": "20261130123000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_media_interfaces", "version": "20261130124000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_publication_runtime", "version": "20261201090000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_media_runtime", "version": "20261201091000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_runtime_capacity", "version": "20261201093000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_rpc_timeout_probe", "version": "20261201100000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_rpc_timeout_probe_cleanup", "version": "20261201100100", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_runtime_linear", "version": "20261201120000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_template_projection", "version": "20261201123000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_runtime_read_budget", "version": "20261201130000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_runtime_commit_slots", "version": "20261201133000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_gateway_write_budget", "version": "20261201140000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_gateway_lock_budget", "version": "20261201143000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_template_visibility", "version": "20261201150000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_public_read", "version": "20261201153000", "application_table_count": 21, "schema_contract_version": 1}, {"name": "card_ui2_content", "version": "20261211100000", "application_table_count": 21, "schema_contract_version": 2}, {"name": "card_ui2_cards", "version": "20261211101000", "application_table_count": 21, "schema_contract_version": 2}, {"name": "card_ui2_media", "version": "20261211102000", "application_table_count": 22, "schema_contract_version": 2}, {"name": "card_ui2_admin", "version": "20261211103000", "application_table_count": 24, "schema_contract_version": 2}, {"name": "card_ui2_runtime", "version": "20261211104000", "application_table_count": 24, "schema_contract_version": 2}, {"name": "card_ui3_owner_bridge", "version": "20261211110000", "application_table_count": 24, "schema_contract_version": 2}, {"name": "card_ui3_media_formats", "version": "20261211112000", "application_table_count": 24, "schema_contract_version": 2}, {"name": "card_ui4_admin_catalog", "version": "20261212010000", "application_table_count": 24, "schema_contract_version": 2}, {"name": "card_ui4_brand_header", "version": "20261212020000", "application_table_count": 24, "schema_contract_version": 2}, {"name": "card_mobile_identity", "version": "20261214010000", "application_table_count": 27, "schema_contract_version": 2}, {"name": "card_mobile_content_media", "version": "20261214011000", "application_table_count": 27, "schema_contract_version": 2}, {"name": "card_mobile_runtime", "version": "20261214012000", "application_table_count": 27, "schema_contract_version": 2}, {"name": "card_visitor_h5", "version": "20261215010000", "application_table_count": 30, "schema_contract_version": 2}]'::jsonb
     AND (SELECT jsonb_agg(jsonb_build_object('namespace',n.nspname,'name',p.proname,'args',pg_get_function_identity_arguments(p.oid),'volatility',p.provolatile::text,'config',to_jsonb(p.proconfig)) ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin') OR n.nspname='public' AND p.proname ~ '^card_')='[{"args": "p_code text, p_message_key text", "name": "identity_v1_raise_error", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_admin", "volatility": "s"}, {"args": "", "name": "assert_service_role", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone", "name": "business_v1_complete", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "", "name": "business_v1_config_version", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_code text, p_message_key text", "name": "business_v1_raise_error", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_operation text, p_args jsonb, p_request jsonb, p_scope text, p_limit_bytes integer", "name": "business_v1_request", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_condition boolean", "name": "cards_v1_check", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_card text, p_expected_revision text, p_mismatch text", "name": "cards_v1_current", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_input jsonb", "name": "cards_v1_detail", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_id text, p_template jsonb, p_version bigint, p_sent_count bigint", "name": "cards_v1_inputs", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_phone text", "name": "cards_v1_mask", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_merchant_id text", "name": "cards_v1_owner", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_ids jsonb, p_private_qr text", "name": "cards_v1_public_media", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_template jsonb, p_source jsonb", "name": "cards_v1_resolve", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb", "name": "cards_v1_revision", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_merchant_id text, p_template jsonb", "name": "cards_v1_snapshot", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_template jsonb, p_draft boolean", "name": "cards_v1_template", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_publication jsonb", "name": "cards_v2_canonical", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_template jsonb", "name": "cards_v2_categories", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_args jsonb, p_prepare boolean", "name": "cards_v2_operation_args", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_row jsonb, p_hash text", "name": "cards_v2_operation_result", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_template jsonb", "name": "cards_v2_products", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_merchant_id text", "name": "cards_v2_scope", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_template jsonb", "name": "cards_v2_snapshot", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_template jsonb", "name": "cards_v3_identity", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_template jsonb", "name": "cards_v3_template_projection", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_template jsonb, p_detail boolean", "name": "cards_v4_template_projection", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb", "name": "cards_v5_revision_slots", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_merchant_id text, p_ids jsonb, p_kind text", "name": "content_v1_assets", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text", "name": "content_v1_category_counts", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text", "name": "content_v1_contact", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "content_v1_contact_input", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_filter jsonb", "name": "content_v1_filter", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_max integer, p_required boolean", "name": "content_v1_ids", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_merchant_id text", "name": "content_v1_owner", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_product_id text", "name": "content_v1_product", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_filter jsonb", "name": "content_v1_product_ids", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "content_v1_product_input", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_filter jsonb, p_page integer, p_limit integer", "name": "content_v1_products", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text", "name": "content_v1_profile", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "content_v1_profile_input", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text", "name": "content_v1_questionnaire", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "content_v1_questionnaire_input", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_category_id text, p_product_ids jsonb, p_limit integer", "name": "content_v1_selected_products", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_keys text[], p_optional text[]", "name": "content_v1_shape", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_selection jsonb", "name": "content_v1_source", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_type text", "name": "content_v1_terms", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_max integer, p_required boolean", "name": "content_v1_text", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_scene text, p_raw jsonb", "name": "content_v1_ui", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text", "name": "content_v1_uncategorized_count", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_condition boolean", "name": "content_v1_valid", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_questions jsonb, p_answers jsonb", "name": "engagement_v1_answers", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_lead_id text, p_now timestamp with time zone", "name": "engagement_v1_enqueue", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_args jsonb, p_now timestamp with time zone", "name": "engagement_v1_fence", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_card text, p_revision text, p_digest text, p_now timestamp with time zone", "name": "engagement_v1_grant", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_id text", "name": "engagement_v1_job", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_merchant_id text, p_allow_service boolean", "name": "engagement_v1_owner_scope", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_card text, p_visitor jsonb, p_revision jsonb, p_submission_key jsonb, p_now timestamp with time zone", "name": "engagement_v1_prepare", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_unlocked boolean", "name": "engagement_v1_projection", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_now timestamp with time zone", "name": "engagement_v1_recover", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_merchant_id text", "name": "engagement_v1_settings", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_fields text[]", "name": "engagement_v1_shape", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_id text", "name": "engagement_v1_task_scope", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_max integer, p_nullable boolean", "name": "engagement_v1_text", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_condition boolean", "name": "engagement_v1_valid", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_card text, p_visitor jsonb, p_now timestamp with time zone", "name": "engagement_v1_visitor", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_visitor jsonb", "name": "engagement_v1_visitor_input", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb", "name": "identity_v1_admin", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_action text, p_merchant_id text, p_now timestamp with time zone", "name": "identity_v1_audit", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb, p_operation text, p_result jsonb", "name": "identity_v1_complete", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_context jsonb", "name": "identity_v1_context", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "identity_v1_expiry", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb", "name": "identity_v1_fresh_context", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_id text, p_now timestamp with time zone, p_require_enabled boolean", "name": "identity_v1_merchant", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "identity_v1_merchant_id", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_time timestamp with time zone", "name": "identity_v1_ms", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_required boolean", "name": "identity_v1_owner", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "", "name": "identity_v1_platform", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_field text", "name": "identity_v1_platform_text", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mode text", "name": "identity_v1_queue", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_code text, p_message_key text", "name": "identity_v1_raise_error", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb, p_operation text", "name": "identity_v1_request", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb", "name": "identity_v1_service", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_allowed text[], p_required text[]", "name": "identity_v1_shape", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_ms jsonb", "name": "identity_v1_time", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value text", "name": "identity_v1_trim", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "identity_v1_ui", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value text", "name": "identity_v1_utf16_length", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_condition boolean", "name": "identity_v1_valid", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_id text", "name": "media_v1_asset", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_objects jsonb, p_kind text, p_type text, p_bytes bigint", "name": "media_v1_objects", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_merchant_id text", "name": "media_v1_owner", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_condition boolean", "name": "media_v2_check", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_code text", "name": "media_v2_fail", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_args jsonb", "name": "media_v2_handle", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "media_v2_hash", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_selector jsonb", "name": "media_v2_inspect", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "media_v2_json", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_manifest jsonb, p_service boolean", "name": "media_v2_principal", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_objects jsonb, p_media_id text", "name": "media_v2_referenced", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_objects jsonb", "name": "media_v2_refs", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_row jsonb", "name": "media_v2_result", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "media_v2_scan_state", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_allowed text[], p_required text[]", "name": "media_v2_shape", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb", "name": "mobile_v1_authorize", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone", "name": "mobile_v1_complete", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_mid text, p_item_id text, p_item jsonb", "name": "mobile_v1_featured_apply_home", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_merchant_id text", "name": "mobile_v1_home", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "", "name": "mobile_v1_home_featured_cleanup", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_time timestamp with time zone", "name": "mobile_v1_iso", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_id text, p_now timestamp with time zone", "name": "mobile_v1_merchant", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "", "name": "mobile_v1_merchant_status", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_value jsonb", "name": "mobile_v1_phone", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_product_id text", "name": "mobile_v1_product", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "", "name": "mobile_v1_product_featured_sync", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_code text, p_message_key text", "name": "mobile_v1_raise_error", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb", "name": "mobile_v1_reject_legacy", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb", "name": "mobile_v1_session", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_product_id text, p_requested boolean", "name": "mobile_v1_set_featured", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_value jsonb, p_allowed text[], p_required text[]", "name": "mobile_v1_shape", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text", "name": "mobile_v1_summary", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value text, p_limit integer", "name": "mobile_v1_utf16_prefix", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "i"}, {"args": "p_code text, p_message_key text", "name": "raise_business_error", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_dataset text, p_key jsonb, p_after jsonb", "name": "runtime_v1_after", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "runtime_v1_canonical_value", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text", "name": "runtime_v1_profile_root", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_code text", "name": "runtime_v1_raise_error", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb", "name": "runtime_v1_rows", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_dataset text, p_selector jsonb, p_template jsonb, p_window jsonb, p_after jsonb", "name": "runtime_v2_rows", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_admin_command", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_admin_read", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_context jsonb, p_merchant_id text, p_allow_admin boolean", "name": "ui2_authorize", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_value jsonb", "name": "ui2_cards_canonical", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_cards_command", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_card text, p_revision text, p_mismatch text", "name": "ui2_cards_current", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_template jsonb", "name": "ui2_cards_legacy_identity", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb", "name": "ui2_cards_legacy_revision", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb", "name": "ui2_cards_legacy_slots", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "card_app", "volatility": "v"}, {"args": "p_value jsonb", "name": "ui2_cards_media_ids", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_modules jsonb, p_qr text", "name": "ui2_cards_public_legacy", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_cards_read", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_mid text, p_template jsonb", "name": "ui2_cards_resolve", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_template jsonb", "name": "ui2_cards_source", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_qr text", "name": "ui2_cards_strip_qr", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb", "name": "ui2_cards_submission_questions", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_id text, p_name text, p_selection jsonb, p_detail boolean", "name": "ui2_cards_summary", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb, p_draft boolean", "name": "ui2_cards_template", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_answers jsonb", "name": "ui2_cards_validate_answers", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_content_command", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_mid text", "name": "ui2_content_config", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "ui2_content_config_input", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text", "name": "ui2_content_contact", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text", "name": "ui2_content_home", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "ui2_content_media_ids", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "i"}, {"args": "p_id text, p_value jsonb, p_mid text", "name": "ui2_content_module", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text", "name": "ui2_content_questionnaire", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "ui2_content_questionnaire_input", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_content_read", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "ui2_content_version", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_public jsonb, p_private jsonb", "name": "ui2_manifest_check", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "", "name": "ui2_media_account", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_media_command", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_code text", "name": "ui2_media_fail", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "", "name": "ui2_media_inventory", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb", "name": "ui2_media_read", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_merchant_id text, p_limit_bytes bigint", "name": "ui2_media_set_limit", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_merchant_id text", "name": "ui2_media_usage", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "", "name": "ui2_preserve_legacy_config", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_code text, p_status integer", "name": "ui2_raise", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_context jsonb, p_input jsonb", "name": "ui2_readiness", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_context jsonb, p_merchant_id text, p_input jsonb", "name": "ui3_contact_mode_command", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_mid text, p_input jsonb", "name": "ui5_category_delete", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_mid text, p_input jsonb", "name": "ui5_category_save", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_mid text, p_operation text, p_input jsonb, p_now timestamp with time zone", "name": "ui5_content_apply", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_questionnaire jsonb, p_value jsonb", "name": "visitor_v1_answers", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_slug jsonb, p_now timestamp with time zone", "name": "visitor_v1_card", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text", "name": "visitor_v1_contact", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_now timestamp with time zone", "name": "visitor_v1_ensure", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_home jsonb", "name": "visitor_v1_home_media", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_tag_id text, p_hidden jsonb, p_page integer, p_limit integer", "name": "visitor_v1_products", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_internal jsonb", "name": "visitor_v1_public_tags", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "visitor_v1_questionnaire", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_input jsonb, p_now timestamp with time zone", "name": "visitor_v1_questionnaire_save", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_code text, p_message_key text", "name": "visitor_v1_raise", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text", "name": "visitor_v1_settings", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_input jsonb, p_now timestamp with time zone", "name": "visitor_v1_settings_save", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_value jsonb", "name": "visitor_v1_showcase", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_showcase jsonb, p_mid text", "name": "visitor_v1_showcase_tags", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_value jsonb", "name": "visitor_v1_slug", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_input jsonb", "name": "visitor_v1_tag_save", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "v"}, {"args": "p_mid text", "name": "visitor_v1_tags", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_slug text, p_digest text, p_now timestamp with time zone", "name": "visitor_v1_unlocked", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_showcase jsonb", "name": "visitor_v1_visible_media", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_mid text, p_showcase jsonb", "name": "visitor_v1_visible_tags", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v1_lead_context", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v1_media_ref", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v1_owner_inputs", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v1_public_view", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_cards_v1_publish", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_cards_v1_sync", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_cards_v1_template_refresh", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_cards_v1_template_save", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v2_abort", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v2_commit", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan", "statement_timeout=45s", "default_toast_compression=pglz", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v2_prepare", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v2_recover", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_cards_v2_template_write", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v3_prepare", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_cards_v4_public_read", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan", "statement_timeout=12s"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_category_counts", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_company_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_company_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_contact_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_contact_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_product_archive", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_product_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_product_ids", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_product_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_products_list", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_profile_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_profile_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_questionnaire_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_questionnaire_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_selected_products", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_term_delete", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_content_v1_term_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_terms_list", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_content_v1_uncategorized_count", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_engagement_v1_contact_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_engagement_v1_contact_prepare", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_engagement_v1_contact_qr_ref", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_engagement_v1_contact_submit", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_engagement_v1_notification_check", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_engagement_v1_notification_claim", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_engagement_v1_notification_enqueue", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_engagement_v1_notification_finish", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_engagement_v1_notification_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_engagement_v1_notification_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_engagement_v1_visitor_create", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_admin_credentials_configure", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_identity_v1_admin_credentials_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_identity_v1_admin_operations_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_admin_session_create", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_identity_v1_admin_session_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_admin_session_revoke", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_invite_issue", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_invite_redeem", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_merchant_configure", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_merchant_create", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_identity_v1_merchant_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_identity_v1_merchant_list", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_merchant_set_enabled", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_owner_session_create", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_identity_v1_owner_session_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_owner_session_revoke", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_owner_sessions_revoke", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_identity_v1_platform_contact_get", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_identity_v1_platform_contact_save", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_media_v1_finalize", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v1_owner_authorize", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v1_owner_ref", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v1_platform_authorize", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_media_v1_platform_finalize", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v1_platform_ref", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v2_commit", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v2_gc_claim", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v2_gc_finish", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v2_gc_page", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v2_reconcile", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_media_v2_stage", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_auth", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_command", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_mobile_v1_read", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=12s"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_runtime_v1_query", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_runtime_v1_sweep", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_runtime_v2_query", "config": ["search_path=pg_catalog, pg_temp", "plan_cache_mode=force_generic_plan", "statement_timeout=12s"], "namespace": "public", "volatility": "s"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_ui2_v1_command", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_ui2_v1_read", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=12s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_visitor_v1_command", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb", "name": "card_visitor_v1_read", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=12s"], "namespace": "public", "volatility": "s"}]'::jsonb);
  END $visitor_manifest_body$;

  CREATE OR REPLACE FUNCTION card_app.ui2_readiness(p_context jsonb, p_input jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $visitor_readiness_body$
  DECLARE v_versions jsonb; v_public jsonb; v_private jsonb;
  BEGIN
   PERFORM card_app.identity_v1_service(p_context);
   PERFORM card_app.content_v1_shape(p_input,ARRAY[]::text[],ARRAY[]::text[]);
   SELECT jsonb_agg(version ORDER BY version) INTO v_versions FROM card_meta.schema_migrations;
   PERFORM card_app.cards_v1_check(v_versions='["20261130093226", "20261130113000", "20261130120000", "20261130121000", "20261130122000", "20261130123000", "20261130124000", "20261201090000", "20261201091000", "20261201093000", "20261201100000", "20261201100100", "20261201120000", "20261201123000", "20261201130000", "20261201133000", "20261201140000", "20261201143000", "20261201150000", "20261201153000", "20261211100000", "20261211101000", "20261211102000", "20261211103000", "20261211104000", "20261211110000", "20261211112000", "20261212010000", "20261212020000", "20261214010000", "20261214011000", "20261214012000", "20261215010000"]'::jsonb);
   PERFORM card_app.cards_v1_check((SELECT count(*)=30 AND bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r'));
   PERFORM card_app.cards_v1_check((SELECT count(*)=86 AND bool_and(NOT p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_'));
   -- Every application function remains invoker-only, service-only, with an explicit safe search path.
   PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname IN ('card_app','card_admin') OR n.nspname='public' AND p.proname ~ '^card_') AND
     (p.prosecdef OR NOT (p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']) OR
      EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND (a.grantee=0 OR pg_get_userbyid(a.grantee)<>'service_role' OR a.privilege_type<>'EXECUTE' OR a.is_grantable)) OR
      NOT EXISTS(SELECT 1 FROM aclexplode(p.proacl) a WHERE pg_get_userbyid(a.grantee)='service_role' AND a.privilege_type='EXECUTE' AND NOT a.is_grantable))));
   PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('card_app','card_admin','storage') AND p.polpermissive AND
     (0=ANY(p.polroles) OR EXISTS(SELECT 1 FROM pg_roles r WHERE r.oid=ANY(p.polroles) AND r.rolname IN ('anon','authenticated')))));
   PERFORM card_app.cards_v1_check(EXISTS(SELECT 1 FROM storage.buckets WHERE id='card-business-private' AND public=false));
   PERFORM card_app.cards_v1_check(NOT EXISTS (
    SELECT 1 FROM pg_catalog.unnest(ARRAY['card_app.merchant_mobile_credentials','card_app.merchant_mobile_sessions','card_app.mobile_featured_links']) t(name)
    WHERE NOT EXISTS (
     SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname||'.'||c.relname=t.name AND c.relkind='r'
      AND pg_catalog.has_table_privilege('service_role',c.oid,'SELECT')
      AND pg_catalog.has_table_privilege('service_role',c.oid,'INSERT')
      AND pg_catalog.has_table_privilege('service_role',c.oid,'UPDATE')
      AND pg_catalog.has_table_privilege('service_role',c.oid,'DELETE')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'SELECT')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'INSERT')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'UPDATE')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'DELETE')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'SELECT')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'INSERT')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'UPDATE')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'DELETE')
      AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.aclexplode(COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
       WHERE a.grantee<>c.relowner AND (a.grantee=0 OR pg_catalog.pg_get_userbyid(a.grantee)<>'service_role'
        OR a.privilege_type NOT IN ('SELECT','INSERT','UPDATE','DELETE') OR a.is_grantable)
      )
    )
   ));
   PERFORM card_app.cards_v1_check(NOT EXISTS (
    SELECT 1 FROM pg_catalog.unnest(ARRAY['card_app.visitor_card_settings','card_app.visitor_h5_leads','card_app.visitor_h5_unlocks']) t(name)
    WHERE NOT EXISTS (
     SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname||'.'||c.relname=t.name AND c.relkind='r'
      AND pg_catalog.has_table_privilege('service_role',c.oid,'SELECT')
      AND pg_catalog.has_table_privilege('service_role',c.oid,'INSERT')
      AND pg_catalog.has_table_privilege('service_role',c.oid,'UPDATE')
      AND pg_catalog.has_table_privilege('service_role',c.oid,'DELETE')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'SELECT')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'INSERT')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'UPDATE')
      AND NOT pg_catalog.has_table_privilege('anon',c.oid,'DELETE')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'SELECT')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'INSERT')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'UPDATE')
      AND NOT pg_catalog.has_table_privilege('authenticated',c.oid,'DELETE')
      AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.aclexplode(COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
       WHERE a.grantee<>c.relowner AND (a.grantee=0 OR pg_catalog.pg_get_userbyid(a.grantee)<>'service_role'
        OR a.privilege_type NOT IN ('SELECT','INSERT','UPDATE','DELETE') OR a.is_grantable)
      )
    )
   ));
   PERFORM card_app.cards_v1_check((
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(ct.relname,ci.relname) ORDER BY ct.relname,ci.relname)
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class ct ON ct.oid=i.indrelid
    JOIN pg_catalog.pg_namespace nt ON nt.oid=ct.relnamespace
    JOIN pg_catalog.pg_class ci ON ci.oid=i.indexrelid
    WHERE nt.nspname='card_app' AND ct.relname IN ('merchant_mobile_credentials','merchant_mobile_sessions','mobile_featured_links')
   )='[["merchant_mobile_credentials","merchant_mobile_credentials_phone_key"],["merchant_mobile_credentials","merchant_mobile_credentials_pkey"],["merchant_mobile_sessions","merchant_mobile_sessions_expiry_idx"],["merchant_mobile_sessions","merchant_mobile_sessions_merchant_idx"],["merchant_mobile_sessions","merchant_mobile_sessions_pkey"],["mobile_featured_links","mobile_featured_links_merchant_item_unique"],["mobile_featured_links","mobile_featured_links_pkey"]]'::jsonb);
   PERFORM card_app.cards_v1_check((
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(ct.relname,ci.relname) ORDER BY ct.relname,ci.relname)
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class ct ON ct.oid=i.indrelid
    JOIN pg_catalog.pg_namespace nt ON nt.oid=ct.relnamespace
    JOIN pg_catalog.pg_class ci ON ci.oid=i.indexrelid
    WHERE nt.nspname='card_app' AND (ct.relname IN ('visitor_card_settings','visitor_h5_leads','visitor_h5_unlocks')
      OR (ct.relname='notification_outbox' AND ci.relname='notification_outbox_visitor_lead_unique'))
   )='[["notification_outbox", "notification_outbox_visitor_lead_unique"], ["visitor_card_settings", "visitor_card_settings_pkey"], ["visitor_card_settings", "visitor_card_settings_slug_key"], ["visitor_h5_leads", "visitor_h5_leads_merchant"], ["visitor_h5_leads", "visitor_h5_leads_pkey"], ["visitor_h5_unlocks", "visitor_h5_unlocks_pkey"], ["visitor_h5_unlocks", "visitor_h5_unlocks_scope"]]'::jsonb);
   PERFORM card_app.cards_v1_check(NOT EXISTS (
    SELECT 1 FROM (VALUES
     ('card_app','catalog_products','mobile_featured_product_update','mobile_v1_product_featured_sync',17,
      'CREATE TRIGGER mobile_featured_product_update AFTER UPDATE OF name, description, archived, deleted_at, media_ids ON card_app.catalog_products FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_product_featured_sync()'),
     ('card_app','catalog_products','mobile_featured_product_delete','mobile_v1_product_featured_sync',9,
      'CREATE TRIGGER mobile_featured_product_delete AFTER DELETE ON card_app.catalog_products FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_product_featured_sync()'),
     ('card_app','merchants','mobile_merchant_status_revoke','mobile_v1_merchant_status',17,
      'CREATE TRIGGER mobile_merchant_status_revoke AFTER UPDATE OF enabled, expire_at ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_merchant_status()'),
     ('card_app','merchants','mobile_featured_home_cleanup','mobile_v1_home_featured_cleanup',17,
      'CREATE TRIGGER mobile_featured_home_cleanup AFTER UPDATE OF profile ON card_app.merchants FOR EACH ROW EXECUTE FUNCTION card_app.mobile_v1_home_featured_cleanup()')
    ) e(nspname,relname,tgname,proname,tgtype,definition)
    WHERE NOT EXISTS (
     SELECT 1 FROM pg_catalog.pg_trigger t
     JOIN pg_catalog.pg_class ct ON ct.oid=t.tgrelid
     JOIN pg_catalog.pg_namespace nt ON nt.oid=ct.relnamespace
     JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
     JOIN pg_catalog.pg_namespace pn ON pn.oid=p.pronamespace
     WHERE NOT t.tgisinternal AND nt.nspname=e.nspname AND ct.relname=e.relname AND t.tgname=e.tgname
      AND pn.nspname='card_app' AND p.proname=e.proname AND t.tgtype=e.tgtype
      AND pg_catalog.pg_get_triggerdef(t.oid)=e.definition
    )
   ));
   SELECT jsonb_agg(p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)) INTO v_public FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_';
   SELECT jsonb_agg(p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) INTO v_private FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin');
   PERFORM card_app.ui2_manifest_check(v_public,v_private);
   RETURN jsonb_build_object('ready',true,'migrations',v_versions,'rpcCount',86,'tableCount',30);
  END $visitor_readiness_body$;

  FOR r IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='card_app' AND p.proname IN (
      'engagement_v1_owner_scope','engagement_v1_task_scope','ui2_manifest_check','ui2_readiness',
      'visitor_v1_raise','visitor_v1_contact','visitor_v1_slug','visitor_v1_questionnaire','visitor_v1_answers',
      'visitor_v1_showcase','visitor_v1_showcase_tags','visitor_v1_ensure','visitor_v1_tags',
      'visitor_v1_visible_tags','visitor_v1_public_tags','visitor_v1_products','visitor_v1_home_media',
      'visitor_v1_visible_media','visitor_v1_unlocked','visitor_v1_card','visitor_v1_settings',
      'visitor_v1_settings_save','visitor_v1_questionnaire_save','visitor_v1_tag_save'))
      OR (n.nspname='public' AND p.proname IN ('card_visitor_v1_read','card_visitor_v1_command',
        'card_mobile_v1_read','card_mobile_v1_command'))
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',r.signature);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO service_role',r.signature);
  END LOOP;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261215010000','card_visitor_h5',2,30);
END
$card_visitor_h5$;
COMMIT;
