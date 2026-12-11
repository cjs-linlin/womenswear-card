import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const origin = 'https://card.zisen.work';
const apiSource = readFileSync(new URL('../../src/miniprogram/lib/api.js', import.meta.url), 'utf8');
const authSource = readFileSync(new URL('../../src/miniprogram/lib/auth.js', import.meta.url), 'utf8');

function harness(version, platform = 'ios', networkFailure = false) {
  const calls = [];
  let logins = 0;
  const wx = {
    getDeviceInfo: () => ({ platform }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: version } }),
    login(options) { logins++; options.success({ code: 'trial-fixture-code' }); },
    setStorageSync() {},
    request(options) {
      calls.push(options);
      queueMicrotask(() => {
        if (networkFailure) return options.fail({ errMsg: 'synthetic offline transport' });
        options.success({ statusCode: 200, header: {}, data: {
          token: 'trial-fixture-session'.padEnd(43, 'x'),
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          merchant: { id: 'trial-fixture', enabled: true },
        } });
      });
      return { abort() {} };
    },
  };
  const apiModule = { exports: {} };
  runInNewContext(apiSource, { wx, module: apiModule, require: () => ({}) });
  const authModule = { exports: {} };
  runInNewContext(authSource, { wx, module: authModule, require: () => apiModule.exports });
  return { api: apiModule.exports, auth: authModule.exports, calls, logins: () => logins };
}

test('development, trial and release resolve the formal origin on simulator and phones', () => {
  for (const version of ['develop', 'trial', 'release']) {
    for (const platform of ['devtools', 'ios', 'android']) {
      assert.equal(harness(version, platform).api.developmentApi(), origin, `${version}/${platform}`);
    }
  }
});

test('supported builds exchange a WeChat code and retain authorization on formal business requests', async () => {
  for (const version of ['develop', 'trial', 'release']) {
    const f = harness(version);
    const session = await f.auth.loginWithWeChat();
    assert.equal(f.logins(), 1);
    assert.equal(session.merchant.id, 'trial-fixture');
    assert.equal(f.calls[0].url, origin + '/api/auth/wechat');
    assert.equal(f.calls[0].method, 'POST');
    assert.equal(f.calls[0].data.code, 'trial-fixture-code');
    assert.equal(f.calls[0].header.Authorization, undefined);
    await f.api.request('/api/merchants/trial-fixture/company', { token: session.token });
    assert.equal(f.calls[1].url, origin + '/api/merchants/trial-fixture/company');
    assert.equal(f.calls[1].header.Authorization, 'Bearer ' + session.token);
  }
});

test('unknown versions remain blocked without dispatching any request', async () => {
  for (const version of ['unknown-version', 'staging']) {
    for (const platform of ['devtools', 'ios', 'android']) {
      const f = harness(version, platform);
      assert.equal(f.api.developmentApi(), '');
      await assert.rejects(f.api.request('/api/auth/wechat', {
        method: 'POST', data: { code: 'unused-synthetic-code' },
      }), /服务暂不可用/);
      assert.equal(f.calls.length, 0);
    }
  }
});

test('supported builds handle network failure without falling back to a local or test service', async () => {
  for (const version of ['develop', 'trial', 'release']) {
    const f = harness(version, 'android', true);
    await assert.rejects(f.auth.loginWithWeChat(), /暂时无法登录/);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].url, origin + '/api/auth/wechat');
  }
});

test('missing build identity is accepted only in the developer-tools compatibility path', async () => {
  for (const version of [undefined, '']) {
    assert.equal(harness(version, 'devtools').api.developmentApi(), origin);
    for (const platform of ['ios', 'android']) {
      const f = harness(version, platform);
      await assert.rejects(f.api.request('/api/auth/session'), /服务暂不可用/);
      assert.equal(f.calls.length, 0);
    }
  }
});
