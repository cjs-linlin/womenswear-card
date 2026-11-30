// Explicit synthetic cloud acceptance only. Not part of the offline *.test suite.
// The orchestrator executes the emitted exact-manifest cleanup SQL in finally.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createCloudbasePgBusinessClient, createCloudbasePgBusinessFixture } from '../../src/server/storage/cloudbase-pg/business-runtime.mjs';
import { createMemoryBlobStore } from '../../src/server/storage/cloudbase-pg/media-adapter.mjs';
import { businessDigest } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { createWeComCredentials } from '../../src/server/wecom-webhook.mjs';
import { canonicalJson } from '../../src/server/storage/domain/cards.mjs';
import { StorageConfigurationError } from '../../src/server/storage/errors.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const quote = value => `'${value.replaceAll("'", "''")}'`;
const array = values => `ARRAY[${values.map(quote).join(',')}]::text[]`;
const digest = value => createHash('sha256').update(value).digest('hex');
const APP = 'wx5656565656565656';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5QAAAABJRU5ErkJggg==', 'base64');
export function businessCleanupSql(m) {
  if (!/^b56_[0-9a-f]{18}$/.test(m.prefix) || !m.ids.every(v => /^[\w-]{1,128}$/.test(v))
    || !m.digests.every(v => /^[a-f0-9]{64}$/.test(v))) throw new Error('Invalid synthetic cleanup manifest.');
  const ids = array(m.ids), mids = array(m.merchantIds), digs = array(m.digests), users = array(m.adminUsernames), bids = array(m.bindingIds);
  const requests = m.operationRequests.map(r => `(${quote(r.operation)},${quote(r.requestId)},${quote(r.requestHash)})`).join(',');
  const identities = m.identities.map(i => `(${quote(i.appId)},${quote(i.openId)})`).join(',') || "('','')";
  return `-- Exact ownership manifest for ${m.runId}; no TRUNCATE/CASCADE or global deletes.
DO $business_cleanup$
BEGIN
 IF EXISTS(SELECT 1 FROM card_app.merchants WHERE id=ANY(${mids}) AND left(name,${m.prefix.length})<>${quote(m.prefix)})
 OR EXISTS(SELECT 1 FROM card_admin.admin_credentials WHERE id=1 AND username<>ALL(${users}))
 OR EXISTS(SELECT 1 FROM card_app.system_settings WHERE id=1 AND (auth_kind<>'wechat' OR qr_asset_id IS NOT NULL AND qr_asset_id<>ALL(${ids}) OR platform_contact->>'wechatId' IS DISTINCT FROM ${quote(m.prefix)})) THEN
   RAISE EXCEPTION 'CARD_BUSINESS_CLEANUP_OWNERSHIP_MISMATCH';
 END IF;
 ${requests ? `DELETE FROM card_app.operation_requests o USING (VALUES ${requests}) x(operation,request_id,request_hash) WHERE (o.operation,o.request_id,o.request_hash)=(x.operation,x.request_id,x.request_hash);` : '-- No dispatched operations.'}
 DELETE FROM card_app.notification_attempts WHERE binding_id=ANY(${bids});
 DELETE FROM card_app.notification_outbox WHERE merchant_id=ANY(${mids}) AND binding_id=ANY(${bids});
 DELETE FROM card_app.notification_settings WHERE merchant_id=ANY(${mids}) AND binding_id=ANY(${bids});
 DELETE FROM card_app.card_leads WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.card_visitors WHERE token_digest=ANY(${digs});
 DELETE FROM card_app.shared_cards WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.card_publications WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.card_templates WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.catalog_products WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.catalog_terms WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.system_settings WHERE id=1 AND platform_contact->>'wechatId'=${quote(m.prefix)} AND auth_kind='wechat';
 DELETE FROM card_app.platform_media WHERE id=ANY(${ids});
 DELETE FROM card_app.merchant_media WHERE merchant_id=ANY(${mids}) AND source_id IS NOT NULL;
 DELETE FROM card_app.merchant_media WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.wechat_sessions WHERE token_digest=ANY(${digs});
 DELETE FROM card_app.activation_invites WHERE merchant_id=ANY(${mids}) AND code_digest=ANY(${digs});
 DELETE FROM card_app.wechat_identities WHERE (app_id,open_id) IN (${identities});
 DELETE FROM card_app.admin_audit WHERE merchant_id=ANY(${mids});
 DELETE FROM card_app.merchants WHERE id=ANY(${mids}) AND left(name,${m.prefix.length})=${quote(m.prefix)};
 DELETE FROM card_admin.admin_sessions WHERE token_digest=ANY(${digs});
 DELETE FROM card_admin.admin_credentials WHERE id=1 AND username=ANY(${users});
END
$business_cleanup$;
`;
}
export async function runCloudBusinessFixture(options = {}) {
  const output = options.outputDirectory ?? resolve(root, '.tmp/step8b56-complete-20261130/live');
  mkdirSync(output, { recursive: true });
  const runId = randomUUID(), prefix = `b56_${runId.replaceAll('-', '').slice(0, 18)}`;
  const m = { runId, prefix, ids: [], digests: [], merchantIds: [], bindingIds: [], identities: [], adminUsernames: [], operationRequests: [], observations: {} };
  const report = { runId, target: 'ethnic-takin-d0ggi8k3n6caca438', mode: options.transport ? 'offline_memory' : 'live_http',
    passed: [], failed: null, cleanup: 'pending_exact_management_cleanup', realExternalSends: 0, realCloudBlobOperations: 0, rpc: {} };
  const ids = new Set(), digests = new Set(), bindings = new Set();
  let stage = 'configuration', offset = 0, frozenClock = null, transport, dropped, pause, lastPublish;
  const unblock = new Set();
  const fixtures = [], pending = new Set(), samples = [];
  const persist = () => {
    m.ids = [...ids]; m.digests = [...digests]; m.bindingIds = [...bindings];
    writeFileSync(resolve(output, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
    writeFileSync(resolve(output, 'cleanup.sql'), businessCleanupSql(m));
    writeFileSync(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  };
  const uuid = () => { const value = randomUUID(); ids.add(value); persist(); return value; };
  const bytes = n => { const raw = randomBytes(n); digests.add(digest(raw.toString('base64url'))); persist(); return raw; };
  const observe = (value, key = '') => {
    if (typeof value === 'string') {
      if (/^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(value)) ids.add(value);
      if (/digest$/i.test(key) && /^[a-f0-9]{64}$/.test(value)) digests.add(value);
      if (/bindingId$/i.test(key)) bindings.add(value);
    } else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) observe(v, k);
  };
  const now = () => frozenClock ?? Date.now() + offset;
  const passed = name => { report.passed.push(name); persist(); };
  const expect = (fn, code, status) => assert.rejects(fn, e => e.code === code && e.status === status);
  persist();
  try {
    const environment = options.environment ?? JSON.parse(readFileSync(resolve(root, '.private/cloudbase-pg-verification.json'), 'utf8'));
    assert.equal(environment.CARD_CLOUDBASE_ENV_ID, report.target);
    const nativeFetch = options.fetchImpl ?? globalThis.fetch;
    const fetchImpl = (url, init) => {
      if (typeof url !== 'string' || !url.startsWith(`${environment.CARD_CLOUDBASE_BASE_URL}/v1/rdb/rest/rpc/card_`)) throw new Error('External channel forbidden.');
      return nativeFetch(url, init);
    };
    transport = options.transport ?? createCloudbasePgBusinessClient({ environment, fetchImpl, timeoutMs: 30_000 });
    const client = { rpc(name, args) {
      observe(args.p_args); observe(args.p_context?.actor);
      if (args.p_request) {
        ids.add(args.p_request.requestId);
        const entry = { operation: name, requestId: args.p_request.requestId, requestHash: args.p_request.requestHash };
        if (!m.operationRequests.some(r => r.operation === entry.operation && r.requestId === entry.requestId && r.requestHash === entry.requestHash)) m.operationRequests.push(entry);
      }
      if (name === 'card_identity_v1_merchant_create') { if (!m.merchantIds.includes(args.p_args.id)) m.merchantIds.push(args.p_args.id); }
      persist();
      const task = (async () => {
        if (name === 'card_cards_v1_publish') { lastPublish = structuredClone(args); if (pause) { const current = pause; pause = null; current.entered(); await current.wait; } }
        const start = performance.now(); let outcome = 'ok';
        try {
          const result = await transport.rpc(name, args); observe(result); persist();
          if (name === dropped) { dropped = null; throw new StorageConfigurationError('storage_backend_unavailable'); }
          return result;
        } catch (error) { outcome = Number.isInteger(error?.status) ? String(error.status) : 'controlled'; throw error; }
        finally { samples.push({ name, milliseconds: +(performance.now() - start).toFixed(2), outcome, requestBytes: Buffer.byteLength(JSON.stringify(args)) }); }
      })();
      pending.add(task); task.then(() => pending.delete(task), () => pending.delete(task)); return task;
    }, close() {} };
    const adminConfiguration = { username: `${prefix}_admin`, password: `Synthetic-${randomBytes(24).toString('base64url')}` };
    m.adminUsernames.push(adminConfiguration.username); persist();
    const blobs = createMemoryBlobStore({ bucket: 'isolated-memory-only', prefix: `${prefix}/` });
    const credentials = createWeComCredentials(randomBytes(32).toString('base64url'));
    const sends = new Map();
    const sendNotification = async job => { sends.set(job.id, (sends.get(job.id) ?? 0) + 1); return { outcome: 'delivered' }; };
    const make = async () => {
      const f = await createCloudbasePgBusinessFixture({ client, adminConfiguration, now, blobStore: blobs, credentials, sendNotification, randomUUID: uuid, randomBytes: bytes });
      fixtures.push(f); return f;
    };
    const f = await make(), { store } = f;
    const signed = await f.adminAuth.login({ username: adminConfiguration.username, password: adminConfiguration.password });
    const actor = f.httpActor({ url: '/api/admin/merchants', headers: { cookie: `card_admin_session=${signed.token}` } });
    const admin = fn => f.runRequest(actor, fn), pub = fn => f.runRequest({ kind: 'public' }, fn);
    const accounts = [];
    async function createOwner(index) {
      const merchant = await admin(() => store.createMerchant(`${prefix}_${index}`));
      const invite = await admin(() => store.issueInvite(merchant.id, { appId: APP }));
      const openId = `${prefix}_open_${index}`; m.identities.push({ appId: APP, openId }); persist();
      const session = await f.runWorker(() => store.createWechatSession(APP, openId, 86400000));
      const ownerActor = { kind: 'owner', appId: APP, tokenDigest: digest(session.token) };
      const owner = (fn, envelope) => f.runWithContext({ actor: ownerActor, ...(envelope ? { envelope } : {}) }, fn);
      await owner(() => store.redeemWechatInvite(APP, session.token, invite.code));
      const account = { merchant, owner, actor: ownerActor }; accounts.push(account); return account;
    }
    stage = 'content_and_media';
    const a = await createOwner(1), b = await createOwner(2), mid = a.merchant.id, owner = a.owner;
    m.primaryMerchantId = mid;
    const image = await owner(() => store.uploadMedia(mid, { kind: 'image', bytes: PNG }));
    const qr = await owner(() => store.uploadMedia(mid, { kind: 'image', bytes: PNG }));
    const derived = await owner(() => store.uploadMedia(mid, { kind: 'image', bytes: PNG, sourceMediaId: image.id }));
    assert.equal(derived.sourceMediaId, image.id);
    assert.deepEqual((await owner(() => store.getMedia(mid, image.id))).content, PNG);
    await expect(() => b.owner(() => store.getMedia(b.merchant.id, image.id)), 'media_not_found', 404);
    const category = await owner(() => store.saveTerm(mid, 'categories', null, 'ASCII'));
    await expect(() => owner(() => store.saveTerm(mid, 'categories', null, 'ascii')), 'duplicate_term', 409);
    const tag = await owner(() => store.saveTerm(mid, 'tags', null, '中文标签'));
    const product = await owner(() => store.saveProduct(mid, null, { name: '合成商品', mediaIds: [image.id], categoryId: category.id, tagIds: [tag.id] }));
    const foreignCategory = await b.owner(() => store.saveTerm(b.merchant.id, 'categories', null, '跨户分类'));
    await expect(() => owner(() => store.saveProduct(mid, null, { name: '禁止跨户', mediaIds: [image.id], categoryId: foreignCategory.id })), 'invalid_input', 400);
    await owner(() => store.saveCompany(mid, { name: '合成公开资料', description: ' 保留空白 ' }));
    assert.equal((await owner(() => store.getCompany(mid))).description, ' 保留空白 ');
    const profile = { name: '公开资料', description: '中文介绍', slogan: '合成标语', intro: { title: '自定义简介😀', mediaIds: [image.id, qr.id] } };
    await owner(() => store.saveProfile(mid, profile));
    await owner(() => store.saveContact(mid, { name: '合成联系', phone: '13812345678', qrMediaId: qr.id }));
    const questionnaire = { questions: [{ id: 'message', title: '历史问题', type: 'text', required: false }] };
    await owner(() => store.saveQuestionnaire(mid, questionnaire));
    passed('content_drafts_titles_media_metadata_and_cross_owner_guards');
    stage = 'publication_concurrency';
    const selection = { name: '合成名片', sections: { intro: { selected: true } }, categories: [{ categoryId: category.id, productIds: [product.id] }] };
    const template = await owner(() => store.saveTemplate(mid, null, selection)); m.primaryTemplateId = template.id;
    const publications = await Promise.all(Array.from({ length: 8 }, () => owner(() => store.publishCard(mid, template.id))));
    assert.equal(new Set(publications.map(p => p.revision)).size, 1); assert.equal(new Set(publications.map(p => p.card)).size, 1);
    let published = publications[0]; m.primaryCardDigest = digest(published.card); m.initialRevision = published.revision;
    const frozen = await pub(() => store.readPublishedCard(published.card));
    assert.equal(frozen.company.intro.title, '自定义简介😀'); assert.equal(frozen.assets.some(v => v.id === qr.id), false);
    assert.deepEqual((await pub(() => store.readPublishedMedia(published.card, image.id))).content, PNG);
    m.observations.concurrentPublish = { calls: 8, distinctRevision: 1, distinctShare: 1 }; persist();
    passed('eight_parallel_publish_one_revision_one_share');
    stage = 'source_race_tamper_and_replay';
    let entered, release;
    const enteredPromise = new Promise(resolveEntered => { entered = resolveEntered; });
    pause = { entered, wait: new Promise(resolveRelease => { release = resolveRelease; unblock.add(release); }) };
    const raced = owner(() => store.publishCard(mid, template.id)); await enteredPromise;
    try { await owner(() => store.saveProfile(mid, { ...profile, description: '并发更新后的资料' })); }
    finally { release(); unblock.delete(release); }
    const changedPublication = await raced; assert.notEqual(changedPublication.revision, published.revision);
    const forged = structuredClone(lastPublish), tuple = JSON.parse(forged.p_args.canonicalText);
    tuple[0].company.description = '伪造来源'; forged.p_args.canonicalText = canonicalJson(tuple); forged.p_args.fingerprint = 'v2:' + digest(forged.p_args.canonicalText);
    forged.p_context.nowMs = now(); forged.p_context.clockSampleMs = Date.now(); forged.p_request.requestId = uuid();
    forged.p_request.canonicalText = JSON.stringify({ v: 1, operation: 'card_cards_v1_publish', actor: forged.p_context.actor, args: forged.p_args, issuedAtMs: forged.p_request.issuedAtMs });
    forged.p_request.requestHash = digest(forged.p_request.canonicalText);
    await expect(() => client.rpc('card_cards_v1_publish', forged), 'business_rpc_invalid', 400);
    const envelope = f.newEnvelope(); dropped = 'card_content_v1_company_save';
    await expect(() => owner(() => store.saveCompany(mid, { name: '同信封重放', description: '' }), envelope), 'storage_backend_unavailable', 503);
    assert.equal((await owner(() => store.saveCompany(mid, { name: '同信封重放', description: '' }), envelope)).name, '同信封重放');
    await expect(() => owner(() => store.saveCompany(mid, { name: '异参拒绝', description: '' }), envelope), 'idempotency_conflict', 409);
    passed('source_race_retry_tampered_source_rejection_and_lost_response_replay');
    stage = 'large_selection_transport';
    const many = [product.id, ...Array.from({ length: 19999 }, (_, n) => `${prefix}_stale_${String(n).padStart(6, '0')}`)];
    const large = await owner(() => store.saveTemplate(mid, null, { ...selection, name: '20000选择传输', categories: [{ categoryId: category.id, productIds: many, limit: 1 }] }));
    m.largeTemplateId = large.id; persist();
    await owner(() => store.publishCard(mid, large.id));
    m.observations.selectionIdsSent = 20000;
    m.observations.maxRequestBytes = Math.max(...samples.map(s => s.requestBytes));
    assert.ok(m.observations.maxRequestBytes > 131072);
    passed('twenty_thousand_selection_ids_above_128k_gateway_packet');
    stage = 'required_lead_and_workers';
    await owner(() => store.saveNotificationSettings(mid, { enabled: true, groupName: '合成模拟群' }));
    published = await owner(() => store.publishCard(mid, template.id)); m.currentRevision = published.revision;
    const visitor = await pub(() => store.createCardVisitor(published.card)); m.primaryVisitorDigest = digest(visitor.token);
    const submissions = await Promise.all(Array.from({ length: 8 }, (_, n) => pub(() => store.submitCardContact(published.card, visitor.token,
      { revision: published.revision, submissionKey: `synthetic-concurrent-${n}`, answers: { message: '同一留言' } }))));
    assert.equal(new Set(submissions.map(s => s.contact.phone)).size, 1);
    await expect(() => pub(() => store.submitCardContact(published.card, visitor.token, { revision: published.revision,
      submissionKey: 'synthetic-concurrent-0', answers: { message: '改变答案' } })), 'submission_key_reused', 409);
    assert.deepEqual((await pub(() => store.readCardContactQr(published.card, visitor.token))).content, PNG);
    const other = await make();
    await Promise.all([f.runWorker(() => store.drainNotifications()), other.runWorker(() => other.store.drainNotifications())]);
    assert.ok([...sends.values()].every(n => n === 1));
    m.observations.concurrentSubmit = { calls: 8, visitorDigest: m.primaryVisitorDigest };
    m.observations.senderCounts = [...sends.values()]; persist();
    passed('eight_parallel_submits_idempotent_one_lead_and_two_workers_one_send');
    stage = 'modes_history_and_sync_race';
    await owner(() => store.saveQuestionnaire(mid, { questions: [{ id: 'new_question', type: 'text', title: '新问题', required: false }] }));
    const raceVisitor = await pub(() => store.createCardVisitor(published.card));
    const racedResults = await Promise.allSettled([owner(() => store.syncCards(mid, template.id)), pub(() => store.submitCardContact(published.card, raceVisitor.token,
      { revision: published.revision, submissionKey: 'sync-submit-race-key', answers: { message: '旧题完整事务或409' } }))]);
    assert.equal(racedResults[0].status, 'fulfilled');
    if (racedResults[1].status === 'rejected') assert.equal(racedResults[1].reason.code, 'card_revision_changed');
    m.observations.syncSubmit = racedResults.map(r => r.status === 'fulfilled' ? 'committed' : r.reason.code);
    await expect(() => pub(() => store.getCardContact(published.card, visitor.token, published.revision)), 'card_revision_changed', 409);
    for (const mode of ['optional', 'off']) {
      await admin(() => store.updateMerchantConfig(mid, { sceneType: 'personal', uiConfig: { contact: { questionnaireMode: mode } } }));
      const card = await owner(() => store.publishCard(mid, template.id));
      assert.equal((await pub(() => store.getCardContact(card.card, 'bad-token'))).contact.locked, false);
      assert.deepEqual((await pub(() => store.readCardContactQr(card.card, 'bad-token'))).content, PNG);
      if (mode === 'off') {
        const v = await pub(() => store.createCardVisitor(card.card));
        await expect(() => pub(() => store.submitCardContact(card.card, v.token, { revision: card.revision, submissionKey: 'off-submit-denied', answers: {} })), 'card_questionnaire_disabled', 409);
      }
    }
    await admin(() => store.setMerchantEnabled(mid, false));
    assert.equal((await pub(() => store.readPublishedCard(published.card))).company.name, '同信封重放');
    await expect(() => owner(() => store.getProfile(mid)), 'merchant_session_required', 401);
    await admin(() => store.setMerchantEnabled(mid, true));
    const renewedOwner = await f.runWorker(() => store.createWechatSession(APP, m.identities[0].openId, 86400000));
    a.actor.tokenDigest = digest(renewedOwner.token);
    passed('required_optional_off_version_check_history_and_sync_submit_race');
    stage = 'shared_receiver_rate_limit';
    frozenClock = now();
    const webhook = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic_b56_never_sent_0001';
    for (const account of accounts) {
      const id = account.merchant.id;
      const previous = await account.owner(() => store.getNotificationSettings(id));
      await account.owner(() => store.saveNotificationSettings(id, { mode: 'wecom', revision: previous.revision, enabled: false, groupName: '隔离虚拟接收群', webhookUrl: webhook }));
    }
    const revisions = await Promise.all(accounts.map(a => a.owner(() => store.getNotificationSettings(a.merchant.id))));
    for (let n = 0; n < 20; n++) { const index = n % 2, account = accounts[index];
      assert.equal((await account.owner(() => store.testNotification(account.merchant.id, revisions[index].revision))).lastTestResult, 'succeeded'); }
    const beforeSends = [...sends.values()].reduce((x, y) => x + y, 0);
    await expect(() => owner(() => store.testNotification(mid, revisions[0].revision)), 'notification_rate_limited', 429);
    assert.equal([...sends.values()].reduce((x, y) => x + y, 0), beforeSends);
    m.observations.rateLimit = { accepted: 20, refused: 1, sharedAcrossBindings: 2, actualNetworkSends: 0, injectedLogicalClockFrozen: true };
    passed('shared_receiver_twenty_per_minute_across_two_bindings');
    frozenClock = null;
    stage = 'proof_candidates';
    offset += 120000;
    await admin(() => store.updateMerchantConfig(mid, { uiConfig: { contact: { questionnaireMode: 'required' } } }));
    await owner(() => store.saveNotificationSettings(mid, { enabled: false, groupName: 'should-refuse-wecom-downgrade' })).then(() => assert.fail('Expected mode guard'), e => assert.equal(e.code, 'notification_changed'));
    const currentSettings = await owner(() => store.getNotificationSettings(mid));
    await owner(() => store.saveNotificationSettings(mid, { mode: 'wecom', revision: currentSettings.revision, enabled: true, groupName: '' }));
    const proofCard = await owner(() => store.publishCard(mid, template.id));
    const proofVisitor = await pub(() => store.createCardVisitor(proofCard.card));
    m.proofVisitorDigest = digest(proofVisitor.token); m.proofRevision = proofCard.revision; m.proofCardDigest = digest(proofCard.card);
    m.proofRequestId = uuid(); m.proofLeadId = uuid(); m.proofExpectedQuestion = 'new_question';
    m.legacyTemplateId = uuid(); m.legacyRevisionId = uuid(); m.legacyRequestId = uuid(); m.legacyUnusedRevisionId = uuid();
    m.proofClockOffsetMs = offset; persist();
    const qrPlatform = await admin(() => store.uploadPlatformContactQr({ kind: 'image', bytes: PNG }));
    await admin(() => store.savePlatformContact({ wechatId: prefix, qrAssetId: qrPlatform.id, note: '隔离测试清场标记' }));
    assert.deepEqual((await pub(() => store.getPlatformContactQr(qrPlatform.id, { publicOnly: true }))).content, PNG);
    const queuedVisitor = await pub(() => store.createCardVisitor(proofCard.card));
    await pub(() => store.submitCardContact(proofCard.card, queuedVisitor.token, { revision: proofCard.revision, submissionKey: 'queued-read-snapshot-probe', answers: {} }));
    const claimEnvelope = f.newEnvelope(), claimName = 'card_engagement_v1_notification_claim';
    const claimContext = { actor: { kind: 'service' }, nowMs: now(), clockSampleMs: Date.now() };
    const claimArgs = { kind: 'lead', merchantId: null, expectedBindingId: null, jobId: uuid(), claimToken: uuid(), canUseCredentials: true };
    const claimText = JSON.stringify({ v: 1, operation: claimName, actor: claimContext.actor, args: claimArgs, issuedAtMs: claimEnvelope.issuedAtMs });
    const claimed = await client.rpc(claimName, { p_context: claimContext, p_args: claimArgs,
      p_request: { requestId: claimEnvelope.requestId, issuedAtMs: claimEnvelope.issuedAtMs, canonicalText: claimText, requestHash: digest(claimText) } });
    assert.ok(claimed.job);
    m.waiterJob = Object.fromEntries(['id', 'bindingId', 'attempts', 'claimToken'].map(key => [key, claimed.job[key]]));
    m.waiterNowMs = now(); persist();
    passed('platform_qr_and_rollback_candidates_prepared');
  } catch (error) {
    report.failed = { stage, name: ['AssertionError', 'MerchantStoreError', 'AdminAuthError', 'StorageConfigurationError'].includes(error?.name) ? error.name : 'ControlledFailure',
      ...(typeof error?.code === 'string' && /^[a-z_]{1,64}$/.test(error.code) ? { code: error.code } : {}),
      ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
      assertionLine: /cloudbase-pg-business\.mjs:(\d+)/.exec(error?.stack ?? '')?.[1] ?? null };
  } finally {
    for (const release of unblock) release();
    unblock.clear();
    await Promise.allSettled([...pending]);
    for (const f of fixtures) { try { await f.close(); } catch { report.closeFailure = true; } }
    try { await transport?.close?.(); } catch { report.closeFailure = true; }
    const ordered = samples.map(s => s.milliseconds).sort((a, b) => a - b);
    report.rpc = { count: samples.length, p50Ms: ordered[Math.floor(ordered.length * .5)] ?? null,
      p95Ms: ordered[Math.floor(ordered.length * .95)] ?? null, maxMs: ordered.at(-1) ?? null,
      maxRequestBytes: Math.max(0, ...samples.map(s => s.requestBytes)), outcomes: samples.reduce((a, s) => ({ ...a, [s.outcome]: (a[s.outcome] ?? 0) + 1 }), {}) };
    persist();
  }
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const report = await runCloudBusinessFixture();
  console.log(JSON.stringify({ runId: report.runId, passed: report.passed, failed: report.failed, rpc: report.rpc, cleanup: report.cleanup }));
  if (report.failed) process.exitCode = 1;
}
