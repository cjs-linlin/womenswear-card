import { createHash } from 'node:crypto';
import { normalizeFoundationCatalog } from './schema-contract.mjs';
import { canonicalJson } from '../domain/cards.mjs';

export const CARD_VERSION = '20261130122000';
export const CARD_NAME = 'card_cards';
// Explicit signatures and hashes are frozen from actual PostgreSQL execution;
// the combined business contract separately verifies all older domains/tables.
const specifications = Object.freeze([
  {
    "schema": "card_app",
    "name": "cards_v1_check",
    "arguments": "p_condition boolean",
    "result": "void",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_owner",
    "arguments": "p_context jsonb, p_merchant_id text",
    "result": "void",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_template",
    "arguments": "p_template jsonb, p_draft boolean",
    "result": "void",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_mask",
    "arguments": "p_phone text",
    "result": "text",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_public_media",
    "arguments": "p_ids jsonb, p_private_qr text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_resolve",
    "arguments": "p_template jsonb, p_source jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_snapshot",
    "arguments": "p_merchant_id text, p_template jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_current",
    "arguments": "p_card text, p_expected_revision text, p_mismatch text",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_inputs",
    "arguments": "p_merchant_id text, p_id text, p_template jsonb, p_version bigint, p_sent_count bigint",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_detail",
    "arguments": "p_input jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_owner_inputs",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_template_save",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_template_refresh",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "card_app",
    "name": "cards_v1_revision",
    "arguments": "p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb",
    "result": "text",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_publish",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_sync",
    "arguments": "p_context jsonb, p_args jsonb, p_request jsonb",
    "result": "jsonb",
    "write": true,
    "volatility": "v"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_public_view",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_media_ref",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  },
  {
    "schema": "public",
    "name": "card_cards_v1_lead_context",
    "arguments": "p_context jsonb, p_args jsonb",
    "result": "jsonb",
    "write": false,
    "volatility": "s"
  }
]); // CARD_SIGNATURES
export const CARD_RPC_CONTRACT = Object.freeze(specifications.filter(f => f.schema === 'public').map(f => Object.freeze({ ...f, operation: f.name.slice('card_cards_v1_'.length) })));
export const CARD_HELPER_CONTRACT = Object.freeze(specifications.filter(f => f.schema === 'card_app').map(Object.freeze));
export const CARD_DEFINITION_HASHES = Object.freeze({
  "card_app.cards_v1_check(p_condition boolean)": "3cce3af883905c73379d4672f049a00a18151c5747f2b9aed9182c53bb7e4558",
  "card_app.cards_v1_current(p_card text, p_expected_revision text, p_mismatch text)": "c893c8c2915cb90c289b9f13a0cac3fcccc6305f814ffaa5593ab7a4e201c4c5",
  "card_app.cards_v1_detail(p_input jsonb)": "6a1377b555208d669f2d2ae690060adeae0cd65690feead499a91cc75c6c1e8f",
  "card_app.cards_v1_inputs(p_merchant_id text, p_id text, p_template jsonb, p_version bigint, p_sent_count bigint)": "946396f3b96ab17397e9a2ecf7db4a1cd8bb93785be9445e39b53aacbcaff8dd",
  "card_app.cards_v1_mask(p_phone text)": "97b12e742d858f06f419d0ea6ca4dc765e113fefade41b360e1ecb359d24c05b",
  "card_app.cards_v1_owner(p_context jsonb, p_merchant_id text)": "7a3086df850dd0281c31cd3c19770d23118cd7638c2cb825a67efa13cf0c9e65",
  "card_app.cards_v1_public_media(p_ids jsonb, p_private_qr text)": "f27bca78c6dc39ed4104b5aad70023e71c379f200aff499494672e86ec8a54d6",
  "card_app.cards_v1_resolve(p_template jsonb, p_source jsonb)": "19d436dd122d2168a46e00dd3e0789c8b1069e3346fbdb853941ab2382952e22",
  "card_app.cards_v1_revision(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_expected jsonb)": "c2b80db7538505be73985c696bad05ef5e0e404579d093fc3456b4cc77fe9437",
  "card_app.cards_v1_snapshot(p_merchant_id text, p_template jsonb)": "3c23f145dbf3541e86e2efd857ae25c2a4a328e74000243c654d385ecca0b644",
  "card_app.cards_v1_template(p_template jsonb, p_draft boolean)": "ce03fa4e53700b146821197f57ca0e1cf031359a73d6630e6f23e23cc17ae8eb",
  "public.card_cards_v1_lead_context(p_context jsonb, p_args jsonb)": "8ab0b686a2816e756318f3e2c96b3cedf70ad682be4adeb4081837cf8ab234da",
  "public.card_cards_v1_media_ref(p_context jsonb, p_args jsonb)": "e72c5014b68d536a71b1d7a88a253ddf4710c22910c219eea2e459046c54041e",
  "public.card_cards_v1_owner_inputs(p_context jsonb, p_args jsonb)": "5867c485711b6adea299b00d964bf78abba7f7ce59a949783cf4c4e7a6392c3a",
  "public.card_cards_v1_public_view(p_context jsonb, p_args jsonb)": "dbf65cbe0ac235e2e5d15d148f4f174b04f0483cce310ef559672b83067e9a85",
  "public.card_cards_v1_publish(p_context jsonb, p_args jsonb, p_request jsonb)": "7db84eb213d24e49ef53a21ddd09aecdb2f33fd0b810c9e1e42d40093483aebb",
  "public.card_cards_v1_sync(p_context jsonb, p_args jsonb, p_request jsonb)": "755b874528f5062a1ac7ead038d634876c6d42403c75dd83ae819431dd6a3852",
  "public.card_cards_v1_template_refresh(p_context jsonb, p_args jsonb, p_request jsonb)": "1085902418f8a87c54edcbff0690307c4a0dfc72d20ce9921d0e79ccc8cc6315",
  "public.card_cards_v1_template_save(p_context jsonb, p_args jsonb, p_request jsonb)": "d83be6e62425980af4fbce19b86f47e6b5f352b6ec53ad264f94db32f59439af"
}); // CARD_HASHES

const signature = f => `${f.schema}.${f.name}(${f.arguments})`;
const sorted = values => [...values].sort();
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const normalizeFunction = f => normalizeFoundationCatalog({ schemas: [], tables: [], sequences: [], defaultAcl: [], functions: [f] }).functions[0];

export function validateCardCatalog(raw) {
  if (!raw || !Array.isArray(raw.functions) || !Array.isArray(raw.cardPublicFunctions)) return ['card.catalog.shape'];
  const helpers = raw.functions.filter(f => f.schema === 'card_app' && f.name.startsWith('cards_v1_'));
  const failures = [];
  const expect = (v, where) => { if (!v) failures.push(where); };
  expect(same(sorted(helpers.map(signature)), sorted(CARD_HELPER_CONTRACT.map(signature))), 'card.helpers.exactSignatures');
  expect(same(sorted(raw.cardPublicFunctions.map(signature)), sorted(CARD_RPC_CONTRACT.map(signature))), 'card.public.exactSignatures');
  for (const expected of [...CARD_HELPER_CONTRACT, ...CARD_RPC_CONTRACT]) {
    const name = signature(expected);
    const f = (expected.schema === 'public' ? raw.cardPublicFunctions : helpers).find(f => signature(f) === name);
    if (!f) continue;
    const normalized = normalizeFunction(f);
    expect(normalized.result === expected.result && normalized.kind === 'f' && normalized.language === 'plpgsql'
      && !normalized.securityDefiner && !normalized.strict && normalized.parallel === 'u'
      && normalized.volatility === expected.volatility && same(normalized.config, ['search_path=pg_catalog, pg_temp']), `${name}.security`);
    expect(same(normalized.acl, [{ grantee: 'service_role', privilege: 'EXECUTE', grantable: false }]), `${name}.acl`);
    expect(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);/.test(f.definition), `${name}.guardFirst`);
    if (expected.write) expect(/BEGIN\s+PERFORM card_app\.assert_service_role\(\);\s+PERFORM pg_catalog\.pg_advisory_xact_lock\(8042026113001::bigint\);/.test(f.definition), `${name}.lockFirst`);
    if (expected.write && expected.schema === 'public') expect(/pg_advisory_xact_lock\(8042026113001::bigint\);\s+p_context:=card_app\.identity_v1_fresh_context\(p_context\);/.test(f.definition), `${name}.freshAfterLock`);
    expect(createHash('sha256').update(normalized.definition, 'utf8').digest('hex') === CARD_DEFINITION_HASHES[name], `${name}.definition`);
  }
  return failures;
}

export const CARD_CATALOG_SQL = String.raw`WITH functions AS (
  SELECT pg_catalog.jsonb_build_object('schema',n.nspname,'name',p.proname,'arguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
    'result',pg_catalog.pg_get_function_result(p.oid),'kind',p.prokind,'securityDefiner',p.prosecdef,
    'config',p.proconfig,'language',l.lanname,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,
    'definition',pg_catalog.pg_get_functiondef(p.oid),
    'acl',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) x),'[]'::jsonb)) AS f,n.nspname AS schema
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace JOIN pg_catalog.pg_language l ON l.oid=p.prolang
  WHERE (n.nspname='card_app' AND p.proname ~ '^cards_v1_') OR (n.nspname='public' AND p.proname ~ '^card_cards_v1_'))
SELECT pg_catalog.jsonb_build_object('functions',COALESCE(pg_catalog.jsonb_agg(f ORDER BY f->>'name') FILTER(WHERE schema='card_app'),'[]'::jsonb),
  'cardPublicFunctions',COALESCE(pg_catalog.jsonb_agg(f ORDER BY f->>'name') FILTER(WHERE schema='public'),'[]'::jsonb)) AS catalog FROM functions;`;
