import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');

test('multipart media uploads persist exact bytes and enforce session, tenant, type and size limits', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'enterprise-card-native-upload-'));
  const filename = join(directory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  const service = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename, adminToken, port: 0 });
  t.after(async () => {
    await service.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
    await rmdir(directory);
  });
  async function api(path, token = adminToken, body) {
    const response = await fetchAsFixtureAdmin(service.url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok);
    return response.json();
  }
  const merchant = await api('/api/admin/merchants', adminToken, { name: 'Native upload test' });
  const other = await api('/api/admin/merchants', adminToken, { name: 'Other tenant' });
  const session = await api('/api/dev/sessions', adminToken, { openId: 'native-upload-test' });
  const invite = await api('/api/admin/merchants/' + merchant.id + '/invites', adminToken, {});
  await api('/api/dev/invite/redemptions', session.token, { code: invite.code });
  function form(bytes = PHOTO, kind = 'image') {
    const body = new FormData();
    body.append('kind', kind);
    body.append('file', new Blob([bytes], { type: 'application/octet-stream' }), 'mobile-file.bin');
    return body;
  }
  const upload = (body, id = merchant.id, token = session.token) => fetch(
    service.url + '/api/merchants/' + id + '/media/upload',
    { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body });
  const created = await upload(form());
  assert.equal(created.status, 201);
  const media = await created.json();
  assert.equal(media.contentType, 'image/png');
  const stored = await fetch(service.url + '/api/merchants/' + merchant.id + '/media/' + media.id,
    { headers: { Authorization: 'Bearer ' + session.token } });
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), PHOTO);
  assert.equal((await upload(form(), merchant.id, '')).status, 401);
  assert.equal((await upload(form(), other.id)).status, 403);
  assert.equal((await upload(form(PHOTO, 'video'))).status, 415);
  assert.equal((await upload(form(Buffer.alloc(5 * 1024 * 1024 + 1)))).status, 413);
  const duplicated = form();
  duplicated.append('file', new Blob([PHOTO]), 'second.png');
  assert.equal((await upload(duplicated)).status, 400);
  const missing = new FormData();
  missing.append('kind', 'image');
  assert.equal((await upload(missing)).status, 400);
  const cropBody = form();
  cropBody.append('sourceMediaId', media.id);
  const cropResponse = await upload(cropBody);
  assert.equal(cropResponse.status, 201);
  const cropped = await cropResponse.json();
  assert.equal(cropped.sourceMediaId, media.id);
  const again = form();
  again.append('sourceMediaId', cropped.id);
  const recropped = await (await upload(again)).json();
  assert.equal(recropped.sourceMediaId, media.id);
  const foreignSession = await api('/api/dev/sessions', adminToken, { openId: 'foreign-source' });
  const foreignInvite = await api('/api/admin/merchants/' + other.id + '/invites', adminToken, {});
  await api('/api/dev/invite/redemptions', foreignSession.token, { code: foreignInvite.code });
  const foreignImage = await (await upload(form(), other.id, foreignSession.token)).json();
  const foreignCrop = form();
  foreignCrop.append('sourceMediaId', foreignImage.id);
  assert.equal((await upload(foreignCrop)).status, 400);
  const videoBytes = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d646174', 'hex');
  const videoBody = form(videoBytes, 'video');
  videoBody.append('poster', PHOTO.toString('base64'));
  const videoResponse = await upload(videoBody);
  assert.equal(videoResponse.status, 201);
  const video = await videoResponse.json();
  assert.equal(video.hasPoster, true);
  const posterPath = '/api/merchants/' + merchant.id + '/media/' + video.id + '/poster';
  const poster = await fetch(service.url + posterPath, { headers: { Authorization: 'Bearer ' + session.token } });
  assert.deepEqual(Buffer.from(await poster.arrayBuffer()), PHOTO);
  assert.equal((await fetch(service.url + posterPath)).status, 401);
  assert.equal((await fetch(service.url + posterPath.replace(merchant.id, other.id),
    { headers: { Authorization: 'Bearer ' + session.token } })).status, 403);
  const profileResponse = await fetch(service.url + '/api/merchants/' + merchant.id + '/company/profile', {
    method: 'PUT', headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Video test', intro: { enabled: true, mediaIds: [video.id, cropped.id] } }),
  });
  const saved = await profileResponse.json();
  assert.equal(saved.assets.find(asset => asset.id === video.id).hasPoster, true);
  assert.equal(saved.assets.find(asset => asset.id === cropped.id).sourceMediaId, media.id);
  const template = await api('/api/merchants/' + merchant.id + '/cards/templates', session.token,
    { name: 'Video only', sections: { intro: { selected: true } } });
  const shared = await api('/api/merchants/' + merchant.id + '/cards/templates/' + template.id + '/publish', session.token, {});
  const published = await (await fetch(service.url + '/api/cards/' + shared.card)).json();
  assert.ok(published.assets.every(asset => !Object.hasOwn(asset, 'sourceMediaId')));
  assert.equal((await fetch(service.url + '/api/cards/' + shared.card + '/media/' + media.id)).status, 404);
  const publicPoster = await fetch(service.url + '/api/cards/' + shared.card + '/media/' + video.id + '/poster?v=' + shared.revision);
  assert.deepEqual(Buffer.from(await publicPoster.arrayBuffer()), PHOTO);
  const excluded = await upload(form(videoBytes, 'video'));
  const hidden = await excluded.json();
  assert.equal((await fetch(service.url + '/api/cards/' + shared.card + '/media/' + hidden.id + '/poster')).status, 404);
});
