// Explicit synthetic cloud-test verification. Never part of the offline *.test suite.
// Run only against an independent cloud test environment with a separate PG instance,
// bucket and service. The production environment ID and known production hosts are
// refused before any network request is made.
import { randomInt, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PRODUCTION_ENV_ID = 'ethnic-takin-d0ggi8k3n6caca438';
const PRODUCTION_HOSTS = new Set([
  'card.zisen.work',
  'card-serve-357656-11-1545163721.sh.run.tcloudbase.com',
]);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const TOKEN_RE = /^card_mobile_session=([A-Za-z0-9_-]{43})$/;
const ADMIN_COOKIE_RE = /^card_admin_session=([A-Za-z0-9_-]{43})$/;

export class TargetConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TargetConfigurationError';
    this.code = 'cloud_test_target_rejected';
  }
}

function originOnly(value, label) {
  let url;
  try { url = new URL(value); } catch { throw new TargetConfigurationError(`${label} 必须是有效 URL。`); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new TargetConfigurationError(`${label} 只能是固定 Origin，不能包含路径、查询或凭据。`);
  }
  return url.origin;
}

export function validateTargetConfiguration(environment = process.env) {
  const rawBase = environment.CARD_TEST_BASE_URL;
  if (typeof rawBase !== 'string' || !rawBase.trim()) {
    throw new TargetConfigurationError('缺少 CARD_TEST_BASE_URL（独立云端测试服务的固定 Origin）。');
  }
  const baseOrigin = originOnly(rawBase.trim(), 'CARD_TEST_BASE_URL');
  const baseUrl = new URL(baseOrigin);
  if (baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && LOOPBACK_HOSTS.has(baseUrl.hostname))) {
    throw new TargetConfigurationError('云端测试服务必须使用 HTTPS；HTTP 仅允许本机回环验证。');
  }
  const envId = environment.CARD_TEST_ENV_ID?.trim();
  if (!envId || envId === PRODUCTION_ENV_ID) {
    throw new TargetConfigurationError('CARD_TEST_ENV_ID 必须指向独立云端测试环境，且不能是正式生产环境。');
  }
  if (environment.CARD_TEST_CONFIRM?.trim() !== envId) {
    throw new TargetConfigurationError('必须显式设置 CARD_TEST_CONFIRM 等于 CARD_TEST_ENV_ID，确认目标是测试环境。');
  }
  if (environment.CARD_TEST_EXPECTED_HOST?.trim() !== baseUrl.host) {
    throw new TargetConfigurationError('必须显式设置 CARD_TEST_EXPECTED_HOST 等于 CARD_TEST_BASE_URL 的 host。');
  }
  if (PRODUCTION_HOSTS.has(baseUrl.hostname)) {
    throw new TargetConfigurationError('拒绝连接已知正式生产域名。');
  }
  const rawAdminOrigin = environment.CARD_TEST_ADMIN_ORIGIN?.trim();
  const adminOrigin = rawAdminOrigin ? originOnly(rawAdminOrigin, 'CARD_TEST_ADMIN_ORIGIN') : baseOrigin;
  const adminUrl = new URL(adminOrigin);
  if (PRODUCTION_HOSTS.has(adminUrl.hostname)) {
    throw new TargetConfigurationError('拒绝使用已知正式生产 Origin。');
  }
  const username = environment.CARD_TEST_ADMIN_USERNAME;
  const password = environment.CARD_TEST_ADMIN_PASSWORD;
  if (typeof username !== 'string' || !username || typeof password !== 'string' || password.length < 12) {
    throw new TargetConfigurationError('缺少测试环境管理员凭据 CARD_TEST_ADMIN_USERNAME / CARD_TEST_ADMIN_PASSWORD。');
  }
  return Object.freeze({ baseOrigin, adminOrigin, envId, username, password });
}

function syntheticPhone() {
  const prefix = ['135', '136', '137', '138', '139', '150', '151', '152', '157', '158', '159', '182', '187', '188'][randomInt(14)];
  return prefix + String(randomInt(100_000_000)).padStart(8, '0');
}

function cookieToken(response, pattern, label) {
  const header = response.headers.get('set-cookie') ?? '';
  const first = header.split(';')[0];
  const match = pattern.exec(first);
  if (!match) throw new Error(`${label} 未返回预期 Cookie。`);
  return { header: first, token: match[1] };
}

async function readResponse(response) {
  const bytes = Buffer.from(await response.arrayBuffer());
  let data = null;
  if (bytes.length) { try { data = JSON.parse(bytes.toString('utf8')); } catch { data = null; } }
  return { status: response.status, headers: response.headers, data, bytes };
}

function safeError(error) {
  if (error instanceof TargetConfigurationError) return { name: error.name, message: error.message };
  const message = typeof error?.message === 'string'
    ? error.message.replace(/[A-Za-z0-9_-]{43}/g, '[redacted]').slice(0, 240)
    : 'unknown';
  return { name: error?.name === 'Error' ? 'Error' : 'ControlledFixtureFailure', message };
}

export async function runMobileConcurrencyVerification(environment = process.env) {
  const target = validateTargetConfiguration(environment);
  const runId = randomUUID();
  const prefix = `mconc_${runId.replaceAll('-', '').slice(0, 12)}`;
  const password = `Test-${randomBytes(12).toString('base64url')}`;
  const nextPassword = `Test-${randomBytes(12).toString('base64url')}`;
  const phone = syntheticPhone();
  const outputPath = resolve(ROOT, environment.CARD_TEST_OUTPUT?.trim()
    || `.tmp/mobile-concurrency/run-${new Date().toISOString().replaceAll(':', '-')}.json`);
  const report = {
    runId, targetHost: new URL(target.baseOrigin).host, startedAt: new Date().toISOString(),
    finishedAt: null, passed: false, checks: [], concurrency: {}, manifest: { prefix }, failure: null,
  };
  let stage = 'target';
  const check = (name, condition, detail) => {
    if (!condition) throw new Error(`${name}${detail ? ': ' + detail : ''}`);
    report.checks.push(name);
  };
  async function call(path, { method = 'GET', body, headers = {}, cookie } = {}) {
    const response = await fetch(target.baseOrigin + path, {
      method, redirect: 'manual',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => { throw new Error(`网络请求失败 ${method} ${path}`); });
    return readResponse(response);
  }
  const statusSummary = results => {
    const counts = {};
    for (const result of results) counts[result.status] = (counts[result.status] ?? 0) + 1;
    return counts;
  };
  const errorCodes = results => [...new Set(results.map(result => result.data?.error?.code).filter(Boolean))];

  try {
    stage = 'health';
    const health = await call('/healthz');
    check('healthz=200', health.status === 200 && health.data?.status === 'ok');
    const ready = await call('/readyz');
    check('readyz=200', ready.status === 200 && ready.data?.status === 'ok');

    stage = 'mobile-surface';
    const shell = await call('/m/');
    if (shell.status === 503 && shell.data?.error?.code === 'mobile_disabled') {
      throw new Error('目标服务处于关闭 /m 的退路模式，无法运行正常版并发验证。');
    }
    check('mobile-shell=200', shell.status === 200);

    stage = 'admin-login';
    const adminLogin = await call('/api/admin/auth/login', {
      method: 'POST', body: { username: target.username, password: target.password },
      headers: { Origin: target.adminOrigin },
    });
    check('admin-login=200', adminLogin.status === 200);
    const adminCookie = cookieToken(adminLogin, ADMIN_COOKIE_RE, '管理员登录').header;

    stage = 'create-merchant';
    const created = await call('/api/admin/merchants', {
      method: 'POST', body: { name: prefix }, cookie: adminCookie,
      headers: { Origin: target.adminOrigin },
    });
    check('create-merchant=201', created.status === 201 && typeof created.data?.id === 'string');
    const merchantId = created.data.id;
    report.manifest.merchantId = merchantId;

    stage = 'set-credentials';
    const credentials = await call(`/api/admin/merchants/${merchantId}/mobile-credentials`, {
      method: 'PUT', body: { phone, password }, cookie: adminCookie,
      headers: { Origin: target.adminOrigin },
    });
    const credentialText = credentials.bytes.toString('utf8');
    check('set-credentials=200', credentials.status === 200);
    check('set-credentials-no-secret-echo', !credentialText.includes(password)
      && !credentialText.includes('verifier') && !credentialText.includes('scrypt'));

    stage = 'concurrent-logins';
    // Four simultaneous logins match the process KDF concurrency budget.
    const loginResponses = await Promise.all(Array.from({ length: 4 }, () => call('/api/mobile/auth/login', {
      method: 'POST', body: { phone, password }, headers: { Origin: target.baseOrigin },
    })));
    report.concurrency.concurrentLogins = statusSummary(loginResponses);
    check('concurrent-logins-all-200', loginResponses.every(result => result.status === 200),
      JSON.stringify(report.concurrency.concurrentLogins));
    const sessions = loginResponses.map((result, index) => {
      const { header } = cookieToken(result, TOKEN_RE, `手机登录 ${index}`);
      const text = result.bytes.toString('utf8');
      check(`login-${index}-no-secret-echo`, !text.includes(password) && !text.includes(header.split('=')[1]));
      return header;
    });
    check('concurrent-login-tokens-unique', new Set(sessions.map(value => value.split('=')[1])).size === sessions.length);
    const sessionChecks = await Promise.all(sessions.map(cookie => call('/api/mobile/auth/session', { cookie })));
    check('concurrent-sessions-readable', sessionChecks.every(result => result.status === 200));
    const logout = await call('/api/mobile/auth/logout', {
      method: 'POST', cookie: sessions[0], headers: { Origin: target.baseOrigin },
    });
    check('logout=204', logout.status === 204);
    const loggedOut = await call('/api/mobile/auth/session', { cookie: sessions[0] });
    const stillActive = await call('/api/mobile/auth/session', { cookie: sessions[1] });
    check('logout-revokes-only-that-session', loggedOut.status === 401
      && loggedOut.data?.error?.code === 'mobile_session_required' && stillActive.status === 200);
    const active = sessions.slice(1);

    stage = 'concurrent-categories';
    const categoryNames = Array.from({ length: 8 }, (_, index) => `${prefix}-c${index}`);
    const categoryResponses = await Promise.all(categoryNames.map(name => call('/api/mobile/categories', {
      method: 'POST', body: { name }, cookie: active[0], headers: { Origin: target.baseOrigin },
    })));
    report.concurrency.concurrentCategories = statusSummary(categoryResponses);
    check('concurrent-categories-all-201', categoryResponses.every(result => result.status === 201),
      JSON.stringify(report.concurrency.concurrentCategories));
    const categoryIds = categoryResponses.map(result => result.data?.id);
    check('concurrent-category-ids-unique', categoryIds.every(id => typeof id === 'string') && new Set(categoryIds).size === 8);
    const categoriesList = await call('/api/mobile/categories', { cookie: active[0] });
    const listedIds = new Set((categoriesList.data?.items ?? []).map(item => item.id));
    check('concurrent-categories-persisted', categoriesList.status === 200
      && categoryIds.every(id => listedIds.has(id)));

    stage = 'concurrent-contact-writes';
    const beforeContact = await call('/api/mobile/home', { cookie: active[0] });
    check('home-before=200', beforeContact.status === 200 && Number.isSafeInteger(beforeContact.data?.dataVersion));
    const versionBefore = beforeContact.data.dataVersion;
    const contactNames = Array.from({ length: 8 }, (_, index) => `${prefix}-联系人-${index}`);
    const contactResponses = await Promise.all(contactNames.map((name, index) => call('/api/mobile/contact', {
      method: 'PUT', cookie: active[0], headers: { Origin: target.baseOrigin },
      body: { schemaVersion: 2, name, phone: '13800138000', address: `${prefix} 地址`, qrMediaId: '', wechatId: `${prefix}-wx-${index}` },
    })));
    report.concurrency.concurrentContactWrites = statusSummary(contactResponses);
    check('concurrent-contact-writes-all-200', contactResponses.every(result => result.status === 200),
      JSON.stringify(report.concurrency.concurrentContactWrites));
    const afterContactHome = await call('/api/mobile/home', { cookie: active[0] });
    const afterContact = await call('/api/mobile/contact', { cookie: active[0] });
    report.concurrency.contactDataVersionDelta = afterContactHome.data?.dataVersion - versionBefore;
    check('concurrent-contact-version-increments-lossless',
      afterContactHome.status === 200 && afterContactHome.data.dataVersion === versionBefore + contactNames.length,
      String(report.concurrency.contactDataVersionDelta));
    check('concurrent-contact-final-readable', afterContact.status === 200
      && contactNames.includes(afterContact.data?.name) && afterContact.data?.wechatId?.startsWith(prefix));

    stage = 'concurrent-home-cas';
    const home = await call('/api/mobile/home', { cookie: active[1] });
    check('home-before-cas=200', home.status === 200 && Number.isSafeInteger(home.data?.dataVersion));
    const homeVersion = home.data.dataVersion;
    const order = home.data.home.moduleOrder;
    const baseVisibility = Object.fromEntries(order.map(key => [key, home.data.home.modules[key].enabled]));
    const casBodies = Array.from({ length: 8 }, (_, index) => ({
      expectedDataVersion: homeVersion, moduleOrder: order,
      visibility: { ...baseVisibility, hero: true, business: index % 2 === 0 },
    }));
    const casResponses = await Promise.all(casBodies.map(body => call('/api/mobile/home/layout', {
      method: 'PUT', body, cookie: active[1], headers: { Origin: target.baseOrigin },
    })));
    report.concurrency.concurrentHomeCas = statusSummary(casResponses);
    const casWinners = casResponses.map((result, index) => result.status === 200 ? index : -1).filter(index => index >= 0);
    const casConflicts = casResponses.filter(result => result.status === 409);
    check('concurrent-home-cas-single-winner', casWinners.length === 1, JSON.stringify(report.concurrency.concurrentHomeCas));
    check('concurrent-home-cas-conflicts=409-business_source_changed',
      casConflicts.length === casBodies.length - 1
      && casConflicts.every(result => result.data?.error?.code === 'business_source_changed'),
      JSON.stringify(errorCodes(casResponses)));
    const homeAfter = await call('/api/mobile/home', { cookie: active[1] });
    check('concurrent-home-cas-version-plus-one',
      homeAfter.status === 200 && homeAfter.data.dataVersion === homeVersion + 1);
    check('concurrent-home-cas-winner-applied',
      homeAfter.data.home.modules.business.enabled === casBodies[casWinners[0]].visibility.business);

    stage = 'reset-race';
    const raceWrites = Promise.all(Array.from({ length: 5 }, (_, index) => call('/api/mobile/contact', {
      method: 'PUT', cookie: active[index % active.length], headers: { Origin: target.baseOrigin },
      body: { schemaVersion: 2, name: `${prefix}-race-${index}`, phone: '13800138000',
        address: `${prefix} race`, qrMediaId: '', wechatId: `${prefix}-race-${index}` },
    })));
    const raceReset = call(`/api/admin/merchants/${merchantId}/mobile-credentials`, {
      method: 'PUT', body: { phone, password: nextPassword }, cookie: adminCookie,
      headers: { Origin: target.adminOrigin },
    });
    const [resetResult, writeResults] = await Promise.all([raceReset, raceWrites]);
    report.concurrency.resetRaceWrites = statusSummary(writeResults);
    check('reset-race-admin=200', resetResult.status === 200);
    check('reset-race-writes-only-200-or-401',
      writeResults.every(result => [200, 401].includes(result.status)),
      JSON.stringify(report.concurrency.resetRaceWrites));
    const oldSessionReads = await Promise.all(active.map(cookie => call('/api/mobile/auth/session', { cookie })));
    check('reset-revokes-all-old-sessions', oldSessionReads.every(result => result.status === 401
      && result.data?.error?.code === 'mobile_session_required'));
    const oldLogin = await call('/api/mobile/auth/login', {
      method: 'POST', body: { phone, password }, headers: { Origin: target.baseOrigin },
    });
    check('old-password-rejected=401', oldLogin.status === 401
      && oldLogin.data?.error?.code === 'mobile_login_failed');
    const newLogin = await call('/api/mobile/auth/login', {
      method: 'POST', body: { phone, password: nextPassword }, headers: { Origin: target.baseOrigin },
    });
    check('new-password-login=200', newLogin.status === 200);
    const newCookie = cookieToken(newLogin, TOKEN_RE, '新密码登录').header;
    const newWrite = await call('/api/mobile/contact', {
      method: 'PUT', cookie: newCookie, headers: { Origin: target.baseOrigin },
      body: { schemaVersion: 2, name: `${prefix}-new`, phone: '13800138000',
        address: `${prefix} new`, qrMediaId: '', wechatId: `${prefix}-new` },
    });
    check('new-session-write=200', newWrite.status === 200 && newWrite.data?.name === `${prefix}-new`);

    report.passed = true;
  } catch (error) {
    report.failure = { stage, ...safeError(error) };
  } finally {
    report.finishedAt = new Date().toISOString();
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n');
  }
  if (!report.passed) {
    throw new Error(`并发验证失败（阶段 ${report.failure?.stage}）：${report.failure?.message ?? 'unknown'}；报告：${outputPath}`);
  }
  return { report, outputPath };
}

if (import.meta.main) {
  try {
    const { report, outputPath } = await runMobileConcurrencyVerification(process.env);
    console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length,
      concurrency: report.concurrency, output: outputPath }, null, 2));
  } catch (error) {
    console.error(error instanceof TargetConfigurationError ? error.message : error.message);
    process.exitCode = 1;
  }
}
