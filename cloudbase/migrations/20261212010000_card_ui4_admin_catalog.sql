BEGIN;
-- Extend only the authenticated administrator dispatcher. Owner/public RPCs and
-- all historical migrations remain unchanged. No new tables or public RPCs.
DO $admin_catalog$
DECLARE definition text; marker text;
BEGIN
 IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261212010000') THEN RETURN; END IF;
 definition:=pg_get_functiondef('public.card_identity_v1_merchant_configure(jsonb,jsonb,jsonb)'::regprocedure);
 marker:='RETURN card_app.identity_v1_complete(p_context,p_args,p_request,''card_identity_v1_merchant_configure'',';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_CONFIG_AUDIT_GUARD'; END IF;
 EXECUTE replace(definition,marker,'INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES(''content_saved'',v_id,v_now);'||chr(10)||marker);
 definition:=pg_get_functiondef('card_app.ui2_authorize(jsonb,text,boolean)'::regprocedure);
 marker:=' IF NOT v_row.enabled THEN';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_ADMIN_AVAILABILITY_GUARD'; END IF;
 -- Administrators can configure/renew disabled or expired accounts. Their
 -- durable session was checked above; owner/public availability stays strict.
 EXECUTE replace(definition,marker,' IF p_allow_admin AND p_context->''actor''->>''kind''=''admin'' THEN RETURN; END IF;'||chr(10)||marker);
 definition:=pg_get_functiondef('card_app.ui2_admin_read(jsonb,text,text,jsonb)'::regprocedure);
 marker:=' IF p_operation=''admin.audit'' THEN';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_ADMIN_READ_GUARD'; END IF;
 EXECUTE replace(definition,marker,$inject$
 IF p_operation='admin.catalog' THEN
  PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
  IF p_input->>'kind'='settings' THEN
   PERFORM card_app.content_v1_shape(p_input,ARRAY['kind'],ARRAY[]::text[]);
   RETURN jsonb_build_object('schemaVersion',2,'dataVersion',(SELECT data_version FROM card_app.merchants WHERE id=p_merchant_id),'uiConfig',card_app.ui2_content_read(p_context,'config.get',p_merchant_id,'{}'),'mediaUsage',card_app.ui2_media_usage(p_merchant_id),'internalNote',(SELECT internal_note FROM card_app.merchants WHERE id=p_merchant_id));
  ELSIF p_input->>'kind'='tags' THEN
   PERFORM card_app.content_v1_shape(p_input,ARRAY['kind'],ARRAY[]::text[]);
   RETURN jsonb_build_object('items',card_app.content_v1_terms(p_merchant_id,'tags'));
  ELSIF p_input->>'kind'='products' THEN
   PERFORM card_app.content_v1_shape(p_input,ARRAY['kind','page','limit','q','archived'],ARRAY[]::text[]);
   PERFORM card_app.content_v1_valid((p_input->>'page')::integer BETWEEN 1 AND 1000000 AND (p_input->>'limit')::integer BETWEEN 1 AND 100 AND jsonb_typeof(p_input->'archived')='boolean');
   PERFORM card_app.content_v1_text(p_input->'q',100,false);
   v_limit:=(p_input->>'limit')::integer;
   SELECT count(*) INTO v_total FROM card_app.catalog_products p WHERE merchant_id=p_merchant_id AND deleted_at IS NULL AND archived=(p_input->>'archived')::boolean AND (p_input->>'q'='' OR strpos(lower(name||' '||sku),lower(p_input->>'q'))>0);
   SELECT coalesce(jsonb_agg(card_app.content_v1_product(p_merchant_id,p.id) ORDER BY p.created_at DESC,p.id DESC),'[]'::jsonb) INTO v_items FROM
    (SELECT id,created_at FROM card_app.catalog_products WHERE merchant_id=p_merchant_id AND deleted_at IS NULL AND archived=(p_input->>'archived')::boolean AND (p_input->>'q'='' OR strpos(lower(name||' '||sku),lower(p_input->>'q'))>0) ORDER BY created_at DESC,id DESC LIMIT v_limit OFFSET ((p_input->>'page')::bigint-1)*v_limit) p;
   RETURN jsonb_build_object('items',v_items,'total',v_total,'page',(p_input->>'page')::integer,'limit',v_limit);
  ELSIF p_input->>'kind'='media' THEN
   PERFORM card_app.content_v1_shape(p_input,ARRAY['kind','mediaId','poster'],ARRAY[]::text[]);
   PERFORM card_app.content_v1_valid(jsonb_typeof(p_input->'poster')='boolean' AND (p_input->>'mediaId') ~ '^[A-Za-z0-9_-]{1,128}$');
   SELECT objects->(CASE WHEN p_input->'poster'='true'::jsonb THEN 'poster' ELSE 'main' END) INTO v_result FROM card_app.merchant_media WHERE merchant_id=p_merchant_id AND id=p_input->>'mediaId';
   IF v_result IS NULL THEN PERFORM card_app.ui2_raise('media_not_found',404); END IF;
   RETURN jsonb_build_object('ref',v_result);
  END IF;
  PERFORM card_app.ui2_raise('invalid_input',400);
 END IF;
$inject$||marker);
 definition:=pg_get_functiondef('card_app.ui2_admin_command(jsonb,text,text,jsonb)'::regprocedure);
 marker:=' IF p_operation=''admin.unbind'' THEN';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_ADMIN_COMMAND_GUARD'; END IF;
 EXECUTE replace(definition,marker,$inject$
 IF p_operation='admin.tag.save' THEN
  PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
  PERFORM card_app.content_v1_shape(p_input,ARRAY['name','id'],ARRAY[]::text[]);
  PERFORM card_app.content_v1_text(p_input->'name',40,true);
  PERFORM card_app.content_v1_valid((p_input->>'id') ~ '^[A-Za-z0-9_-]{1,128}$');
  SELECT id INTO v_id FROM card_app.catalog_terms WHERE merchant_id=p_merchant_id AND kind='tag' AND name_key=translate(p_input->>'name','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz');
  IF v_id IS NULL THEN
   v_id:=p_input->>'id'; INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES(p_merchant_id,'tag',v_id,p_input->>'name');
   INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES('content_saved',p_merchant_id,v_now);
  END IF;
  SELECT jsonb_build_object('id',id,'name',name) INTO v_result FROM card_app.catalog_terms WHERE merchant_id=p_merchant_id AND kind='tag' AND id=v_id;
  RETURN v_result;
 END IF;
$inject$||marker);
END $admin_catalog$;
DO $version_vectors$
DECLARE old_versions jsonb; versions jsonb; definition text; marker text; tail text;
BEGIN
 IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261212010000') THEN RETURN; END IF;
 SELECT jsonb_agg(version ORDER BY version) INTO old_versions FROM card_meta.schema_migrations;
 INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261212010000','card_ui4_admin_catalog',2,24);
 SELECT jsonb_agg(version ORDER BY version) INTO versions FROM card_meta.schema_migrations;
 definition:=pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure); marker:=quote_literal(old_versions::text)||'::jsonb';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_READINESS_GUARD'; END IF;
 EXECUTE replace(definition,marker,quote_literal(versions::text)||'::jsonb');
 definition:=pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure);
 marker:='{"version":"20261211112000","name":"card_ui3_media_formats","schema_contract_version":2,"application_table_count":24}]';
 tail:='{"version":"20261211112000","name":"card_ui3_media_formats","schema_contract_version":2,"application_table_count":24},{"version":"20261212010000","name":"card_ui4_admin_catalog","schema_contract_version":2,"application_table_count":24}]';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_MANIFEST_GUARD'; END IF;
 EXECUTE replace(definition,marker,tail);
END $version_vectors$;
COMMIT;
