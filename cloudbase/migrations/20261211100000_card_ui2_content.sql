ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_name_check;
ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_name_check CHECK(name ~ '^[a-z][a-z0-9_]*$');
ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_contract_check;
ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_contract_check CHECK(schema_contract_version IN (1,2));
ALTER TABLE card_meta.schema_migrations DROP CONSTRAINT IF EXISTS schema_migrations_table_count_check;
ALTER TABLE card_meta.schema_migrations ADD CONSTRAINT schema_migrations_table_count_check CHECK(application_table_count BETWEEN 21 AND 30);
-- UI2 content is additive. Existing publication rows and legacy migrations are never rewritten.
ALTER TABLE card_app.catalog_products ADD COLUMN deleted_at timestamptz;
ALTER TABLE card_app.merchants ADD COLUMN ui2_group_ids jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX catalog_products_ui2_active ON card_app.catalog_products(merchant_id,archived,created_at DESC,id DESC) WHERE deleted_at IS NULL;

CREATE FUNCTION card_app.ui2_content_home(p_mid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE p jsonb; h jsonb; modules jsonb; k text; cfg jsonb; defaults jsonb;
BEGIN
  PERFORM card_app.assert_service_role();
  SELECT profile,ui_config INTO p,cfg FROM card_app.merchants WHERE id=p_mid;
  defaults:='{"hero":{"enabled":true,"mediaIds":[]},"business":{"enabled":true,"items":[]},"categories":{"enabled":true,"items":[]},"featured":{"enabled":true,"items":[]},"factory":{"enabled":false,"title":"","description":"","mediaIds":[]},"cooperation":{"enabled":false,"items":[]}}'::jsonb;
  modules:='{}'::jsonb;
  FOREACH k IN ARRAY ARRAY['hero','business','categories','featured','factory','cooperation'] LOOP
    modules:=jsonb_set(modules,ARRAY[k],defaults->k||CASE WHEN jsonb_typeof(cfg#>ARRAY['homeModules',k,'defaultVisible'])='boolean' THEN jsonb_build_object('enabled',cfg#>ARRAY['homeModules',k,'defaultVisible']) ELSE '{}'::jsonb END||COALESCE(p#>ARRAY['home','modules',k],'{}'::jsonb));
  END LOOP;
  modules:=jsonb_set(modules,'{hero}',modules->'hero'||jsonb_build_object('enabled',true,'name',COALESCE(p->>'name',''),'englishName',COALESCE(p->>'englishName',''),'slogan',COALESCE(p->>'slogan',''),'description',COALESCE(p->>'description','')));
  h:=jsonb_build_object('schemaVersion',2,'moduleOrder',COALESCE(p#>'{home,moduleOrder}','["hero","business","categories","featured","factory","cooperation"]'::jsonb),'modules',modules);
  RETURN h||jsonb_build_object('legacy',(SELECT COALESCE(jsonb_object_agg(key,value),'{}'::jsonb) FROM jsonb_each(p) WHERE key=ANY(ARRAY['description','intro','services','series','cases','qualifications'])));
END $$;
CREATE FUNCTION card_app.ui2_content_contact(p_mid text) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT (card_app.content_v1_contact(p_mid))||jsonb_build_object('schemaVersion',2,'wechatId',COALESCE(contact->>'wechatId','')) FROM card_app.merchants WHERE id=p_mid
$$;
CREATE FUNCTION card_app.ui2_content_questionnaire(p_mid text) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$SELECT card_app.content_v1_questionnaire(p_mid)$$;
CREATE FUNCTION card_app.ui2_content_media_ids(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE k text; v jsonb; result jsonb:='[]'::jsonb;
BEGIN
 IF jsonb_typeof(p_value)='object' THEN
   FOR k,v IN SELECT key,value FROM jsonb_each(p_value) LOOP
     IF k='mediaIds' AND jsonb_typeof(v)='array' THEN result:=result||v; ELSE result:=result||card_app.ui2_content_media_ids(v); END IF;
   END LOOP;
 ELSIF jsonb_typeof(p_value)='array' THEN FOR v IN SELECT value FROM jsonb_array_elements(p_value) LOOP result:=result||card_app.ui2_content_media_ids(v); END LOOP;
 END IF;
 RETURN result;
END $$;
CREATE FUNCTION card_app.ui2_content_version(p_value jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM card_app.content_v1_valid(jsonb_typeof(p_value)='number' AND (p_value#>>'{}')~'^[0-9]+$' AND (p_value#>>'{}')::numeric<=9007199254740991);
 RETURN (p_value#>>'{}')::bigint;
END $$;
CREATE FUNCTION card_app.ui2_content_module(p_id text,p_value jsonb,p_mid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE item jsonb; seen jsonb:='[]'::jsonb; i text; assets jsonb;
BEGIN
 PERFORM card_app.content_v1_valid(p_id=ANY(ARRAY['hero','business','categories','featured','factory','cooperation']));
 PERFORM card_app.content_v1_shape(p_value,ARRAY['enabled'],CASE WHEN p_id='hero' THEN ARRAY['name','englishName','slogan','description','mediaIds'] WHEN p_id='factory' THEN ARRAY['title','description','mediaIds'] ELSE ARRAY['items'] END);
 PERFORM card_app.content_v1_valid(jsonb_typeof(p_value->'enabled')='boolean');
 IF p_id='hero' THEN
  PERFORM card_app.content_v1_valid(p_value->'enabled'='true'::jsonb);
  PERFORM card_app.content_v1_text(p_value->'name',100,true);PERFORM card_app.content_v1_text(p_value->'englishName',100,false);PERFORM card_app.content_v1_text(p_value->'slogan',20,false);PERFORM card_app.content_v1_text(p_value->'description',1000,false);
  PERFORM card_app.content_v1_ids(p_value->'mediaIds',3,false);PERFORM card_app.content_v1_assets(p_mid,p_value->'mediaIds','image');
 ELSIF p_id='factory' THEN
  PERFORM card_app.content_v1_text(p_value->'title',100,false);PERFORM card_app.content_v1_text(p_value->'description',60,false);PERFORM card_app.content_v1_ids(p_value->'mediaIds',3,false);
  assets:=card_app.content_v1_assets(p_mid,p_value->'mediaIds',NULL);
  PERFORM card_app.content_v1_valid(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(assets) a WHERE a->>'kind'='video') OR jsonb_array_length(assets)=1);
 ELSE
  PERFORM card_app.content_v1_valid(jsonb_typeof(p_value->'items')='array' AND jsonb_array_length(p_value->'items')<=CASE WHEN p_id='business' THEN 6 ELSE 30 END);
  FOR item IN SELECT value FROM jsonb_array_elements(p_value->'items') LOOP
   PERFORM card_app.content_v1_shape(item,ARRAY['id','title'],CASE WHEN p_id='business' THEN ARRAY['icon'] WHEN p_id='cooperation' THEN ARRAY['description'] ELSE ARRAY['description','mediaIds'] END);
   i:=card_app.content_v1_text(item->'id',128,true);PERFORM card_app.content_v1_valid(i~'^[A-Za-z0-9_-]+$' AND NOT seen ? i);seen:=seen||jsonb_build_array(i);
   PERFORM card_app.content_v1_text(item->'title',100,true);
   IF p_id='business' THEN PERFORM card_app.content_v1_text(item->'icon',80,false);
   ELSE PERFORM card_app.content_v1_text(item->'description',CASE WHEN p_id='cooperation' THEN 1000 ELSE 20 END,false);
    IF p_id<>'cooperation' THEN PERFORM card_app.content_v1_ids(item->'mediaIds',1,false);PERFORM card_app.content_v1_assets(p_mid,item->'mediaIds','image');END IF;
   END IF;
  END LOOP;
 END IF;
 RETURN p_value;
END $$;
CREATE FUNCTION card_app.ui2_content_questionnaire_input(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE q jsonb; normalized jsonb:='[]'::jsonb; contact_found boolean:=false;
BEGIN
 IF NOT p_value ? 'schemaVersion' THEN RETURN card_app.content_v1_questionnaire_input(p_value);END IF;
 PERFORM card_app.content_v1_shape(p_value,ARRAY['schemaVersion','questions'],'{}'::text[]);
 PERFORM card_app.content_v1_valid(p_value->'schemaVersion'='2'::jsonb AND jsonb_typeof(p_value->'questions')='array');
 FOR q IN SELECT value FROM jsonb_array_elements(p_value->'questions') LOOP
  PERFORM card_app.content_v1_shape(q,ARRAY['id','title','type','required','visible','placeholder','options'],'{}'::text[]);
  PERFORM card_app.content_v1_valid(jsonb_typeof(q->'visible')='boolean' AND jsonb_typeof(q->'required')='boolean');
  IF q->>'id'='contact' THEN contact_found:=q->>'type'='text' AND q->'required'='true'::jsonb AND q->'visible'='true'::jsonb;END IF;
  normalized:=normalized||jsonb_build_array(CASE WHEN q->>'id'='contact' THEN jsonb_set(q-'visible','{required}','false'::jsonb) ELSE q-'visible' END);
 END LOOP;
 PERFORM card_app.content_v1_valid(contact_found);PERFORM card_app.content_v1_questionnaire_input(jsonb_build_object('questions',normalized));
 RETURN p_value;
END $$;
CREATE FUNCTION card_app.ui2_content_config(p_mid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE m record; result jsonb; defaults jsonb; k text;
BEGIN
 SELECT * INTO m FROM card_app.merchants WHERE id=p_mid;
 defaults:='{"hero":{"titleZh":"品牌门面","subtitleEn":"BRAND","defaultVisible":true},"business":{"titleZh":"主营业务","subtitleEn":"BUSINESS","defaultVisible":true},"categories":{"titleZh":"生产品类","subtitleEn":"CATEGORIES","defaultVisible":true},"featured":{"titleZh":"主打款式","subtitleEn":"FEATURED","defaultVisible":true},"factory":{"titleZh":"工厂实力","subtitleEn":"FACTORY","defaultVisible":false},"cooperation":{"titleZh":"合作须知","subtitleEn":"COOPERATION","defaultVisible":false}}'::jsonb;
 FOR k IN SELECT jsonb_object_keys(defaults) LOOP defaults:=jsonb_set(defaults,ARRAY[k],defaults->k||COALESCE(m.ui_config#>ARRAY['homeModules',k],'{}'::jsonb));END LOOP;
 result:=card_app.content_v1_ui(m.scene_type,m.ui_config)||jsonb_build_object('homeModules',defaults,'catalogPublicGroups',COALESCE(m.ui_config->'catalogPublicGroups','[]'::jsonb));
 RETURN result;
END $$;
CREATE FUNCTION card_app.ui2_content_config_input(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE k text; field text; v jsonb; row jsonb; ids jsonb:='[]'::jsonb; orders jsonb:='[]'::jsonb;
BEGIN
 PERFORM card_app.content_v1_shape(p_value,'{}'::text[],ARRAY['tabs','introModules','showcase','contact','homeModules','catalogPublicGroups']);
 -- Reuse the existing strict sparse UI validator for the legacy fields.
 PERFORM card_app.identity_v1_ui(p_value-'homeModules'-'catalogPublicGroups');
 IF p_value ? 'homeModules' THEN
  PERFORM card_app.content_v1_shape(p_value->'homeModules','{}'::text[],ARRAY['hero','business','categories','featured','factory','cooperation']);
  FOR k,v IN SELECT key,value FROM jsonb_each(p_value->'homeModules') LOOP
   PERFORM card_app.content_v1_shape(v,'{}'::text[],ARRAY['titleZh','subtitleEn','defaultVisible']);
   IF v ? 'titleZh' THEN PERFORM card_app.content_v1_text(v->'titleZh',20,true);END IF;
   IF v ? 'subtitleEn' THEN PERFORM card_app.content_v1_text(v->'subtitleEn',80,false);END IF;
   IF v ? 'defaultVisible' THEN PERFORM card_app.content_v1_valid(jsonb_typeof(v->'defaultVisible')='boolean' AND (k<>'hero' OR v->'defaultVisible'='true'::jsonb));END IF;
  END LOOP;
 END IF;
 IF p_value ? 'catalogPublicGroups' THEN
  PERFORM card_app.content_v1_valid(jsonb_typeof(p_value->'catalogPublicGroups')='array' AND jsonb_array_length(p_value->'catalogPublicGroups')<=3);
  FOR row IN SELECT value FROM jsonb_array_elements(p_value->'catalogPublicGroups') LOOP
   PERFORM card_app.content_v1_shape(row,ARRAY['id','name','enabled','order'],'{}'::text[]);
   k:=card_app.content_v1_text(row->'id',128,true);PERFORM card_app.content_v1_valid(k~'^[A-Za-z0-9_-]+$' AND NOT ids ? k);ids:=ids||jsonb_build_array(k);
   PERFORM card_app.content_v1_text(row->'name',40,true);PERFORM card_app.content_v1_valid(jsonb_typeof(row->'enabled')='boolean' AND row->'order' IN ('0'::jsonb,'1'::jsonb,'2'::jsonb) AND NOT orders @> jsonb_build_array(row->'order'));orders:=orders||jsonb_build_array(row->'order');
  END LOOP;
 END IF;
 RETURN p_value;
END $$;
CREATE FUNCTION card_app.ui2_content_read(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE h jsonb; value jsonb; version bigint;
BEGIN
 PERFORM card_app.assert_service_role();PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
 PERFORM card_app.content_v1_shape(p_input,'{}'::text[],'{}'::text[]);
 SELECT data_version INTO version FROM card_app.merchants WHERE id=p_merchant_id;
 IF p_operation='home.get' THEN h:=card_app.ui2_content_home(p_merchant_id);value:=jsonb_build_object('schemaVersion',2,'dataVersion',version,'home',h,'assets',card_app.content_v1_assets(p_merchant_id,card_app.ui2_content_media_ids(h),NULL));
 ELSIF p_operation='contact.get' THEN value:=card_app.ui2_content_contact(p_merchant_id);
 ELSIF p_operation='questionnaire.get' THEN value:=card_app.ui2_content_questionnaire(p_merchant_id);
 ELSIF p_operation='config.get' THEN value:=jsonb_build_object('schemaVersion',2,'dataVersion',version,'config',card_app.ui2_content_config(p_merchant_id));
 ELSIF p_operation='profile.get' THEN value:=card_app.content_v1_profile(p_merchant_id);
 ELSIF p_operation='company.get' THEN SELECT jsonb_build_object('merchantId',id,'name',profile->>'name','description',profile->>'description') INTO value FROM card_app.merchants WHERE id=p_merchant_id;
 ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');END IF;
 RETURN value;
END $$;
CREATE FUNCTION card_app.ui2_content_command(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE m record; h jsonb; value jsonb; home_config jsonb; k text; entry jsonb; mid text:=p_merchant_id; result_id text; expected bigint; groups jsonb; registry jsonb; now_at timestamptz;
BEGIN
 PERFORM card_app.assert_service_role();PERFORM card_app.ui2_authorize(p_context,mid,true);
 SELECT * INTO m FROM card_app.merchants WHERE id=mid FOR UPDATE;
 PERFORM card_app.ui2_authorize(p_context,mid,true);
 now_at:=card_app.identity_v1_context(p_context);
 IF p_operation IN ('home.module.save','home.layout.save','config.save','profile.save','company.save') THEN
  expected:=card_app.ui2_content_version(p_input->'expectedDataVersion');
  IF m.data_version IS DISTINCT FROM expected THEN PERFORM card_app.business_v1_raise_error('business_source_changed','default');END IF;
 END IF;
 IF p_operation='home.module.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['moduleId','expectedDataVersion','module'],'{}'::text[]);
  k:=card_app.content_v1_text(p_input->'moduleId',32,true);value:=card_app.ui2_content_module(k,p_input->'module',mid);h:=card_app.ui2_content_home(mid)-'legacy';
  h:=jsonb_set(h,ARRAY['modules',k],value);
  IF k='hero' THEN
   m.profile:=m.profile||jsonb_build_object('name',value->'name','description',value->'description','englishName',value->'englishName','slogan',value->'slogan');
  END IF;
  h:=jsonb_set(h,'{modules,hero}',(h#>'{modules,hero}')-'name'-'englishName'-'slogan'-'description');
  UPDATE card_app.merchants SET profile=jsonb_set(m.profile,'{home}',h),data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='home.layout.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','moduleOrder','visibility'],'{}'::text[]);
  PERFORM card_app.content_v1_ids(p_input->'moduleOrder',6,true);PERFORM card_app.content_v1_valid(jsonb_array_length(p_input->'moduleOrder')=6 AND p_input->'moduleOrder' @> '["hero","business","categories","featured","factory","cooperation"]'::jsonb);
  PERFORM card_app.content_v1_shape(p_input->'visibility',ARRAY['hero','business','categories','featured','factory','cooperation'],'{}'::text[]);
  h:=card_app.ui2_content_home(mid)-'legacy';
  FOR k,value IN SELECT key,value FROM jsonb_each(p_input->'visibility') LOOP
   PERFORM card_app.content_v1_valid(jsonb_typeof(value)='boolean' AND (k<>'hero' OR value='true'::jsonb));h:=jsonb_set(h,ARRAY['modules',k,'enabled'],value);
  END LOOP;
  h:=jsonb_set(h,'{moduleOrder}',p_input->'moduleOrder');h:=jsonb_set(h,'{modules,hero}',(h#>'{modules,hero}')-'name'-'englishName'-'slogan'-'description');
  UPDATE card_app.merchants SET profile=jsonb_set(profile,'{home}',h),data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='contact.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['contact'],'{}'::text[]);value:=p_input->'contact';
  IF value ? 'schemaVersion' THEN
   PERFORM card_app.content_v1_shape(value,ARRAY['schemaVersion','name','phone','address','qrMediaId','wechatId'],'{}'::text[]);PERFORM card_app.content_v1_valid(value->'schemaVersion'='2'::jsonb);PERFORM card_app.content_v1_text(value->'wechatId',80,false);PERFORM card_app.content_v1_contact_input(value-'schemaVersion'-'wechatId');
  ELSE PERFORM card_app.content_v1_contact_input(value);value:=COALESCE(m.contact,'{}'::jsonb)||value;END IF;
  PERFORM card_app.content_v1_assets(mid,CASE WHEN value->>'qrMediaId'<>'' THEN jsonb_build_array(value->>'qrMediaId') ELSE '[]'::jsonb END,'image');
  UPDATE card_app.merchants SET contact=value,data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='questionnaire.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['questionnaire'],'{}'::text[]);value:=card_app.ui2_content_questionnaire_input(p_input->'questionnaire');
  UPDATE card_app.merchants SET questionnaire=value,data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='config.save' THEN
  PERFORM card_app.content_v1_valid(p_context#>>'{actor,kind}'='admin');
  PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','config'],'{}'::text[]);value:=card_app.ui2_content_config_input(p_input->'config');
  groups:=COALESCE(value->'catalogPublicGroups',m.ui_config->'catalogPublicGroups','[]'::jsonb);registry:=m.ui2_group_ids;
  FOR entry IN SELECT value FROM jsonb_array_elements(groups) LOOP
   k:=entry->>'id';PERFORM card_app.content_v1_valid(NOT registry ? k OR registry->k='true'::jsonb);
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(registry) LOOP registry:=jsonb_set(registry,ARRAY[k],'false'::jsonb);END LOOP;
  FOR entry IN SELECT value FROM jsonb_array_elements(groups) LOOP registry:=jsonb_set(registry,ARRAY[entry->>'id'],'true'::jsonb);END LOOP;
  home_config:=COALESCE(m.ui_config->'homeModules','{}'::jsonb);
  FOR k,entry IN SELECT key,value FROM jsonb_each(COALESCE(value->'homeModules','{}'::jsonb)) LOOP home_config:=jsonb_set(home_config,ARRAY[k],COALESCE(home_config->k,'{}'::jsonb)||entry);END LOOP;
  value:=COALESCE(m.ui_config,'{}'::jsonb)||value||jsonb_build_object('homeModules',home_config);
  UPDATE card_app.merchants SET ui_config=value,ui2_group_ids=registry,data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='profile.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','profile'],'{}'::text[]);value:=card_app.content_v1_profile_input(p_input->'profile');
  PERFORM card_app.content_v1_assets(mid,card_app.ui2_content_media_ids(value),NULL);
  UPDATE card_app.merchants SET profile=profile||value,data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='company.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['expectedDataVersion','company'],'{}'::text[]);value:=p_input->'company';PERFORM card_app.content_v1_shape(value,ARRAY['name','description'],'{}'::text[]);PERFORM card_app.content_v1_text(value->'name',100,true);PERFORM card_app.content_v1_text(value->'description',1000,false);
  UPDATE card_app.merchants SET profile=profile||value,data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='product.save' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['productId','id','product','preserveCategory','tagOnly'],'{}'::text[]);PERFORM card_app.content_v1_valid(jsonb_typeof(p_input->'preserveCategory')='boolean' AND jsonb_typeof(p_input->'tagOnly')='boolean');value:=card_app.content_v1_product_input(p_input->'product');result_id:=card_app.content_v1_text(p_input->'id',128,true);PERFORM card_app.content_v1_valid(result_id~'^[A-Za-z0-9_-]+$');
  PERFORM card_app.content_v1_assets(mid,value->'mediaIds','image');
  IF p_input->'productId'<>'null'::jsonb THEN
   PERFORM card_app.content_v1_valid(p_input->>'productId'=result_id);
   IF NOT EXISTS(SELECT 1 FROM card_app.catalog_products WHERE merchant_id=mid AND id=result_id AND deleted_at IS NULL) THEN PERFORM card_app.raise_business_error('product_not_found','product_missing');END IF;
   IF p_input->'preserveCategory'='true'::jsonb THEN SELECT jsonb_set(value,'{categoryId}',COALESCE(to_jsonb(category_id),'null'::jsonb)) INTO value FROM card_app.catalog_products WHERE merchant_id=mid AND id=result_id;END IF;
  END IF;
  IF p_input->'tagOnly'='true'::jsonb THEN PERFORM card_app.content_v1_valid(p_input->'product'->'categoryId'='null'::jsonb);END IF;
  PERFORM card_app.content_v1_valid(NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(value->'tagIds') t(id) WHERE NOT EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=mid AND kind='tag' AND id=t.id)));
  IF value->>'categoryId' IS NOT NULL THEN PERFORM card_app.content_v1_valid(EXISTS(SELECT 1 FROM card_app.catalog_terms WHERE merchant_id=mid AND kind='category' AND id=value->>'categoryId'));END IF;
  IF p_input->'productId'='null'::jsonb THEN
   INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at) VALUES(result_id,mid,value->>'name',value->>'sku',value->>'description',value->>'categoryId',value->'mediaIds',value->'tagIds',now_at);
  ELSE UPDATE card_app.catalog_products SET name=value->>'name',sku=value->>'sku',description=value->>'description',category_id=value->>'categoryId',media_ids=value->'mediaIds',tag_ids=value->'tagIds' WHERE merchant_id=mid AND id=result_id AND deleted_at IS NULL;END IF;
  UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=mid;
 ELSIF p_operation='product.delete' THEN
  PERFORM card_app.content_v1_shape(p_input,ARRAY['productId'],'{}'::text[]);result_id:=card_app.content_v1_text(p_input->'productId',128,true);
  UPDATE card_app.catalog_products SET deleted_at=now_at WHERE merchant_id=mid AND id=result_id AND deleted_at IS NULL;
  IF NOT FOUND THEN PERFORM card_app.raise_business_error('product_not_found','product_missing');END IF;
  UPDATE card_app.merchants SET data_version=data_version+1 WHERE id=mid;
 ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');END IF;
 SELECT data_version INTO expected FROM card_app.merchants WHERE id=mid;
 RETURN jsonb_build_object('saved',true,'dataVersion',expected)||CASE WHEN result_id IS NOT NULL THEN jsonb_build_object('id',result_id) ELSE '{}'::jsonb END;
END $$;
-- Preserve v2 fields behind strict v1 projections and old-client profile saves.
DO $$
DECLARE r record; definition text;
BEGIN
 FOR r IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='card_app' AND p.proname IN ('content_v1_product','content_v1_products','content_v1_product_ids','content_v1_selected_products','content_v1_category_counts','content_v1_uncategorized_count') LOOP
  definition:=pg_get_functiondef(r.oid);
  definition:=replace(definition,'p WHERE merchant_id=p_merchant_id','p WHERE p.deleted_at IS NULL AND merchant_id=p_merchant_id');
  definition:=replace(definition,'p WHERE p.merchant_id=p_merchant_id','p WHERE p.deleted_at IS NULL AND p.merchant_id=p_merchant_id');
  definition:=replace(definition,'AND p.category_id=c.id','AND p.deleted_at IS NULL AND p.category_id=c.id');
  definition:=replace(definition,'WHERE merchant_id=p_merchant_id AND category_id IS NULL','WHERE deleted_at IS NULL AND merchant_id=p_merchant_id AND category_id IS NULL');
  EXECUTE definition;
 END LOOP;
 definition:=pg_get_functiondef('public.card_content_v1_profile_save(jsonb,jsonb,jsonb)'::regprocedure);definition:=replace(definition,'SET profile=v_profile,','SET profile=profile||v_profile,');EXECUTE definition;
 definition:=pg_get_functiondef('public.card_content_v1_contact_save(jsonb,jsonb,jsonb)'::regprocedure);definition:=replace(definition,'SET contact=v_value,','SET contact=COALESCE(contact,''{}''::jsonb)||v_value,');EXECUTE definition;
 definition:=pg_get_functiondef('card_app.content_v1_profile(text)'::regprocedure);definition:=replace(definition,'d.doc || pg_catalog.jsonb_build_object','(d.doc-''home'') || pg_catalog.jsonb_build_object');EXECUTE definition;
 definition:=pg_get_functiondef('card_app.content_v1_contact(text)'::regprocedure);definition:=replace(definition,'RETURN v_contact||','RETURN (v_contact-''schemaVersion''-''wechatId'')||');EXECUTE definition;
END $$;
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='card_app' AND p.proname LIKE 'ui2_content_%' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',r.signature);EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',r.signature);
 END LOOP;
END $$;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261211100000','card_ui2_content',2,21);

