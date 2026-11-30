// Pure read-only SQL and independently declared schema contract. No I/O or configuration access.
export const FOUNDATION_VERSION = '20261130093226';
export const FOUNDATION_NAME = 'card_foundation';
export const FOUNDATION_CONTRACT_VERSION = 1;

const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const types = { t: 'text', j: 'jsonb', z: 'timestamp with time zone', b: 'boolean', i: 'integer', l: 'bigint', s: 'smallint', y: 'bytea' };
const columns = specification => specification.split(' ').map((item, i) => {
  const [name, token, defaultValue] = item.split(':');
  return {
    position: i + 1, name, type: types[token[0]], notNull: !token.includes('?'),
    default: defaultValue === undefined ? null : defaultValue,
    identity: token.includes('#') ? 'd' : '', generated: token.includes('*') ? 's' : '',
    collation: token[0] === 't' ? 'C' : null,
  };
});
const key = (name, type, names, extra = {}) => ({ name, type, columns: names.split(','), ...extra });
const unique = (name, names) => key(name, 'u', names);
const foreign = (name, names, table, referenced) => key(name, 'f', names, {
  referencedSchema: table.includes('.') ? table.split('.')[0] : 'card_app',
  referencedTable: table.includes('.') ? table.split('.')[1] : table,
  referencedColumns: referenced.split(','), updateAction: 'a', deleteAction: 'a', match: 's',
});
const check = (name, expression, names) => key(name, 'c', names, { expression });
const object = (prefix, column, nullable = false) => check(`${prefix}_${column}_check`,
  `${nullable ? `${column} IS NULL OR ` : ''}jsonb_typeof(${column}) = 'object'`, column);
const list = (name, column) => check(name, `jsonb_typeof(${column}) = 'array'`, column);
const enumeration = (name, column, values) => check(name, `${column} = ANY (ARRAY[${values.map(v => `'${v}'`).join(',')}])`, column);
const table = (schema, name, specification, primary, constraints = [], indexes = []) => ({
  schema, name, columns: columns(specification),
  constraints: [key(`${name}_pkey`, 'p', primary), ...constraints], indexes,
});
const index = (name, names, extra = {}) => ({ name, keys: Array.isArray(names) ? names : names.split(','), ...extra });

// Declared from the approved field/FK/index contract; never inferred from migration SQL.
const tables = [
  table('card_app', 'merchants', 'id:t name:t enabled:b:true scene_type:t:\'merchant\' expire_at:z? ui_config:j? profile:j contact:j? questionnaire:j? data_version:l:0', 'id', [
    enumeration('merchants_scene_type_check', 'scene_type', ['merchant','personal']),
    object('merchants', 'ui_config', true), object('merchants', 'profile'),
    object('merchants', 'contact', true), object('merchants', 'questionnaire', true),
    check('merchants_data_version_check', 'data_version >= 0', 'data_version'),
  ]),
  table('card_app', 'wechat_identities', 'app_id:t open_id:t merchant_id:t?', 'app_id,open_id', [
    foreign('wechat_identities_merchant_fk', 'merchant_id', 'merchants', 'id'),
  ], [index('wechat_identities_merchant_idx', 'merchant_id,app_id')]),
  table('card_app', 'activation_invites', 'code_digest:t merchant_id:t auth_kind:t app_id:t expires_at:z used_at:z?', 'code_digest', [
    check('activation_invites_auth_kind_check', "auth_kind = 'wechat'", 'auth_kind'),
    foreign('activation_invites_merchant_fk', 'merchant_id', 'merchants', 'id'),
  ]),
  table('card_app', 'wechat_sessions', 'token_digest:t app_id:t open_id:t created_at:z expires_at:z revoked_at:z?', 'token_digest', [
    foreign('wechat_sessions_identity_fk', 'app_id,open_id', 'wechat_identities', 'app_id,open_id'),
  ], [index('wechat_sessions_identity_idx', 'app_id,open_id'), index('wechat_sessions_expiry_idx', 'expires_at')]),
  table('card_app', 'catalog_terms', 'merchant_id:t kind:t id:t name:t name_key:t*', 'merchant_id,kind,id', [
    unique('catalog_terms_name_key_unique', 'merchant_id,kind,name_key'),
    enumeration('catalog_terms_kind_check', 'kind', ['category','tag']),
    foreign('catalog_terms_merchant_fk', 'merchant_id', 'merchants', 'id'),
  ]),
  table('card_app', 'catalog_products', 'id:t merchant_id:t name:t sku:t description:t category_id:t? category_kind:t:\'category\' media_ids:j tag_ids:j archived:b:false created_at:z', 'id', [
    unique('catalog_products_merchant_id_unique', 'merchant_id,id'),
    check('catalog_products_category_kind_check', "category_kind = 'category'", 'category_kind'),
    list('catalog_products_media_ids_check', 'media_ids'), list('catalog_products_tag_ids_check', 'tag_ids'),
    foreign('catalog_products_merchant_fk', 'merchant_id', 'merchants', 'id'),
    foreign('catalog_products_category_fk', 'merchant_id,category_kind,category_id', 'catalog_terms', 'merchant_id,kind,id'),
  ], [index('catalog_products_listing_idx', 'merchant_id,archived,created_at DESC,id DESC'),
    index('catalog_products_tag_ids_idx', 'tag_ids', { method: 'gin', operatorClass: 'jsonb_path_ops' })]),
  table('card_app', 'merchant_media', 'id:t merchant_id:t kind:t content_type:t bytes:l source_id:t? objects:j', 'id', [
    unique('merchant_media_merchant_id_unique', 'merchant_id,id'), enumeration('merchant_media_kind_check', 'kind', ['image','video']),
    check('merchant_media_bytes_check', 'bytes > 0', 'bytes'), object('merchant_media', 'objects'),
    check('merchant_media_main_check', "(jsonb_typeof(objects->'main') = 'object') IS TRUE", 'objects'),
    check('merchant_media_poster_check', "NOT (objects ? 'poster') OR (jsonb_typeof(objects->'poster') = 'object') IS TRUE", 'objects'),
    foreign('merchant_media_merchant_fk', 'merchant_id', 'merchants', 'id'),
    foreign('merchant_media_source_fk', 'merchant_id,source_id', 'merchant_media', 'merchant_id,id'),
  ], [index('merchant_media_source_idx', 'merchant_id,source_id')]),
  table('card_app', 'card_templates', 'id:t merchant_id:t name:t selection:j version:l:0 updated_at:z', 'id', [
    unique('card_templates_merchant_id_unique', 'merchant_id,id'), object('card_templates', 'selection'),
    check('card_templates_version_check', 'version >= 0', 'version'),
    foreign('card_templates_merchant_fk', 'merchant_id', 'merchants', 'id'),
  ], [index('card_templates_listing_idx', 'merchant_id,updated_at DESC,id')]),
  table('card_app', 'card_publications', 'id:t merchant_id:t template_id:t fingerprint:t snapshot:j private_snapshot:j canonical_text:t canonical_fingerprint:t', 'id', [
    unique('card_publications_template_fingerprint_unique', 'template_id,fingerprint'),
    unique('card_publications_merchant_template_id_unique', 'merchant_id,template_id,id'),
    object('card_publications', 'snapshot'), object('card_publications', 'private_snapshot'),
    check('card_publications_contact_check', "(jsonb_typeof(private_snapshot->'contact') = 'object') IS TRUE", 'private_snapshot'),
    check('card_publications_questions_check', "(jsonb_typeof(private_snapshot->'questions') = 'array') IS TRUE", 'private_snapshot'),
    check('card_publications_card_name_check', "(jsonb_typeof(private_snapshot->'cardName') = 'string') IS TRUE", 'private_snapshot'),
    check('card_publications_canonical_content_check', "canonical_text::jsonb = jsonb_build_array(snapshot,private_snapshot->'contact',private_snapshot->'questions',private_snapshot->'cardName')", 'canonical_text,snapshot,private_snapshot'),
    check('card_publications_canonical_hash_check', "canonical_fingerprint = 'v2:' || encode(sha256(convert_to(canonical_text,'UTF8')),'hex')", 'canonical_fingerprint,canonical_text'),
    foreign('card_publications_template_fk', 'merchant_id,template_id', 'card_templates', 'merchant_id,id'),
  ], [index('card_publications_canonical_idx', 'template_id,canonical_fingerprint')]),
  table('card_app', 'shared_cards', 'card:t merchant_id:t template_id:t revision_id:t active:b:true created_at:z', 'card', [
    unique('shared_cards_merchant_template_card_unique', 'merchant_id,template_id,card'),
    foreign('shared_cards_template_fk', 'merchant_id,template_id', 'card_templates', 'merchant_id,id'),
    foreign('shared_cards_revision_fk', 'merchant_id,template_id,revision_id', 'card_publications', 'merchant_id,template_id,id'),
  ], [index('shared_cards_active_revision_idx', 'template_id,active,revision_id'),
    index('shared_cards_active_history_idx', 'template_id,revision_id,created_at,card', { predicate: 'active' })]),
  table('card_app', 'card_visitors', 'token_digest:t card:t expires_at:z revoked_at:z?', 'token_digest', [
    unique('card_visitors_digest_card_unique', 'token_digest,card'), foreign('card_visitors_card_fk', 'card', 'shared_cards', 'card'),
  ], [index('card_visitors_expiry_idx', 'expires_at')]),
  table('card_app', 'card_leads', 'id:t visitor_digest:t card:t revision_id:t merchant_id:t template_id:t submission_key:t answers:j question_snapshot:j submitted_at:z grant_expires_at:z?', 'id', [
    unique('card_leads_visitor_card_revision_unique', 'visitor_digest,card,revision_id'),
    object('card_leads', 'answers'), list('card_leads_question_snapshot_check', 'question_snapshot'),
    foreign('card_leads_visitor_fk', 'visitor_digest,card', 'card_visitors', 'token_digest,card'),
    foreign('card_leads_card_fk', 'merchant_id,template_id,card', 'shared_cards', 'merchant_id,template_id,card'),
    foreign('card_leads_revision_fk', 'merchant_id,template_id,revision_id', 'card_publications', 'merchant_id,template_id,id'),
  ], [index('card_leads_listing_idx', 'merchant_id,submitted_at DESC,id')]),
  table('card_app', 'notification_settings', 'merchant_id:t binding_id:t mode:t enabled:b rate_key:t? secret:y? settings:j', 'merchant_id', [
    unique('notification_settings_binding_unique', 'binding_id'), enumeration('notification_settings_mode_check', 'mode', ['simulated','wecom']),
    object('notification_settings', 'settings'), foreign('notification_settings_merchant_fk', 'merchant_id', 'merchants', 'id'),
  ]),
  table('card_app', 'notification_outbox', 'id:t merchant_id:t binding_id:t kind:t mode:t state:t attempts:i:0 available_at:z claim_deadline:z? last_attempt_at:z? claim_token:t? payload:j lead_id:t?', 'id', [
    unique('notification_outbox_lead_unique', 'lead_id'), enumeration('notification_outbox_kind_check', 'kind', ['lead','test']),
    enumeration('notification_outbox_mode_check', 'mode', ['simulated','wecom']),
    enumeration('notification_outbox_state_check', 'state', ['pending','sending','delivered','failed','unknown','cancelled']),
    check('notification_outbox_attempts_check', 'attempts >= 0', 'attempts'), object('notification_outbox', 'payload'),
    foreign('notification_outbox_merchant_fk', 'merchant_id', 'merchants', 'id'),
    foreign('notification_outbox_lead_fk', 'lead_id', 'card_leads', 'id'),
  ], [index('notification_outbox_ready_idx', 'state,available_at,id'), index('notification_outbox_binding_idx', 'binding_id,kind,state'),
    index('notification_outbox_merchant_idx', 'merchant_id,kind,state')]),
  table('card_app', 'notification_attempts', 'id:l# binding_id:t rate_key:t? attempted_at:z', 'id', [], [
    index('notification_attempts_binding_idx', 'binding_id,attempted_at'),
    index('notification_attempts_rate_idx', ['COALESCE(rate_key, binding_id)','attempted_at']),
  ]),
  table('card_app', 'admin_audit', 'id:l# action:t merchant_id:t occurred_at:z', 'id', [
    enumeration('admin_audit_action_check', 'action', ['merchant_created','invite_issued','merchant_disabled','merchant_reactivated']),
    foreign('admin_audit_merchant_fk', 'merchant_id', 'merchants', 'id'),
  ]),
  table('card_app', 'platform_media', 'id:t kind:t:\'image\' content_type:t bytes:l objects:j', 'id', [
    check('platform_media_kind_check', "kind = 'image'", 'kind'), check('platform_media_bytes_check', 'bytes > 0', 'bytes'),
    object('platform_media', 'objects'), check('platform_media_main_check', "(jsonb_typeof(objects->'main') = 'object') IS TRUE", 'objects'),
  ]),
  table('card_app', 'system_settings', 'id:s platform_contact:j? qr_asset_id:t? auth_kind:t', 'id', [
    check('system_settings_id_check', 'id = 1', 'id'),
    check('system_settings_contact_check', "platform_contact IS NULL OR jsonb_typeof(platform_contact) = 'object'", 'platform_contact'),
    check('system_settings_auth_kind_check', "auth_kind = 'wechat'", 'auth_kind'),
    foreign('system_settings_qr_fk', 'qr_asset_id', 'platform_media', 'id'),
  ]),
  table('card_app', 'operation_requests', 'scope:t operation:t request_id:t request_hash:t result:j created_at:z:now() expires_at:z', 'scope,operation,request_id', [
    check('operation_requests_hash_check', "request_hash ~ '^[0-9a-f]{64}$'", 'request_hash'), object('operation_requests', 'result'),
  ], [index('operation_requests_expiry_idx', 'expires_at')]),
  table('card_admin', 'admin_credentials', 'id:s username:t password_verifier:t credential_source:t credential_epoch:t session_policy:j', 'id', [
    check('admin_credentials_id_check', 'id = 1', 'id'), enumeration('admin_credentials_source_check', 'credential_source', ['password','hash']),
    list('admin_credentials_policy_check', 'session_policy'),
  ]),
  table('card_admin', 'admin_sessions', 'token_digest:t credential_epoch:t created_at:z expires_at:z', 'token_digest', [], [
    index('admin_sessions_expiry_idx', 'expires_at'),
  ]),
  table('card_meta', 'schema_migrations', 'version:t name:t applied_at:z:now() schema_contract_version:i application_table_count:i', 'version', [
    check('schema_migrations_version_check', "version ~ '^[0-9]{14}$'", 'version'),
    check('schema_migrations_name_check', "name ~ '^[a-z_]+$'", 'name'),
    check('schema_migrations_contract_check', 'schema_contract_version = 1', 'schema_contract_version'),
    check('schema_migrations_table_count_check', 'application_table_count = 21', 'application_table_count'),
  ]),
];
tables.find(t => t.name === 'catalog_terms').columns.find(c => c.name === 'name_key').default
  = "translate(name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')";
export const FOUNDATION_TABLE_CONTRACT = freeze(tables);
export const FOUNDATION_APPLICATION_TABLES = freeze(tables.filter(t => t.schema !== 'card_meta').map(t => `${t.schema}.${t.name}`).sort());

// Explicit table names make this safe for queryPgDatabase's SELECT-only surface.
export const FOUNDATION_COUNTS_SQL = FOUNDATION_APPLICATION_TABLES.map(name =>
  `SELECT '${name}'::text AS table_name, count(*)::text AS row_count FROM ${name}`).join('\nUNION ALL\n') + '\nORDER BY table_name;';
export const FOUNDATION_LEDGER_SQL = 'SELECT version, name, applied_at::text, schema_contract_version, application_table_count FROM card_meta.schema_migrations ORDER BY version;';

const acl = entries => entries.filter(e => e.grantee !== '<owner>').map(e => ({ ...e }))
  .sort((a, b) => `${a.grantee}:${a.privilege}`.localeCompare(`${b.grantee}:${b.privilege}`, 'en'));
const tokens = value => (value?.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|::|->|\|\||>=|<=|<>|[a-zA-Z_][a-zA-Z_0-9]*|[0-9]+(?:\.[0-9]+)?|[^\s]/g) ?? [])
  .map(token => token.startsWith("'") || token.startsWith('"') ? token : token.toLowerCase());
const normalizedTokens = value => tokens(value).join(' ');
// Parse the limited expression grammar used by this contract. This erases only
// redundant grouping and implicit text/name literal casts, retaining precedence,
// function arguments, JSON casts and string bytes. Unknown syntax stays exact.
export function normalizeCatalogExpression(value) {
  if (value === null || value === undefined) return null;
  const source = tokens(value);
  let at = 0;
  const consume = wanted => { if (source[at++] !== wanted) throw new Error('syntax'); };
  const precedence = { or: 1, and: 2, is: 3, '=': 4, '>': 4, '>=': 4, '<': 4, '<=': 4, '<>': 4, '~': 4, '?': 4, '||': 5, '->': 6 };
  function expression(minimum = 0) {
    let left;
    const first = source[at++];
    if (first === '(') { left = expression(); consume(')'); }
    else if (first === 'not') left = ['not', expression(3)];
    else if (first === undefined) throw new Error('syntax');
    else if (source[at] === '(') {
      at++;
      const args = [];
      if (source[at] !== ')') {
        do { args.push(expression()); if (source[at] !== ',') break; at++; } while (true);
      }
      consume(')'); left = ['call', first, args];
    } else if (first === 'array' && source[at] === '[') {
      at++;
      const items = [];
      if (source[at] !== ']') {
        do { items.push(expression()); if (source[at] !== ',') break; at++; } while (true);
      }
      consume(']'); left = ['array', items];
    } else left = ['atom', first];
    while (at < source.length) {
      if (source[at] === '::') {
        at++;
        const type = source[at++];
        if (!(left[0] === 'atom' && left[1].startsWith("'") && ['text','name'].includes(type))) left = ['cast', left, type];
        continue;
      }
      const operator = source[at];
      const priority = precedence[operator];
      if (priority === undefined || priority < minimum) break;
      at++;
      const suffix = operator === 'is' && source[at] === 'not' ? (at++, 'is not') : operator;
      left = ['binary', suffix, left, expression(priority + 1)];
    }
    return left;
  }
  try {
    const tree = expression();
    if (at !== source.length) throw new Error('syntax');
    return JSON.stringify(tree);
  } catch {
    return normalizedTokens(value);
  }
}

// Owner privileges differ between PG versions (e.g. MAINTAIN); NOT NULL is
// represented in pg_constraint only on PG18+. attnotnull is authoritative on all.
export function normalizeFoundationCatalog(catalog) {
  const result = structuredClone(catalog);
  result.schemas.forEach(s => { s.acl = acl(s.acl); });
  result.tables.forEach(t => {
    t.acl = acl(t.acl);
    t.columns.forEach(c => { c.default = normalizeCatalogExpression(c.default); });
    t.constraints = t.constraints.filter(c => c.type !== 'n').map(({ definition, ...c }) => ({
      ...c, expression: normalizeCatalogExpression(c.expression),
    }));
    t.indexes.forEach(i => {
      delete i.definition;
      i.predicate = normalizeCatalogExpression(i.predicate);
      i.keys.forEach(k => { k.expression = normalizeCatalogExpression(k.expression); });
    });
  });
  result.sequences.forEach(s => { s.acl = acl(s.acl); });
  result.functions.forEach(f => { f.acl = acl(f.acl); f.definition = normalizedTokens(f.definition); });
  result.defaultAcl.forEach(d => { d.acl = acl(d.acl); });
  return result;
}

const applicationAcl = ['DELETE','INSERT','SELECT','UPDATE'].map(privilege => ({ grantee: 'service_role', privilege, grantable: false }));
const executeAcl = [{ grantee: 'service_role', privilege: 'EXECUTE', grantable: false }];
const usageAcl = [{ grantee: 'service_role', privilege: 'USAGE', grantable: false }];
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const select = (value, keys) => Object.fromEntries(keys.map(k => [k, value[k]]));

// Returns every mismatch, keeping validation reusable for saved offline/cloud JSON.
// It has no filesystem, private-config, network or database side effects.
export function validateFoundationCatalog(raw) {
  const failures = [];
  const expect = (condition, location) => { if (!condition) failures.push(location); };
  const c = normalizeFoundationCatalog(raw);
  expect(equal(c.schemas.map(s => s.name), ['card_admin','card_app','card_meta']), 'schemas.exactNames');
  c.schemas.forEach(s => expect(equal(s.acl, s.name === 'card_meta' ? [] : usageAcl), `${s.name}.acl`));
  expect(equal(c.tables.map(t => `${t.schema}.${t.name}`).sort(), tables.map(t => `${t.schema}.${t.name}`).sort()), 'tables.exactNames');
  const expectedRelations = [];
  for (const expected of tables) {
    const name = `${expected.schema}.${expected.name}`;
    const actual = c.tables.find(t => `${t.schema}.${t.name}` === name);
    if (!actual) continue;
    expectedRelations.push({ schema: expected.schema, name: expected.name, kind: 'r' });
    expect(actual.kind === 'r' && actual.persistence === 'p' && actual.replicaIdentity === 'd', `${name}.relation`);
    expect(actual.rls && !actual.forceRls && actual.policies.length === 0 && actual.triggers.length === 0, `${name}.rls/policies/triggers`);
    const expectedColumns = expected.columns.map(c => ({ ...c, default: normalizeCatalogExpression(c.default) }));
    expect(equal(actual.columns, expectedColumns), `${name}.columns`);
    expect(equal(actual.acl, expected.schema === 'card_meta' ? [] : applicationAcl), `${name}.acl`);
    const constraintNames = expected.constraints.map(k => k.name).sort();
    expect(equal(actual.constraints.map(k => k.name).sort(), constraintNames), `${name}.constraints.exactNames`);
    for (const constraint of expected.constraints) {
      const found = actual.constraints.find(k => k.name === constraint.name);
      if (!found) continue;
      expect(found.type === constraint.type && found.validated && !found.deferrable && !found.initiallyDeferred,
        `${name}.${constraint.name}.flags`);
      expect(equal(found.columns, constraint.columns), `${name}.${constraint.name}.columns`);
      if (constraint.type === 'f') {
        expect(equal(select(found, ['referencedSchema','referencedTable','referencedColumns','updateAction','deleteAction','match']),
          select(constraint, ['referencedSchema','referencedTable','referencedColumns','updateAction','deleteAction','match'])), `${name}.${constraint.name}.reference`);
      } else {
        expect(found.referencedSchema === null && found.referencedTable === null && found.referencedColumns.length === 0,
          `${name}.${constraint.name}.noReference`);
      }
      expect(found.expression === normalizeCatalogExpression(constraint.expression), `${name}.${constraint.name}.expression`);
    }
    const expectedIndexes = [
      ...expected.constraints.filter(k => k.type === 'p' || k.type === 'u').map(k => index(k.name, k.columns.join(','), { unique: true, primary: k.type === 'p' })),
      ...expected.indexes,
    ];
    expect(equal(actual.indexes.map(i => i.name).sort(), expectedIndexes.map(i => i.name).sort()), `${name}.indexes.exactNames`);
    for (const specification of expectedIndexes) {
      expectedRelations.push({ schema: expected.schema, name: specification.name, kind: 'i' });
      const found = actual.indexes.find(i => i.name === specification.name);
      if (!found) continue;
      const method = specification.method ?? 'btree';
      expect(found.method === method && found.unique === Boolean(specification.unique) && found.primary === Boolean(specification.primary)
        && found.valid && found.ready && found.live && !found.exclusion && !found.nullsNotDistinct
        && found.keyCount === specification.keys.length && found.attributeCount === specification.keys.length,
      `${name}.${specification.name}.flags`);
      expect(found.predicate === normalizeCatalogExpression(specification.predicate), `${name}.${specification.name}.predicate`);
      const expectedKeys = specification.keys.map((k, i) => {
        const descending = / DESC$/.test(k);
        const expression = k.replace(/ DESC$/, '');
        const column = expected.columns.find(c => c.name === expression);
        const type = column?.type ?? 'text';
        return { position: i + 1, expression: normalizeCatalogExpression(expression), descending, nullsFirst: descending,
          collation: type === 'text' ? 'C' : null,
          operatorClass: specification.operatorClass ?? ({ text:'text_ops', bigint:'int8_ops', smallint:'int2_ops', integer:'int4_ops',
            boolean:'bool_ops', 'timestamp with time zone':'timestamptz_ops' })[type], operatorClassSchema: 'pg_catalog' };
      });
      expect(equal(found.keys, expectedKeys), `${name}.${specification.name}.keys`);
    }
  }
  const sequenceNames = ['admin_audit_id_seq','notification_attempts_id_seq'];
  expect(equal(c.sequences.map(s => s.name), sequenceNames), 'sequences.exactNames');
  for (const s of c.sequences) {
    expectedRelations.push({ schema: 'card_app', name: s.name, kind: 'S' });
    expect(s.schema === 'card_app' && s.type === 'bigint' && s.start === '1' && s.increment === '1' && s.minimum === '1'
      && s.maximum === '9223372036854775807' && s.cache === '1' && !s.cycle
      && s.ownedTable === s.name.replace('_id_seq','') && s.ownedColumn === 'id' && s.dependencyType === 'i'
      && equal(s.acl, usageAcl), `sequences.${s.name}`);
  }
  const relationKey = r => `${r.schema}.${r.name}:${r.kind}`;
  expect(equal(c.relations.map(relationKey).sort(), expectedRelations.map(relationKey).sort()), 'relations.exactInventory');
  expect(equal(c.functions.map(f => `${f.schema}.${f.name}(${f.arguments})`), [
    'card_app.assert_service_role()', 'card_app.raise_business_error(p_code text, p_message_key text)',
  ]), 'functions.exactSignatures');
  for (const f of c.functions) {
    expect(f.result === 'void' && f.kind === 'f' && !f.securityDefiner && f.language === 'plpgsql'
      && equal(f.config, ['search_path=pg_catalog, pg_temp']) && f.volatility === 'v' && !f.strict && f.parallel === 'u'
      && equal(f.acl, executeAcl), `functions.${f.name}.security`);
    expect(f.definition.includes("'CARD_ROLE_REQUIRED'") || f.name === 'raise_business_error', `functions.${f.name}.guard`);
    if (f.name === 'raise_business_error') expect(f.definition.includes('card_app . assert_service_role')
      && f.definition.includes("'CARD_ERROR_PROTOCOL_INVALID'") && f.definition.includes("'CARD_ERROR_V1:'"), 'functions.raise_business_error.protocol');
  }
  expect(c.defaultAcl.every(d => d.role === '<owner>' && ['r','S','f'].includes(d.objectType) && d.acl.length === 0), 'defaultAcl.noRuntimeGrants');
  return failures;
}
export const FOUNDATION_CATALOG_SQL = String.raw`-- One read-only catalog statement; use unchanged in PGlite and queryPgDatabase.
-- No information_schema, application row reads, helper invocation or mutation.
WITH owned_schemas AS (
  SELECT oid, nspname, nspowner, nspacl
  FROM pg_catalog.pg_namespace
  WHERE nspname IN ('card_app', 'card_admin', 'card_meta')
), owned_tables AS (
  SELECT c.*, n.nspname FROM pg_catalog.pg_class c
  JOIN owned_schemas n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p')
)
SELECT pg_catalog.jsonb_build_object(
  'schemas', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'name', n.nspname,
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = n.nspowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = n.nspowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) x), '[]'::jsonb)
  ) ORDER BY n.nspname) FROM owned_schemas n), '[]'::jsonb),
  'relations', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'name', c.relname, 'kind', c.relkind
  ) ORDER BY n.nspname, c.relname)
    FROM pg_catalog.pg_class c JOIN owned_schemas n ON n.oid = c.relnamespace), '[]'::jsonb),
  'tables', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', t.nspname, 'name', t.relname, 'kind', t.relkind,
    'rls', t.relrowsecurity, 'forceRls', t.relforcerowsecurity,
    'persistence', t.relpersistence, 'replicaIdentity', t.relreplident,
    'columns', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'position', a.attnum, 'name', a.attname, 'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
      'notNull', a.attnotnull, 'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid),
      'generated', a.attgenerated, 'identity', a.attidentity,
      'collation', CASE WHEN a.attcollation = 0 THEN NULL ELSE co.collname END
    ) ORDER BY a.attnum)
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      LEFT JOIN pg_catalog.pg_collation co ON co.oid = a.attcollation
      WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped), '[]'::jsonb),
    'constraints', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', k.conname, 'type', k.contype, 'validated', k.convalidated,
      'deferrable', k.condeferrable, 'initiallyDeferred', k.condeferred,
      'columns', COALESCE((SELECT pg_catalog.jsonb_agg(a.attname ORDER BY v.ord)
        FROM pg_catalog.unnest(k.conkey) WITH ORDINALITY v(num, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = v.num), '[]'::jsonb),
      'referencedSchema', rn.nspname, 'referencedTable', rc.relname,
      'referencedColumns', COALESCE((SELECT pg_catalog.jsonb_agg(a.attname ORDER BY v.ord)
        FROM pg_catalog.unnest(k.confkey) WITH ORDINALITY v(num, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = v.num), '[]'::jsonb),
      'updateAction', k.confupdtype, 'deleteAction', k.confdeltype, 'match', k.confmatchtype,
      'expression', CASE WHEN k.contype = 'c' THEN pg_catalog.pg_get_expr(k.conbin, k.conrelid) ELSE NULL END,
      'definition', pg_catalog.pg_get_constraintdef(k.oid, true)
    ) ORDER BY k.conname)
      FROM pg_catalog.pg_constraint k
      LEFT JOIN pg_catalog.pg_class rc ON rc.oid = k.confrelid
      LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
      WHERE k.conrelid = t.oid), '[]'::jsonb),
    'indexes', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', ic.relname, 'method', am.amname, 'unique', i.indisunique, 'primary', i.indisprimary,
      'valid', i.indisvalid, 'ready', i.indisready, 'live', i.indislive,
      'exclusion', i.indisexclusion, 'keyCount', i.indnkeyatts, 'attributeCount', i.indnatts,
      'nullsNotDistinct', i.indnullsnotdistinct,
      'predicate', pg_catalog.pg_get_expr(i.indpred, i.indrelid),
      'definition', pg_catalog.pg_get_indexdef(i.indexrelid),
      'keys', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'position', v.pos, 'expression', pg_catalog.pg_get_indexdef(i.indexrelid, v.pos, true),
        'descending', (i.indoption[v.pos - 1]::integer & 1) = 1,
        'nullsFirst', (i.indoption[v.pos - 1]::integer & 2) = 2,
        'collation', co.collname, 'operatorClass', opc.opcname,
        'operatorClassSchema', opn.nspname
      ) ORDER BY v.pos)
        FROM pg_catalog.generate_series(1, i.indnkeyatts) v(pos)
        LEFT JOIN pg_catalog.pg_collation co ON co.oid = i.indcollation[v.pos - 1]
        JOIN pg_catalog.pg_opclass opc ON opc.oid = i.indclass[v.pos - 1]
        JOIN pg_catalog.pg_namespace opn ON opn.oid = opc.opcnamespace), '[]'::jsonb)
    ) ORDER BY ic.relname)
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
      JOIN pg_catalog.pg_am am ON am.oid = ic.relam
      WHERE i.indrelid = t.oid), '[]'::jsonb),
    'policies', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', p.polname, 'command', p.polcmd, 'permissive', p.polpermissive,
      'using', pg_catalog.pg_get_expr(p.polqual, p.polrelid),
      'withCheck', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    ) ORDER BY p.polname) FROM pg_catalog.pg_policy p WHERE p.polrelid = t.oid), '[]'::jsonb),
    'triggers', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', tr.tgname, 'enabled', tr.tgenabled, 'definition', pg_catalog.pg_get_triggerdef(tr.oid)
    ) ORDER BY tr.tgname) FROM pg_catalog.pg_trigger tr WHERE tr.tgrelid = t.oid AND NOT tr.tgisinternal), '[]'::jsonb),
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = t.relowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = t.relowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(t.relacl, pg_catalog.acldefault('r', t.relowner))) x), '[]'::jsonb)
  ) ORDER BY t.nspname, t.relname) FROM owned_tables t), '[]'::jsonb),
  'sequences', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'name', c.relname,
    'type', pg_catalog.format_type(s.seqtypid, NULL), 'start', s.seqstart::text,
    'increment', s.seqincrement::text, 'minimum', s.seqmin::text, 'maximum', s.seqmax::text,
    'cache', s.seqcache::text, 'cycle', s.seqcycle,
    'ownedTable', tc.relname, 'ownedColumn', a.attname, 'dependencyType', d.deptype,
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = c.relowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = c.relowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('s', c.relowner))) x), '[]'::jsonb)
  ) ORDER BY n.nspname, c.relname)
    FROM pg_catalog.pg_class c JOIN owned_schemas n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_sequence s ON s.seqrelid = c.oid
    LEFT JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i')
    LEFT JOIN pg_catalog.pg_class tc ON tc.oid = d.refobjid
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
    WHERE c.relkind = 'S'), '[]'::jsonb),
  'functions', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'name', p.proname, 'arguments', pg_catalog.pg_get_function_identity_arguments(p.oid),
    'result', pg_catalog.pg_get_function_result(p.oid), 'kind', p.prokind,
    'securityDefiner', p.prosecdef, 'config', p.proconfig, 'language', l.lanname,
    'volatility', p.provolatile, 'strict', p.proisstrict, 'parallel', p.proparallel,
    'definition', pg_catalog.pg_get_functiondef(p.oid),
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = p.proowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = p.proowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) x), '[]'::jsonb)
  ) ORDER BY n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid))
    FROM pg_catalog.pg_proc p JOIN owned_schemas n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang), '[]'::jsonb),
  'defaultAcl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'role', CASE WHEN d.defaclrole = n.nspowner THEN '<owner>' ELSE pg_catalog.pg_get_userbyid(d.defaclrole) END,
    'objectType', d.defaclobjtype,
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = d.defaclrole THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = d.defaclrole DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(d.defaclacl) x), '[]'::jsonb)
  ) ORDER BY n.nspname, d.defaclobjtype, d.defaclrole)
    FROM pg_catalog.pg_default_acl d JOIN owned_schemas n ON n.oid = d.defaclnamespace), '[]'::jsonb)
) AS catalog;
`;
