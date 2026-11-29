import { randomUUID } from 'node:crypto';
import { createWeComWebhookSender, normalizeWeComWebhook } from './wecom-webhook.mjs';
import { isMerchantAvailable } from './local-ui-config.mjs';

export { createWeComWebhookSender } from './wecom-webhook.mjs';

const RETRY_DELAYS = [2000, 10_000, 60_000];
const ATTEMPT_TIMEOUT_MS = 5000;
const CLAIM_TIMEOUT_MS = 30_000;
const BATCH_SIZE = 20;
const MESSAGE_BYTES = 2048;
const minute = 60_000;
const CHANNEL_LIMIT_PER_MINUTE = 20;
const OUTCOMES = new Set(['delivered', 'retry', 'failed', 'unknown']);
const WECOM_FIELDS = new Set(['mode', 'revision', 'enabled', 'groupName', 'webhookUrl']);
const wecomDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai',
});

export function initializeLocalNotifications(database) {
  database.exec(
    'CREATE TABLE IF NOT EXISTS notification_settings (' +
      'merchant_id TEXT PRIMARY KEY NOT NULL REFERENCES merchants(id), ' +
      'binding_id TEXT UNIQUE NOT NULL, enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)), ' +
      'group_name TEXT NOT NULL, last_test_at INTEGER, last_test_result TEXT, ' +
      "mode TEXT NOT NULL DEFAULT 'simulated', secret BLOB, rate_key TEXT" +
    '); ' +
    'CREATE TABLE IF NOT EXISTS notification_outbox (' +
      'id TEXT PRIMARY KEY NOT NULL, merchant_id TEXT NOT NULL REFERENCES merchants(id), ' +
      'binding_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN (\'lead\', \'test\')), ' +
      'message TEXT NOT NULL, state TEXT NOT NULL ' +
        'CHECK (state IN (\'pending\', \'sending\', \'delivered\', \'failed\', \'unknown\', \'cancelled\')), ' +
      'attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL, claim_deadline INTEGER, ' +
      "last_attempt_at INTEGER, mode TEXT NOT NULL DEFAULT 'simulated'" +
    '); ' +
    'CREATE INDEX IF NOT EXISTS notification_outbox_due ON notification_outbox (state, available_at, id); ' +
    'CREATE INDEX IF NOT EXISTS notification_outbox_binding ON notification_outbox (binding_id, kind, state); ' +
    'CREATE INDEX IF NOT EXISTS notification_outbox_merchant ON notification_outbox (merchant_id, kind, state); ' +
    'CREATE TABLE IF NOT EXISTS notification_attempts (' +
      'binding_id TEXT NOT NULL, attempted_at INTEGER NOT NULL, rate_key TEXT' +
    '); ' +
    'CREATE INDEX IF NOT EXISTS notification_attempts_binding ON notification_attempts (binding_id, attempted_at); ' +
    'CREATE TABLE IF NOT EXISTS notification_simulated_receipts (' +
      'notification_id TEXT PRIMARY KEY NOT NULL REFERENCES notification_outbox(id), ' +
      'binding_id TEXT NOT NULL, received_at INTEGER NOT NULL' +
    ');',
  );
  const columns = [
    ['notification_settings', 'mode', "TEXT NOT NULL DEFAULT 'simulated'"],
    ['notification_settings', 'secret', 'BLOB'],
    ['notification_settings', 'rate_key', 'TEXT'],
    ['notification_outbox', 'mode', "TEXT NOT NULL DEFAULT 'simulated'"],
    ['notification_attempts', 'rate_key', 'TEXT'],
  ];
  // Existing databases and their receipts belong to the local simulator.
  database.exec('BEGIN IMMEDIATE');
  try {
    for (const [table, name, type] of columns) {
      if (!database.prepare('PRAGMA table_info(' + table + ')').all().some(column => column.name === name)) {
        database.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' ' + type);
      }
    }
    database.exec('CREATE INDEX IF NOT EXISTS notification_attempts_recipient ON notification_attempts ' +
      '(coalesce(rate_key, binding_id), attempted_at); COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function inline(text) {
  return String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
}

function truncateUtf8(text, limit) {
  if (Buffer.byteLength(text) <= limit) return text;
  const suffix = '…';
  const characters = [];
  let bytes = Buffer.byteLength(suffix);
  for (const character of text) {
    bytes += Buffer.byteLength(character);
    if (bytes > limit) break;
    characters.push(character);
  }
  return characters.join('') + suffix;
}

const DEFAULT_FIELD_LABELS = {
  businessType: '来访目的',
  requirement: '留言内容',
  quantity: '补充信息',
  contact: '联系方式',
};

function answerText(answer) {
  return inline(Array.isArray(answer) ? answer.join('、') : answer) || '未填写';
}

function leadMessage(lead) {
  const source = [truncateUtf8(inline(lead.cardName), 150), lead.card?.slice(-10)].filter(Boolean).join(' · ');
  const heading = [
    '名片工具 · 新留言',
    '账号：' + (truncateUtf8(inline(lead.merchantName), 150) || '名片工具'),
    '来源：' + (source || '名片工具'),
    '提交时间：' + wecomDate.format(lead.submittedAt) + '（北京时间）',
  ];
  const questions = new Map(lead.questions.map(question => [question.id, question.title]));
  const remaining = MESSAGE_BYTES - Buffer.byteLength(heading.join('\n')) - 1;
  const fields = Object.entries(DEFAULT_FIELD_LABELS).map(([id, fallback]) => [
    truncateUtf8(inline(questions.get(id)) || fallback, 72),
    answerText(lead.answers[id]),
    id,
  ]);
  const otherFields = [...questions].filter(([id]) => !Object.hasOwn(DEFAULT_FIELD_LABELS, id));
  const budgets = { businessType: 180, requirement: Math.max(300, remaining - 940), quantity: 150, contact: 200 };
  const details = fields.map(([label, value, id]) => label + '：' + truncateUtf8(value, budgets[id]));
  if (otherFields.length) details.push(...otherFields.map(([id, title]) => (
    truncateUtf8(inline(title), 72) + '：' + answerText(lead.answers[id])
  )));
  return truncateUtf8([...heading, ...details].join('\n'), MESSAGE_BYTES);
}

function syntheticMessage(groupName, time, mode) {
  if (mode === 'wecom') {
    return [
      '名片工具 · 群通知测试',
      '这是一条测试消息。收到后可在小程序开启留言通知。',
      '接收群：' + (groupName || '已绑定的 WeCom 群'),
      '测试时间：' + wecomDate.format(time) + '（北京时间）',
    ].join('\n');
  }
  return [
    '名片工具 · 群通知联调测试',
    '这是一条合成测试消息。',
    '模拟接收群：' + (groupName || '默认测试群'),
    '测试时间：' + new Date(time).toISOString(),
  ].join('\n');
}

export function localNotifications(database, { transaction, StoreError, now = Date.now, sendNotification, credentials, wecomFetch }) {
  let worker;
  const getSettings = database.prepare('SELECT * FROM notification_settings WHERE merchant_id = ?');
  const bindingById = database.prepare(
    'SELECT s.enabled, m.enabled AS merchantEnabled, m.expire_at AS expireAt FROM notification_settings s JOIN merchants m ON m.id = s.merchant_id ' +
    'WHERE s.binding_id = ? AND s.merchant_id = ?',
  );
  function activeBinding(bindingId, merchantId) {
    const row = bindingById.get(bindingId, merchantId);
    return row && isMerchantAvailable({ enabled: row.merchantEnabled, expireAt: row.expireAt }, now()) ? row : undefined;
  }
  const counts = database.prepare(
    'SELECT state, COUNT(*) AS count FROM notification_outbox WHERE merchant_id = ? AND mode = ? AND kind = \'lead\' GROUP BY state',
  );
  const recentAttempts = database.prepare(
    'SELECT COUNT(*) AS count FROM notification_attempts WHERE coalesce(rate_key, binding_id) = ? AND attempted_at > ?',
  );
  const addAttempt = database.prepare('INSERT INTO notification_attempts (binding_id, attempted_at, rate_key) VALUES (?, ?, ?)');

  function bindingStatus(row, enabled) {
    if (!row) return 'unconfigured';
    if (row.mode === 'simulated' && !enabled) return 'unconfigured';
    if (row.mode === 'wecom' && !credentials?.open(row.secret, row.merchant_id, row.binding_id)) return 'unavailable';
    if (row.last_test_result === 'succeeded') return 'verified';
    return row.last_test_result ? 'failed' : 'unverified';
  }

  function getNotificationSettings(merchantId) {
    const row = getSettings.get(merchantId);
    const mode = row?.mode ?? 'simulated';
    const lastTestResult = row?.last_test_result ?? null;
    const enabled = row?.enabled === 1;
    const status = bindingStatus(row, enabled);
    const delivery = { pending: 0, delivered: 0, failed: 0, unknown: 0 };
    for (const { state, count } of counts.all(merchantId, mode)) {
      if (state === 'sending') delivery.pending += count;
      else if (Object.hasOwn(delivery, state)) delivery[state] += count;
    }
    return {
      mode, enabled, groupName: row?.group_name ?? '', status,
      canBindWeCom: Boolean(credentials), revision: row?.binding_id ?? null,
      lastTestAt: row?.last_test_at == null ? null : new Date(row.last_test_at).toISOString(),
      lastTestResult, delivery,
    };
  }

  function saveNotificationSettings(merchantId, input) {
    if (input.mode === 'wecom') return saveWeComSettings(merchantId, input);
    if (typeof input.enabled !== 'boolean' || typeof input.groupName !== 'string'
      || input.groupName.trim().length > 80 || Object.keys(input).some(key => !['enabled', 'groupName'].includes(key))) {
      throw new StoreError('invalid_notification_settings', 400, '配置需要启用状态和不超过 80 个字符的模拟群名称。');
    }
    const groupName = inline(input.groupName);
    return transaction(() => {
      const previous = getSettings.get(merchantId);
      if (previous?.mode === 'wecom') throw settingsChanged();
      if (previous?.enabled === Number(input.enabled) && previous.group_name === groupName) {
        return getNotificationSettings(merchantId);
      }
      database.prepare(
        'INSERT INTO notification_settings (merchant_id, binding_id, enabled, group_name) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT (merchant_id) DO UPDATE SET binding_id = excluded.binding_id, enabled = excluded.enabled, ' +
          'group_name = excluded.group_name, last_test_at = NULL, last_test_result = NULL',
      ).run(merchantId, randomUUID(), Number(input.enabled), groupName);
      if (previous) cancelPending(previous.binding_id);
      return getNotificationSettings(merchantId);
    });
  }

  const settingsChanged = () => new StoreError('notification_changed', 409, '通知设置已更新，请刷新页面后再操作。');
  const wecomUnavailable = () => new StoreError('wecom_unavailable', 503, 'WeCom 通道暂不可用，请联系平台管理员。');

  function saveWeComSettings(merchantId, input) {
    const changingGroup = Object.hasOwn(input, 'webhookUrl');
    const { enabled, groupName } = input;
    if (typeof enabled !== 'boolean' || typeof groupName !== 'string' || groupName.trim().length > 80
      || Object.keys(input).some(key => !WECOM_FIELDS.has(key)) || (changingGroup && enabled)) {
      throw new StoreError('invalid_notification_settings', 400, '保存接收群后，请先测试再开启通知。');
    }
    if (!credentials) throw wecomUnavailable();
    const configuredWebhook = changingGroup ? normalizeWeComWebhook(input.webhookUrl) : null;
    if (changingGroup && !configuredWebhook) {
      throw new StoreError('invalid_wecom_address', 400, '请粘贴 WeCom 群机器人生成的完整地址。');
    }
    return transaction(() => {
      const previous = getSettings.get(merchantId);
      if (input.revision !== (previous?.binding_id ?? null)) throw settingsChanged();
      if (!changingGroup && previous?.mode !== 'wecom') {
        throw new StoreError('notification_not_bound', 409, '请先绑定接收群。');
      }
      if (!changingGroup && enabled && previous.last_test_result !== 'succeeded') {
        throw new StoreError('notification_test_required', 409, '请先发送测试消息并确认群内收到。');
      }
      const webhook = configuredWebhook ?? credentials.open(previous.secret, merchantId, previous.binding_id);
      if (!webhook) throw wecomUnavailable();
      const name = changingGroup ? inline(groupName) : previous.group_name;
      if (!changingGroup && previous.enabled === Number(enabled)) return getNotificationSettings(merchantId);
      const bindingId = randomUUID();
      database.prepare(`
        INSERT INTO notification_settings (merchant_id, binding_id, enabled, group_name, mode, secret, rate_key, last_test_at, last_test_result)
        VALUES (?, ?, ?, ?, 'wecom', ?, ?, ?, ?)
        ON CONFLICT (merchant_id) DO UPDATE SET binding_id = excluded.binding_id, enabled = excluded.enabled,
          group_name = excluded.group_name, mode = excluded.mode, secret = excluded.secret, rate_key = excluded.rate_key,
          last_test_at = excluded.last_test_at, last_test_result = excluded.last_test_result
      `).run(merchantId, bindingId, Number(enabled), name, credentials.seal(webhook, merchantId, bindingId),
        credentials.rateKey(webhook), changingGroup ? null : previous.last_test_at, changingGroup ? null : previous.last_test_result);
      if (previous) cancelPending(previous.binding_id);
      return getNotificationSettings(merchantId);
    });
  }

  function cancelPending(bindingId) {
    database.prepare(
      'UPDATE notification_outbox SET state = \'cancelled\', message = \'\' WHERE binding_id = ? AND state = \'pending\'',
    ).run(bindingId);
  }

  // A lead calls this inside the same SQLite transaction that saves its answers.
  function enqueueLeadNotification(merchantId, lead) {
    const settings = getSettings.get(merchantId);
    if (!settings?.enabled || activeBinding(settings.binding_id, merchantId)?.enabled !== 1) return;
    database.prepare(
      'INSERT INTO notification_outbox (id, merchant_id, binding_id, kind, message, state, available_at, mode) ' +
      'VALUES (?, ?, ?, \'lead\', ?, \'pending\', ?, ?) ON CONFLICT (id) DO NOTHING',
    ).run('lead:' + lead.id, merchantId, settings.binding_id, leadMessage(lead), now(), settings.mode);
  }

  function recoverUncertain(time) {
    database.prepare('DELETE FROM notification_attempts WHERE attempted_at <= ?').run(time - minute);
    const rows = database.prepare(
      'UPDATE notification_outbox SET state = \'unknown\', claim_deadline = NULL, message = \'\' ' +
      'WHERE state = \'sending\' AND claim_deadline <= ? RETURNING kind, binding_id, last_attempt_at',
    ).all(time);
    for (const row of rows) {
      if (row.kind === 'test') {
        database.prepare('UPDATE notification_settings SET last_test_at = ?, last_test_result = \'unknown\' WHERE binding_id = ?')
          .run(row.last_attempt_at, row.binding_id);
      }
    }
  }

  function claimLead() {
    return transaction(() => {
      const time = now();
      recoverUncertain(time);
      database.prepare(
        'UPDATE notification_outbox SET state = \'cancelled\', message = \'\' ' +
        'WHERE state = \'pending\' AND NOT EXISTS (' +
          'SELECT 1 FROM notification_settings s JOIN merchants m ON m.id = s.merchant_id ' +
          'WHERE s.binding_id = notification_outbox.binding_id AND s.enabled = 1 AND m.enabled = 1 ' +
          "AND (m.expire_at IS NULL OR m.expire_at = '' OR julianday(m.expire_at) > julianday(?))" +
        ')',
      ).run(new Date(time).toISOString());
      const job = database.prepare(
        'SELECT q.*, s.group_name, s.rate_key FROM notification_outbox q JOIN notification_settings s ON s.binding_id = q.binding_id ' +
        "WHERE q.kind = 'lead' AND q.state = 'pending' AND q.available_at <= ? AND (q.mode = 'simulated' OR ? = 1) AND (" +
          'SELECT COUNT(*) FROM notification_attempts a WHERE coalesce(a.rate_key, a.binding_id) = coalesce(s.rate_key, s.binding_id) AND a.attempted_at > ?' +
        ') < ? ORDER BY q.available_at, q.id LIMIT 1',
      ).get(time, Number(Boolean(credentials)), time - minute, CHANNEL_LIMIT_PER_MINUTE);
      if (!job) return null;
      database.prepare(
        'UPDATE notification_outbox SET state = \'sending\', attempts = attempts + 1, last_attempt_at = ?, claim_deadline = ? WHERE id = ?',
      ).run(time, time + CLAIM_TIMEOUT_MS, job.id);
      addAttempt.run(job.binding_id, time, job.rate_key);
      return { ...job, attempts: job.attempts + 1 };
    });
  }

  function claimTest(merchantId, revision) {
    return transaction(() => {
      const time = now();
      recoverUncertain(time);
      const settings = getSettings.get(merchantId);
      if (!settings || !activeBinding(settings.binding_id, merchantId) || (settings.mode === 'simulated' && !settings.enabled)) {
        throw new StoreError('notification_not_enabled', 409, '请先启用并保存模拟通知设置。');
      }
      const { binding_id, group_name, mode, rate_key } = settings;
      if (revision !== undefined && revision !== binding_id) throw settingsChanged();
      if (mode === 'wecom') {
        if (revision !== binding_id) throw settingsChanged();
        if (!credentials?.open(settings.secret, merchantId, binding_id)) throw wecomUnavailable();
      }
      if (database.prepare(
        'SELECT 1 FROM notification_outbox WHERE binding_id = ? AND kind = \'test\' AND state = \'sending\'',
      ).get(binding_id)) {
        throw new StoreError('notification_test_running', 409, '测试通知正在发送，请稍后查看结果。');
      }
      const recent = recentAttempts.get(rate_key ?? binding_id, time - minute).count;
      if (recent >= CHANNEL_LIMIT_PER_MINUTE) {
        throw new StoreError('notification_rate_limited', 429, '这一分钟内通知任务已满，请稍后再测试。');
      }
      const id = 'test:' + randomUUID();
      const message = syntheticMessage(group_name, time, mode);
      database.prepare(
        'INSERT INTO notification_outbox (id, merchant_id, binding_id, kind, message, state, attempts, available_at, last_attempt_at, claim_deadline, mode) ' +
        'VALUES (?, ?, ?, \'test\', ?, \'sending\', 1, ?, ?, ?, ?)',
      ).run(id, merchantId, binding_id, message, time, time, time + CLAIM_TIMEOUT_MS, mode);
      addAttempt.run(binding_id, time, rate_key);
      return { id, merchant_id: merchantId, binding_id, group_name, kind: 'test', attempts: 1, message, mode };
    });
  }

  const receiveSimulated = sendNotification ?? (({ id, destination }) => {
    database.prepare(
      'INSERT INTO notification_simulated_receipts (notification_id, binding_id, received_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT (notification_id) DO NOTHING',
    ).run(id, destination.bindingId, now());
    return { outcome: 'delivered' };
  });
  const receiveWeCom = createWeComWebhookSender({
    fetchImpl: wecomFetch,
    getWebhook(bindingId, merchantId) {
      const row = getSettings.get(merchantId);
      if (row?.mode === 'wecom' && row.binding_id === bindingId) {
        return credentials?.open(row.secret, merchantId, bindingId);
      }
      return null;
    },
  });

  async function deliver(job) {
    const binding = activeBinding(job.binding_id, job.merchant_id);
    if (!binding || (binding.enabled !== 1 && (job.kind === 'lead' || job.mode === 'simulated'))) {
      return 'cancelled';
    }
    const controller = new AbortController();
    let timer;
    try {
      const deadline = new Promise(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ outcome: 'unknown' });
        }, ATTEMPT_TIMEOUT_MS);
      });
      const receive = job.mode === 'wecom' ? receiveWeCom : receiveSimulated;
      const transport = Promise.resolve().then(() => receive({
        id: job.id, kind: job.kind, message: job.message, signal: controller.signal,
        destination: { groupName: job.group_name, merchantId: job.merchant_id, bindingId: job.binding_id },
      }));
      const result = await Promise.race([transport, deadline]);
      return OUTCOMES.has(result?.outcome) ? result.outcome : 'unknown';
    } catch {
      return 'unknown';
    } finally {
      clearTimeout(timer);
    }
  }

  function record(job, outcome) {
    return transaction(() => {
      const time = now();
      const bindingRemoved = outcome === 'retry' && job.kind === 'lead'
        && activeBinding(job.binding_id, job.merchant_id)?.enabled !== 1;
      const retry = outcome === 'retry' && !bindingRemoved && job.kind === 'lead' && job.attempts <= RETRY_DELAYS.length;
      const state = bindingRemoved ? 'cancelled' : retry ? 'pending' : outcome === 'retry' ? 'failed' : outcome;
      const available = retry ? time + RETRY_DELAYS[job.attempts - 1] : time;
      const result = database.prepare(
        'UPDATE notification_outbox SET state = ?, available_at = ?, claim_deadline = NULL, message = ? ' +
        'WHERE id = ? AND state = \'sending\' AND attempts = ?',
      ).run(state, available, retry ? job.message : '', job.id, job.attempts);
      if (result.changes && job.kind === 'test' && state !== 'cancelled') {
        const testResult = state === 'delivered' ? 'succeeded' : state;
        database.prepare('UPDATE notification_settings SET last_test_at = ?, last_test_result = ? WHERE binding_id = ?')
          .run(time, testResult, job.binding_id);
      }
    });
  }

  async function testNotification(merchantId, revision) {
    const job = claimTest(merchantId, revision);
    record(job, await deliver(job));
    const settings = getNotificationSettings(merchantId);
    if (job.mode === 'wecom' && settings.revision !== job.binding_id) throw settingsChanged();
    return settings;
  }

  function drainNotifications() {
    if (worker) return worker;
    worker = Promise.resolve().then(async () => {
      for (let count = 0; count < BATCH_SIZE; count += 1) {
        const job = claimLead();
        if (!job) return;
        record(job, await deliver(job));
      }
    }).finally(() => { worker = undefined; });
    return worker;
  }

  return { getNotificationSettings, saveNotificationSettings, enqueueLeadNotification, testNotification, drainNotifications };
}
