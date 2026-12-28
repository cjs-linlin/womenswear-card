-- card_mobile_ai_quota / contract 2 / 32 application tables / 89 public RPCs.
-- Adds per-merchant daily AI flat-lay quota (Asia/Shanghai calendar day),
-- reservation ledger table and mobile AI quota RPC. Existing migrations stay
-- byte-for-byte unchanged.
BEGIN;
DO $card_mobile_ai_quota$
DECLARE
  v_chain integer;
  v_def text;
  v_next text;
  v_marker text;
  v_count integer;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261225010000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000','20261218010000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 37 OR v_chain <> 37
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261218010000'
      AND name='card_media_limit_and_featured_map' AND schema_contract_version=2 AND application_table_count=31) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE name='card_mobile_ai_quota')
    OR pg_catalog.to_regclass('card_app.merchant_ai_flat_jobs') IS NOT NULL
    OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='card_app' AND table_name='merchants' AND column_name='ai_flat_daily_limit')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='card_mobile_v1_ai') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_GUARD';
  END IF;

  ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_table_count_check;
  ALTER TABLE card_meta.schema_migrations
    ADD CONSTRAINT schema_migrations_table_count_check CHECK(application_table_count BETWEEN 21 AND 32);
  ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_application_table_count_check;
  ALTER TABLE card_meta.schema_migrations
    ADD CONSTRAINT schema_migrations_application_table_count_check CHECK(application_table_count BETWEEN 21 AND 32);

  ALTER TABLE card_app.merchants ADD COLUMN ai_flat_daily_limit integer NOT NULL DEFAULT 0;
  ALTER TABLE card_app.merchants ADD CONSTRAINT merchants_ai_flat_daily_limit_check
    CHECK (ai_flat_daily_limit BETWEEN 0 AND 999);

  CREATE TABLE card_app.merchant_ai_flat_jobs (
    reservation_id text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    quota_date date NOT NULL,
    studio_job_id text COLLATE "C" NULL,
    state text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT merchant_ai_flat_jobs_reservation_check CHECK (reservation_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    CONSTRAINT merchant_ai_flat_jobs_merchant_fk FOREIGN KEY(merchant_id) REFERENCES card_app.merchants(id),
    CONSTRAINT merchant_ai_flat_jobs_job_check CHECK (studio_job_id IS NULL OR studio_job_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_flat_jobs_state_check CHECK (state IN ('reserved','refunded')),
    CONSTRAINT merchant_ai_flat_jobs_merchant_job_unique UNIQUE(merchant_id, studio_job_id)
  );
  CREATE INDEX mobile_ai_jobs_quota_date ON card_app.merchant_ai_flat_jobs(merchant_id, quota_date, state);

  ALTER TABLE card_app.merchant_ai_flat_jobs ENABLE ROW LEVEL SECURITY;
  CREATE POLICY merchant_ai_flat_jobs_service ON card_app.merchant_ai_flat_jobs TO service_role USING(true) WITH CHECK(true);
  REVOKE ALL ON card_app.merchant_ai_flat_jobs FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON card_app.merchant_ai_flat_jobs TO service_role;

  SELECT pg_catalog.pg_get_functiondef('card_app.mobile_v1_raise_error(text,text)'::regprocedure) INTO v_def;
  v_marker := $m$('mobile_featured_full','default',409)$m$;
  v_next := pg_catalog.replace(v_def, v_marker, v_marker || $m$,
        ('ai_quota_not_enabled','default',403),
        ('ai_quota_exhausted','default',429),
        ('ai_job_not_found','default',404),
        ('ai_reservation_not_found','default',404),
        ('ai_job_conflict','default',409)$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.mobile_v1_merchant(text,timestamp with time zone)'::regprocedure) INTO v_def;
  v_marker := $m$'isExpired',(v_m.expire_at IS NOT NULL AND v_m.expire_at<=p_now),$m$;
  v_next := pg_catalog.replace(v_def, v_marker, v_marker || $m$
        'aiFlatDailyLimit',v_m.ai_flat_daily_limit,$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.identity_v1_merchant(text,timestamp with time zone,boolean)'::regprocedure) INTO v_def;
  v_marker := $m$'expireAtMs',card_app.identity_v1_ms(v_m.expire_at),'uiConfig'$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$'expireAtMs',card_app.identity_v1_ms(v_m.expire_at),'aiFlatDailyLimit',v_m.ai_flat_daily_limit,'uiConfig'$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('public.card_identity_v1_merchant_configure(jsonb,jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$PERFORM card_app.identity_v1_shape(v_patch,ARRAY['sceneType','expireAtMs','uiConfig'],ARRAY[]::text[]);$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$PERFORM card_app.identity_v1_shape(v_patch,ARRAY['sceneType','expireAtMs','uiConfig','aiFlatDailyLimit'],ARRAY[]::text[]);$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_FUNCTION';
  END IF;
  v_def := v_next;
  v_marker := $m$IF v_patch ? 'expireAtMs' THEN v_expiry:=card_app.identity_v1_expiry(v_patch->'expireAtMs'); END IF;$m$;
  v_next := pg_catalog.replace(v_def, v_marker, v_marker || $m$
        IF v_patch ? 'aiFlatDailyLimit' AND (pg_catalog.jsonb_typeof(v_patch->'aiFlatDailyLimit') IS DISTINCT FROM 'number'
          OR pg_catalog.trunc((v_patch->>'aiFlatDailyLimit')::numeric)<>(v_patch->>'aiFlatDailyLimit')::numeric
          OR (v_patch->>'aiFlatDailyLimit')::numeric<0 OR (v_patch->>'aiFlatDailyLimit')::numeric>999) THEN
          PERFORM card_app.raise_business_error('invalid_input','default');
        END IF;$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_FUNCTION';
  END IF;
  v_def := v_next;
  v_marker := $m$ui_config=CASE WHEN v_patch ? 'uiConfig' THEN v_ui ELSE ui_config END,data_version=data_version+1$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$ui_config=CASE WHEN v_patch ? 'uiConfig' THEN v_ui ELSE ui_config END,ai_flat_daily_limit=CASE WHEN v_patch ? 'aiFlatDailyLimit' THEN (v_patch->>'aiFlatDailyLimit')::integer ELSE ai_flat_daily_limit END,data_version=data_version+1$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_FUNCTION';
  END IF;
  EXECUTE v_next;

  CREATE OR REPLACE FUNCTION public.card_mobile_v1_ai(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  SET statement_timeout = '35s'
  SET lock_timeout = '30s'
  AS $card_mobile_ai_body$
  DECLARE
    v_op text; v_input jsonb; v_sess jsonb; v_mid text; v_now timestamptz; v_value jsonb;
    v_limit integer; v_used integer; v_summary jsonb; v_quota_date date; v_date_text text;
    v_reservation_id text; v_job_id text; v_existing_res text; v_refunded boolean;
    v_row card_app.merchant_ai_flat_jobs%ROWTYPE;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_args IS NULL OR pg_catalog.jsonb_typeof(p_args) IS DISTINCT FROM 'object'
      OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_args) k WHERE k NOT IN ('operation','input'))
      OR NOT (p_args ? 'operation') OR NOT (p_args ? 'input')
      OR pg_catalog.jsonb_typeof(p_args->'operation') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(p_args->'input') IS DISTINCT FROM 'object' THEN
      PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
    END IF;
    v_op := p_args->>'operation'; v_input := p_args->'input';
    IF v_op NOT IN ('quota.get','job.reserve','job.attach','job.release','job.get','job.refund') THEN
      PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
    END IF;

    IF v_op IN ('job.reserve','job.attach','job.release','job.refund') THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      p_context := card_app.identity_v1_fresh_context(p_context);
      v_now := card_app.identity_v1_context(p_context);
    ELSE
      v_now := card_app.identity_v1_context(p_context);
    END IF;
    v_sess := card_app.mobile_v1_authorize(p_context);
    v_mid := v_sess->>'merchantId';

    IF v_op='quota.get' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_summary := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      v_value := v_summary;
    ELSIF v_op='job.reserve' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid FOR UPDATE;
      IF v_limit<=0 THEN
        PERFORM card_app.mobile_v1_raise_error('ai_quota_not_enabled','default');
      END IF;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      IF v_used>=v_limit THEN
        PERFORM card_app.mobile_v1_raise_error('ai_quota_exhausted','default');
      END IF;
      v_reservation_id := pg_catalog.gen_random_uuid()::text;
      INSERT INTO card_app.merchant_ai_flat_jobs(reservation_id,merchant_id,quota_date,studio_job_id,state,created_at,updated_at)
        VALUES(v_reservation_id,v_mid,v_quota_date,NULL,'reserved',v_now,v_now);
      v_used := v_used + 1;
      v_summary := pg_catalog.jsonb_build_object('enabled',true,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      v_value := pg_catalog.jsonb_build_object('reservationId',v_reservation_id,
        'quotaDate',pg_catalog.to_char(v_quota_date,'YYYY-MM-DD'),'quota',v_summary);
    ELSIF v_op='job.attach' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['reservationId','jobId'],ARRAY['reservationId','jobId']);
      IF pg_catalog.jsonb_typeof(v_input->'reservationId') IS DISTINCT FROM 'string'
        OR (v_input->>'reservationId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_reservation_not_found','default');
      END IF;
      IF pg_catalog.jsonb_typeof(v_input->'jobId') IS DISTINCT FROM 'string'
        OR (v_input->>'jobId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_not_found','default');
      END IF;
      v_reservation_id := v_input->>'reservationId'; v_job_id := v_input->>'jobId';
      SELECT j.reservation_id INTO v_existing_res FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.studio_job_id=v_job_id;
      IF FOUND AND v_existing_res<>v_reservation_id THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_conflict','default');
      END IF;
      SELECT * INTO v_row FROM card_app.merchant_ai_flat_jobs j
        WHERE j.reservation_id=v_reservation_id AND j.merchant_id=v_mid FOR UPDATE;
      IF NOT FOUND THEN
        PERFORM card_app.mobile_v1_raise_error('ai_reservation_not_found','default');
      END IF;
      IF v_row.state<>'reserved' OR (v_row.studio_job_id IS NOT NULL AND v_row.studio_job_id<>v_job_id) THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_conflict','default');
      END IF;
      IF v_row.studio_job_id IS NULL THEN
        UPDATE card_app.merchant_ai_flat_jobs SET studio_job_id=v_job_id, updated_at=v_now
          WHERE reservation_id=v_reservation_id AND merchant_id=v_mid;
      END IF;
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_row.quota_date AND j.state='reserved';
      v_summary := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      v_value := pg_catalog.jsonb_build_object('reservationId',v_reservation_id,'jobId',v_job_id,
        'quotaDate',pg_catalog.to_char(v_row.quota_date,'YYYY-MM-DD'),'state','reserved','quota',v_summary);
    ELSIF v_op='job.release' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['reservationId'],ARRAY['reservationId']);
      IF pg_catalog.jsonb_typeof(v_input->'reservationId') IS DISTINCT FROM 'string'
        OR (v_input->>'reservationId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_reservation_not_found','default');
      END IF;
      v_reservation_id := v_input->>'reservationId';
      SELECT * INTO v_row FROM card_app.merchant_ai_flat_jobs j
        WHERE j.reservation_id=v_reservation_id AND j.merchant_id=v_mid FOR UPDATE;
      IF NOT FOUND THEN
        PERFORM card_app.mobile_v1_raise_error('ai_reservation_not_found','default');
      END IF;
      v_refunded := false;
      IF v_row.state='reserved' AND v_row.studio_job_id IS NULL THEN
        UPDATE card_app.merchant_ai_flat_jobs SET state='refunded', updated_at=v_now
          WHERE reservation_id=v_reservation_id AND merchant_id=v_mid;
        v_refunded := true;
      END IF;
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_summary := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      v_value := pg_catalog.jsonb_build_object('refunded',v_refunded,'quota',v_summary);
    ELSIF v_op='job.get' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['jobId'],ARRAY['jobId']);
      IF pg_catalog.jsonb_typeof(v_input->'jobId') IS DISTINCT FROM 'string'
        OR (v_input->>'jobId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_not_found','default');
      END IF;
      v_job_id := v_input->>'jobId';
      SELECT * INTO v_row FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.studio_job_id=v_job_id;
      IF NOT FOUND THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_not_found','default');
      END IF;
      v_value := pg_catalog.jsonb_build_object('jobId',v_job_id,'reservationId',v_row.reservation_id,
        'quotaDate',pg_catalog.to_char(v_row.quota_date,'YYYY-MM-DD'),'state',v_row.state);
    ELSE
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['jobId'],ARRAY['jobId']);
      IF pg_catalog.jsonb_typeof(v_input->'jobId') IS DISTINCT FROM 'string'
        OR (v_input->>'jobId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_not_found','default');
      END IF;
      v_job_id := v_input->>'jobId';
      SELECT * INTO v_row FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.studio_job_id=v_job_id FOR UPDATE;
      IF NOT FOUND THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_not_found','default');
      END IF;
      v_refunded := false;
      IF v_row.state='reserved' THEN
        UPDATE card_app.merchant_ai_flat_jobs SET state='refunded', updated_at=v_now
          WHERE merchant_id=v_mid AND studio_job_id=v_job_id AND state='reserved';
        v_refunded := true;
      END IF;
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_summary := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      v_value := pg_catalog.jsonb_build_object('reservationId',v_row.reservation_id,
        'quotaDate',pg_catalog.to_char(v_row.quota_date,'YYYY-MM-DD'),'refunded',v_refunded,'quota',v_summary);
    END IF;

    RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',v_value);
  END
  $card_mobile_ai_body$;
  REVOKE ALL ON FUNCTION public.card_mobile_v1_ai(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_mobile_v1_ai(jsonb, jsonb, jsonb) TO service_role;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"20261218010000"]'::jsonb$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$"20261218010000", "20261225010000"]'::jsonb$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$count(*)=31 AND bool_and(c.relrowsecurity)$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$count(*)=32 AND bool_and(c.relrowsecurity)$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$count(*)=88 AND bool_and(NOT p.prosecdef$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$count(*)=89 AND bool_and(NOT p.prosecdef$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$ARRAY['card_app.merchant_mobile_credentials','card_app.merchant_mobile_sessions','card_app.mobile_featured_links']$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$ARRAY['card_app.merchant_ai_flat_jobs','card_app.merchant_mobile_credentials','card_app.merchant_mobile_sessions','card_app.mobile_featured_links']$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$ct.relname IN ('merchant_mobile_credentials','merchant_mobile_sessions','mobile_featured_links')$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$ct.relname IN ('merchant_ai_flat_jobs','merchant_mobile_credentials','merchant_mobile_sessions','mobile_featured_links')$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$'[["merchant_mobile_credentials","merchant_mobile_credentials_phone_key"]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$'[["merchant_ai_flat_jobs","merchant_ai_flat_jobs_merchant_job_unique"],["merchant_ai_flat_jobs","merchant_ai_flat_jobs_pkey"],["merchant_ai_flat_jobs","mobile_ai_jobs_quota_date"],["merchant_mobile_credentials","merchant_mobile_credentials_phone_key"]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$'rpcCount',88,'tableCount',31$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$'rpcCount',89,'tableCount',32$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_READINESS';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"card_mobile_v1_auth(p_context jsonb, p_args jsonb, p_request jsonb)"$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$"card_mobile_v1_ai(p_context jsonb, p_args jsonb, p_request jsonb)", "card_mobile_v1_auth(p_context jsonb, p_args jsonb, p_request jsonb)"$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m$"card_app.catalog_terms", "card_app.merchant_media"$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$"card_app.catalog_terms", "card_app.merchant_ai_flat_jobs", "card_app.merchant_media"$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m${"name": "card_media_limit_and_featured_map", "version": "20261218010000", "application_table_count": 31, "schema_contract_version": 2}]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"name": "card_media_limit_and_featured_map", "version": "20261218010000", "application_table_count": 31, "schema_contract_version": 2}, {"name": "card_mobile_ai_quota", "version": "20261225010000", "application_table_count": 32, "schema_contract_version": 2}]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m${"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_auth", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_ai", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_auth", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_QUOTA_MANIFEST';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261225010000','card_mobile_ai_quota',2,32);
END
$card_mobile_ai_quota$;
COMMIT;
