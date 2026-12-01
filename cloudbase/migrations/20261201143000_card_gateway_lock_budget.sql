-- Only the fixed 36 production-write signatures gain a finite lock budget.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201140000' AND name='card_gateway_write_budget')
    OR EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201143000' OR name='card_gateway_lock_budget') THEN RAISE EXCEPTION 'CARD_GATEWAY_LOCK_BUDGET_GUARD'; END IF;
END $guard$;
ALTER FUNCTION public.card_cards_v2_abort(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_cards_v2_commit(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_cards_v2_prepare(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_cards_v2_template_write(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_cards_v3_prepare(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_company_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_contact_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_product_archive(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_product_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_profile_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_questionnaire_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_term_delete(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_content_v1_term_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_engagement_v1_contact_submit(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_engagement_v1_notification_claim(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_engagement_v1_notification_enqueue(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_engagement_v1_notification_finish(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_engagement_v1_notification_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_engagement_v1_visitor_create(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_admin_credentials_configure(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_admin_session_create(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_admin_session_revoke(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_invite_issue(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_invite_redeem(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_merchant_configure(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_merchant_create(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_merchant_set_enabled(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_owner_session_create(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_owner_session_revoke(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_owner_sessions_revoke(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_identity_v1_platform_contact_save(jsonb,jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_media_v2_commit(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_media_v2_gc_claim(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_media_v2_gc_finish(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_media_v2_stage(jsonb,jsonb) SET lock_timeout='30s';
ALTER FUNCTION public.card_runtime_v1_sweep(jsonb,jsonb) SET lock_timeout='30s';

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
    PERFORM card_app.cards_v1_check(v_versions='["20261130093226","20261130113000","20261130120000","20261130121000","20261130122000","20261130123000","20261130124000","20261201090000","20261201091000","20261201093000","20261201100000","20261201100100","20261201120000","20261201123000","20261201130000","20261201133000","20261201140000","20261201143000"]'::jsonb
      AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r')=21
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_')=78
      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin'))=111);
    PERFORM card_app.cards_v1_check((SELECT count(*)=15 AND pg_catalog.bool_and(p.prosecdef=false AND p.proconfig=CASE WHEN p.proname='card_cards_v2_commit' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=45s','default_toast_compression=pglz','lock_timeout=30s'] WHEN p.proname='card_cards_v3_prepare' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s','lock_timeout=30s'] WHEN p.proname='card_runtime_v2_query' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=12s'] WHEN p.proname='card_runtime_v1_query' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan'] WHEN p.proname IN ('card_cards_v2_abort','card_cards_v2_prepare','card_cards_v2_template_write','card_media_v2_commit','card_media_v2_gc_claim','card_media_v2_gc_finish','card_media_v2_stage','card_runtime_v1_sweep') THEN ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s'] ELSE ARRAY['search_path=pg_catalog, pg_temp'] END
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
    PERFORM card_app.cards_v1_check((SELECT count(*)=36 AND pg_catalog.bool_and(p.proconfig=e.config AND p.prosecdef=false AND p.provolatile='v'
      AND pg_catalog.pg_get_function_identity_arguments(p.oid)=e.args
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND (a.grantee=0 OR pg_catalog.pg_get_userbyid(a.grantee)<>'service_role' OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
      AND EXISTS(SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE pg_catalog.pg_get_userbyid(a.grantee)='service_role' AND a.privilege_type='EXECUTE' AND NOT a.is_grantable))
      FROM (VALUES ('card_cards_v2_abort','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_cards_v2_commit','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=45s','default_toast_compression=pglz','lock_timeout=30s']::text[]),
        ('card_cards_v2_prepare','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_cards_v2_template_write','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_cards_v3_prepare','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_company_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_contact_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_product_archive','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_product_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_profile_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_questionnaire_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_term_delete','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_content_v1_term_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_engagement_v1_contact_submit','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_engagement_v1_notification_claim','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_engagement_v1_notification_enqueue','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_engagement_v1_notification_finish','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_engagement_v1_notification_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_engagement_v1_visitor_create','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_admin_credentials_configure','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_admin_session_create','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_admin_session_revoke','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_invite_issue','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_invite_redeem','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_merchant_configure','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_merchant_create','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_merchant_set_enabled','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_owner_session_create','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_owner_session_revoke','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_owner_sessions_revoke','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_identity_v1_platform_contact_save','p_context jsonb, p_args jsonb, p_request jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_media_v2_commit','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_media_v2_gc_claim','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_media_v2_gc_finish','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_media_v2_stage','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[]),
        ('card_runtime_v1_sweep','p_context jsonb, p_args jsonb',ARRAY['search_path=pg_catalog, pg_temp','statement_timeout=35s','lock_timeout=30s']::text[])) e(name,args,config)
      JOIN pg_catalog.pg_proc p ON p.proname=e.name JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'));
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
REVOKE ALL ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_runtime_v1_query(jsonb,jsonb) TO service_role;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261201143000','card_gateway_lock_budget',1,21);
COMMIT;
