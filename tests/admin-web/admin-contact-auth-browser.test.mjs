import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';
import { launchHeadlessBrowser } from '../evidence/plain-card-20261128/visual-headless-helper.mjs';

const CONTACT = '/api/admin/platform-contact';
const PUBLIC = '/api/public/platform-contact';
const MERCHANTS = '/api/admin/merchants';
const IMAGE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const SOURCES = ['src/admin-web/app.js', 'src/admin-web/index.html', 'src/admin-web/styles.css',
  'src/admin-web/platform-contact.js', 'src/server/local-admin-auth.mjs', 'src/server/local-server.mjs',
  'src/server/local-platform-contact.mjs', 'src/server/local-platform-contact-routes.mjs'];

// Run only after both chats finish implementation. This supplements their
// individual suites: one real session, actual 401 and the DOM event bridge.
test('contact drawer expires into the main login without replaying or losing its saved public projection', { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'card-auth-contact-unified-'));
  const filename = join(directory, 'test.sqlite');
  const output = fileURLToPath(new URL('../evidence/step8a-20261130/', import.meta.url));
  await mkdir(output, { recursive: true });
  const hashes = async () => Object.fromEntries(await Promise.all(SOURCES.map(async path => [path,
    createHash('sha256').update(await readFile(new URL('../../' + path, import.meta.url))).digest('hex')])));
  const sourceHashes = await hashes();
  let service, browser, page, passed = false, failure, externalCalls = 0;
  let time = Date.parse('2026-11-30T00:00:00Z');
  const checks = [], captures = [], responses = [], requests = new Map();
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); checks.push(name); };
  const forbidden = async () => { externalCalls++; throw new Error('External transport forbidden'); };
  const loginReady = "!document.querySelector('#login-view').hidden && !document.querySelector('#login-fields').hidden && !document.querySelector('#login-submit').disabled";
  const dashboardReady = "!document.querySelector('#admin-view').hidden && !document.querySelector('#refresh-merchants').disabled && document.querySelector('#merchant-total').textContent !== '—'";
  const contactReady = "document.querySelector('#platform-contact-dialog').open && !document.querySelector('#platform-contact-fields').disabled && !document.querySelector('#platform-contact-save').disabled";
  const contactWrites = () => page.requests.filter(request => request.path === CONTACT && request.method === 'PUT').length;
  async function settle() {
    await page.call('Page.bringToFront');
    await page.waitFor("document.visibilityState === 'visible' && document.getAnimations().every(animation => animation.playState !== 'running')");
  }
  async function fill(selector, value) {
    await settle();
    await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled)`);
    await page.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  }
  async function click(selector) {
    await settle();
    await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled)`);
    const point = await page.evaluate(`(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const box = target.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hit: Boolean(box.width && box.height && (target === hit || target.contains(hit))) };
    })()`);
    assert.equal(point.hit, true, selector + ': pointer must hit the settled control');
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.call('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: point.x, y: point.y });
    }
  }
  async function login() {
    await page.waitFor(loginReady);
    await fill('#admin-account', FIXTURE_ADMIN_USERNAME);
    await fill('#admin-password', FIXTURE_ADMIN_PASSWORD);
    await click('#login-submit');
    await page.waitFor(dashboardReady);
  }
  async function get(path, options = {}) {
    const response = await fetch(service.url + path, options);
    const data = await response.json().catch(() => null);
    return { status: response.status, data };
  }
  async function capture(name, width) {
    await page.setViewport(width, 900);
    await settle();
    const layout = await page.evaluate(() => ({
      width: innerWidth, documentWidth: document.documentElement.scrollWidth,
      dialog: document.querySelector('#platform-contact-dialog').open ? (() => {
        const box = document.querySelector('#platform-contact-dialog').getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      })() : null,
    }));
    assert.ok(layout.documentWidth <= width + 1, name + ': horizontal overflow');
    if (layout.dialog) assert.ok(layout.dialog.left >= 0 && layout.dialog.right <= width + 1
      && layout.dialog.top >= 0 && layout.dialog.bottom <= 901, name + ': drawer outside viewport');
    await page.screenshot(join(output, name));
    captures.push({ screenshot: name, ...layout });
  }
  try {
    // Seed only a new temporary fixture. A pre-existing synthetic image avoids
    // duplicating the separate contact suite's upload/replace/clear coverage.
    const seed = openLocalMerchantStore(filename, { authMode: 'development', platformContactDefaults: {}, now: () => time });
    let image;
    try {
      seed.createMerchant('联合验收合成账号');
      image = seed.uploadPlatformContactQr({ kind: 'image', bytes: IMAGE });
      seed.savePlatformContact({ note: '联合验收合成图片', qrAssetId: image.id });
    } finally { seed.close(); }
    service = await startLocalMerchantServer({ filename, port: 0, authMode: 'development', now: () => time,
      adminConfiguration: { username: FIXTURE_ADMIN_USERNAME, password: FIXTURE_ADMIN_PASSWORD,
        sessionFilename: ':memory:', sessionTtlMs: 60_000 },
      platformContactDefaults: {}, sendNotification: forbidden, wecomFetch: forbidden, wechatFetch: forbidden,
    });
    assert.notEqual(new URL(service.url).port, '8787');
    browser = await launchHeadlessBrowser();
    page = await browser.newPage();
    // Observe real response status without replacing fetch or its result.
    page.socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data)), parameters = message.params;
      if (message.method === 'Network.requestWillBeSent') requests.set(parameters.requestId,
        { path: new URL(parameters.request.url).pathname, method: parameters.request.method });
      if (message.method === 'Network.responseReceived') {
        const request = requests.get(parameters.requestId);
        if (request?.path.startsWith('/api/')) responses.push({ ...request, status: parameters.response.status });
      }
    });
    await page.navigate(service.url + '/admin/');
    await page.waitFor(loginReady);
    check('logged-out contact navigation and both management APIs are protected', {
      hidden: await page.evaluate(() => document.querySelector('#admin-nav').hidden
        && !document.querySelector('#open-platform-contact').getClientRects().length
        && !document.querySelector('#platform-contact-dialog').open),
      accounts: (await get(MERCHANTS)).status, contact: (await get(CONTACT)).status,
    }, { hidden: true, accounts: 401, contact: 401 });
    await page.evaluate(() => {
      window.unifiedContactExpiryEvents = 0;
      document.addEventListener('admin-session-expired', () => window.unifiedContactExpiryEvents++);
    });
    await login();
    await click('#open-platform-contact');
    await page.waitFor(contactReady);
    await page.waitFor("document.querySelector('#platform-qr-image').naturalWidth > 0");
    const expected = { wechatId: 'unified_synthetic_admin', phone: '+86 13800000000',
      note: '联合验收合成开通说明', qrUrl: PUBLIC + '/qr/' + image.id };
    await fill('#platform-contact-note', expected.note);
    await fill('#platform-contact-wechat', expected.wechatId);
    await fill('#platform-contact-phone', expected.phone);
    await capture('unified-contact-filled-1440.png', 1440);
    await capture('unified-contact-filled-390.png', 390);
    await click('#platform-contact-save');
    await page.waitFor("!document.querySelector('#platform-contact-dialog').open && document.querySelector('#admin-status').textContent === '开通联系方式已保存。'");
    check('one real login saves contact fields and the existing synthetic QR through the drawer', await get(PUBLIC), { status: 200, data: expected });

    await click('#open-platform-contact');
    await page.waitFor(contactReady);
    await fill('#platform-contact-wechat', 'expired_unsaved_draft');
    await fill('#platform-contact-phone', '13900000000');
    await fill('#platform-contact-note', '过期写入不得保存');
    const writesBeforeExpiry = contactWrites();
    time += 60_000;
    await click('#platform-contact-save');
    await page.waitFor(loginReady);
    await page.waitFor("!document.querySelector('#platform-contact-dialog').open && document.querySelector('#platform-contact-wechat').value === ''");
    check('a real expired PUT emits the bridge event and clears contact and main administrator state', {
      lastPut: responses.filter(response => response.path === CONTACT && response.method === 'PUT').at(-1)?.status,
      state: await page.evaluate(() => ({
        bridgeEvents: window.unifiedContactExpiryEvents,
        navHidden: document.querySelector('#admin-nav').hidden,
        adminHidden: document.querySelector('#admin-view').hidden,
        rows: document.querySelector('#merchant-rows').rows.length,
        values: ['platform-contact-note', 'platform-contact-wechat', 'platform-contact-phone', 'platform-contact-qr'].map(id => document.getElementById(id).value),
        qrHidden: document.querySelector('#platform-qr-preview').hidden,
        qrSource: document.querySelector('#platform-qr-image').getAttribute('src'),
      })),
    }, { lastPut: 401, state: { bridgeEvents: 1, navHidden: true, adminHidden: true, rows: 0,
      values: ['', '', '', ''], qrHidden: true, qrSource: null } });
    await capture('unified-contact-expired-390.png', 390);
    await login();
    await click('#open-platform-contact');
    await page.waitFor(contactReady);
    check('relogin preserves the last saved contact and never replays the unauthorized write', {
      writes: contactWrites(), public: await get(PUBLIC),
      fields: await page.evaluate(() => ['platform-contact-wechat', 'platform-contact-phone', 'platform-contact-note'].map(id => document.getElementById(id).value)),
    }, { writes: writesBeforeExpiry + 1, public: { status: 200, data: expected },
      fields: [expected.wechatId, expected.phone, expected.note] });
    await click('#platform-contact-dialog [data-platform-close]');
    await page.waitFor("!document.querySelector('#platform-contact-dialog').open");
    const { cookies } = await page.call('Network.getCookies', { urls: [service.url + '/'] });
    const cookie = cookies.find(value => value.name === 'card_admin_session');
    assert.ok(cookie);
    await click('#logout');
    await page.waitFor(loginReady);
    const headers = { Cookie: cookie.name + '=' + cookie.value };
    check('logout revokes the same Cookie for both administrator API families', {
      accounts: (await get(MERCHANTS, { headers })).status, contact: (await get(CONTACT, { headers })).status,
      media: (await get('/api/admin/platform-contact/media/' + image.id, { headers })).status,
    }, { accounts: 401, contact: 401, media: 401 });
    const publicWrite = await get(PUBLIC, { method: 'PUT', headers: { Origin: service.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ wechatId: 'forbidden_public_write' }) });
    assert.ok([404, 405].includes(publicWrite.status));
    const publicImage = await fetch(service.url + expected.qrUrl);
    check('after logout the public projection and saved QR remain read-only and available', {
      contact: await get(PUBLIC), imageStatus: publicImage.status,
      image: Buffer.from(await publicImage.arrayBuffer()).equals(IMAGE),
    }, { contact: { status: 200, data: expected }, imageStatus: 200, image: true });
    check('isolated run has no browser errors or external calls', { exceptions: page.exceptions, externalCalls }, { exceptions: [], externalCalls: 0 });
    check('combined source snapshot stays stable throughout acceptance', await hashes(), sourceHashes);
    passed = true;
  } catch (error) {
    failure = { message: error.message };
    throw error;
  } finally {
    await writeFile(join(output, 'unified-contact-auth-results.json'), JSON.stringify({
      passed, checks, captures, responses, sourceHashes, externalCalls, failure, exceptions: page?.exceptions ?? [],
      method: 'Temporary fixture, fake server clock, fresh headless profile, real Cookie and actual HTTP 401; no fetch result replacement',
    }, null, 2) + '\n');
    await browser?.close();
    await service?.close();
    for (const file of await readdir(directory)) await rm(join(directory, file), { force: true });
    await rmdir(directory);
  }
});
