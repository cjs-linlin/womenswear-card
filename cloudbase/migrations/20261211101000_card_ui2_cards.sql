BEGIN;
-- UI2 cards: append-only schema and immutable v1 publication compatibility.
ALTER TABLE card_app.card_templates ADD COLUMN deleted_at timestamptz;
ALTER TABLE card_app.card_leads ADD COLUMN questionnaire_schema_version integer NOT NULL DEFAULT 1 CHECK(questionnaire_schema_version IN(1,2));
ALTER TABLE card_app.card_leads ADD COLUMN intent_products jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(intent_products)='array');
ALTER TABLE card_app.card_publications DROP CONSTRAINT card_publications_canonical_content_check;
ALTER TABLE card_app.card_publications ADD CONSTRAINT card_publications_canonical_content_check CHECK (
 canonical_text::jsonb = CASE WHEN private_snapshot ? 'questionnaireSchemaVersion'
 THEN jsonb_build_array(snapshot,private_snapshot->'contact',private_snapshot->'questions',private_snapshot->'cardName',private_snapshot->'questionnaireSchemaVersion')
 ELSE jsonb_build_array(snapshot,private_snapshot->'contact',private_snapshot->'questions',private_snapshot->'cardName') END);

CREATE FUNCTION card_app.ui2_cards_template(p_value jsonb,p_draft boolean) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE section text; g jsonb; total integer:=0;
BEGIN
 PERFORM card_app.assert_service_role();
 IF NOT p_value ? 'schemaVersion' THEN PERFORM card_app.cards_v1_template(p_value,p_draft);RETURN;END IF;
 PERFORM card_app.identity_v1_shape(p_value,ARRAY['schemaVersion','name','sections','publicGroupSelections','displayLimit'],ARRAY['schemaVersion','name','sections','publicGroupSelections','displayLimit']);
 PERFORM card_app.cards_v1_check(p_value->'schemaVersion'='2'::jsonb AND jsonb_typeof(p_value->'name')='string' AND p_value->>'name'=card_app.identity_v1_trim(p_value->>'name') AND card_app.identity_v1_utf16_length(p_value->>'name')<=100 AND (p_draft OR p_value->>'name'<>''));
 PERFORM card_app.identity_v1_shape(p_value->'sections',ARRAY['hero','business','categories','featured','factory','cooperation'],ARRAY['hero','business','categories','featured','factory','cooperation']);
 FOREACH section IN ARRAY ARRAY['hero','business','categories','featured','factory','cooperation'] LOOP
  PERFORM card_app.identity_v1_shape(p_value->'sections'->section,ARRAY['selected'],ARRAY['selected']);
  PERFORM card_app.cards_v1_check(jsonb_typeof(p_value->'sections'->section->'selected')='boolean');
 END LOOP;
 PERFORM card_app.cards_v1_check(p_value->'sections'->'hero'->'selected'='true'::jsonb AND jsonb_typeof(p_value->'publicGroupSelections')='array' AND jsonb_array_length(p_value->'publicGroupSelections')<=3);
 FOR g IN SELECT value FROM jsonb_array_elements(p_value->'publicGroupSelections') LOOP
  PERFORM card_app.identity_v1_shape(g,ARRAY['groupId','productIds'],ARRAY['groupId','productIds']);
  PERFORM card_app.cards_v1_check(jsonb_typeof(g->'groupId')='string' AND g->>'groupId' ~ '^[A-Za-z0-9_-]{0,128}$' AND jsonb_typeof(g->'productIds')='array' AND jsonb_array_length(g->'productIds')<=20000);
  PERFORM card_app.cards_v1_check(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(g->'productIds') i WHERE jsonb_typeof(i)<>'string' OR i#>>'{}' !~ '^[A-Za-z0-9_-]{1,128}$'));
  PERFORM card_app.cards_v1_check((SELECT count(*)=count(DISTINCT i) FROM jsonb_array_elements(g->'productIds') i));total:=total+jsonb_array_length(g->'productIds');
 END LOOP;
 PERFORM card_app.cards_v1_check(total<=20000 AND (SELECT count(*)=count(DISTINCT value->>'groupId') FROM jsonb_array_elements(p_value->'publicGroupSelections')));
 PERFORM card_app.cards_v1_check(p_value->'displayLimit'='null'::jsonb OR jsonb_typeof(p_value->'displayLimit')='number' AND (p_value->>'displayLimit')::numeric BETWEEN 1 AND 9007199254740991 AND trunc((p_value->>'displayLimit')::numeric)=(p_value->>'displayLimit')::numeric);
END $$;

CREATE FUNCTION card_app.ui2_cards_source(p_mid text,p_template jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE source jsonb; selection jsonb; q jsonb; home jsonb; config jsonb;
BEGIN
 PERFORM card_app.assert_service_role();
 IF p_template->'schemaVersion'='2'::jsonb THEN
  SELECT jsonb_build_object('categories',COALESCE(jsonb_agg(jsonb_build_object('categoryId',c.id,'productIds',COALESCE((SELECT jsonb_agg(DISTINCT i.value) FROM jsonb_array_elements(p_template->'publicGroupSelections') g CROSS JOIN LATERAL jsonb_array_elements(g->'productIds') i),'[]'::jsonb),'limit',NULL)),'[]'::jsonb)) INTO selection
  FROM (SELECT id FROM card_app.catalog_terms WHERE merchant_id=p_mid AND kind='category' UNION ALL SELECT '') c;
 ELSE selection:=p_template;END IF;
 source:=card_app.content_v1_source(p_mid,selection);
 q:=card_app.ui2_content_questionnaire(p_mid);home:=card_app.ui2_content_home(p_mid);
 config:=card_app.ui2_content_config(p_mid);
 RETURN source||jsonb_build_object('contact',card_app.ui2_content_contact(p_mid)-'assets'-'schemaVersion','questions',q->'questions','questionnaireSchemaVersion',COALESCE(q->'schemaVersion','1'::jsonb),'home',home,'homeAssets',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',m.id,'kind',m.kind,'contentType',m.content_type,'bytes',m.bytes,'hasPoster',m.objects ? 'poster') ORDER BY m.id COLLATE "C") FROM card_app.merchant_media m WHERE m.merchant_id=p_mid AND card_app.ui2_cards_media_ids(home) ? m.id),'[]'::jsonb),'merchant',(source->'merchant')||jsonb_build_object('uiConfig',config));
END $$;

CREATE FUNCTION card_app.ui2_cards_media_ids(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb:='[]'::jsonb; pair record; item jsonb;
BEGIN
 PERFORM card_app.assert_service_role();
 IF jsonb_typeof(p_value)='array' THEN FOR item IN SELECT value FROM jsonb_array_elements(p_value) LOOP result:=result||card_app.ui2_cards_media_ids(item);END LOOP;
 ELSIF jsonb_typeof(p_value)='object' THEN FOR pair IN SELECT * FROM jsonb_each(p_value) LOOP
  IF pair.key='mediaIds' AND jsonb_typeof(pair.value)='array' THEN result:=result||pair.value;
  ELSIF pair.key IN('mediaId','videoMediaId','coverMediaId','posterMediaId') AND jsonb_typeof(pair.value)='string' AND pair.value<>'""'::jsonb THEN result:=result||jsonb_build_array(pair.value);
  ELSE result:=result||card_app.ui2_cards_media_ids(pair.value);END IF;
 END LOOP;END IF; RETURN result;
END $$;

CREATE FUNCTION card_app.ui2_cards_public_legacy(p_value jsonb,p_modules jsonb,p_qr text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb:='{}'::jsonb; pair record; section text; value jsonb;
BEGIN
 PERFORM card_app.assert_service_role();
 FOR pair IN SELECT * FROM jsonb_each(COALESCE(p_value,'{}'::jsonb)) LOOP
  section:=CASE pair.key WHEN 'description' THEN 'hero' WHEN 'intro' THEN 'hero' WHEN 'services' THEN 'business' WHEN 'series' THEN 'featured' WHEN 'cases' THEN 'factory' WHEN 'qualifications' THEN 'cooperation' ELSE NULL END;
  IF section IS NOT NULL AND p_modules ? section AND (pair.key='description' OR pair.value->'enabled' IS DISTINCT FROM 'false'::jsonb) THEN
   value:=card_app.ui2_cards_strip_qr(pair.value,p_qr);result:=result||jsonb_build_object(pair.key,value);
  END IF;
 END LOOP;RETURN result;
END $$;
CREATE FUNCTION card_app.ui2_cards_strip_qr(p_value jsonb,p_qr text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb; pair record;
BEGIN
 PERFORM card_app.assert_service_role();
 IF jsonb_typeof(p_value)='object' THEN
  result:='{}'::jsonb;FOR pair IN SELECT * FROM jsonb_each(p_value) LOOP
   result:=result||jsonb_build_object(pair.key,CASE WHEN pair.key='mediaIds' THEN card_app.cards_v1_public_media(pair.value,p_qr) ELSE card_app.ui2_cards_strip_qr(pair.value,p_qr) END);
  END LOOP;RETURN result;
 ELSIF jsonb_typeof(p_value)='array' THEN RETURN COALESCE((SELECT jsonb_agg(card_app.ui2_cards_strip_qr(value,p_qr) ORDER BY ord) FROM jsonb_array_elements(p_value) WITH ORDINALITY i(value,ord)),'[]'::jsonb);
 ELSE RETURN p_value;END IF;
END $$;
CREATE FUNCTION card_app.ui2_cards_resolve(p_mid text,p_template jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE source jsonb; q jsonb; result jsonb; snapshot jsonb; company jsonb; home jsonb; modules jsonb:='{}'::jsonb; ordering jsonb:='[]'::jsonb; groups jsonb; public_groups jsonb:='[]'::jsonb; products jsonb:='[]'::jsonb; assets jsonb:='[]'::jsonb; used jsonb:='[]'::jsonb; ids jsonb; media jsonb; g jsonb; product jsonb; v_id text; section text; private_qr text; limit_n numeric; asset jsonb;
BEGIN
 PERFORM card_app.assert_service_role();PERFORM card_app.ui2_cards_template(p_template,true);
 source:=card_app.ui2_cards_source(p_mid,p_template);q:=source->'questionnaireSchemaVersion';
 IF p_template->'schemaVersion' IS DISTINCT FROM '2'::jsonb THEN
  source:=jsonb_set(source,'{merchant,uiConfig}',card_app.content_v1_ui(source->'merchant'->>'sceneType',source->'merchant'->'uiConfig'));
  result:=card_app.cards_v1_resolve(p_template,source);
  IF q='2'::jsonb THEN result:=result||jsonb_build_object('questionnaireSchemaVersion',2);END IF;
  RETURN result;
 END IF;
 home:=source->'home';private_qr:=source->'contact'->>'qrMediaId';
 FOR section IN SELECT value#>>'{}' FROM jsonb_array_elements(home->'moduleOrder') LOOP
  IF section='hero' OR p_template->'sections'->section->'selected'='true'::jsonb AND home->'modules'->section->'enabled' IS DISTINCT FROM 'false'::jsonb THEN modules:=modules||jsonb_build_object(section,card_app.ui2_cards_strip_qr(home->'modules'->section,private_qr));ordering:=ordering||jsonb_build_array(section);END IF;
 END LOOP;
 company:=jsonb_build_object('name',source->'profile'->'name','englishName',source->'profile'->'englishName','slogan',source->'profile'->'slogan','home',jsonb_build_object('schemaVersion',2,'moduleOrder',ordering,'modules',modules)||CASE WHEN home ? 'legacy' THEN jsonb_build_object('legacy',card_app.ui2_cards_public_legacy(home->'legacy',modules,private_qr)) ELSE '{}'::jsonb END);
 SELECT COALESCE(jsonb_agg(value ORDER BY (value->>'order')::numeric),'[]'::jsonb) INTO groups FROM jsonb_array_elements(source->'merchant'->'uiConfig'->'catalogPublicGroups') WHERE value->'enabled'='true'::jsonb;
 IF jsonb_array_length(groups)=0 THEN groups:='[{"id":"","name":"未分组","order":0,"enabled":true}]'::jsonb;END IF;
 limit_n:=CASE WHEN p_template->'displayLimit'='null'::jsonb THEN 20000 ELSE (p_template->>'displayLimit')::numeric END;
 FOR g IN SELECT value FROM jsonb_array_elements(groups) LOOP
  SELECT value->'productIds' INTO ids FROM jsonb_array_elements(p_template->'publicGroupSelections') WHERE value->>'groupId'=g->>'id';
  FOR v_id IN SELECT value#>>'{}' FROM jsonb_array_elements(COALESCE(ids,'[]'::jsonb)) LOOP
   IF used ? v_id OR jsonb_array_length(products)>=limit_n THEN CONTINUE;END IF;
   SELECT value INTO product FROM jsonb_array_elements(source->'products') WHERE value->>'id'=v_id;
   IF product IS NULL THEN CONTINUE;END IF;
   media:=card_app.cards_v1_public_media(product->'mediaIds',private_qr);IF jsonb_array_length(media)=0 THEN CONTINUE;END IF;
   used:=used||jsonb_build_array(v_id);
   products:=products||jsonb_build_array(jsonb_build_object('id',product->'id','name',product->'name','sku',product->'sku','description',product->'description','categoryId',product->'categoryId','categoryName',g->'name','mediaIds',media,'tagNames',COALESCE((SELECT jsonb_agg(t.value->'name' ORDER BY i.ord) FROM jsonb_array_elements(product->'tagIds') WITH ORDINALITY i(value,ord) JOIN jsonb_array_elements(source->'tags') t(value) ON t.value->>'id'=i.value#>>'{}'),'[]'::jsonb)));
  END LOOP;
 END LOOP;
 FOR g IN SELECT value FROM jsonb_array_elements(groups) LOOP
  SELECT COALESCE(jsonb_agg(i.value ORDER BY i.ord),'[]'::jsonb) INTO ids FROM jsonb_array_elements(p_template->'publicGroupSelections') s CROSS JOIN LATERAL jsonb_array_elements(s->'productIds') WITH ORDINALITY i(value,ord) WHERE s->>'groupId'=g->>'id' AND used ? (i.value#>>'{}');
  IF jsonb_array_length(ids)>0 THEN public_groups:=public_groups||jsonb_build_array(jsonb_build_object('id',g->'id','name',g->'name','productIds',ids));END IF;
 END LOOP;
 media:=card_app.ui2_cards_media_ids(company)||card_app.ui2_cards_media_ids(products);
 FOR v_id IN SELECT DISTINCT value#>>'{}' COLLATE "C" FROM jsonb_array_elements(media) WHERE value#>>'{}'<>private_qr ORDER BY 1 LOOP
  SELECT jsonb_build_object('id',m.id,'kind',m.kind,'contentType',m.content_type,'bytes',m.bytes,'hasPoster',m.objects ? 'poster') INTO asset FROM card_app.merchant_media m WHERE m.merchant_id=p_mid AND m.id=v_id;
  IF asset IS NULL THEN PERFORM card_app.raise_business_error('invalid_input','media_missing_or_kind');END IF;assets:=assets||jsonb_build_array(asset);
 END LOOP;
 snapshot:=jsonb_build_object('schemaVersion',2,'company',company,'products',products,'contact',jsonb_build_object('maskedPhone',card_app.cards_v1_mask(source->'contact'->>'phone'),'locked',true),'assets',assets,'productCount',jsonb_array_length(products),'moduleCount',2+jsonb_array_length(ordering),'sceneType',source->'merchant'->'sceneType','uiConfig',source->'merchant'->'uiConfig','publicGroups',public_groups,'showTabs',jsonb_array_length(public_groups)>1);
 RETURN jsonb_build_object('snapshot',snapshot,'contact',source->'contact','questions',source->'questions','cardName',p_template->'name','questionnaireSchemaVersion',q,'dataVersion',source->'merchant'->'dataVersion');
END $$;
CREATE FUNCTION card_app.ui2_cards_summary(p_mid text,p_id text,p_name text,p_selection jsonb,p_detail boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE pub jsonb; snapshot jsonb; result jsonb;
BEGIN
 PERFORM card_app.assert_service_role();pub:=card_app.ui2_cards_resolve(p_mid,p_selection||jsonb_build_object('name',p_name));snapshot:=pub->'snapshot';
 result:=jsonb_build_object('id',p_id,'name',p_name,'companyName',snapshot->'company'->'name','productCount',snapshot->'productCount','moduleCount',snapshot->'moduleCount','coverMediaId',COALESCE(snapshot->'products'->0->'mediaIds'->>0,(SELECT value->>'id' FROM jsonb_array_elements(snapshot->'assets') WHERE value->>'kind'='image' LIMIT 1),''),'sentCount',(SELECT count(*) FROM card_app.shared_cards WHERE template_id=p_id AND active));
 IF p_detail THEN result:=result||p_selection;END IF;
 IF p_selection->'schemaVersion'='2'::jsonb THEN result:=result||jsonb_build_object('schemaVersion',2,'publicGroups',snapshot->'publicGroups','showTabs',snapshot->'showTabs');END IF;
 RETURN result;
END $$;
CREATE FUNCTION card_app.ui2_cards_current(p_card text,p_revision text,p_mismatch text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb; snapshot jsonb; v integer;
BEGIN
 PERFORM card_app.assert_service_role();result:=card_app.cards_v1_current(p_card,p_revision,p_mismatch);
 SELECT COALESCE((private_snapshot->>'questionnaireSchemaVersion')::integer,1) INTO v FROM card_app.card_publications WHERE id=result->>'revision';
 snapshot:=result->'snapshot';snapshot:=snapshot||jsonb_build_object('sceneType',COALESCE(snapshot->'sceneType','"merchant"'::jsonb),'uiConfig',CASE WHEN snapshot->'schemaVersion'='2'::jsonb THEN snapshot->'uiConfig' ELSE card_app.content_v1_ui(COALESCE(snapshot->>'sceneType','merchant'),snapshot->'uiConfig') END);
 RETURN result||jsonb_build_object('snapshot',snapshot,'uiConfig',snapshot->'uiConfig','questionnaireSchemaVersion',v,'products',snapshot->'products');
END $$;
CREATE FUNCTION card_app.ui2_cards_read(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE t card_app.card_templates%ROWTYPE; result jsonb; context jsonb; value jsonb; unlocked boolean; now_at timestamptz; digest text; section text;
BEGIN
 PERFORM card_app.assert_service_role();PERFORM card_app.cards_v1_check(jsonb_typeof(p_input)='object');
 IF p_operation IN('cards.templateList','cards.templateGet','cards.preview','cards.ownerInput') THEN
  PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
  IF p_operation='cards.templateList' THEN
   PERFORM card_app.identity_v1_shape(p_input,ARRAY[]::text[],ARRAY[]::text[]);
   SELECT jsonb_build_object('items',COALESCE(jsonb_agg(card_app.ui2_cards_summary(merchant_id,id,name,selection,false) ORDER BY updated_at DESC,id COLLATE "C"),'[]'::jsonb)) INTO result FROM card_app.card_templates WHERE merchant_id=p_merchant_id AND deleted_at IS NULL;RETURN result;
  ELSIF p_operation='cards.preview' THEN
   PERFORM card_app.identity_v1_shape(p_input,ARRAY['draft'],ARRAY['draft']);PERFORM card_app.ui2_cards_template(p_input->'draft',true);
   RETURN card_app.ui2_cards_resolve(p_merchant_id,p_input->'draft')->'snapshot';
  ELSE
   PERFORM card_app.identity_v1_shape(p_input,ARRAY['templateId'],ARRAY['templateId']);PERFORM card_app.cards_v1_check(jsonb_typeof(p_input->'templateId')='string' AND p_input->>'templateId' ~ '^[A-Za-z0-9_-]{1,128}$');
   SELECT * INTO t FROM card_app.card_templates WHERE merchant_id=p_merchant_id AND id=p_input->>'templateId' AND deleted_at IS NULL;
   IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default');END IF;
   IF p_operation='cards.templateGet' THEN RETURN card_app.ui2_cards_summary(t.merchant_id,t.id,t.name,t.selection,true);END IF;
   RETURN jsonb_build_object('template',t.selection||jsonb_build_object('id',t.id,'name',t.name),'templateVersion',t.version,'dataVersion',(SELECT data_version FROM card_app.merchants WHERE id=p_merchant_id),'source',card_app.ui2_cards_source(p_merchant_id,t.selection||jsonb_build_object('name',t.name)));
  END IF;
 ELSIF p_operation='cards.publicView' THEN
  PERFORM card_app.identity_v1_shape(p_input,ARRAY['kind','card','version','id','section'],ARRAY['kind','card','version','id','section']);
  PERFORM card_app.cards_v1_check(p_merchant_id IS NULL AND jsonb_typeof(p_input->'kind')='string' AND p_input->>'kind' IN('card','product','section') AND jsonb_typeof(p_input->'card')='string' AND p_input->>'card' ~ '^[A-Za-z0-9_-]{43}$');
  PERFORM card_app.engagement_v1_text(p_input->'version',128,true);PERFORM card_app.engagement_v1_text(p_input->'id',128,true);PERFORM card_app.engagement_v1_text(p_input->'section',128,true);
  PERFORM card_app.cards_v1_check(CASE p_input->>'kind' WHEN 'card' THEN p_input->'id'='null'::jsonb AND p_input->'section'='null'::jsonb WHEN 'product' THEN jsonb_typeof(p_input->'id')='string' AND p_input->'section'='null'::jsonb ELSE jsonb_typeof(p_input->'id')='string' AND jsonb_typeof(p_input->'section')='string' END);
  context:=card_app.ui2_cards_current(p_input->>'card',p_input->>'version','public');value:=context->'snapshot';
  IF p_input->>'kind'='card' THEN
   IF value->'uiConfig'->'contact'->>'questionnaireMode'<>'required' THEN value:=value||jsonb_build_object('contact',(context->'contact')||jsonb_build_object('maskedPhone',context->'maskedPhone','locked',false));END IF;
   RETURN value||jsonb_build_object('card',p_input->'card','revision',context->'revision');
  ELSIF p_input->>'kind'='product' THEN SELECT product INTO result FROM jsonb_array_elements(value->'products') product WHERE product->>'id'=p_input->>'id';
  ELSE
   section:=p_input->>'section';PERFORM card_app.cards_v1_check(section IN('services','series','cases','qualifications','categories','featured','business','cooperation'));
   SELECT item INTO result FROM jsonb_array_elements(COALESCE(value->'company'->section->'items',value->'company'->'home'->'modules'->section->'items','[]'::jsonb)) item WHERE item->>'id'=p_input->>'id';
  END IF;
  IF result IS NULL THEN IF p_input->>'kind'='product' THEN PERFORM card_app.raise_business_error('product_not_found','card_product_missing');ELSE PERFORM card_app.raise_business_error('company_item_not_found','default');END IF;END IF;RETURN result;
 ELSIF p_operation IN('cards.contactPrepare','cards.contactGet') THEN
  PERFORM card_app.cards_v1_check(p_merchant_id IS NULL);p_context:=card_app.identity_v1_fresh_context(p_context);now_at:=card_app.identity_v1_context(p_context);
  IF p_operation='cards.contactPrepare' THEN
   PERFORM card_app.identity_v1_shape(p_input,ARRAY['card','visitor','revision','submissionKey'],ARRAY['card','visitor','revision','submissionKey']);
   context:=card_app.engagement_v1_prepare(p_input->>'card',p_input->'visitor',p_input->'revision',p_input->'submissionKey',now_at);
   context:=card_app.ui2_cards_current(p_input->>'card',p_input->>'revision','submission');
   RETURN jsonb_build_object('revision',context->'revision','questions',context->'questions','questionnaireSchemaVersion',context->'questionnaireSchemaVersion');
  END IF;
  PERFORM card_app.identity_v1_shape(p_input,ARRAY['card','visitor','expectedRevision'],ARRAY['card','visitor','expectedRevision']);PERFORM card_app.engagement_v1_visitor_input(p_input->'visitor');PERFORM card_app.engagement_v1_text(p_input->'expectedRevision',128,true);PERFORM card_app.cards_v1_check(jsonb_typeof(p_input->'card')='string' AND p_input->>'card' ~ '^[A-Za-z0-9_-]{43}$');
  context:=card_app.ui2_cards_current(p_input->>'card',p_input->>'expectedRevision','contact');
  unlocked:=context->'uiConfig'->'contact'->>'questionnaireMode'<>'required';
  IF NOT unlocked AND p_input->'visitor'->'present'='true'::jsonb THEN digest:=card_app.engagement_v1_visitor(p_input->>'card',p_input->'visitor',now_at);unlocked:=card_app.engagement_v1_grant(p_input->>'card',context->>'revision',digest,now_at);END IF;
  RETURN card_app.engagement_v1_projection(context,unlocked)||jsonb_build_object('questionnaireSchemaVersion',context->'questionnaireSchemaVersion');
 ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');END IF;RETURN NULL;
END $$;
CREATE FUNCTION card_app.ui2_cards_submission_questions(p_context jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE version integer;
BEGIN
 PERFORM card_app.assert_service_role();
 SELECT COALESCE((private_snapshot->>'questionnaireSchemaVersion')::integer,1) INTO version FROM card_app.card_publications WHERE id=p_context->>'revision';
 IF version=2 THEN RETURN COALESCE((SELECT jsonb_agg(value ORDER BY ord) FROM jsonb_array_elements(p_context->'questions') WITH ORDINALITY q(value,ord) WHERE value->'visible' IS DISTINCT FROM 'false'::jsonb),'[]'::jsonb);END IF;
 RETURN p_context->'questions';
END $$;
CREATE FUNCTION card_app.ui2_cards_validate_answers(p_context jsonb,p_answers jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE version integer; questions jsonb;
BEGIN
 PERFORM card_app.assert_service_role();questions:=card_app.ui2_cards_submission_questions(p_context);
 PERFORM card_app.engagement_v1_answers(questions,p_answers);
 SELECT COALESCE((private_snapshot->>'questionnaireSchemaVersion')::integer,1) INTO version FROM card_app.card_publications WHERE id=p_context->>'revision';
 IF version=2 THEN PERFORM card_app.cards_v1_check(jsonb_typeof(p_answers->'contact')='string' AND card_app.identity_v1_trim(p_answers->>'contact')<>'');END IF;
END $$;
CREATE FUNCTION card_app.ui2_cards_command(p_context jsonb,p_operation text,p_merchant_id text,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE now_at timestamptz; context jsonb; digest text; intents jsonb:='[]'::jsonb; v_id text; product jsonb; lead card_app.card_leads%ROWTYPE;
BEGIN
 PERFORM card_app.assert_service_role();PERFORM card_app.cards_v1_check(jsonb_typeof(p_input)='object');
 p_context:=card_app.identity_v1_fresh_context(p_context);now_at:=card_app.identity_v1_context(p_context);
 IF p_operation IN('cards.templateSave','cards.templateRefresh','cards.templateDelete') THEN
  PERFORM card_app.ui2_authorize(p_context,p_merchant_id,true);
  IF p_operation='cards.templateSave' THEN
   PERFORM card_app.identity_v1_shape(p_input,ARRAY['id','create','value'],ARRAY['id','create','value']);PERFORM card_app.ui2_cards_template(p_input->'value',false);
   PERFORM card_app.cards_v1_check(jsonb_typeof(p_input->'id')='string' AND p_input->>'id' ~ '^[A-Za-z0-9_-]{1,128}$' AND jsonb_typeof(p_input->'create')='boolean');
   IF p_input->'create'='true'::jsonb THEN INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES(p_input->>'id',p_merchant_id,p_input->'value'->>'name',(p_input->'value')-'name',now_at);
   ELSE
    UPDATE card_app.card_templates SET name=p_input->'value'->>'name',selection=(p_input->'value')-'name',version=version+1,updated_at=now_at WHERE merchant_id=p_merchant_id AND id=p_input->>'id' AND deleted_at IS NULL;
    IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default');END IF;
   END IF;
  ELSE
   PERFORM card_app.identity_v1_shape(p_input,ARRAY['id'],ARRAY['id']);PERFORM card_app.cards_v1_check(jsonb_typeof(p_input->'id')='string' AND p_input->>'id' ~ '^[A-Za-z0-9_-]{1,128}$');
   UPDATE card_app.card_templates SET deleted_at=CASE WHEN p_operation='cards.templateDelete' THEN now_at ELSE NULL END,updated_at=now_at,version=version+1 WHERE merchant_id=p_merchant_id AND id=p_input->>'id' AND deleted_at IS NULL;
   IF NOT FOUND THEN PERFORM card_app.raise_business_error('template_not_found','default');END IF;
  END IF;
  RETURN jsonb_build_object('id',p_input->'id')||CASE WHEN p_operation='cards.templateDelete' THEN '{"deleted":true}'::jsonb ELSE '{}'::jsonb END;
 ELSIF p_operation='cards.contactSubmit' THEN
  PERFORM card_app.cards_v1_check(p_merchant_id IS NULL);
  PERFORM card_app.identity_v1_shape(p_input,ARRAY['card','visitor','revision','submissionKey','answers','intentProductIds','leadId'],ARRAY['card','visitor','revision','submissionKey','answers','intentProductIds','leadId']);
  PERFORM pg_advisory_xact_lock(8042026113001::bigint);
  context:=card_app.engagement_v1_prepare(p_input->>'card',p_input->'visitor',p_input->'revision',p_input->'submissionKey',now_at);
  context:=card_app.ui2_cards_current(p_input->>'card',p_input->>'revision','submission');digest:=p_input->'visitor'->>'digest';
  PERFORM card_app.ui2_cards_validate_answers(context,p_input->'answers');
  IF context->'questionnaireSchemaVersion'='2'::jsonb AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(context->'questions') q WHERE q->>'id'='contact' AND jsonb_typeof(p_input->'answers'->'contact')='string' AND card_app.identity_v1_trim(p_input->'answers'->>'contact')<>'') THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');END IF;
  PERFORM card_app.cards_v1_check(jsonb_typeof(p_input->'intentProductIds')='array' AND jsonb_array_length(p_input->'intentProductIds')<=20000 AND (SELECT count(*)=count(DISTINCT x) FROM jsonb_array_elements(p_input->'intentProductIds') x));
  FOR v_id IN SELECT value#>>'{}' FROM jsonb_array_elements(p_input->'intentProductIds') LOOP
   SELECT value INTO product FROM jsonb_array_elements(context->'products') WHERE value->>'id'=v_id;
   IF product IS NULL THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');END IF;
   intents:=intents||jsonb_build_array(jsonb_build_object('id',product->'id','name',product->'name','sku',product->'sku'));
  END LOOP;
  SELECT * INTO lead FROM card_app.card_leads WHERE visitor_digest=digest AND card=p_input->>'card' AND revision_id=context->>'revision';
  IF FOUND THEN
   IF lead.grant_expires_at<=now_at THEN PERFORM card_app.raise_business_error('card_visitor_required','default');END IF;
   IF lead.submission_key=p_input->>'submissionKey' AND (lead.answers IS DISTINCT FROM p_input->'answers' OR lead.intent_products IS DISTINCT FROM intents) THEN PERFORM card_app.raise_business_error('submission_key_reused','default');END IF;
  ELSE
   PERFORM card_app.cards_v1_check(jsonb_typeof(p_input->'leadId')='string' AND p_input->>'leadId' ~ '^[A-Za-z0-9_-]{1,128}$');
   INSERT INTO card_app.card_leads(id,visitor_digest,card,revision_id,merchant_id,template_id,submission_key,answers,question_snapshot,submitted_at,grant_expires_at,questionnaire_schema_version,intent_products) VALUES(p_input->>'leadId',digest,p_input->>'card',context->>'revision',context->>'merchantId',context->>'templateId',p_input->>'submissionKey',p_input->'answers',context->'questions',now_at,now_at+interval '7 days',(context->>'questionnaireSchemaVersion')::integer,intents);
   UPDATE card_app.card_visitors SET expires_at=now_at+interval '7 days' WHERE token_digest=digest;
   PERFORM card_app.engagement_v1_enqueue(p_input->>'leadId',now_at);
   UPDATE card_app.notification_outbox SET payload=payload||jsonb_build_object('questionnaireSchemaVersion',context->'questionnaireSchemaVersion','intentProducts',intents) WHERE lead_id=p_input->>'leadId';
  END IF;
  RETURN jsonb_build_object('submitted',true,'revision',context->'revision');
 ELSE PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default');END IF;RETURN NULL;
END $$;
CREATE FUNCTION card_app.ui2_cards_canonical(p_value jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM card_app.assert_service_role();
 IF jsonb_typeof(p_value)='object' THEN RETURN '{'||COALESCE((SELECT string_agg(to_jsonb(key)::text||':'||card_app.ui2_cards_canonical(value),',' ORDER BY key COLLATE "C") FROM jsonb_each(p_value)),'')||'}';
 ELSIF jsonb_typeof(p_value)='array' THEN RETURN '['||COALESCE((SELECT string_agg(card_app.ui2_cards_canonical(value),',' ORDER BY ord) FROM jsonb_array_elements(p_value) WITH ORDINALITY i(value,ord)),'')||']';
 ELSE RETURN COALESCE(p_value::text,'null');END IF;
END $$;
ALTER FUNCTION card_app.cards_v3_identity(text,jsonb) RENAME TO ui2_cards_legacy_identity;
CREATE FUNCTION card_app.cards_v3_identity(p_mid text,p_template jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE pub jsonb;
BEGIN
 PERFORM card_app.assert_service_role();
 IF p_template->'schemaVersion'='2'::jsonb OR card_app.ui2_content_questionnaire(p_mid)->'schemaVersion'='2'::jsonb THEN
  pub:=card_app.ui2_cards_resolve(p_mid,p_template);
  RETURN card_app.ui2_cards_canonical(jsonb_build_array(pub->'snapshot',pub->'contact',pub->'questions',pub->'cardName',pub->'questionnaireSchemaVersion'));
 END IF;RETURN card_app.ui2_cards_legacy_identity(p_mid,p_template);
END $$;
ALTER FUNCTION card_app.cards_v1_revision(text,text,text,text,text,jsonb) RENAME TO ui2_cards_legacy_revision;
CREATE FUNCTION card_app.cards_v1_revision(p_merchant_id text,p_template_id text,p_revision_id text,p_canonical_text text,p_fingerprint text,p_expected jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE existing card_app.card_publications%ROWTYPE;
BEGIN
 PERFORM card_app.assert_service_role();
 IF jsonb_array_length(p_canonical_text::jsonb)=4 THEN RETURN card_app.ui2_cards_legacy_revision(p_merchant_id,p_template_id,p_revision_id,p_canonical_text,p_fingerprint,p_expected);END IF;
 PERFORM card_app.cards_v1_check(jsonb_array_length(p_canonical_text::jsonb)=5 AND (p_canonical_text::jsonb)->4 IN('1'::jsonb,'2'::jsonb));
 SELECT * INTO existing FROM card_app.card_publications WHERE template_id=p_template_id AND fingerprint=p_fingerprint;
 IF FOUND THEN IF existing.canonical_text::jsonb IS DISTINCT FROM p_canonical_text::jsonb THEN PERFORM card_app.raise_business_error('card_revision_conflict','default');END IF;RETURN existing.id;END IF;
 INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint) VALUES(p_revision_id,p_merchant_id,p_template_id,p_fingerprint,p_expected->'snapshot',jsonb_build_object('contact',p_expected->'contact','questions',p_expected->'questions','cardName',p_expected->'cardName','questionnaireSchemaVersion',(p_canonical_text::jsonb)->4),p_canonical_text,p_fingerprint);
 RETURN p_revision_id;
END $$;
ALTER FUNCTION card_app.cards_v5_revision_slots(text,text,text,text,text,jsonb,jsonb) RENAME TO ui2_cards_legacy_slots;
CREATE FUNCTION card_app.cards_v5_revision_slots(p_merchant_id text,p_template_id text,p_revision_id text,p_canonical_text text,p_fingerprint text,p_snapshot jsonb,p_private jsonb) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM card_app.assert_service_role();
 IF jsonb_array_length(p_canonical_text::jsonb)=5 THEN
  RETURN card_app.cards_v1_revision(p_merchant_id,p_template_id,p_revision_id,p_canonical_text,p_fingerprint,jsonb_build_object('snapshot',p_snapshot,'contact',p_private->'contact','questions',p_private->'questions','cardName',p_private->'cardName','questionnaireSchemaVersion',p_private->'questionnaireSchemaVersion'));
 END IF;
 RETURN card_app.ui2_cards_legacy_slots(p_merchant_id,p_template_id,p_revision_id,p_canonical_text,p_fingerprint,p_snapshot,p_private);
END $$;
DO $ui2_patch$
DECLARE definition text; fn text;
BEGIN
 FOREACH fn IN ARRAY ARRAY['public.card_cards_v3_prepare(jsonb,jsonb)','public.card_cards_v2_commit(jsonb,jsonb)'] LOOP
  definition:=pg_get_functiondef(fn::regprocedure);
  definition:=replace(definition,'t.id=p_args->>''templateId''','t.id=p_args->>''templateId'' AND t.deleted_at IS NULL');
  definition:=replace(definition,'id=p_args->>''templateId'';','id=p_args->>''templateId'' AND deleted_at IS NULL;');
  IF fn='public.card_cards_v2_commit(jsonb,jsonb)' THEN
   definition:=replace(definition,'v_private:=pg_catalog.jsonb_build_object(''contact'',v_identity->1,''questions'',v_identity->2,''cardName'',v_identity->3);','v_private:=pg_catalog.jsonb_build_object(''contact'',v_identity->1,''questions'',v_identity->2,''cardName'',v_identity->3)||CASE WHEN pg_catalog.jsonb_array_length(v_identity)=5 THEN pg_catalog.jsonb_build_object(''questionnaireSchemaVersion'',v_identity->4) ELSE ''{}''::jsonb END;');
  END IF;
  EXECUTE definition;
 END LOOP;
END $ui2_patch$;
DO $ui2_legacy_submission$
DECLARE definition text;
BEGIN
 definition:=pg_get_functiondef('public.card_engagement_v1_contact_submit(jsonb,jsonb,jsonb)'::regprocedure);
 definition:=replace(definition,'PERFORM card_app.engagement_v1_answers(v_context->''questions'',p_args->''answers'');','PERFORM card_app.ui2_cards_validate_answers(v_context,p_args->''answers'');');
 definition:=replace(definition,'question_snapshot,submitted_at,grant_expires_at)','question_snapshot,submitted_at,grant_expires_at,questionnaire_schema_version)');
 definition:=replace(definition,'v_now,v_now+INTERVAL ''7 days'');','v_now,v_now+INTERVAL ''7 days'',(SELECT COALESCE((private_snapshot->>''questionnaireSchemaVersion'')::integer,1) FROM card_app.card_publications WHERE id=v_context->>''revision''));');
 EXECUTE definition;
 definition:=pg_get_functiondef('card_app.engagement_v1_enqueue(text,timestamp with time zone)'::regprocedure);
 definition:=replace(definition,'''questions'',v_lead.question_snapshot,''answers'',v_lead.answers),v_lead.id)',
  '''questions'',v_lead.question_snapshot,''answers'',v_lead.answers)||CASE WHEN v_lead.questionnaire_schema_version=2 OR jsonb_array_length(v_lead.intent_products)>0 THEN jsonb_build_object(''questionnaireSchemaVersion'',v_lead.questionnaire_schema_version,''intentProducts'',v_lead.intent_products) ELSE ''{}''::jsonb END,v_lead.id)');
 EXECUTE definition;
END $ui2_legacy_submission$;
DO $ui2_grants$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='card_app' AND (p.proname LIKE 'ui2_cards_%' OR p.proname IN('cards_v3_identity','cards_v1_revision','cards_v5_revision_slots')) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature);
 END LOOP;
END $ui2_grants$;
INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count) VALUES('20261211101000','card_ui2_cards',2,21);

COMMIT;
