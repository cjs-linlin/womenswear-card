import { createHash } from 'node:crypto';
import { normalizeFoundationCatalog } from './schema-contract.mjs';

export const ENGAGEMENT_VERSION = '20261130123000';
export const ENGAGEMENT_NAME = 'card_engagement';
const writes = new Set(['visitor_create', 'contact_submit', 'notification_save', 'notification_enqueue', 'notification_claim', 'notification_finish']);
export const ENGAGEMENT_RPC_CONTRACT = Object.freeze([
  'visitor_create', 'contact_get', 'contact_prepare', 'contact_submit', 'contact_qr_ref', 'notification_get',
  'notification_save', 'notification_enqueue', 'notification_claim', 'notification_check', 'notification_finish',
].map(operation => Object.freeze({ schema: 'public', name: `card_engagement_v1_${operation}`, operation,
  arguments: `p_context jsonb, p_args jsonb${writes.has(operation) ? ', p_request jsonb' : ''}`,
  // These functions lock before checking live binding/visitor/version state.
  // VOLATILE gives each post-lock SQL statement a fresh READ COMMITTED snapshot.
  result: 'jsonb', write: writes.has(operation), volatility: 'v' })));
// Signatures independently declared from the frozen D1 design, not inferred by
// accepting the function names or privilege policy in a live database.
export const ENGAGEMENT_HELPER_CONTRACT = Object.freeze([
  ['valid', 'p_condition boolean', 'void'],
  ['shape', 'p_value jsonb, p_fields text[]', 'void'],
  ['text', 'p_value jsonb, p_max integer, p_nullable boolean', 'text'],
  ['owner_scope', 'p_context jsonb, p_merchant_id text, p_allow_service boolean', 'text'],
  ['visitor_input', 'p_visitor jsonb', 'void'],
  ['visitor', 'p_card text, p_visitor jsonb, p_now timestamp with time zone', 'text'],
  ['grant', 'p_card text, p_revision text, p_digest text, p_now timestamp with time zone', 'boolean'],
  ['projection', 'p_context jsonb, p_unlocked boolean', 'jsonb'],
  ['prepare', 'p_card text, p_visitor jsonb, p_revision jsonb, p_submission_key jsonb, p_now timestamp with time zone', 'jsonb'],
  ['answers', 'p_questions jsonb, p_answers jsonb', 'void'],
  ['settings', 'p_merchant_id text', 'jsonb'],
  ['enqueue', 'p_lead_id text, p_now timestamp with time zone', 'jsonb', true],
  ['recover', 'p_now timestamp with time zone', 'void', true],
  ['job', 'p_id text', 'jsonb'],
  ['task_scope', 'p_context jsonb, p_id text', 'text'],
  ['fence', 'p_args jsonb, p_now timestamp with time zone', 'boolean'],
].map(([name, args, result, write = false]) => Object.freeze({ schema: 'card_app', name: `engagement_v1_${name}`,
  arguments: args, result, write, volatility: write ? 'v' : 's' })));

// Replaced only when this unapplied migration is reviewed and compiled. The
// hashes are normalized pg_get_functiondef output, including exact SQL bodies.
export const ENGAGEMENT_DEFINITION_HASHES = Object.freeze({
  "card_app.engagement_v1_answers(p_questions jsonb, p_answers jsonb)": "f3ff46836ca709ec3e7629bf3813118735ee06873147f20695f3d0984c4927da",
  "card_app.engagement_v1_enqueue(p_lead_id text, p_now timestamp with time zone)": "8c01089414fc603d465b0b86ac86c39318e28c5e9ae07071396484cdc9cb296b",
  "card_app.engagement_v1_fence(p_args jsonb, p_now timestamp with time zone)": "8915a85df98cd955b423cb7c74384e664d4bab048ed8b72db5bb2872c215d474",
  "card_app.engagement_v1_grant(p_card text, p_revision text, p_digest text, p_now timestamp with time zone)": "9ed1a669062262fb128b9b6c665619ee8b5d71930ea9a475bf13d515feb7098e",
  "card_app.engagement_v1_job(p_id text)": "070649a8f2b8927ea112abf1193c575341d0763436f2a4f9bdb40230da0c9ab3",
  "card_app.engagement_v1_owner_scope(p_context jsonb, p_merchant_id text, p_allow_service boolean)": "49bfab7fa336de30a562bd503be6f5f02cc4bd806518cde3a5c4d75fecebff73",
  "card_app.engagement_v1_prepare(p_card text, p_visitor jsonb, p_revision jsonb, p_submission_key jsonb, p_now timestamp with time zone)": "b4f2803a8933f557e83e903a9c40ddcb409bbe570f2b5cb3c4e1f91c8c2ea05d",
  "card_app.engagement_v1_projection(p_context jsonb, p_unlocked boolean)": "986a4733a516884eda5238b13e6fdd762c8692b6967e98d56f26fb6eadc30029",
  "card_app.engagement_v1_recover(p_now timestamp with time zone)": "a2e413e4f4b5393fde5829ab437d5a56cb42141095492c428a72918ec395a9b1",
  "card_app.engagement_v1_settings(p_merchant_id text)": "6c484b5f1111e92f6421cb51525964efa2238a50ae67c4ffada692754af1f01a",
  "card_app.engagement_v1_shape(p_value jsonb, p_fields text[])": "c5d701431a468f3684e0a09cd75e7c6940805cb36ea0bfcec3442b421d632fd1",
  "card_app.engagement_v1_task_scope(p_context jsonb, p_id text)": "e1693044032af7b8f5653e7948ae7efc27f6468ec92c5cad444ef7b22e4d78c4",
  "card_app.engagement_v1_text(p_value jsonb, p_max integer, p_nullable boolean)": "8c7d27863f680ba87f94dd866df9ecf8a266a4f159a2ed7276b81777019a0336",
  "card_app.engagement_v1_valid(p_condition boolean)": "27663b3a0db83ebcf96e124cf31c10e7a2130aa41b597e963bf46bccbd265e49",
  "card_app.engagement_v1_visitor(p_card text, p_visitor jsonb, p_now timestamp with time zone)": "e36270ca1fa8d530b66389e5da39aea97bf55f92a6133362bb26f482e43c4def",
  "card_app.engagement_v1_visitor_input(p_visitor jsonb)": "bdf200140eb66fb7e9d7c9aa1a20d017ac1e95d41ba031128042172e8e5f7da9",
  "public.card_engagement_v1_contact_get(p_context jsonb, p_args jsonb)": "a64cc1c889e11a43e2b8076b4e4796e3868c12780a17395656d10542c3970c59",
  "public.card_engagement_v1_contact_prepare(p_context jsonb, p_args jsonb)": "d4d3e350d3f4bd90f8e0dc24392141e088b6fb7b508a08b27b50a6fec46f0a28",
  "public.card_engagement_v1_contact_qr_ref(p_context jsonb, p_args jsonb)": "791656039f57a05e2567156ae1d1d877d056bda7480bd297ae55d82297ebdb25",
  "public.card_engagement_v1_contact_submit(p_context jsonb, p_args jsonb, p_request jsonb)": "75f6460a87c4740a9258e651695b8e9ff9e01b8c91895a56124de2de406e4fa2",
  "public.card_engagement_v1_notification_check(p_context jsonb, p_args jsonb)": "fe6312cbb817e39c35f4eb5538765d280cdf4dd43878132ed6362da4e7b7a82f",
  "public.card_engagement_v1_notification_claim(p_context jsonb, p_args jsonb, p_request jsonb)": "b84bc81e33c9764bb4ea6edeee99d8ba3dc2d7be26c4f43d5ed3cd107bf16fcc",
  "public.card_engagement_v1_notification_enqueue(p_context jsonb, p_args jsonb, p_request jsonb)": "9f70d9c51d1942cfb0b935f66c3861b281e1750a3787fd79800b80febef3487e",
  "public.card_engagement_v1_notification_finish(p_context jsonb, p_args jsonb, p_request jsonb)": "d979eb5d7684f12ed7568fc53afd1eb43059a68b596c8028f90eec278788bfa7",
  "public.card_engagement_v1_notification_get(p_context jsonb, p_args jsonb)": "67fa6b15d578faafab97efb47de4175dd097bf4192377f32e538dc1e3990da43",
  "public.card_engagement_v1_notification_save(p_context jsonb, p_args jsonb, p_request jsonb)": "51039a36a4b0aca7b0f0e2ea86859c25491bd83b01edde3e2f7d37d8c1a70349",
  "public.card_engagement_v1_visitor_create(p_context jsonb, p_args jsonb, p_request jsonb)": "4755b74c4baeed4714c2e94e928a19f7da4ce4a816400fd2ba7d5f9f086a6257"
});
const signature = value => `${value.schema}.${value.name}(${value.arguments})`;
const normalize = value => normalizeFoundationCatalog({ schemas: [], tables: [], sequences: [], defaultAcl: [], functions: [{ ...value, acl: value.acl ?? [] }] }).functions[0];
export function validateEngagementCatalog(raw) {
  const failures = [];
  const rows = Array.isArray(raw) ? raw : raw?.engagementFunctions;
  if (!Array.isArray(rows)) return ['engagement.catalog.shape'];
  const expected = [...ENGAGEMENT_HELPER_CONTRACT, ...ENGAGEMENT_RPC_CONTRACT];
  const actual = rows.filter(value => value.schema === 'card_app' && value.name.startsWith('engagement_v1_')
    || value.schema === 'public' && value.name.startsWith('card_engagement_v1_'));
  if (JSON.stringify(actual.map(signature).sort()) !== JSON.stringify(expected.map(signature).sort())) failures.push('engagement.exactSignatures');
  for (const item of expected) {
    const row = actual.find(value => signature(value) === signature(item));
    if (!row) continue;
    const value = normalize(row), key = signature(item);
    if (value.result !== item.result || value.kind !== 'f' || value.language !== 'plpgsql' || value.securityDefiner || value.strict
      || value.parallel !== 'u' || value.volatility !== item.volatility || JSON.stringify(value.config) !== JSON.stringify(['search_path=pg_catalog, pg_temp'])) failures.push(`${key}.security`);
    if (value.acl.length !== 1 || Object.keys(value.acl[0]).length !== 3 || value.acl[0].grantee !== 'service_role'
      || value.acl[0].privilege !== 'EXECUTE' || value.acl[0].grantable !== false) failures.push(`${key}.acl`);
    if (!/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(row.definition)) failures.push(`${key}.guardFirst`);
    if (item.write && !/BEGIN\s+PERFORM card_app\.assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);/.test(row.definition)) failures.push(`${key}.lockFirst`);
    if (item.schema === 'public' && !/pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context\(p_context\);/.test(row.definition)) failures.push(`${key}.freshAfterLock`);
    if (createHash('sha256').update(value.definition, 'utf8').digest('hex') !== ENGAGEMENT_DEFINITION_HASHES[key]) failures.push(`${key}.definition`);
  }
  return failures;
}
