import { MerchantStoreError } from '../errors.mjs';
import { createLeadRules } from '../domain/leads.mjs';
import { ATTEMPT_TIMEOUT_MS, BATCH_SIZE, OUTCOMES, WECOM_FIELDS, inline, leadMessage, syntheticMessage } from '../domain/notifications.mjs';
import { normalizeWeComWebhook } from '../../wecom-webhook.mjs';
import { ENGAGEMENT_OPERATIONS } from './engagement-registry.mjs';
export { ENGAGEMENT_OPERATIONS, ENGAGEMENT_RPC_DESCRIPTORS } from './engagement-registry.mjs';

const changed = () => new MerchantStoreError('notification_changed', 409, '通知设置已更新，请刷新页面后再操作。');
const unavailable = () => new MerchantStoreError('wecom_unavailable', 503, 'WeCom 通道暂不可用，请联系平台管理员。');
const idempotencyConflict = () => new MerchantStoreError('idempotency_conflict', 409, '当前操作标识已用于其他请求，请重新发起操作。');
const invalidSettings = wecom => new MerchantStoreError('invalid_notification_settings', 400, wecom
  ? '保存接收群后，请先测试再开启通知。' : '配置需要启用状态和不超过 80 个字符的模拟群名称。');

export function createEngagementExtension(bus, { credentials, sendNotification } = {}) {
  const { readAnswers } = createLeadRules();
  const read = (operation, args) => bus.read(ENGAGEMENT_OPERATIONS[operation].name, args);
  const write = (operation, args, envelope) => bus.write(ENGAGEMENT_OPERATIONS[operation].name, args, { envelope });
  const child = (envelope, label) => ({ ...envelope, requestId: bus.id(envelope, label) });
  const visitor = token => ({ present: token !== undefined,
    digest: typeof token === 'string' && /^[\w-]{43}$/.test(token) ? bus.digest(token) : null });
  const merchant = value => {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!normalized || normalized.length > 128) throw new MerchantStoreError('invalid_input', 400, '账号 ID不能为空，且不能超过 128 个字符。');
    return normalized;
  };
  function settingsProjection(merchantId, { record: row, delivery }) {
    const mode = row?.mode ?? 'simulated', enabled = row?.enabled === true;
    let status;
    if (!row || mode === 'simulated' && !enabled) status = 'unconfigured';
    else if (mode === 'wecom' && !credentials?.open(Buffer.from(row.secretHex ?? '', 'hex'), merchantId, row.bindingId)) status = 'unavailable';
    else if (row.lastTestResult === 'succeeded') status = 'verified';
    else status = row.lastTestResult ? 'failed' : 'unverified';
    return { mode, enabled, groupName: row?.groupName ?? '', status, canBindWeCom: Boolean(credentials), revision: row?.bindingId ?? null,
      lastTestAt: row?.lastTestAtMs == null ? null : new Date(row.lastTestAtMs).toISOString(), lastTestResult: row?.lastTestResult ?? null, delivery };
  }
  async function existingFor(envelope, merchantId) {
    const holder = bus.memo(envelope, `settings:${merchantId}`, () => ({}));
    // Failed reads are deliberately not memoized, so a same-envelope replay can
    // recover an uncertain transport without changing sealed ciphertext.
    if (!holder.value) holder.value = await read('notification_get', { merchantId });
    return holder.value.record;
  }
  async function saveNotificationSettings(merchantId, input) {
    const id = merchant(merchantId), envelope = bus.newEnvelope();
    const wecom = input?.mode === 'wecom';
    const changingGroup = wecom && Object.hasOwn(input, 'webhookUrl');
    if (!input || typeof input.enabled !== 'boolean' || typeof input.groupName !== 'string' || input.groupName.trim().length > 80
      || Object.keys(input).some(key => wecom ? !WECOM_FIELDS.has(key) : !['enabled', 'groupName'].includes(key))
      || changingGroup && input.enabled) throw invalidSettings(wecom);
    if (wecom && !credentials) throw unavailable();
    const configuredWebhook = changingGroup ? normalizeWeComWebhook(input.webhookUrl) : null;
    if (changingGroup && !configuredWebhook) throw new MerchantStoreError('invalid_wecom_address', 400, '请粘贴 WeCom 群机器人生成的完整地址。');
    if (wecom && input.revision !== undefined && input.revision !== null && typeof input.revision !== 'string') throw changed();
    const inputDigest = bus.digest(JSON.stringify([id, wecom ? 'wecom' : 'simulated', input.enabled, inline(input.groupName),
      wecom && input.revision !== undefined, wecom ? input.revision ?? null : null, changingGroup,
      configuredWebhook === null ? null : bus.digest(configuredWebhook)]));
    const acceptedInput = bus.memo(envelope, 'notification-save-input', () => inputDigest);
    if (acceptedInput !== inputDigest) throw idempotencyConflict();
    const previous = await existingFor(envelope, id);
    if (!wecom && previous?.mode === 'wecom') throw changed();
    if (wecom && input.revision !== (previous?.bindingId ?? null)) throw changed();
    if (wecom && !changingGroup && previous?.mode !== 'wecom') throw new MerchantStoreError('notification_not_bound', 409, '请先绑定接收群。');
    if (wecom && !changingGroup && input.enabled && previous.lastTestResult !== 'succeeded') {
      throw new MerchantStoreError('notification_test_required', 409, '请先发送测试消息并确认群内收到。');
    }
    let secretHex = null, rateKey = null;
    const newBindingId = bus.id(envelope, 'notification-binding');
    if (wecom) {
      const webhook = configuredWebhook ?? credentials.open(Buffer.from(previous.secretHex ?? '', 'hex'), id, previous.bindingId);
      if (!webhook) throw unavailable();
      ({ secretHex, rateKey } = bus.memo(envelope, `seal:${id}`, () => ({
        secretHex: credentials.seal(webhook, id, newBindingId).toString('hex'), rateKey: credentials.rateKey(webhook),
      })));
    }
    const result = await write('notification_save', { merchantId: id, mode: wecom ? 'wecom' : 'simulated', enabled: input.enabled,
      groupName: wecom && !changingGroup ? previous.groupName : inline(input.groupName),
      expectedBindingId: previous?.bindingId ?? null, changingGroup, newBindingId, secretHex, rateKey }, envelope);
    return settingsProjection(id, result);
  }
  const jobKey = job => ({ id: job.id, bindingId: job.bindingId, attempts: job.attempts, claimToken: job.claimToken });
  async function deliver(job) {
    if (!(await read('notification_check', jobKey(job))).allowed) return 'cancelled';
    if (job.mode === 'wecom') {
      const { record } = await read('notification_get', { merchantId: job.merchantId });
      if (record?.bindingId !== job.bindingId) return 'cancelled';
      if (!credentials?.open(Buffer.from(record.secretHex ?? '', 'hex'), job.merchantId, job.bindingId)) return 'failed';
    }
    const controller = new AbortController();
    let timer;
    try {
      const deadline = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve({ outcome: 'unknown' }); }, ATTEMPT_TIMEOUT_MS); });
      // The explicit fixture never constructs the real WeCom network sender.
      const receive = sendNotification ?? (() => ({ outcome: job.mode === 'simulated' ? 'delivered' : 'failed' }));
      const transport = Promise.resolve().then(() => receive({ id: job.id, kind: job.kind,
        message: job.kind === 'lead' ? leadMessage(job.payload) : syntheticMessage(job.payload.groupName, job.payload.atMs, job.payload.mode),
        signal: controller.signal, destination: { groupName: job.groupName, merchantId: job.merchantId, bindingId: job.bindingId } }));
      const result = await Promise.race([transport, deadline]);
      return OUTCOMES.has(result?.outcome) ? result.outcome : 'unknown';
    } catch { return 'unknown'; }
    finally { clearTimeout(timer); }
  }
  async function claim(envelope, args, label) {
    const holder = bus.memo(envelope, `job:${label}`, () => ({}));
    if (!Object.hasOwn(holder, 'value')) holder.value = await write('notification_claim', args, child(envelope, `claim:${label}`));
    return holder.value.job;
  }
  async function finish(envelope, job) {
    const holder = bus.memo(envelope, `outcome:${job.id}:${job.attempts}`, () => ({}));
    // A transport error in the authorization reads happens before sending and
    // can be retried. Once sending starts, deliver always resolves an outcome.
    holder.pending ??= deliver(job).catch(error => { delete holder.pending; throw error; });
    const outcome = await holder.pending;
    await write('notification_finish', { ...jobKey(job), outcome }, child(envelope, `finish:${job.id}:${job.attempts}`));
  }
  let worker;
  const methods = {
    async createCardVisitor(card) {
      const envelope = bus.newEnvelope();
      await write('visitor_create', { card, visitorDigest: bus.digest(envelope.token) }, envelope);
      return { token: envelope.token };
    },
    getCardContact(card, token, expectedRevision = null) { return read('contact_get', { card, visitor: visitor(token), expectedRevision }); },
    async submitCardContact(card, token, { revision, submissionKey, answers }) {
      const envelope = bus.newEnvelope(), v = visitor(token);
      const args = { card, visitor: v, revision: typeof revision === 'string' ? revision : null,
        submissionKey: typeof submissionKey === 'string' ? submissionKey : null };
      const prepared = await read('contact_prepare', args);
      const normalized = readAnswers(prepared.questions, answers);
      return write('contact_submit', { ...args, answers: normalized, leadId: bus.id(envelope, 'lead') }, envelope);
    },
    async readCardContactQr(card, token, expectedRevision = null) {
      const { ref } = await read('contact_qr_ref', { card, visitor: visitor(token), expectedRevision });
      const result = await bus.readBlob(ref);
      return { contentType: result.contentType, bytes: result.bytes.length, content: result.bytes };
    },
    async getNotificationSettings(merchantId) { const id = merchant(merchantId); return settingsProjection(id, await read('notification_get', { merchantId: id })); },
    saveNotificationSettings,
    async enqueueLeadNotification(merchantId, lead) {
      await write('notification_enqueue', { merchantId: merchant(merchantId), leadId: lead?.id }, bus.newEnvelope());
    },
    async testNotification(merchantId, revision) {
      const id = merchant(merchantId), envelope = bus.newEnvelope();
      const { record } = await read('notification_get', { merchantId: id });
      if (record?.mode === 'wecom') {
        if (revision !== record.bindingId) throw changed();
        if (!credentials?.open(Buffer.from(record.secretHex ?? '', 'hex'), id, record.bindingId)) throw unavailable();
      }
      const job = await claim(envelope, { kind: 'test', merchantId: id, expectedBindingId: revision ?? null,
        jobId: `test:${bus.id(envelope, 'notification-test')}`, claimToken: bus.id(envelope, 'test-fence'), canUseCredentials: Boolean(credentials) }, 'test');
      if (job) await finish(envelope, job);
      const settings = await methods.getNotificationSettings(id);
      if (job?.mode === 'wecom' && settings.revision !== job.bindingId) throw changed();
      return settings;
    },
    drainNotifications() {
      if (worker) return worker;
      const envelope = bus.newEnvelope();
      worker = Promise.resolve().then(async () => {
        for (let count = 0; count < BATCH_SIZE; count += 1) {
          const job = await claim(envelope, { kind: 'lead', merchantId: null, expectedBindingId: null,
            jobId: bus.id(envelope, `lead-claim:${count}`), claimToken: bus.id(envelope, `lead-fence:${count}`), canUseCredentials: Boolean(credentials) }, `lead:${count}`);
          if (!job) return;
          await finish(envelope, job);
        }
      }).finally(() => { worker = undefined; });
      return worker;
    },
  };
  return Object.freeze({ methods: Object.freeze(methods) });
}
