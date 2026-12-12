import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { resolveUiConfigV2, validateUiConfigV2 } from '../../src/server/local-ui-config.mjs';
import { brandHeaderText as webBrand } from '../../src/admin-web/home-preview.js';
import { installWx, mountPage, deferred } from './scene-harness.mjs';
const require = createRequire(import.meta.url);
const mini = require('../../src/miniprogram/lib/ui-config');

test('brand header resolves custom, English, Chinese, then empty identically without shared merchant defaults', () => {
  for (const [config, hero, expected] of [
    [{ navBrandTitle: '  客户抬头  ' }, { englishName: 'CLIENT A', name: '甲' }, '客户抬头'],
    [{ navBrandTitle: ' ' }, { englishName: ' CLIENT A ', name: '甲' }, 'CLIENT A'],
    [{}, { englishName: '', name: ' 客户乙 ' }, '客户乙'],
    [{}, {}, ''],
  ]) {
    assert.equal(webBrand(config, { modules: { hero } }), expected);
    assert.equal(mini.brandHeaderText(config, { home: { modules: { hero } } }), expected);
    assert.equal(mini.brandHeaderText(config, hero), expected);
  }
  for (const input of [{}, { navBrandTitle: '' }, { navBrandTitle: '  客户抬头  ' }]) {
    assert.equal(mini.resolveUiConfigV2('merchant', input).navBrandTitle, resolveUiConfigV2('merchant', input).navBrandTitle);
  }
  assert.deepEqual(validateUiConfigV2({ navBrandTitle: '' }), { navBrandTitle: '' });
  assert.throws(() => validateUiConfigV2({ navBrandTitle: '长'.repeat(81) }));
  assert.throws(() => validateUiConfigV2({ navBrandTitle: 123 }));
  assert.throws(() => validateUiConfigV2({ navBrandTitle: '客户', privateNote: 'no' }));
});

test('owner refresh follows remote header changes and a late old account cannot overwrite the new account', async t => {
  let override = '甲抬头', english = 'CLIENT A', pending;
  installWx(t, async ({ path }) => {
    const other = path.includes('/accountB/');
    if (path.endsWith('/ui-config')) return !other && pending ? pending.promise : { config: { navBrandTitle: other ? '乙抬头' : override } };
    if (path.endsWith('/home')) return { home: { modules: { hero: { englishName: english, name: '甲品牌' } } } };
    return {};
  });
  const page = mountPage('pages/index/index.js'); page.live = true; page.loadCompany = async () => {};
  page.sessionToken = 'token-A'; await page.enterWorkspace('accountA'); assert.equal(page.data.brandHeaderText, '甲抬头');
  override = ''; await page.loadUiConfig(); assert.equal(page.data.brandHeaderText, 'CLIENT A');
  english = ''; await page.loadUiConfig(); assert.equal(page.data.brandHeaderText, '甲品牌');
  pending = deferred(); const late = page.loadUiConfig();
  page.sessionToken = 'token-B'; await page.enterWorkspace('accountB'); assert.equal(page.data.brandHeaderText, '乙抬头');
  pending.resolve({ config: { navBrandTitle: '迟到的甲' } }); await late; assert.equal(page.data.brandHeaderText, '乙抬头');
  page.resetLogin(); assert.equal(page.data.brandHeaderText, '');
});

test('guest header uses its frozen publication and is cleared when the publication becomes unavailable', t => {
  installWx(t, () => ({}));
  const page = mountPage('pages/card/index.js'); page.live = true; page.data.mode = 'guest';
  const projection = { schemaVersion: 2, revision: 'frozen', company: { home: { modules: { hero: { name: '中文客户', englishName: 'CLIENT' } }, moduleOrder: ['hero'] } }, uiConfig: { navBrandTitle: '发布抬头' }, products: [], assets: [], publicGroups: [], contact: { locked: true } };
  page.applyProjection(projection); assert.equal(page.data.brandHeaderText, '发布抬头');
  page.applyLiveConfig({ ...projection, uiConfig: { navBrandTitle: '后台后来修改' } }); assert.equal(page.data.brandHeaderText, '发布抬头');
  page.showCardError({ status: 404 }); assert.equal(page.data.brandHeaderText, '');
});
