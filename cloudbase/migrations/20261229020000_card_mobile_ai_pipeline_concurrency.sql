-- card_mobile_ai_pipeline_concurrency / contract 2 / 33 application tables / 90 public RPCs.
-- Raises the per-merchant pipeline claim limit from one leased pipeline to three.
-- Existing migrations stay byte-for-byte unchanged.
BEGIN;
DO $card_mobile_ai_pipeline_concurrency$
DECLARE
  v_chain integer;
  v_def text;
  v_next text;
  v_marker text;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_CONCURRENCY_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261229020000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000','20261218010000','20261225010000','20261228010000','20261229010000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 40 OR v_chain <> 40
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261229010000'
      AND name='card_mobile_ai_pipeline' AND schema_contract_version=2 AND application_table_count=33) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_CONCURRENCY_GUARD';
  END IF;
  IF pg_catalog.to_regprocedure('public.card_mobile_v1_pipeline(jsonb,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_CONCURRENCY_GUARD';
  END IF;

  SELECT pg_catalog.pg_get_functiondef('public.card_mobile_v1_pipeline(jsonb,jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$      IF EXISTS(SELECT 1 FROM card_app.merchant_ai_pipelines WHERE lease_owner IS NOT NULL) THEN
        RETURN pg_catalog.jsonb_build_object('schemaVersion',1,'operation',v_op,'value',
          pg_catalog.jsonb_build_object('claimed',false,'pipeline',NULL));
      END IF;
      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.status IN ('extracting','flat_running','copy_running','model_running') OR p.active_op_status='running'
        ORDER BY p.updated_at ASC,p.id ASC LIMIT 1 FOR UPDATE;
      IF NOT FOUND THEN
        SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
          WHERE p.status='queued' ORDER BY p.created_at ASC,p.id ASC LIMIT 1 FOR UPDATE;
      END IF;$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$      SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
        WHERE p.lease_owner IS NULL
          AND (SELECT count(*) FROM card_app.merchant_ai_pipelines l
            WHERE l.merchant_id=p.merchant_id AND l.lease_owner IS NOT NULL) < 3
          AND (p.status IN ('extracting','flat_running','copy_running','model_running') OR p.active_op_status='running')
        ORDER BY p.updated_at ASC,p.id ASC LIMIT 1 FOR UPDATE;
      IF NOT FOUND THEN
        SELECT * INTO v_row FROM card_app.merchant_ai_pipelines p
          WHERE p.lease_owner IS NULL
            AND (SELECT count(*) FROM card_app.merchant_ai_pipelines l
              WHERE l.merchant_id=p.merchant_id AND l.lease_owner IS NOT NULL) < 3
            AND p.status='queued' ORDER BY p.created_at ASC,p.id ASC LIMIT 1 FOR UPDATE;
      END IF;$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_CONCURRENCY_CLAIM';
  END IF;
  v_def := v_next;
  EXECUTE v_def;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m$"20261229010000"]'::jsonb$m$;
  v_next := pg_catalog.replace(v_def, v_marker, $m$"20261229010000", "20261229020000"]'::jsonb$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_CONCURRENCY_READINESS';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := $m${"name": "card_mobile_ai_pipeline", "version": "20261229010000", "application_table_count": 33, "schema_contract_version": 2}]$m$;
  v_next := pg_catalog.replace(v_def, v_marker,
    $m${"name": "card_mobile_ai_pipeline", "version": "20261229010000", "application_table_count": 33, "schema_contract_version": 2}, {"name": "card_mobile_ai_pipeline_concurrency", "version": "20261229020000", "application_table_count": 33, "schema_contract_version": 2}]$m$);
  IF pg_catalog.strpos(v_def, v_marker)=0 OR v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MOBILE_AI_PIPELINE_CONCURRENCY_MANIFEST';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261229020000','card_mobile_ai_pipeline_concurrency',2,33);
END
$card_mobile_ai_pipeline_concurrency$;
COMMIT;
