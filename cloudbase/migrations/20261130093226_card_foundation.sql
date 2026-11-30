-- card_foundation / contract 1 / 21 application tables + 1 migration ledger.
-- Apply this exact UTF-8 file once through CloudBase applyMigration.
-- All DDL, ACL, helpers and ledger insertion belong to this single atomic DO.
DO $card_foundation$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace
    WHERE nspname IN ('card_app', 'card_admin', 'card_meta')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CARD_FOUNDATION_OBJECT_COLLISION';
  END IF;

  CREATE SCHEMA card_app;
  CREATE SCHEMA card_admin;
  CREATE SCHEMA card_meta;

  CREATE TABLE card_app.merchants (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    name text COLLATE "C" NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    scene_type text COLLATE "C" NOT NULL DEFAULT 'merchant',
    expire_at timestamptz,
    ui_config jsonb,
    profile jsonb NOT NULL,
    contact jsonb,
    questionnaire jsonb,
    data_version bigint NOT NULL DEFAULT 0,
    CONSTRAINT merchants_scene_type_check CHECK (scene_type IN ('merchant', 'personal')),
    CONSTRAINT merchants_ui_config_check CHECK (ui_config IS NULL OR jsonb_typeof(ui_config) = 'object'),
    CONSTRAINT merchants_profile_check CHECK (jsonb_typeof(profile) = 'object'),
    CONSTRAINT merchants_contact_check CHECK (contact IS NULL OR jsonb_typeof(contact) = 'object'),
    CONSTRAINT merchants_questionnaire_check CHECK (questionnaire IS NULL OR jsonb_typeof(questionnaire) = 'object'),
    CONSTRAINT merchants_data_version_check CHECK (data_version >= 0)
  );

  CREATE TABLE card_app.wechat_identities (
    app_id text COLLATE "C" NOT NULL,
    open_id text COLLATE "C" NOT NULL,
    merchant_id text COLLATE "C",
    PRIMARY KEY (app_id, open_id),
    CONSTRAINT wechat_identities_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)
  );

  CREATE TABLE card_app.activation_invites (
    code_digest text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    auth_kind text COLLATE "C" NOT NULL,
    app_id text COLLATE "C" NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    CONSTRAINT activation_invites_auth_kind_check CHECK (auth_kind = 'wechat'),
    CONSTRAINT activation_invites_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)
  );

  CREATE TABLE card_app.wechat_sessions (
    token_digest text COLLATE "C" NOT NULL PRIMARY KEY,
    app_id text COLLATE "C" NOT NULL,
    open_id text COLLATE "C" NOT NULL,
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CONSTRAINT wechat_sessions_identity_fk FOREIGN KEY (app_id, open_id) REFERENCES card_app.wechat_identities(app_id, open_id)
  );

  CREATE TABLE card_app.catalog_terms (
    merchant_id text COLLATE "C" NOT NULL,
    kind text COLLATE "C" NOT NULL,
    id text COLLATE "C" NOT NULL,
    name text COLLATE "C" NOT NULL,
    name_key text COLLATE "C" GENERATED ALWAYS AS (translate(name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')) STORED NOT NULL,
    PRIMARY KEY (merchant_id, kind, id),
    CONSTRAINT catalog_terms_name_key_unique UNIQUE (merchant_id, kind, name_key),
    CONSTRAINT catalog_terms_kind_check CHECK (kind IN ('category', 'tag')),
    CONSTRAINT catalog_terms_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)
  );

  CREATE TABLE card_app.catalog_products (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    name text COLLATE "C" NOT NULL,
    sku text COLLATE "C" NOT NULL,
    description text COLLATE "C" NOT NULL,
    category_id text COLLATE "C",
    category_kind text COLLATE "C" NOT NULL DEFAULT 'category',
    media_ids jsonb NOT NULL,
    tag_ids jsonb NOT NULL,
    archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL,
    CONSTRAINT catalog_products_merchant_id_unique UNIQUE (merchant_id, id),
    CONSTRAINT catalog_products_category_kind_check CHECK (category_kind = 'category'),
    CONSTRAINT catalog_products_media_ids_check CHECK (jsonb_typeof(media_ids) = 'array'),
    CONSTRAINT catalog_products_tag_ids_check CHECK (jsonb_typeof(tag_ids) = 'array'),
    CONSTRAINT catalog_products_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id),
    CONSTRAINT catalog_products_category_fk FOREIGN KEY (merchant_id, category_kind, category_id)
      REFERENCES card_app.catalog_terms(merchant_id, kind, id) MATCH SIMPLE
  );

  CREATE TABLE card_app.merchant_media (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    kind text COLLATE "C" NOT NULL,
    content_type text COLLATE "C" NOT NULL,
    bytes bigint NOT NULL,
    source_id text COLLATE "C",
    objects jsonb NOT NULL,
    CONSTRAINT merchant_media_merchant_id_unique UNIQUE (merchant_id, id),
    CONSTRAINT merchant_media_kind_check CHECK (kind IN ('image', 'video')),
    CONSTRAINT merchant_media_bytes_check CHECK (bytes > 0),
    CONSTRAINT merchant_media_objects_check CHECK (jsonb_typeof(objects) = 'object'),
    CONSTRAINT merchant_media_main_check CHECK ((jsonb_typeof(objects->'main') = 'object') IS TRUE),
    CONSTRAINT merchant_media_poster_check CHECK (NOT (objects ? 'poster') OR (jsonb_typeof(objects->'poster') = 'object') IS TRUE),
    CONSTRAINT merchant_media_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id),
    CONSTRAINT merchant_media_source_fk FOREIGN KEY (merchant_id, source_id) REFERENCES card_app.merchant_media(merchant_id, id)
  );

  CREATE TABLE card_app.card_templates (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    name text COLLATE "C" NOT NULL,
    selection jsonb NOT NULL,
    version bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL,
    CONSTRAINT card_templates_merchant_id_unique UNIQUE (merchant_id, id),
    CONSTRAINT card_templates_selection_check CHECK (jsonb_typeof(selection) = 'object'),
    CONSTRAINT card_templates_version_check CHECK (version >= 0),
    CONSTRAINT card_templates_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)
  );

  CREATE TABLE card_app.card_publications (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    template_id text COLLATE "C" NOT NULL,
    fingerprint text COLLATE "C" NOT NULL,
    snapshot jsonb NOT NULL,
    private_snapshot jsonb NOT NULL,
    canonical_text text COLLATE "C" NOT NULL,
    canonical_fingerprint text COLLATE "C" NOT NULL,
    CONSTRAINT card_publications_template_fingerprint_unique UNIQUE (template_id, fingerprint),
    CONSTRAINT card_publications_merchant_template_id_unique UNIQUE (merchant_id, template_id, id),
    CONSTRAINT card_publications_snapshot_check CHECK (jsonb_typeof(snapshot) = 'object'),
    CONSTRAINT card_publications_private_snapshot_check CHECK (jsonb_typeof(private_snapshot) = 'object'),
    CONSTRAINT card_publications_contact_check CHECK ((jsonb_typeof(private_snapshot->'contact') = 'object') IS TRUE),
    CONSTRAINT card_publications_questions_check CHECK ((jsonb_typeof(private_snapshot->'questions') = 'array') IS TRUE),
    CONSTRAINT card_publications_card_name_check CHECK ((jsonb_typeof(private_snapshot->'cardName') = 'string') IS TRUE),
    CONSTRAINT card_publications_canonical_content_check CHECK (
      canonical_text::jsonb = jsonb_build_array(snapshot, private_snapshot->'contact', private_snapshot->'questions', private_snapshot->'cardName')
    ),
    CONSTRAINT card_publications_canonical_hash_check CHECK (
      canonical_fingerprint = 'v2:' || encode(sha256(convert_to(canonical_text, 'UTF8')), 'hex')
    ),
    CONSTRAINT card_publications_template_fk FOREIGN KEY (merchant_id, template_id) REFERENCES card_app.card_templates(merchant_id, id)
  );

  CREATE TABLE card_app.shared_cards (
    card text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    template_id text COLLATE "C" NOT NULL,
    revision_id text COLLATE "C" NOT NULL,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL,
    CONSTRAINT shared_cards_merchant_template_card_unique UNIQUE (merchant_id, template_id, card),
    CONSTRAINT shared_cards_template_fk FOREIGN KEY (merchant_id, template_id) REFERENCES card_app.card_templates(merchant_id, id),
    CONSTRAINT shared_cards_revision_fk FOREIGN KEY (merchant_id, template_id, revision_id) REFERENCES card_app.card_publications(merchant_id, template_id, id)
  );

  CREATE TABLE card_app.card_visitors (
    token_digest text COLLATE "C" NOT NULL PRIMARY KEY,
    card text COLLATE "C" NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CONSTRAINT card_visitors_digest_card_unique UNIQUE (token_digest, card),
    CONSTRAINT card_visitors_card_fk FOREIGN KEY (card) REFERENCES card_app.shared_cards(card)
  );

  CREATE TABLE card_app.card_leads (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    visitor_digest text COLLATE "C" NOT NULL,
    card text COLLATE "C" NOT NULL,
    revision_id text COLLATE "C" NOT NULL,
    merchant_id text COLLATE "C" NOT NULL,
    template_id text COLLATE "C" NOT NULL,
    submission_key text COLLATE "C" NOT NULL,
    answers jsonb NOT NULL,
    question_snapshot jsonb NOT NULL,
    submitted_at timestamptz NOT NULL,
    grant_expires_at timestamptz,
    CONSTRAINT card_leads_visitor_card_revision_unique UNIQUE (visitor_digest, card, revision_id),
    CONSTRAINT card_leads_answers_check CHECK (jsonb_typeof(answers) = 'object'),
    CONSTRAINT card_leads_question_snapshot_check CHECK (jsonb_typeof(question_snapshot) = 'array'),
    CONSTRAINT card_leads_visitor_fk FOREIGN KEY (visitor_digest, card) REFERENCES card_app.card_visitors(token_digest, card),
    CONSTRAINT card_leads_card_fk FOREIGN KEY (merchant_id, template_id, card) REFERENCES card_app.shared_cards(merchant_id, template_id, card),
    CONSTRAINT card_leads_revision_fk FOREIGN KEY (merchant_id, template_id, revision_id) REFERENCES card_app.card_publications(merchant_id, template_id, id)
  );

  CREATE TABLE card_app.notification_settings (
    merchant_id text COLLATE "C" NOT NULL PRIMARY KEY,
    binding_id text COLLATE "C" NOT NULL,
    mode text COLLATE "C" NOT NULL,
    enabled boolean NOT NULL,
    rate_key text COLLATE "C",
    secret bytea,
    settings jsonb NOT NULL,
    CONSTRAINT notification_settings_binding_unique UNIQUE (binding_id),
    CONSTRAINT notification_settings_mode_check CHECK (mode IN ('simulated', 'wecom')),
    CONSTRAINT notification_settings_settings_check CHECK (jsonb_typeof(settings) = 'object'),
    CONSTRAINT notification_settings_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)
  );

  CREATE TABLE card_app.notification_outbox (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    merchant_id text COLLATE "C" NOT NULL,
    binding_id text COLLATE "C" NOT NULL,
    kind text COLLATE "C" NOT NULL,
    mode text COLLATE "C" NOT NULL,
    state text COLLATE "C" NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    available_at timestamptz NOT NULL,
    claim_deadline timestamptz,
    last_attempt_at timestamptz,
    claim_token text COLLATE "C",
    payload jsonb NOT NULL,
    lead_id text COLLATE "C",
    CONSTRAINT notification_outbox_lead_unique UNIQUE (lead_id),
    CONSTRAINT notification_outbox_kind_check CHECK (kind IN ('lead', 'test')),
    CONSTRAINT notification_outbox_mode_check CHECK (mode IN ('simulated', 'wecom')),
    CONSTRAINT notification_outbox_state_check CHECK (state IN ('pending', 'sending', 'delivered', 'failed', 'unknown', 'cancelled')),
    CONSTRAINT notification_outbox_attempts_check CHECK (attempts >= 0),
    CONSTRAINT notification_outbox_payload_check CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT notification_outbox_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id),
    CONSTRAINT notification_outbox_lead_fk FOREIGN KEY (lead_id) REFERENCES card_app.card_leads(id)
  );

  CREATE TABLE card_app.notification_attempts (
    id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL PRIMARY KEY,
    binding_id text COLLATE "C" NOT NULL,
    rate_key text COLLATE "C",
    attempted_at timestamptz NOT NULL
  );

  CREATE TABLE card_app.admin_audit (
    id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL PRIMARY KEY,
    action text COLLATE "C" NOT NULL,
    merchant_id text COLLATE "C" NOT NULL,
    occurred_at timestamptz NOT NULL,
    CONSTRAINT admin_audit_action_check CHECK (action IN ('merchant_created', 'invite_issued', 'merchant_disabled', 'merchant_reactivated')),
    CONSTRAINT admin_audit_merchant_fk FOREIGN KEY (merchant_id) REFERENCES card_app.merchants(id)
  );

  CREATE TABLE card_app.platform_media (
    id text COLLATE "C" NOT NULL PRIMARY KEY,
    kind text COLLATE "C" NOT NULL DEFAULT 'image',
    content_type text COLLATE "C" NOT NULL,
    bytes bigint NOT NULL,
    objects jsonb NOT NULL,
    CONSTRAINT platform_media_kind_check CHECK (kind = 'image'),
    CONSTRAINT platform_media_bytes_check CHECK (bytes > 0),
    CONSTRAINT platform_media_objects_check CHECK (jsonb_typeof(objects) = 'object'),
    CONSTRAINT platform_media_main_check CHECK ((jsonb_typeof(objects->'main') = 'object') IS TRUE)
  );

  CREATE TABLE card_app.system_settings (
    id smallint NOT NULL PRIMARY KEY,
    platform_contact jsonb,
    qr_asset_id text COLLATE "C",
    auth_kind text COLLATE "C" NOT NULL,
    CONSTRAINT system_settings_id_check CHECK (id = 1),
    CONSTRAINT system_settings_contact_check CHECK (platform_contact IS NULL OR jsonb_typeof(platform_contact) = 'object'),
    CONSTRAINT system_settings_auth_kind_check CHECK (auth_kind = 'wechat'),
    CONSTRAINT system_settings_qr_fk FOREIGN KEY (qr_asset_id) REFERENCES card_app.platform_media(id)
  );

  CREATE TABLE card_app.operation_requests (
    scope text COLLATE "C" NOT NULL,
    operation text COLLATE "C" NOT NULL,
    request_id text COLLATE "C" NOT NULL,
    request_hash text COLLATE "C" NOT NULL,
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (scope, operation, request_id),
    CONSTRAINT operation_requests_hash_check CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT operation_requests_result_check CHECK (jsonb_typeof(result) = 'object')
  );

  CREATE TABLE card_admin.admin_credentials (
    id smallint NOT NULL PRIMARY KEY,
    username text COLLATE "C" NOT NULL,
    password_verifier text COLLATE "C" NOT NULL,
    credential_source text COLLATE "C" NOT NULL,
    credential_epoch text COLLATE "C" NOT NULL,
    session_policy jsonb NOT NULL,
    CONSTRAINT admin_credentials_id_check CHECK (id = 1),
    CONSTRAINT admin_credentials_source_check CHECK (credential_source IN ('password', 'hash')),
    CONSTRAINT admin_credentials_policy_check CHECK (jsonb_typeof(session_policy) = 'array')
  );

  CREATE TABLE card_admin.admin_sessions (
    token_digest text COLLATE "C" NOT NULL PRIMARY KEY,
    credential_epoch text COLLATE "C" NOT NULL,
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL
  );

  CREATE TABLE card_meta.schema_migrations (
    version text COLLATE "C" NOT NULL PRIMARY KEY,
    name text COLLATE "C" NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now(),
    schema_contract_version integer NOT NULL,
    application_table_count integer NOT NULL,
    CONSTRAINT schema_migrations_version_check CHECK (version ~ '^[0-9]{14}$'),
    CONSTRAINT schema_migrations_name_check CHECK (name ~ '^[a-z_]+$'),
    CONSTRAINT schema_migrations_contract_check CHECK (schema_contract_version = 1),
    CONSTRAINT schema_migrations_table_count_check CHECK (application_table_count = 21)
  );

  CREATE INDEX catalog_products_listing_idx ON card_app.catalog_products (merchant_id, archived, created_at DESC, id DESC);
  CREATE INDEX catalog_products_tag_ids_idx ON card_app.catalog_products USING gin (tag_ids jsonb_path_ops);
  CREATE INDEX card_templates_listing_idx ON card_app.card_templates (merchant_id, updated_at DESC, id);
  CREATE INDEX card_publications_canonical_idx ON card_app.card_publications (template_id, canonical_fingerprint);
  CREATE INDEX shared_cards_active_revision_idx ON card_app.shared_cards (template_id, active, revision_id);
  CREATE INDEX shared_cards_active_history_idx ON card_app.shared_cards (template_id, revision_id, created_at, card) WHERE active;
  CREATE INDEX wechat_identities_merchant_idx ON card_app.wechat_identities (merchant_id, app_id);
  CREATE INDEX wechat_sessions_identity_idx ON card_app.wechat_sessions (app_id, open_id);
  CREATE INDEX wechat_sessions_expiry_idx ON card_app.wechat_sessions (expires_at);
  CREATE INDEX admin_sessions_expiry_idx ON card_admin.admin_sessions (expires_at);
  CREATE INDEX card_visitors_expiry_idx ON card_app.card_visitors (expires_at);
  CREATE INDEX operation_requests_expiry_idx ON card_app.operation_requests (expires_at);
  CREATE INDEX merchant_media_source_idx ON card_app.merchant_media (merchant_id, source_id);
  CREATE INDEX notification_outbox_ready_idx ON card_app.notification_outbox (state, available_at, id);
  CREATE INDEX notification_outbox_binding_idx ON card_app.notification_outbox (binding_id, kind, state);
  CREATE INDEX notification_outbox_merchant_idx ON card_app.notification_outbox (merchant_id, kind, state);
  CREATE INDEX notification_attempts_binding_idx ON card_app.notification_attempts (binding_id, attempted_at);
  CREATE INDEX notification_attempts_rate_idx ON card_app.notification_attempts ((coalesce(rate_key, binding_id)), attempted_at);
  CREATE INDEX card_leads_listing_idx ON card_app.card_leads (merchant_id, submitted_at DESC, id);

  -- MESSAGE tuples: 201; frozen protocol SHA256 c6c4c6e6f1c0af6acabc183f0a68fa34b0c9ec6c351c1dfbd307c5dd2f3a36b9.
  EXECUTE $assert_service_role_ddl$
    CREATE FUNCTION card_app.assert_service_role() RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path = pg_catalog, pg_temp
    AS $assert_service_role_body$
    BEGIN
      IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CARD_ROLE_REQUIRED';
      END IF;
    END
    $assert_service_role_body$;
  $assert_service_role_ddl$;

  EXECUTE $raise_business_error_ddl$
    CREATE FUNCTION card_app.raise_business_error(p_code text, p_message_key text) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path = pg_catalog, pg_temp
    AS $raise_business_error_body$
    DECLARE
      v_status integer;
    BEGIN
      PERFORM card_app.assert_service_role();
      SELECT allowed.status INTO v_status
      FROM (VALUES
        ('invalid_input', 'merchant_id_required', 400),
        ('invalid_input', 'merchant_name_required', 400),
        ('invalid_input', 'development_identity_required', 400),
        ('invalid_input', 'invite_code_required', 400),
        ('invalid_input', 'company_name_required', 400),
        ('invalid_input', 'enabled_boolean', 400),
        ('invalid_input', 'wechat_app_configuration', 400),
        ('invalid_input', 'company_description', 400),
        ('invalid_input', 'item_text', 400),
        ('invalid_input', 'item_length', 400),
        ('invalid_input', 'item_identifier', 400),
        ('invalid_input', 'item_title_text', 400),
        ('invalid_input', 'item_title_required', 400),
        ('invalid_input', 'item_title_length', 400),
        ('invalid_input', 'item_description_text', 400),
        ('invalid_input', 'item_description_length', 400),
        ('invalid_input', 'image_text', 400),
        ('invalid_input', 'image_required', 400),
        ('invalid_input', 'image_length', 400),
        ('invalid_input', 'image_identifier', 400),
        ('invalid_input', 'image_limit_one', 400),
        ('invalid_input', 'image_limit_nine', 400),
        ('invalid_input', 'image_limit_twenty', 400),
        ('invalid_input', 'image_duplicates', 400),
        ('invalid_input', 'name_text', 400),
        ('invalid_input', 'name_required', 400),
        ('invalid_input', 'name_length', 400),
        ('invalid_input', 'description_text', 400),
        ('invalid_input', 'description_length', 400),
        ('invalid_input', 'description_object', 400),
        ('invalid_input', 'description_enabled', 400),
        ('invalid_input', 'english_name_text', 400),
        ('invalid_input', 'english_name_length', 400),
        ('invalid_input', 'slogan_text', 400),
        ('invalid_input', 'slogan_length', 400),
        ('invalid_input', 'intro_media_text', 400),
        ('invalid_input', 'intro_media_required', 400),
        ('invalid_input', 'intro_media_length', 400),
        ('invalid_input', 'intro_media_identifier', 400),
        ('invalid_input', 'intro_media_limit', 400),
        ('invalid_input', 'intro_media_duplicates', 400),
        ('invalid_input', 'section_object', 400),
        ('invalid_input', 'section_enabled', 400),
        ('invalid_input', 'section_items_limit', 400),
        ('invalid_input', 'section_items_duplicates', 400),
        ('invalid_input', 'section_title_text', 400),
        ('invalid_input', 'section_title_length', 400),
        ('invalid_input', 'media_missing_or_kind', 400),
        ('invalid_input', 'media_selection', 400),
        ('invalid_input', 'media_encoding', 400),
        ('invalid_input', 'poster_encoding', 400),
        ('invalid_input', 'poster_selection', 400),
        ('invalid_input', 'source_image_text', 400),
        ('invalid_input', 'source_image_required', 400),
        ('invalid_input', 'source_image_length', 400),
        ('invalid_input', 'source_image_identifier', 400),
        ('invalid_input', 'source_image_missing', 400),
        ('invalid_input', 'contact_name_text', 400),
        ('invalid_input', 'contact_name_length', 400),
        ('invalid_input', 'contact_phone_text', 400),
        ('invalid_input', 'contact_phone_required', 400),
        ('invalid_input', 'contact_phone_length', 400),
        ('invalid_input', 'contact_phone_format', 400),
        ('invalid_input', 'contact_address_text', 400),
        ('invalid_input', 'contact_address_length', 400),
        ('invalid_input', 'contact_qr_text', 400),
        ('invalid_input', 'contact_qr_length', 400),
        ('invalid_input', 'contact_qr_identifier', 400),
        ('invalid_input', 'question_count', 400),
        ('invalid_input', 'question_id_text', 400),
        ('invalid_input', 'question_id_length', 400),
        ('invalid_input', 'question_id_identifier', 400),
        ('invalid_input', 'question_type', 400),
        ('invalid_input', 'question_options_count', 400),
        ('invalid_input', 'question_options_duplicates', 400),
        ('invalid_input', 'question_option_text', 400),
        ('invalid_input', 'question_option_required', 400),
        ('invalid_input', 'question_option_length', 400),
        ('invalid_input', 'question_title_text', 400),
        ('invalid_input', 'question_title_required', 400),
        ('invalid_input', 'question_title_length', 400),
        ('invalid_input', 'question_placeholder_text', 400),
        ('invalid_input', 'question_placeholder_length', 400),
        ('invalid_input', 'question_required_boolean', 400),
        ('invalid_input', 'question_ids_duplicates', 400),
        ('invalid_input', 'category_name_text', 400),
        ('invalid_input', 'category_name_required', 400),
        ('invalid_input', 'category_name_length', 400),
        ('invalid_input', 'tag_name_text', 400),
        ('invalid_input', 'tag_name_required', 400),
        ('invalid_input', 'tag_name_length', 400),
        ('invalid_input', 'keyword_text', 400),
        ('invalid_input', 'keyword_length', 400),
        ('invalid_input', 'category_text', 400),
        ('invalid_input', 'category_length', 400),
        ('invalid_input', 'category_identifier', 400),
        ('invalid_input', 'tag_text', 400),
        ('invalid_input', 'tag_required', 400),
        ('invalid_input', 'tag_length', 400),
        ('invalid_input', 'tag_identifier', 400),
        ('invalid_input', 'tag_limit', 400),
        ('invalid_input', 'tag_duplicates', 400),
        ('invalid_input', 'page_number', 400),
        ('invalid_input', 'page_size', 400),
        ('invalid_input', 'product_name_text', 400),
        ('invalid_input', 'product_name_required', 400),
        ('invalid_input', 'product_name_length', 400),
        ('invalid_input', 'product_sku_text', 400),
        ('invalid_input', 'product_sku_length', 400),
        ('invalid_input', 'product_description_text', 400),
        ('invalid_input', 'product_description_length', 400),
        ('invalid_input', 'product_image_text', 400),
        ('invalid_input', 'product_image_required', 400),
        ('invalid_input', 'product_image_length', 400),
        ('invalid_input', 'product_image_identifier', 400),
        ('invalid_input', 'product_image_count', 400),
        ('invalid_input', 'product_image_duplicates', 400),
        ('invalid_input', 'product_category_missing', 400),
        ('invalid_input', 'product_tag_missing', 400),
        ('invalid_input', 'product_archived_boolean', 400),
        ('invalid_invite', 'input_required', 400),
        ('invalid_invite', 'invalid_or_expired', 400),
        ('invalid_card_selection', 'intro_items', 400),
        ('invalid_card_selection', 'products', 400),
        ('invalid_card_selection', 'positive_limit', 400),
        ('invalid_card_selection', 'template_name', 400),
        ('invalid_card_selection', 'sections_object', 400),
        ('invalid_card_selection', 'intro_selection', 400),
        ('invalid_card_selection', 'section_selection', 400),
        ('invalid_card_selection', 'categories', 400),
        ('invalid_card_selection', 'category_duplicates', 400),
        ('invalid_card_selection', 'product_count', 400),
        ('invalid_card_answers', 'answers_required', 400),
        ('invalid_card_answers', 'unknown_question', 400),
        ('invalid_submission_key', 'default', 400),
        ('invalid_notification_settings', 'simulated_settings', 400),
        ('invalid_notification_settings', 'wecom_test_required', 400),
        ('invalid_wecom_address', 'default', 400),
        ('invalid_platform_contact', 'wechat_id_text', 400),
        ('invalid_platform_contact', 'wechat_id_length', 400),
        ('invalid_platform_contact', 'phone_text', 400),
        ('invalid_platform_contact', 'phone_length', 400),
        ('invalid_platform_contact', 'note_text', 400),
        ('invalid_platform_contact', 'note_length', 400),
        ('invalid_platform_contact', 'qr_id_text', 400),
        ('invalid_platform_contact', 'qr_id_length', 400),
        ('invalid_platform_contact', 'wechat_id_format', 400),
        ('invalid_platform_contact', 'phone_format', 400),
        ('invalid_platform_contact', 'fields', 400),
        ('invalid_platform_contact', 'qr_missing', 400),
        ('invalid_platform_contact', 'qr_selection', 400),
        ('invalid_platform_contact', 'qr_limit', 400),
        ('invalid_platform_contact', 'qr_encoding', 400),
        ('merchant_session_required', 'default', 401),
        ('card_visitor_required', 'default', 401),
        ('merchant_disabled', 'default', 403),
        ('merchant_expired', 'default', 403),
        ('card_contact_locked', 'default', 403),
        ('merchant_not_found', 'default', 404),
        ('media_not_found', 'media_missing', 404),
        ('media_not_found', 'poster_missing', 404),
        ('media_not_found', 'card_media_missing', 404),
        ('media_not_found', 'platform_qr_missing', 404),
        ('term_not_found', 'category_missing', 404),
        ('term_not_found', 'tag_missing', 404),
        ('term_not_found', 'term_missing', 404),
        ('product_not_found', 'product_missing', 404),
        ('product_not_found', 'card_product_missing', 404),
        ('template_not_found', 'default', 404),
        ('card_not_found', 'card_inactive', 404),
        ('card_not_found', 'card_contact_missing', 404),
        ('company_item_not_found', 'default', 404),
        ('contact_qr_missing', 'default', 404),
        ('identity_already_bound', 'wechat_bound', 409),
        ('identity_already_bound', 'identity_bound', 409),
        ('identity_already_bound', 'identity_changed', 409),
        ('duplicate_term', 'duplicate_category', 409),
        ('duplicate_term', 'duplicate_tag', 409),
        ('category_in_use', 'default', 409),
        ('card_revision_changed', 'card_changed', 409),
        ('card_revision_changed', 'questionnaire_changed', 409),
        ('card_questionnaire_disabled', 'default', 409),
        ('submission_key_reused', 'default', 409),
        ('notification_changed', 'default', 409),
        ('notification_not_bound', 'default', 409),
        ('notification_test_required', 'default', 409),
        ('notification_not_enabled', 'default', 409),
        ('notification_test_running', 'default', 409),
        ('media_too_large', 'image_limit', 413),
        ('media_too_large', 'video_limit', 413),
        ('media_too_large', 'platform_qr_limit', 413),
        ('unsupported_media', 'media_type', 415),
        ('unsupported_media', 'platform_qr_type', 415),
        ('notification_rate_limited', 'default', 429),
        ('invalid_card_snapshot', 'default', 500),
        ('card_revision_conflict', 'default', 500),
        ('wechat_configuration_error', 'default', 503),
        ('wecom_unavailable', 'default', 503),
        ('storage_configuration_error', 'default', 503),
        ('storage_backend_unavailable', 'default', 503),
        ('storage_closed', 'default', 503)
      ) AS allowed(code, message_key, status)
      WHERE allowed.code = p_code AND allowed.message_key = p_message_key;
      IF v_status IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CARD_ERROR_PROTOCOL_INVALID';
      END IF;
      RAISE EXCEPTION USING
        ERRCODE = 'PT' || v_status::text,
        MESSAGE = 'CARD_ERROR_V1:' || jsonb_build_object('code', p_code, 'messageKey', p_message_key)::text;
    END
    $raise_business_error_body$;
  $raise_business_error_ddl$;

  ALTER TABLE card_app.merchants ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.wechat_identities ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.activation_invites ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.wechat_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.catalog_terms ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.catalog_products ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.merchant_media ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.card_templates ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.card_publications ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.shared_cards ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.card_visitors ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.card_leads ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.notification_settings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.notification_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.notification_attempts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.admin_audit ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.platform_media ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.system_settings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_app.operation_requests ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_admin.admin_credentials ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_admin.admin_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_meta.schema_migrations ENABLE ROW LEVEL SECURITY;

  REVOKE ALL ON SCHEMA card_app, card_admin, card_meta FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON ALL TABLES IN SCHEMA card_app, card_admin, card_meta FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA card_app, card_admin, card_meta FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA card_app, card_admin, card_meta FROM PUBLIC, anon, authenticated, service_role;
  GRANT USAGE ON SCHEMA card_app, card_admin TO service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA card_app, card_admin TO service_role;
  GRANT USAGE ON SEQUENCE card_app.notification_attempts_id_seq, card_app.admin_audit_id_seq TO service_role;
  GRANT EXECUTE ON FUNCTION card_app.assert_service_role(), card_app.raise_business_error(text, text) TO service_role;

  INSERT INTO card_meta.schema_migrations (version, name, schema_contract_version, application_table_count)
  VALUES ('20261130093226', 'card_foundation', 1, 21);
END
$card_foundation$;
