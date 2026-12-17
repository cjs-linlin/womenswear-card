-- card_media_limit_and_featured_map / contract 2 / 31 application tables / 88 public RPCs.
-- Raise the media object ceiling from 16 MiB to 18 MiB to match the CloudBase Run
-- 20M gateway request body limit, and expose featured item -> product mappings on
-- mobile home and visitor overview reads. Existing migrations stay byte-for-byte
-- unchanged.
BEGIN;
DO $card_media_limit_and_featured_map$
DECLARE
  v_chain integer;
  v_count integer;
  v_def text;
  v_next text;
  v_marker text;
  r record;
BEGIN
  IF pg_catalog.to_regclass('card_meta.schema_migrations') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261218010000') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_chain FROM card_meta.schema_migrations WHERE version IN (
    '20261130093226','20261130113000','20261130120000','20261130121000','20261130122000','20261130123000','20261130124000','20261201090000','20261201091000','20261201093000','20261201100000','20261201100100','20261201120000','20261201123000','20261201130000','20261201133000','20261201140000','20261201143000','20261201150000','20261201153000','20261211100000','20261211101000','20261211102000','20261211103000','20261211104000','20261211110000','20261211112000','20261212010000','20261212020000','20261214010000','20261214011000','20261214012000','20261215010000','20261216010000','20261217010000','20261217020000');
  IF (SELECT count(*) FROM card_meta.schema_migrations) <> 36 OR v_chain <> 36
    OR NOT EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE version='20261217020000'
      AND name='card_mobile_video' AND schema_contract_version=2 AND application_table_count=31) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_GUARD';
  END IF;
  IF EXISTS (SELECT 1 FROM card_meta.schema_migrations WHERE name='card_media_limit_and_featured_map') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_GUARD';
  END IF;

  ALTER TABLE card_app.ui2_media_objects DROP CONSTRAINT ui2_media_objects_bytes_check;
  ALTER TABLE card_app.ui2_media_objects ADD CONSTRAINT ui2_media_objects_bytes_check CHECK(bytes>0 AND bytes<=18874368);

  SELECT count(*) INTO v_count FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='card_app' AND p.proname IN ('media_v1_objects','media_v2_refs','ui2_media_inventory'))
       OR (n.nspname='public' AND p.proname IN ('card_media_v2_stage','card_media_v1_finalize'));
  IF v_count <> 5 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  FOR r IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='card_app' AND p.proname IN ('media_v1_objects','media_v2_refs','ui2_media_inventory'))
       OR (n.nspname='public' AND p.proname IN ('card_media_v2_stage','card_media_v1_finalize'))
    ORDER BY 1
  LOOP
    SELECT pg_catalog.pg_get_functiondef(r.signature) INTO v_def;
    IF pg_catalog.strpos(v_def,'16777216')=0 THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
    END IF;
    v_next := pg_catalog.replace(v_def,'16777216','18874368');
    EXECUTE v_next;
  END LOOP;

  SELECT pg_catalog.pg_get_functiondef('card_app.mobile_v1_home(text)'::regprocedure) INTO v_def;
  v_marker := '''assets'',card_app.content_v1_assets(p_merchant_id,card_app.ui2_content_media_ids(h),NULL)';
  v_next := pg_catalog.replace(v_def,v_marker,v_marker||',''featuredProductIds'',COALESCE((SELECT pg_catalog.jsonb_object_agg(l.item_id,l.product_id) FROM card_app.mobile_featured_links l WHERE l.merchant_id=p_merchant_id),''{}''::jsonb)');
  IF v_next=v_def OR pg_catalog.strpos(v_next,'featuredProductIds')=0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('public.card_visitor_v1_read(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := '''contactLocked'',(v_card->''questionnaire''->>''enabled'')::boolean,';
  v_next := pg_catalog.replace(v_def,v_marker,v_marker||'''featuredProductIds'',COALESCE((SELECT pg_catalog.jsonb_object_agg(l.item_id,l.product_id) FROM card_app.mobile_featured_links l WHERE l.merchant_id=v_mid),''{}''::jsonb),');
  IF v_next=v_def OR pg_catalog.strpos(v_next,'featuredProductIds')=0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := '"20261217020000"]''::jsonb';
  v_next := pg_catalog.replace(v_def,v_marker,'"20261217020000", "20261218010000"]''::jsonb');
  IF v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  SELECT pg_catalog.pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure) INTO v_def;
  v_marker := '{"name": "card_mobile_video", "version": "20261217020000", "application_table_count": 31, "schema_contract_version": 2}]''::jsonb';
  v_next := pg_catalog.replace(v_def,v_marker,'{"name": "card_mobile_video", "version": "20261217020000", "application_table_count": 31, "schema_contract_version": 2}, {"name": "card_media_limit_and_featured_map", "version": "20261218010000", "application_table_count": 31, "schema_contract_version": 2}]''::jsonb');
  IF v_next=v_def THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CARD_MEDIA_LIMIT_MAP_FUNCTION';
  END IF;
  EXECUTE v_next;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261218010000','card_media_limit_and_featured_map',2,31);
END
$card_media_limit_and_featured_map$;
COMMIT;
