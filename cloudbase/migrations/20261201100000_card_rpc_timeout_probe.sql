-- Temporary bounded RPC verification; exact cleanup follows in version 20261201100100.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201093000' AND name='card_runtime_capacity')
    OR pg_catalog.to_regprocedure('public.card_cd1_timeout_probe()') IS NOT NULL
    OR pg_catalog.to_regprocedure('public.card_cd1_timeout_probe_short()') IS NOT NULL
    OR EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201100000' OR name='card_rpc_timeout_probe') THEN
    RAISE EXCEPTION 'CARD_TIMEOUT_PROBE_GUARD';
  END IF;
END $guard$;
CREATE FUNCTION public.card_cd1_timeout_probe() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE
SET search_path=pg_catalog,pg_temp SET statement_timeout='12s' AS $$
DECLARE v_started timestamp with time zone;
BEGIN
  PERFORM card_app.assert_service_role();
  v_started:=pg_catalog.clock_timestamp();
  PERFORM pg_catalog.pg_sleep(8.5);
  RETURN pg_catalog.jsonb_build_object('ok',true,'configuredTimeout',pg_catalog.current_setting('statement_timeout'),
    'elapsedMs',pg_catalog.floor(EXTRACT(epoch FROM pg_catalog.clock_timestamp()-v_started)*1000)::bigint);
END $$;
REVOKE ALL ON FUNCTION public.card_cd1_timeout_probe() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cd1_timeout_probe() TO service_role;
CREATE FUNCTION public.card_cd1_timeout_probe_short() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE
SET search_path=pg_catalog,pg_temp SET statement_timeout='1s' AS $$
BEGIN
  PERFORM card_app.assert_service_role();
  PERFORM pg_catalog.pg_sleep(1.5);
  RETURN pg_catalog.jsonb_build_object('ok',true,'configuredTimeout',pg_catalog.current_setting('statement_timeout'));
END $$;
REVOKE ALL ON FUNCTION public.card_cd1_timeout_probe_short() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_cd1_timeout_probe_short() TO service_role;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
VALUES('20261201100000','card_rpc_timeout_probe',1,21);
COMMIT;
