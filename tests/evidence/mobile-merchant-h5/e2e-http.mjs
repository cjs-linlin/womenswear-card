import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { garmentPng } from './fixture-image.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = resolve(root, 'tests/evidence/mobile-merchant-h5');
await mkdir(resolve(root, '.tmp/mobile-merchant-h5'), { recursive: true });
const directory = await mkdtemp(resolve(root, '.tmp/mobile-merchant-h5/http-e2e-'));
const filename = join(directory, 'business.sqlite');
const admin = { username: 'isolated-h5-administrator', password: 'IsolatedAdmin@2026!' };
const loginA = { phone: '13600136000', password: 'TenantA-local-2026!' };
const loginB = { phone: '13700137000', password: 'TenantB-local-2026!' };
let clock = Date.parse('2026-12-12T04:00:00.000Z');
const options = { filename, port: 0, now: () => clock, authMode: 'development', storageBackend: 'sqlite', storageEnvironment: {}, adminConfiguration: { ...admin, sessionFilename: join(directory, 'administrator.sqlite') } };
let service = await startLocalMerchantServer(options);
const checks = [];
async function send(path, { method = 'GET', body, cookie = '', multipart, origin = service.url, headers = {} } = {}) {
  const response = await fetch(service.url + path, { method, headers: { ...(origin === null ? {} : { Origin: origin }), ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined || multipart ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: multipart || (body === undefined ? undefined : JSON.stringify(body)) });
  const bytes = Buffer.from(await response.arrayBuffer());
  let data; try { data = JSON.parse(bytes.toString()); } catch {}
  return { status: response.status, data, bytes, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] || '' };
}
async function ok(path, input, expected = 200) { const result = await send(path, input); assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data)}`); return result; }
const post = (body, cookie = '') => ({ method: 'POST', body, cookie });
const put = (body, cookie) => ({ method: 'PUT', body, cookie });
function record(name) { checks.push(name); }
async function upload(cookie, variant) {
  const form = new FormData(); form.append('kind', 'image'); form.append('file', new Blob([garmentPng({ width: 180, height: 240, variant })], { type: 'image/png' }), `synthetic-${variant}.png`);
  return (await ok('/api/mobile/media/upload', { method: 'POST', multipart: form, cookie }, 201)).data;
}
try {
  const auth = await ok('/api/admin/auth/login', post(admin));
  const adminCookie = auth.cookie;
  const a = (await ok('/api/admin/merchants', post({ name: 'HTTP验收商家A' }, adminCookie), 201)).data;
  const b = (await ok('/api/admin/merchants', post({ name: 'HTTP验收商家B' }, adminCookie), 201)).data;
  for (const [merchant, login] of [[a, loginA], [b, loginB]]) {
    const path = `/api/admin/merchants/${merchant.id}/mobile-credentials`;
    assert.equal((await ok(path, { cookie: adminCookie })).data.configured, false);
    const summary = (await ok(path, put(login, adminCookie))).data;
    assert.equal(summary.phone, login.phone); assert.equal(summary.configured, true);
    assert.ok(!/password|verifier|epoch|token/i.test(JSON.stringify(summary)));
  }
  record('总控实际Cookie登录、创建两商家、设置并读取手机登录摘要');
  const failed = await send('/api/mobile/auth/login', post({ ...loginA, password: 'wrong-local-password' }));
  const unknown = await send('/api/mobile/auth/login', post({ ...loginA, phone: '13500135000' }));
  assert.equal(failed.status, 401); assert.deepEqual(failed.data, unknown.data);
  const first = await ok('/api/mobile/auth/login', post(loginA));
  const cookieA = first.cookie, cookieB = (await ok('/api/mobile/auth/login', post(loginB))).cookie;
  assert.equal(first.data.merchant.id, a.id); assert.equal(first.data.token, undefined);
  for (const attribute of ['HttpOnly', 'SameSite=Strict', 'Path=/api/mobile', 'Max-Age=2592000']) assert.ok(first.headers.get('set-cookie').includes(attribute), attribute);
  assert.equal(Date.parse(first.data.expiresAt) - clock, 30 * 24 * 60 * 60 * 1000);
  assert.equal((await ok('/api/mobile/auth/session', { cookie: cookieA })).data.merchant.id, a.id);
  record('手机号密码登录、统一失败响应、HttpOnly独立Token及固定30天');
  assert.equal((await send('/api/mobile/products', { cookie: adminCookie })).status, 401);
  assert.equal((await send('/api/admin/merchants', { cookie: cookieA })).status, 401);
  assert.equal((await send('/api/admin/merchants', { cookie: cookieA.replace('card_mobile_session=', 'card_admin_session=') })).status, 401);
  assert.equal((await send(`/api/merchants/${a.id}/company`, { cookie: cookieA })).status, 401);
  assert.equal((await send('/api/mobile/auth/login', { ...post(loginA), origin: 'https://untrusted.invalid' })).status, 403);
  assert.equal((await send('/api/mobile/categories', { ...post({ name: '无来源' }, cookieA), origin: null })).status, 403);
  assert.equal((await send('/api/mobile/categories', { ...post({ name: '跨站' }, cookieA), headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await send('/api/mobile/products', post({ role: 'admin', merchantId: b.id }, cookieA))).status, 400);
  record('总控/商家/微信角色分离、跨站与缺Origin拦截、身份字段拒绝');
  const categoryA = (await ok('/api/mobile/categories', post({ name: '上装' }, cookieA), 201)).data;
  const categoryB = (await ok('/api/mobile/categories', post({ name: 'B分类' }, cookieB), 201)).data;
  const mediaA = await upload(cookieA, 0), secondA = await upload(cookieA, 1), mediaB = await upload(cookieB, 1);
  const productB = (await ok('/api/mobile/products', post({ name: 'B私有款式', description: 'B-only', categoryId: categoryB.id, mediaIds: [mediaB.id] }, cookieB), 201)).data.product;
  const payload = { name: 'HTTP双图新款', description: '本地多图上新与主打验证', categoryId: categoryA.id, mediaIds: [mediaA.id, secondA.id], featured: true };
  const productA = (await ok('/api/mobile/products', post(payload, cookieA), 201)).data.product;
  assert.equal(productA.mediaIds.length, 2); assert.equal(productA.featured, true);
  assert.equal((await ok('/api/mobile/products', { cookie: cookieA })).data.items.length, 1);
  assert.equal((await ok(`/api/mobile/media/${mediaA.id}`, { cookie: cookieA })).bytes.compare(garmentPng({ width: 180, height: 240 })), 0);
  for (const request of [
    [`/api/mobile/products/${productB.id}`, { cookie: cookieA }],
    [`/api/mobile/products/${productB.id}`, put(payload, cookieA)],
    [`/api/mobile/products/${productB.id}`, { method: 'DELETE', cookie: cookieA }],
    [`/api/mobile/media/${mediaB.id}`, { cookie: cookieA }],
    [`/api/mobile/media/${mediaB.id}`, { cookie: cookieA, method: 'HEAD' }],
  ]) assert.ok([403, 404].includes((await send(...request)).status), request[0]);
  assert.equal((await send('/api/mobile/products', post({ ...payload, mediaIds: [mediaB.id] }, cookieA))).status, 400);
  assert.equal((await send('/api/mobile/products', post({ ...payload, categoryId: categoryB.id }, cookieA))).status, 400);
  assert.equal((await ok(`/api/mobile/products/${productB.id}`, { cookie: cookieB })).data.product.name, 'B私有款式');
  record('真实双图上传上新、分类、私有媒体及跨租户读写/引用拦截');
  const featured = async () => (await ok('/api/mobile/home', { cookie: cookieA })).data.home.modules.featured.items;
  assert.equal((await featured()).length, 1);
  const edited = (await ok(`/api/mobile/products/${productA.id}`, put({ ...payload, name: '编辑后的新款', mediaIds: [secondA.id] }, cookieA))).data.product;
  assert.equal(edited.name, '编辑后的新款'); assert.equal((await featured())[0].title, edited.name);
  await ok(`/api/mobile/products/${productA.id}/status`, { method: 'PATCH', body: { archived: true }, cookie: cookieA });
  assert.equal((await featured()).length, 0);
  assert.equal((await ok('/api/mobile/products?archived=1', { cookie: cookieA })).data.items[0].id, productA.id);
  await ok(`/api/mobile/products/${productA.id}/status`, { method: 'PATCH', body: { archived: false }, cookie: cookieA });
  assert.equal((await featured()).length, 0);
  await ok(`/api/mobile/products/${productA.id}`, put(payload, cookieA));
  record('编辑、主打名称/首图同步、上下架及不自动恢复主打');
  let home = (await ok('/api/mobile/home', { cookie: cookieA })).data;
  const stale = home.dataVersion;
  home = (await ok('/api/mobile/home/hero', put({ expectedDataVersion: home.dataVersion, module: { ...home.home.modules.hero, enabled: false, name: 'HTTP验收品牌', description: '更新的门面简介' } }, cookieA))).data;
  assert.equal(home.home.modules.hero.enabled, false);
  const modules = {
    business: { enabled: true, items: [{ id: 'http-business', title: '样衣定制', icon: 'scissors' }] },
    categories: { enabled: true, items: [{ id: 'http-category', title: '衬衫', description: '基础系列', mediaIds: [mediaA.id] }] },
    factory: { enabled: true, title: '本地工厂', description: '工厂实力说明', mediaIds: [secondA.id] },
    cooperation: { enabled: true, items: [{ id: 'http-cooperation', title: '合作须知', description: '先确认样衣，再安排排期。' }] },
  };
  for (const [id, module] of Object.entries(modules)) {
    home = (await ok('/api/mobile/home/' + id, put({ expectedDataVersion: home.dataVersion, module }, cookieA))).data;
    assert.deepEqual(home.home.modules[id], module); assert.equal(home.home.modules.hero.enabled, false);
  }
  assert.equal((await send('/api/mobile/home/business', put({ expectedDataVersion: stale, module: modules.business }, cookieA))).status, 409);
  assert.equal((await ok('/api/mobile/home', { cookie: cookieA })).data.home.modules.hero.name, 'HTTP验收品牌');
  record('五类首页维护、门面关闭持久化、其他保存保留关闭、旧版本409');
  const contact = { schemaVersion: 2, name: 'HTTP联系人', phone: '13800001111', wechatId: 'http-local', address: '本地验收地址', qrMediaId: '' };
  await ok('/api/mobile/contact', put(contact, cookieA));
  const savedContact = (await ok('/api/mobile/contact', { cookie: cookieA })).data;
  for (const key of Object.keys(contact)) assert.equal(savedContact[key], contact[key]);
  assert.equal((await ok(`/api/admin/merchants/${a.id}/mobile-credentials`, { cookie: adminCookie })).data.phone, loginA.phone);
  const inspector = new DatabaseSync(filename);
  try {
    const row = inspector.prepare('SELECT name,media_ids,category_id FROM catalog_products WHERE merchant_id=? AND id=?').get(a.id, productA.id);
    assert.equal(row.name, payload.name); assert.equal(JSON.parse(row.media_ids).length, 2); assert.equal(row.category_id, categoryA.id);
    assert.equal(JSON.parse(inspector.prepare('SELECT contents FROM company_contacts WHERE merchant_id=?').get(a.id).contents).wechatId, contact.wechatId);
    assert.equal(JSON.parse(inspector.prepare('SELECT contents FROM company_details WHERE merchant_id=?').get(a.id).contents).home.modules.hero.enabled, false);
    const credential = inspector.prepare('SELECT * FROM merchant_mobile_credentials WHERE merchant_id=?').get(a.id);
    assert.ok(!JSON.stringify(credential).includes(loginA.password));
    const sessions = inspector.prepare('SELECT * FROM merchant_mobile_sessions WHERE merchant_id=?').all(a.id);
    assert.ok(!JSON.stringify(sessions).includes(cookieA.split('=')[1]));
  } finally { inspector.close(); }
  record('联系方式更新与登录手机号独立、真实SQLite落库、只存密码hash/Token摘要');
  await service.close(); service = await startLocalMerchantServer(options);
  assert.equal((await ok('/api/mobile/auth/session', { cookie: cookieA })).data.merchant.id, a.id);
  assert.equal((await ok('/api/mobile/home', { cookie: cookieA })).data.home.modules.hero.enabled, false);
  const refreshedAdminCookie = (await ok('/api/admin/auth/login', post(admin))).cookie;
  const changed = { ...loginA, password: 'TenantA-reset-2026!' };
  await ok(`/api/admin/merchants/${a.id}/mobile-credentials`, put(changed, refreshedAdminCookie));
  assert.equal((await send('/api/mobile/auth/session', { cookie: cookieA })).status, 401);
  assert.equal((await ok('/api/mobile/auth/session', { cookie: cookieB })).data.merchant.id, b.id);
  assert.equal((await send('/api/mobile/auth/login', post(loginA))).status, 401);
  const resetCookie = (await ok('/api/mobile/auth/login', post(changed))).cookie;
  record('服务重启后免登录、密码重置撤销旧会话、其他租户不受影响');
  await ok(`/api/mobile/products/${productA.id}`, { method: 'DELETE', cookie: resetCookie });
  assert.equal((await send(`/api/mobile/products/${productA.id}`, { cookie: resetCookie })).status, 404);
  assert.equal((await ok('/api/mobile/home', { cookie: resetCookie })).data.home.modules.featured.items.length, 0);
  assert.equal((await ok(`/api/mobile/media/${mediaA.id}`, { cookie: resetCookie })).status, 200);
  record('款式软删、主打清理、媒体保留');
  await ok('/api/mobile/auth/logout', { method: 'POST', cookie: resetCookie }, 204);
  assert.equal((await send('/api/mobile/auth/session', { cookie: resetCookie })).status, 401);
  const timed = await ok('/api/mobile/auth/login', post(changed));
  const expiry = Date.parse(timed.data.expiresAt);
  clock = expiry - 1; await ok('/api/mobile/auth/session', { cookie: timed.cookie });
  clock = expiry; assert.equal((await send('/api/mobile/auth/session', { cookie: timed.cookie })).status, 401);
  record('退出立即失效、30天前一毫秒有效、边界到期拒绝');
  const report = { passed: true, createdAt: new Date().toISOString(), method: 'real loopback HTTP + isolated persistent SQLite; no production traffic', checks, filename };
  await writeFile(join(output, 'http-e2e.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: true, groups: checks.length, checks, filename }, null, 2));
} catch (error) {
  await writeFile(join(output, 'http-e2e.json'), JSON.stringify({ passed: false, checks, error: error.stack, filename }, null, 2)); throw error;
} finally { await service.close(); }
