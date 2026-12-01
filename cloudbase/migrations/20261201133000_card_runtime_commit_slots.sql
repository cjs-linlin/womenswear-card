-- Preserve inline storage, full original CHECKs and global-before-unique ordering.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201130000' AND name='card_runtime_read_budget')
    OR EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201133000' OR name='card_runtime_commit_slots')
    OR pg_catalog.to_regprocedure('card_app.cards_v5_revision_slots(text,text,text,text,text,jsonb,jsonb)') IS NOT NULL THEN RAISE EXCEPTION 'CARD_RUNTIME_COMMIT_SLOTS_GUARD'; END IF;
END $guard$;
-- Internal precondition: only commit supplies slots from its single canonical parse.
-- This helper is never a public RPC or a generic proof for independently supplied slots.
CREATE FUNCTION card_app.cards_v5_revision_slots(p_merchant_id text,p_template_id text,p_revision_id text,p_canonical_text text,p_fingerprint text,p_snapshot jsonb,p_private jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan AS $$
DECLARE v_existing record; v_id text;
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  SELECT id,snapshot,private_snapshot INTO v_existing FROM card_app.card_publications WHERE template_id=p_template_id AND fingerprint=p_fingerprint;
  IF FOUND THEN
    IF v_existing.snapshot IS DISTINCT FROM p_snapshot OR
      pg_catalog.jsonb_build_array(v_existing.private_snapshot->'contact',v_existing.private_snapshot->'questions',v_existing.private_snapshot->'cardName') IS DISTINCT FROM
      pg_catalog.jsonb_build_array(p_private->'contact',p_private->'questions',p_private->'cardName') THEN
      PERFORM card_app.raise_business_error('card_revision_conflict','default');
    END IF;
    RETURN v_existing.id;
  END IF;
  SELECT p.id INTO v_id FROM card_app.card_publications p LEFT JOIN card_app.shared_cards s ON s.revision_id=p.id AND s.active
    WHERE p.template_id=p_template_id AND p.fingerprint NOT LIKE 'v2:%' AND p.canonical_fingerprint=p_fingerprint
      AND p.snapshot IS NOT DISTINCT FROM p_snapshot
      AND pg_catalog.jsonb_build_array(p.private_snapshot->'contact',p.private_snapshot->'questions',p.private_snapshot->'cardName') IS NOT DISTINCT FROM
        pg_catalog.jsonb_build_array(p_private->'contact',p_private->'questions',p_private->'cardName')
    ORDER BY s.card IS NULL,s.created_at,s.card COLLATE "C",p.id COLLATE "C" LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
    VALUES(p_revision_id,p_merchant_id,p_template_id,p_fingerprint,p_snapshot,
      pg_catalog.jsonb_build_object('contact',p_private->'contact','questions',p_private->'questions','cardName',p_private->'cardName'),p_canonical_text,p_fingerprint);
  RETURN p_revision_id;
END $$;

CREATE OR REPLACE FUNCTION public.card_cards_v2_commit(p_context jsonb,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp SET plan_cache_mode=force_generic_plan SET statement_timeout='35s' SET default_toast_compression=pglz AS $$
DECLARE v_scope text; v_row card_app.operation_requests%ROWTYPE; v_now timestamp with time zone; v_intent jsonb; v_t card_app.card_templates%ROWTYPE;
  v_snapshot jsonb; v_private jsonb; v_title jsonb; v_identity jsonb; v_data bigint; v_version bigint; v_error_code text; v_error_message text; v_canonical text; v_fingerprint text; v_revision text; v_card text; v_result jsonb; v_updated bigint;
BEGIN
  PERFORM card_app.assert_service_role();
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_settings WHERE name='default_toast_compression' AND 'lz4'=ANY(enumvals)) THEN
    PERFORM pg_catalog.set_config('default_toast_compression','lz4',true);
  END IF;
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
    v_title:=v_identity#>'{0,company,name}';
    v_snapshot:=v_identity->0;
    v_private:=pg_catalog.jsonb_build_object('contact',v_identity->1,'questions',v_identity->2,'cardName',v_identity->3);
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
    v_revision:=card_app.cards_v5_revision_slots(p_args->>'merchantId',v_t.id,v_intent->>'revisionId',v_canonical,v_fingerprint,v_snapshot,v_private);
    IF p_args->>'operation'='publish' THEN
      SELECT card INTO v_card FROM card_app.shared_cards WHERE template_id=v_t.id AND revision_id=v_revision AND active ORDER BY created_at,card COLLATE "C" LIMIT 1;
      IF v_card IS NULL THEN
        v_card:=v_intent->>'card';
        INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES(v_card,p_args->>'merchantId',v_t.id,v_revision,v_now);
      END IF;
      v_result:=pg_catalog.jsonb_build_object('card',v_card,'revision',v_revision,'path','/pages/card/index?card='||v_card,'title',v_title);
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
    PERFORM card_app.cards_v1_check(v_versions='["20261130093226","20261130113000","20261130120000","20261130121000","20261130122000","20261130123000","20261130124000","20261201090000","20261201091000","20261201093000","20261201100000","20261201100100","20261201120000","20261201123000","20261201130000","20261201133000"]'::jsonb
      AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r')=21
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_')=78
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin'))=111);
    PERFORM card_app.cards_v1_check((SELECT count(*)=15 AND pg_catalog.bool_and(p.prosecdef=false AND p.proconfig=CASE WHEN p.proname='card_cards_v2_commit' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s','default_toast_compression=pglz'] WHEN p.proname='card_cards_v3_prepare' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s'] WHEN p.proname='card_runtime_v2_query' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=12s'] WHEN p.proname='card_runtime_v1_query' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan'] ELSE ARRAY['search_path=pg_catalog, pg_temp'] END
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
REVOKE ALL ON FUNCTION card_app.cards_v5_revision_slots(text,text,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.cards_v5_revision_slots(text,text,text,text,text,jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_cards_v2_commit(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cards_v2_commit(jsonb,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) TO service_role;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261201133000','card_runtime_commit_slots',1,21);
COMMIT;
