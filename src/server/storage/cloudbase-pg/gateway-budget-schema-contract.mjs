import {createHash} from 'node:crypto';
import {canonicalJson} from '../domain/cards.mjs';
import {normalizeFoundationCatalog} from './schema-contract.mjs';
export const RUNTIME_GATEWAY_BUDGET_VERSION='20261201140000';
export const RUNTIME_GATEWAY_BUDGET_NAME='card_gateway_write_budget';
export const GATEWAY_WRITE_CONTRACT=Object.freeze([
  {
    "schema": "public",
    "name": "card_cards_v2_abort",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "6328276ef3cf28dcac6be32b073c24338fa85ffeebc0a84030c388a9a62c4c9f"
  },
  {
    "schema": "public",
    "name": "card_cards_v2_commit",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp",
      "plan_cache_mode=force_generic_plan",
      "statement_timeout=35s",
      "default_toast_compression=pglz"
    ],
    "timeout": "45s",
    "bodySha256": "12f00120076aa03b4dfa3a4ff9a94487844f79578e6735842f49cacd1235b818"
  },
  {
    "schema": "public",
    "name": "card_cards_v2_prepare",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "b11ac7476d63425685b2cd3df076a0f8425e29273e2348b03dbbf3fb7b9717ca"
  },
  {
    "schema": "public",
    "name": "card_cards_v2_template_write",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "1163f2f5ac01be2a1480a232645c7e8c1cc16942757cf6ad6c93bcfef3154b87"
  },
  {
    "schema": "public",
    "name": "card_cards_v3_prepare",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp",
      "plan_cache_mode=force_generic_plan",
      "statement_timeout=35s"
    ],
    "timeout": "35s",
    "bodySha256": "71e64e188c2810e9169bdfcdfdbea0a5891a02ca97d23d9875154e86fbc71300"
  },
  {
    "schema": "public",
    "name": "card_content_v1_company_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "90b57839ac25170938c56f0e6a0160ad60f69f19aa8b07673b6b8444a8253316"
  },
  {
    "schema": "public",
    "name": "card_content_v1_contact_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "c23cbc5e0e0fe7065cd5c6af0214580aa75ce261d531d4c7be734e564d8bd976"
  },
  {
    "schema": "public",
    "name": "card_content_v1_product_archive",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "cb3b96092ce5d6229ceaec36627be1bda5d2964aa206246765656b5fc12ad20a"
  },
  {
    "schema": "public",
    "name": "card_content_v1_product_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "a2b56a207a65eca42ac20ff3a1ef8c40ab73d2c6a0402382a5702a24cb217edf"
  },
  {
    "schema": "public",
    "name": "card_content_v1_profile_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "debdd67dcb25e1f9e4776f8f2246d60faf1e3b65ba35ecb1744c7f54dde87164"
  },
  {
    "schema": "public",
    "name": "card_content_v1_questionnaire_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "7c0ad45a5f3a5d3c16aaf871c4540ef8eb02c08381b154e55b95eedb1d5454fe"
  },
  {
    "schema": "public",
    "name": "card_content_v1_term_delete",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "e5ecaf6b13467418447b49035f90d2b70c49cd2ebf320ab57e6b7350dc6ad67c"
  },
  {
    "schema": "public",
    "name": "card_content_v1_term_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "ec7bfd2a663f4250df5ac6997f8e37a8131bbb1f9866f661a230a271943b163e"
  },
  {
    "schema": "public",
    "name": "card_engagement_v1_contact_submit",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "9fb035fa3b3218d073b9652da3857f745ade59a945cfe4e7a9193d6a6a6542f6"
  },
  {
    "schema": "public",
    "name": "card_engagement_v1_notification_claim",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "b2d096433c56d486dcc4a260ff614e9848a836e81afbcba9e4a318dcd020debf"
  },
  {
    "schema": "public",
    "name": "card_engagement_v1_notification_enqueue",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "ccc2af49172e0efc45190022900f0aa07930c32fc7b07c296700a24b386fa8c4"
  },
  {
    "schema": "public",
    "name": "card_engagement_v1_notification_finish",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "9f86fdefcb65d467371dcade93c5ae86b7edeaed49a5c5a102c17a37887aab66"
  },
  {
    "schema": "public",
    "name": "card_engagement_v1_notification_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "3a56d76b007ed0d629b2c0ba65449f414aded51c05e850f70e37e2ace8164677"
  },
  {
    "schema": "public",
    "name": "card_engagement_v1_visitor_create",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "d92b5b8962f61e0c5010a4f46d9900bfb6800fc164ad8efff14e7fd35e604386"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_admin_credentials_configure",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "4d7bee8060af2fca77faa331d588ef95172b37e9533dd7326ed995cf70e3ffdf"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_admin_session_create",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "c2bac98178ef79c69fdbe6058d90dca77b6956e672ada2c98a114443c80b3f0f"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_admin_session_revoke",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "41a29f71ac38d25395f2eaf9f7a33bebb0beb65471d69f33de5ebc9aa0e82e70"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_invite_issue",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "f87286611884f59cb155b9fb8e25d7b25fd5e2efb28d76fc5f8371c2cacb3c62"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_invite_redeem",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "7bdc0e9fa8be95718aa69bd5158e5a5f238c34066228662025848010833f2035"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_merchant_configure",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "6a667d82ee512e8b4dea7e24a38e489039f43ce4e05077a17ee8c2bd5076b078"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_merchant_create",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "8611361bcd48ce4f1c73a5d7c5f1c51298a107ab642bbda568124cac729c8fa7"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_merchant_set_enabled",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "8e469348df7c8c05e971fa753673bbb2dd7e90cce3d3c2636cc01fb65b213997"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_owner_session_create",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "5df127eff5f06d2c90c9e1382ee8ef293ef656d5f3d242cec82be40f73948715"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_owner_session_revoke",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "575770e2d1a06be31627c5596905eb306b69a18a6ba258b7bf02a07635a9a841"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_owner_sessions_revoke",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "bc67a23ddc7f5bef7d7e3221313945dabaf073ffd4fcc1801378e27eea9eab36"
  },
  {
    "schema": "public",
    "name": "card_identity_v1_platform_contact_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "dd6ba225d708f7e724c35ae3ff4412bc82564631f54700828c682a418374688f"
  },
  {
    "schema": "public",
    "name": "card_media_v2_commit",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "106cfe23dce30fff7db54849e975af203a31590e7b38b975ea48ae1cc8b2e0e2"
  },
  {
    "schema": "public",
    "name": "card_media_v2_gc_claim",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "1bb0c0a89fefc336fe1d6a422b025aa9c5437686d28b1814d34c36a4b8d19f43"
  },
  {
    "schema": "public",
    "name": "card_media_v2_gc_finish",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "af7392450f6aeb87d6b50b45d3afceec23accc030488f7d9beabf52be511c7e8"
  },
  {
    "schema": "public",
    "name": "card_media_v2_stage",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "3f7e654bba57a0c60d1896e459350412ccb13484f6e98d4455893d57c3bb3db8"
  },
  {
    "schema": "public",
    "name": "card_runtime_v1_sweep",
    "arguments": "p_context jsonb, p_args jsonb",
    "previousConfig": [
      "search_path=pg_catalog, pg_temp"
    ],
    "timeout": "35s",
    "bodySha256": "104f73d9f8c91fb0581c62ada580f28b13076dcd3cfcc9256944683ee0d84dd6"
  }
].map(value=>Object.freeze({...value,previousConfig:Object.freeze(value.previousConfig)}))); // GATEWAY_WRITES
export const GATEWAY_BASE_READINESS_DEFINITION="CREATE OR REPLACE FUNCTION public.card_runtime_v1_query(p_context jsonb, p_args jsonb)\n RETURNS jsonb\n LANGUAGE plpgsql\n STABLE\n SET search_path TO 'pg_catalog', 'pg_temp'\n SET plan_cache_mode TO 'force_generic_plan'\nAS $function$\nDECLARE v_dataset text; v_selector jsonb; v_version jsonb; v_template jsonb; v_snapshot jsonb; v_manifest jsonb;\n  v_merchant card_app.merchants%ROWTYPE; v_t card_app.card_templates%ROWTYPE; v_share card_app.shared_cards%ROWTYPE;\n  v_pub card_app.card_publications%ROWTYPE; v_count bigint; v_section text; v_row record; v_items jsonb:='[]'::jsonb; v_batches text[]:='{}'::text[]; v_batch text:=''; v_batch_count integer:=0; v_item_count integer:=0; v_text text; v_row_bytes bigint; v_meta_bytes bigint;\n  v_key jsonb; v_item jsonb; v_cursor refcursor; v_after jsonb:='null'::jsonb; v_done boolean:=true; v_bytes bigint:=0; v_result jsonb; v_versions jsonb;\nBEGIN\n  PERFORM card_app.assert_service_role();\n  PERFORM card_app.identity_v1_context(p_context);\n  PERFORM card_app.content_v1_shape(p_args,ARRAY['dataset','selector','version','after'],ARRAY['dataset','selector','version','after']);\n  v_dataset:=p_args->>'dataset'; v_selector:=p_args->'selector';\n  PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(p_args->'dataset')='string' AND pg_catalog.jsonb_typeof(v_selector)='object'\n    AND (p_args->'version'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'version')='object')\n    AND (p_args->'after'='null'::jsonb OR pg_catalog.jsonb_typeof(p_args->'after')='array')\n    AND (p_args->'version'<>'null'::jsonb OR p_args->'after'='null'::jsonb));\n  IF v_dataset='readiness' THEN\n    PERFORM card_app.identity_v1_service(p_context);\n    PERFORM card_app.content_v1_shape(v_selector,ARRAY[]::text[],ARRAY[]::text[]);\n    PERFORM card_app.cards_v1_check(p_args->'version'='null'::jsonb AND p_args->'after'='null'::jsonb);\n    SELECT pg_catalog.jsonb_agg(version ORDER BY version) INTO v_versions FROM card_meta.schema_migrations;\n    PERFORM card_app.cards_v1_check(v_versions='[\"20261130093226\",\"20261130113000\",\"20261130120000\",\"20261130121000\",\"20261130122000\",\"20261130123000\",\"20261130124000\",\"20261201090000\",\"20261201091000\",\"20261201093000\",\"20261201100000\",\"20261201100100\",\"20261201120000\",\"20261201123000\",\"20261201130000\",\"20261201133000\"]'::jsonb\n      AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r')=21\n      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^card_')=78\n      AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('card_app','card_admin'))=111);\n    PERFORM card_app.cards_v1_check((SELECT count(*)=15 AND pg_catalog.bool_and(p.prosecdef=false AND p.proconfig=CASE WHEN p.proname='card_cards_v2_commit' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s','default_toast_compression=pglz'] WHEN p.proname='card_cards_v3_prepare' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=35s'] WHEN p.proname='card_runtime_v2_query' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan','statement_timeout=12s'] WHEN p.proname='card_runtime_v1_query' THEN ARRAY['search_path=pg_catalog, pg_temp','plan_cache_mode=force_generic_plan'] ELSE ARRAY['search_path=pg_catalog, pg_temp'] END\n      AND pg_catalog.pg_get_function_identity_arguments(p.oid)=CASE WHEN p.proname='card_cards_v2_template_write' THEN 'p_context jsonb, p_args jsonb, p_request jsonb' ELSE 'p_context jsonb, p_args jsonb' END\n      AND NOT EXISTS(SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a\n        WHERE a.grantee<>p.proowner AND (a.grantee=0 OR pg_catalog.pg_get_userbyid(a.grantee)<>'service_role' OR a.privilege_type<>'EXECUTE' OR a.is_grantable))\n      AND EXISTS(SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE pg_catalog.pg_get_userbyid(a.grantee)='service_role' AND a.privilege_type='EXECUTE' AND NOT a.is_grantable))\n      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY(ARRAY[\n        'card_runtime_v1_query','card_runtime_v2_query','card_cards_v3_prepare','card_runtime_v1_sweep','card_cards_v2_prepare','card_cards_v2_commit','card_cards_v2_recover','card_cards_v2_abort','card_cards_v2_template_write',\n        'card_media_v2_stage','card_media_v2_commit','card_media_v2_reconcile','card_media_v2_gc_page','card_media_v2_gc_claim','card_media_v2_gc_finish'])));\n    PERFORM card_app.cards_v1_check((SELECT count(*)=2 AND pg_catalog.bool_and(c.relrowsecurity) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace\n      WHERE n.nspname='storage' AND c.relname IN ('objects','buckets')));\n    -- No low-role permissive access is accepted by this conservative first runtime.\n    PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid\n      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='storage' AND c.relname IN ('objects','buckets') AND p.polpermissive\n        AND (0=ANY(p.polroles) OR EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.oid=ANY(p.polroles) AND r.rolname IN ('anon','authenticated')))));\n    IF pg_catalog.to_regclass('storage.buckets') IS NULL THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;\n    PERFORM card_app.cards_v1_check(EXISTS(SELECT 1 FROM storage.buckets WHERE id='card-business-private' AND public=false));\n    v_version:='{\"kind\":\"readiness\"}'::jsonb;\n    v_manifest:=pg_catalog.jsonb_build_object('ready',true,'migrations',v_versions,'rpcCount',78);\n  ELSIF v_dataset='media_inspect' THEN\n    PERFORM card_app.identity_v1_service(p_context);\n    PERFORM card_app.cards_v1_check(p_args->'version'='null'::jsonb AND p_args->'after'='null'::jsonb);\n    v_manifest:=card_app.media_v2_inspect(p_context,v_selector);\n    v_version:='{\"kind\":\"media_inspect\"}'::jsonb;\n  ELSIF v_dataset LIKE 'owner_%' THEN\n    PERFORM card_app.content_v1_shape(v_selector,ARRAY['merchantId','mode','templateId','draft'],ARRAY['merchantId','mode','templateId','draft']);\n    PERFORM card_app.cards_v1_owner(p_context,v_selector->>'merchantId');\n    PERFORM card_app.cards_v1_check(v_selector->>'mode' IN ('list','get','preview','publish','sync') AND v_dataset IN\n      ('owner_templates','owner_manifest','owner_groups','owner_group_products','owner_profile_items','owner_profile_assets','owner_categories','owner_products','owner_tags'));\n    SELECT * INTO v_merchant FROM card_app.merchants WHERE id=v_selector->>'merchantId';\n    IF v_selector->>'mode'='list' THEN\n      PERFORM card_app.cards_v1_check(v_dataset='owner_templates' AND v_selector->'templateId'='null'::jsonb AND v_selector->'draft'='null'::jsonb);\n      v_version:=pg_catalog.jsonb_build_object('kind','owner','merchantId',v_merchant.id,'dataVersion',v_merchant.data_version,\n        'templateId',NULL,'templateVersion',NULL,'visibility',pg_catalog.pg_current_snapshot()::text);\n    ELSE\n      PERFORM card_app.cards_v1_check(v_dataset<>'owner_templates');\n      IF v_selector->>'mode'='preview' THEN\n        PERFORM card_app.cards_v1_check(v_selector->'templateId'='null'::jsonb);\n        PERFORM card_app.cards_v1_template(v_selector->'draft',true);\n        v_template:=v_selector->'draft'; v_t.id:=''; v_t.version:=0; v_count:=0;\n      ELSE\n        PERFORM card_app.cards_v1_check(pg_catalog.jsonb_typeof(v_selector->'templateId')='string' AND v_selector->'draft'='null'::jsonb);\n        SELECT * INTO v_t FROM card_app.card_templates WHERE merchant_id=v_merchant.id AND id=v_selector->>'templateId';\n        IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default'); END IF;\n        v_template:=v_t.selection||pg_catalog.jsonb_build_object('name',v_t.name);\n        SELECT count(*) INTO v_count FROM card_app.shared_cards WHERE template_id=v_t.id AND active;\n      END IF;\n      v_version:=pg_catalog.jsonb_build_object('kind','owner','merchantId',v_merchant.id,'dataVersion',v_merchant.data_version,\n        'templateId',v_selector->'templateId','templateVersion',v_t.version);\n      IF v_dataset='owner_manifest' THEN\n        v_manifest:=pg_catalog.jsonb_build_object('id',v_t.id,'name',v_template->'name','sections',v_template->'sections',\n          'templateVersion',v_t.version,'dataVersion',v_merchant.data_version,'sentCount',v_count,\n          'merchant',pg_catalog.jsonb_build_object('id',v_merchant.id,'sceneType',v_merchant.scene_type,'uiConfig',card_app.content_v1_ui(v_merchant.scene_type,v_merchant.ui_config),'dataVersion',v_merchant.data_version),\n          'profileRoot',CASE WHEN v_selector->>'mode'='sync' AND v_count=0 THEN NULL ELSE card_app.runtime_v1_profile_root(v_merchant.id) END,\n          'contact',CASE WHEN v_selector->>'mode'='sync' AND v_count=0 THEN NULL ELSE card_app.content_v1_contact(v_merchant.id)-'assets' END,\n          'questions',CASE WHEN v_selector->>'mode'='sync' AND v_count=0 THEN NULL ELSE card_app.content_v1_questionnaire(v_merchant.id)->'questions' END);\n      END IF;\n    END IF;\n  ELSIF v_dataset LIKE 'public_%' THEN\n    PERFORM card_app.content_v1_shape(v_selector,ARRAY['card','version','kind','id','section'],ARRAY['card','version','kind','id','section']);\n    PERFORM card_app.cards_v1_check(v_dataset IN ('public_manifest','public_section_items','public_products','public_assets')\n      AND pg_catalog.jsonb_typeof(v_selector->'card')='string' AND (v_selector->'version'='null'::jsonb OR pg_catalog.jsonb_typeof(v_selector->'version')='string')\n      AND CASE v_selector->>'kind' WHEN 'card' THEN v_selector->'id'='null'::jsonb AND v_selector->'section'='null'::jsonb\n        WHEN 'product' THEN v_dataset='public_manifest' AND pg_catalog.jsonb_typeof(v_selector->'id')='string' AND v_selector->'section'='null'::jsonb\n        WHEN 'section' THEN v_dataset='public_manifest' AND pg_catalog.jsonb_typeof(v_selector->'id')='string' AND v_selector->>'section' IN ('services','series','cases','qualifications') ELSE false END);\n    SELECT * INTO v_share FROM card_app.shared_cards WHERE card=v_selector->>'card' AND active;\n    IF NOT FOUND OR v_selector->'version'<>'null'::jsonb AND v_share.revision_id IS DISTINCT FROM v_selector->>'version'\n      OR p_args->'version'<>'null'::jsonb AND v_share.revision_id IS DISTINCT FROM p_args->'version'->>'revision' THEN\n      PERFORM card_app.raise_business_error('card_not_found','card_inactive');\n    END IF;\n    SELECT * INTO v_pub FROM card_app.card_publications WHERE id=v_share.revision_id AND merchant_id=v_share.merchant_id AND template_id=v_share.template_id;\n    IF NOT FOUND THEN PERFORM card_app.raise_business_error('card_not_found','card_inactive'); END IF;\n    v_snapshot:=v_pub.snapshot;\n    v_version:=pg_catalog.jsonb_build_object('kind','public','card',v_share.card,'revision',v_share.revision_id);\n    IF v_dataset='public_manifest' THEN\n      IF v_selector->>'kind'='card' THEN\n        v_manifest:=v_snapshot-'products'-'assets';\n        FOREACH v_section IN ARRAY ARRAY['services','series','cases','qualifications'] LOOP\n          v_manifest:=pg_catalog.jsonb_set(v_manifest,ARRAY['company',v_section,'items'],'[]'::jsonb);\n        END LOOP;\n        IF v_snapshot->'uiConfig'->'contact'->>'questionnaireMode'<>'required' THEN\n          v_manifest:=v_manifest||pg_catalog.jsonb_build_object('contact',v_pub.private_snapshot->'contact'||pg_catalog.jsonb_build_object('maskedPhone',card_app.cards_v1_mask(v_pub.private_snapshot->'contact'->>'phone'),'locked',false));\n        END IF;\n        v_manifest:=v_manifest||pg_catalog.jsonb_build_object('card',v_share.card,'revision',v_share.revision_id);\n      ELSIF v_selector->>'kind'='product' THEN\n        SELECT value INTO v_manifest FROM pg_catalog.jsonb_array_elements(v_snapshot->'products') WHERE value->>'id'=v_selector->>'id';\n        IF v_manifest IS NULL THEN PERFORM card_app.raise_business_error('product_not_found','card_product_missing'); END IF;\n      ELSE\n        SELECT value INTO v_manifest FROM pg_catalog.jsonb_array_elements(v_snapshot->'company'->(v_selector->>'section')->'items') WHERE value->>'id'=v_selector->>'id';\n        IF v_manifest IS NULL THEN PERFORM card_app.raise_business_error('company_item_not_found','default'); END IF;\n      END IF;\n    END IF;\n  ELSIF v_dataset LIKE 'content_%' THEN\n    PERFORM card_app.content_v1_shape(v_selector,ARRAY['merchantId','operation','args'],ARRAY['merchantId','operation','args']);\n    PERFORM card_app.content_v1_owner(p_context,v_selector->>'merchantId');\n    PERFORM card_app.cards_v1_check(v_dataset=CASE v_selector->>'operation' WHEN 'terms_list' THEN 'content_terms' WHEN 'product_ids' THEN 'content_product_ids'\n      WHEN 'selected_products' THEN 'content_selected_products' WHEN 'category_counts' THEN 'content_category_counts' END);\n    SELECT * INTO v_merchant FROM card_app.merchants WHERE id=v_selector->>'merchantId';\n    v_version:=pg_catalog.jsonb_build_object('kind','content','merchantId',v_merchant.id,'dataVersion',v_merchant.data_version);\n  ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');\n  END IF;\n  IF p_args->'version'<>'null'::jsonb AND p_args->'version' IS DISTINCT FROM v_version THEN\n    PERFORM card_app.runtime_v1_raise_error('runtime_page_changed');\n  END IF;\n  IF p_args->'after'<>'null'::jsonb THEN\n    IF v_dataset IN ('owner_templates','content_selected_products','content_product_ids') THEN\n      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=2 AND pg_catalog.jsonb_typeof(p_args->'after'->0)='string'\n        AND (p_args->'after'->>0) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$'\n        AND pg_catalog.jsonb_typeof(p_args->'after'->1)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>1) BETWEEN 1 AND 128);\n    ELSIF v_dataset='owner_products' THEN\n      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=3 AND pg_catalog.jsonb_typeof(p_args->'after'->0)='number'\n        AND (p_args->'after'->>0)::numeric BETWEEN 1 AND 9007199254740991 AND (p_args->'after'->>0)::numeric=pg_catalog.trunc((p_args->'after'->>0)::numeric)\n        AND pg_catalog.jsonb_typeof(p_args->'after'->1)='string' AND (p_args->'after'->>1) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$'\n        AND pg_catalog.jsonb_typeof(p_args->'after'->2)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>2) BETWEEN 1 AND 128);\n    ELSIF v_dataset IN ('owner_categories','owner_tags','content_terms','content_category_counts') THEN\n      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=2\n        AND (pg_catalog.jsonb_typeof(p_args->'after'->0)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>0)<=40 OR v_dataset='owner_categories' AND p_args->'after'->0='null'::jsonb)\n        AND pg_catalog.jsonb_typeof(p_args->'after'->1)='string' AND card_app.identity_v1_utf16_length(p_args->'after'->>1)<=128);\n    ELSE\n      PERFORM card_app.cards_v1_check(pg_catalog.jsonb_array_length(p_args->'after')=CASE WHEN v_dataset IN ('owner_group_products','owner_profile_items','public_section_items') THEN 2 ELSE 1 END\n        AND NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(p_args->'after') x(value) WHERE pg_catalog.jsonb_typeof(value)<>'number'\n          OR (value#>>'{}')::numeric NOT BETWEEN 1 AND 9007199254740991 OR (value#>>'{}')::numeric<>pg_catalog.trunc((value#>>'{}')::numeric)));\n    END IF;\n  END IF;\n  IF v_manifest IS NOT NULL THEN\n    PERFORM card_app.cards_v1_check(p_args->'after'='null'::jsonb OR p_args->'after'='[1]'::jsonb);\n    IF p_args->'after'='null'::jsonb THEN v_items:=pg_catalog.jsonb_build_array(v_manifest); END IF;\n  ELSE\n    v_meta_bytes:=pg_catalog.octet_length(pg_catalog.jsonb_build_object('v',1,'dataset',v_dataset,'version',v_version,'items','[]'::jsonb,'after','null'::jsonb,'done',false)::text)-4;\n    v_cursor:=card_app.runtime_v1_rows(v_dataset,v_selector,v_template,v_snapshot,p_args->'after');\n    LOOP\n      FETCH v_cursor INTO v_key,v_item;\n      EXIT WHEN NOT FOUND;\n      v_text:=v_item::text;\n      v_row_bytes:=pg_catalog.octet_length(v_text);\n      IF v_item_count>=16384 OR v_meta_bytes+pg_catalog.octet_length(v_key::text)+v_bytes+v_row_bytes+(CASE WHEN v_item_count>0 THEN 2 ELSE 0 END)>4194240 THEN\n        v_done:=false; EXIT;\n      END IF;\n      v_batch:=CASE WHEN v_batch_count=0 THEN v_text ELSE v_batch||', '||v_text END;\n      v_batch_count:=v_batch_count+1;\n      IF v_batch_count=32 THEN v_batches:=pg_catalog.array_append(v_batches,v_batch); v_batch:=''; v_batch_count:=0; END IF;\n      v_bytes:=v_bytes+v_row_bytes+(CASE WHEN v_item_count>0 THEN 2 ELSE 0 END);\n      v_item_count:=v_item_count+1; v_after:=v_key;\n      IF v_item_count=16384 THEN v_done:=false; EXIT; END IF;\n    END LOOP;\n    CLOSE v_cursor;\n    IF v_batch_count>0 THEN v_batches:=pg_catalog.array_append(v_batches,v_batch); END IF;\n    v_items:=('['||COALESCE(pg_catalog.array_to_string(v_batches,', '),'')||']')::jsonb;\n    PERFORM card_app.cards_v1_check(v_done OR v_item_count>0);\n  END IF;\n  v_result:=pg_catalog.jsonb_build_object('v',1,'dataset',v_dataset,'version',v_version,'items',v_items,\n    'after',CASE WHEN v_done THEN 'null'::jsonb ELSE v_after END,'done',v_done);\n  PERFORM card_app.cards_v1_check(pg_catalog.octet_length(v_result::text)<=4194304);\n  RETURN v_result;\nEND $function$\n"; // GATEWAY_BASE_READINESS
export const GATEWAY_READINESS_DEFINITION_HASH='34d4af687c2dc86b3bd3a243c4fa5e84d0835d8505ce65a179b9d3ab0c3deb65'; // GATEWAY_READINESS_HASH
const signature=f=>`${f.schema}.${f.name}(${f.arguments})`;
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const digest=value=>createHash('sha256').update(value).digest('hex');
function parts(definition){const start=definition.indexOf('AS $function$'),end=definition.lastIndexOf('$function$');if(start<0||end<=start)throw Error('unknown definition envelope');return{header:definition.slice(0,start),body:definition.slice(start+'AS $function$'.length,end),tail:definition.slice(start)};}

// Validate the exact forward overlay, then feed a fresh restored clone to the
// unchanged previous contract. No general SET stripping or input mutation.
export function normalizeGatewayBudgetCatalog(raw){
 const failures=[],base=structuredClone(raw),all=[...base.functions,...base.businessPublicFunctions];
 if(!same(base.identityPublicFunctions,base.businessPublicFunctions.filter(f=>f.name.startsWith('card_identity_v1_'))))failures.push('gateway.identityInventory.consistent');
 const markers=base.ledger.filter(row=>row.version===RUNTIME_GATEWAY_BUDGET_VERSION);
 if(markers.length!==1||markers[0].name!==RUNTIME_GATEWAY_BUDGET_NAME||markers[0].schema_contract_version!==1||markers[0].application_table_count!==21
   ||typeof markers[0].applied_at!=='string'||!Number.isFinite(Date.parse(markers[0].applied_at)))failures.push('gateway.ledger.marker');
 for(const expected of GATEWAY_WRITE_CONTRACT){
  const key=signature(expected),matches=all.filter(f=>signature(f)===key);
  if(matches.length!==1){failures.push(`${key}.signature`);continue;}
  const f=matches[0],oldTimeout=expected.previousConfig.find(c=>c.startsWith('statement_timeout='));
  const config=oldTimeout?expected.previousConfig.map(c=>c.startsWith('statement_timeout=')?'statement_timeout='+expected.timeout:c):[...expected.previousConfig,'statement_timeout='+expected.timeout];
  if(!same(f.config,config)){failures.push(`${key}.exactBudgetConfig`);continue;}
  const p=parts(f.definition);
  if(digest(p.body.replaceAll('\r\n','\n'))!==expected.bodySha256){failures.push(`${key}.bodyBytes`);continue;}
  const line=` SET statement_timeout TO '${expected.timeout}'`,lines=p.header.split('\n'),positions=lines.map((v,i)=>v===line?i:-1).filter(i=>i>=0);
  if(positions.length!==1){failures.push(`${key}.exactBudgetHeader`);continue;}
  if(!oldTimeout)lines.splice(positions[0],1);
  else lines[positions[0]]=` SET statement_timeout TO '${oldTimeout.slice('statement_timeout='.length)}'`;
  f.definition=lines.join('\n')+p.tail;f.config=[...expected.previousConfig];
 }
 base.identityPublicFunctions=structuredClone(base.businessPublicFunctions.filter(f=>f.name.startsWith('card_identity_v1_')));
 const readiness=base.businessPublicFunctions.filter(f=>f.schema==='public'&&f.name==='card_runtime_v1_query'&&f.arguments==='p_context jsonb, p_args jsonb');
 if(readiness.length!==1)failures.push('gateway.readiness.signature');
 else{
  const f=readiness[0],normalized=normalizeFoundationCatalog({schemas:[],tables:[],sequences:[],defaultAcl:[],functions:[f]}).functions[0];
  if(digest(normalized.definition)!==GATEWAY_READINESS_DEFINITION_HASH)failures.push('gateway.readiness.definition');
  else f.definition=GATEWAY_BASE_READINESS_DEFINITION;
 }
 base.ledger=base.ledger.filter(row=>row.version!==RUNTIME_GATEWAY_BUDGET_VERSION);
 return{base,failures};
}
