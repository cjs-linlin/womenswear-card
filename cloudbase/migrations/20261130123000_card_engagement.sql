-- card_engagement / contract 1 / existing 21 application tables.
-- Isolated interface implementation; no real outbound sender or object store.
DO $card_engagement$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130122000' AND name='card_cards' AND schema_contract_version=1 AND application_table_count=21)
    OR pg_catalog.to_regprocedure('card_app.cards_v1_current(text,text,text)') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CARD_ENGAGEMENT_CARDS_REQUIRED';
  END IF;
  IF EXISTS(SELECT 1 FROM card_meta.schema_migrations WHERE version='20261130123000' OR name='card_engagement')
    OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE (n.nspname='card_app' AND p.proname ~ '^engagement_v1_') OR (n.nspname='public' AND p.proname ~ '^card_engagement_v1_')) THEN
    RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CARD_ENGAGEMENT_OBJECT_COLLISION';
  END IF;

  EXECUTE $engagement_ddl_0$
    CREATE FUNCTION card_app.engagement_v1_valid(p_condition boolean) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_0$

    BEGIN
      PERFORM card_app.assert_service_role();

  IF p_condition IS NOT TRUE THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
    END
    $engagement_body_0$;
  $engagement_ddl_0$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_valid(boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_valid(boolean) TO service_role;

  EXECUTE $engagement_ddl_1$
    CREATE FUNCTION card_app.engagement_v1_shape(p_value jsonb, p_fields text[]) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_1$

    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_typeof(p_value)='object');
  PERFORM card_app.engagement_v1_valid(p_value ?& p_fields AND NOT EXISTS
    (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_value) k WHERE NOT k=ANY(p_fields)));
    END
    $engagement_body_1$;
  $engagement_ddl_1$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_shape(jsonb, text[]) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_shape(jsonb, text[]) TO service_role;

  EXECUTE $engagement_ddl_2$
    CREATE FUNCTION card_app.engagement_v1_text(p_value jsonb, p_max integer, p_nullable boolean) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_2$

    BEGIN
      PERFORM card_app.assert_service_role();

  IF p_nullable AND p_value='null'::jsonb THEN RETURN NULL; END IF;
  PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_typeof(p_value)='string');
  PERFORM card_app.engagement_v1_valid(card_app.identity_v1_utf16_length(p_value#>>'{}')<=p_max);
  RETURN p_value#>>'{}';
    END
    $engagement_body_2$;
  $engagement_ddl_2$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_text(jsonb, integer, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_text(jsonb, integer, boolean) TO service_role;

  EXECUTE $engagement_ddl_3$
    CREATE FUNCTION card_app.engagement_v1_owner_scope(p_context jsonb, p_merchant_id text, p_allow_service boolean) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_3$
    DECLARE v_owner jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  IF p_allow_service AND p_context->'actor'->>'kind'='service' THEN
    PERFORM card_app.identity_v1_service(p_context);
    RETURN 'business:service:notifications';
  END IF;
  v_owner:=card_app.identity_v1_owner(p_context,true);
  IF v_owner->'merchant'->>'id' IS DISTINCT FROM p_merchant_id THEN
    PERFORM card_app.raise_business_error('merchant_session_required','default');
  END IF;
  RETURN 'business:owner:'||p_merchant_id||':'||(p_context->'actor'->>'appId')||':'||(p_context->'actor'->>'tokenDigest');
    END
    $engagement_body_3$;
  $engagement_ddl_3$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_owner_scope(jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_owner_scope(jsonb, text, boolean) TO service_role;

  EXECUTE $engagement_ddl_4$
    CREATE FUNCTION card_app.engagement_v1_visitor_input(p_visitor jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_4$

    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.engagement_v1_shape(p_visitor,ARRAY['present','digest']);
  PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_typeof(p_visitor->'present')='boolean' AND
    (p_visitor->'digest'='null'::jsonb OR pg_catalog.jsonb_typeof(p_visitor->'digest')='string' AND (p_visitor->>'digest') ~ '^[0-9a-f]{64}$')
    AND (p_visitor->'present'='true'::jsonb OR p_visitor->'digest'='null'::jsonb));
    END
    $engagement_body_4$;
  $engagement_ddl_4$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_visitor_input(jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_visitor_input(jsonb) TO service_role;

  EXECUTE $engagement_ddl_5$
    CREATE FUNCTION card_app.engagement_v1_visitor(p_card text, p_visitor jsonb, p_now timestamp with time zone) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_5$

    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.engagement_v1_visitor_input(p_visitor);
  IF p_visitor->'present' IS DISTINCT FROM 'true'::jsonb OR pg_catalog.jsonb_typeof(p_visitor->'digest') IS DISTINCT FROM 'string'
    OR (p_visitor->>'digest') !~ '^[0-9a-f]{64}$' OR NOT EXISTS (SELECT 1 FROM card_app.card_visitors
      WHERE token_digest=p_visitor->>'digest' AND card=p_card AND expires_at>p_now AND revoked_at IS NULL) THEN
    PERFORM card_app.raise_business_error('card_visitor_required','default');
  END IF;
  RETURN p_visitor->>'digest';
    END
    $engagement_body_5$;
  $engagement_ddl_5$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_visitor(text, jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_visitor(text, jsonb, timestamp with time zone) TO service_role;

  EXECUTE $engagement_ddl_6$
    CREATE FUNCTION card_app.engagement_v1_grant(p_card text, p_revision text, p_digest text, p_now timestamp with time zone) RETURNS boolean
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_6$

    BEGIN
      PERFORM card_app.assert_service_role();

  RETURN EXISTS (SELECT 1 FROM card_app.card_leads WHERE card=p_card AND revision_id=p_revision
    AND visitor_digest=p_digest AND grant_expires_at>p_now);
    END
    $engagement_body_6$;
  $engagement_ddl_6$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_grant(text, text, text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_grant(text, text, text, timestamp with time zone) TO service_role;

  EXECUTE $engagement_ddl_7$
    CREATE FUNCTION card_app.engagement_v1_projection(p_context jsonb, p_unlocked boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_7$

    BEGIN
      PERFORM card_app.assert_service_role();

  RETURN pg_catalog.jsonb_build_object('revision',p_context->'revision','questions',CASE
    WHEN p_context->'uiConfig'->'contact'->>'questionnaireMode'='off' THEN '[]'::jsonb ELSE p_context->'questions' END,
    'contact',pg_catalog.jsonb_build_object('locked',NOT p_unlocked,'maskedPhone',p_context->'maskedPhone')
      ||CASE WHEN p_unlocked THEN p_context->'contact' ELSE '{}'::jsonb END);
    END
    $engagement_body_7$;
  $engagement_ddl_7$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_projection(jsonb, boolean) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_projection(jsonb, boolean) TO service_role;

  EXECUTE $engagement_ddl_8$
    CREATE FUNCTION card_app.engagement_v1_prepare(p_card text, p_visitor jsonb, p_revision jsonb, p_submission_key jsonb, p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_8$
    DECLARE v_context jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  v_context:=card_app.cards_v1_current(p_card,card_app.engagement_v1_text(p_revision,128,true),'submission');
  IF v_context->'uiConfig'->'contact'->>'questionnaireMode'='off' THEN
    PERFORM card_app.raise_business_error('card_questionnaire_disabled','default');
  END IF;
  PERFORM card_app.engagement_v1_visitor(p_card,p_visitor,p_now);
  IF pg_catalog.jsonb_typeof(p_submission_key) IS DISTINCT FROM 'string' OR (p_submission_key#>>'{}') !~ '^[A-Za-z0-9_-]{16,128}$' THEN
    PERFORM card_app.raise_business_error('invalid_submission_key','default');
  END IF;
  RETURN v_context;
    END
    $engagement_body_8$;
  $engagement_ddl_8$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_prepare(text, jsonb, jsonb, jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_prepare(text, jsonb, jsonb, jsonb, timestamp with time zone) TO service_role;

  EXECUTE $engagement_ddl_9$
    CREATE FUNCTION card_app.engagement_v1_answers(p_questions jsonb, p_answers jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_9$
    DECLARE v_question jsonb; v_id text; v_answer jsonb; v_ordered jsonb; v_text text;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_typeof(p_answers)='object');
  PERFORM card_app.engagement_v1_valid(NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_answers) k
    WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_questions) q WHERE q->>'id'=k)));
  FOR v_question IN SELECT value FROM pg_catalog.jsonb_array_elements(p_questions) LOOP
    v_id:=v_question->>'id'; v_answer:=p_answers->v_id;
    IF v_answer IS NULL THEN
      PERFORM card_app.engagement_v1_valid(v_id='contact' OR v_question->'required' IS DISTINCT FROM 'true'::jsonb);
      CONTINUE;
    END IF;
    IF v_question->>'type'='multiple' THEN
      PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_typeof(v_answer)='array');
      PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_array_length(v_answer)>0
        AND pg_catalog.jsonb_array_length(v_answer)<=pg_catalog.jsonb_array_length(v_question->'options'));
      SELECT COALESCE(pg_catalog.jsonb_agg(option ORDER BY ord),'[]'::jsonb) INTO v_ordered
        FROM pg_catalog.jsonb_array_elements(v_question->'options') WITH ORDINALITY options(option,ord)
        WHERE v_answer @> pg_catalog.jsonb_build_array(option);
      PERFORM card_app.engagement_v1_valid(v_answer=v_ordered);
    ELSE
      v_text:=card_app.engagement_v1_text(v_answer,1000,false);
      PERFORM card_app.engagement_v1_valid(v_text<>'' AND v_text=card_app.identity_v1_trim(v_text));
      IF v_question->>'type'='select' THEN
        PERFORM card_app.engagement_v1_valid((v_question->'options') @> pg_catalog.jsonb_build_array(v_text));
      END IF;
    END IF;
  END LOOP;
    END
    $engagement_body_9$;
  $engagement_ddl_9$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_answers(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_answers(jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_10$
    CREATE FUNCTION card_app.engagement_v1_settings(p_merchant_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_10$
    DECLARE v_s card_app.notification_settings%ROWTYPE; v_delivery jsonb; v_mode text;
    BEGIN
      PERFORM card_app.assert_service_role();

  SELECT * INTO v_s FROM card_app.notification_settings WHERE merchant_id=p_merchant_id;
  v_mode:=COALESCE(v_s.mode,'simulated');
  SELECT pg_catalog.jsonb_build_object('pending',COUNT(*) FILTER (WHERE state IN ('pending','sending')),
    'delivered',COUNT(*) FILTER (WHERE state='delivered'),'failed',COUNT(*) FILTER (WHERE state='failed'),
    'unknown',COUNT(*) FILTER (WHERE state='unknown')) INTO v_delivery
    FROM card_app.notification_outbox WHERE merchant_id=p_merchant_id AND mode=v_mode AND kind='lead';
  RETURN pg_catalog.jsonb_build_object('record',CASE WHEN v_s.merchant_id IS NULL THEN 'null'::jsonb ELSE pg_catalog.jsonb_build_object(
    'bindingId',v_s.binding_id,'mode',v_s.mode,'enabled',v_s.enabled,'groupName',v_s.settings->'groupName',
    'lastTestAtMs',v_s.settings->'lastTestAtMs','lastTestResult',v_s.settings->'lastTestResult',
    'secretHex',pg_catalog.encode(v_s.secret,'hex'),'rateKey',v_s.rate_key) END,'delivery',v_delivery);
    END
    $engagement_body_10$;
  $engagement_ddl_10$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_settings(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_settings(text) TO service_role;

  EXECUTE $engagement_ddl_11$
    CREATE FUNCTION card_app.engagement_v1_enqueue(p_lead_id text, p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_11$
    DECLARE v_lead card_app.card_leads%ROWTYPE; v_publication card_app.card_publications%ROWTYPE; v_s card_app.notification_settings%ROWTYPE; v_id text; v_count integer;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  SELECT * INTO v_lead FROM card_app.card_leads WHERE id=p_lead_id;
  IF NOT FOUND THEN PERFORM card_app.business_v1_raise_error('business_rpc_invalid','default'); END IF;
  SELECT s.* INTO v_s FROM card_app.notification_settings s JOIN card_app.merchants m ON m.id=s.merchant_id
    WHERE s.merchant_id=v_lead.merchant_id AND s.enabled AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>p_now);
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('enqueued',false,'id',NULL); END IF;
  SELECT * INTO v_publication FROM card_app.card_publications WHERE id=v_lead.revision_id
    AND merchant_id=v_lead.merchant_id AND template_id=v_lead.template_id;
  PERFORM card_app.engagement_v1_valid(FOUND);
  v_id:='lead:'||v_lead.id;
  INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,available_at,payload,lead_id)
    VALUES(v_id,v_lead.merchant_id,v_s.binding_id,'lead',v_s.mode,'pending',p_now,pg_catalog.jsonb_build_object(
      'card',v_lead.card,'revision',v_lead.revision_id,'cardName',v_publication.private_snapshot->'cardName',
      'merchantName',v_publication.snapshot->'company'->'name','submittedAt',card_app.identity_v1_ms(v_lead.submitted_at),
      'questions',v_lead.question_snapshot,'answers',v_lead.answers),v_lead.id) ON CONFLICT (lead_id) DO NOTHING;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN pg_catalog.jsonb_build_object('enqueued',v_count=1,'id',v_id);
    END
    $engagement_body_11$;
  $engagement_ddl_11$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_enqueue(text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_enqueue(text, timestamp with time zone) TO service_role;

  EXECUTE $engagement_ddl_12$
    CREATE FUNCTION card_app.engagement_v1_recover(p_now timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_12$
    DECLARE v_row record;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  DELETE FROM card_app.notification_attempts WHERE attempted_at<=p_now-INTERVAL '60 seconds';
  FOR v_row IN UPDATE card_app.notification_outbox SET state='unknown',claim_deadline=NULL,claim_token=NULL,payload='{}'::jsonb
    WHERE state='sending' AND claim_deadline<=p_now RETURNING kind,binding_id,last_attempt_at LOOP
    IF v_row.kind='test' THEN
      UPDATE card_app.notification_settings SET settings=settings||pg_catalog.jsonb_build_object('lastTestAtMs',
        card_app.identity_v1_ms(v_row.last_attempt_at),'lastTestResult','unknown') WHERE binding_id=v_row.binding_id;
    END IF;
  END LOOP;
  UPDATE card_app.notification_outbox q SET state='cancelled',payload='{}'::jsonb,claim_deadline=NULL,claim_token=NULL
    WHERE q.state='pending' AND NOT EXISTS (SELECT 1 FROM card_app.notification_settings s JOIN card_app.merchants m ON m.id=s.merchant_id
      WHERE s.binding_id=q.binding_id AND s.merchant_id=q.merchant_id AND s.enabled AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>p_now));
    END
    $engagement_body_12$;
  $engagement_ddl_12$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_recover(timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_recover(timestamp with time zone) TO service_role;

  EXECUTE $engagement_ddl_13$
    CREATE FUNCTION card_app.engagement_v1_job(p_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_13$
    DECLARE v_job jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  SELECT pg_catalog.jsonb_build_object('id',q.id,'merchantId',q.merchant_id,'bindingId',q.binding_id,'groupName',s.settings->'groupName',
    'kind',q.kind,'mode',q.mode,'attempts',q.attempts,'claimToken',q.claim_token,'claimDeadlineMs',card_app.identity_v1_ms(q.claim_deadline),'payload',q.payload)
    INTO v_job FROM card_app.notification_outbox q JOIN card_app.notification_settings s ON s.binding_id=q.binding_id
    AND s.merchant_id=q.merchant_id WHERE q.id=p_id;
  RETURN v_job;
    END
    $engagement_body_13$;
  $engagement_ddl_13$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_job(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_job(text) TO service_role;

  EXECUTE $engagement_ddl_14$
    CREATE FUNCTION card_app.engagement_v1_task_scope(p_context jsonb, p_id text) RETURNS text
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_14$
    DECLARE v_owner jsonb; v_merchant_id text;
    BEGIN
      PERFORM card_app.assert_service_role();

  IF p_context->'actor'->>'kind'='service' THEN PERFORM card_app.identity_v1_service(p_context); RETURN 'business:service:notifications'; END IF;
  v_owner:=card_app.identity_v1_owner(p_context,true);
  SELECT merchant_id INTO v_merchant_id FROM card_app.notification_outbox WHERE id=p_id;
  IF v_merchant_id IS NULL OR v_merchant_id IS DISTINCT FROM v_owner->'merchant'->>'id' THEN
    PERFORM card_app.raise_business_error('merchant_session_required','default');
  END IF;
  RETURN card_app.engagement_v1_owner_scope(p_context,v_merchant_id,false);
    END
    $engagement_body_14$;
  $engagement_ddl_14$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_task_scope(jsonb, text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_task_scope(jsonb, text) TO service_role;

  EXECUTE $engagement_ddl_15$
    CREATE FUNCTION card_app.engagement_v1_fence(p_args jsonb, p_now timestamp with time zone) RETURNS boolean
    LANGUAGE plpgsql SECURITY INVOKER STABLE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_15$

    BEGIN
      PERFORM card_app.assert_service_role();

  RETURN EXISTS (SELECT 1 FROM card_app.notification_outbox q WHERE q.id=p_args->>'id'
    AND q.binding_id=p_args->>'bindingId' AND q.attempts=(p_args->>'attempts')::integer AND q.claim_token=p_args->>'claimToken'
    AND q.last_attempt_at+INTERVAL '30 seconds'>p_now);
    END
    $engagement_body_15$;
  $engagement_ddl_15$;
  REVOKE ALL ON FUNCTION card_app.engagement_v1_fence(jsonb, timestamp with time zone) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION card_app.engagement_v1_fence(jsonb, timestamp with time zone) TO service_role;

  EXECUTE $engagement_ddl_16$
    CREATE FUNCTION public.card_engagement_v1_visitor_create(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_16$
    DECLARE v_now timestamptz; v_context jsonb; v_card text; v_digest text; v_scope text; v_cache jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['card','visitorDigest']);

  v_card:=card_app.engagement_v1_text(p_args->'card',128,false);
  v_context:=card_app.cards_v1_current(v_card,NULL,'public');
  v_digest:=card_app.engagement_v1_text(p_args->'visitorDigest',64,false);
  PERFORM card_app.engagement_v1_valid(v_digest ~ '^[0-9a-f]{64}$');
  v_scope:='business:visitor-create:'||v_card||':'||v_digest;
  v_cache:=card_app.business_v1_request(p_context,'card_engagement_v1_visitor_create',p_args,p_request,v_scope,1048576);
  IF v_cache IS NOT NULL THEN RETURN pg_catalog.jsonb_build_object('visitorDigest',v_digest); END IF;
  PERFORM card_app.engagement_v1_valid(NOT EXISTS (SELECT 1 FROM card_app.card_visitors WHERE token_digest=v_digest));
  INSERT INTO card_app.card_visitors(token_digest,card,expires_at) VALUES(v_digest,v_card,v_now+INTERVAL '7 days');
  PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_visitor_create',p_request,pg_catalog.jsonb_build_object('visitorDigest',v_digest),v_now);
  RETURN pg_catalog.jsonb_build_object('visitorDigest',v_digest);
    END
    $engagement_body_16$;
  $engagement_ddl_16$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_visitor_create(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_visitor_create(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_17$
    CREATE FUNCTION public.card_engagement_v1_contact_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_17$
    DECLARE v_now timestamptz; v_context jsonb; v_card text; v_digest text; v_unlocked boolean:=false;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['card','visitor','expectedRevision']);

  v_card:=card_app.engagement_v1_text(p_args->'card',128,false);
  v_context:=card_app.cards_v1_current(v_card,card_app.engagement_v1_text(p_args->'expectedRevision',128,true),'contact');
  PERFORM card_app.engagement_v1_visitor_input(p_args->'visitor');
  IF v_context->'uiConfig'->'contact'->>'questionnaireMode'<>'required' THEN
    RETURN card_app.engagement_v1_projection(v_context,true);
  END IF;
  PERFORM card_app.engagement_v1_shape(p_args->'visitor',ARRAY['present','digest']);
  IF p_args->'visitor'->'present' IS DISTINCT FROM 'false'::jsonb THEN
    v_digest:=card_app.engagement_v1_visitor(v_card,p_args->'visitor',v_now);
    v_unlocked:=card_app.engagement_v1_grant(v_card,v_context->>'revision',v_digest,v_now);
  END IF;
  RETURN card_app.engagement_v1_projection(v_context,v_unlocked);
    END
    $engagement_body_17$;
  $engagement_ddl_17$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_contact_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_contact_get(jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_18$
    CREATE FUNCTION public.card_engagement_v1_contact_prepare(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_18$
    DECLARE v_now timestamptz; v_context jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['card','visitor','revision','submissionKey']);

  v_context:=card_app.engagement_v1_prepare(card_app.engagement_v1_text(p_args->'card',128,false),p_args->'visitor',p_args->'revision',p_args->'submissionKey',v_now);
  RETURN pg_catalog.jsonb_build_object('revision',v_context->'revision','questions',v_context->'questions');
    END
    $engagement_body_18$;
  $engagement_ddl_18$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_contact_prepare(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_contact_prepare(jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_19$
    CREATE FUNCTION public.card_engagement_v1_contact_submit(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_19$
    DECLARE v_now timestamptz; v_context jsonb; v_card text; v_digest text; v_scope text; v_cache jsonb; v_lead card_app.card_leads%ROWTYPE; v_lead_id text;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['card','visitor','revision','submissionKey','answers','leadId']);

  v_card:=card_app.engagement_v1_text(p_args->'card',128,false);
  v_context:=card_app.engagement_v1_prepare(v_card,p_args->'visitor',p_args->'revision',p_args->'submissionKey',v_now);
  v_digest:=p_args->'visitor'->>'digest';
  PERFORM card_app.engagement_v1_answers(v_context->'questions',p_args->'answers');
  v_lead_id:=card_app.engagement_v1_text(p_args->'leadId',128,false);
  PERFORM card_app.engagement_v1_valid(v_lead_id<>'');
  SELECT * INTO v_lead FROM card_app.card_leads WHERE visitor_digest=v_digest AND card=v_card AND revision_id=v_context->>'revision';
  IF FOUND THEN
    IF v_lead.grant_expires_at IS NULL OR v_lead.grant_expires_at<=v_now THEN
      PERFORM card_app.raise_business_error('card_visitor_required','default');
    END IF;
    IF v_lead.submission_key=p_args->>'submissionKey' AND v_lead.answers IS DISTINCT FROM p_args->'answers' THEN
      PERFORM card_app.raise_business_error('submission_key_reused','default');
    END IF;
  END IF;
  v_scope:='business:visitor:'||v_digest||':'||v_card||':'||(v_context->>'revision');
  v_cache:=card_app.business_v1_request(p_context,'card_engagement_v1_contact_submit',p_args,p_request,v_scope,1048576);
  IF v_cache IS NOT NULL THEN RETURN card_app.engagement_v1_projection(v_context,true); END IF;
  IF v_lead.id IS NULL THEN
    INSERT INTO card_app.card_leads(id,visitor_digest,card,revision_id,merchant_id,template_id,submission_key,answers,question_snapshot,submitted_at,grant_expires_at)
      VALUES(v_lead_id,v_digest,v_card,v_context->>'revision',v_context->>'merchantId',v_context->>'templateId',p_args->>'submissionKey',p_args->'answers',v_context->'questions',v_now,v_now+INTERVAL '7 days');
    UPDATE card_app.card_visitors SET expires_at=v_now+INTERVAL '7 days' WHERE token_digest=v_digest AND card=v_card;
    PERFORM card_app.engagement_v1_enqueue(v_lead_id,v_now);
  ELSE v_lead_id:=v_lead.id;
  END IF;
  PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_contact_submit',p_request,pg_catalog.jsonb_build_object('leadId',v_lead_id),v_now);
  RETURN card_app.engagement_v1_projection(v_context,true);
    END
    $engagement_body_19$;
  $engagement_ddl_19$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_contact_submit(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_contact_submit(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_20$
    CREATE FUNCTION public.card_engagement_v1_contact_qr_ref(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_20$
    DECLARE v_now timestamptz; v_context jsonb; v_card text; v_digest text; v_ref jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['card','visitor','expectedRevision']);

  v_card:=card_app.engagement_v1_text(p_args->'card',128,false);
  v_context:=card_app.cards_v1_current(v_card,card_app.engagement_v1_text(p_args->'expectedRevision',128,true),'contact');
  PERFORM card_app.engagement_v1_visitor_input(p_args->'visitor');
  IF v_context->'uiConfig'->'contact'->>'questionnaireMode'='required' THEN
    v_digest:=card_app.engagement_v1_visitor(v_card,p_args->'visitor',v_now);
    IF NOT card_app.engagement_v1_grant(v_card,v_context->>'revision',v_digest,v_now) THEN
      PERFORM card_app.raise_business_error('card_contact_locked','default');
    END IF;
  END IF;
  IF COALESCE(v_context->'contact'->>'qrMediaId','')='' THEN PERFORM card_app.raise_business_error('contact_qr_missing','default'); END IF;
  SELECT objects->'main' INTO v_ref FROM card_app.merchant_media WHERE merchant_id=v_context->>'merchantId' AND id=v_context->'contact'->>'qrMediaId';
  IF v_ref IS NULL THEN PERFORM card_app.raise_business_error('media_not_found','default'); END IF;
  RETURN pg_catalog.jsonb_build_object('ref',v_ref);
    END
    $engagement_body_20$;
  $engagement_ddl_20$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_contact_qr_ref(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_contact_qr_ref(jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_21$
    CREATE FUNCTION public.card_engagement_v1_notification_get(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_21$
    DECLARE v_now timestamptz; v_id text;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['merchantId']);

  v_id:=card_app.engagement_v1_text(p_args->'merchantId',128,false);
  PERFORM card_app.engagement_v1_owner_scope(p_context,v_id,true);
  RETURN card_app.engagement_v1_settings(v_id);
    END
    $engagement_body_21$;
  $engagement_ddl_21$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_notification_get(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_notification_get(jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_22$
    CREATE FUNCTION public.card_engagement_v1_notification_save(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_22$
    DECLARE v_now timestamptz; v_id text; v_scope text; v_cache jsonb; v_s card_app.notification_settings%ROWTYPE; v_mode text; v_binding text; v_expected text; v_name text; v_secret text; v_rate text; v_changing boolean; v_enabled boolean; v_self boolean;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['merchantId','mode','enabled','groupName','expectedBindingId','changingGroup','newBindingId','secretHex','rateKey']);

  v_id:=card_app.engagement_v1_text(p_args->'merchantId',128,false);
  v_scope:=card_app.engagement_v1_owner_scope(p_context,v_id,false);
  v_mode:=card_app.engagement_v1_text(p_args->'mode',20,false);
  v_binding:=card_app.engagement_v1_text(p_args->'newBindingId',128,false);
  v_expected:=card_app.engagement_v1_text(p_args->'expectedBindingId',128,true);
  v_name:=card_app.engagement_v1_text(p_args->'groupName',80,false);
  v_secret:=card_app.engagement_v1_text(p_args->'secretHex',1200,true);
  v_rate:=card_app.engagement_v1_text(p_args->'rateKey',70,true);
  PERFORM card_app.engagement_v1_valid(v_mode IN ('simulated','wecom') AND v_binding<>'' AND v_name=card_app.identity_v1_trim(
    pg_catalog.regexp_replace(v_name,'[[:cntrl:]]',' ','g')) AND pg_catalog.jsonb_typeof(p_args->'enabled')='boolean'
    AND pg_catalog.jsonb_typeof(p_args->'changingGroup')='boolean');
  v_changing:=(p_args->>'changingGroup')::boolean; v_enabled:=(p_args->>'enabled')::boolean;
  SELECT * INTO v_s FROM card_app.notification_settings WHERE merchant_id=v_id;
  v_self:=v_s.binding_id IS NOT DISTINCT FROM v_binding;
  IF v_s.binding_id IS DISTINCT FROM v_expected AND NOT v_self THEN PERFORM card_app.raise_business_error('notification_changed','default'); END IF;
  IF v_mode='simulated' THEN
    IF v_s.mode='wecom' THEN PERFORM card_app.raise_business_error('notification_changed','default'); END IF;
    PERFORM card_app.engagement_v1_valid(NOT v_changing AND v_secret IS NULL AND v_rate IS NULL);
  ELSE
    PERFORM card_app.engagement_v1_valid(NOT (v_changing AND v_enabled) AND v_secret ~ '^[0-9a-f]+$'
      AND pg_catalog.length(v_secret) BETWEEN 56 AND 1200 AND pg_catalog.length(v_secret)%2=0 AND v_rate ~ '^wecom:[0-9a-f]{64}$');
    IF NOT v_changing AND v_s.mode IS DISTINCT FROM 'wecom' THEN PERFORM card_app.raise_business_error('notification_not_bound','default'); END IF;
    IF NOT v_changing AND v_enabled AND v_s.settings->>'lastTestResult' IS DISTINCT FROM 'succeeded' THEN
      PERFORM card_app.raise_business_error('notification_test_required','default');
    END IF;
    IF NOT v_changing THEN PERFORM card_app.engagement_v1_valid(v_name=v_s.settings->>'groupName'); END IF;
  END IF;
  v_cache:=card_app.business_v1_request(p_context,'card_engagement_v1_notification_save',p_args,p_request,v_scope,262144);
  IF v_cache IS NOT NULL THEN RETURN card_app.engagement_v1_settings(v_id); END IF;
  IF v_self THEN PERFORM card_app.raise_business_error('notification_changed','default'); END IF;
  IF v_s.merchant_id IS NOT NULL AND v_s.mode=v_mode AND v_s.enabled=v_enabled AND NOT v_changing
    AND (v_mode='wecom' OR v_s.settings->>'groupName'=v_name) THEN
    PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_notification_save',p_request,pg_catalog.jsonb_build_object('bindingId',v_s.binding_id),v_now);
    RETURN card_app.engagement_v1_settings(v_id);
  END IF;
  INSERT INTO card_app.notification_settings(merchant_id,binding_id,mode,enabled,rate_key,secret,settings)
    VALUES(v_id,v_binding,v_mode,v_enabled,v_rate,pg_catalog.decode(v_secret,'hex'),pg_catalog.jsonb_build_object('groupName',v_name,
      'lastTestAtMs',CASE WHEN v_mode='wecom' AND NOT v_changing THEN v_s.settings->'lastTestAtMs' ELSE 'null'::jsonb END,
      'lastTestResult',CASE WHEN v_mode='wecom' AND NOT v_changing THEN v_s.settings->'lastTestResult' ELSE 'null'::jsonb END))
    ON CONFLICT (merchant_id) DO UPDATE SET binding_id=EXCLUDED.binding_id,mode=EXCLUDED.mode,enabled=EXCLUDED.enabled,
      rate_key=EXCLUDED.rate_key,secret=EXCLUDED.secret,settings=EXCLUDED.settings;
  UPDATE card_app.notification_outbox SET state='cancelled',payload='{}'::jsonb WHERE binding_id=v_s.binding_id AND state='pending';
  PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_notification_save',p_request,pg_catalog.jsonb_build_object('bindingId',v_binding),v_now);
  RETURN card_app.engagement_v1_settings(v_id);
    END
    $engagement_body_22$;
  $engagement_ddl_22$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_notification_save(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_notification_save(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_23$
    CREATE FUNCTION public.card_engagement_v1_notification_enqueue(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_23$
    DECLARE v_now timestamptz; v_id text; v_lead_id text; v_scope text; v_cache jsonb; v_result jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['merchantId','leadId']);

  v_id:=card_app.engagement_v1_text(p_args->'merchantId',128,false);
  v_scope:=card_app.engagement_v1_owner_scope(p_context,v_id,true);
  v_lead_id:=card_app.engagement_v1_text(p_args->'leadId',128,false);
  PERFORM card_app.engagement_v1_valid(EXISTS (SELECT 1 FROM card_app.card_leads WHERE id=v_lead_id AND merchant_id=v_id));
  v_cache:=card_app.business_v1_request(p_context,'card_engagement_v1_notification_enqueue',p_args,p_request,v_scope,262144);
  IF v_cache IS NOT NULL THEN RETURN v_cache; END IF;
  v_result:=card_app.engagement_v1_enqueue(v_lead_id,v_now);
  PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_notification_enqueue',p_request,v_result,v_now);
  RETURN v_result;
    END
    $engagement_body_23$;
  $engagement_ddl_23$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_notification_enqueue(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_notification_enqueue(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_24$
    CREATE FUNCTION public.card_engagement_v1_notification_claim(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_24$
    DECLARE v_now timestamptz; v_kind text; v_id text; v_scope text; v_cache jsonb; v_expected text; v_claim text; v_job_id text; v_can boolean; v_s card_app.notification_settings%ROWTYPE; v_q card_app.notification_outbox%ROWTYPE; v_job jsonb;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['kind','merchantId','expectedBindingId','jobId','claimToken','canUseCredentials']);

  v_kind:=card_app.engagement_v1_text(p_args->'kind',10,false);
  v_id:=card_app.engagement_v1_text(p_args->'merchantId',128,true);
  v_expected:=card_app.engagement_v1_text(p_args->'expectedBindingId',128,true);
  v_claim:=card_app.engagement_v1_text(p_args->'claimToken',128,false);
  v_job_id:=card_app.engagement_v1_text(p_args->'jobId',256,false);
  PERFORM card_app.engagement_v1_valid(v_kind IN ('lead','test') AND v_claim<>'' AND v_job_id<>'' AND pg_catalog.jsonb_typeof(p_args->'canUseCredentials')='boolean');
  v_can:=(p_args->>'canUseCredentials')::boolean;
  IF v_kind='lead' THEN
    PERFORM card_app.identity_v1_service(p_context); v_scope:='business:service:notifications';
    PERFORM card_app.engagement_v1_valid(v_id IS NULL AND v_expected IS NULL);
  ELSE
    v_scope:=card_app.engagement_v1_owner_scope(p_context,v_id,false);
    PERFORM card_app.engagement_v1_valid(v_job_id ~ '^test:[0-9a-f-]{36}$');
  END IF;
  PERFORM card_app.engagement_v1_recover(v_now);
  IF v_kind='test' THEN
    SELECT s.* INTO v_s FROM card_app.notification_settings s JOIN card_app.merchants m ON m.id=s.merchant_id
      WHERE s.merchant_id=v_id AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>v_now);
    IF v_s.merchant_id IS NULL OR (v_s.mode='simulated' AND NOT v_s.enabled) THEN
      PERFORM card_app.raise_business_error('notification_not_enabled','default');
    END IF;
    IF (v_expected IS NOT NULL OR v_s.mode='wecom') AND v_expected IS DISTINCT FROM v_s.binding_id THEN
      PERFORM card_app.raise_business_error('notification_changed','default');
    END IF;
    IF v_s.mode='wecom' AND NOT v_can THEN PERFORM card_app.raise_business_error('wecom_unavailable','default'); END IF;
  END IF;
  v_cache:=card_app.business_v1_request(p_context,'card_engagement_v1_notification_claim',p_args,p_request,v_scope,262144);
  IF v_cache IS NOT NULL THEN
    IF v_cache->>'id' IS NULL THEN RETURN pg_catalog.jsonb_build_object('job',NULL); END IF;
    SELECT * INTO v_q FROM card_app.notification_outbox WHERE id=v_cache->>'id' AND state='sending' AND claim_deadline>v_now
      AND claim_token=v_claim AND claim_token=v_cache->>'claimToken' AND attempts=(v_cache->>'attempts')::integer AND binding_id=v_cache->>'bindingId';
    IF v_q.id IS NULL OR NOT EXISTS (SELECT 1 FROM card_app.notification_settings s JOIN card_app.merchants m ON m.id=s.merchant_id
      WHERE s.binding_id=v_q.binding_id AND m.id=v_q.merchant_id AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>v_now)
        AND (s.enabled OR v_q.kind='test' AND v_q.mode='wecom')) THEN RETURN pg_catalog.jsonb_build_object('job',NULL); END IF;
    RETURN pg_catalog.jsonb_build_object('job',card_app.engagement_v1_job(v_q.id));
  END IF;
  IF v_kind='test' THEN
    IF EXISTS (SELECT 1 FROM card_app.notification_outbox WHERE binding_id=v_s.binding_id AND kind='test' AND state='sending') THEN
      PERFORM card_app.raise_business_error('notification_test_running','default');
    END IF;
    IF (SELECT COUNT(*) FROM card_app.notification_attempts WHERE COALESCE(rate_key,binding_id)=COALESCE(v_s.rate_key,v_s.binding_id)
      AND attempted_at>v_now-INTERVAL '60 seconds')>=20 THEN PERFORM card_app.raise_business_error('notification_rate_limited','default'); END IF;
    INSERT INTO card_app.notification_outbox(id,merchant_id,binding_id,kind,mode,state,attempts,available_at,claim_deadline,last_attempt_at,claim_token,payload)
      VALUES(v_job_id,v_id,v_s.binding_id,'test',v_s.mode,'sending',1,v_now,v_now+INTERVAL '30 seconds',v_now,v_claim,
        pg_catalog.jsonb_build_object('groupName',v_s.settings->'groupName','atMs',card_app.identity_v1_ms(v_now),'mode',v_s.mode)) RETURNING * INTO v_q;
  ELSE
    SELECT q.* INTO v_q FROM card_app.notification_outbox q JOIN card_app.notification_settings s ON s.binding_id=q.binding_id AND s.merchant_id=q.merchant_id
      JOIN card_app.merchants m ON m.id=s.merchant_id WHERE q.kind='lead' AND q.state='pending' AND q.available_at<=v_now AND s.enabled AND m.enabled
      AND (m.expire_at IS NULL OR m.expire_at>v_now) AND (q.mode='simulated' OR v_can) AND (
        SELECT COUNT(*) FROM card_app.notification_attempts a WHERE COALESCE(a.rate_key,a.binding_id)=COALESCE(s.rate_key,s.binding_id)
          AND a.attempted_at>v_now-INTERVAL '60 seconds')<20 ORDER BY q.available_at,q.id COLLATE "C" LIMIT 1;
    IF v_q.id IS NULL THEN
      PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_notification_claim',p_request,pg_catalog.jsonb_build_object('id',NULL),v_now);
      RETURN pg_catalog.jsonb_build_object('job',NULL);
    END IF;
    UPDATE card_app.notification_outbox SET state='sending',attempts=attempts+1,last_attempt_at=v_now,
      claim_deadline=v_now+INTERVAL '30 seconds',claim_token=v_claim WHERE id=v_q.id AND state='pending' RETURNING * INTO v_q;
    SELECT * INTO v_s FROM card_app.notification_settings WHERE binding_id=v_q.binding_id;
  END IF;
  INSERT INTO card_app.notification_attempts(binding_id,rate_key,attempted_at) VALUES(v_q.binding_id,v_s.rate_key,v_now);
  PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_notification_claim',p_request,pg_catalog.jsonb_build_object('id',v_q.id,'bindingId',v_q.binding_id,'attempts',v_q.attempts,'claimToken',v_q.claim_token),v_now);
  RETURN pg_catalog.jsonb_build_object('job',card_app.engagement_v1_job(v_q.id));
    END
    $engagement_body_24$;
  $engagement_ddl_24$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_notification_claim(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_notification_claim(jsonb, jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_25$
    CREATE FUNCTION public.card_engagement_v1_notification_check(p_context jsonb, p_args jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_25$
    DECLARE v_now timestamptz; v_id text; v_allowed boolean;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['id','bindingId','attempts','claimToken']);

  v_id:=card_app.engagement_v1_text(p_args->'id',256,false);
  PERFORM card_app.engagement_v1_task_scope(p_context,v_id);
  PERFORM card_app.engagement_v1_text(p_args->'bindingId',128,false);
  PERFORM card_app.engagement_v1_text(p_args->'claimToken',128,false);
  PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_typeof(p_args->'attempts')='number' AND p_args->>'attempts' ~ '^[1-4]$');
  SELECT EXISTS (SELECT 1 FROM card_app.notification_outbox q JOIN card_app.notification_settings s ON s.binding_id=q.binding_id AND s.merchant_id=q.merchant_id
    JOIN card_app.merchants m ON m.id=q.merchant_id WHERE q.id=v_id AND q.state='sending' AND q.claim_deadline>v_now
      AND q.binding_id=p_args->>'bindingId' AND q.attempts=(p_args->>'attempts')::integer AND q.claim_token=p_args->>'claimToken'
      AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>v_now) AND (s.enabled OR q.kind='test' AND q.mode='wecom')) INTO v_allowed;
  RETURN pg_catalog.jsonb_build_object('allowed',v_allowed);
    END
    $engagement_body_25$;
  $engagement_ddl_25$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_notification_check(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_notification_check(jsonb, jsonb) TO service_role;

  EXECUTE $engagement_ddl_26$
    CREATE FUNCTION public.card_engagement_v1_notification_finish(p_context jsonb, p_args jsonb, p_request jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER VOLATILE
    SET search_path = pg_catalog, pg_temp
    AS $engagement_body_26$
    DECLARE v_now timestamptz; v_id text; v_scope text; v_cache jsonb; v_fence boolean; v_active boolean; v_q card_app.notification_outbox%ROWTYPE; v_outcome text; v_state text; v_retry boolean; v_available timestamptz;
    BEGIN
      PERFORM card_app.assert_service_role();

  PERFORM pg_catalog.pg_advisory_xact_lock(8042026113001::bigint);
  p_context:=card_app.identity_v1_fresh_context(p_context);
  v_now:=card_app.identity_v1_context(p_context);
  PERFORM card_app.engagement_v1_shape(p_args,ARRAY['id','bindingId','attempts','claimToken','outcome']);

  v_id:=card_app.engagement_v1_text(p_args->'id',256,false);
  v_scope:=card_app.engagement_v1_task_scope(p_context,v_id);
  PERFORM card_app.engagement_v1_text(p_args->'bindingId',128,false);
  PERFORM card_app.engagement_v1_text(p_args->'claimToken',128,false);
  PERFORM card_app.engagement_v1_valid(pg_catalog.jsonb_typeof(p_args->'attempts')='number' AND p_args->>'attempts' ~ '^[1-4]$');
  v_outcome:=card_app.engagement_v1_text(p_args->'outcome',20,false);
  PERFORM card_app.engagement_v1_valid(v_outcome IN ('delivered','retry','failed','unknown','cancelled'));
  SELECT * INTO v_q FROM card_app.notification_outbox WHERE id=v_id;
  v_fence:=card_app.engagement_v1_fence(p_args,v_now);
  SELECT EXISTS (SELECT 1 FROM card_app.notification_settings s JOIN card_app.merchants m ON m.id=s.merchant_id WHERE s.binding_id=v_q.binding_id
    AND s.merchant_id=v_q.merchant_id AND m.enabled AND (m.expire_at IS NULL OR m.expire_at>v_now)
    AND (s.enabled OR v_q.kind='test' AND v_q.mode='wecom')) INTO v_active;
  v_cache:=card_app.business_v1_request(p_context,'card_engagement_v1_notification_finish',p_args,p_request,v_scope,262144);
  IF NOT v_fence THEN RETURN pg_catalog.jsonb_build_object('recorded',false); END IF;
  IF v_cache IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('recorded',v_active AND COALESCE((v_cache->>'recorded')::boolean,false));
  END IF;
  IF v_q.state<>'sending' OR v_q.claim_deadline IS NULL OR v_q.claim_deadline<=v_now THEN RETURN pg_catalog.jsonb_build_object('recorded',false); END IF;
  v_retry:=v_active AND v_outcome='retry' AND v_q.kind='lead' AND v_q.attempts<=3;
  v_state:=CASE WHEN NOT v_active THEN 'cancelled' WHEN v_retry THEN 'pending' WHEN v_outcome='retry' THEN 'failed' ELSE v_outcome END;
  v_available:=CASE WHEN v_retry THEN v_now+CASE v_q.attempts WHEN 1 THEN INTERVAL '2 seconds' WHEN 2 THEN INTERVAL '10 seconds' ELSE INTERVAL '60 seconds' END ELSE v_now END;
  UPDATE card_app.notification_outbox SET state=v_state,available_at=v_available,claim_deadline=NULL,
    payload=CASE WHEN v_retry THEN payload ELSE '{}'::jsonb END WHERE id=v_id AND state='sending'
      AND binding_id=p_args->>'bindingId' AND attempts=(p_args->>'attempts')::integer AND claim_token=p_args->>'claimToken' AND claim_deadline>v_now;
  IF v_q.kind='test' AND v_state<>'cancelled' THEN
    UPDATE card_app.notification_settings SET settings=settings||pg_catalog.jsonb_build_object('lastTestAtMs',card_app.identity_v1_ms(v_now),
      'lastTestResult',CASE WHEN v_state='delivered' THEN 'succeeded' ELSE v_state END) WHERE binding_id=v_q.binding_id AND merchant_id=v_q.merchant_id;
  END IF;
  PERFORM card_app.business_v1_complete(v_scope,'card_engagement_v1_notification_finish',p_request,pg_catalog.jsonb_build_object('recorded',true),v_now);
  RETURN pg_catalog.jsonb_build_object('recorded',true);
    END
    $engagement_body_26$;
  $engagement_ddl_26$;
  REVOKE ALL ON FUNCTION public.card_engagement_v1_notification_finish(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.card_engagement_v1_notification_finish(jsonb, jsonb, jsonb) TO service_role;

  INSERT INTO card_meta.schema_migrations(version,name,schema_contract_version,application_table_count)
    VALUES('20261130123000','card_engagement',1,21);
END
$card_engagement$;
