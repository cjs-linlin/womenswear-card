-- DEPRECATED historical isolated prototype. Do not deploy to the current CloudBase SHARED target.
-- Use cloudbase/migrations/20261130093226_card_foundation.sql through applyMigration instead.
-- Only this warning was added; the historical executable body is retained unchanged.
-- PostgreSQL staging foundation. Apply once while connected as the migration owner.
BEGIN;

CREATE SCHEMA card_stage;
REVOKE ALL ON SCHEMA card_stage FROM PUBLIC;

CREATE TABLE card_stage.merchant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE card_stage.merchant_binding (
  app_id text NOT NULL,
  open_id text NOT NULL,
  merchant_id uuid NOT NULL REFERENCES card_stage.merchant(id),
  PRIMARY KEY (app_id, open_id),
  CHECK (length(app_id) BETWEEN 1 AND 128 AND length(open_id) BETWEEN 1 AND 128)
);

CREATE TABLE card_stage.invite (
  code_digest text PRIMARY KEY CHECK (code_digest ~ '^[a-f0-9]{64}$'),
  merchant_id uuid NOT NULL REFERENCES card_stage.merchant(id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE card_stage.template (
  merchant_id uuid NOT NULL REFERENCES card_stage.merchant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (merchant_id, id)
);

CREATE TABLE card_stage.publication (
  merchant_id uuid NOT NULL,
  template_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  fingerprint bytea NOT NULL,
  public_snapshot jsonb NOT NULL CHECK (jsonb_typeof(public_snapshot) = 'object'),
  contact_snapshot jsonb NOT NULL CHECK (jsonb_typeof(contact_snapshot) = 'object'),
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
  PRIMARY KEY (merchant_id, template_id, id),
  UNIQUE (merchant_id, template_id, fingerprint),
  FOREIGN KEY (merchant_id, template_id) REFERENCES card_stage.template
);

CREATE TABLE card_stage.shared_card (
  merchant_id uuid NOT NULL,
  template_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  card_digest text NOT NULL UNIQUE CHECK (card_digest ~ '^[a-f0-9]{64}$'),
  revision_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (merchant_id, template_id, id),
  FOREIGN KEY (merchant_id, template_id, revision_id) REFERENCES card_stage.publication
);

CREATE TABLE card_stage.visitor (
  merchant_id uuid NOT NULL,
  template_id uuid NOT NULL,
  card_id uuid NOT NULL,
  token_digest text NOT NULL CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (merchant_id, template_id, card_id, token_digest),
  FOREIGN KEY (merchant_id, template_id, card_id) REFERENCES card_stage.shared_card
);

CREATE TABLE card_stage.lead (
  merchant_id uuid NOT NULL,
  template_id uuid NOT NULL,
  card_id uuid NOT NULL,
  visitor_digest text NOT NULL,
  revision_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  submission_key text NOT NULL CHECK (submission_key ~ '^[A-Za-z0-9_-]{16,128}$'),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  submitted_at timestamptz NOT NULL,
  PRIMARY KEY (merchant_id, template_id, card_id, visitor_digest, revision_id),
  UNIQUE (merchant_id, id),
  FOREIGN KEY (merchant_id, template_id, card_id, visitor_digest) REFERENCES card_stage.visitor,
  FOREIGN KEY (merchant_id, template_id, revision_id) REFERENCES card_stage.publication
);

CREATE TABLE card_stage.contact_grant (
  merchant_id uuid NOT NULL,
  template_id uuid NOT NULL,
  card_id uuid NOT NULL,
  visitor_digest text NOT NULL,
  revision_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (merchant_id, template_id, card_id, visitor_digest, revision_id),
  FOREIGN KEY (merchant_id, template_id, card_id, visitor_digest, revision_id) REFERENCES card_stage.lead
);

CREATE TABLE card_stage.notification_binding (
  merchant_id uuid NOT NULL REFERENCES card_stage.merchant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (merchant_id, id)
);

CREATE UNIQUE INDEX one_enabled_notification_binding
  ON card_stage.notification_binding (merchant_id) WHERE enabled;

CREATE TABLE card_stage.notification_outbox (
  merchant_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  binding_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (merchant_id, lead_id),
  FOREIGN KEY (merchant_id, lead_id) REFERENCES card_stage.lead (merchant_id, id),
  FOREIGN KEY (merchant_id, binding_id) REFERENCES card_stage.notification_binding
);

-- Even accidental table-level grants to an ordinary role cannot expose rows.
ALTER TABLE card_stage.merchant ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.merchant_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.invite ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.template ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.publication ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.shared_card ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.visitor ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.lead ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.contact_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.notification_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_stage.notification_outbox ENABLE ROW LEVEL SECURITY;

-- This foundation only accepts the dedicated server-side PostgreSQL role.
-- SECURITY DEFINER changes current_user; the session's SET ROLE stays visible.
CREATE FUNCTION card_stage.require_runtime_caller() RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  connection_role text := current_setting('role', true);
BEGIN
  IF connection_role IS NULL OR connection_role = 'none' THEN
    connection_role := session_user;
  END IF;
  IF connection_role <> 'card_stage_runtime' THEN
    RAISE EXCEPTION 'card_stage_runtime_required' USING ERRCODE = '42501';
  END IF;
END;
$function$;

-- Actor values must come from the trusted server's verified identity context.
CREATE FUNCTION card_stage.redeem_invite(
  p_app_id text, p_open_id text, p_code_digest text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  activation card_stage.invite;
  redemption_time timestamptz;
BEGIN
  PERFORM card_stage.require_runtime_caller();
  SELECT * INTO activation FROM card_stage.invite WHERE code_digest = p_code_digest FOR UPDATE;
  redemption_time := clock_timestamp();
  IF NOT FOUND OR activation.used_at IS NOT NULL OR activation.expires_at <= redemption_time THEN
    RAISE EXCEPTION 'invalid_invite' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM card_stage.merchant WHERE id = activation.merchant_id AND enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'merchant_unavailable' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO card_stage.merchant_binding (app_id, open_id, merchant_id)
    VALUES (p_app_id, p_open_id, activation.merchant_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'identity_already_bound' USING ERRCODE = 'P0001'; END IF;
  UPDATE card_stage.invite SET used_at = redemption_time WHERE code_digest = p_code_digest;
  RETURN activation.merchant_id;
END;
$function$;

CREATE FUNCTION card_stage.publish_or_sync(
  p_app_id text, p_open_id text, p_merchant_id uuid, p_template_id uuid,
  p_public_snapshot jsonb, p_contact_snapshot jsonb, p_questions jsonb, p_card_digest text DEFAULT NULL
) RETURNS TABLE (revision_id uuid, card_id uuid, updated integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  snapshot_fingerprint bytea;
  target_card card_stage.shared_card;
BEGIN
  PERFORM card_stage.require_runtime_caller();
  PERFORM 1 FROM card_stage.merchant m JOIN card_stage.merchant_binding b ON b.merchant_id = m.id
    WHERE b.app_id = p_app_id AND b.open_id = p_open_id AND m.id = p_merchant_id AND m.enabled
    FOR SHARE OF m, b;
  IF NOT FOUND THEN RAISE EXCEPTION 'merchant_forbidden' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM card_stage.template t
    WHERE t.merchant_id = p_merchant_id AND t.id = p_template_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'template_not_found' USING ERRCODE = 'P0001'; END IF;

  IF p_card_digest IS NULL AND NOT EXISTS (
    SELECT 1 FROM card_stage.shared_card c WHERE c.merchant_id = p_merchant_id
      AND c.template_id = p_template_id AND c.active
  ) THEN
    updated := 0;
    RETURN NEXT;
    RETURN;
  END IF;

  IF jsonb_typeof(p_questions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_questions) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'invalid_questions' USING ERRCODE = 'P0001';
  END IF;
  snapshot_fingerprint := sha256(convert_to(jsonb_build_array(p_public_snapshot, p_contact_snapshot, p_questions)::text, 'UTF8'));
  SELECT p.id INTO revision_id FROM card_stage.publication p
    WHERE p.merchant_id = p_merchant_id AND p.template_id = p_template_id AND p.fingerprint = snapshot_fingerprint;
  IF NOT FOUND THEN
    INSERT INTO card_stage.publication (merchant_id, template_id, fingerprint, public_snapshot, contact_snapshot, questions)
      VALUES (p_merchant_id, p_template_id, snapshot_fingerprint, p_public_snapshot, p_contact_snapshot, p_questions)
      RETURNING id INTO revision_id;
  END IF;

  IF p_card_digest IS NOT NULL THEN
    INSERT INTO card_stage.shared_card (merchant_id, template_id, card_digest, revision_id)
      VALUES (p_merchant_id, p_template_id, p_card_digest, revision_id)
      ON CONFLICT (card_digest) DO NOTHING RETURNING id INTO card_id;
    IF NOT FOUND THEN
      SELECT * INTO target_card FROM card_stage.shared_card c WHERE c.card_digest = p_card_digest;
      IF target_card.merchant_id <> p_merchant_id OR target_card.template_id <> p_template_id
        OR target_card.revision_id <> revision_id OR NOT target_card.active THEN
        RAISE EXCEPTION 'card_digest_conflict' USING ERRCODE = 'P0001';
      END IF;
      card_id := target_card.id;
    END IF;
    updated := 0;
  ELSE
    UPDATE card_stage.shared_card c SET revision_id = publish_or_sync.revision_id
      WHERE c.merchant_id = p_merchant_id AND c.template_id = p_template_id AND c.active
      AND c.revision_id <> publish_or_sync.revision_id;
    GET DIAGNOSTICS updated = ROW_COUNT;
  END IF;
  RETURN NEXT;
END;
$function$;

CREATE FUNCTION card_stage.create_visitor(p_card_digest text, p_visitor_digest text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM card_stage.require_runtime_caller();
  INSERT INTO card_stage.visitor (merchant_id, template_id, card_id, token_digest, expires_at)
    SELECT c.merchant_id, c.template_id, c.id, p_visitor_digest, clock_timestamp() + interval '7 days'
    FROM card_stage.shared_card c WHERE c.card_digest = p_card_digest AND c.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'card_not_found' USING ERRCODE = 'P0001'; END IF;
END;
$function$;

CREATE FUNCTION card_stage.validate_answers(p_questions jsonb, p_answers jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  question jsonb;
  question_id text;
  answer_value text;
  selected_options jsonb;
  normalized_value jsonb;
  normalized jsonb := '{}'::jsonb;
  allowed_ids text[] := '{}';
BEGIN
  IF jsonb_typeof(p_answers) IS DISTINCT FROM 'object' OR octet_length(p_answers::text) > 100000 THEN
    RAISE EXCEPTION 'invalid_answers' USING ERRCODE = 'P0001';
  END IF;
  FOR question IN SELECT value FROM jsonb_array_elements(p_questions) LOOP
    question_id := question->>'id';
    IF question_id IS NULL OR question_id !~ '^[A-Za-z0-9_-]{1,128}$' OR question_id = ANY(allowed_ids)
      OR coalesce(question->>'type', '') NOT IN ('text', 'textarea', 'select', 'multiple')
      OR jsonb_typeof(question->'required') IS DISTINCT FROM 'boolean'
      OR (question->>'type' IN ('select', 'multiple') AND jsonb_typeof(question->'options') IS DISTINCT FROM 'array') THEN
      RAISE EXCEPTION 'invalid_questions' USING ERRCODE = 'P0001';
    END IF;
    allowed_ids := array_append(allowed_ids, question_id);
    IF question->>'type' = 'multiple' THEN
      selected_options := coalesce(p_answers->question_id, '[]'::jsonb);
      IF jsonb_typeof(selected_options) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'invalid_answers' USING ERRCODE = 'P0001';
      END IF;
      IF jsonb_array_length(selected_options) > jsonb_array_length(question->'options')
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(selected_options) AS s(value) GROUP BY value HAVING count(*) > 1)
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(selected_options) AS s(value)
          WHERE jsonb_typeof(s.value) <> 'string' OR NOT ((question->'options') @> jsonb_build_array(s.value))
        ) THEN
        RAISE EXCEPTION 'invalid_answers' USING ERRCODE = 'P0001';
      END IF;
      SELECT jsonb_agg(o.value ORDER BY o.position) INTO normalized_value
        FROM jsonb_array_elements(question->'options') WITH ORDINALITY AS o(value, position)
        WHERE selected_options @> jsonb_build_array(o.value);
    ELSE
      IF p_answers ? question_id AND jsonb_typeof(p_answers->question_id) IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'invalid_answers' USING ERRCODE = 'P0001';
      END IF;
      answer_value := btrim(coalesce(p_answers->>question_id, ''), E' \t\n\r\f\v');
      IF char_length(answer_value) > 1000
        OR (question->>'type' = 'select' AND answer_value <> '' AND NOT ((question->'options') ? answer_value)) THEN
        RAISE EXCEPTION 'invalid_answers' USING ERRCODE = 'P0001';
      END IF;
      normalized_value := to_jsonb(nullif(answer_value, ''));
    END IF;
    IF normalized_value IS NULL THEN
      IF question_id <> 'contact' AND (question->>'required')::boolean THEN
        RAISE EXCEPTION 'required_answer_missing' USING ERRCODE = 'P0001';
      END IF;
    ELSE
      normalized := normalized || jsonb_build_object(question_id, normalized_value);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_answers) AS keys(key) WHERE NOT (key = ANY(allowed_ids))) THEN
    RAISE EXCEPTION 'invalid_answers' USING ERRCODE = 'P0001';
  END IF;
  RETURN normalized;
END;
$function$;

CREATE FUNCTION card_stage.submit_lead(
  p_card_digest text, p_visitor_digest text, p_revision_id uuid, p_submission_key text, p_answers jsonb
) RETURNS TABLE (lead_id uuid, grant_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  target card_stage.shared_card;
  existing card_stage.lead;
  published_questions jsonb;
  answers_to_save jsonb;
  submission_time timestamptz;
BEGIN
  PERFORM card_stage.require_runtime_caller();
  SELECT * INTO target FROM card_stage.shared_card
    WHERE card_digest = p_card_digest AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'card_not_found' USING ERRCODE = 'P0001'; END IF;
  IF target.revision_id IS DISTINCT FROM p_revision_id THEN
    RAISE EXCEPTION 'card_revision_changed' USING ERRCODE = 'P0001';
  END IF;

  submission_time := clock_timestamp();
  PERFORM 1 FROM card_stage.visitor v
    WHERE (v.merchant_id, v.template_id, v.card_id, v.token_digest) =
      (target.merchant_id, target.template_id, target.id, p_visitor_digest)
      AND v.expires_at > submission_time FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'visitor_forbidden' USING ERRCODE = 'P0001'; END IF;
  IF p_submission_key IS NULL OR p_submission_key !~ '^[A-Za-z0-9_-]{16,128}$' THEN
    RAISE EXCEPTION 'invalid_submission_key' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.questions INTO STRICT published_questions FROM card_stage.publication p
    WHERE (p.merchant_id, p.template_id, p.id) = (target.merchant_id, target.template_id, target.revision_id);
  answers_to_save := card_stage.validate_answers(published_questions, p_answers);

  SELECT * INTO existing FROM card_stage.lead l
    WHERE (l.merchant_id, l.template_id, l.card_id, l.visitor_digest, l.revision_id) =
      (target.merchant_id, target.template_id, target.id, p_visitor_digest, target.revision_id);
  IF FOUND THEN
    IF existing.submission_key = p_submission_key AND existing.answers <> answers_to_save THEN
      RAISE EXCEPTION 'submission_key_reused' USING ERRCODE = 'P0001';
    END IF;
    SELECT g.expires_at INTO grant_expires_at FROM card_stage.contact_grant g
      WHERE (g.merchant_id, g.template_id, g.card_id, g.visitor_digest, g.revision_id) =
        (target.merchant_id, target.template_id, target.id, p_visitor_digest, target.revision_id)
        AND g.expires_at > submission_time;
    IF NOT FOUND THEN RAISE EXCEPTION 'contact_grant_expired' USING ERRCODE = 'P0001'; END IF;
    lead_id := existing.id;
    RETURN NEXT;
    RETURN;
  END IF;

  grant_expires_at := submission_time + interval '7 days';
  INSERT INTO card_stage.lead (merchant_id, template_id, card_id, visitor_digest, revision_id, submission_key, answers, submitted_at)
    VALUES (target.merchant_id, target.template_id, target.id, p_visitor_digest, target.revision_id, p_submission_key, answers_to_save, submission_time)
    RETURNING id INTO lead_id;
  INSERT INTO card_stage.contact_grant (merchant_id, template_id, card_id, visitor_digest, revision_id, expires_at)
    VALUES (target.merchant_id, target.template_id, target.id, p_visitor_digest, target.revision_id, grant_expires_at);
  UPDATE card_stage.visitor v SET expires_at = grant_expires_at
    WHERE (v.merchant_id, v.template_id, v.card_id, v.token_digest) =
      (target.merchant_id, target.template_id, target.id, p_visitor_digest);
  INSERT INTO card_stage.notification_outbox (merchant_id, lead_id, binding_id, created_at)
    SELECT b.merchant_id, lead_id, b.id, submission_time FROM card_stage.notification_binding b
    WHERE b.merchant_id = target.merchant_id AND b.enabled;
  RETURN NEXT;
END;
$function$;

CREATE FUNCTION card_stage.read_granted_contact(p_card_digest text, p_visitor_digest text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM card_stage.require_runtime_caller();
  RETURN (
  SELECT p.contact_snapshot
  FROM card_stage.shared_card c
  JOIN card_stage.publication p ON (p.merchant_id, p.template_id, p.id) = (c.merchant_id, c.template_id, c.revision_id)
  JOIN card_stage.contact_grant g ON (g.merchant_id, g.template_id, g.card_id, g.revision_id) =
    (c.merchant_id, c.template_id, c.id, c.revision_id)
  JOIN card_stage.visitor v ON (v.merchant_id, v.template_id, v.card_id, v.token_digest) =
    (g.merchant_id, g.template_id, g.card_id, g.visitor_digest)
  WHERE c.card_digest = p_card_digest AND c.active AND v.token_digest = p_visitor_digest
    AND statement_timestamp() < least(v.expires_at, g.expires_at)
  );
END;
$function$;

REVOKE ALL ON ALL TABLES IN SCHEMA card_stage FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA card_stage FROM PUBLIC;

COMMIT;
