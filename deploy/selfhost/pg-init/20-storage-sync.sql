-- Self-host only: metadata sync for the local-disk media store.
-- Lives in its own `selfhost` schema on purpose: the runtime readiness check
-- (card_app.ui2_readiness) asserts exact function manifests for public.card_*,
-- card_app.* and card_admin.*, so nothing may be added to those schemas.
-- Created AFTER the 37 migrations. Reachable only through the authenticated
-- pg-gateway internal route (same bearer token) which runs it as service_role
-- with request.jwt.claims role=service_role. It keeps storage.objects rows
-- (size/mimetype/created_at) in step with blobs written to /opt/apps/card/media,
-- because the media RPCs corroborate uploads and compute quota from that table.
CREATE SCHEMA selfhost;

CREATE OR REPLACE FUNCTION selfhost.storage_sync_v1(p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp
AS $storage_sync$
DECLARE
  v_action text;
  v_bucket text;
  v_name text;
  v_bytes bigint;
  v_mime text;
  v_created_ms bigint;
  v_id text;
  v_created timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CARD_ROLE_REQUIRED';
  END IF;
  IF p_args IS NULL OR pg_catalog.jsonb_typeof(p_args) <> 'object' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CARD_STORAGE_SYNC_INVALID';
  END IF;
  v_action := p_args->>'action';
  v_bucket := p_args->>'bucket';
  v_name := p_args->>'objectKey';
  IF v_bucket IS DISTINCT FROM 'card-business-private' OR v_name IS NULL
    OR v_name !~ '^business/v1/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)+$' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CARD_STORAGE_SYNC_INVALID';
  END IF;
  IF v_action = 'put' THEN
    IF pg_catalog.jsonb_typeof(p_args->'bytes') IS DISTINCT FROM 'number'
      OR (p_args->>'bytes')::bigint NOT BETWEEN 1 AND 18874368
      OR p_args->>'contentType' IS NULL
      OR pg_catalog.jsonb_typeof(p_args->'createdAtMs') IS DISTINCT FROM 'number'
      OR p_args->>'id' IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CARD_STORAGE_SYNC_INVALID';
    END IF;
    v_bytes := (p_args->>'bytes')::bigint;
    v_mime := p_args->>'contentType';
    v_created_ms := (p_args->>'createdAtMs')::bigint;
    v_id := p_args->>'id';
    v_created := pg_catalog.to_timestamp(v_created_ms / 1000.0);
    INSERT INTO storage.objects (id, bucket_id, name, metadata, created_at)
    VALUES (v_id, v_bucket, v_name, pg_catalog.jsonb_build_object('size', v_bytes, 'mimetype', v_mime), v_created)
    ON CONFLICT (bucket_id, name) DO UPDATE SET metadata = EXCLUDED.metadata;
    RETURN pg_catalog.jsonb_build_object('ok', true);
  ELSIF v_action = 'delete' THEN
    DELETE FROM storage.objects WHERE bucket_id = v_bucket AND name = v_name;
    RETURN pg_catalog.jsonb_build_object('ok', true);
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CARD_STORAGE_SYNC_INVALID';
END
$storage_sync$;

GRANT USAGE ON SCHEMA selfhost TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO service_role;
REVOKE ALL ON FUNCTION selfhost.storage_sync_v1(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION selfhost.storage_sync_v1(jsonb) TO service_role;
