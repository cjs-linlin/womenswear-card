-- card_mobile_ai_pipeline_image_source / contract 2 / 33 application tables / 90 public RPCs.
-- Allows pipeline image sources by making source_video_media_id nullable and extending pipeline.create
-- to accept either sourceVideoMediaId (video) or imageMediaIds (1-3 owned image media).
-- Existing migrations stay byte-for-byte unchanged.
BEGIN;
DO $card_mobile_ai_pipeline_image_source$
DECLARE
  v_chain integer;
  v_def text;
  v_next text;
  v_marker text;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261229030000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000','20261218010000','20261225010000','20261228010000','20261229010000','20261229020000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 41 OR v_chain <> 41
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261229020000'
      AND name='card_mobile_ai_pipeline_concurrency' AND schema_contract_version=2 AND application_table_count=33) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_GUARD';
  END IF;
  IF pg_catalog.to_regprocedure('public.card_mobile_v1_pipeline(jsonb,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_GUARD';
  END IF;

  ALTER TABLE card_app.merchant_ai_pipelines ALTER COLUMN source_video_media_id DROP NOT NULL;

  SELECT pg_catalog.pg_get_functiondef('public.card_mobile_v1_pipeline(jsonb,jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$    IF v_op='pipeline.create' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['sourceVideoMediaId','modelId','sceneId'],ARRAY['sourceVideoMediaId','modelId','sceneId']);
      IF pg_catalog.jsonb_typeof(v_input->'sourceVideoMediaId') IS DISTINCT FROM 'string'
        OR (v_input->>'sourceVideoMediaId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'modelId') IS DISTINCT FROM 'string'
        OR (v_input->>'modelId') !~ '^[A-Za-z0-9_-]{1,64}$'
        OR pg_catalog.jsonb_typeof(v_input->'sceneId') IS DISTINCT FROM 'string'
        OR (v_input->>'sceneId') !~ '^[A-Za-z0-9_-]{1,64}$' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF NOT EXISTS(SELECT 1 FROM card_app.merchant_media m WHERE m.merchant_id=v_mid
        AND m.id=v_input->>'sourceVideoMediaId' AND m.kind='video') THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid FOR UPDATE;
      IF v_limit<=0 THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_not_enabled','default'); END IF;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      IF v_used+2>v_limit THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_exhausted','default'); END IF;
      IF (SELECT count(*) FROM card_app.merchant_ai_pipelines p WHERE p.merchant_id=v_mid AND p.status='queued')>=5 THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_queue_full','default');
      END IF;
      v_flat_res := pg_catalog.gen_random_uuid()::text;
      v_model_res := pg_catalog.gen_random_uuid()::text;
      INSERT INTO card_app.merchant_ai_flat_jobs(reservation_id,merchant_id,quota_date,studio_job_id,state,created_at,updated_at)
        VALUES(v_flat_res,v_mid,v_quota_date,NULL,'reserved',v_now,v_now),
              (v_model_res,v_mid,v_quota_date,NULL,'reserved',v_now,v_now);
      INSERT INTO card_app.merchant_ai_pipelines(id,merchant_id,source_video_media_id,status,model_id,scene_id,
        flat_reservation_id,model_reservation_id,created_at,updated_at)
        VALUES(pg_catalog.gen_random_uuid()::text,v_mid,v_input->>'sourceVideoMediaId','queued',
          v_input->>'modelId',v_input->>'sceneId',v_flat_res,v_model_res,v_now,v_now)
        RETURNING * INTO v_row;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$    IF v_op='pipeline.create' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['sourceVideoMediaId','imageMediaIds','modelId','sceneId'],ARRAY['modelId','sceneId']);
      IF pg_catalog.jsonb_typeof(v_input->'modelId') IS DISTINCT FROM 'string'
        OR (v_input->>'modelId') !~ '^[A-Za-z0-9_-]{1,64}$'
        OR pg_catalog.jsonb_typeof(v_input->'sceneId') IS DISTINCT FROM 'string'
        OR (v_input->>'sceneId') !~ '^[A-Za-z0-9_-]{1,64}$'
        OR ((v_input ? 'sourceVideoMediaId') = (v_input ? 'imageMediaIds')) THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF v_input ? 'sourceVideoMediaId' THEN
        IF pg_catalog.jsonb_typeof(v_input->'sourceVideoMediaId') IS DISTINCT FROM 'string'
          OR (v_input->>'sourceVideoMediaId') !~ '^[A-Za-z0-9_-]{1,128}$'
          OR NOT EXISTS(SELECT 1 FROM card_app.merchant_media m WHERE m.merchant_id=v_mid
            AND m.id=v_input->>'sourceVideoMediaId' AND m.kind='video') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      ELSE
        IF pg_catalog.jsonb_typeof(v_input->'imageMediaIds') IS DISTINCT FROM 'array'
          OR pg_catalog.jsonb_array_length(v_input->'imageMediaIds') NOT BETWEEN 1 AND 3
          OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_input->'imageMediaIds') x
            WHERE pg_catalog.jsonb_typeof(x) IS DISTINCT FROM 'string'
              OR (x #>> '{}') !~ '^[A-Za-z0-9_-]{1,128}$')
          OR (SELECT count(*) FROM pg_catalog.jsonb_array_elements(v_input->'imageMediaIds') x)
            <> (SELECT count(DISTINCT x #>> '{}') FROM pg_catalog.jsonb_array_elements(v_input->'imageMediaIds') x)
          OR (SELECT count(*) FROM card_app.merchant_media m WHERE m.merchant_id=v_mid
            AND m.kind='image' AND m.id IN (
              SELECT x #>> '{}' FROM pg_catalog.jsonb_array_elements(v_input->'imageMediaIds') x))
            <> pg_catalog.jsonb_array_length(v_input->'imageMediaIds') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid FOR UPDATE;
      IF v_limit<=0 THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_not_enabled','default'); END IF;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      IF v_used+2>v_limit THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_exhausted','default'); END IF;
      IF (SELECT count(*) FROM card_app.merchant_ai_pipelines p WHERE p.merchant_id=v_mid AND p.status='queued')>=5 THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_queue_full','default');
      END IF;
      v_flat_res := pg_catalog.gen_random_uuid()::text;
      v_model_res := pg_catalog.gen_random_uuid()::text;
      INSERT INTO card_app.merchant_ai_flat_jobs(reservation_id,merchant_id,quota_date,studio_job_id,state,created_at,updated_at)
        VALUES(v_flat_res,v_mid,v_quota_date,NULL,'reserved',v_now,v_now),
              (v_model_res,v_mid,v_quota_date,NULL,'reserved',v_now,v_now);
      IF v_input ? 'sourceVideoMediaId' THEN
        INSERT INTO card_app.merchant_ai_pipelines(id,merchant_id,source_video_media_id,status,model_id,scene_id,
          flat_reservation_id,model_reservation_id,created_at,updated_at)
          VALUES(pg_catalog.gen_random_uuid()::text,v_mid,v_input->>'sourceVideoMediaId','queued',
            v_input->>'modelId',v_input->>'sceneId',v_flat_res,v_model_res,v_now,v_now)
          RETURNING * INTO v_row;
      ELSE
        INSERT INTO card_app.merchant_ai_pipelines(id,merchant_id,source_video_media_id,status,model_id,scene_id,
          keyframe_media_ids,flat_reservation_id,model_reservation_id,created_at,updated_at)
          VALUES(pg_catalog.gen_random_uuid()::text,v_mid,NULL,'flat_running',
            v_input->>'modelId',v_input->>'sceneId',v_input->'imageMediaIds',v_flat_res,v_model_res,v_now,v_now)
          RETURNING * INTO v_row;
      END IF;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_CREATE';
  END IF;
  v_def := v_next;
  EXECUTE v_def;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"20261229010000", "20261229020000"]'::jsonb$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$"20261229010000", "20261229020000", "20261229030000"]'::jsonb$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_READINESS';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m${"name": "card_mobile_ai_pipeline_concurrency", "version": "20261229020000", "application_table_count": 33, "schema_contract_version": 2}]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"name": "card_mobile_ai_pipeline_concurrency", "version": "20261229020000", "application_table_count": 33, "schema_contract_version": 2}, {"name": "card_mobile_ai_pipeline_image_source", "version": "20261229030000", "application_table_count": 33, "schema_contract_version": 2}]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_IMAGE_SOURCE_MANIFEST';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261229030000','card_mobile_ai_pipeline_image_source',2,33);
END
$card_mobile_ai_pipeline_image_source$;
COMMIT;
