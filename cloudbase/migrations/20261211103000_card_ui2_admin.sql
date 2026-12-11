-- Offline-validated UI2 administration; no changes to publications or identity bindings at migration time.
BEGIN;
ALTER TABLE card_app.merchants ADD COLUMN internal_note text NOT NULL DEFAULT '';
ALTER TABLE card_app.admin_audit DROP CONSTRAINT admin_audit_action_check;
ALTER TABLE card_app.admin_audit ADD CONSTRAINT admin_audit_action_check CHECK(action IN
 ('merchant_created','invite_issued','merchant_disabled','merchant_reactivated','content_saved','merchant_unbound','preview_created','preview_revoked'));
CREATE TABLE card_app.ui2_admin_requests (
 merchant_id text NOT NULL REFERENCES card_app.merchants(id), request_key text NOT NULL,
 payload_hash text NOT NULL CHECK(payload_hash ~ '^[0-9a-f]{64}$'), receipt jsonb NOT NULL,
 PRIMARY KEY(merchant_id,request_key));
CREATE TABLE card_app.ui2_content_previews (
 id text PRIMARY KEY, token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'),
 merchant_id text NOT NULL REFERENCES card_app.merchants(id), data_version bigint NOT NULL,
 snapshot jsonb NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz);
ALTER TABLE card_app.ui2_admin_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_app.ui2_content_previews ENABLE ROW LEVEL SECURITY;
CREATE POLICY ui2_admin_requests_service ON card_app.ui2_admin_requests TO service_role USING(true) WITH CHECK(true);
CREATE POLICY ui2_content_previews_service ON card_app.ui2_content_previews TO service_role USING(true) WITH CHECK(true);
REVOKE ALL ON card_app.ui2_admin_requests,card_app.ui2_content_previews FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON card_app.ui2_admin_requests,card_app.ui2_content_previews TO service_role;

CREATE FUNCTION card_app.ui2_admin_read(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE v_result jsonb; v_row card_app.ui2_content_previews%ROWTYPE; v_now timestamptz;
 v_limit integer; v_before bigint; v_total bigint; v_items jsonb; v_next bigint; v_media card_app.merchant_media%ROWTYPE;
BEGIN
 PERFORM card_app.assert_service_role(); v_now:=card_app.identity_v1_context(p_context);
 IF p_operation IN ('preview.read','preview.media') THEN
  IF p_operation='preview.read' THEN PERFORM card_app.content_v1_shape(p_input,ARRAY['tokenDigest'],ARRAY[]::text[]);
  ELSE PERFORM card_app.content_v1_shape(p_input,ARRAY['tokenDigest','mediaId','poster'],ARRAY[]::text[]); END IF;
  IF p_merchant_id IS NOT NULL OR (p_input->>'tokenDigest') !~ '^[0-9a-f]{64}$' THEN PERFORM card_app.ui2_raise('preview_not_found',404); END IF;
  SELECT * INTO v_row FROM card_app.ui2_content_previews WHERE token_digest=p_input->>'tokenDigest' AND revoked_at IS NULL AND expires_at>v_now;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM card_app.merchants WHERE id=v_row.merchant_id AND enabled AND (expire_at IS NULL OR expire_at>v_now)) THEN PERFORM card_app.ui2_raise('preview_not_found',404); END IF;
  IF p_operation='preview.read' THEN RETURN jsonb_build_object('schemaVersion',2,'draftVersion',v_row.data_version,'expiresAt',to_char(v_row.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'snapshot',v_row.snapshot); END IF;
  IF jsonb_typeof(p_input->'poster') IS DISTINCT FROM 'boolean' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(v_row.snapshot->'assets','[]'::jsonb)) a WHERE a->>'id'=p_input->>'mediaId' AND (p_input->'poster'='false'::jsonb OR a->'hasPoster'='true'::jsonb)) THEN PERFORM card_app.ui2_raise('preview_not_found',404); END IF;
  SELECT * INTO v_media FROM card_app.merchant_media WHERE merchant_id=v_row.merchant_id AND id=p_input->>'mediaId';
  v_result:=v_media.objects->(CASE WHEN p_input->'poster'='true'::jsonb THEN 'poster' ELSE 'main' END);
  IF v_result IS NULL THEN PERFORM card_app.ui2_raise('preview_not_found',404); END IF;
  RETURN jsonb_build_object('ref',v_result);
 END IF;
 PERFORM card_app.identity_v1_admin(p_context);
 IF p_operation='admin.audit' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['before','limit'],ARRAY[]::text[]);
  IF jsonb_typeof(p_input->'limit') IS DISTINCT FROM 'number' OR (p_input->>'limit') !~ '^[0-9]+$' OR (p_input->>'limit')::numeric NOT BETWEEN 1 AND 100
    OR (p_input->'before'<>'null'::jsonb AND (jsonb_typeof(p_input->'before') IS DISTINCT FROM 'number' OR (p_input->>'before') !~ '^[0-9]+$')) THEN PERFORM card_app.ui2_raise('invalid_input',400); END IF;
  v_limit:=(p_input->>'limit')::integer; v_before:=(p_input->>'before')::bigint;
  SELECT count(*) INTO v_total FROM card_app.admin_audit WHERE p_merchant_id IS NULL OR merchant_id=p_merchant_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'action',action,'merchantId',merchant_id,'at',to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY id DESC),'[]'::jsonb) INTO v_items
   FROM (SELECT * FROM card_app.admin_audit WHERE (p_merchant_id IS NULL OR merchant_id=p_merchant_id) AND (v_before IS NULL OR id<v_before) ORDER BY id DESC LIMIT v_limit) a;
  IF jsonb_array_length(v_items)=v_limit AND EXISTS(SELECT 1 FROM card_app.admin_audit WHERE (p_merchant_id IS NULL OR merchant_id=p_merchant_id) AND id<(v_items->(v_limit-1)->>'id')::bigint) THEN v_next:=(v_items->(v_limit-1)->>'id')::bigint; END IF;
  RETURN jsonb_build_object('items',v_items,'total',v_total,'nextCursor',v_next);
 END IF;
 PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
 IF p_operation='admin.content.get' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY[]::text[],ARRAY[]::text[]);
  RETURN jsonb_build_object('schemaVersion',2,'dataVersion',(SELECT data_version FROM card_app.merchants WHERE id=p_merchant_id),
   'company',card_app.ui2_content_read(p_context,'company.get',p_merchant_id,'{}'),
   'profile',card_app.ui2_content_read(p_context,'profile.get',p_merchant_id,'{}'),
   'home',card_app.ui2_content_read(p_context,'home.get',p_merchant_id,'{}'),
   'contact',card_app.ui2_content_read(p_context,'contact.get',p_merchant_id,'{}'),
   'questionnaire',card_app.ui2_content_read(p_context,'questionnaire.get',p_merchant_id,'{}'),
   'uiConfig',card_app.ui2_content_read(p_context,'config.get',p_merchant_id,'{}'),
   'mediaUsage',card_app.ui2_media_read(p_context,'media_usage',p_merchant_id,'{}'),
   'internalNote',(SELECT internal_note FROM card_app.merchants WHERE id=p_merchant_id));
 ELSIF p_operation='admin.batch.status' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['requestKeys'],ARRAY[]::text[]);
  IF jsonb_typeof(p_input->'requestKeys') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'requestKeys')>50 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_input->'requestKeys') k WHERE jsonb_typeof(k)<>'string' OR length(k#>>'{}')>128) THEN PERFORM card_app.ui2_raise('invalid_input',400); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('requestKey',k#>>'{}','receipt',r.receipt) ORDER BY ord),'[]'::jsonb) INTO v_items
   FROM jsonb_array_elements(p_input->'requestKeys') WITH ORDINALITY a(k,ord) LEFT JOIN card_app.ui2_admin_requests r ON r.merchant_id=p_merchant_id AND r.request_key=k#>>'{}';
  RETURN jsonb_build_object('items',v_items);
 END IF;
 PERFORM card_app.ui2_raise('invalid_input',400); RETURN NULL;
END $body$;

CREATE FUNCTION card_app.ui2_admin_command(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE v_now timestamptz; v_version bigint; v_existing card_app.ui2_admin_requests%ROWTYPE; v_result jsonb; v_receipt jsonb;
 v_count bigint; v_snapshot jsonb; v_id text; v_expiry timestamptz;
BEGIN
 PERFORM card_app.assert_service_role(); PERFORM card_app.identity_v1_admin(p_context); v_now:=card_app.identity_v1_context(p_context);
 PERFORM pg_advisory_xact_lock(8042026113001::bigint);
 p_context:=card_app.identity_v1_fresh_context(p_context); v_now:=card_app.identity_v1_context(p_context);
 PERFORM card_app.identity_v1_admin(p_context);
 SELECT data_version INTO v_version FROM card_app.merchants WHERE id=p_merchant_id FOR UPDATE;
 IF NOT FOUND THEN PERFORM card_app.identity_v1_raise_error('merchant_not_found','default'); END IF;
 IF p_operation='admin.unbind' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['appId'],ARRAY[]::text[]);
  IF p_input->'appId'<>'null'::jsonb AND (p_input->>'appId') !~ '^wx[0-9a-f]{16}$' THEN PERFORM card_app.ui2_raise('invalid_input',400); END IF;
  UPDATE card_app.wechat_sessions s SET revoked_at=coalesce(revoked_at,v_now) WHERE EXISTS(SELECT 1 FROM card_app.wechat_identities i WHERE i.app_id=s.app_id AND i.open_id=s.open_id AND i.merchant_id=p_merchant_id AND (p_input->'appId'='null'::jsonb OR i.app_id=p_input->>'appId'));
  UPDATE card_app.wechat_identities SET merchant_id=NULL WHERE merchant_id=p_merchant_id AND (p_input->'appId'='null'::jsonb OR app_id=p_input->>'appId'); GET DIAGNOSTICS v_count=ROW_COUNT;
  INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES('merchant_unbound',p_merchant_id,v_now);
  RETURN jsonb_build_object('unbound',true,'identityCount',v_count);
 ELSIF p_operation='preview.revoke' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['id'],ARRAY[]::text[]);
  UPDATE card_app.ui2_content_previews SET revoked_at=coalesce(revoked_at,v_now) WHERE id=p_input->>'id' AND merchant_id=p_merchant_id;
  INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES('preview_revoked',p_merchant_id,v_now);
  RETURN jsonb_build_object('revoked',true);
 END IF;
 PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
 IF p_operation='admin.content.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['requestKey','expectedDataVersion','clientItemId','payloadHash','operation','payload'],ARRAY[]::text[]);
  IF (p_input->>'requestKey') !~ '^[A-Za-z0-9_-]{8,128}$' OR (p_input->>'payloadHash') !~ '^[0-9a-f]{64}$' OR jsonb_typeof(p_input->'payload') IS DISTINCT FROM 'object'
   OR (p_input->'clientItemId'<>'null'::jsonb AND (p_input->>'clientItemId') !~ '^[A-Za-z0-9_-]{1,128}$') THEN PERFORM card_app.ui2_raise('invalid_input',400); END IF;
  SELECT * INTO v_existing FROM card_app.ui2_admin_requests WHERE merchant_id=p_merchant_id AND request_key=p_input->>'requestKey';
  IF FOUND THEN IF v_existing.payload_hash<>p_input->>'payloadHash' THEN PERFORM card_app.identity_v1_raise_error('idempotency_conflict','default'); END IF; RETURN v_existing.receipt; END IF;
  IF p_input->'expectedDataVersion' IS DISTINCT FROM to_jsonb(v_version) THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default'); END IF;
  IF p_input->>'operation'='internalNote.save' THEN
   PERFORM card_app.content_v1_shape(p_input->'payload',ARRAY['text'],ARRAY[]::text[]);
   IF jsonb_typeof(p_input->'payload'->'text') IS DISTINCT FROM 'string' OR length(p_input->'payload'->>'text')>2000 THEN PERFORM card_app.ui2_raise('invalid_input',400); END IF;
   UPDATE card_app.merchants SET internal_note=p_input->'payload'->>'text',data_version=data_version+1 WHERE id=p_merchant_id;
  ELSIF p_input->>'operation'='mediaLimit.save' THEN
   PERFORM card_app.content_v1_shape(p_input->'payload',ARRAY['limitBytes'],ARRAY[]::text[]);
   IF jsonb_typeof(p_input->'payload'->'limitBytes') IS DISTINCT FROM 'number' OR (p_input->'payload'->>'limitBytes') !~ '^[0-9]+$' OR (p_input->'payload'->>'limitBytes')::numeric NOT BETWEEN 1 AND 9007199254740991 THEN PERFORM card_app.ui2_raise('invalid_input',400); END IF;
   PERFORM card_app.ui2_media_set_limit(p_merchant_id,(p_input->'payload'->>'limitBytes')::bigint);
  ELSIF p_input->>'operation' IN ('company.save','profile.save','contact.save','questionnaire.save','home.module.save','home.layout.save','product.save','config.save') THEN
   v_result:=card_app.ui2_content_command(p_context,p_input->>'operation',p_merchant_id,p_input->'payload');
  ELSE PERFORM card_app.ui2_raise('invalid_input',400); END IF;
  SELECT data_version INTO v_version FROM card_app.merchants WHERE id=p_merchant_id;
  v_receipt:=jsonb_build_object('saved',true,'requestKey',p_input->>'requestKey','dataVersion',v_version);
  IF p_input->'clientItemId'<>'null'::jsonb THEN v_receipt:=v_receipt||jsonb_build_object('clientItemId',p_input->>'clientItemId'); END IF;
  IF v_result ? 'id' THEN v_receipt:=v_receipt||jsonb_build_object('id',v_result->'id'); END IF;
  INSERT INTO card_app.ui2_admin_requests VALUES(p_merchant_id,p_input->>'requestKey',p_input->>'payloadHash',v_receipt);
  INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES('content_saved',p_merchant_id,v_now);
  RETURN v_receipt;
 ELSIF p_operation='preview.create' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','template','ttlSeconds','id','tokenDigest'],ARRAY[]::text[]);
  IF p_input->'expectedDataVersion' IS DISTINCT FROM to_jsonb(v_version) THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default'); END IF;
  IF (p_input->>'tokenDigest') !~ '^[0-9a-f]{64}$' OR (p_input->>'id') !~ '^[0-9a-f-]{36}$' OR (p_input->>'ttlSeconds') !~ '^[0-9]+$' OR (p_input->>'ttlSeconds')::numeric NOT BETWEEN 60 AND 3600 THEN PERFORM card_app.ui2_raise('invalid_input',400); END IF;
  v_snapshot:=card_app.ui2_cards_read(p_context,'cards.preview',p_merchant_id,jsonb_build_object('draft',p_input->'template'));
  IF v_snapshot ? 'snapshot' THEN v_snapshot:=v_snapshot->'snapshot'; END IF;
  SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO v_snapshot FROM jsonb_each(v_snapshot) WHERE key=ANY(ARRAY['schemaVersion','sceneType','uiConfig','company','home','products','categories','publicGroups','groups','showGroupTabs','showTabs','productCount','moduleCount','assets','name','sections']);
  v_expiry:=v_now+(p_input->>'ttlSeconds')::integer*interval '1 second'; v_id:=p_input->>'id';
  INSERT INTO card_app.ui2_content_previews(id,token_digest,merchant_id,data_version,snapshot,expires_at) VALUES(v_id,p_input->>'tokenDigest',p_merchant_id,v_version,v_snapshot,v_expiry);
  INSERT INTO card_app.admin_audit(action,merchant_id,occurred_at) VALUES('preview_created',p_merchant_id,v_now);
  RETURN jsonb_build_object('id',v_id,'draftVersion',v_version,'expiresAt',to_char(v_expiry AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 END IF;
 PERFORM card_app.ui2_raise('invalid_input',400); RETURN NULL;
END $body$;
REVOKE ALL ON FUNCTION card_app.ui2_admin_read(jsonb,text,text,jsonb),card_app.ui2_admin_command(jsonb,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION card_app.ui2_admin_read(jsonb,text,text,jsonb),card_app.ui2_admin_command(jsonb,text,text,jsonb) TO service_role;
-- Preserve the v1 overview enum; full history is available through admin.audit.
DO $compat$ DECLARE v_definition text; BEGIN
 SELECT pg_get_functiondef('public.card_identity_v1_admin_operations_get(jsonb,jsonb)'::regprocedure) INTO v_definition;
 v_definition:=replace(v_definition,'FROM card_app.admin_audit ORDER BY id DESC LIMIT 20',
  'FROM card_app.admin_audit WHERE action IN (''merchant_created'',''invite_issued'',''merchant_disabled'',''merchant_reactivated'') ORDER BY id DESC LIMIT 20');
 EXECUTE v_definition;
END $compat$;
ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_application_table_count_check;
ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_application_table_count_check CHECK(application_table_count BETWEEN 21 AND 24);
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261211103000','card_ui2_admin',2,24);
COMMIT;
