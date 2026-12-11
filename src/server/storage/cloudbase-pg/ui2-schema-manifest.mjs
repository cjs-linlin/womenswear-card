// Frozen signatures of the tested additive UI2 schema.
export const UI2_SCHEMA_MANIFEST = Object.freeze({
  "public": [
    "card_cards_v1_lead_context(p_context jsonb, p_args jsonb)",
    "card_cards_v1_media_ref(p_context jsonb, p_args jsonb)",
    "card_cards_v1_owner_inputs(p_context jsonb, p_args jsonb)",
    "card_cards_v1_public_view(p_context jsonb, p_args jsonb)",
    "card_cards_v1_publish(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_cards_v1_sync(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_cards_v1_template_refresh(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_cards_v1_template_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_cards_v2_abort(p_context jsonb, p_args jsonb)",
    "card_cards_v2_commit(p_context jsonb, p_args jsonb)",
    "card_cards_v2_prepare(p_context jsonb, p_args jsonb)",
    "card_cards_v2_recover(p_context jsonb, p_args jsonb)",
    "card_cards_v2_template_write(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_cards_v3_prepare(p_context jsonb, p_args jsonb)",
    "card_cards_v4_public_read(p_context jsonb, p_args jsonb)",
    "card_content_v1_category_counts(p_context jsonb, p_args jsonb)",
    "card_content_v1_company_get(p_context jsonb, p_args jsonb)",
    "card_content_v1_company_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_contact_get(p_context jsonb, p_args jsonb)",
    "card_content_v1_contact_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_product_archive(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_product_get(p_context jsonb, p_args jsonb)",
    "card_content_v1_product_ids(p_context jsonb, p_args jsonb)",
    "card_content_v1_product_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_products_list(p_context jsonb, p_args jsonb)",
    "card_content_v1_profile_get(p_context jsonb, p_args jsonb)",
    "card_content_v1_profile_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_questionnaire_get(p_context jsonb, p_args jsonb)",
    "card_content_v1_questionnaire_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_selected_products(p_context jsonb, p_args jsonb)",
    "card_content_v1_term_delete(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_term_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_content_v1_terms_list(p_context jsonb, p_args jsonb)",
    "card_content_v1_uncategorized_count(p_context jsonb, p_args jsonb)",
    "card_engagement_v1_contact_get(p_context jsonb, p_args jsonb)",
    "card_engagement_v1_contact_prepare(p_context jsonb, p_args jsonb)",
    "card_engagement_v1_contact_qr_ref(p_context jsonb, p_args jsonb)",
    "card_engagement_v1_contact_submit(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_engagement_v1_notification_check(p_context jsonb, p_args jsonb)",
    "card_engagement_v1_notification_claim(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_engagement_v1_notification_enqueue(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_engagement_v1_notification_finish(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_engagement_v1_notification_get(p_context jsonb, p_args jsonb)",
    "card_engagement_v1_notification_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_engagement_v1_visitor_create(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_admin_credentials_configure(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_admin_credentials_get(p_context jsonb, p_args jsonb)",
    "card_identity_v1_admin_operations_get(p_context jsonb, p_args jsonb)",
    "card_identity_v1_admin_session_create(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_admin_session_get(p_context jsonb, p_args jsonb)",
    "card_identity_v1_admin_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_invite_issue(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_invite_redeem(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_merchant_configure(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_merchant_create(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_merchant_get(p_context jsonb, p_args jsonb)",
    "card_identity_v1_merchant_list(p_context jsonb, p_args jsonb)",
    "card_identity_v1_merchant_set_enabled(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_owner_session_create(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_owner_session_get(p_context jsonb, p_args jsonb)",
    "card_identity_v1_owner_session_revoke(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_owner_sessions_revoke(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_identity_v1_platform_contact_get(p_context jsonb, p_args jsonb)",
    "card_identity_v1_platform_contact_save(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_media_v1_finalize(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_media_v1_owner_authorize(p_context jsonb, p_args jsonb)",
    "card_media_v1_owner_ref(p_context jsonb, p_args jsonb)",
    "card_media_v1_platform_authorize(p_context jsonb, p_args jsonb)",
    "card_media_v1_platform_finalize(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_media_v1_platform_ref(p_context jsonb, p_args jsonb)",
    "card_media_v2_commit(p_context jsonb, p_args jsonb)",
    "card_media_v2_gc_claim(p_context jsonb, p_args jsonb)",
    "card_media_v2_gc_finish(p_context jsonb, p_args jsonb)",
    "card_media_v2_gc_page(p_context jsonb, p_args jsonb)",
    "card_media_v2_reconcile(p_context jsonb, p_args jsonb)",
    "card_media_v2_stage(p_context jsonb, p_args jsonb)",
    "card_runtime_v1_query(p_context jsonb, p_args jsonb)",
    "card_runtime_v1_sweep(p_context jsonb, p_args jsonb)",
    "card_runtime_v2_query(p_context jsonb, p_args jsonb)",
    "card_ui2_v1_command(p_context jsonb, p_args jsonb, p_request jsonb)",
    "card_ui2_v1_read(p_context jsonb, p_args jsonb)"
  ],
  "private": [
    "identity_v1_raise_error(p_code text, p_message_key text)",
    "assert_service_role()",
    "business_v1_complete(p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone)",
    "business_v1_config_version()",
    "business_v1_raise_error(p_code text, p_message_key text)",
    "business_v1_request(p_context jsonb, p_operation text, p_args jsonb, p_request jsonb, p_scope text, p_limit_bytes integer)",
    "cards_v1_check(p_condition boolean)",
    "cards_v1_current(p_card text, p_expected_revision text, p_mismatch text)",
    "cards_v1_detail(p_input jsonb)",
    "cards_v1_inputs(p_merchant_id text, p_id text, p_template jsonb, p_version bigint, p_sent_count bigint)",
    "cards_v1_mask(p_phone text)",
    "cards_v1_owner(p_context jsonb, p_merchant_id text)",
    "cards_v1_public_media(p_ids jsonb, p_private_qr text)",
    "cards_v1_resolve(p_template jsonb, p_source jsonb)",
    "cards_v1_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb)",
    "cards_v1_snapshot(p_merchant_id text, p_template jsonb)",
    "cards_v1_template(p_template jsonb, p_draft boolean)",
    "cards_v2_canonical(p_publication jsonb)",
    "cards_v2_categories(p_merchant_id text, p_template jsonb)",
    "cards_v2_operation_args(p_args jsonb, p_prepare boolean)",
    "cards_v2_operation_result(p_row jsonb, p_hash text)",
    "cards_v2_products(p_merchant_id text, p_template jsonb)",
    "cards_v2_scope(p_context jsonb, p_merchant_id text)",
    "cards_v2_snapshot(p_merchant_id text, p_template jsonb)",
    "cards_v3_identity(p_mid text, p_template jsonb)",
    "cards_v3_template_projection(p_mid text, p_template jsonb)",
    "cards_v4_template_projection(p_mid text, p_template jsonb, p_detail boolean)",
    "cards_v5_revision_slots(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb)",
    "content_v1_assets(p_merchant_id text, p_ids jsonb, p_kind text)",
    "content_v1_category_counts(p_merchant_id text)",
    "content_v1_contact(p_merchant_id text)",
    "content_v1_contact_input(p_value jsonb)",
    "content_v1_filter(p_filter jsonb)",
    "content_v1_ids(p_value jsonb, p_max integer, p_required boolean)",
    "content_v1_owner(p_context jsonb, p_merchant_id text)",
    "content_v1_product(p_merchant_id text, p_product_id text)",
    "content_v1_product_ids(p_merchant_id text, p_filter jsonb)",
    "content_v1_product_input(p_value jsonb)",
    "content_v1_products(p_merchant_id text, p_filter jsonb, p_page integer, p_limit integer)",
    "content_v1_profile(p_merchant_id text)",
    "content_v1_profile_input(p_value jsonb)",
    "content_v1_questionnaire(p_merchant_id text)",
    "content_v1_questionnaire_input(p_value jsonb)",
    "content_v1_selected_products(p_merchant_id text, p_category_id text, p_product_ids jsonb, p_limit integer)",
    "content_v1_shape(p_value jsonb, p_keys text[], p_optional text[])",
    "content_v1_source(p_merchant_id text, p_selection jsonb)",
    "content_v1_terms(p_merchant_id text, p_type text)",
    "content_v1_text(p_value jsonb, p_max integer, p_required boolean)",
    "content_v1_ui(p_scene text, p_raw jsonb)",
    "content_v1_uncategorized_count(p_merchant_id text)",
    "content_v1_valid(p_condition boolean)",
    "engagement_v1_answers(p_questions jsonb, p_answers jsonb)",
    "engagement_v1_enqueue(p_lead_id text, p_now timestamp with time zone)",
    "engagement_v1_fence(p_args jsonb, p_now timestamp with time zone)",
    "engagement_v1_grant(p_card text, p_revision text, p_digest text, p_now timestamp with time zone)",
    "engagement_v1_job(p_id text)",
    "engagement_v1_owner_scope(p_context jsonb, p_merchant_id text, p_allow_service boolean)",
    "engagement_v1_prepare(p_card text, p_visitor jsonb, p_revision jsonb, p_submission_key jsonb, p_now timestamp with time zone)",
    "engagement_v1_projection(p_context jsonb, p_unlocked boolean)",
    "engagement_v1_recover(p_now timestamp with time zone)",
    "engagement_v1_settings(p_merchant_id text)",
    "engagement_v1_shape(p_value jsonb, p_fields text[])",
    "engagement_v1_task_scope(p_context jsonb, p_id text)",
    "engagement_v1_text(p_value jsonb, p_max integer, p_nullable boolean)",
    "engagement_v1_valid(p_condition boolean)",
    "engagement_v1_visitor(p_card text, p_visitor jsonb, p_now timestamp with time zone)",
    "engagement_v1_visitor_input(p_visitor jsonb)",
    "identity_v1_admin(p_context jsonb)",
    "identity_v1_audit(p_action text, p_merchant_id text, p_now timestamp with time zone)",
    "identity_v1_complete(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text, p_result jsonb)",
    "identity_v1_context(p_context jsonb)",
    "identity_v1_expiry(p_value jsonb)",
    "identity_v1_fresh_context(p_context jsonb)",
    "identity_v1_merchant(p_id text, p_now timestamp with time zone, p_require_enabled boolean)",
    "identity_v1_merchant_id(p_value jsonb)",
    "identity_v1_ms(p_time timestamp with time zone)",
    "identity_v1_owner(p_context jsonb, p_required boolean)",
    "identity_v1_platform()",
    "identity_v1_platform_text(p_value jsonb, p_field text)",
    "identity_v1_queue(p_mode text)",
    "identity_v1_raise_error(p_code text, p_message_key text)",
    "identity_v1_request(p_context jsonb, p_args jsonb, p_request jsonb, p_operation text)",
    "identity_v1_service(p_context jsonb)",
    "identity_v1_shape(p_value jsonb, p_allowed text[], p_required text[])",
    "identity_v1_time(p_ms jsonb)",
    "identity_v1_trim(p_value text)",
    "identity_v1_ui(p_value jsonb)",
    "identity_v1_utf16_length(p_value text)",
    "identity_v1_valid(p_condition boolean)",
    "media_v1_asset(p_id text)",
    "media_v1_objects(p_objects jsonb, p_kind text, p_type text, p_bytes bigint)",
    "media_v1_owner(p_context jsonb, p_merchant_id text)",
    "media_v2_check(p_condition boolean)",
    "media_v2_fail(p_code text)",
    "media_v2_handle(p_args jsonb)",
    "media_v2_hash(p_value jsonb)",
    "media_v2_inspect(p_context jsonb, p_selector jsonb)",
    "media_v2_json(p_value jsonb)",
    "media_v2_principal(p_context jsonb, p_manifest jsonb, p_service boolean)",
    "media_v2_referenced(p_objects jsonb, p_media_id text)",
    "media_v2_refs(p_objects jsonb)",
    "media_v2_result(p_row jsonb)",
    "media_v2_scan_state(p_value jsonb)",
    "media_v2_shape(p_value jsonb, p_allowed text[], p_required text[])",
    "raise_business_error(p_code text, p_message_key text)",
    "runtime_v1_after(p_dataset text, p_key jsonb, p_after jsonb)",
    "runtime_v1_canonical_value(p_value jsonb)",
    "runtime_v1_profile_root(p_merchant_id text)",
    "runtime_v1_raise_error(p_code text)",
    "runtime_v1_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb)",
    "runtime_v2_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_window jsonb, p_after jsonb)",
    "ui2_admin_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_admin_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_authorize(p_context jsonb, p_merchant_id text, p_allow_admin boolean)",
    "ui2_cards_canonical(p_value jsonb)",
    "ui2_cards_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_cards_current(p_card text, p_revision text, p_mismatch text)",
    "ui2_cards_legacy_identity(p_mid text, p_template jsonb)",
    "ui2_cards_legacy_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb)",
    "ui2_cards_legacy_slots(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb)",
    "ui2_cards_media_ids(p_value jsonb)",
    "ui2_cards_public_legacy(p_value jsonb, p_modules jsonb, p_qr text)",
    "ui2_cards_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_cards_resolve(p_mid text, p_template jsonb)",
    "ui2_cards_source(p_mid text, p_template jsonb)",
    "ui2_cards_strip_qr(p_value jsonb, p_qr text)",
    "ui2_cards_submission_questions(p_context jsonb)",
    "ui2_cards_summary(p_mid text, p_id text, p_name text, p_selection jsonb, p_detail boolean)",
    "ui2_cards_template(p_value jsonb, p_draft boolean)",
    "ui2_cards_validate_answers(p_context jsonb, p_answers jsonb)",
    "ui2_content_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_content_config(p_mid text)",
    "ui2_content_config_input(p_value jsonb)",
    "ui2_content_contact(p_mid text)",
    "ui2_content_home(p_mid text)",
    "ui2_content_media_ids(p_value jsonb)",
    "ui2_content_module(p_id text, p_value jsonb, p_mid text)",
    "ui2_content_questionnaire(p_mid text)",
    "ui2_content_questionnaire_input(p_value jsonb)",
    "ui2_content_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_content_version(p_value jsonb)",
    "ui2_manifest_check(p_public jsonb, p_private jsonb)",
    "ui2_media_account()",
    "ui2_media_command(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_media_fail(p_code text)",
    "ui2_media_inventory()",
    "ui2_media_read(p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb)",
    "ui2_media_set_limit(p_merchant_id text, p_limit_bytes bigint)",
    "ui2_media_usage(p_merchant_id text)",
    "ui2_preserve_legacy_config()",
    "ui2_raise(p_code text, p_status integer)",
    "ui2_readiness(p_context jsonb, p_input jsonb)"
  ],
  "tables": [
    "card_admin.admin_credentials",
    "card_admin.admin_sessions",
    "card_app.activation_invites",
    "card_app.admin_audit",
    "card_app.card_leads",
    "card_app.card_publications",
    "card_app.card_templates",
    "card_app.card_visitors",
    "card_app.catalog_products",
    "card_app.catalog_terms",
    "card_app.merchant_media",
    "card_app.merchants",
    "card_app.notification_attempts",
    "card_app.notification_outbox",
    "card_app.notification_settings",
    "card_app.operation_requests",
    "card_app.platform_media",
    "card_app.shared_cards",
    "card_app.system_settings",
    "card_app.ui2_admin_requests",
    "card_app.ui2_content_previews",
    "card_app.ui2_media_objects",
    "card_app.wechat_identities",
    "card_app.wechat_sessions"
  ],
  "ledger": [
    {
      "version": "20261130093226",
      "name": "card_foundation",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261130113000",
      "name": "card_identity",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261130120000",
      "name": "card_business_shared",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261130121000",
      "name": "card_content",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261130122000",
      "name": "card_cards",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261130123000",
      "name": "card_engagement",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261130124000",
      "name": "card_media_interfaces",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201090000",
      "name": "card_publication_runtime",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201091000",
      "name": "card_media_runtime",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201093000",
      "name": "card_runtime_capacity",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201100000",
      "name": "card_rpc_timeout_probe",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201100100",
      "name": "card_rpc_timeout_probe_cleanup",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201120000",
      "name": "card_runtime_linear",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201123000",
      "name": "card_template_projection",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201130000",
      "name": "card_runtime_read_budget",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201133000",
      "name": "card_runtime_commit_slots",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201140000",
      "name": "card_gateway_write_budget",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201143000",
      "name": "card_gateway_lock_budget",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201150000",
      "name": "card_template_visibility",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261201153000",
      "name": "card_public_read",
      "schema_contract_version": 1,
      "application_table_count": 21
    },
    {
      "version": "20261211100000",
      "name": "card_ui2_content",
      "schema_contract_version": 2,
      "application_table_count": 21
    },
    {
      "version": "20261211101000",
      "name": "card_ui2_cards",
      "schema_contract_version": 2,
      "application_table_count": 21
    },
    {
      "version": "20261211102000",
      "name": "card_ui2_media",
      "schema_contract_version": 2,
      "application_table_count": 22
    },
    {
      "version": "20261211103000",
      "name": "card_ui2_admin",
      "schema_contract_version": 2,
      "application_table_count": 24
    },
    {
      "version": "20261211104000",
      "name": "card_ui2_runtime",
      "schema_contract_version": 2,
      "application_table_count": 24
    }
  ],
  "metadata": [
    {
      "namespace": "card_admin",
      "name": "identity_v1_raise_error",
      "args": "p_code text, p_message_key text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "assert_service_role",
      "args": "",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "business_v1_complete",
      "args": "p_scope text, p_operation text, p_request jsonb, p_result jsonb, p_now timestamp with time zone",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "business_v1_config_version",
      "args": "",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "business_v1_raise_error",
      "args": "p_code text, p_message_key text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "business_v1_request",
      "args": "p_context jsonb, p_operation text, p_args jsonb, p_request jsonb, p_scope text, p_limit_bytes integer",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_check",
      "args": "p_condition boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_current",
      "args": "p_card text, p_expected_revision text, p_mismatch text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_detail",
      "args": "p_input jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_inputs",
      "args": "p_merchant_id text, p_id text, p_template jsonb, p_version bigint, p_sent_count bigint",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_mask",
      "args": "p_phone text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_owner",
      "args": "p_context jsonb, p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_public_media",
      "args": "p_ids jsonb, p_private_qr text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_resolve",
      "args": "p_template jsonb, p_source jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_revision",
      "args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_snapshot",
      "args": "p_merchant_id text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v1_template",
      "args": "p_template jsonb, p_draft boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v2_canonical",
      "args": "p_publication jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v2_categories",
      "args": "p_merchant_id text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v2_operation_args",
      "args": "p_args jsonb, p_prepare boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v2_operation_result",
      "args": "p_row jsonb, p_hash text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v2_products",
      "args": "p_merchant_id text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v2_scope",
      "args": "p_context jsonb, p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v2_snapshot",
      "args": "p_merchant_id text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v3_identity",
      "args": "p_mid text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v3_template_projection",
      "args": "p_mid text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v4_template_projection",
      "args": "p_mid text, p_template jsonb, p_detail boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "cards_v5_revision_slots",
      "args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_assets",
      "args": "p_merchant_id text, p_ids jsonb, p_kind text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_category_counts",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_contact",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_contact_input",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_filter",
      "args": "p_filter jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_ids",
      "args": "p_value jsonb, p_max integer, p_required boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_owner",
      "args": "p_context jsonb, p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_product",
      "args": "p_merchant_id text, p_product_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_product_ids",
      "args": "p_merchant_id text, p_filter jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_product_input",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_products",
      "args": "p_merchant_id text, p_filter jsonb, p_page integer, p_limit integer",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_profile",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_profile_input",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_questionnaire",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_questionnaire_input",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_selected_products",
      "args": "p_merchant_id text, p_category_id text, p_product_ids jsonb, p_limit integer",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_shape",
      "args": "p_value jsonb, p_keys text[], p_optional text[]",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_source",
      "args": "p_merchant_id text, p_selection jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_terms",
      "args": "p_merchant_id text, p_type text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_text",
      "args": "p_value jsonb, p_max integer, p_required boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_ui",
      "args": "p_scene text, p_raw jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_uncategorized_count",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "content_v1_valid",
      "args": "p_condition boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_answers",
      "args": "p_questions jsonb, p_answers jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_enqueue",
      "args": "p_lead_id text, p_now timestamp with time zone",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_fence",
      "args": "p_args jsonb, p_now timestamp with time zone",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_grant",
      "args": "p_card text, p_revision text, p_digest text, p_now timestamp with time zone",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_job",
      "args": "p_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_owner_scope",
      "args": "p_context jsonb, p_merchant_id text, p_allow_service boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_prepare",
      "args": "p_card text, p_visitor jsonb, p_revision jsonb, p_submission_key jsonb, p_now timestamp with time zone",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_projection",
      "args": "p_context jsonb, p_unlocked boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_recover",
      "args": "p_now timestamp with time zone",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_settings",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_shape",
      "args": "p_value jsonb, p_fields text[]",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_task_scope",
      "args": "p_context jsonb, p_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_text",
      "args": "p_value jsonb, p_max integer, p_nullable boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_valid",
      "args": "p_condition boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_visitor",
      "args": "p_card text, p_visitor jsonb, p_now timestamp with time zone",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "engagement_v1_visitor_input",
      "args": "p_visitor jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_admin",
      "args": "p_context jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_audit",
      "args": "p_action text, p_merchant_id text, p_now timestamp with time zone",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_complete",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb, p_operation text, p_result jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_context",
      "args": "p_context jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_expiry",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_fresh_context",
      "args": "p_context jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_merchant",
      "args": "p_id text, p_now timestamp with time zone, p_require_enabled boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_merchant_id",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_ms",
      "args": "p_time timestamp with time zone",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_owner",
      "args": "p_context jsonb, p_required boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_platform",
      "args": "",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_platform_text",
      "args": "p_value jsonb, p_field text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_queue",
      "args": "p_mode text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_raise_error",
      "args": "p_code text, p_message_key text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_request",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb, p_operation text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_service",
      "args": "p_context jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_shape",
      "args": "p_value jsonb, p_allowed text[], p_required text[]",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_time",
      "args": "p_ms jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_trim",
      "args": "p_value text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_ui",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_utf16_length",
      "args": "p_value text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "identity_v1_valid",
      "args": "p_condition boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v1_asset",
      "args": "p_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v1_objects",
      "args": "p_objects jsonb, p_kind text, p_type text, p_bytes bigint",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v1_owner",
      "args": "p_context jsonb, p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_check",
      "args": "p_condition boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_fail",
      "args": "p_code text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_handle",
      "args": "p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_hash",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_inspect",
      "args": "p_context jsonb, p_selector jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_json",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_principal",
      "args": "p_context jsonb, p_manifest jsonb, p_service boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_referenced",
      "args": "p_objects jsonb, p_media_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_refs",
      "args": "p_objects jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_result",
      "args": "p_row jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_scan_state",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "media_v2_shape",
      "args": "p_value jsonb, p_allowed text[], p_required text[]",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "raise_business_error",
      "args": "p_code text, p_message_key text",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "runtime_v1_after",
      "args": "p_dataset text, p_key jsonb, p_after jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "runtime_v1_canonical_value",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "runtime_v1_profile_root",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "runtime_v1_raise_error",
      "args": "p_code text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "runtime_v1_rows",
      "args": "p_dataset text, p_selector jsonb, p_template jsonb, p_snapshot jsonb, p_after jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "runtime_v2_rows",
      "args": "p_dataset text, p_selector jsonb, p_template jsonb, p_window jsonb, p_after jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_admin_command",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_admin_read",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_authorize",
      "args": "p_context jsonb, p_merchant_id text, p_allow_admin boolean",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_canonical",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_command",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_current",
      "args": "p_card text, p_revision text, p_mismatch text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_legacy_identity",
      "args": "p_mid text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_legacy_revision",
      "args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_legacy_slots",
      "args": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_media_ids",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_public_legacy",
      "args": "p_value jsonb, p_modules jsonb, p_qr text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_read",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_resolve",
      "args": "p_mid text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_source",
      "args": "p_mid text, p_template jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_strip_qr",
      "args": "p_value jsonb, p_qr text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_submission_questions",
      "args": "p_context jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_summary",
      "args": "p_mid text, p_id text, p_name text, p_selection jsonb, p_detail boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_template",
      "args": "p_value jsonb, p_draft boolean",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_cards_validate_answers",
      "args": "p_context jsonb, p_answers jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_command",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_config",
      "args": "p_mid text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_config_input",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_contact",
      "args": "p_mid text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_home",
      "args": "p_mid text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_media_ids",
      "args": "p_value jsonb",
      "volatility": "i",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_module",
      "args": "p_id text, p_value jsonb, p_mid text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_questionnaire",
      "args": "p_mid text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_questionnaire_input",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_read",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_content_version",
      "args": "p_value jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_manifest_check",
      "args": "p_public jsonb, p_private jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_media_account",
      "args": "",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_media_command",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_media_fail",
      "args": "p_code text",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_media_inventory",
      "args": "",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_media_read",
      "args": "p_context jsonb, p_operation text, p_merchant_id text, p_input jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_media_set_limit",
      "args": "p_merchant_id text, p_limit_bytes bigint",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_media_usage",
      "args": "p_merchant_id text",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_preserve_legacy_config",
      "args": "",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_raise",
      "args": "p_code text, p_status integer",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "card_app",
      "name": "ui2_readiness",
      "args": "p_context jsonb, p_input jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_lead_context",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_media_ref",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_owner_inputs",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_public_view",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_publish",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_sync",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_template_refresh",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v1_template_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v2_abort",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v2_commit",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan",
        "statement_timeout=45s",
        "default_toast_compression=pglz",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v2_prepare",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v2_recover",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v2_template_write",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v3_prepare",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_cards_v4_public_read",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan",
        "statement_timeout=12s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_category_counts",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_company_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_company_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_contact_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_contact_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_product_archive",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_product_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_product_ids",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_product_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_products_list",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_profile_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_profile_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_questionnaire_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_questionnaire_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_selected_products",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_term_delete",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_term_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_terms_list",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_content_v1_uncategorized_count",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_contact_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_contact_prepare",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_contact_qr_ref",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_contact_submit",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_notification_check",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_notification_claim",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_notification_enqueue",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_notification_finish",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_notification_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_notification_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_engagement_v1_visitor_create",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_admin_credentials_configure",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_admin_credentials_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_admin_operations_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_admin_session_create",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_admin_session_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_admin_session_revoke",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_invite_issue",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_invite_redeem",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_merchant_configure",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_merchant_create",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_merchant_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_merchant_list",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_merchant_set_enabled",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_owner_session_create",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_owner_session_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_owner_session_revoke",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_owner_sessions_revoke",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_platform_contact_get",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_identity_v1_platform_contact_save",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v1_finalize",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v1_owner_authorize",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v1_owner_ref",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v1_platform_authorize",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v1_platform_finalize",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v1_platform_ref",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v2_commit",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v2_gc_claim",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v2_gc_finish",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v2_gc_page",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v2_reconcile",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp"
      ]
    },
    {
      "namespace": "public",
      "name": "card_media_v2_stage",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_runtime_v1_query",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan"
      ]
    },
    {
      "namespace": "public",
      "name": "card_runtime_v1_sweep",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_runtime_v2_query",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "s",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "plan_cache_mode=force_generic_plan",
        "statement_timeout=12s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_ui2_v1_command",
      "args": "p_context jsonb, p_args jsonb, p_request jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=35s",
        "lock_timeout=30s"
      ]
    },
    {
      "namespace": "public",
      "name": "card_ui2_v1_read",
      "args": "p_context jsonb, p_args jsonb",
      "volatility": "v",
      "config": [
        "search_path=pg_catalog, pg_temp",
        "statement_timeout=12s"
      ]
    }
  ]
});
