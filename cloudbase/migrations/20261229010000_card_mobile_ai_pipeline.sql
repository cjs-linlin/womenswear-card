-- card_mobile_ai_pipeline / contract 2 / 33 application tables / 90 public RPCs.
-- Adds the persistent AI new-arrival pipeline with mobile create/list/get/redraw/retry
-- operations and service-only worker lease/job/product/media operations. Existing
-- migrations stay byte-for-byte unchanged.
BEGIN;
DO $card_mobile_ai_pipeline$
DECLARE
  v_chain integer;
  v_def text;
  v_next text;
  v_marker text;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261229010000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000','20261218010000','20261225010000','20261228010000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 39 OR v_chain <> 39
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261228010000'
      AND name='card_merchant_rename' AND schema_contract_version=2 AND application_table_count=32) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE name='card_mobile_ai_pipeline')
    OR pg_catalog.to_regclass('card_app.merchant_ai_pipelines') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='card_app' AND p.proname='pipeline_v1_public')
        OR (n.nspname='public' AND p.proname='card_mobile_v1_pipeline')) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_GUARD';
  END IF;

  ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_table_count_check;
  ALTER TABLE card_meta.schema_migrations
    ADD CONSTRAINT schema_migrations_table_count_check CHECK(application_table_count BETWEEN 21 AND 33);
  ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_application_table_count_check;
  ALTER TABLE card_meta.schema_migrations
    ADD CONSTRAINT schema_migrations_application_table_count_check CHECK(application_table_count BETWEEN 21 AND 33);

  CREATE TABLE card_app.merchant_ai_pipelines (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL REFERENCES card_app.merchants(id),
    source_video_media_id text COLLATE "C" NOT NULL,
    status text NOT NULL,
    model_id text NOT NULL,
    scene_id text NOT NULL,
    keyframe_media_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
    draft_product_id text COLLATE "C" NULL,
    flat_reservation_id text COLLATE "C" NOT NULL,
    model_reservation_id text COLLATE "C" NOT NULL,
    flat_studio_job_id text COLLATE "C" NULL,
    model_studio_job_id text COLLATE "C" NULL,
    flat_media_id text COLLATE "C" NULL,
    model_media_id text COLLATE "C" NULL,
    generated_name text NULL,
    generated_description text NULL,
    generated_tags jsonb NOT NULL DEFAULT '[]'::jsonb,
    category_id text COLLATE "C" NULL,
    category_confidence double precision NULL,
    failed_step text NULL,
    error_code text NULL,
    error_message text NULL,
    active_op text NULL,
    active_op_status text NULL,
    active_reservation_id text COLLATE "C" NULL,
    active_studio_job_id text COLLATE "C" NULL,
    active_model_id text NULL,
    active_scene_id text NULL,
    active_error text NULL,
    confirmed_at timestamp with time zone NULL,
    lease_owner text NULL,
    lease_expires_at timestamp with time zone NULL,
    attempt_count integer NOT NULL DEFAULT 0,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone NULL,
    CONSTRAINT merchant_ai_pipelines_id_check CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    CONSTRAINT merchant_ai_pipelines_source_check CHECK (source_video_media_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_status_check CHECK (status IN ('queued','extracting','flat_running','copy_running','model_running','pending_confirm','partial_failed','failed')),
    CONSTRAINT merchant_ai_pipelines_model_check CHECK (model_id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT merchant_ai_pipelines_scene_check CHECK (scene_id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT merchant_ai_pipelines_keyframes_check CHECK (pg_catalog.jsonb_typeof(keyframe_media_ids)='array' AND pg_catalog.jsonb_array_length(keyframe_media_ids)<=5),
    CONSTRAINT merchant_ai_pipelines_draft_check CHECK (draft_product_id IS NULL OR draft_product_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_flat_reservation_check CHECK (flat_reservation_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    CONSTRAINT merchant_ai_pipelines_model_reservation_check CHECK (model_reservation_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    CONSTRAINT merchant_ai_pipelines_flat_job_check CHECK (flat_studio_job_id IS NULL OR flat_studio_job_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_model_job_check CHECK (model_studio_job_id IS NULL OR model_studio_job_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_flat_media_check CHECK (flat_media_id IS NULL OR flat_media_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_model_media_check CHECK (model_media_id IS NULL OR model_media_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_tags_check CHECK (pg_catalog.jsonb_typeof(generated_tags)='array' AND pg_catalog.jsonb_array_length(generated_tags)<=10),
    CONSTRAINT merchant_ai_pipelines_category_check CHECK (category_id IS NULL OR category_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_confidence_check CHECK (category_confidence IS NULL OR category_confidence BETWEEN 0 AND 1),
    CONSTRAINT merchant_ai_pipelines_failed_step_check CHECK (failed_step IS NULL OR failed_step IN ('extract','flat','model')),
    CONSTRAINT merchant_ai_pipelines_active_op_check CHECK (active_op IS NULL OR active_op IN ('flat','model')),
    CONSTRAINT merchant_ai_pipelines_active_status_check CHECK (active_op_status IS NULL OR active_op_status IN ('running','failed')),
    CONSTRAINT merchant_ai_pipelines_active_pair_check CHECK ((active_op IS NULL) = (active_op_status IS NULL)),
    CONSTRAINT merchant_ai_pipelines_active_reservation_check CHECK (active_reservation_id IS NULL OR active_reservation_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    CONSTRAINT merchant_ai_pipelines_active_job_check CHECK (active_studio_job_id IS NULL OR active_studio_job_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    CONSTRAINT merchant_ai_pipelines_active_model_check CHECK (active_model_id IS NULL OR active_model_id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT merchant_ai_pipelines_active_scene_check CHECK (active_scene_id IS NULL OR active_scene_id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT merchant_ai_pipelines_lease_check CHECK ((lease_owner IS NULL) = (lease_expires_at IS NULL)),
    CONSTRAINT merchant_ai_pipelines_attempt_check CHECK (attempt_count >= 0)
  );
  CREATE INDEX merchant_ai_pipelines_merchant_idx ON card_app.merchant_ai_pipelines(merchant_id, created_at DESC, id DESC);
  CREATE INDEX merchant_ai_pipelines_status_idx ON card_app.merchant_ai_pipelines(status, created_at, id);
  CREATE INDEX merchant_ai_pipelines_lease_idx ON card_app.merchant_ai_pipelines(lease_expires_at) WHERE lease_owner IS NOT NULL;

  ALTER TABLE card_app.merchant_ai_pipelines ENABLE ROW LEVEL SECURITY;
  CREATE POLICY merchant_ai_pipelines_service ON card_app.merchant_ai_pipelines TO service_role USING(true) WITH CHECK(true);
  REVOKE ALL ON card_app.merchant_ai_pipelines FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON card_app.merchant_ai_pipelines TO service_role;

  SELECT pg_catalog.pg_get_functiondef('card_app.mobile_v1_raise_error(text,text)'::regprocedure) INTO v_def;
  v_marker := $m$('ai_job_conflict','default',409)$m$;
  v_next := pg_catalog.replace(v_def, v_marker, v_marker || $m$,
        ('ai_pipeline_not_found','default',404),
        ('ai_pipeline_conflict','default',409),
        ('ai_pipeline_queue_full','default',429)$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.media_v2_principal(jsonb,jsonb,boolean)'::regprocedure) INTO v_def;
  v_marker := $m$      IF p_service AND p_context->'actor'->>'kind'='service' THEN PERFORM card_app.identity_v1_service(p_context); RETURN 'service'; END IF;$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$      IF p_context->'actor'->>'kind'='service' THEN
        PERFORM card_app.identity_v1_service(p_context);
        IF p_service THEN RETURN 'service'; END IF;
        IF p_manifest->>'kind'='owner' THEN
          IF NOT EXISTS(SELECT 1 FROM card_app.merchants WHERE id=COALESCE(p_manifest->>'merchantId','')) THEN
            PERFORM card_app.raise_business_error('merchant_not_found','default');
          END IF;
          RETURN 'service';
        END IF;
        PERFORM card_app.media_v2_check(false);
        RETURN NULL;
      END IF;$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_FUNCTION';
  END IF;
  EXECUTE v_next;

  CREATE FUNCTION card_app.pipeline_v1_public(p_row card_app.merchant_ai_pipelines) RETURNS jsonb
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
      'flatMediaId',p_row.flat_media_id,'modelMediaId',p_row.model_media_id,
      'generatedName',p_row.generated_name,'generatedDescription',p_row.generated_description,
      'generatedTags',p_row.generated_tags,'categoryId',p_row.category_id,
      'categoryConfidence',p_row.category_confidence,'failedStep',p_row.failed_step,
      'errorCode',p_row.error_code,'errorMessage',p_row.error_message,
      'activeOp',p_row.active_op,'activeOpStatus',p_row.active_op_status,
      'activeModelId',p_row.active_model_id,'activeSceneId',p_row.active_scene_id,
      'activeError',p_row.active_error,'awaitingConfirm',v_awaiting,
      'createdAt',card_app.mobile_v1_iso(p_row.created_at),
      'updatedAt',card_app.mobile_v1_iso(p_row.updated_at),
      'finishedAt',card_app.mobile_v1_iso(p_row.finished_at),
      'product',v_product
    );
  END
  $card_mobile_pipeline_public$;
  REVOKE ALL ON FUNCTION card_app.pipeline_v1_public(card_app.merchant_ai_pipelines) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.pipeline_v1_public(card_app.merchant_ai_pipelines) TO service_role;

  CREATE OR REPLACE FUNCTION public.card_mobile_v1_pipeline(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
  LANGUAGE plpgsql SECURITY INVOKER VOLATILE
  SET search_path = pg_catalog, pg_temp
  SET statement_timeout = '35s'
  SET lock_timeout = '30s'
  AS $card_mobile_pipeline_body$
  DECLARE
    v_op text; v_input jsonb; v_patch jsonb; v_now timestamptz; v_sess jsonb; v_mid text;
    v_row card_app.merchant_ai_pipelines%ROWTYPE;
    v_res_row card_app.merchant_ai_flat_jobs%ROWTYPE;
    v_prod card_app.catalog_products%ROWTYPE;
    v_limit integer; v_used integer; v_quota_date date; v_quota jsonb; v_items jsonb;
    v_flat_res text; v_model_res text; v_active_res text; v_job_id text; v_worker text; v_lease_ms integer;
    v_redraw_op text; v_model text; v_scene text; v_step text; v_reason text; v_refunded boolean; v_released boolean;
    v_res text; v_ref jsonb; v_media_ids jsonb; v_name text; v_desc text; v_category text; v_media text;
    v_product_input jsonb; v_product_id text;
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
    IF v_op NOT IN ('pipeline.create','pipeline.list','pipeline.get','pipeline.redraw','pipeline.retry',
      'internal.claim','internal.heartbeat','internal.update','internal.release','internal.attachJob',
      'internal.refundReservation','internal.createDraftProduct','internal.updateDraftProduct','internal.mediaRef',
      'internal.categories') THEN
      PERFORM card_app.mobile_v1_raise_error('mobile_rpc_invalid','default');
    END IF;

    p_context := card_app.identity_v1_fresh_context(p_context);
    v_now := card_app.identity_v1_context(p_context);

    IF v_op LIKE 'pipeline.%' THEN
      v_sess := card_app.mobile_v1_authorize(p_context);
      v_mid := v_sess->>'merchantId';
      UPDATE card_app.merchant_ai_pipelines p SET confirmed_at=v_now
        WHERE p.merchant_id=v_mid AND p.confirmed_at IS NULL AND p.draft_product_id IS NOT NULL
          AND EXISTS(SELECT 1 FROM card_app.catalog_products c WHERE c.merchant_id=p.merchant_id
            AND c.id=p.draft_product_id AND c.deleted_at IS NULL AND c.archived=false);
    ELSE
      PERFORM card_app.identity_v1_service(p_context);
    END IF;

    IF v_op='pipeline.create' THEN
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
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));

    ELSIF v_op='pipeline.list' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY[]::text[],ARRAY[]::text[]);
      SELECT COALESCE(pg_catalog.jsonb_agg(card_app.pipeline_v1_public(p) ORDER BY p.created_at DESC,p.id DESC),'[]'::jsonb)
        INTO v_items
        FROM (SELECT * FROM card_app.merchant_ai_pipelines WHERE merchant_id=v_mid
          ORDER BY created_at DESC,id DESC LIMIT 100) p;
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('items',v_items,'quota',v_quota));

    ELSIF v_op='pipeline.get' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId'],ARRAY['pipelineId']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_not_found','default');
      END IF;
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.merchant_id=v_mid AND p.id=v_input->>'pipelineId';
      IF NOT FOUND THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_not_found','default'); END IF;
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));

    ELSIF v_op='pipeline.redraw' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','op','modelId','sceneId'],ARRAY['pipelineId','op']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'op') IS DISTINCT FROM 'string'
        OR v_input->>'op' NOT IN ('flat','model') THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF (v_input ? 'modelId' AND (pg_catalog.jsonb_typeof(v_input->'modelId') IS DISTINCT FROM 'string'
          OR (v_input->>'modelId') !~ '^[A-Za-z0-9_-]{1,64}$'))
        OR (v_input ? 'sceneId' AND (pg_catalog.jsonb_typeof(v_input->'sceneId') IS DISTINCT FROM 'string'
          OR (v_input->>'sceneId') !~ '^[A-Za-z0-9_-]{1,64}$')) THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_redraw_op := v_input->>'op';
      IF v_redraw_op='flat' AND (v_input ? 'modelId' OR v_input ? 'sceneId') THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.merchant_id=v_mid AND p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_not_found','default'); END IF;
      IF v_row.confirmed_at IS NOT NULL OR v_row.active_op_status='running'
        OR v_row.status NOT IN ('pending_confirm','partial_failed')
        OR v_row.draft_product_id IS NULL
        OR NOT EXISTS(SELECT 1 FROM card_app.catalog_products c WHERE c.merchant_id=v_mid
          AND c.id=v_row.draft_product_id AND c.deleted_at IS NULL AND c.archived=true) THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      IF v_redraw_op='flat' THEN
        IF pg_catalog.jsonb_array_length(v_row.keyframe_media_ids)=0 THEN
          PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
        END IF;
        v_model := NULL; v_scene := NULL;
      ELSE
        IF v_row.flat_media_id IS NULL OR NOT EXISTS(SELECT 1 FROM card_app.merchant_media m
          WHERE m.merchant_id=v_mid AND m.id=v_row.flat_media_id AND m.kind='image') THEN
          PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
        END IF;
        v_model := COALESCE(v_input->>'modelId',v_row.model_id);
        v_scene := COALESCE(v_input->>'sceneId',v_row.scene_id);
      END IF;
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid FOR UPDATE;
      IF v_limit<=0 THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_not_enabled','default'); END IF;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      IF v_used+1>v_limit THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_exhausted','default'); END IF;
      v_active_res := pg_catalog.gen_random_uuid()::text;
      INSERT INTO card_app.merchant_ai_flat_jobs(reservation_id,merchant_id,quota_date,studio_job_id,state,created_at,updated_at)
        VALUES(v_active_res,v_mid,v_quota_date,NULL,'reserved',v_now,v_now);
      UPDATE card_app.merchant_ai_pipelines SET
        active_op=v_redraw_op, active_op_status='running', active_reservation_id=v_active_res,
        active_studio_job_id=NULL, active_model_id=v_model, active_scene_id=v_scene, active_error=NULL,
        finished_at=NULL, updated_at=v_now
        WHERE id=v_row.id RETURNING * INTO v_row;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));

    ELSIF v_op='pipeline.retry' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId'],ARRAY['pipelineId']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_not_found','default');
      END IF;
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.merchant_id=v_mid AND p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_not_found','default'); END IF;
      IF v_row.status<>'failed' OR v_row.active_op_status='running' THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      IF pg_catalog.jsonb_array_length(v_row.keyframe_media_ids)=0
        AND NOT EXISTS(SELECT 1 FROM card_app.merchant_media m WHERE m.merchant_id=v_mid
          AND m.id=v_row.source_video_media_id AND m.kind='video') THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_mid FOR UPDATE;
      IF v_limit<=0 THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_not_enabled','default'); END IF;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      IF v_used+2>v_limit THEN PERFORM card_app.mobile_v1_raise_error('ai_quota_exhausted','default'); END IF;
      v_flat_res := pg_catalog.gen_random_uuid()::text;
      v_model_res := pg_catalog.gen_random_uuid()::text;
      INSERT INTO card_app.merchant_ai_flat_jobs(reservation_id,merchant_id,quota_date,studio_job_id,state,created_at,updated_at)
        VALUES(v_flat_res,v_mid,v_quota_date,NULL,'reserved',v_now,v_now),
              (v_model_res,v_mid,v_quota_date,NULL,'reserved',v_now,v_now);
      UPDATE card_app.merchant_ai_pipelines SET
        status='queued', flat_reservation_id=v_flat_res, model_reservation_id=v_model_res,
        flat_studio_job_id=NULL, model_studio_job_id=NULL, flat_media_id=NULL, model_media_id=NULL,
        generated_name=NULL, generated_description=NULL, generated_tags='[]'::jsonb,
        category_id=NULL, category_confidence=NULL, failed_step=NULL, error_code=NULL, error_message=NULL,
        active_op=NULL, active_op_status=NULL, active_reservation_id=NULL, active_studio_job_id=NULL,
        active_model_id=NULL, active_scene_id=NULL, active_error=NULL, confirmed_at=NULL,
        finished_at=NULL, updated_at=v_now
        WHERE id=v_row.id RETURNING * INTO v_row;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_mid AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',card_app.pipeline_v1_public(v_row),'quota',v_quota));

    ELSIF v_op='internal.claim' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['workerId','leaseMs'],ARRAY['workerId','leaseMs']);
      IF pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'leaseMs') IS DISTINCT FROM 'number'
        OR pg_catalog.trunc((v_input->>'leaseMs')::numeric)<>(v_input->>'leaseMs')::numeric
        OR (v_input->>'leaseMs')::numeric<1000 OR (v_input->>'leaseMs')::numeric>600000 THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_worker := v_input->>'workerId'; v_lease_ms := (v_input->>'leaseMs')::integer;
      PERFORM pg_catalog.pg_advisory_xact_lock(8042026122901::bigint);
      UPDATE card_app.merchant_ai_pipelines SET lease_owner=NULL, lease_expires_at=NULL
        WHERE lease_owner IS NOT NULL AND lease_expires_at<=v_now;
      IF EXISTS(SELECT 1 FROM card_app.merchant_ai_pipelines WHERE lease_owner IS NOT NULL) THEN
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
          pg_catalog.jsonb_build_object('claimed',false,'pipeline',NULL));
      END IF;
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.status IN ('extracting','flat_running','copy_running','model_running') OR p.active_op_status='running'
        ORDER BY p.updated_at ASC,p.id ASC LIMIT 1 FOR UPDATE;
      IF NOT FOUND THEN
        SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
          WHERE p.status='queued' ORDER BY p.created_at ASC,p.id ASC LIMIT 1 FOR UPDATE;
      END IF;
      IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
          pg_catalog.jsonb_build_object('claimed',false,'pipeline',NULL));
      END IF;
      UPDATE card_app.merchant_ai_pipelines SET lease_owner=v_worker,
        lease_expires_at=v_now+(v_lease_ms*interval '1 millisecond'), attempt_count=attempt_count+1
        WHERE id=v_row.id RETURNING * INTO v_row;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('claimed',true,'pipeline',
          card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
            'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
            'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
            'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
            'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
            'attemptCount',v_row.attempt_count)));

    ELSIF v_op='internal.heartbeat' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','workerId','leaseMs'],ARRAY['pipelineId','workerId','leaseMs']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'leaseMs') IS DISTINCT FROM 'number'
        OR pg_catalog.trunc((v_input->>'leaseMs')::numeric)<>(v_input->>'leaseMs')::numeric
        OR (v_input->>'leaseMs')::numeric<1000 OR (v_input->>'leaseMs')::numeric>600000 THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_worker := v_input->>'workerId'; v_lease_ms := (v_input->>'leaseMs')::integer;
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND OR v_row.lease_owner IS DISTINCT FROM v_worker
        OR v_row.lease_expires_at IS NULL OR v_row.lease_expires_at<=v_now THEN
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
          pg_catalog.jsonb_build_object('alive',false,'leaseExpiresAt',NULL));
      END IF;
      UPDATE card_app.merchant_ai_pipelines SET lease_expires_at=v_now+(v_lease_ms*interval '1 millisecond')
        WHERE id=v_row.id RETURNING * INTO v_row;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('alive',true,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at)));

    ELSIF v_op='internal.update' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','workerId','patch'],ARRAY['pipelineId','workerId','patch']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'patch') IS DISTINCT FROM 'object' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_worker := v_input->>'workerId'; v_patch := v_input->'patch';
      IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(v_patch) k WHERE k NOT IN (
        'status','keyframeMediaIds','flatMediaId','modelMediaId','generatedName','generatedDescription',
        'generatedTags','categoryId','categoryConfidence','failedStep','errorCode','errorMessage',
        'modelId','sceneId','activeOp','activeOpStatus','activeReservationId','activeStudioJobId',
        'activeModelId','activeSceneId','activeError')) THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND OR v_row.lease_owner IS DISTINCT FROM v_worker
        OR v_row.lease_expires_at IS NULL OR v_row.lease_expires_at<=v_now THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      IF v_patch ? 'status' AND (pg_catalog.jsonb_typeof(v_patch->'status') IS DISTINCT FROM 'string'
        OR v_patch->>'status' NOT IN ('queued','extracting','flat_running','copy_running','model_running','pending_confirm','partial_failed','failed')) THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF v_patch ? 'keyframeMediaIds' THEN
        IF pg_catalog.jsonb_typeof(v_patch->'keyframeMediaIds') IS DISTINCT FROM 'array'
          OR pg_catalog.jsonb_array_length(v_patch->'keyframeMediaIds')>5 THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
        IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_patch->'keyframeMediaIds') e(item)
          WHERE pg_catalog.jsonb_typeof(item) IS DISTINCT FROM 'string'
            OR (item#>>'{}') !~ '^[A-Za-z0-9_-]{1,128}$'
            OR NOT EXISTS(SELECT 1 FROM card_app.merchant_media m WHERE m.merchant_id=v_row.merchant_id
              AND m.id=item#>>'{}' AND m.kind='image')) THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'flatMediaId' AND v_patch->'flatMediaId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'flatMediaId') IS DISTINCT FROM 'string'
          OR NOT EXISTS(SELECT 1 FROM card_app.merchant_media m WHERE m.merchant_id=v_row.merchant_id
            AND m.id=v_patch->>'flatMediaId' AND m.kind='image') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'modelMediaId' AND v_patch->'modelMediaId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'modelMediaId') IS DISTINCT FROM 'string'
          OR NOT EXISTS(SELECT 1 FROM card_app.merchant_media m WHERE m.merchant_id=v_row.merchant_id
            AND m.id=v_patch->>'modelMediaId' AND m.kind='image') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'generatedName' AND v_patch->'generatedName'<>'null'::jsonb THEN
        PERFORM card_app.content_v1_text(v_patch->'generatedName',100,true);
      END IF;
      IF v_patch ? 'generatedDescription' AND v_patch->'generatedDescription'<>'null'::jsonb THEN
        PERFORM card_app.content_v1_text(v_patch->'generatedDescription',1000,false);
      END IF;
      IF v_patch ? 'generatedTags' THEN
        IF pg_catalog.jsonb_typeof(v_patch->'generatedTags') IS DISTINCT FROM 'array'
          OR pg_catalog.jsonb_array_length(v_patch->'generatedTags')>10
          OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_array_elements(v_patch->'generatedTags') e(item)
            WHERE pg_catalog.jsonb_typeof(item) IS DISTINCT FROM 'string'
              OR card_app.identity_v1_utf16_length(item#>>'{}')>30
              OR card_app.identity_v1_trim(item#>>'{}')<>item#>>'{}') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'categoryId' AND v_patch->'categoryId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'categoryId') IS DISTINCT FROM 'string'
          OR v_patch->>'categoryId' !~ '^[A-Za-z0-9_-]{1,128}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'categoryConfidence' AND v_patch->'categoryConfidence'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'categoryConfidence') IS DISTINCT FROM 'number'
          OR (v_patch->>'categoryConfidence')::numeric<0 OR (v_patch->>'categoryConfidence')::numeric>1 THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'failedStep' AND v_patch->'failedStep'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'failedStep') IS DISTINCT FROM 'string'
          OR v_patch->>'failedStep' NOT IN ('extract','flat','model') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'errorCode' AND v_patch->'errorCode'<>'null'::jsonb THEN
        PERFORM card_app.content_v1_text(v_patch->'errorCode',100,false);
      END IF;
      IF v_patch ? 'errorMessage' AND v_patch->'errorMessage'<>'null'::jsonb THEN
        PERFORM card_app.content_v1_text(v_patch->'errorMessage',500,false);
      END IF;
      IF v_patch ? 'modelId' AND (pg_catalog.jsonb_typeof(v_patch->'modelId') IS DISTINCT FROM 'string'
        OR v_patch->>'modelId' !~ '^[A-Za-z0-9_-]{1,64}$') THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF v_patch ? 'sceneId' AND (pg_catalog.jsonb_typeof(v_patch->'sceneId') IS DISTINCT FROM 'string'
        OR v_patch->>'sceneId' !~ '^[A-Za-z0-9_-]{1,64}$') THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF v_patch ? 'activeOp' AND v_patch->'activeOp'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeOp') IS DISTINCT FROM 'string'
          OR v_patch->>'activeOp' NOT IN ('flat','model') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activeOpStatus' AND v_patch->'activeOpStatus'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeOpStatus') IS DISTINCT FROM 'string'
          OR v_patch->>'activeOpStatus' NOT IN ('running','failed') THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activeReservationId' AND v_patch->'activeReservationId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeReservationId') IS DISTINCT FROM 'string'
          OR v_patch->>'activeReservationId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activeStudioJobId' AND v_patch->'activeStudioJobId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeStudioJobId') IS DISTINCT FROM 'string'
          OR v_patch->>'activeStudioJobId' !~ '^[A-Za-z0-9_-]{1,128}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activeModelId' AND v_patch->'activeModelId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeModelId') IS DISTINCT FROM 'string'
          OR v_patch->>'activeModelId' !~ '^[A-Za-z0-9_-]{1,64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activeSceneId' AND v_patch->'activeSceneId'<>'null'::jsonb THEN
        IF pg_catalog.jsonb_typeof(v_patch->'activeSceneId') IS DISTINCT FROM 'string'
          OR v_patch->>'activeSceneId' !~ '^[A-Za-z0-9_-]{1,64}$' THEN
          PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
        END IF;
      END IF;
      IF v_patch ? 'activeError' AND v_patch->'activeError'<>'null'::jsonb THEN
        PERFORM card_app.content_v1_text(v_patch->'activeError',500,false);
      END IF;
      UPDATE card_app.merchant_ai_pipelines SET
        status=CASE WHEN v_patch ? 'status' THEN v_patch->>'status' ELSE status END,
        keyframe_media_ids=CASE WHEN v_patch ? 'keyframeMediaIds' THEN v_patch->'keyframeMediaIds' ELSE keyframe_media_ids END,
        flat_media_id=CASE WHEN v_patch ? 'flatMediaId' THEN v_patch->>'flatMediaId' ELSE flat_media_id END,
        model_media_id=CASE WHEN v_patch ? 'modelMediaId' THEN v_patch->>'modelMediaId' ELSE model_media_id END,
        generated_name=CASE WHEN v_patch ? 'generatedName' THEN v_patch->>'generatedName' ELSE generated_name END,
        generated_description=CASE WHEN v_patch ? 'generatedDescription' THEN v_patch->>'generatedDescription' ELSE generated_description END,
        generated_tags=CASE WHEN v_patch ? 'generatedTags' THEN v_patch->'generatedTags' ELSE generated_tags END,
        category_id=CASE WHEN v_patch ? 'categoryId' THEN v_patch->>'categoryId' ELSE category_id END,
        category_confidence=CASE WHEN v_patch ? 'categoryConfidence' THEN (v_patch->>'categoryConfidence')::double precision ELSE category_confidence END,
        failed_step=CASE WHEN v_patch ? 'failedStep' THEN v_patch->>'failedStep' ELSE failed_step END,
        error_code=CASE WHEN v_patch ? 'errorCode' THEN v_patch->>'errorCode' ELSE error_code END,
        error_message=CASE WHEN v_patch ? 'errorMessage' THEN v_patch->>'errorMessage' ELSE error_message END,
        model_id=CASE WHEN v_patch ? 'modelId' THEN v_patch->>'modelId' ELSE model_id END,
        scene_id=CASE WHEN v_patch ? 'sceneId' THEN v_patch->>'sceneId' ELSE scene_id END,
        active_op=CASE WHEN v_patch ? 'activeOp' THEN v_patch->>'activeOp' ELSE active_op END,
        active_op_status=CASE WHEN v_patch ? 'activeOpStatus' THEN v_patch->>'activeOpStatus' ELSE active_op_status END,
        active_reservation_id=CASE WHEN v_patch ? 'activeReservationId' THEN v_patch->>'activeReservationId' ELSE active_reservation_id END,
        active_studio_job_id=CASE WHEN v_patch ? 'activeStudioJobId' THEN v_patch->>'activeStudioJobId' ELSE active_studio_job_id END,
        active_model_id=CASE WHEN v_patch ? 'activeModelId' THEN v_patch->>'activeModelId' ELSE active_model_id END,
        active_scene_id=CASE WHEN v_patch ? 'activeSceneId' THEN v_patch->>'activeSceneId' ELSE active_scene_id END,
        active_error=CASE WHEN v_patch ? 'activeError' THEN v_patch->>'activeError' ELSE active_error END,
        updated_at=v_now
        WHERE id=v_row.id RETURNING * INTO v_row;
      UPDATE card_app.merchant_ai_pipelines SET finished_at=CASE WHEN status IN ('pending_confirm','partial_failed','failed')
        AND COALESCE(active_op_status,'')<>'running' THEN v_now ELSE NULL END
        WHERE id=v_row.id RETURNING * INTO v_row;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',
          card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
            'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
            'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
            'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
            'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
            'attemptCount',v_row.attempt_count)));

    ELSIF v_op='internal.release' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','workerId'],ARRAY['pipelineId','workerId']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_worker := v_input->>'workerId';
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_not_found','default'); END IF;
      v_released := false;
      IF v_row.lease_owner=v_worker AND v_row.lease_expires_at IS NOT NULL AND v_row.lease_expires_at>v_now THEN
        UPDATE card_app.merchant_ai_pipelines SET lease_owner=NULL, lease_expires_at=NULL
          WHERE id=v_row.id RETURNING * INTO v_row;
        v_released := true;
      END IF;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('released',v_released,'pipeline',
          card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
            'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
            'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
            'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
            'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
            'attemptCount',v_row.attempt_count)));

    ELSIF v_op='internal.attachJob' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','workerId','step','jobId'],ARRAY['pipelineId','workerId','step','jobId']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'step') IS DISTINCT FROM 'string'
        OR v_input->>'step' NOT IN ('flat','model','active')
        OR pg_catalog.jsonb_typeof(v_input->'jobId') IS DISTINCT FROM 'string'
        OR (v_input->>'jobId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_worker := v_input->>'workerId'; v_step := v_input->>'step'; v_job_id := v_input->>'jobId';
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND OR v_row.lease_owner IS DISTINCT FROM v_worker
        OR v_row.lease_expires_at IS NULL OR v_row.lease_expires_at<=v_now THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      IF v_step='flat' THEN v_res:=v_row.flat_reservation_id;
      ELSIF v_step='model' THEN v_res:=v_row.model_reservation_id;
      ELSE v_res:=v_row.active_reservation_id; END IF;
      IF v_res IS NULL THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default'); END IF;
      IF EXISTS(SELECT 1 FROM card_app.merchant_ai_flat_jobs j WHERE j.merchant_id=v_row.merchant_id
        AND j.studio_job_id=v_job_id AND j.reservation_id<>v_res) THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_conflict','default');
      END IF;
      SELECT * INTO v_res_row FROM card_app.merchant_ai_flat_jobs j
        WHERE j.reservation_id=v_res AND j.merchant_id=v_row.merchant_id FOR UPDATE;
      IF NOT FOUND THEN PERFORM card_app.mobile_v1_raise_error('ai_reservation_not_found','default'); END IF;
      IF v_res_row.state<>'reserved' OR (v_res_row.studio_job_id IS NOT NULL AND v_res_row.studio_job_id<>v_job_id) THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_conflict','default');
      END IF;
      IF (v_step='flat' AND v_row.flat_studio_job_id IS NOT NULL AND v_row.flat_studio_job_id<>v_job_id)
        OR (v_step='model' AND v_row.model_studio_job_id IS NOT NULL AND v_row.model_studio_job_id<>v_job_id)
        OR (v_step='active' AND v_row.active_studio_job_id IS NOT NULL AND v_row.active_studio_job_id<>v_job_id) THEN
        PERFORM card_app.mobile_v1_raise_error('ai_job_conflict','default');
      END IF;
      IF v_res_row.studio_job_id IS NULL THEN
        UPDATE card_app.merchant_ai_flat_jobs SET studio_job_id=v_job_id, updated_at=v_now
          WHERE reservation_id=v_res AND merchant_id=v_row.merchant_id;
      END IF;
      IF v_step='flat' THEN
        IF v_row.flat_studio_job_id IS DISTINCT FROM v_job_id THEN
          UPDATE card_app.merchant_ai_pipelines SET flat_studio_job_id=v_job_id, updated_at=v_now
            WHERE id=v_row.id RETURNING * INTO v_row;
        END IF;
      ELSIF v_step='model' THEN
        IF v_row.model_studio_job_id IS DISTINCT FROM v_job_id THEN
          UPDATE card_app.merchant_ai_pipelines SET model_studio_job_id=v_job_id, updated_at=v_now
            WHERE id=v_row.id RETURNING * INTO v_row;
        END IF;
      ELSE
        IF v_row.active_studio_job_id IS DISTINCT FROM v_job_id THEN
          UPDATE card_app.merchant_ai_pipelines SET active_studio_job_id=v_job_id, updated_at=v_now
            WHERE id=v_row.id RETURNING * INTO v_row;
        END IF;
      END IF;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',
          card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
            'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
            'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
            'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
            'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
            'attemptCount',v_row.attempt_count)));

    ELSIF v_op='internal.refundReservation' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','workerId','step','reason'],ARRAY['pipelineId','workerId','step']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'step') IS DISTINCT FROM 'string'
        OR v_input->>'step' NOT IN ('flat','model','active') THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF v_input ? 'reason' AND v_input->'reason'<>'null'::jsonb THEN
        v_reason := card_app.content_v1_text(v_input->'reason',200,false);
      ELSE v_reason := NULL; END IF;
      v_worker := v_input->>'workerId'; v_step := v_input->>'step';
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND OR v_row.lease_owner IS DISTINCT FROM v_worker
        OR v_row.lease_expires_at IS NULL OR v_row.lease_expires_at<=v_now THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      IF v_step='flat' THEN v_res:=v_row.flat_reservation_id;
      ELSIF v_step='model' THEN v_res:=v_row.model_reservation_id;
      ELSE v_res:=v_row.active_reservation_id; END IF;
      IF v_res IS NULL THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default'); END IF;
      UPDATE card_app.merchant_ai_flat_jobs SET state='refunded', updated_at=v_now
        WHERE reservation_id=v_res AND merchant_id=v_row.merchant_id AND state='reserved';
      v_refunded := FOUND;
      IF v_step='active' THEN
        UPDATE card_app.merchant_ai_pipelines SET active_reservation_id=NULL, active_studio_job_id=NULL,
          active_op_status='failed', active_error=COALESCE(v_reason,'图片生成失败，已退还 1 次额度。'),
          finished_at=v_now, updated_at=v_now
          WHERE id=v_row.id RETURNING * INTO v_row;
      ELSE
        UPDATE card_app.merchant_ai_pipelines SET updated_at=v_now WHERE id=v_row.id RETURNING * INTO v_row;
      END IF;
      SELECT m.ai_flat_daily_limit INTO v_limit FROM card_app.merchants m WHERE m.id=v_row.merchant_id;
      v_quota_date := (v_now AT TIME ZONE 'Asia/Shanghai')::date;
      SELECT count(*) INTO v_used FROM card_app.merchant_ai_flat_jobs j
        WHERE j.merchant_id=v_row.merchant_id AND j.quota_date=v_quota_date AND j.state='reserved';
      v_quota := pg_catalog.jsonb_build_object('enabled',v_limit>0,'dailyLimit',v_limit,
        'usedToday',v_used,'remainingToday',GREATEST(0,v_limit-v_used));
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('refunded',v_refunded,'quota',v_quota,'pipeline',
          card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
            'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
            'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
            'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
            'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
            'attemptCount',v_row.attempt_count)));

    ELSIF v_op='internal.createDraftProduct' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','workerId','name','description','mediaIds'],ARRAY['pipelineId','workerId']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_worker := v_input->>'workerId';
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND OR v_row.lease_owner IS DISTINCT FROM v_worker
        OR v_row.lease_expires_at IS NULL OR v_row.lease_expires_at<=v_now THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      IF v_row.draft_product_id IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
          pg_catalog.jsonb_build_object('pipeline',
            card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
              'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
              'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
              'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
              'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
              'attemptCount',v_row.attempt_count)));
      END IF;
      IF v_row.flat_media_id IS NULL THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      v_media_ids := CASE WHEN v_input ? 'mediaIds' THEN v_input->'mediaIds'
        ELSE pg_catalog.jsonb_build_array(v_row.flat_media_id) END;
      PERFORM card_app.content_v1_ids(v_media_ids,9,true);
      PERFORM card_app.content_v1_assets(v_row.merchant_id,v_media_ids,'image');
      v_name := CASE WHEN v_input ? 'name' THEN card_app.content_v1_text(v_input->'name',100,true)
        ELSE 'AI 上新款' END;
      v_desc := CASE WHEN v_input ? 'description' THEN card_app.content_v1_text(v_input->'description',1000,false)
        ELSE '' END;
      v_product_input := pg_catalog.jsonb_build_object('name',v_name,'sku','','description',v_desc,
        'categoryId',NULL,'tagIds','[]'::jsonb,'mediaIds',v_media_ids);
      PERFORM card_app.content_v1_product_input(v_product_input);
      v_product_id := pg_catalog.gen_random_uuid()::text;
      INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,archived,created_at)
        VALUES(v_product_id,v_row.merchant_id,v_name,'',v_desc,NULL,v_media_ids,'[]'::jsonb,true,v_now);
      UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_row.merchant_id;
      UPDATE card_app.merchant_ai_pipelines SET draft_product_id=v_product_id, updated_at=v_now
        WHERE id=v_row.id RETURNING * INTO v_row;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',
          card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
            'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
            'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
            'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
            'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
            'attemptCount',v_row.attempt_count)));

    ELSIF v_op='internal.updateDraftProduct' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['pipelineId','workerId','name','description','categoryId','mediaIds'],
        ARRAY['pipelineId','workerId']);
      IF pg_catalog.jsonb_typeof(v_input->'pipelineId') IS DISTINCT FROM 'string'
        OR (v_input->>'pipelineId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'workerId') IS DISTINCT FROM 'string'
        OR (v_input->>'workerId') !~ '^[A-Za-z0-9_.:-]{1,128}$'
        OR NOT (v_input ? 'name' OR v_input ? 'description' OR v_input ? 'categoryId' OR v_input ? 'mediaIds') THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      v_worker := v_input->>'workerId';
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.id=v_input->>'pipelineId' FOR UPDATE;
      IF NOT FOUND OR v_row.lease_owner IS DISTINCT FROM v_worker
        OR v_row.lease_expires_at IS NULL OR v_row.lease_expires_at<=v_now THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      IF v_row.draft_product_id IS NULL THEN
        PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default');
      END IF;
      SELECT * INTO v_prod FROM card_app.catalog_products c
        WHERE c.merchant_id=v_row.merchant_id AND c.id=v_row.draft_product_id AND c.deleted_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default'); END IF;
      v_name := CASE WHEN v_input ? 'name' THEN card_app.content_v1_text(v_input->'name',100,true) ELSE v_prod.name END;
      v_desc := CASE WHEN v_input ? 'description' THEN card_app.content_v1_text(v_input->'description',1000,false) ELSE v_prod.description END;
      v_category := v_prod.category_id;
      IF v_input ? 'categoryId' THEN
        IF v_input->'categoryId'='null'::jsonb THEN v_category := NULL;
        ELSE
          v_category := card_app.content_v1_text(v_input->'categoryId',128,true);
          IF v_category !~ '^[A-Za-z0-9_-]+$' OR NOT EXISTS(SELECT 1 FROM card_app.catalog_terms t
            WHERE t.merchant_id=v_row.merchant_id AND t.kind='category' AND t.id=v_category) THEN
            PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
          END IF;
        END IF;
      END IF;
      v_media_ids := CASE WHEN v_input ? 'mediaIds' THEN card_app.content_v1_ids(v_input->'mediaIds',9,true) ELSE v_prod.media_ids END;
      PERFORM card_app.content_v1_assets(v_row.merchant_id,v_media_ids,'image');
      v_product_input := pg_catalog.jsonb_build_object('name',v_name,'sku',v_prod.sku,'description',v_desc,
        'categoryId',COALESCE(pg_catalog.to_jsonb(v_category),'null'::jsonb),'tagIds',v_prod.tag_ids,'mediaIds',v_media_ids);
      PERFORM card_app.content_v1_product_input(v_product_input);
      UPDATE card_app.catalog_products SET name=v_name, description=v_desc, category_id=v_category, media_ids=v_media_ids
        WHERE merchant_id=v_row.merchant_id AND id=v_row.draft_product_id AND deleted_at IS NULL;
      IF NOT FOUND THEN PERFORM card_app.mobile_v1_raise_error('ai_pipeline_conflict','default'); END IF;
      UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=v_row.merchant_id;
      UPDATE card_app.merchant_ai_pipelines SET updated_at=v_now WHERE id=v_row.id RETURNING * INTO v_row;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('pipeline',
          card_app.pipeline_v1_public(v_row)||pg_catalog.jsonb_build_object(
            'flatReservationId',v_row.flat_reservation_id,'modelReservationId',v_row.model_reservation_id,
            'flatStudioJobId',v_row.flat_studio_job_id,'modelStudioJobId',v_row.model_studio_job_id,
            'activeReservationId',v_row.active_reservation_id,'activeStudioJobId',v_row.active_studio_job_id,
            'leaseOwner',v_row.lease_owner,'leaseExpiresAt',card_app.mobile_v1_iso(v_row.lease_expires_at),
            'attemptCount',v_row.attempt_count)));

    ELSIF v_op='internal.categories' THEN
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['merchantId'],ARRAY['merchantId']);
      IF pg_catalog.jsonb_typeof(v_input->'merchantId') IS DISTINCT FROM 'string'
        OR (v_input->>'merchantId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      IF NOT EXISTS(SELECT 1 FROM card_app.merchants m WHERE m.id=v_input->>'merchantId') THEN
        PERFORM card_app.raise_business_error('merchant_not_found','default');
      END IF;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('items',card_app.content_v1_terms(v_input->>'merchantId','categories')));

    ELSE
      PERFORM card_app.mobile_v1_shape(v_input,ARRAY['merchantId','mediaId'],ARRAY['merchantId','mediaId']);
      IF pg_catalog.jsonb_typeof(v_input->'merchantId') IS DISTINCT FROM 'string'
        OR (v_input->>'merchantId') !~ '^[A-Za-z0-9_-]{1,128}$'
        OR pg_catalog.jsonb_typeof(v_input->'mediaId') IS DISTINCT FROM 'string'
        OR (v_input->>'mediaId') !~ '^[A-Za-z0-9_-]{1,128}$' THEN
        PERFORM card_app.mobile_v1_raise_error('invalid_mobile_input','default');
      END IF;
      SELECT m.objects->'main' INTO v_ref FROM card_app.merchant_media m
        WHERE m.merchant_id=v_input->>'merchantId' AND m.id=v_input->>'mediaId';
      IF v_ref IS NULL THEN PERFORM card_app.raise_business_error('media_not_found','media_missing'); END IF;
      RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
        pg_catalog.jsonb_build_object('ref',v_ref));
    END IF;
  END
  $card_mobile_pipeline_body$;
  REVOKE ALL ON FUNCTION public.card_mobile_v1_pipeline(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_mobile_v1_pipeline(jsonb, jsonb, jsonb) TO service_role;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"20261228010000"]'::jsonb$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$"20261228010000", "20261229010000"]'::jsonb$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$count(*)=32 AND bool_and(c.relrowsecurity)$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$count(*)=33 AND bool_and(c.relrowsecurity)$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$count(*)=89 AND bool_and(NOT p.prosecdef$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$count(*)=90 AND bool_and(NOT p.prosecdef$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$ARRAY['card_app.merchant_ai_flat_jobs','card_app.merchant_mobile_credentials','card_app.merchant_mobile_sessions','card_app.mobile_featured_links']$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$ARRAY['card_app.merchant_ai_flat_jobs','card_app.merchant_ai_pipelines','card_app.merchant_mobile_credentials','card_app.merchant_mobile_sessions','card_app.mobile_featured_links']$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$ct.relname IN ('merchant_ai_flat_jobs','merchant_mobile_credentials','merchant_mobile_sessions','mobile_featured_links')$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$ct.relname IN ('merchant_ai_flat_jobs','merchant_ai_pipelines','merchant_mobile_credentials','merchant_mobile_sessions','mobile_featured_links')$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$'[["merchant_ai_flat_jobs","merchant_ai_flat_jobs_merchant_job_unique"],["merchant_ai_flat_jobs","merchant_ai_flat_jobs_pkey"],["merchant_ai_flat_jobs","mobile_ai_jobs_quota_date"],["merchant_mobile_credentials","merchant_mobile_credentials_phone_key"]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$'[["merchant_ai_flat_jobs","merchant_ai_flat_jobs_merchant_job_unique"],["merchant_ai_flat_jobs","merchant_ai_flat_jobs_pkey"],["merchant_ai_flat_jobs","mobile_ai_jobs_quota_date"],["merchant_ai_pipelines","merchant_ai_pipelines_lease_idx"],["merchant_ai_pipelines","merchant_ai_pipelines_merchant_idx"],["merchant_ai_pipelines","merchant_ai_pipelines_pkey"],["merchant_ai_pipelines","merchant_ai_pipelines_status_idx"],["merchant_mobile_credentials","merchant_mobile_credentials_phone_key"]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_READINESS';
  END IF;
  v_def := v_next;
  v_marker := $m$'rpcCount',89,'tableCount',32$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$'rpcCount',90,'tableCount',33$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_READINESS';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"card_mobile_v1_command(p_context jsonb, p_args jsonb, p_request jsonb)", "card_mobile_v1_read(p_context jsonb, p_args jsonb)"$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$"card_mobile_v1_command(p_context jsonb, p_args jsonb, p_request jsonb)", "card_mobile_v1_pipeline(p_context jsonb, p_args jsonb, p_request jsonb)", "card_mobile_v1_read(p_context jsonb, p_args jsonb)"$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m$"mobile_v1_utf16_prefix(p_value text, p_limit integer)", "raise_business_error(p_code text, p_message_key text)"$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$"mobile_v1_utf16_prefix(p_value text, p_limit integer)", "pipeline_v1_public(p_row card_app.merchant_ai_pipelines)", "raise_business_error(p_code text, p_message_key text)"$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m$"card_app.merchant_ai_flat_jobs", "card_app.merchant_media"$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m$"card_app.merchant_ai_flat_jobs", "card_app.merchant_ai_pipelines", "card_app.merchant_media"$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m${"name": "card_merchant_rename", "version": "20261228010000", "application_table_count": 32, "schema_contract_version": 2}]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"name": "card_merchant_rename", "version": "20261228010000", "application_table_count": 32, "schema_contract_version": 2}, {"name": "card_mobile_ai_pipeline", "version": "20261229010000", "application_table_count": 33, "schema_contract_version": 2}]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m${"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_command", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_command", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}, {"args": "p_context jsonb, p_args jsonb, p_request jsonb", "name": "card_mobile_v1_pipeline", "config": ["search_path=pg_catalog, pg_temp", "statement_timeout=35s", "lock_timeout=30s"], "namespace": "public", "volatility": "v"}$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_MANIFEST';
  END IF;
  v_def := v_next;
  v_marker := $m${"args": "p_value text, p_limit integer", "name": "mobile_v1_utf16_prefix", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "i"}, {"args": "p_code text, p_message_key text", "name": "raise_business_error"$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"args": "p_value text, p_limit integer", "name": "mobile_v1_utf16_prefix", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "i"}, {"args": "p_row card_app.merchant_ai_pipelines", "name": "pipeline_v1_public", "config": ["search_path=pg_catalog, pg_temp"], "namespace": "card_app", "volatility": "s"}, {"args": "p_code text, p_message_key text", "name": "raise_business_error"$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_MANIFEST';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261229010000','card_mobile_ai_pipeline',2,33);
END
$card_mobile_ai_pipeline$;
COMMIT;
