BEGIN;
-- Optional account header in the existing ui_config JSON. Historical bytes,
-- frozen publications, tables, authorization and public RPCs are preserved.
DO $brand_header$
DECLARE definition text; marker text;
BEGIN
 IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261212020000') THEN RETURN; END IF;
 definition:=pg_get_functiondef('card_app.ui2_content_config_input(jsonb)'::regprocedure);
 marker:='ARRAY[''tabs'',''introModules'',''showcase'',''contact'',''homeModules'',''catalogPublicGroups'']';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_HEADER_INPUT_GUARD'; END IF;
 definition:=replace(definition,marker,'ARRAY[''tabs'',''introModules'',''showcase'',''contact'',''homeModules'',''catalogPublicGroups'',''navBrandTitle'']');
 definition:=replace(definition,'p_value-''homeModules''-''catalogPublicGroups''','p_value-''homeModules''-''catalogPublicGroups''-''navBrandTitle''');
 marker:=' IF p_value ? ''homeModules'' THEN';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_HEADER_TEXT_GUARD'; END IF;
 EXECUTE replace(definition,marker,' IF p_value ? ''navBrandTitle'' THEN PERFORM card_app.content_v1_text(p_value->''navBrandTitle'',80,false); END IF;'||chr(10)||marker);

 definition:=pg_get_functiondef('card_app.ui2_content_config(text)'::regprocedure);
 marker:=' RETURN result;';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_HEADER_READ_GUARD'; END IF;
 EXECUTE replace(definition,marker,' IF m.ui_config ? ''navBrandTitle'' THEN result:=result||jsonb_build_object(''navBrandTitle'',m.ui_config->''navBrandTitle''); END IF;'||chr(10)||marker);

 definition:=pg_get_functiondef('card_app.ui2_preserve_legacy_config()'::regprocedure);
 marker:='ARRAY[''homeModules'',''catalogPublicGroups'']';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_HEADER_PRESERVE_GUARD'; END IF;
 EXECUTE replace(definition,marker,'ARRAY[''homeModules'',''catalogPublicGroups'',''navBrandTitle'']');
 definition:=pg_get_functiondef('card_app.identity_v1_merchant(text,timestamp with time zone,boolean)'::regprocedure);
 marker:='v_m.ui_config-''homeModules''-''catalogPublicGroups''';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_HEADER_IDENTITY_GUARD'; END IF;
 EXECUTE replace(definition,marker,marker||'-''navBrandTitle''');
END $brand_header$;

DO $version_vectors$
DECLARE old_versions jsonb; versions jsonb; definition text; marker text; tail text;
BEGIN
 IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261212020000') THEN RETURN; END IF;
 SELECT jsonb_agg(version ORDER BY version) INTO old_versions FROM card_meta.schema_migrations;
 INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261212020000','card_ui4_brand_header',2,24);
 SELECT jsonb_agg(version ORDER BY version) INTO versions FROM card_meta.schema_migrations;
 definition:=pg_get_functiondef('card_app.ui2_readiness(jsonb,jsonb)'::regprocedure); marker:=quote_literal(old_versions::text)||'::jsonb';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_HEADER_READINESS_GUARD'; END IF;
 EXECUTE replace(definition,marker,quote_literal(versions::text)||'::jsonb');
 definition:=pg_get_functiondef('card_app.ui2_manifest_check(jsonb,jsonb)'::regprocedure);
 marker:='{"version":"20261212010000","name":"card_ui4_admin_catalog","schema_contract_version":2,"application_table_count":24}]';
 tail:='{"version":"20261212010000","name":"card_ui4_admin_catalog","schema_contract_version":2,"application_table_count":24},{"version":"20261212020000","name":"card_ui4_brand_header","schema_contract_version":2,"application_table_count":24}]';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'CARD_UI4_HEADER_MANIFEST_GUARD'; END IF;
 EXECUTE replace(definition,marker,tail);
END $version_vectors$;
COMMIT;
