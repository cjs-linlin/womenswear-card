import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../src/server/storage/contracts.mjs';

const password = 'Synthetic-http-mobile-2026!';
const adminPassword = 'Synthetic-admin-http-2026!';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const videoBytes = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
const studioToken = 'synthetic-studio-internal-token';
const jobIdA = 'mj-' + 'a'.repeat(32);
const jobIdB = 'mj-' + 'b'.repeat(32);
const jobIdC = 'mj-' + 'c'.repeat(32);

function studioSession(id) {
  return {
    id, createdAt: '2026-12-25T00:00:00.000Z', filename: 'clip.mp4', targetFrames: 3,
    model: 'secret-model', garmentPrompt: 'secret-prompt', elapsedMs: 123,
    frames: [
      { index: 0, timeSec: 0.5, frameNumber: 1, width: 640, height: 480, segment: 0, originalUrl: '/admin/studio/raw/0.jpg', thumbUrl: '/admin/studio/raw/0-thumb.jpg' },
      { index: 1, timeSec: 1, frameNumber: 2, width: 640, height: 480, segment: 1, originalUrl: '/admin/studio/raw/1.jpg', thumbUrl: '/admin/studio/raw/1-thumb.jpg' },
      { index: 2, timeSec: 1.5, frameNumber: 3, width: 640, height: 480, segment: 2, originalUrl: '/admin/studio/raw/2.jpg', thumbUrl: '/admin/studio/raw/2-thumb.jpg' },
      { index: 3, timeSec: 2, frameNumber: 4, width: 640, height: 480, segment: 3, originalUrl: '/admin/studio/raw/3.jpg', thumbUrl: '/admin/studio/raw/3-thumb.jpg' },
      { index: 4, timeSec: 2.5, frameNumber: 5, width: 640, height: 480, segment: 4, originalUrl: '/admin/studio/raw/4.jpg', thumbUrl: '/admin/studio/raw/4-thumb.jpg' },
      { index: 5, timeSec: 3, frameNumber: 6, width: 640, height: 480, segment: 5, originalUrl: '/admin/studio/raw/5.jpg', thumbUrl: '/admin/studio/raw/5-thumb.jpg' },
    ],
    aiPick: {
      model: 'secret-model', garmentPrompt: 'secret-prompt', elapsedMs: 99,
      picks: [{ index: 1, category: 'best', reason: '正面清晰', model: 'secret-model', garmentPrompt: 'secret-prompt' }],
    },
  };
}

async function startStudio(t) {
  const calls = [];
  const state = { jobs: new Map(), nextJob: 0, nextPose: 0, failSubmit: false, failImage: false };
  const jobIds = ['a', 'b', 'c', 'd', 'e', 'f', '0', '1'].map(letter => 'mj-' + letter.repeat(32));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const record = { method: req.method, path: url.pathname, query: url.search, headers: req.headers, body };
    calls.push(record);
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };
    if (req.headers['x-studio-internal-token'] !== studioToken) return send(401, { error: { code: 'UNAUTHORIZED' } });
    if (url.pathname === '/admin/studio/api/video-frames/extract' && req.method === 'POST') {
      record.targetFrames = url.searchParams.get('targetFrames');
      record.filename = url.searchParams.get('filename');
      return send(200, { session: studioSession('vf-0123456789abcdef0123456789abcdef') });
    }
    if (/^\/admin\/studio\/api\/video-frames\/sessions\/vf-[0-9a-f]{32}\/ai-pick$/.test(url.pathname) && req.method === 'POST') {
      return send(200, { ok: true, session: studioSession('vf-0123456789abcdef0123456789abcdef'), picks: [], garmentPrompt: 'secret-prompt', elapsedMs: 12 });
    }
    if (/^\/admin\/studio\/api\/video-frames\/sessions\/vf-[0-9a-f]{32}\/frames\/\d+$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(image);
    }
    if (url.pathname === '/admin/studio/api/internal/merchant/model-options' && req.method === 'GET') {
      return send(200, {
        models: [
          { id: 'm-french', name: '法式温柔', promptHint: 'secret-model-hint', imageVersion: 'a1b2c3d4e5f60718' },
          { id: 'm-minimal', name: '极简高冷', promptHint: 'secret-model-hint', imageVersion: '0011223344556677' },
        ],
        scenes: [
          { id: 'studio', name: '纯色棚拍', prompt: 'secret-scene-prompt' },
          { id: 'interior', name: '极简室内', prompt: 'secret-scene-prompt' },
          { id: 'street', name: '自然街拍', prompt: 'secret-scene-prompt' },
        ],
        defaultModelId: 'm-french', defaultSceneId: 'studio', size: '3:4',
        secretChannel: 'secret-channel', secretModel: 'secret-model',
      });
    }
    let match = /^\/admin\/studio\/api\/internal\/merchant\/model-options\/models\/([A-Za-z0-9_-]{1,64})\/image$/.exec(url.pathname);
    if (match && req.method === 'GET') {
      if (!['m-french', 'm-minimal'].includes(match[1])) {
        return send(404, { error: { code: 'MODEL_IMAGE_MISSING' } });
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
      return res.end(image);
    }
    if (url.pathname === '/admin/studio/api/internal/merchant/model-shot' && req.method === 'POST') {
      if (state.failSubmit) return send(500, { error: { code: 'INTERNAL_ERROR', message: 'secret internal failure prompt=secret' } });
      const contentType = req.headers['content-type'] || '';
      if (contentType.startsWith('multipart/form-data')) {
        const form = await new Request('http://localhost/model-shot', { method: 'POST', headers: { 'content-type': contentType }, body }).formData();
        record.formKeys = [...form.keys()];
        record.formMerchantId = form.get('merchantId');
        record.formModelId = form.get('modelId');
        record.formSceneId = form.get('sceneId');
        record.formExcludePoseId = form.get('excludePoseId');
        record.formRequestId = form.get('requestId');
        record.formFiles = [];
        for (const entry of form.getAll('files')) {
          record.formFiles.push({
            name: entry.name, type: entry.type, size: entry.size,
            matches: Buffer.from(await entry.arrayBuffer()).equals(image),
          });
        }
      } else {
        record.json = JSON.parse(body.toString('utf8'));
      }
      const jobId = jobIds[Math.min(state.nextJob++, jobIds.length - 1)];
      const poseId = `pose-${++state.nextPose}`;
      state.jobs.set(jobId, { status: 'running', poseId });
      return send(200, { jobId, status: 'queued', poseId, secretModel: 'secret-model', secretChannel: 'secret-channel' });
    }
    if (url.pathname === '/admin/studio/api/internal/merchant/flat-lay' && req.method === 'POST') {
      if (state.failSubmit) return send(500, { error: { code: 'INTERNAL_ERROR', message: 'secret internal failure prompt=secret' } });
      const contentType = req.headers['content-type'] || '';
      if (contentType.startsWith('multipart/form-data')) {
        const form = await new Request('http://localhost/flat-lay', { method: 'POST', headers: { 'content-type': contentType }, body }).formData();
        record.formMerchantId = form.get('merchantId');
        record.formFiles = form.getAll('files').length;
        record.formPipelineKeyframes = form.get('pipelineKeyframes');
        record.formRequestId = form.get('requestId');
        record.formValueKeys = [...form.keys()];
      } else {
        record.json = JSON.parse(body.toString('utf8'));
      }
      const jobId = jobIds[Math.min(state.nextJob++, jobIds.length - 1)];
      state.jobs.set(jobId, { status: 'running' });
      return send(200, { jobId, status: 'queued', secretModel: 'secret-model' });
    }
    match = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})$/.exec(url.pathname);
    if (match && req.method === 'GET') {
      const job = state.jobs.get(match[1]);
      if (!job) return send(404, { error: { code: 'MERCHANT_JOB_NOT_FOUND' } });
      return send(200, { jobId: match[1], status: job.status, ...(job.error ? { error: job.error } : {}), model: 'secret-model', channel: 'secret-channel' });
    }
    match = /^\/admin\/studio\/api\/internal\/merchant\/jobs\/(mj-[0-9a-f]{32})\/image$/.exec(url.pathname);
    if (match && req.method === 'GET') {
      if (state.failImage) return send(409, { error: { code: 'MERCHANT_JOB_NOT_READY' } });
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(image);
    }
    if (url.pathname === '/admin/studio/api/ai/garment-name' && req.method === 'POST') {
      const contentType = req.headers['content-type'] || '';
      if (contentType.startsWith('multipart/form-data')) {
        const form = await new Request('http://localhost/garment-name', { method: 'POST', headers: { 'content-type': contentType }, body }).formData();
        const file = form.get('file');
        record.formKeys = [...form.keys()];
        record.formValues = [...form.entries()].filter(([key]) => key !== 'file').map(([key, value]) => [key, String(value)]);
        record.formFile = file && typeof file === 'object'
          ? { name: file.name, type: file.type, size: file.size, matches: Buffer.from(await file.arrayBuffer()).equals(image) }
          : null;
      } else {
        record.json = JSON.parse(body.toString('utf8'));
      }
      return send(200, { name: '法式收腰连衣裙', sellingPoint: '轻盈垂感，通勤约会都合适。', tags: ['法式', '连衣裙', '通勤', '温柔'], model: 'secret-model', prompt: 'secret-prompt' });
    }
    return send(404, { error: { code: 'NOT_FOUND' } });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, state };
}

async function fixture(t, { studioEnabled = true, pipelineWorkerOptions } = {}) {
  const studio = studioEnabled ? await startStudio(t) : null;
  const directory = await mkdtemp(join(tmpdir(), 'mobile-ai-http-'));
  const filename = join(directory, 'isolated.sqlite');
  let raw;
  let clock = Date.now();
  const admin = { username: 'synthetic-admin', password: adminPassword, sessionFilename: ':memory:' };
  const service = await startLocalMerchantServer({
    filename, port: 0, now: () => clock, authMode: 'development', adminConfiguration: admin,
    studioConfiguration: studio ? { enabled: true, upstreamUrl: studio.url, internalToken: studioToken } : { enabled: false },
    ...(pipelineWorkerOptions ? { pipelineWorkerOptions } : {}),
    storeFactory: async ({ filename, options }) => {
      raw = openLocalMerchantStore(filename, options);
      return createAsyncMerchantStore(raw);
    },
  });
  t.after(async () => {
    await service.close();
    for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  const a = raw.createMerchant('合成商家A');
  const b = raw.createMerchant('合成商家B');
  await raw.setMobileCredentials(a.id, { phone: '13800000001', password });
  await raw.setMobileCredentials(b.id, { phone: '13900000002', password });
  async function send(path, { method = 'GET', body, rawBody, cookie, origin = service.url, headers = {} } = {}) {
    const response = await fetch(service.url + path, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(origin === null ? {} : { Origin: origin }),
        ...(body === undefined && rawBody === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    let data; try { data = JSON.parse(bytes.toString('utf8')); } catch {}
    return { status: response.status, data, bytes, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async phone => {
    const res = await send('/api/mobile/auth/login', { method: 'POST', body: { phone, password } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.cookie;
  };
  const cookieA = await login('13800000001');
  const cookieB = await login('13900000002');
  const adminLogin = await send('/api/admin/auth/login', { method: 'POST', body: { username: 'synthetic-admin', password: adminPassword } });
  assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.data));
  const adminCookie = adminLogin.cookie;
  const setLimit = async (merchantId, aiFlatDailyLimit) => {
    const res = await send(`/api/admin/merchants/${merchantId}/config`, {
      method: 'PATCH', cookie: adminCookie, body: { aiFlatDailyLimit },
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res;
  };
  const upload = async (cookie, bytes, name = 'ref.png') => {
    const form = new FormData();
    form.append('files', new Blob([bytes], { type: 'image/png' }), name);
    const response = await fetch(service.url + '/api/m/ai/flat-lay', {
      method: 'POST', headers: { Cookie: cookie, Origin: service.url }, body: form,
    });
    const data = await response.json().catch(() => null);
    return { status: response.status, data };
  };
  const uploadMedia = async (cookie, bytes, name = 'ref.png') => {
    const form = new FormData();
    form.set('kind', 'image');
    form.set('file', new Blob([bytes], { type: 'image/png' }), name);
    const response = await fetch(service.url + '/api/mobile/media/upload', {
      method: 'POST', headers: { Cookie: cookie, Origin: service.url }, body: form,
    });
    const data = await response.json().catch(() => null);
    return { status: response.status, data };
  };
  return { service, raw, a, b, studio, send, cookieA, cookieB, adminCookie, setLimit, upload, uploadMedia, advance(ms) { clock += ms; } };
}

test('AI quota defaults to zero, admin config persists and invalid limits are rejected', async t => {
  const f = await fixture(t);
  const quota = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.equal(quota.status, 200, JSON.stringify(quota.data));
  assert.deepEqual(quota.data, { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 });
  const denied = await f.upload(f.cookieA, image);
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
  assert.equal(denied.data.error.code, 'ai_quota_not_enabled');
  assert.equal(f.studio.calls.length, 0);

  for (const bad of [-1, 1000, 1.5, '5', true, null]) {
    const res = await f.send(`/api/admin/merchants/${f.a.id}/config`, {
      method: 'PATCH', cookie: f.adminCookie, body: { aiFlatDailyLimit: bad },
    });
    assert.equal(res.status, 400, `${JSON.stringify(bad)} -> ${res.status} ${JSON.stringify(res.data)}`);
    assert.equal(res.data.error.code, 'invalid_input');
  }
  const saved = await f.setLimit(f.a.id, 5);
  assert.equal(saved.data.aiFlatDailyLimit, 5);
  const detail = await f.send(`/api/admin/merchants/${f.a.id}`, { cookie: f.adminCookie });
  assert.equal(detail.status, 200, JSON.stringify(detail.data));
  assert.equal(detail.data.aiFlatDailyLimit, 5);
  assert.equal(detail.data.detail?.aiFlatDailyLimit ?? detail.data.aiFlatDailyLimit, 5);
  const quotaAfter = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.deepEqual(quotaAfter.data, { enabled: true, dailyLimit: 5, usedToday: 0, remainingToday: 5 });
  const other = await f.send('/api/m/ai/quota', { cookie: f.cookieB });
  assert.deepEqual(other.data, { enabled: false, dailyLimit: 0, usedToday: 0, remainingToday: 0 });
});

test('AI BFF enforces session binding, origin, input whitelist and studio failure refunds', async t => {
  const f = await fixture(t);
  await f.setLimit(f.a.id, 2);
  const noCookie = await f.send('/api/m/ai/quota');
  assert.equal(noCookie.status, 401);
  assert.equal(noCookie.data.error.code, 'mobile_session_required');
  const noCookieHeaders = noCookie.headers.getSetCookie();
  assert.equal(noCookieHeaders.length, 2);
  assert.match(noCookieHeaders[0], /Path=\/api; HttpOnly; SameSite=Strict; Max-Age=0;/);
  assert.match(noCookieHeaders[1], /Path=\/api\/mobile; HttpOnly; SameSite=Strict; Max-Age=0;/);
  const crossOrigin = await f.send('/api/m/ai/flat-lay', { method: 'POST', cookie: f.cookieA, origin: 'https://evil.invalid', body: {} });
  assert.equal(crossOrigin.status, 403);
  const injected = await f.send('/api/m/ai/flat-lay', { method: 'POST', cookie: f.cookieA, body: { sessionId: 'ai1.x.y', frameIndices: [0], merchantId: f.b.id } });
  assert.equal(injected.status, 400, JSON.stringify(injected.data));
  assert.equal(f.studio.calls.length, 0);

  const first = await f.upload(f.cookieA, image);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.jobId, jobIdA);
  assert.equal(first.data.remainingToday, 1);
  const submitCall = f.studio.calls.find(call => call.path === '/admin/studio/api/internal/merchant/flat-lay');
  assert.equal(submitCall.headers['x-studio-internal-token'], studioToken);
  assert.equal(submitCall.formMerchantId, f.a.id);
  assert.equal(submitCall.formFiles, 1);
  assert.equal(submitCall.formValueKeys.some(key => key === 'prompt' || key === 'model' || key === 'channel'), false);
  assert.equal(JSON.stringify(first.data).includes('secret'), false);

  const status = await f.send(`/api/m/ai/jobs/${jobIdA}`, { cookie: f.cookieA });
  assert.deepEqual(status.data, { jobId: jobIdA, status: 'running', remainingToday: 1 });
  assert.equal(JSON.stringify(status.data).includes('secret'), false);
  const imageRes = await f.send(`/api/m/ai/jobs/${jobIdA}/image?variant=thumb`, { cookie: f.cookieA });
  assert.equal(imageRes.status, 200);
  assert.deepEqual(imageRes.bytes, image);
  const notReady = await f.send(`/api/m/ai/jobs/${jobIdB}/image`, { cookie: f.cookieA });
  assert.equal(notReady.status, 404);
  const crossTenant = await f.send(`/api/m/ai/jobs/${jobIdA}`, { cookie: f.cookieB });
  assert.equal(crossTenant.status, 404);
  assert.equal(crossTenant.data.error.code, 'ai_job_not_found');
  const crossImage = await f.send(`/api/m/ai/jobs/${jobIdA}/image`, { cookie: f.cookieB });
  assert.equal(crossImage.status, 404);

  const second = await f.upload(f.cookieA, image);
  assert.equal(second.status, 200, JSON.stringify(second.data));
  assert.equal(second.data.jobId, jobIdB);
  assert.equal(second.data.remainingToday, 0);
  const exhausted = await f.upload(f.cookieA, image);
  assert.equal(exhausted.status, 429, JSON.stringify(exhausted.data));
  assert.equal(exhausted.data.error.code, 'ai_quota_exhausted');
  assert.equal(f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/flat-lay').length, 2);

  f.studio.state.jobs.set(jobIdB, { status: 'failed', error: '生成失败' });
  const failed = await f.send(`/api/m/ai/jobs/${jobIdB}`, { cookie: f.cookieA });
  assert.deepEqual(failed.data, { jobId: jobIdB, status: 'failed', error: '生成失败', remainingToday: 1 });
  const failedAgain = await f.send(`/api/m/ai/jobs/${jobIdB}`, { cookie: f.cookieA });
  assert.equal(failedAgain.data.remainingToday, 1);
  const quotaAfterRefund = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.deepEqual(quotaAfterRefund.data, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });

  f.studio.state.failSubmit = true;
  const submitFailed = await f.upload(f.cookieA, image);
  assert.equal(submitFailed.status, 503, JSON.stringify(submitFailed.data));
  assert.equal(submitFailed.data.error.code, 'ai_flat_unavailable');
  assert.equal(JSON.stringify(submitFailed.data).includes('secret'), false);
  const quotaAfterSubmitFailure = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.deepEqual(quotaAfterSubmitFailure.data, { enabled: true, dailyLimit: 2, usedToday: 1, remainingToday: 1 });
  f.studio.state.failSubmit = false;
  const retried = await f.upload(f.cookieA, image);
  assert.equal(retried.status, 200, JSON.stringify(retried.data));
  assert.equal(retried.data.remainingToday, 0);
});

test('AI video frame session is opaque, tenant-bound, stripped and accepted by flat-lay and garment-name', async t => {
  const f = await fixture(t);
  await f.setLimit(f.a.id, 5);
  const extracted = await f.send('/api/m/ai/video-frames/extract?targetFrames=18&filename=clip.mp4', {
    method: 'POST', cookie: f.cookieA, rawBody: Buffer.from('000000186674797069736f6d', 'hex'), headers: { 'Content-Type': 'video/mp4' },
  });
  assert.equal(extracted.status, 200, JSON.stringify(extracted.data));
  const session = extracted.data.session;
  assert.match(session.id, /^ai1\./);
  assert.equal(session.id.includes('vf-'), false);
  assert.equal(session.frames.length, 6);
  assert.equal(session.frames[0].thumbUrl.startsWith('/api/m/ai/video-frames/sessions/'), true);
  assert.equal(session.aiPick.picks.length, 1);
  assert.equal(session.aiPick.picks[0].model, undefined);
  assert.equal(JSON.stringify(extracted.data).includes('secret'), false);
  assert.equal(JSON.stringify(extracted.data).includes('vf-'), false);
  const extractCall = f.studio.calls.find(call => call.path === '/admin/studio/api/video-frames/extract');
  assert.equal(extractCall.targetFrames, '18');
  assert.equal(extractCall.filename, 'clip.mp4');
  assert.equal(extractCall.headers['x-studio-internal-token'], studioToken);

  const frame = await f.send(session.frames[1].thumbUrl, { cookie: f.cookieA });
  assert.equal(frame.status, 200);
  assert.deepEqual(frame.bytes, image);
  const frameWrongTenant = await f.send(session.frames[1].thumbUrl, { cookie: f.cookieB });
  assert.equal(frameWrongTenant.status, 404);
  assert.equal(frameWrongTenant.data.error.code, 'ai_session_expired');
  const tampered = await f.send(`/api/m/ai/video-frames/sessions/${encodeURIComponent(session.id.slice(0, -1) + 'x')}/frames/0`, { cookie: f.cookieA });
  assert.equal(tampered.status, 404);

  const picked = await f.send('/api/m/ai/video-frames/ai-pick', { method: 'POST', cookie: f.cookieA, body: { sessionId: session.id } });
  assert.equal(picked.status, 200, JSON.stringify(picked.data));
  assert.match(picked.data.session.id, /^ai1\./);
  assert.equal(JSON.stringify(picked.data).includes('secret'), false);
  const pickInjected = await f.send('/api/m/ai/video-frames/ai-pick', { method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, prompt: 'x' } });
  assert.equal(pickInjected.status, 400);

  const wrongSession = await f.send('/api/m/ai/flat-lay', { method: 'POST', cookie: f.cookieB, body: { sessionId: session.id, frameIndices: [0] } });
  assert.equal(wrongSession.status, 404);
  assert.equal(wrongSession.data.error.code, 'ai_session_expired');
  const flat = await f.send('/api/m/ai/flat-lay', { method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, frameIndices: [0, 2] } });
  assert.equal(flat.status, 200, JSON.stringify(flat.data));
  assert.equal(flat.data.jobId, jobIdA);
  assert.equal(flat.data.remainingToday, 4);
  const flatCall = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/flat-lay').at(-1);
  assert.deepEqual(flatCall.json, { merchantId: f.a.id, sessionId: 'vf-0123456789abcdef0123456789abcdef', frameIndices: [0, 2] });

  // 视频抽帧最多 5 张，第 6 张在 BFF 被拦截且不消耗额度、不调用 Studio
  const fiveFrames = await f.send('/api/m/ai/flat-lay', { method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, frameIndices: [0, 1, 2, 3, 4] } });
  assert.equal(fiveFrames.status, 200, JSON.stringify(fiveFrames.data));
  assert.equal(fiveFrames.data.remainingToday, 3);
  const fiveCall = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/flat-lay').at(-1);
  assert.deepEqual(fiveCall.json, { merchantId: f.a.id, sessionId: 'vf-0123456789abcdef0123456789abcdef', frameIndices: [0, 1, 2, 3, 4] });
  const studioCallsBeforeTooMany = f.studio.calls.length;
  const tooMany = await f.send('/api/m/ai/flat-lay', { method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, frameIndices: [0, 1, 2, 3, 4, 5] } });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.data.error.message.includes('1–5'), true);
  assert.equal(f.studio.calls.length, studioCallsBeforeTooMany);
  const quotaAfterFrames = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.equal(quotaAfterFrames.data.remainingToday, 3);
  // 图片上传仍保持 1~3 张上限
  const imageForm = new FormData();
  for (let index = 0; index < 4; index += 1) imageForm.append('files', new Blob([image], { type: 'image/png' }), `ref-${index}.png`);
  const tooManyImages = await fetch(f.service.url + '/api/m/ai/flat-lay', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: imageForm,
  });
  assert.equal(tooManyImages.status, 400);
  assert.equal((await tooManyImages.json()).error.message.includes('最多 3 张'), true);
  assert.equal(f.studio.calls.length, studioCallsBeforeTooMany);

  const garmented = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { jobId: jobIdA } });
  assert.equal(garmented.status, 200, JSON.stringify(garmented.data));
  assert.deepEqual(garmented.data, { name: '法式收腰连衣裙', sellingPoint: '轻盈垂感，通勤约会都合适。', tags: ['法式', '连衣裙', '通勤', '温柔'] });
  assert.equal(JSON.stringify(garmented.data).includes('secret'), false);
  const garmentCall = f.studio.calls.find(call => call.path === '/admin/studio/api/ai/garment-name');
  assert.deepEqual(garmentCall.json, { merchantId: f.a.id, jobId: jobIdA });
  const garmentInjected = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { jobId: jobIdA, prompt: 'x' } });
  assert.equal(garmentInjected.status, 400);
  const garmentOtherTenant = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieB, body: { jobId: jobIdA } });
  assert.equal(garmentOtherTenant.status, 404);

  const invalidVideo = await f.send('/api/m/ai/video-frames/extract?filename=clip.exe', { method: 'POST', cookie: f.cookieA, rawBody: Buffer.from('x'), headers: { 'Content-Type': 'video/mp4' } });
  assert.equal(invalidVideo.status, 400);
  const badFrames = await f.send('/api/m/ai/video-frames/extract?targetFrames=31&filename=clip.mp4', { method: 'POST', cookie: f.cookieA, rawBody: Buffer.from('x'), headers: { 'Content-Type': 'video/mp4' } });
  assert.equal(badFrames.status, 400);
});

test('AI garment-name accepts a merchant-owned mediaId and forwards it as multipart file', async t => {
  const f = await fixture(t);
  await f.setLimit(f.a.id, 5);
  await f.setLimit(f.b.id, 5);

  const uploaded = await f.uploadMedia(f.cookieA, image);
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const mediaId = uploaded.data.id;

  const named = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { mediaId } });
  assert.equal(named.status, 200, JSON.stringify(named.data));
  assert.deepEqual(named.data, { name: '法式收腰连衣裙', sellingPoint: '轻盈垂感，通勤约会都合适。', tags: ['法式', '连衣裙', '通勤', '温柔'] });
  assert.equal(JSON.stringify(named.data).includes('secret'), false);
  const call = f.studio.calls.filter(item => item.path === '/admin/studio/api/ai/garment-name').at(-1);
  assert.equal(call.headers['content-type'].startsWith('multipart/form-data; boundary='), true);
  assert.deepEqual(call.formKeys, ['file']);
  assert.deepEqual(call.formValues, []);
  assert.deepEqual(call.formFile, { name: 'garment.png', type: 'image/png', size: image.length, matches: true });

  const both = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { mediaId, jobId: jobIdA } });
  assert.equal(both.status, 400);
  const injected = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { mediaId, prompt: 'x' } });
  assert.equal(injected.status, 400);
  const blank = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { mediaId: '   ' } });
  assert.equal(blank.status, 400);
  const otherTenant = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieB, body: { mediaId } });
  assert.equal(otherTenant.status, 404, JSON.stringify(otherTenant.data));
  const missing = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { mediaId: 'missing-media' } });
  assert.equal(missing.status, 404, JSON.stringify(missing.data));
  assert.equal(f.studio.calls.filter(item => item.path === '/admin/studio/api/ai/garment-name').length, 1);
});

test('AI garment-name by mediaId requires enabled quota before reading media or calling studio', async t => {
  const f = await fixture(t);
  const uploaded = await f.uploadMedia(f.cookieA, image);
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const denied = await f.send('/api/m/ai/garment-name', { method: 'POST', cookie: f.cookieA, body: { mediaId: uploaded.data.id } });
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
  assert.equal(denied.data.error.code, 'ai_quota_not_enabled');
  assert.equal(f.studio.calls.length, 0);
});

test('AI model options proxy strips internal fields and serves images through authenticated BFF', async t => {
  const f = await fixture(t);
  const noCookie = await f.send('/api/m/ai/model-options');
  assert.equal(noCookie.status, 401);
  assert.equal(noCookie.data.error.code, 'mobile_session_required');
  const res = await f.send('/api/m/ai/model-options', { cookie: f.cookieA });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data, {
    models: [
      { id: 'm-french', name: '法式温柔', imageUrl: '/api/m/ai/model-options/models/m-french/image?v=a1b2c3d4e5f60718' },
      { id: 'm-minimal', name: '极简高冷', imageUrl: '/api/m/ai/model-options/models/m-minimal/image?v=0011223344556677' },
    ],
    scenes: [
      { id: 'studio', name: '纯色棚拍' },
      { id: 'interior', name: '极简室内' },
      { id: 'street', name: '自然街拍' },
    ],
    defaultModelId: 'm-french',
    defaultSceneId: 'studio',
    size: '3:4',
  });
  assert.equal(JSON.stringify(res.data).includes('secret'), false);
  const optionsCall = f.studio.calls.find(call => call.path === '/admin/studio/api/internal/merchant/model-options');
  assert.equal(optionsCall.method, 'GET');
  assert.equal(optionsCall.headers['x-studio-internal-token'], studioToken);

  const imageRes = await f.send(res.data.models[1].imageUrl, { cookie: f.cookieB });
  assert.equal(imageRes.status, 200);
  assert.equal(imageRes.headers.get('content-type'), 'image/png');
  assert.equal(imageRes.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  assert.equal(imageRes.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(imageRes.bytes, image);
  const head = await f.send(res.data.models[0].imageUrl, { method: 'HEAD', cookie: f.cookieA });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  const imageCall = f.studio.calls.find(call => call.path === '/admin/studio/api/internal/merchant/model-options/models/m-french/image');
  assert.equal(imageCall.method, 'GET');
  assert.equal(imageCall.query, '?v=a1b2c3d4e5f60718');
  assert.equal(imageCall.headers['x-studio-internal-token'], studioToken);
  const badVersion = await f.send('/api/m/ai/model-options/models/m-french/image?v=../../x', { cookie: f.cookieA });
  assert.equal(badVersion.status, 400);
  assert.equal(badVersion.data.error.code, 'invalid_mobile_input');
  const badId = await f.send('/api/m/ai/model-options/models/' + encodeURIComponent('../x') + '/image', { cookie: f.cookieA });
  assert.equal(badId.status, 400);
  const missing = await f.send('/api/m/ai/model-options/models/missing/image', { cookie: f.cookieA });
  assert.equal(missing.status, 503);
  assert.equal(missing.data.error.code, 'ai_service_unavailable');
  assert.equal(JSON.stringify(missing.data).includes('secret'), false);
});

test('AI model-shot accepts owned media and uploads, preserves file order, and validates input', async t => {
  const f = await fixture(t);
  await f.setLimit(f.a.id, 5);
  const uploadA1 = await f.uploadMedia(f.cookieA, image);
  const uploadA2 = await f.uploadMedia(f.cookieA, image);
  assert.equal(uploadA1.status, 201, JSON.stringify(uploadA1.data));
  assert.equal(uploadA2.status, 201, JSON.stringify(uploadA2.data));

  const viaMedia = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA,
    body: { mediaIds: [uploadA1.data.id, uploadA2.data.id], modelId: 'm-french', sceneId: 'street' },
  });
  assert.equal(viaMedia.status, 200, JSON.stringify(viaMedia.data));
  assert.equal(viaMedia.data.jobId, jobIdA);
  assert.equal(viaMedia.data.poseId, 'pose-1');
  assert.equal(viaMedia.data.remainingToday, 4);
  assert.equal(JSON.stringify(viaMedia.data).includes('secret'), false);
  const mediaCall = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').at(-1);
  assert.equal(mediaCall.headers['x-studio-internal-token'], studioToken);
  assert.equal(mediaCall.headers['content-type'].startsWith('multipart/form-data; boundary='), true);
  assert.equal(mediaCall.formMerchantId, f.a.id);
  assert.equal(mediaCall.formModelId, 'm-french');
  assert.equal(mediaCall.formSceneId, 'street');
  assert.deepEqual(mediaCall.formFiles.map(file => file.name), ['media-1.png', 'media-2.png']);
  assert.equal(mediaCall.formFiles.every(file => file.type === 'image/png' && file.matches), true);

  const form = new FormData();
  form.set('mediaIds', JSON.stringify([uploadA1.data.id]));
  form.set('modelId', 'm-minimal');
  form.set('sceneId', 'interior');
  form.set('excludePoseId', 'pose-1');
  form.append('files', new Blob([image], { type: 'image/png' }), 'ref.png');
  const mixedResponse = await fetch(f.service.url + '/api/m/ai/model-shot', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: form,
  });
  const mixed = { status: mixedResponse.status, data: await mixedResponse.json().catch(() => null) };
  assert.equal(mixed.status, 200, JSON.stringify(mixed.data));
  assert.equal(mixed.data.jobId, jobIdB);
  assert.equal(mixed.data.poseId, 'pose-2');
  assert.equal(mixed.data.remainingToday, 3);
  const mixedCall = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').at(-1);
  assert.equal(mixedCall.formExcludePoseId, 'pose-1');
  assert.deepEqual(mixedCall.formFiles.map(file => file.name), ['media-1.png', 'ref.png']);
  assert.equal(mixedCall.formFiles.every(file => file.matches), true);

  const callsBeforeInvalid = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').length;
  const uploadB = await f.uploadMedia(f.cookieB, image);
  assert.equal(uploadB.status, 201, JSON.stringify(uploadB.data));
  const invalidBodies = [
    { mediaIds: [uploadA1.data.id], prompt: 'x' },
    { mediaIds: [uploadA1.data.id], sessionId: 'ai1.x.y', frameIndices: [0] },
    { mediaIds: [uploadA1.data.id], frameIndices: [0] },
    { mediaIds: [] },
    { mediaIds: [1] },
    { mediaIds: [uploadA1.data.id, uploadA1.data.id] },
    { mediaIds: [uploadA1.data.id, uploadA2.data.id, uploadA1.data.id, uploadA2.data.id] },
    { mediaIds: [uploadA1.data.id], modelId: '../x' },
    { mediaIds: [uploadA1.data.id], sceneId: 'bad scene' },
    { mediaIds: [uploadA1.data.id], excludePoseId: 'bad pose' },
    { mediaIds: [uploadA1.data.id], poseId: 'pose-forged' },
    { mediaIds: ['missing-media'] },
  ];
  for (const body of invalidBodies) {
    const res = await f.send('/api/m/ai/model-shot', { method: 'POST', cookie: f.cookieA, body });
    assert.equal(res.status, 400, `${JSON.stringify(body)} -> ${res.status} ${JSON.stringify(res.data)}`);
    assert.equal(res.data.error.code, 'invalid_mobile_input');
  }
  const crossTenant = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA,
    body: { mediaIds: [uploadB.data.id], modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(crossTenant.status, 400, JSON.stringify(crossTenant.data));
  assert.equal(crossTenant.data.error.message.includes('素材已失效'), true);

  const invalidForm = new FormData();
  invalidForm.set('mediaIds', 'not-json');
  invalidForm.append('files', new Blob([image], { type: 'image/png' }), 'ref.png');
  const badMediaIds = await fetch(f.service.url + '/api/m/ai/model-shot', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: invalidForm,
  });
  assert.equal(badMediaIds.status, 400);
  const unknownField = new FormData();
  unknownField.append('files', new Blob([image], { type: 'image/png' }), 'ref.png');
  unknownField.set('poseId', 'pose-forged');
  const unknownRes = await fetch(f.service.url + '/api/m/ai/model-shot', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: unknownField,
  });
  assert.equal(unknownRes.status, 400);
  const tooManyForm = new FormData();
  for (let index = 0; index < 4; index += 1) {
    tooManyForm.append('files', new Blob([image], { type: 'image/png' }), `ref-${index}.png`);
  }
  const tooManyRes = await fetch(f.service.url + '/api/m/ai/model-shot', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: tooManyForm,
  });
  assert.equal(tooManyRes.status, 400);
  assert.equal((await tooManyRes.json()).error.message.includes('最多 3 张'), true);

  const quota = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.equal(quota.data.remainingToday, 3);
  assert.equal(f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').length, callsBeforeInvalid);
});

test('AI model-shot by video session forwards opaque session and frames with model and scene', async t => {
  const f = await fixture(t);
  await f.setLimit(f.a.id, 5);
  await f.setLimit(f.b.id, 5);
  const extracted = await f.send('/api/m/ai/video-frames/extract?targetFrames=18&filename=clip.mp4', {
    method: 'POST', cookie: f.cookieA, rawBody: Buffer.from('000000186674797069736f6d', 'hex'), headers: { 'Content-Type': 'video/mp4' },
  });
  assert.equal(extracted.status, 200, JSON.stringify(extracted.data));
  const session = extracted.data.session;

  const shot = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA,
    body: { sessionId: session.id, frameIndices: [0, 2, 4], modelId: 'm-minimal', sceneId: 'interior', excludePoseId: 'pose-1' },
  });
  assert.equal(shot.status, 200, JSON.stringify(shot.data));
  assert.equal(shot.data.jobId, jobIdA);
  assert.equal(shot.data.poseId, 'pose-1');
  assert.equal(shot.data.remainingToday, 4);
  assert.equal(JSON.stringify(shot.data).includes('secret'), false);
  const shotCall = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').at(-1);
  assert.deepEqual(shotCall.json, {
    merchantId: f.a.id, sessionId: 'vf-0123456789abcdef0123456789abcdef',
    frameIndices: [0, 2, 4], modelId: 'm-minimal', sceneId: 'interior', excludePoseId: 'pose-1',
  });

  const defaults = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, frameIndices: [1] },
  });
  assert.equal(defaults.status, 200, JSON.stringify(defaults.data));
  assert.equal(defaults.data.remainingToday, 3);
  const defaultCall = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').at(-1);
  assert.deepEqual(defaultCall.json, {
    merchantId: f.a.id, sessionId: 'vf-0123456789abcdef0123456789abcdef', frameIndices: [1],
    sceneId: 'studio',
  });

  const callsBefore = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').length;
  const wrongTenant = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieB, body: { sessionId: session.id, frameIndices: [0], modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(wrongTenant.status, 404);
  assert.equal(wrongTenant.data.error.code, 'ai_session_expired');
  const quotaB = await f.send('/api/m/ai/quota', { cookie: f.cookieB });
  assert.equal(quotaB.data.remainingToday, 5);
  const tooManyFrames = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, frameIndices: [0, 1, 2, 3, 4, 5], modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(tooManyFrames.status, 400);
  assert.equal(tooManyFrames.data.error.message.includes('1–5'), true);
  const injected = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, frameIndices: [0], merchantId: f.b.id },
  });
  assert.equal(injected.status, 400);
  const badOption = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA, body: { sessionId: session.id, frameIndices: [0], modelId: 'bad id' },
  });
  assert.equal(badOption.status, 400);
  const quotaA = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.equal(quotaA.data.remainingToday, 3);
  assert.equal(f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/model-shot').length, callsBefore);
});

test('AI model-shot releases quota on submit failure and refunds quota when the model job fails', async t => {
  const f = await fixture(t);
  await f.setLimit(f.a.id, 2);
  const upload = await f.uploadMedia(f.cookieA, image);
  const submitted = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA, body: { mediaIds: [upload.data.id], modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
  assert.equal(submitted.data.jobId, jobIdA);
  assert.equal(submitted.data.remainingToday, 1);

  f.studio.state.jobs.set(jobIdA, { status: 'failed', error: '模型生成失败' });
  const failed = await f.send(`/api/m/ai/jobs/${jobIdA}`, { cookie: f.cookieA });
  assert.equal(failed.status, 200, JSON.stringify(failed.data));
  assert.deepEqual(failed.data, { jobId: jobIdA, status: 'failed', error: '模型生成失败', remainingToday: 2 });
  const failedAgain = await f.send(`/api/m/ai/jobs/${jobIdA}`, { cookie: f.cookieA });
  assert.equal(failedAgain.data.remainingToday, 2);
  const quotaRefunded = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.deepEqual(quotaRefunded.data, { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });

  f.studio.state.failSubmit = true;
  const submitFailed = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA, body: { mediaIds: [upload.data.id], modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(submitFailed.status, 503, JSON.stringify(submitFailed.data));
  assert.equal(submitFailed.data.error.code, 'ai_model_unavailable');
  assert.equal(JSON.stringify(submitFailed.data).includes('secret'), false);
  const quotaAfterSubmitFailure = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.deepEqual(quotaAfterSubmitFailure.data, { enabled: true, dailyLimit: 2, usedToday: 0, remainingToday: 2 });

  f.studio.state.failSubmit = false;
  const retried = await f.send('/api/m/ai/model-shot', {
    method: 'POST', cookie: f.cookieA, body: { mediaIds: [upload.data.id], modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(retried.status, 200, JSON.stringify(retried.data));
  assert.equal(retried.data.remainingToday, 1);
  const imageRes = await f.send(`/api/m/ai/jobs/${retried.data.jobId}/image?variant=thumb`, { cookie: f.cookieA });
  assert.equal(imageRes.status, 200);
  assert.equal(imageRes.headers.get('content-type'), 'image/png');
});

test('AI endpoints report unavailable when studio is not configured but keep quota readable', async t => {
  const f = await fixture(t, { studioEnabled: false });
  await f.setLimit(f.a.id, 3);
  const quota = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.equal(quota.status, 200);
  assert.equal(quota.data.remainingToday, 3);
  const flat = await f.upload(f.cookieA, image);
  assert.equal(flat.status, 503);
  assert.equal(flat.data.error.code, 'ai_service_unavailable');
  const options = await f.send('/api/m/ai/model-options', { cookie: f.cookieA });
  assert.equal(options.status, 503);
  assert.equal(options.data.error.code, 'ai_service_unavailable');
  const modelForm = new FormData();
  modelForm.append('files', new Blob([image], { type: 'image/png' }), 'ref.png');
  const modelResponse = await fetch(f.service.url + '/api/m/ai/model-shot', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: modelForm,
  });
  const modelShot = { status: modelResponse.status, data: await modelResponse.json() };
  assert.equal(modelShot.status, 503);
  assert.equal(modelShot.data.error.code, 'ai_service_unavailable');
  const quotaAfter = await f.send('/api/m/ai/quota', { cookie: f.cookieA });
  assert.equal(quotaAfter.data.usedToday, 0);
});


async function waitForValue(read, label, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('AI video extract enforces the 18 MB limit with an aligned message', async t => {
  const f = await fixture(t, { studioEnabled: false });
  await f.setLimit(f.a.id, 5);
  const oversized = Buffer.alloc(18 * 1024 * 1024 + 1, 1);
  const res = await f.send('/api/m/ai/video-frames/extract?filename=clip.mp4', {
    method: 'POST', cookie: f.cookieA, rawBody: oversized, headers: { 'Content-Type': 'video/mp4' },
  });
  assert.equal(res.status, 413, JSON.stringify(res.data));
  assert.equal(res.data.error.code, 'media_too_large');
  assert.match(res.data.error.message, /18 MB/);
  assert.equal(f.studio?.calls?.length ?? 0, 0);
});

test('AI pipeline HTTP creates, lists, redraws, pins publish state and retries through the background worker', async t => {
  const f = await fixture(t, { pipelineWorkerOptions: { pollIntervalMs: 10, jobPollMs: 10 } });
  await f.setLimit(f.a.id, 12);
  const videoForm = new FormData();
  videoForm.set('kind', 'video');
  videoForm.set('file', new Blob([videoBytes], { type: 'video/mp4' }), 'clip.mp4');
  const videoResponse = await fetch(f.service.url + '/api/mobile/media/upload', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: videoForm,
  });
  const video = await videoResponse.json();
  assert.equal(videoResponse.status, 201, JSON.stringify(video));
  const imageUpload = await f.uploadMedia(f.cookieA, image);
  assert.equal(imageUpload.status, 201);

  const noCookie = await f.send('/api/m/ai/pipelines');
  assert.equal(noCookie.status, 401);
  const badOrigin = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA, origin: 'https://evil.example',
    body: { videoMediaId: video.id, modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(badOrigin.status, 403);
  const extraKey = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA,
    body: { videoMediaId: video.id, modelId: 'm-french', sceneId: 'studio', prompt: 'leak' },
  });
  assert.equal(extraKey.status, 400);
  const forgedPose = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA,
    body: { videoMediaId: video.id, modelId: 'm-french', poseId: 'pose-forged' },
  });
  assert.equal(forgedPose.status, 400);
  const wrongMedia = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA,
    body: { videoMediaId: imageUpload.data.id, modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(wrongMedia.status, 400);

  const created = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA,
    body: { videoMediaId: video.id, modelId: 'm-french' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.pipeline.status, 'queued');
  assert.equal(created.data.pipeline.sceneId, 'studio');
  assert.equal(created.data.pipeline.poseId, null);
  assert.equal(created.data.pipeline.activePoseId, null);
  assert.equal(created.data.pipeline.awaitingConfirm, false);
  assert.deepEqual(created.data.quota, { enabled: true, dailyLimit: 12, usedToday: 2, remainingToday: 10 });
  const pipelineId = created.data.pipeline.id;

  const listed = await f.send('/api/m/ai/pipelines', { cookie: f.cookieA });
  assert.equal(listed.status, 200, JSON.stringify(listed.data));
  assert.equal(listed.data.items.length, 1);
  assert.equal(listed.data.items[0].id, pipelineId);
  assert.deepEqual(listed.data.quota, created.data.quota);
  const otherTenant = await f.send(`/api/m/ai/pipelines/${pipelineId}`, { cookie: f.cookieB });
  assert.equal(otherTenant.status, 404);
  assert.equal(otherTenant.data.error.code, 'ai_pipeline_not_found');
  const earlyRedraw = await f.send(`/api/m/ai/pipelines/${pipelineId}/redraw`, {
    method: 'POST', cookie: f.cookieA, body: { op: 'flat' },
  });
  assert.equal(earlyRedraw.status, 409);
  assert.equal(earlyRedraw.data.error.code, 'ai_pipeline_conflict');

  const flatJobId = await waitForValue(() => {
    const call = f.studio.calls.find(item => item.path === '/admin/studio/api/internal/merchant/flat-lay');
    return call ? jobIdA : '';
  }, 'flat submission');
  const flatCall = f.studio.calls.find(item => item.path === '/admin/studio/api/internal/merchant/flat-lay');
  assert.equal(flatJobId, jobIdA);
  assert.equal(flatCall.formMerchantId, f.a.id);
  assert.equal(flatCall.formPipelineKeyframes, '1');
  assert.match(flatCall.formRequestId, /^pl-flat-[0-9a-f]{40}$/);
  assert.equal(flatCall.formFiles, 3);
  f.studio.state.jobs.set(jobIdA, { status: 'succeeded' });

  await waitForValue(() => f.studio.calls.some(item => item.path === '/admin/studio/api/internal/merchant/model-shot')
    ? jobIdB : '', 'model submission');
  const modelCall = f.studio.calls.find(item => item.path === '/admin/studio/api/internal/merchant/model-shot');
  assert.equal(modelCall.formMerchantId, f.a.id);
  assert.equal(modelCall.formModelId, 'm-french');
  assert.equal(modelCall.formSceneId, 'studio');
  assert.match(modelCall.formRequestId, /^pl-model-[0-9a-f]{40}$/);
  assert.equal(modelCall.formFiles.length, 1);
  assert.equal(modelCall.formFiles[0].matches, true);
  const garmentCall = f.studio.calls.find(item => item.path === '/admin/studio/api/ai/garment-name');
  assert.equal(garmentCall.json.merchantId, f.a.id);
  assert.equal(garmentCall.json.jobId, jobIdA);
  assert.equal(Object.hasOwn(garmentCall.json, 'categories'), false);
  f.studio.state.jobs.set(jobIdB, { status: 'succeeded' });

  const completed = await waitForValue(async () => {
    const res = await f.send(`/api/m/ai/pipelines/${pipelineId}`, { cookie: f.cookieA });
    return res.data?.pipeline?.status === 'pending_confirm' ? res.data : null;
  }, 'pipeline completion');
  assert.equal(completed.pipeline.awaitingConfirm, true);
  assert.equal(completed.pipeline.keyframeMediaIds.length, 3);
  assert.equal(completed.pipeline.generatedName, '法式收腰连衣裙');
  assert.equal(completed.pipeline.generatedDescription, '轻盈垂感，通勤约会都合适。 #法式 #连衣裙 #通勤 #温柔');
  assert.deepEqual(completed.pipeline.generatedTags, ['法式', '连衣裙', '通勤', '温柔']);
  assert.equal(completed.pipeline.categoryId, null);
  assert.match(completed.pipeline.poseId, /^pose-\d+$/);
  assert.equal(completed.pipeline.activePoseId, null);
  assert.equal(completed.pipeline.product.archived, true);
  assert.equal(completed.pipeline.product.name, '法式收腰连衣裙');
  assert.deepEqual(completed.pipeline.product.mediaIds,
    [completed.pipeline.modelMediaId, completed.pipeline.flatMediaId]);
  assert.deepEqual(completed.quota, { enabled: true, dailyLimit: 12, usedToday: 2, remainingToday: 10 });
  const draftId = completed.pipeline.draftProductId;

  const invalidRedraw = await f.send(`/api/m/ai/pipelines/${pipelineId}/redraw`, {
    method: 'POST', cookie: f.cookieA, body: { op: 'flat', modelId: 'm-french' },
  });
  assert.equal(invalidRedraw.status, 400);
  const forgedRedrawPose = await f.send(`/api/m/ai/pipelines/${pipelineId}/redraw`, {
    method: 'POST', cookie: f.cookieA, body: { op: 'model', modelId: 'm-french', poseId: 'pose-forged' },
  });
  assert.equal(forgedRedrawPose.status, 400);
  const missingRedraw = await f.send('/api/m/ai/pipelines/missing-id/redraw', {
    method: 'POST', cookie: f.cookieA, body: { op: 'model' },
  });
  assert.equal(missingRedraw.status, 404);
  assert.equal(missingRedraw.data.error.code, 'ai_pipeline_not_found');

  const oldModelMediaId = completed.pipeline.modelMediaId;
  const oldPoseId = completed.pipeline.poseId;
  const redrawing = await f.send(`/api/m/ai/pipelines/${pipelineId}/redraw`, {
    method: 'POST', cookie: f.cookieA, body: { op: 'model', modelId: 'm-minimal' },
  });
  assert.equal(redrawing.status, 200, JSON.stringify(redrawing.data));
  assert.equal(redrawing.data.pipeline.activeOp, 'model');
  assert.equal(redrawing.data.pipeline.activeOpStatus, 'running');
  assert.equal(redrawing.data.pipeline.activeModelId, 'm-minimal');
  assert.equal(redrawing.data.pipeline.activeSceneId, 'studio');
  assert.deepEqual(redrawing.data.quota, { enabled: true, dailyLimit: 12, usedToday: 3, remainingToday: 9 });
  await waitForValue(() => f.studio.calls.filter(item => item.path === '/admin/studio/api/internal/merchant/model-shot').length >= 2
    ? jobIdC : '', 'redraw submission');
  assert.equal(f.studio.calls.filter(item => item.path === '/admin/studio/api/internal/merchant/model-shot').at(-1).formExcludePoseId, oldPoseId);
  f.studio.state.jobs.set(jobIdC, { status: 'succeeded' });
  const redrawn = await waitForValue(async () => {
    const res = await f.send(`/api/m/ai/pipelines/${pipelineId}`, { cookie: f.cookieA });
    return res.data?.pipeline?.activeOp === null && res.data.pipeline.modelMediaId !== oldModelMediaId ? res.data : null;
  }, 'model redraw completion');
  assert.equal(redrawn.pipeline.status, 'pending_confirm');
  assert.equal(redrawn.pipeline.modelId, 'm-minimal');
  assert.equal(redrawn.pipeline.sceneId, 'studio');
  assert.notEqual(redrawn.pipeline.poseId, oldPoseId);
  assert.equal(redrawn.pipeline.activePoseId, null);
  assert.equal(redrawn.pipeline.flatMediaId, completed.pipeline.flatMediaId);
  assert.deepEqual(redrawn.pipeline.product.mediaIds,
    [redrawn.pipeline.modelMediaId, redrawn.pipeline.flatMediaId]);
  assert.deepEqual(redrawn.quota, { enabled: true, dailyLimit: 12, usedToday: 3, remainingToday: 9 });

  const published = await f.send(`/api/mobile/products/${draftId}/status`, {
    method: 'PATCH', cookie: f.cookieA, body: { archived: false },
  });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const afterPublish = await f.send(`/api/m/ai/pipelines/${pipelineId}`, { cookie: f.cookieA });
  assert.equal(afterPublish.status, 200);
  assert.equal(afterPublish.data.pipeline.awaitingConfirm, false);
  assert.equal(afterPublish.data.pipeline.product.archived, false);
  const locked = await f.send(`/api/m/ai/pipelines/${pipelineId}/redraw`, {
    method: 'POST', cookie: f.cookieA, body: { op: 'flat' },
  });
  assert.equal(locked.status, 409);
  assert.equal(locked.data.error.code, 'ai_pipeline_conflict');

  const second = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA,
    body: { videoMediaId: video.id, modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(second.status, 201, JSON.stringify(second.data));
  await waitForValue(() => f.studio.calls.filter(item => item.path === '/admin/studio/api/internal/merchant/flat-lay').length >= 2
    ? 'submitted' : '', 'second flat submission');
  f.studio.state.jobs.set('mj-' + 'd'.repeat(32), { status: 'failed', error: '平拍生成失败' });
  const failedSecond = await waitForValue(async () => {
    const res = await f.send(`/api/m/ai/pipelines/${second.data.pipeline.id}`, { cookie: f.cookieA });
    return res.data?.pipeline?.status === 'failed' ? res.data : null;
  }, 'second pipeline failure');
  assert.equal(failedSecond.pipeline.failedStep, 'flat');
  assert.deepEqual(failedSecond.quota, { enabled: true, dailyLimit: 12, usedToday: 3, remainingToday: 9 });
  const retryWithBody = await f.send(`/api/m/ai/pipelines/${second.data.pipeline.id}/retry`, {
    method: 'POST', cookie: f.cookieA, body: {},
  });
  assert.equal(retryWithBody.status, 400);
  const retried = await f.send(`/api/m/ai/pipelines/${second.data.pipeline.id}/retry`, {
    method: 'POST', cookie: f.cookieA,
  });
  assert.equal(retried.status, 200, JSON.stringify(retried.data));
  assert.equal(retried.data.pipeline.status, 'queued');
  assert.deepEqual(retried.data.quota, { enabled: true, dailyLimit: 12, usedToday: 5, remainingToday: 7 });
});

test('AI pipeline HTTP accepts 1-3 image sources, skips extraction, reuses uploaded images on flat redraw and refunds failures', async t => {
  const f = await fixture(t, { pipelineWorkerOptions: { pollIntervalMs: 10, jobPollMs: 10 } });
  await f.setLimit(f.a.id, 12);
  const uploadImage = async cookie => {
    const res = await f.uploadMedia(cookie, image);
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.id;
  };
  const imageA = await uploadImage(f.cookieA);
  const imageB = await uploadImage(f.cookieA);
  const imageC = await uploadImage(f.cookieA);
  const otherImage = await uploadImage(f.cookieB);
  const videoForm = new FormData();
  videoForm.set('kind', 'video');
  videoForm.set('file', new Blob([videoBytes], { type: 'video/mp4' }), 'clip.mp4');
  const videoResponse = await fetch(f.service.url + '/api/mobile/media/upload', {
    method: 'POST', headers: { Cookie: f.cookieA, Origin: f.service.url }, body: videoForm,
  });
  const video = await videoResponse.json();
  assert.equal(videoResponse.status, 201, JSON.stringify(video));

  for (const body of [
    { modelId: 'm-french', sceneId: 'studio' },
    { videoMediaId: video.id, imageMediaIds: [imageA], modelId: 'm-french', sceneId: 'studio' },
    { sourceVideoMediaId: video.id, imageMediaIds: [imageA], modelId: 'm-french', sceneId: 'studio' },
    { videoMediaId: video.id, sourceVideoMediaId: video.id, modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [imageA, imageB, imageC, imageA], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [imageA, imageA], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [video.id], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: [otherImage], modelId: 'm-french', sceneId: 'studio' },
    { imageMediaIds: ['missing-image'], modelId: 'm-french', sceneId: 'studio' },
  ]) {
    const res = await f.send('/api/m/ai/pipelines', { method: 'POST', cookie: f.cookieA, body });
    assert.equal(res.status, 400, `${JSON.stringify(body)} -> ${JSON.stringify(res.data)}`);
  }

  const created = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA,
    body: { imageMediaIds: [imageA, imageB], modelId: 'm-french' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.pipeline.status, 'flat_running');
  assert.equal(created.data.pipeline.sceneId, 'studio');
  assert.equal(created.data.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(created.data.pipeline.keyframeMediaIds, [imageA, imageB]);
  assert.equal(created.data.pipeline.flatMediaId, null);
  assert.deepEqual(created.data.quota, { enabled: true, dailyLimit: 12, usedToday: 2, remainingToday: 10 });
  const pipelineId = created.data.pipeline.id;

  const firstFlatCall = await waitForValue(() => f.studio.calls.find(call => call.path === '/admin/studio/api/internal/merchant/flat-lay') || null, 'image flat submission');
  assert.equal(firstFlatCall.formFiles, 2, 'flat submission uses both uploaded images');
  assert.equal(f.studio.calls.filter(call => call.path === '/admin/studio/api/video-frames/extract').length, 0, 'image mode skips video extraction');
  f.studio.state.jobs.set(jobIdA, { status: 'succeeded' });
  await waitForValue(() => f.studio.calls.find(call => call.path === '/admin/studio/api/internal/merchant/model-shot') || null, 'image model submission');
  f.studio.state.jobs.set(jobIdB, { status: 'succeeded' });
  const completed = await waitForValue(async () => {
    const res = await f.send(`/api/m/ai/pipelines/${pipelineId}`, { cookie: f.cookieA });
    return res.data?.pipeline?.status === 'pending_confirm' ? res.data : null;
  }, 'image pipeline completion');
  assert.equal(completed.pipeline.sourceVideoMediaId, null);
  assert.equal(completed.pipeline.sceneId, 'studio');
  assert.match(completed.pipeline.poseId, /^pose-\d+$/);
  assert.deepEqual(completed.pipeline.keyframeMediaIds, [imageA, imageB]);
  assert.deepEqual(completed.quota, { enabled: true, dailyLimit: 12, usedToday: 2, remainingToday: 10 });
  const oldFlatMediaId = completed.pipeline.flatMediaId;
  const oldModelMediaId = completed.pipeline.modelMediaId;

  const redrawing = await f.send(`/api/m/ai/pipelines/${pipelineId}/redraw`, {
    method: 'POST', cookie: f.cookieA, body: { op: 'flat' },
  });
  assert.equal(redrawing.status, 200, JSON.stringify(redrawing.data));
  assert.equal(redrawing.data.pipeline.activeOp, 'flat');
  assert.deepEqual(redrawing.data.quota, { enabled: true, dailyLimit: 12, usedToday: 3, remainingToday: 9 });
  const redrawFlatCall = await waitForValue(() => {
    const calls = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/flat-lay');
    return calls.length >= 2 ? calls.at(-1) : null;
  }, 'image flat redraw submission');
  assert.equal(redrawFlatCall.formFiles, 2, 'flat redraw reuses both original uploaded images');
  assert.notEqual(redrawFlatCall.formRequestId, firstFlatCall.formRequestId);
  assert.equal(f.studio.calls.filter(call => call.path === '/admin/studio/api/video-frames/extract').length, 0);
  f.studio.state.jobs.set(jobIdC, { status: 'succeeded' });
  const redrawn = await waitForValue(async () => {
    const res = await f.send(`/api/m/ai/pipelines/${pipelineId}`, { cookie: f.cookieA });
    return res.data?.pipeline?.activeOp === null && res.data.pipeline.flatMediaId !== oldFlatMediaId ? res.data : null;
  }, 'image flat redraw completion');
  assert.equal(redrawn.pipeline.modelMediaId, oldModelMediaId);
  assert.equal(redrawn.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(redrawn.pipeline.keyframeMediaIds, [imageA, imageB]);
  assert.deepEqual(redrawn.pipeline.product.mediaIds, [oldModelMediaId, redrawn.pipeline.flatMediaId]);
  assert.deepEqual(redrawn.quota, { enabled: true, dailyLimit: 12, usedToday: 3, remainingToday: 9 });

  const failedImage = await uploadImage(f.cookieA);
  const failing = await f.send('/api/m/ai/pipelines', {
    method: 'POST', cookie: f.cookieA,
    body: { imageMediaIds: [failedImage], modelId: 'm-french', sceneId: 'studio' },
  });
  assert.equal(failing.status, 201, JSON.stringify(failing.data));
  assert.equal(failing.data.pipeline.status, 'flat_running');
  assert.deepEqual(failing.data.quota, { enabled: true, dailyLimit: 12, usedToday: 5, remainingToday: 7 });
  await waitForValue(() => {
    const calls = f.studio.calls.filter(call => call.path === '/admin/studio/api/internal/merchant/flat-lay');
    return calls.length >= 3 ? calls.at(-1) : null;
  }, 'failing image flat submission');
  f.studio.state.jobs.set('mj-' + 'd'.repeat(32), { status: 'failed' });
  const failed = await waitForValue(async () => {
    const res = await f.send(`/api/m/ai/pipelines/${failing.data.pipeline.id}`, { cookie: f.cookieA });
    return res.data?.pipeline?.status === 'failed' ? res.data : null;
  }, 'image pipeline failure');
  assert.equal(failed.pipeline.failedStep, 'flat');
  assert.equal(failed.pipeline.sourceVideoMediaId, null);
  assert.deepEqual(failed.pipeline.keyframeMediaIds, [failedImage]);
  assert.deepEqual(failed.quota, { enabled: true, dailyLimit: 12, usedToday: 3, remainingToday: 9 });
  assert.equal(f.studio.calls.filter(call => call.path === '/admin/studio/api/video-frames/extract').length, 0);
});
