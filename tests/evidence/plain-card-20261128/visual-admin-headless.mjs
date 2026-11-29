import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { launchHeadlessBrowser } from './visual-headless-helper.mjs';

const project = 'D:/AI-Workspace/Projects/服装平台';
const output = join(project, 'tests/evidence/plain-card-20261128');
const adminFiles = ['index.html', 'app.js', 'styles.css'];
const sourceHashes = async () => Object.fromEntries(await Promise.all(adminFiles.map(async file => [file, createHash('sha256').update(await readFile(join(project, 'src/admin-web', file))).digest('hex')])));
const before = await sourceHashes();
const directory = await mkdtemp(join(tmpdir(), 'codex-plain-card-visual-admin-'));
const token = randomBytes(32).toString('base64url');
const checks = [], captures = [], ports = [];
let service, browser, externalCalls = 0, page;
function check(name, actual, expected) { assert.deepEqual(actual, expected, name); checks.push({ name, passed: true }); }
async function api(path, options = {}) {
  const response = await fetch(service.url + path, { ...options, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error('Isolated API failed: ' + response.status + ' ' + path);
  return response.json();
}
async function click(selector) {
  const point = await page.evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('Missing control'); element.scrollIntoView({block:'nearest',inline:'nearest'}); const box = element.getBoundingClientRect(); if (!box.width || !box.height || element.disabled) throw new Error('Unavailable control'); return {x:box.x + box.width / 2,y:box.y + box.height / 2}; })()`);
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function fill(selector, value) {
  await page.evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
}
async function capture(name, width) {
  await page.evaluate('document.fonts.ready');
  const observation = await page.evaluate(() => {
    const visible = element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
    const dialog = [...document.querySelectorAll('dialog')].find(element => element.open);
    const box = dialog?.getBoundingClientRect();
    return { text: document.body.innerText, documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth,
      overflow: document.documentElement.scrollWidth > innerWidth,
      fonts: [...new Set([...document.querySelectorAll('h1,h2,button,input,.brand')].filter(visible).map(element => getComputedStyle(element).fontFamily))],
      table: { width: document.querySelector('.table-scroll')?.clientWidth, scrollWidth: document.querySelector('.table-scroll')?.scrollWidth },
      dialog: box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom } : null,
      range: document.querySelector('#merchant-range').innerText,
      pagination: [...document.querySelectorAll('#merchant-pagination button')].filter(visible).map(element => ({ text: element.innerText, disabled: element.disabled })),
      visibleRows: [...document.querySelectorAll('#merchant-rows tr')].map(element => element.innerText),
    };
  });
  assert.equal(observation.overflow, false, name + ': page overflow');
  if (observation.dialog) assert.ok(observation.dialog.left >= 0 && observation.dialog.right <= width, name + ': dialog overflow');
  const screenshot = `visual-admin-${name}-${width}.png`;
  await page.screenshot(join(output, screenshot)); captures.push({ scene: name, width, height: width === 1440 ? 900 : 844, screenshot, ...observation });
}
try {
  service = await startLocalMerchantServer({ authMode: 'development', filename: join(directory, 'visual-example.sqlite'), adminToken: token, localAdminBrowser: true, port: 0,
    wecomFetch: async () => { externalCalls += 1; throw new Error('External notification forbidden in visual test'); },
    sendNotification: async () => { externalCalls += 1; throw new Error('Notification forbidden in visual test'); },
  });
  ports.push(Number(new URL(service.url).port)); check('仅随机隔离端口', ports[0] === 8787, false);
  browser = await launchHeadlessBrowser(); page = await browser.newPage();
  for (const width of [1440, 390]) {
    await page.setViewport(width, width === 1440 ? 900 : 844); await page.navigate(service.url + '/admin/');
    await page.waitFor("document.querySelector('#merchant-state-title').innerText === '暂无账号'");
    await capture('empty', width);
    check(width + '空态文案', await page.evaluate("document.querySelector('#merchant-range').innerText"), '0 个');
  }
  for (let index = 1; index <= 40; index++) await api('/api/admin/merchants', { method: 'POST', body: JSON.stringify({ name: '示例账号 ' + String(index).padStart(2, '0') }) });
  check('合成账号40条写读', (await api('/api/admin/merchants')).length, 40);
  for (const width of [1440, 390]) {
    const total = (await api('/api/admin/merchants')).length;
    await page.setViewport(width, width === 1440 ? 900 : 844); await page.navigate(service.url + '/admin/');
    await page.waitFor(`document.querySelector('#merchant-total').innerText === '${total}'`);
    check(width + '列表每页13条', await page.evaluate("document.querySelectorAll('#merchant-rows tr').length"), 13);
    await capture('list', width);
    await fill('#merchant-search', '示例账号 02');
    await page.waitFor("document.querySelectorAll('#merchant-rows tr').length === 1");
    check(width + '搜索结果', await page.evaluate("document.querySelector('#merchant-rows').innerText.includes('示例账号 02')"), true);
    await capture('search', width);
    await fill('#merchant-search', '不存在的示例账号');
    await page.waitFor("document.querySelector('#merchant-state-title').innerText === '没有匹配的账号'");
    await capture('no-match', width); await click('#merchant-clear');
    await page.waitFor("document.querySelectorAll('#merchant-rows tr').length === 13");
    check(width + '清除筛选', await page.evaluate("document.querySelector('#merchant-search').value"), '');
    await click('#merchant-next'); await page.waitFor("document.querySelector('#merchant-range').innerText.startsWith('14–26')");
    check(width + '下一页正确区间', await page.evaluate("document.querySelector('#merchant-rows').innerText.includes('示例账号 14')"), true);
    for (let step = 0; step < 5 && !(await page.evaluate("document.querySelector('#merchant-next').disabled")); step++) await click('#merchant-next');
    check(width + '末页下一页禁用', await page.evaluate("document.querySelector('#merchant-next').disabled"), true);
    check(width + '末页范围', await page.evaluate("document.querySelector('#merchant-range').innerText"), `40–${total} / ${total} 个`);
    await capture('last-page', width);
    await click('#create-merchant'); await page.waitFor("document.querySelector('#create-merchant-dialog').open");
    await capture('create-dialog', width);
    await fill('#merchant-name', ' '); await click('#confirm-create');
    await page.waitFor("document.querySelector('#create-merchant-status').innerText === '请输入账号名称。'");
    await capture('create-validation', width);
    const createdName = '示例账号 ' + (width === 1440 ? '41' : '42');
    await fill('#merchant-name', createdName); await click('#confirm-create');
    await page.waitFor(`!document.querySelector('#create-merchant-dialog').open && document.querySelector('#admin-status').innerText.includes('${createdName}')`);
    check(width + '开通实写回读', (await api('/api/admin/merchants')).some(merchant => merchant.name === createdName), true);
    await capture('created', width);
    const inviteSelector = '#merchant-rows [data-action="invite"]';
    await click(inviteSelector); await page.waitFor("document.querySelector('#invite-dialog').open && document.querySelector('#invite-code').value.length === 22");
    check(width + '合成开通码完整22字符', await page.evaluate("document.querySelector('#invite-code').value.length"), 22);
    await capture('invite', width); await click('#invite-dialog [data-close="invite-dialog"]');
    await page.waitFor("!document.querySelector('#invite-dialog').open && document.querySelector('#invite-code').value === ''");
    check(width + '关闭清空开通码', await page.evaluate("document.querySelector('#invite-code').value"), '');
    await click('#toggle-operations'); await page.waitFor("!document.querySelector('#operations-data').hidden");
    await capture('operations', width);
    check(width + '未配置通知状态', await page.evaluate("document.querySelector('#operations-data').innerText.includes('通知状态暂不可用。')"), true);
  }
  check('无页面脚本异常', page.exceptions, []); check('零通知或外发调用', externalCalls, 0);
  check('后台三份源码核验前后不变', await sourceHashes(), before);
  console.log({ checks: checks.length, screenshots: captures.length, externalCalls, runtimeExceptions: page.exceptions.length, sourceUnchanged: true });
} finally {
  let cleanup = { browser: false, server: false, temporaryDatabase: false };
  try { await browser?.close(); cleanup.browser = true; } finally {
    try { await service?.close(); cleanup.server = true; } finally {
      const absolute = resolve(directory), root = resolve(tmpdir()) + sep;
      if (!absolute.startsWith(root) || !absolute.slice(root.length).startsWith('codex-plain-card-visual-admin-')) throw new Error('Refusing temporary DB cleanup outside task directory');
      await rm(absolute, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); cleanup.temporaryDatabase = true;
    }
  }
  await writeFile(join(output, 'visual-admin-results.json'), JSON.stringify({ timestamp: new Date().toISOString(), method: 'Current admin HTML/CSS/JS; isolated development server, new synthetic SQLite DB, random port, new temporary browser profile; CDP pointer actions and DOM input events', sourceHashes: before, checks, captures, externalCalls, runtimeExceptions: page?.exceptions || [], cleanup }, null, 2));
}
