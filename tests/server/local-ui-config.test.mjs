import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMerchantAvailable, isMerchantExpired, resolveUiConfig, validateExpireAt, validateSceneType, validateUiConfig } from '../../src/server/local-ui-config.mjs';

const merchant = {
  tabs: { company: '介绍', products: '展示', contact: '联系' },
  introModules: { intro: '关于我们', services: '主营业务', series: '主打款式', cases: '工厂实力', qualifications: '合作须知' },
  showcase: { showCode: true, codeLabel: '款号', codePlaceholder: '例如：C123', searchPlaceholder: '搜索款式名称或款号' },
  contact: { cardStyle: 'company', questionnaireMode: 'required' },
};
const personal = {
  tabs: { company: '首页', products: '作品集', contact: '联系' },
  introModules: { intro: '关于我', services: '擅长领域', series: '精选作品', cases: '项目经历', qualifications: '合作流程' },
  showcase: { showCode: false, codeLabel: '编号', codePlaceholder: '选填', searchPlaceholder: '搜索作品名称或标签' },
  contact: { cardStyle: 'personal', questionnaireMode: 'off' },
};

test('scene presets match the mini-program keys and safely resolve legacy and partial configuration', () => {
  assert.deepEqual(resolveUiConfig('merchant'), merchant);
  assert.deepEqual(resolveUiConfig('personal'), personal);
  for (const scene of [undefined, null, '', 'unknown']) {
    for (const raw of [undefined, null, '', '{broken', 'null', '[]', [], 12]) {
      assert.deepEqual(resolveUiConfig(scene, raw), merchant);
    }
  }
  const raw = { tabs: { company: '  自定义  ' }, showcase: { showCode: false }, contact: { questionnaireMode: 'optional' } };
  assert.deepEqual(resolveUiConfig(null, JSON.stringify(raw)), {
    ...merchant, tabs: { ...merchant.tabs, company: '自定义' }, showcase: { ...merchant.showcase, showCode: false },
    contact: { ...merchant.contact, questionnaireMode: 'optional' },
  });
  assert.equal(resolveUiConfig('merchant', { contact: { questionnaireMode: 'bad' } }).contact.questionnaireMode, 'required');
  const first = resolveUiConfig('merchant');
  first.contact.questionnaireMode = 'off';
  first.tabs.company = '污染';
  assert.deepEqual(resolveUiConfig('merchant'), merchant);
  assert.equal({}.polluted, undefined);
});

test('configuration writes reject unknown keys, invalid enums, types and excessive labels', () => {
  assert.equal(validateSceneType(), 'merchant');
  assert.equal(validateSceneType('personal'), 'personal');
  for (const value of [null, '', 'company', false, 1]) assert.throws(() => validateSceneType(value), { status: 400 });
  assert.equal(validateUiConfig(null), null);
  assert.deepEqual(validateUiConfig({ tabs: { company: '  作者首页 ' }, showcase: { showCode: false } }), {
    tabs: { company: '作者首页' }, showcase: { showCode: false },
  });
  for (const value of [
    'null', [], 0, { unknown: {} }, { tabs: null }, { tabs: [] }, { tabs: { intro: '错误内部键' } },
    { tabs: { company: '' } }, { tabs: { company: '字'.repeat(21) } }, { showcase: { showCode: 'false' } },
    { showcase: { codeLabel: 1 } }, { showcase: { codePlaceholder: '字'.repeat(101) } },
    { showcase: { searchPlaceholder: '字'.repeat(101) } }, { introModules: { intro: '字'.repeat(21) } },
    { contact: { cardStyle: 'merchant' } }, { contact: { questionnaireMode: 'disabled' } },
    JSON.parse('{"__proto__":{"polluted":true}}'), JSON.parse('{"tabs":{"constructor":"bad"}}'),
  ]) assert.throws(() => validateUiConfig(value), { status: 400 }, JSON.stringify(value));
});

test('expiry uses strict timezone-aware calendar dates and the injected inclusive boundary', () => {
  assert.equal(validateExpireAt(null), null);
  assert.equal(validateExpireAt('2026-12-01T08:00:00+08:00'), '2026-12-01T00:00:00.000Z');
  assert.equal(validateExpireAt('2028-02-29T00:00:00Z'), '2028-02-29T00:00:00.000Z');
  for (const value of ['', 1, false, '2026-12-01', '2026-12-01T00:00:00', '2026-02-30T00:00:00Z',
    '2026-02-29T00:00:00Z', '2026-12-01T24:00:00Z', '2026-12-01T00:00:60Z', 'invalid']) {
    assert.throws(() => validateExpireAt(value), { status: 400 }, String(value));
  }
  const expiry = '2026-12-01T00:00:00.000Z', time = Date.parse(expiry);
  assert.equal(isMerchantExpired(null, time), false);
  assert.equal(isMerchantExpired(expiry, time - 1), false);
  assert.equal(isMerchantExpired(expiry, time), true);
  assert.equal(isMerchantExpired(expiry, time + 1), true);
  assert.equal(isMerchantExpired('invalid', time), true);
  assert.equal(isMerchantAvailable({ enabled: true, expireAt: null }, time), true);
  assert.equal(isMerchantAvailable({ enabled: false, expireAt: null }, time), false);
  assert.equal(isMerchantAvailable({ enabled: 1, expireAt: expiry }, time), false);
});
