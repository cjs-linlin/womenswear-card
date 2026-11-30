// Prepare only bounded, synthetic read/proof SQL. This module performs no I/O
// against a database and never reads credentials. Cloud execution is explicit.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { identityCleanupSql } from './cloudbase-pg-identity.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(root, '.tmp/step8b4-identity-20261130');
const quote = value => `'${value.replaceAll("'", "''")}'`;
const array = entries => `ARRAY[${entries.map(quote).join(',')}]::text[]`;

export function prepareIdentityProof(manifest) {
  if (!/^b4_[a-f0-9]{18}$/.test(manifest.prefix) || !manifest.raceWinner || !manifest.unusedInviteDigest
    || !manifest.uuids.every(id => /^[0-9a-f-]{36}$/.test(id))
    || !manifest.digests.every(id => /^[0-9a-f]{64}$/.test(id))) throw new Error('Invalid synthetic manifest.');
  const merchantId = randomUUID(), createRequestId = randomUUID(), redeemRequestId = randomUUID();
  manifest.uuids.push(merchantId, createRequestId, redeemRequestId);
  const proof = `-- Real B4 functions, late controlled exception, no temporary DB objects.
DO $identity_fixture_rollback$
DECLARE
  context_value jsonb; args_value jsonb; request_value jsonb; canonical_value text;
  result_value jsonb; now_value bigint; observed boolean; message_value text;
  owner_app text; owner_open text; owner_token text; invite_merchant text;
BEGIN
  PERFORM pg_catalog.set_config('request.jwt.claim.role','service_role',true);
  PERFORM pg_catalog.set_config('request.jwt.claims','{"role":"service_role"}',true);
  PERFORM card_app.assert_service_role();
  now_value := floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
  SELECT jsonb_build_object('actor',jsonb_build_object('kind','admin','tokenDigest',s.token_digest,'epoch',c.credential_epoch),'nowMs',now_value,'clockSampleMs',now_value)
    INTO context_value FROM card_admin.admin_credentials c JOIN card_admin.admin_sessions s ON s.credential_epoch=c.credential_epoch
    WHERE c.username=ANY(${array(manifest.adminUsernames)}) AND s.token_digest=ANY(${array(manifest.digests)})
      AND s.expires_at>clock_timestamp() ORDER BY s.created_at DESC LIMIT 1;
  IF context_value IS NULL THEN RAISE EXCEPTION 'CARD_FIXTURE_NO_VALID_ADMIN'; END IF;
  args_value := jsonb_build_object('id',${quote(merchantId)},'name',${quote(manifest.prefix + '_事务回滚')},'sceneType','personal','expireAtMs',NULL,'uiConfig',NULL);
  canonical_value := jsonb_build_object('v',1,'operation','card_identity_v1_merchant_create','actor',context_value->'actor','args',args_value,'issuedAtMs',now_value)::text;
  request_value := jsonb_build_object('requestId',${quote(createRequestId)},'issuedAtMs',now_value,'canonicalText',canonical_value,'requestHash',encode(sha256(convert_to(canonical_value,'UTF8')),'hex'));
  observed := false;
  BEGIN
    result_value := public.card_identity_v1_merchant_create(context_value,args_value,request_value);
    IF result_value->>'id'<>${quote(merchantId)}
      OR NOT EXISTS (SELECT 1 FROM card_app.merchants WHERE id=${quote(merchantId)})
      OR NOT EXISTS (SELECT 1 FROM card_app.admin_audit WHERE merchant_id=${quote(merchantId)} AND action='merchant_created')
      OR NOT EXISTS (SELECT 1 FROM card_app.operation_requests WHERE request_id=${quote(createRequestId)}) THEN
      RAISE EXCEPTION 'CARD_FIXTURE_DID_NOT_OBSERVE_CREATE_WRITES';
    END IF;
    observed := true;
    PERFORM card_app.raise_business_error('invalid_invite','invalid_or_expired');
  EXCEPTION WHEN SQLSTATE 'PT400' THEN
    GET STACKED DIAGNOSTICS message_value=MESSAGE_TEXT;
    IF NOT observed OR left(message_value,14)<>'CARD_ERROR_V1:'
      OR substring(message_value FROM 15)::jsonb<>jsonb_build_object('code','invalid_invite','messageKey','invalid_or_expired') THEN
      RAISE EXCEPTION 'CARD_FIXTURE_UNEXPECTED_CREATE_ERROR';
    END IF;
  END;
  IF EXISTS (SELECT 1 FROM card_app.merchants WHERE id=${quote(merchantId)})
    OR EXISTS (SELECT 1 FROM card_app.admin_audit WHERE merchant_id=${quote(merchantId)})
    OR EXISTS (SELECT 1 FROM card_app.operation_requests WHERE request_id=${quote(createRequestId)}) THEN
    RAISE EXCEPTION 'CARD_FIXTURE_CREATE_ROLLBACK_FAILED';
  END IF;

  SELECT s.app_id,s.open_id,s.token_digest INTO owner_app,owner_open,owner_token
    FROM card_app.wechat_sessions s JOIN card_app.wechat_identities i ON (i.app_id,i.open_id)=(s.app_id,s.open_id)
    WHERE s.app_id='wx1111111111111111' AND s.open_id LIKE ${quote(manifest.prefix + '_race_%')}
      AND s.token_digest=ANY(${array(manifest.digests)}) AND i.merchant_id IS NULL
      AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() ORDER BY s.open_id COLLATE "C" LIMIT 1;
  SELECT merchant_id INTO invite_merchant FROM card_app.activation_invites
    WHERE code_digest=${quote(manifest.unusedInviteDigest)} AND used_at IS NULL AND expires_at>clock_timestamp();
  IF owner_token IS NULL OR invite_merchant IS NULL THEN RAISE EXCEPTION 'CARD_FIXTURE_NO_ROLLBACK_CANDIDATE'; END IF;
  context_value := jsonb_build_object('actor',jsonb_build_object('kind','owner','appId',owner_app,'tokenDigest',owner_token),'nowMs',now_value,'clockSampleMs',now_value);
  args_value := jsonb_build_object('appId',owner_app,'tokenDigest',owner_token,'codeDigest',${quote(manifest.unusedInviteDigest)});
  canonical_value := jsonb_build_object('v',1,'operation','card_identity_v1_invite_redeem','actor',context_value->'actor','args',args_value,'issuedAtMs',now_value)::text;
  request_value := jsonb_build_object('requestId',${quote(redeemRequestId)},'issuedAtMs',now_value,'canonicalText',canonical_value,'requestHash',encode(sha256(convert_to(canonical_value,'UTF8')),'hex'));
  observed := false;
  BEGIN
    result_value := public.card_identity_v1_invite_redeem(context_value,args_value,request_value);
    IF result_value->>'merchantId'<>invite_merchant
      OR NOT EXISTS (SELECT 1 FROM card_app.wechat_identities WHERE app_id=owner_app AND open_id=owner_open AND merchant_id=invite_merchant)
      OR NOT EXISTS (SELECT 1 FROM card_app.activation_invites WHERE code_digest=${quote(manifest.unusedInviteDigest)} AND used_at IS NOT NULL)
      OR NOT EXISTS (SELECT 1 FROM card_app.operation_requests WHERE request_id=${quote(redeemRequestId)}) THEN
      RAISE EXCEPTION 'CARD_FIXTURE_DID_NOT_OBSERVE_REDEEM_WRITES';
    END IF;
    observed := true;
    PERFORM card_app.raise_business_error('invalid_invite','invalid_or_expired');
  EXCEPTION WHEN SQLSTATE 'PT400' THEN
    GET STACKED DIAGNOSTICS message_value=MESSAGE_TEXT;
    IF NOT observed OR left(message_value,14)<>'CARD_ERROR_V1:'
      OR substring(message_value FROM 15)::jsonb<>jsonb_build_object('code','invalid_invite','messageKey','invalid_or_expired') THEN
      RAISE EXCEPTION 'CARD_FIXTURE_UNEXPECTED_REDEEM_ERROR';
    END IF;
  END;
  IF EXISTS (SELECT 1 FROM card_app.wechat_identities WHERE app_id=owner_app AND open_id=owner_open AND merchant_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM card_app.activation_invites WHERE code_digest=${quote(manifest.unusedInviteDigest)} AND used_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM card_app.operation_requests WHERE request_id=${quote(redeemRequestId)}) THEN
    RAISE EXCEPTION 'CARD_FIXTURE_REDEEM_ROLLBACK_FAILED';
  END IF;
END
$identity_fixture_rollback$;
`;
  const verification = `SELECT jsonb_build_object(
  'raceBoundCount',(SELECT count(*) FROM card_app.wechat_identities WHERE app_id='wx1111111111111111' AND open_id LIKE ${quote(manifest.prefix + '_race_%')} AND merchant_id IS NOT NULL),
  'raceUsed',(SELECT used_at IS NOT NULL AND auth_kind='wechat' AND app_id='wx1111111111111111' FROM card_app.activation_invites WHERE code_digest=${quote(manifest.raceInviteDigest)}),
  'sameIdentityLoserUnused',(SELECT used_at IS NULL FROM card_app.activation_invites WHERE code_digest=${quote(manifest.unusedInviteDigest)}),
  'merchantCount',(SELECT count(*) FROM card_app.merchants WHERE id=ANY(${array(manifest.uuids)})),
  'creationAudits',(SELECT count(*) FROM card_app.admin_audit WHERE merchant_id=ANY(${array(manifest.uuids)}) AND action='merchant_created'),
  'disableAudits',(SELECT count(*) FROM card_app.admin_audit WHERE merchant_id=${quote(manifest.raceWinner.merchantId)} AND action='merchant_disabled'),
  'allInvitesWechat',(SELECT bool_and(auth_kind='wechat' AND app_id IN ('wx1111111111111111','wx2222222222222222')) FROM card_app.activation_invites WHERE code_digest=ANY(${array(manifest.digests)})),
  'operationCount',(SELECT count(*) FROM card_app.operation_requests WHERE request_id=ANY(${array(manifest.uuids)})),
  'forbiddenTopLevelResultKeys',(SELECT count(*) FROM card_app.operation_requests WHERE request_id=ANY(${array(manifest.uuids)}) AND result ?| ARRAY['token','code','password','verifier','canonicalText']),
  'savedEmptyContact',(SELECT platform_contact=jsonb_build_object('wechatId','','phone','','note','') AND qr_asset_id IS NULL AND auth_kind='wechat' FROM card_app.system_settings WHERE id=1)
) AS evidence;`;
  return { proof, verification, cleanup: identityCleanupSql(manifest), manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--prepare-proof') throw new Error('Explicit --prepare-proof required.');
  const manifest = JSON.parse(readFileSync(resolve(output, 'cloud-fixture-manifest.json'), 'utf8'));
  const files = prepareIdentityProof(manifest);
  writeFileSync(resolve(output, 'cloud-fixture-manifest.json'), JSON.stringify(files.manifest, null, 2) + '\n', 'utf8');
  writeFileSync(resolve(output, 'cloud-fixture-rollback.sql'), files.proof, 'utf8');
  writeFileSync(resolve(output, 'cloud-fixture-read.sql'), files.verification, 'utf8');
  writeFileSync(resolve(output, 'cloud-fixture-cleanup.sql'), files.cleanup, 'utf8');
  console.log(JSON.stringify({ prepared: true, rollbackCases: 2, reads: 1, cleanup: 'exact_manifest_only' }));
}
