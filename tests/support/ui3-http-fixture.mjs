import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocalMerchantServer, createMerchantHttpHandler } from '../../src/server/local-server.mjs';
import { createProductionHarness } from '../support/cloudbase-pg-production-harness.mjs';
import { FIXTURE_ADMIN_USERNAME, FIXTURE_ADMIN_PASSWORD } from '../support/admin-fixture.mjs';

const APP = 'wx1234567890abcdef';






export async function fixture(t, kind, { beforeFetch } = {}) {
  let clock = Date.now(), origin, adminOrigin, server, harness, local, directory;
  const now = () => clock;
  let username = FIXTURE_ADMIN_USERNAME, password = FIXTURE_ADMIN_PASSWORD;
  t.after(async () => {
    if (server?.listening) { server.closeAllConnections(); await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
    await local?.close();
    await harness?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  if (kind === 'sqlite') {
    directory = await mkdtemp(join(tmpdir(), 'card-ui2-http-'));
    local = await startLocalMerchantServer({ filename: join(directory, 'business.sqlite'), port: 0, now,
      storageEnvironment: {}, authMode: 'wechat',
      adminConfiguration: { username, password, sessionFilename: ':memory:' },
      wechatConfiguration: { appId: APP, appSecret: 'a'.repeat(32) },
      wechatFetch: async () => Response.json({ openid: 'synthetic-http-owner' }),
      sendNotification: async () => ({ delivered: true }),
      wecomFetch: async () => { throw Error('Real notification forbidden'); },
    });
    origin = adminOrigin = local.url;
  } else {
    harness = await createProductionHarness(undefined, { now, beforeFetch });
    const services = await harness.createServices({ authMode: 'wechat', sendNotification: async () => ({ delivered: true }) });
    username = harness.environment.ADMIN_USERNAME; password = harness.environment.ADMIN_PASSWORD;
    adminOrigin = harness.environment.ADMIN_PUBLIC_ORIGIN;
    server = createServer(createMerchantHttpHandler({ store: services.store, adminAuth: services.adminAuth,
      now, storageContext: services, mediaControls: services.mediaControls, publicationControls: services.publicationControls,
      wechat: { appId: APP, exchange: async () => ({ openId: 'synthetic-http-owner' }) },
    }));
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  async function request(path, { method = 'GET', body, cookie, token, status = 200, originHeader = adminOrigin, headers = {}, binary = false } = {}) {
    const response = await fetch(origin + path, { method, headers: {
      ...(originHeader === null ? {} : { Origin: originHeader }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers,
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = binary ? Buffer.from(await response.arrayBuffer()) : method === 'HEAD' || response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, `${kind} ${method} ${path}: ${binary ? '<bytes>' : JSON.stringify(value)}`);
    return { value, headers: response.headers };
  }
  const login = await request('/api/admin/auth/login', { method: 'POST', body: { username, password } });
  assert.match(login.headers.get('set-cookie'), /HttpOnly/i);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (path, options) => (await request(path, options)).value;
  const admin = (path, options = {}) => call(path, { cookie, ...options });
  const merchant = await admin('/api/admin/merchants', { method: 'POST', body: { name: '合成HTTP验收' }, status: 201 });
  const invite = await admin(`/api/admin/merchants/${merchant.id}/invites`, { method: 'POST', status: 201 });
  const session = await call('/api/auth/wechat', { method: 'POST', body: { code: 'synthetic-http-code' } });
  await call('/api/auth/invite', { method: 'POST', token: session.token, body: { code: invite.code } });
  const owner = (suffix, options = {}) => call(`/api/merchants/${merchant.id}/${suffix}`, { token: session.token, ...options });
  const contentPath = `/api/admin/merchants/${merchant.id}/content`;
  return { kind, origin, request, call, admin, owner, cookie, session, id: merchant.id, contentPath,
    advance(ms) { clock += ms; }, harness };
}
