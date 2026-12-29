-- card_mobile_ai_pipeline_pose / contract 2 / 33 application tables / 90 public RPCs.
-- Adds pipeline pose_id/active_pose_id persistence, defaults omitted sceneId to studio and
-- exposes pose fields through pipeline_v1_public and internal.update. Existing migrations stay unchanged.
BEGIN;
DO $card_mobile_ai_pipeline_pose$
DECLARE
  v_chain integer;
  v_def text;
  v_next text;
  v_marker text;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261229040000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000','20261218010000','20261225010000','20261228010000','20261229010000','20261229020000','20261229030000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 42 OR v_chain <> 42
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261229030000'
      AND name='card_mobile_ai_pipeline_image_source' AND schema_contract_version=2 AND application_table_count=33) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_GUARD';
  END IF;
  IF pg_catalog.to_regprocedure('public.card_mobile_v1_pipeline(jsonb,jsonb,jsonb)') IS NULL
    OR pg_catalog.to_regprocedure('card_app.pipeline_v1_public(card_app.merchant_ai_pipelines)') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_GUARD';
  END IF;

  ALTER TABLE card_app.merchant_ai_pipelines
    ADD COLUMN pose_id text NULL,
    ADD COLUMN active_pose_id text NULL;
  ALTER TABLE card_app.merchant_ai_pipelines
    ADD CONSTRAINT merchant_ai_pipelines_pose_check CHECK (pose_id IS NULL OR pose_id ~ '^[A-Za-z0-9_-]{1,64}$');
  ALTER TABLE card_app.merchant_ai_pipelines
    ADD CONSTRAINT merchant_ai_pipelines_active_pose_check CHECK (active_pose_id IS NULL OR active_pose_id ~ '^[A-Za-z0-9_-]{1,64}$');

  CREATE OR REPLACE FUNCTION card_app.pipeline_v1_public(p_row card_app.merchant_ai_pipelines) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER STABLE
  SET search_path = pg_catalog, pg_temp
  AS $card_mobile_pipeline_public$
  DECLARE
    v_product jsonb; v_awaiting boolean;
  BEGIN
    PERFORM card_app.assert_service_role();
    IF p_row.draft_product_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM card_app.catalog_products c
      WHERE c.merchant_id=p_row.merchant_id AND c.id=p_row.draft_product_id AND c.deleted_at IS NULL
    ) THEN
      v_product := card_app.content_v1_product(p_row.merchant_id, p_row.draft_product_id);
    ELSE
      v_product := NULL;
    END IF;
    v_awaiting := p_row.status IN ('pending_confirm','partial_failed')
      AND p_row.confirmed_at IS NULL AND v_product IS NOT NULL
      AND (v_product->>'archived')::boolean=true;
    RETURN pg_catalog.jsonb_build_object(
      'id',p_row.id,'merchantId',p_row.merchant_id,'status',p_row.status,
      'sourceVideoMediaId',p_row.source_video_media_id,'keyframeMediaIds',p_row.keyframe_media_ids,
      'draftProductId',p_row.draft_product_id,'modelId',p_row.model_id,'sceneId',p_row.scene_id,
      'poseId',p_row.pose_id,
      'flatMediaId',p_row.flat_media_id,'modelMediaId',p_row.model_media_id,
      'generatedName',p_row.generated_name,'generatedDescription',p_row.generated_description,
      'generatedTags',p_row.generated_tags,'categoryId',p_row.category_id,
      'categoryConfidence',p_row.category_confidence,'failedStep',p_row.failed_step,
      'errorCode',p_row.error_code,'errorMessage',p_row.error_message,
      'activeOp',p_row.active_op,'activeOpStatus',p_row.active_op_status,
      'activeModelId',p_row.active_model_id,'activeSceneId',p_row.active_scene_id,
      'activePoseId',p_row.active_pose_id,
      'activeError',p_row.active_error,'awaitingConfirm',v_awaiting,
      'createdAt',card_app.mobile_v1_iso(p_row.created_at),
      'updatedAt',card_app.mobile_v1_iso(p_row.updated_at),
      'finishedAt',card_app.mobile_v1_iso(p_row.finished_at),
      'product',v_product
    );
  END
  $card_mobile_pipeline_public$;

  SELECT pg_catalog.pg_get_functiondef('public.card_mobile_v1_pipeline(jsonb,jsonb,jsonb)'::regprocedure) INTO v_def;

  v_marker := $m$    IF v_op='pipeline.create' THEN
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
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$    IF v_op='pipeline.create' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['sourceVideoMediaId','imageMediaIds','modelId','sceneId'],ARRAY['modelId']);
      IF pg_catalog.jsonb_typeof(v_input->'modelId') IS DISTINCT FROM 'string'
        OR (v_input->>'modelId') !~ '^[A-Za-z0-9_-]{1,64}$'
        OR (v_input ? 'sceneId' AND (pg_catalog.jsonb_typeof(v_input->'sceneId') IS DISTINCT FROM 'string'
          OR (v_input->>'sceneId') !~ '^[A-Za-z0-9_-]{1,64}$'))
        OR ((v_input ? 'sourceVideoMediaId') = (v_input ? 'imageMediaIds')) THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_scene := COALESCE(v_input->>'sceneId','studio');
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
            v_input->>'modelId',v_scene,v_flat_res,v_model_res,v_now,v_now)
          RETURNING * INTO v_row;
      ELSE
        INSERT INTO card_app.merchant_ai_pipelines(id,merchant_id,source_video_media_id,status,model_id,scene_id,
          keyframe_media_ids,flat_reservation_id,model_reservation_id,created_at,updated_at)
          VALUES(pg_catalog.gen_random_uuid()::text,v_mid,NULL,'flat_running',
            v_input->>'modelId',v_scene,v_input->'imageMediaIds',v_flat_res,v_model_res,v_now,v_now)
          RETURNING * INTO v_row;
      END IF;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_CREATE';
  END IF;
  v_def := v_next;

  v_marker := $m$        active_studio_job_id=NULL, active_model_id=v_model, active_scene_id=v_scene, active_error=NULL,
        finished_at=NULL, updated_at=v_now$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$        active_studio_job_id=NULL, active_model_id=v_model, active_scene_id=v_scene,
        active_pose_id=NULL, active_error=NULL, finished_at=NULL, updated_at=v_now$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_REDRAW';
  END IF;
  v_def := v_next;

  v_marker := $m$        v_scene := COALESCE(v_input->>'sceneId',v_row.scene_id);$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$        v_scene := COALESCE(v_input->>'sceneId','studio');$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_REDRAW_SCENE';
  END IF;
  v_def := v_next;

  v_marker := $m$      IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(v_patch) k WHERE k NOT IN (
        'status','keyframeMediaIds','flatMediaId','modelMediaId','generatedName','generatedDescription',
        'generatedTags','categoryId','categoryConfidence','failedStep','errorCode','errorMessage',
        'modelId','sceneId','activeOp','activeOpStatus','activeReservationId','activeStudioJobId',
        'activeModelId','activeSceneId','activeError')) THEN$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$      IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(v_patch) k WHERE k NOT IN (
        'status','keyframeMediaIds','flatMediaId','modelMediaId','generatedName','generatedDescription',
        'generatedTags','categoryId','categoryConfidence','failedStep','errorCode','errorMessage',
        'modelId','sceneId','poseId','activeOp','activeOpStatus','activeReservationId','activeStudioJobId',
        'activeModelId','activeSceneId','activePoseId','activeError')) THEN$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_UPDATE_KEYS';
  END IF;
  v_def := v_next;

  v_marker := $m$      IF v_patch ? 'activeSceneId' AND v_patch->'activeSceneId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeSceneId') IS DISTINCT FROM 'string'
          OR v_patch->>'activeSceneId' !~ '^[A-Za-z0-9_-]{1,64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$      IF v_patch ? 'poseId' AND v_patch->'poseId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'poseId') IS DISTINCT FROM 'string'
          OR v_patch->>'poseId' !~ '^[A-Za-z0-9_-]{1,64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activeSceneId' AND v_patch->'activeSceneId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeSceneId') IS DISTINCT FROM 'string'
          OR v_patch->>'activeSceneId' !~ '^[A-Za-z0-9_-]{1,64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activePoseId' AND v_patch->'activePoseId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activePoseId') IS DISTINCT FROM 'string'
          OR v_patch->>'activePoseId' !~ '^[A-Za-z0-9_-]{1,64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_UPDATE_VALIDATE';
  END IF;
  v_def := v_next;

  v_marker := $m$        model_id=CASE WHEN v_patch ? 'modelId' THEN v_patch->>'modelId' ELSE model_id END,
        scene_id=CASE WHEN v_patch ? 'sceneId' THEN v_patch->>'sceneId' ELSE scene_id END,$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$        model_id=CASE WHEN v_patch ? 'modelId' THEN v_patch->>'modelId' ELSE model_id END,
        scene_id=CASE WHEN v_patch ? 'sceneId' THEN v_patch->>'sceneId' ELSE scene_id END,
        pose_id=CASE WHEN v_patch ? 'poseId' THEN v_patch->>'poseId' ELSE pose_id END,$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_UPDATE_SET';
  END IF;
  v_def := v_next;

  v_marker := $m$        active_model_id=CASE WHEN v_patch ? 'activeModelId' THEN v_patch->>'activeModelId' ELSE active_model_id END,
        active_scene_id=CASE WHEN v_patch ? 'activeSceneId' THEN v_patch->>'activeSceneId' ELSE active_scene_id END,$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$        active_model_id=CASE WHEN v_patch ? 'activeModelId' THEN v_patch->>'activeModelId' ELSE active_model_id END,
        active_scene_id=CASE WHEN v_patch ? 'activeSceneId' THEN v_patch->>'activeSceneId' ELSE active_scene_id END,
        active_pose_id=CASE WHEN v_patch ? 'activePoseId' THEN v_patch->>'activePoseId' ELSE active_pose_id END,$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_UPDATE_ACTIVE';
  END IF;
  v_def := v_next;
  EXECUTE v_def;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"20261229010000", "20261229020000", "20261229030000"]'::jsonb$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$"20261229010000", "20261229020000", "20261229030000", "20261229040000"]'::jsonb$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_READINESS';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m${"name": "card_mobile_ai_pipeline_image_source", "version": "20261229030000", "application_table_count": 33, "schema_contract_version": 2}]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"name": "card_mobile_ai_pipeline_image_source", "version": "20261229030000", "application_table_count": 33, "schema_contract_version": 2}, {"name": "card_mobile_ai_pipeline_pose", "version": "20261229040000", "application_table_count": 33, "schema_contract_version": 2}]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_POSE_MANIFEST';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261229040000','card_mobile_ai_pipeline_pose',2,33);
END
$card_mobile_ai_pipeline_pose$;
COMMIT;
