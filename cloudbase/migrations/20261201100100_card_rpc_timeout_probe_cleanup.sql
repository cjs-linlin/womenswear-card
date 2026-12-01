-- Exact temporary RPC cleanup; preserve history and all role/global configuration.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261201100000' AND name='card_rpc_timeout_probe') THEN
    RAISE EXCEPTION 'CARD_TIMEOUT_PROBE_CLEANUP_GUARD';
  END IF;
END $guard$;
DROP FUNCTION public.card_cd1_timeout_probe();
DROP FUNCTION public.card_cd1_timeout_probe_short();
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
VALUES('20261201100100','card_rpc_timeout_probe_cleanup',1,21);
COMMIT;
