import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { test } from 'node:test';
import { MerchantStoreError, StorageConfigurationError } from '../../src/server/storage/errors.mjs';
import {
  BUSINESS_ERROR_TUPLES, ERROR_PROTOCOL_PREFIX, controlledRequestId,
  createBackendUnavailableError, decodeBusinessError,
} from '../../src/server/storage/cloudbase-pg/error-protocol.mjs';

const UUID = '774e1234-ecb8-4eda-9876-1234567890ab';
const SECRET = 'SYNTHETIC-SECRET-DO-NOT-ECHO';
const envelope = (code = 'card_revision_changed', messageKey = 'card_changed') => ERROR_PROTOCOL_PREFIX + JSON.stringify({ code, messageKey });
const payload = (message = envelope(), code = 'DATABASE_PT409') => ({ code, message, requestId: UUID });

test('error registry is immutable, unambiguous and excludes dynamic question messages', () => {
  assert.ok(Object.isFrozen(BUSINESS_ERROR_TUPLES));
  assert.ok(BUSINESS_ERROR_TUPLES.every(Object.isFrozen));
  assert.equal(new Set(BUSINESS_ERROR_TUPLES.map(tuple => `${tuple.code}/${tuple.messageKey}`)).size, BUSINESS_ERROR_TUPLES.length);
  assert.ok(BUSINESS_ERROR_TUPLES.every(tuple => !['invalid_card_option', 'invalid_card_answer', 'card_answer_required'].includes(tuple.code)));
  for (const code of new Set(BUSINESS_ERROR_TUPLES.map(tuple => tuple.code))) {
    const tuples = BUSINESS_ERROR_TUPLES.filter(tuple => tuple.code === code);
    assert.equal(tuples.length === 1, tuples.some(tuple => tuple.messageKey === 'default'), code);
    assert.equal(new Set(tuples.map(tuple => tuple.status)).size, 1, code);
  }
});

test('both exact gateway and raw PT envelopes reuse the existing error constructor and Chinese', () => {
  for (const code of ['DATABASE_PT409', 'PT409']) {
    const error = decodeBusinessError({ status: 409, payload: payload(envelope(), code) });
    assert.strictEqual(error.constructor, MerchantStoreError);
    assert.equal(error.name, 'MerchantStoreError');
    assert.equal(error.code, 'card_revision_changed');
    assert.equal(error.status, 409);
    assert.equal(error.message, '名片已更新，请核对后再继续。');
    assert.equal(error.requestId, UUID);
    assert.equal(error.cause, undefined);
  }
  const reverse = ERROR_PROTOCOL_PREFIX + '{ "messageKey" : "card_changed", "code" : "card_revision_changed" }';
  assert.equal(decodeBusinessError({ status: 409, payload: payload(reverse) }).code, 'card_revision_changed');
});

test('decoder preserves finite message variants and original uncommon statuses', () => {
  const cases = [
    ['identity_already_bound', 'identity_changed', 409, '账号信息已更新，请重新登录。'],
    ['invalid_input', 'product_image_count', 400, '请选择 1 至 9 项内容图片。'],
    ['media_too_large', 'platform_qr_limit', 413, '二维码图片不能超过 5 MB。'],
    ['unsupported_media', 'media_type', 415, '请上传 JPEG、PNG、WebP、GIF 图片或 MP4 视频。'],
    ['invalid_card_snapshot', 'default', 500, '名片历史版本数据不完整，配置迁移已停止。'],
    ['storage_closed', 'default', 503, '存储已关闭。'],
  ];
  for (const [code, messageKey, status, message] of cases) {
    const error = decodeBusinessError({ status, payload: payload(envelope(code, messageKey), `DATABASE_PT${status}`) });
    assert.equal(error.message, message);
    assert.equal(error.code, code);
    assert.equal(error.status, status);
  }
});

test('unknown versions, tuples, extra fields, duplicate keys and corrupted JSON fail closed', () => {
  const messages = [
    envelope().replace('V1:', 'V2:'), envelope('unknown', 'default'), envelope('card_revision_changed', 'default'),
    envelope('invalid_card_option', 'default'), ERROR_PROTOCOL_PREFIX + '{"code":"card_revision_changed","messageKey":"card_changed","detail":"x"}',
    ERROR_PROTOCOL_PREFIX + '{"code":"card_revision_changed","code":"card_revision_changed","messageKey":"card_changed"}',
    ERROR_PROTOCOL_PREFIX + '{"code":"card_revision_changed","messageKey":null}',
    ERROR_PROTOCOL_PREFIX + '["card_revision_changed","card_changed"]', ERROR_PROTOCOL_PREFIX + 'null',
    envelope() + '{}', envelope().slice(0, -1), ERROR_PROTOCOL_PREFIX + ' '.repeat(2049) + '{}',
    ERROR_PROTOCOL_PREFIX + '{"code":"' + '中'.repeat(700) + '","messageKey":"default"}', SECRET,
  ];
  for (const message of messages) assert.equal(decodeBusinessError({ status: 409, payload: payload(message) }), null);
});

test('HTTP, SQLSTATE and gateway code must agree exactly without searching nested metadata', () => {
  for (const code of ['DATABASE_DATABASE_PT409', 'XXPT409', 'DATABASE_PT0409', 'DATABASE_PT400', 'DATABASE_23505', 'DATABASE_PGRST202', 'MISSING_CREDENTIALS', 'INVALID_CREDENTIALS']) {
    assert.equal(decodeBusinessError({ status: 409, payload: payload(envelope(), code) }), null);
  }
  for (const status of [200, 204, 206, 400, 401, 404, 503, '409', undefined]) {
    assert.equal(decodeBusinessError({ status, payload: payload() }), null);
  }
  assert.equal(decodeBusinessError({ status: 409, payload: { error: payload() } }), null);
  for (const value of [null, [], SECRET, 7]) assert.equal(decodeBusinessError({ status: 409, payload: value }), null);
});

test('request identifiers accept only complete UUID values', () => {
  assert.equal(controlledRequestId(UUID), UUID);
  for (const value of [SECRET, UUID + '\n', ' ' + UUID, { value: UUID }, null, 4]) {
    assert.equal(controlledRequestId(value), undefined);
    assert.equal(decodeBusinessError({ status: 409, payload: { ...payload(), requestId: value } }).requestId, undefined);
  }
});

test('controlled errors do not retain raw payload, diagnostics, cause or arbitrary reason', () => {
  const error = decodeBusinessError({ status: 409, payload: { ...payload(), details: SECRET, hint: SECRET, cause: SECRET, diagnostic: SECRET } });
  const fallback = createBackendUnavailableError(SECRET, SECRET);
  assert.ok(fallback instanceof StorageConfigurationError);
  assert.ok(fallback instanceof MerchantStoreError);
  assert.equal(fallback.code, 'storage_backend_unavailable');
  assert.equal(fallback.status, 503);
  assert.equal(fallback.message, '所选存储后端暂不可用。');
  assert.equal(fallback.reason, 'protocol');
  for (const value of [error, fallback]) {
    for (const rendered of [String(value), JSON.stringify(value), inspect(value, { showHidden: true }), value.stack]) {
      assert.equal(rendered.includes(SECRET), false);
    }
    assert.equal(value.cause, undefined);
  }
  const throwingPayload = { get code() { throw new Error(SECRET); } };
  assert.equal(decodeBusinessError({ status: 409, payload: throwingPayload }), null);
});
