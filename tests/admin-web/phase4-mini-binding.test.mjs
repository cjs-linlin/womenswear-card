import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from '../support/ui3-http-fixture.mjs';
import { installWx, mountPage, mountComponent, until, event } from '../miniprogram/scene-harness.mjs';
import { AdminContentSession } from '../../src/admin-web/admin-api.js';

for (const kind of ['sqlite', 'pglite']) test(`P4 ${kind} admin builds new account → mini old identity revoked → invite login → home/header read`, async t => {
  const h = await fixture(t, kind);
  installWx(t, async ({ path, method, token, data }) => {
    const response = await fetch(h.origin + path, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, body: await response.json() };
  });
  let loginAttempt = 0; globalThis.wx.login = options => options.success({ code: 'synthetic-mini-login-' + (++loginAttempt) });
  const page = mountPage('pages/index/index.js'); page.live = true;
  await page.login(); assert.equal(page.merchantId, h.id); assert.equal(page.data.workspace, true);

  const merchant = await h.admin('/api/admin/merchants', { method: 'POST', body: { name: '客户乙验收账号' }, status: 201 });
  const content = new AdminContentSession(merchant.id, (path, options) => h.admin(path, options));
  await content.load(); await content.write('uiConfig', { navBrandTitle: '客户乙专属抬头' });
  await content.write('home.module', { moduleId: 'hero', module: { enabled: true, name: '客户乙中文品牌', englishName: 'CLIENT B', slogan: '后台代建立即回读', description: '', mediaIds: [] } });
  const invite = await h.admin(`/api/admin/merchants/${merchant.id}/invites`, { method: 'POST', status: 201 });
  const oldToken = page.sessionToken;
  await h.admin(`/api/admin/merchants/${h.id}/unbind`, { method: 'POST', body: {} });
  await page.loadUiConfig(); assert.equal(page.data.workspace, false); assert.equal(page.data.brandHeaderText, '');
  await h.request('/api/auth/session', { token: oldToken, status: 401 });
  await page.login(); assert.equal(page.data.inviteOpen, true, page.data.loginError);
  page.inputInvite(event({}, invite.code)); await page.bindInvite();
  assert.equal(page.data.workspace, true); assert.equal(page.data.inviteOpen, false);
  assert.equal(page.merchantId, merchant.id); assert.equal(page.data.brandHeaderText, '客户乙专属抬头');
  const manager = mountComponent('components/home-manager/index.js', { merchantId: merchant.id, sessionToken: page.sessionToken, uiConfig: page.data.uiConfig });
  manager.lifetimes.attached.call(manager); t.after(() => manager.lifetimes.detached.call(manager));
  await until(() => !manager.data.loading);
  assert.equal(manager.controller.state().record.home.modules.hero.name, '客户乙中文品牌');
  await content.load(); await content.write('uiConfig', { navBrandTitle: '' });
  await page.loadUiConfig(); assert.equal(page.data.brandHeaderText, 'CLIENT B');
});
