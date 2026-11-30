import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createBusinessBus } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { createEngagementExtension } from '../../src/server/storage/cloudbase-pg/engagement-adapter.mjs';
import { ENGAGEMENT_OPERATIONS, ENGAGEMENT_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/engagement-registry.mjs';
import { decodeApplicationError } from '../../src/server/storage/cloudbase-pg/business-errors.mjs';
import { createCardRules, canonicalJson } from '../../src/server/storage/domain/cards.mjs';
import { initialProfile } from '../../src/server/storage/domain/content.mjs';
import { MerchantStoreError } from '../../src/server/storage/errors.mjs';
import { createWeComCredentials } from '../../src/server/wecom-webhook.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { validateEngagementCatalog, ENGAGEMENT_RPC_CONTRACT, ENGAGEMENT_HELPER_CONTRACT } from '../../src/server/storage/cloudbase-pg/engagement-schema-contract.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const publicActor = { kind: 'public' }, serviceActor = { kind: 'service' };
const questions = [
  { id: 'multiple', title: '关注方向', type: 'multiple', required: true, placeholder: '', options: ['第一', '第二', '第三'] },
  { id: 'message', title: '留言💡', type: 'textarea', required: true, placeholder: '', options: [] },
  { id: 'contact', title: '联系方式', type: 'text', required: false, placeholder: '', options: [] },
];
const answers = { multiple: ['第三', '第一'], message: '  测试内容  ' };
const migrations = ['20261130093226_card_foundation', '20261130113000_card_identity', '20261130120000_card_business_shared',
  '20261130121000_card_content', '20261130122000_card_cards', '20261130123000_card_engagement'];

// Private, zero-network harness owned by this test file. Actual migration SQL
// and all actual RPC bodies run under service_role in a fresh memory engine.
async function harness(t, options = {}) {
  const modulePath = process.env.CARD_PGLITE_MODULE ? pathToFileURL(process.env.CARD_PGLITE_MODULE)
    : new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url);
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  let time = Date.now(), clockBase = Date.now(), outbound = 0, lastSqlError, lostResponse, failBeforeCommit;
  const clock = () => time + Date.now() - clockBase;
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.role',true),'') $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.role() TO anon,authenticated,service_role;`);
  for (const name of migrations) await db.exec(await readFile(new URL(`../../cloudbase/migrations/${name}.sql`, import.meta.url), 'utf8'));
  const client = { async rpc(name, params) {
    try {
      if (failBeforeCommit === name) { failBeforeCommit = undefined; throw new MerchantStoreError('storage_backend_unavailable', 503, '隔离测试：请求未提交。'); }
      const { rows } = await db.transaction(async transaction => {
        await transaction.exec('SET LOCAL ROLE service_role');
        await transaction.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
        return transaction.query(`SELECT public.${name}($1::jsonb,$2::jsonb${params.p_request ? ',$3::jsonb' : ''}) AS value`,
          [JSON.stringify(params.p_context), JSON.stringify(params.p_args), ...(params.p_request ? [JSON.stringify(params.p_request)] : [])]);
      });
      if (lostResponse === name) { lostResponse = undefined; throw new Error('SYNTHETIC_LOST_RESPONSE'); }
      return rows[0].value;
    } catch (error) {
      lastSqlError = error;
      const status = /^PT[45]\d{2}$/.test(error.code ?? '') ? Number(error.code.slice(2)) : 500;
      throw decodeApplicationError({ status, payload: { code: `DATABASE_${error.code}`, message: error.message } }) ?? error;
    }
  } };
  const runtime = createBusinessBus({ client, descriptors: ENGAGEMENT_RPC_DESCRIPTORS, now: clock,
    blobStore: { async get(ref) { assert.equal(ref.objectKey, 'synthetic/private-qr'); return { bytes: Buffer.from('qr-bytes'), contentType: 'image/png' }; } } });
  const credentials = createWeComCredentials(Buffer.alloc(32, 7).toString('base64url'));
  const sender = async input => { outbound++; return options.sendNotification ? options.sendNotification(input) : { outcome: 'delivered' }; };
  const extension = createEngagementExtension(runtime.bus, { credentials, sendNotification: sender });
  t.after(async () => { await runtime.close(); await db.close(); });
  const run = (actor, fn, envelope) => runtime.runWithContext({ actor, ...(envelope ? { envelope } : {}) }, fn);
  async function seed(mode = 'required', id = `engagement-${randomUUID()}`) {
    const appId = 'wx0123456789abcdef', tokenDigest = digest(randomBytes(32)), openId = randomUUID();
    const owner = { kind: 'owner', appId, tokenDigest };
    const templateId = randomUUID(), card = randomBytes(32).toString('base64url'), revision = randomUUID();
    const profile = { name: '冻结资料名称', description: '', ...initialProfile() };
    const contact = { name: '联系测试', phone: '13800138000', address: '测试地址', qrMediaId: `engagement-qr-${randomUUID()}` };
    const qrBytes = Buffer.from('qr-bytes'), ref = { bucket: 'synthetic-private', objectKey: 'synthetic/private-qr', contentType: 'image/png', bytes: qrBytes.length, sha256: digest(qrBytes) };
    const template = createCardRules(MerchantStoreError).normalizeTemplate({ name: '问卷测试名片', sections: {}, categories: [] });
    await db.query(`INSERT INTO card_app.merchants(id,name,profile,contact,questionnaire,ui_config) VALUES($1,'账号管理名称',$2,$3,$4,$5)`,
      [id, JSON.stringify(profile), JSON.stringify(contact), JSON.stringify({ questions }), JSON.stringify({ contact: { questionnaireMode: mode } })]);
    await db.query(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects) VALUES($4,$1,'image','image/png',$2,$3)`, [id, qrBytes.length, JSON.stringify({ main: ref }), contact.qrMediaId]);
    await db.query('INSERT INTO card_app.wechat_identities(app_id,open_id,merchant_id) VALUES($1,$2,$3)', [appId, openId, id]);
    await db.query('INSERT INTO card_app.wechat_sessions(token_digest,app_id,open_id,created_at,expires_at) VALUES($1,$2,$3,$4,$5)',
      [tokenDigest, appId, openId, new Date(time).toISOString(), new Date(time + 30 * 86_400_000).toISOString()]);
    await db.query('INSERT INTO card_app.card_templates(id,merchant_id,name,selection,updated_at) VALUES($1,$2,$3,$4,$5)',
      [templateId, id, template.name, JSON.stringify({ sections: template.sections, categories: template.categories }), new Date(time).toISOString()]);
    const publication = (await db.transaction(async transaction => {
      await transaction.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
      return transaction.query('SELECT card_app.cards_v1_snapshot($1,$2::jsonb) AS value', [id, JSON.stringify(template)]);
    })).rows[0].value;
    const canonicalText = canonicalJson([publication.snapshot, publication.contact, publication.questions, publication.cardName]);
    await db.query(`INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
      VALUES($1,$2,$3,$4,$5,$6,$7,$4)`, [revision, id, templateId, 'v2:' + digest(canonicalText), JSON.stringify(publication.snapshot),
      JSON.stringify({ contact: publication.contact, questions: publication.questions, cardName: publication.cardName }), canonicalText]);
    await db.query('INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,created_at) VALUES($1,$2,$3,$4,$5)',
      [card, id, templateId, revision, new Date(time).toISOString()]);
    return { id, owner, card, revision, contact, ref };
  }
  const api = extension.methods;
  const publicCall = fn => run(publicActor, fn);
  const raw = (operation, args, actor = serviceActor, envelope = runtime.newEnvelope()) => run(actor,
    () => ENGAGEMENT_OPERATIONS[operation].effect === 'read' ? runtime.bus.read(ENGAGEMENT_OPERATIONS[operation].name, args)
      : runtime.bus.write(ENGAGEMENT_OPERATIONS[operation].name, args, { envelope }));
  return { db, api, run, raw, seed, publicCall, credentials, newEnvelope: runtime.newEnvelope,
    fork: (settings = { credentials, sendNotification: sender }) => createEngagementExtension(runtime.bus, settings).methods,
    get outbound() { return outbound; }, get sqlError() { return lastSqlError; }, get time() { return clock(); }, set time(value) { time = value; clockBase = Date.now(); },
    loseNext(operation) { lostResponse = ENGAGEMENT_OPERATIONS[operation].name; },
    failNextBeforeCommit(operation) { failBeforeCommit = ENGAGEMENT_OPERATIONS[operation].name; } };
}
const error = (code, status, message) => value => value?.code === code && value.status === status && (!message || value.message === message);

test('engagement SQL preserves ordered questionnaire errors, grants, canonical answers and exact retry identity', async t => {
  const h = await harness(t), item = await h.seed();
  const { card, revision, id, owner } = item;
  await h.run(owner, () => h.api.saveNotificationSettings(id, { enabled: true, groupName: '隔离模拟群' }));
  const noVisitor = await h.publicCall(() => h.api.getCardContact(card));
  assert.equal(noVisitor.contact.locked, true);
  const { token } = await h.publicCall(() => h.api.createCardVisitor(card));
  await assert.rejects(h.publicCall(() => h.api.readCardContactQr(card, token)), error('card_contact_locked', 403));
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(card, 'bad', { revision: 'old', submissionKey: 'bad', answers: null })), error('card_revision_changed', 409));
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(card, 'bad', { revision, submissionKey: 'bad', answers: null })), error('card_visitor_required', 401));
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(card, token, { revision, submissionKey: 'bad', answers: null })), error('invalid_submission_key', 400));
  const submissionKey = 'submission-key-one';
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(card, token, { revision, submissionKey, answers: { multiple: ['非法'] } })),
    error('invalid_card_option', 400, '请从「关注方向」的可用选项中选择。'));
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(card, token, { revision, submissionKey, answers: { multiple: ['第一'], message: '💡'.repeat(501) } })),
    error('invalid_card_answer', 400, '请检查「留言💡」的内容，最多可填写 1000 字。'));
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(card, token, { revision, submissionKey, answers: { multiple: ['第一'] } })),
    error('card_answer_required', 400, '请填写「留言💡」。'));
  const envelope = h.newEnvelope();
  const submit = () => h.run(publicActor, () => h.api.submitCardContact(card, token, { revision, submissionKey, answers }), envelope);
  h.loseNext('contact_submit');
  await assert.rejects(submit());
  const result = await submit();
  assert.equal(result.contact.locked, false);
  assert.equal(result.contact.phone, '13800138000');
  const rows = (await h.db.query('SELECT id,answers,question_snapshot,grant_expires_at,submitted_at FROM card_app.card_leads')).rows;
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].answers, { multiple: ['第一', '第三'], message: '测试内容' });
  assert.deepEqual(rows[0].question_snapshot, questions);
  const initialGrant = rows[0].grant_expires_at;
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(card, token, { revision, submissionKey, answers: { ...answers, message: '改答案' } })), error('submission_key_reused', 409));
  h.time += 1000;
  await h.publicCall(() => h.api.submitCardContact(card, token, { revision, submissionKey: 'another-valid-key', answers: { ...answers, message: '新key合法答案' } }));
  assert.equal((await h.db.query('SELECT grant_expires_at FROM card_app.card_leads')).rows[0].grant_expires_at.getTime(), initialGrant.getTime());
  const qr = await h.publicCall(() => h.api.readCardContactQr(card, token));
  assert.deepEqual(qr, { contentType: 'image/png', bytes: 8, content: Buffer.from('qr-bytes') });
  const outbox = (await h.db.query('SELECT payload FROM card_app.notification_outbox')).rows;
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].payload.merchantName, '冻结资料名称');
  assert.equal(outbox[0].payload.cardName, '问卷测试名片');
  await h.run(serviceActor, () => h.api.enqueueLeadNotification(id, { id: rows[0].id, answers: { message: '伪造' }, merchantName: '伪造名称' }));
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.notification_outbox')).rows[0].n, 1);
  const p = h.run(serviceActor, () => h.api.drainNotifications());
  const shared = h.run(serviceActor, () => h.api.drainNotifications());
  assert.equal(p, shared);
  assert.equal(await p, undefined);
  assert.equal(h.outbound, 1);
  const stats = await h.run(owner, () => h.api.getNotificationSettings(id));
  assert.deepEqual(stats.delivery, { pending: 0, delivered: 1, failed: 0, unknown: 0 });
  const stored = (await h.db.query('SELECT result FROM card_app.operation_requests')).rows;
  assert.ok(stored.every(({ result: value }) => !Object.hasOwn(value, 'answers') && !Object.hasOwn(value, 'secretHex') && !Object.hasOwn(value, 'contact')));
  h.time += 7 * 86_400_000;
  await assert.rejects(submit(), error('card_visitor_required', 401));
});

test('optional and off history shares ignore invalid tokens, preserve version priority, and never enqueue disabled owners', async t => {
  for (const mode of ['optional', 'off']) {
    await t.test(mode, async sub => {
      const h = await harness(sub), item = await h.seed(mode);
      await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { enabled: true, groupName: '模拟群' }));
      await h.db.transaction(async transaction => {
        await transaction.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
        await transaction.query('UPDATE card_app.merchants SET enabled=false,expire_at=$2 WHERE id=$1', [item.id, new Date(h.time - 1).toISOString()]);
      });
      const unlocked = await h.publicCall(() => h.api.getCardContact(item.card, 'bad-token'));
      assert.equal(unlocked.contact.locked, false);
      assert.equal(unlocked.questions.length, mode === 'off' ? 0 : 3);
      assert.ok(Buffer.isBuffer((await h.publicCall(() => h.api.readCardContactQr(item.card, 'bad-token'))).content));
      await assert.rejects(h.publicCall(() => h.api.getCardContact(item.card, 'bad-token', 'old')), error('card_revision_changed', 409));
      await assert.rejects(h.publicCall(() => h.api.submitCardContact(item.card, 'bad-token', { revision: null, submissionKey: null, answers: null })), error('card_revision_changed', 409));
      const { token } = await h.publicCall(() => h.api.createCardVisitor(item.card));
      if (mode === 'off') {
        await assert.rejects(h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: 'valid-submission-key', answers })), error('card_questionnaire_disabled', 409));
      } else {
        assert.equal((await h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: 'valid-submission-key', answers }))).contact.locked, false);
        assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.card_leads')).rows[0].n, 1);
      }
      assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.notification_outbox')).rows[0].n, 0);
      assert.equal(h.outbound, 0);
    });
  }
});

test('SQL independently rejects forged normalized answers and atomically rolls back lead, grant, visitor, outbox and operation', async t => {
  const h = await harness(t), item = await h.seed(), { token } = await h.publicCall(() => h.api.createCardVisitor(item.card));
  await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { enabled: true, groupName: '模拟群' }));
  const base = { card: item.card, visitor: { present: true, digest: digest(token) }, revision: item.revision,
    submissionKey: 'rollback-submission', leadId: randomUUID() };
  for (const invalid of [{ multiple: ['第三', '第一'], message: '正常' }, { multiple: ['第一'], message: ' 空白未trim ' },
    { multiple: ['第一'], message: '' }, { multiple: ['第一'], message: '正常', extra: '绕过' }, { multiple: ['第一', '第一'], message: '重复' }]) {
    await assert.rejects(h.raw('contact_submit', { ...base, answers: invalid }, publicActor), error('business_rpc_invalid', 400));
  }
  const before = (await h.db.query(`SELECT (SELECT count(*)::int FROM card_app.card_leads) AS leads,
    (SELECT count(*)::int FROM card_app.notification_outbox) AS queue,(SELECT count(*)::int FROM card_app.operation_requests) AS operations,
    (SELECT expires_at FROM card_app.card_visitors WHERE token_digest=$1) AS expires`, [digest(token)])).rows[0];
  // A transaction-local synthetic trigger checks the complete atomic group,
  // then fails after operation insertion. No production fault branch exists.
  await h.db.exec(`CREATE FUNCTION public.engagement_test_late_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.operation='card_engagement_v1_contact_submit' THEN
      IF NOT EXISTS (SELECT 1 FROM card_app.card_leads l JOIN card_app.notification_outbox q ON q.lead_id=l.id
        JOIN card_app.card_visitors v ON v.token_digest=l.visitor_digest WHERE l.grant_expires_at IS NOT NULL AND l.question_snapshot IS NOT NULL
        AND q.state='pending' AND v.expires_at=l.grant_expires_at) THEN RAISE EXCEPTION 'INCOMPLETE_ATOMIC_GROUP'; END IF;
      RAISE EXCEPTION 'SYNTHETIC_LATE_FAILURE';
    END IF; RETURN NEW; END $$;
    CREATE TRIGGER engagement_test_late_failure AFTER INSERT ON card_app.operation_requests FOR EACH ROW EXECUTE FUNCTION public.engagement_test_late_failure();
    GRANT EXECUTE ON FUNCTION public.engagement_test_late_failure() TO service_role;`);
  h.time += 1000;
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: 'rollback-submission', answers })));
  assert.equal(h.sqlError.message, 'SYNTHETIC_LATE_FAILURE');
  const after = (await h.db.query(`SELECT (SELECT count(*)::int FROM card_app.card_leads) AS leads,
    (SELECT count(*)::int FROM card_app.notification_outbox) AS queue,(SELECT count(*)::int FROM card_app.operation_requests) AS operations,
    (SELECT expires_at FROM card_app.card_visitors WHERE token_digest=$1) AS expires`, [digest(token)])).rows[0];
  assert.deepEqual(after, before);
});

test('notification binding CAS, encrypted same-envelope replay and retry fencing use only injected sender', async t => {
  let nextOutcome = 'delivered';
  const h = await harness(t, { sendNotification: async () => ({ outcome: nextOutcome }) }), item = await h.seed();
  const webhookUrl = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic_key_1234567890';
  const envelope = h.newEnvelope();
  const bind = () => h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { mode: 'wecom', revision: null, enabled: false, groupName: '隔离群', webhookUrl }), envelope);
  h.loseNext('notification_save');
  await assert.rejects(bind());
  assert.equal(h.sqlError?.message, 'SYNTHETIC_LOST_RESPONSE', `SQL binding failed: ${h.sqlError?.message} ${h.sqlError?.where ?? ''}`);
  const secretBefore = (await h.db.query("SELECT encode(secret,'hex') AS secret FROM card_app.notification_settings")).rows[0].secret;
  const bound = await bind();
  assert.equal((await h.db.query("SELECT encode(secret,'hex') AS secret FROM card_app.notification_settings")).rows[0].secret, secretBefore);
  assert.equal(JSON.stringify(bound).includes('synthetic_key'), false);
  await assert.rejects(h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { mode: 'wecom', revision: bound.revision, enabled: true, groupName: '隔离群' })), error('notification_test_required', 409));
  const verified = await h.run(item.owner, () => h.api.testNotification(item.id, bound.revision));
  assert.equal(verified.status, 'verified');
  const enabled = await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { mode: 'wecom', revision: verified.revision, enabled: true, groupName: '忽略新名称' }));
  assert.notEqual(enabled.revision, verified.revision);
  const { token } = await h.publicCall(() => h.api.createCardVisitor(item.card));
  await h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: 'notification-lead', answers }));
  const claimArgs = { kind: 'lead', merchantId: null, expectedBindingId: null, jobId: randomUUID(), claimToken: randomUUID(), canUseCredentials: true };
  const first = (await h.raw('notification_claim', claimArgs)).job;
  assert.equal(first.attempts, 1);
  const key = { id: first.id, bindingId: first.bindingId, attempts: first.attempts, claimToken: first.claimToken };
  assert.equal((await h.raw('notification_check', key)).allowed, true);
  assert.equal((await h.raw('notification_finish', { ...key, claimToken: randomUUID(), outcome: 'delivered' })).recorded, false);
  assert.equal((await h.raw('notification_finish', { ...key, outcome: 'retry' })).recorded, true);
  let q = (await h.db.query('SELECT state,attempts,payload,available_at FROM card_app.notification_outbox WHERE id=$1', [first.id])).rows[0];
  assert.equal(q.state, 'pending');
  assert.equal(q.attempts, 1);
  assert.equal(q.available_at.getTime() - h.time >= 1900 && q.available_at.getTime() - h.time < 2100, true);
  h.time += 2500;
  const second = (await h.raw('notification_claim', { ...claimArgs, claimToken: randomUUID() })).job;
  assert.equal(second.attempts, 2);
  assert.equal((await h.raw('notification_finish', { ...key, outcome: 'delivered' })).recorded, false);
  h.time += 30_001;
  await h.raw('notification_claim', { ...claimArgs, claimToken: randomUUID() });
  assert.equal((await h.raw('notification_finish', { id: second.id, bindingId: second.bindingId, attempts: 2, claimToken: second.claimToken, outcome: 'delivered' })).recorded, false);
  q = (await h.db.query('SELECT state,payload FROM card_app.notification_outbox WHERE id=$1', [first.id])).rows[0];
  assert.deepEqual(q, { state: 'unknown', payload: {} });
  assert.equal(h.outbound, 1, 'only the explicit test delivery was sent');
});

test('the same lead contact inputs and dynamic errors agree with the existing temporary SQLite store', async t => {
  const store = openLocalMerchantStore(':memory:');
  t.after(() => store.close());
  const owner = store.createMerchant('冻结资料名称');
  store.saveContact(owner.id, { name: '联系测试', phone: '13800138000', address: '测试地址', qrMediaId: '' });
  store.saveQuestionnaire(owner.id, { questions });
  const template = store.saveTemplate(owner.id, null, { name: '问卷测试名片', sections: {}, categories: [] });
  const localCard = store.publishCard(owner.id, template.id), visitor = store.createCardVisitor(localCard.card);
  const h = await harness(t), pg = await h.seed(), pgVisitor = await h.publicCall(() => h.api.createCardVisitor(pg.card));
  for (const value of [{}, { multiple: ['bad'] }, { multiple: ['第一'], message: 3 }, { multiple: ['第一'], unknown: 'x' }]) {
    let localError;
    try { store.submitCardContact(localCard.card, visitor.token, { revision: localCard.revision, submissionKey: 'cross-engine-key', answers: value }); }
    catch (caught) { localError = caught; }
    await assert.rejects(h.publicCall(() => h.api.submitCardContact(pg.card, pgVisitor.token, { revision: pg.revision, submissionKey: 'cross-engine-key', answers: value })),
      caught => caught.code === localError.code && caught.status === localError.status && caught.message === localError.message);
  }
  const local = store.submitCardContact(localCard.card, visitor.token, { revision: localCard.revision, submissionKey: 'cross-engine-key', answers });
  const remote = await h.publicCall(() => h.api.submitCardContact(pg.card, pgVisitor.token, { revision: pg.revision, submissionKey: 'cross-engine-key', answers }));
  assert.deepEqual({ ...remote, revision: '' }, { ...local, revision: '', contact: { ...local.contact, qrMediaId: pg.contact.qrMediaId } });
});

test('lost claim and finish responses replay the exact child envelopes without duplicate sending', async t => {
  const h = await harness(t), item = await h.seed();
  await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { enabled: true, groupName: '隔离群' }));
  const { token } = await h.publicCall(() => h.api.createCardVisitor(item.card));
  await h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: 'lost-response-key', answers }));
  const envelope = h.newEnvelope();
  const drain = () => h.run(serviceActor, () => h.api.drainNotifications(), envelope);
  h.loseNext('notification_claim');
  await assert.rejects(drain());
  assert.equal(h.outbound, 0);
  h.loseNext('notification_finish');
  await assert.rejects(drain());
  assert.equal(h.outbound, 1);
  assert.equal(await drain(), undefined);
  assert.equal(h.outbound, 1);
  assert.deepEqual((await h.db.query('SELECT state,attempts,payload FROM card_app.notification_outbox')).rows,
    [{ state: 'delivered', attempts: 1, payload: {} }]);
});

test('two isolated workers share the HMAC recipient limit of 20 including tests across binding rotations', async t => {
  const h = await harness(t), first = await h.seed(), second = await h.seed();
  const originalFetch = globalThis.fetch;
  let realFetchCalls = 0;
  globalThis.fetch = () => { realFetchCalls++; throw new Error('REAL_NETWORK_FORBIDDEN'); };
  t.after(() => { globalThis.fetch = originalFetch; });
  const webhookUrl = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=same_isolated_recipient_1234';
  for (const item of [first, second]) {
    const configured = await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { mode: 'wecom', revision: null, enabled: false, groupName: '同一隔离群', webhookUrl }));
    await h.run(item.owner, () => h.api.testNotification(item.id, configured.revision));
    await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { mode: 'wecom', revision: configured.revision, enabled: true, groupName: '同一隔离群' }));
  }
  for (let index = 0; index < 21; index++) {
    const item = index % 2 ? first : second;
    const { token } = await h.publicCall(() => h.api.createCardVisitor(item.card));
    await h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: `rate-limit-key-${index.toString().padStart(4, '0')}`, answers }));
  }
  const otherWorker = h.fork();
  await Promise.all([h.run(serviceActor, () => h.api.drainNotifications()), h.run(serviceActor, () => otherWorker.drainNotifications())]);
  assert.equal(h.outbound, 20, '2 test attempts plus 18 lead attempts use the shared recipient budget');
  assert.deepEqual((await h.db.query("SELECT state,count(*)::int AS n FROM card_app.notification_outbox WHERE kind='lead' GROUP BY state ORDER BY state")).rows,
    [{ state: 'delivered', n: 18 }, { state: 'pending', n: 3 }]);
  assert.equal((await h.db.query('SELECT count(DISTINCT rate_key)::int AS n FROM card_app.notification_attempts')).rows[0].n, 1);
  const settings = await h.run(first.owner, () => h.api.getNotificationSettings(first.id));
  await assert.rejects(h.run(first.owner, () => h.api.testNotification(first.id, settings.revision)), error('notification_rate_limited', 429));
  h.time += 60_001;
  await h.run(serviceActor, () => h.api.drainNotifications());
  assert.equal(h.outbound, 23);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.notification_attempts')).rows[0].n, 3);
  assert.equal(realFetchCalls, 0);
});

test('explicit retries are limited to 4 attempts at 2s, 10s, 60s; test retry and send timeout never auto-resend', async t => {
  const h = await harness(t, { sendNotification: async () => ({ outcome: 'retry' }) }), item = await h.seed();
  await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { enabled: true, groupName: '重试隔离群' }));
  const testSettings = await h.run(item.owner, () => h.api.testNotification(item.id));
  assert.equal(testSettings.lastTestResult, 'failed');
  const { token } = await h.publicCall(() => h.api.createCardVisitor(item.card));
  await h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: 'explicit-retry-key', answers }));
  for (const [index, delay] of [2000, 10_000, 60_000, null].entries()) {
    const before = h.outbound;
    await h.run(serviceActor, () => h.api.drainNotifications());
    assert.equal(h.outbound, before + 1);
    const row = (await h.db.query("SELECT state,attempts,payload,available_at FROM card_app.notification_outbox WHERE kind='lead'")).rows[0];
    assert.equal(row.attempts, index + 1);
    assert.equal(row.state, delay ? 'pending' : 'failed');
    if (delay) {
      assert.ok(Object.keys(row.payload).length > 0);
      assert.ok(Math.abs(row.available_at.getTime() - h.time - delay) < 100);
      await h.run(serviceActor, () => h.api.drainNotifications());
      assert.equal(h.outbound, before + 1, 'a pending backoff is not sent early');
      h.time += delay + 10;
    } else assert.deepEqual(row.payload, {});
  }
  assert.equal(h.outbound, 5, 'one non-retrying test and four bounded lead attempts');
  const noResponse = h.fork({ credentials: h.credentials, sendNotification: () => new Promise(() => {}) });
  h.time += 60_001;
  const unknown = await h.run(item.owner, () => noResponse.testNotification(item.id));
  assert.equal(unknown.lastTestResult, 'unknown');
  assert.deepEqual((await h.db.query("SELECT state,payload FROM card_app.notification_outbox WHERE kind='test' ORDER BY available_at DESC LIMIT 1")).rows[0], { state: 'unknown', payload: {} });
});

test('concurrent submissions stay unique, revoked visitors cannot replay, and stale binding results cannot alter a new test', async t => {
  const h = await harness(t), item = await h.seed();
  const configured = await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { enabled: true, groupName: '旧隔离群' }));
  const { token } = await h.publicCall(() => h.api.createCardVisitor(item.card));
  const values = await Promise.all(Array.from({ length: 5 }, (_, index) => h.publicCall(() => h.api.submitCardContact(item.card, token,
    { revision: item.revision, submissionKey: `concurrent-key-${index.toString().padStart(3, '0')}`, answers }))));
  assert.ok(values.every(value => value.contact.locked === false));
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.card_leads')).rows[0].n, 1);
  assert.equal((await h.db.query("SELECT count(*)::int AS n FROM card_app.notification_outbox WHERE kind='lead'")).rows[0].n, 1);
  const job = (await h.raw('notification_claim', { kind: 'test', merchantId: item.id, expectedBindingId: configured.revision,
    jobId: `test:${randomUUID()}`, claimToken: randomUUID(), canUseCredentials: true }, item.owner)).job;
  const replacement = await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { enabled: true, groupName: '新隔离群' }));
  assert.notEqual(replacement.revision, configured.revision);
  assert.equal((await h.raw('notification_check', { id: job.id, bindingId: job.bindingId, attempts: job.attempts, claimToken: job.claimToken })).allowed, false);
  await h.raw('notification_finish', { id: job.id, bindingId: job.bindingId, attempts: job.attempts, claimToken: job.claimToken, outcome: 'delivered' });
  assert.equal((await h.run(item.owner, () => h.api.getNotificationSettings(item.id))).lastTestResult, null);
  const oldQueue = (await h.db.query("SELECT state,payload FROM card_app.notification_outbox WHERE kind='lead'")).rows[0];
  assert.deepEqual(oldQueue, { state: 'cancelled', payload: {} });
  await h.db.query('UPDATE card_app.card_visitors SET revoked_at=$2 WHERE token_digest=$1', [digest(token), new Date(h.time).toISOString()]);
  await assert.rejects(h.publicCall(() => h.api.submitCardContact(item.card, token, { revision: item.revision, submissionKey: 'concurrent-key-000', answers })), error('card_visitor_required', 401));
  await assert.rejects(h.publicCall(() => h.api.getCardContact(item.card, token)), error('card_visitor_required', 401));
  await assert.rejects(h.raw('notification_get', { merchantId: item.id }, publicActor), error('merchant_session_required', 401));
});

test('engagement catalog has only frozen RPC/helper signatures, exact bodies, role guards and service-only ACLs', async t => {
  const h = await harness(t);
  const { rows } = await h.db.query(`SELECT n.nspname AS schema,p.proname AS name,pg_get_function_identity_arguments(p.oid) AS arguments,
    pg_get_function_result(p.oid) AS result,p.prokind AS kind,p.prosecdef AS "securityDefiner",p.proconfig AS config,l.lanname AS language,
    p.provolatile AS volatility,p.proisstrict AS strict,p.proparallel AS parallel,pg_get_functiondef(p.oid) AS definition,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC'
      ELSE pg_get_userbyid(x.grantee) END,'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type)
      FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) x),'[]'::jsonb) AS acl
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
    WHERE (n.nspname='card_app' AND p.proname ~ '^engagement_v1_') OR (n.nspname='public' AND p.proname ~ '^card_engagement_v1_')`);
  assert.equal(rows.length, 27);
  assert.equal(ENGAGEMENT_RPC_CONTRACT.length, 11);
  assert.equal(ENGAGEMENT_HELPER_CONTRACT.length, 16);
  assert.deepEqual(validateEngagementCatalog(rows), []);
  const changedAcl = structuredClone(rows);
  changedAcl[0].acl.push({ grantee: 'anon', privilege: 'EXECUTE', grantable: false });
  assert.ok(validateEngagementCatalog(changedAcl).some(value => value.endsWith('.acl')));
  const changedBody = structuredClone(rows);
  changedBody[0].definition += '\nSELECT 1;';
  assert.ok(validateEngagementCatalog(changedBody).some(value => value.endsWith('.definition')));
  await assert.rejects(h.db.transaction(async transaction => {
    await transaction.exec('SET LOCAL ROLE authenticated');
    await transaction.query("SELECT set_config('request.jwt.claim.role','authenticated',true)");
    await transaction.query("SELECT public.card_engagement_v1_contact_get('{}'::jsonb,'{}'::jsonb)");
  }), value => value.code === '42501');
  await assert.rejects(h.db.transaction(async transaction => {
    await transaction.exec('SET LOCAL ROLE service_role');
    await transaction.query("SELECT set_config('request.jwt.claim.role','authenticated',true)");
    await transaction.query("SELECT public.card_engagement_v1_contact_get('{}'::jsonb,'{}'::jsonb)");
  }), value => value.code === '42501' && value.message === 'CARD_ROLE_REQUIRED');
});

test('default WeCom fixture sender makes zero fetch calls and credentials corruption never starts a test attempt', async t => {
  const h = await harness(t), item = await h.seed();
  const webhookUrl = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=default_sender_synthetic_123';
  const settings = await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { mode: 'wecom', revision: null, enabled: false, groupName: '默认隔离群', webhookUrl }));
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = () => { fetchCalls++; throw new Error('REAL_NETWORK_FORBIDDEN'); };
  t.after(() => { globalThis.fetch = originalFetch; });
  const noSender = h.fork({ credentials: h.credentials });
  const result = await h.run(item.owner, () => noSender.testNotification(item.id, settings.revision));
  assert.equal(result.lastTestResult, 'failed');
  assert.equal(fetchCalls, 0);
  assert.equal(h.outbound, 0);
  const before = (await h.db.query('SELECT count(*)::int AS n FROM card_app.notification_attempts')).rows[0].n;
  await h.db.query("UPDATE card_app.notification_settings SET secret=decode(repeat('00',56),'hex') WHERE merchant_id=$1", [item.id]);
  await assert.rejects(h.run(item.owner, () => h.api.testNotification(item.id, settings.revision)), error('wecom_unavailable', 503));
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.notification_attempts')).rows[0].n, before);
});

test('post-lock notification reads take a fresh PostgreSQL function snapshot while the former STABLE body stays stale', async t => {
  const h = await harness(t), item = await h.seed();
  const configured = await h.run(item.owner, () => h.api.saveNotificationSettings(item.id, { enabled: true, groupName: '快照隔离群' }));
  const job = (await h.raw('notification_claim', { kind: 'test', merchantId: item.id, expectedBindingId: configured.revision,
    jobId: `test:${randomUUID()}`, claimToken: randomUUID(), canUseCredentials: true }, item.owner)).job;
  const args = { id: job.id, bindingId: job.bindingId, attempts: job.attempts, claimToken: job.claimToken };
  assert.equal((await h.raw('notification_check', args)).allowed, true);
  const { rows } = await h.db.query("SELECT pg_get_functiondef('public.card_engagement_v1_notification_check(jsonb,jsonb)'::regprocedure) AS definition");
  const stableDefinition = rows[0].definition.replace('public.card_engagement_v1_notification_check', 'public.engagement_test_stable_check')
    .replace(/LANGUAGE plpgsql\b/, 'LANGUAGE plpgsql STABLE');
  await h.db.exec(stableDefinition);
  await h.db.exec(`CREATE FUNCTION public.engagement_test_disable(p_merchant text) RETURNS boolean
    LANGUAGE plpgsql VOLATILE AS $$ BEGIN UPDATE card_app.merchants SET enabled=false WHERE id=p_merchant; RETURN true; END $$;
    GRANT EXECUTE ON FUNCTION public.engagement_test_stable_check(jsonb,jsonb),public.engagement_test_disable(text) TO service_role;`);
  const context = { actor: serviceActor, nowMs: h.time, clockSampleMs: Date.now() };
  const probe = (await h.db.transaction(async transaction => {
    await transaction.exec('SET LOCAL ROLE service_role');
    await transaction.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
    // One actual PostgreSQL statement supplies one caller snapshot. Its
    // materialized volatile mutation is executed before either read. The old
    // STABLE copy cannot see that change; the production VOLATILE RPC can.
    return transaction.query(`WITH changed AS MATERIALIZED (SELECT public.engagement_test_disable($1) AS disabled)
      SELECT changed.disabled,public.engagement_test_stable_check($2::jsonb,$3::jsonb) AS stale,
        public.card_engagement_v1_notification_check($2::jsonb,$3::jsonb) AS fresh FROM changed`,
      [item.id, JSON.stringify(context), JSON.stringify(args)]);
  })).rows[0];
  assert.deepEqual(probe, { disabled: true, stale: { allowed: true }, fresh: { allowed: false } });
  assert.equal(h.outbound, 0);
});

test('same-envelope notification inputs remain frozen after an uncommitted failure and seal matches its rate key', async t => {
  const h = await harness(t), item = await h.seed(), envelope = h.newEnvelope();
  const original = { mode: 'wecom', revision: null, enabled: false, groupName: '输入冻结隔离群',
    webhookUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=review_original_1234567890' };
  const save = input => h.run(item.owner, () => h.api.saveNotificationSettings(item.id, input), envelope);
  h.failNextBeforeCommit('notification_save');
  await assert.rejects(save(original), value => value.status === 503);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.notification_settings')).rows[0].n, 0);
  for (const changed of [
    { ...original, webhookUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=review_different_1234567890' },
    { ...original, groupName: '变更群名' }, { ...original, revision: randomUUID() },
  ]) await assert.rejects(save(changed), error('idempotency_conflict', 409));
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM card_app.notification_settings')).rows[0].n, 0);
  const result = await save(original);
  const stored = (await h.db.query("SELECT binding_id,encode(secret,'hex') AS secret,rate_key FROM card_app.notification_settings WHERE merchant_id=$1", [item.id])).rows[0];
  const recoveredWebhook = h.credentials.open(Buffer.from(stored.secret, 'hex'), item.id, stored.binding_id);
  assert.equal(recoveredWebhook, original.webhookUrl);
  assert.equal(h.credentials.rateKey(recoveredWebhook), stored.rate_key);
  const ciphertext = stored.secret;
  assert.equal((await save({ ...original, groupName: '  输入冻结隔离群  ', webhookUrl: ` ${original.webhookUrl} ` })).revision, result.revision,
    'equivalent normalized values replay the original accepted input');
  assert.equal((await h.db.query("SELECT encode(secret,'hex') AS secret FROM card_app.notification_settings WHERE merchant_id=$1", [item.id])).rows[0].secret, ciphertext);
  const second = await h.seed(), secondEnvelope = h.newEnvelope();
  h.failNextBeforeCommit('notification_save');
  const simulated = input => h.run(second.owner, () => h.api.saveNotificationSettings(second.id, input), secondEnvelope);
  await assert.rejects(simulated({ enabled: false, groupName: '模拟群' }), value => value.status === 503);
  await assert.rejects(simulated({ enabled: true, groupName: '模拟群' }), error('idempotency_conflict', 409));
  assert.equal(h.outbound, 0);
});
