-- card_merchant_rename / contract 2 / 32 application tables / 89 public RPCs.
-- Extends card_identity_v1_merchant_configure with an optional display name.
-- No new tables, columns or RPCs. Existing migrations stay byte-for-byte unchanged.
BEGIN;
DO $card_merchant_rename$
DECLARE
  v_chain integer;
  v_def text;
  v_next text;
  v_marker text;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261228010000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000','20261218010000','20261225010000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 38 OR v_chain <> 38
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261225010000'
      AND name='card_mobile_ai_quota' AND schema_contract_version=2 AND application_table_count=32) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_GUARD';
  END IF;
  SELECT pg_catalog.pg_get_functiondef('public.card_identity_v1_merchant_configure(jsonb,jsonb,jsonb)'::regprocedure) INTO v_def;
  IF pg_catalog.strpos(v_def,$m$ARRAY['sceneType','expireAtMs','uiConfig','aiFlatDailyLimit'],ARRAY[]::text[]$m$)=0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE name='card_merchant_rename') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_GUARD';
  END IF;

  v_marker := $m$v_now timestamptz; v_id text; v_replay jsonb; v_result jsonb; v_patch jsonb; v_ui jsonb; v_expiry timestamptz;$m$;
  v_next := pg_catalog.replace(v_def, v_marker, v_marker || $m$ v_name text;$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_FUNCTION';
  END IF;
  v_def := v_next;

  v_marker := $m$PERFORM card_app.identity_v1_shape(v_patch,ARRAY['sceneType','expireAtMs','uiConfig','aiFlatDailyLimit'],ARRAY[]::text[]);$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$PERFORM card_app.identity_v1_shape(v_patch,ARRAY['sceneType','expireAtMs','uiConfig','aiFlatDailyLimit','name'],ARRAY[]::text[]);$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_FUNCTION';
  END IF;
  v_def := v_next;

  v_marker := $m$        v_replay:=card_app.identity_v1_request(p_context,p_args,p_request,'card_identity_v1_merchant_configure');$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$        IF v_patch ? 'name' THEN
          IF pg_catalog.jsonb_typeof(v_patch->'name') IS DISTINCT FROM 'string' THEN
            PERFORM card_app.raise_business_error('invalid_input','merchant_name_required');
          END IF;
          v_name:=card_app.identity_v1_trim(v_patch->>'name');
          IF v_name='' OR card_app.identity_v1_utf16_length(v_name)>100 THEN
            PERFORM card_app.raise_business_error('invalid_input','merchant_name_required');
          END IF;
        END IF;
$m$ || v_marker);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_FUNCTION';
  END IF;
  v_def := v_next;

  v_marker := $m$ui_config=CASE WHEN v_patch ? 'uiConfig' THEN v_ui ELSE ui_config END,ai_flat_daily_limit=CASE WHEN v_patch ? 'aiFlatDailyLimit' THEN (v_patch->>'aiFlatDailyLimit')::integer ELSE ai_flat_daily_limit END,data_version=data_version+1$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$name=CASE WHEN v_patch ? 'name' THEN v_name ELSE name END,ui_config=CASE WHEN v_patch ? 'uiConfig' THEN v_ui ELSE ui_config END,ai_flat_daily_limit=CASE WHEN v_patch ? 'aiFlatDailyLimit' THEN (v_patch->>'aiFlatDailyLimit')::integer ELSE ai_flat_daily_limit END,data_version=data_version+1$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"20261225010000"]'::jsonb$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$"20261225010000", "20261228010000"]'::jsonb$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_READINESS';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m${"name": "card_mobile_ai_quota", "version": "20261225010000", "application_table_count": 32, "schema_contract_version": 2}]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"name": "card_mobile_ai_quota", "version": "20261225010000", "application_table_count": 32, "schema_contract_version": 2}, {"name": "card_merchant_rename", "version": "20261228010000", "application_table_count": 32, "schema_contract_version": 2}]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MERCHANT_RENAME_MANIFEST';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261228010000','card_merchant_rename',2,32);
END
$card_merchant_rename$;
COMMIT;
