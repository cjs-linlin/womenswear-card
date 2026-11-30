import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm, rmdir, stat, symlink, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { copyLocalDatabase, verifyLocalDatabase } from '../../src/server/local-backup.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');

async function removeDatabase(filename) {
  for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(filename + suffix, { force: true });
}

async function eventually(read) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(40);
  }
  assert.fail('没有及时达到预期的持久化状态。');
}

async function call(service, route, { method = 'GET', token, body, status = 200 } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetchAsFixtureAdmin(service.url + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = response.headers.get('content-type')?.includes('application/json')
    ? await response.json() : Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, status, method + ' ' + (value.error?.code ?? ''));
  return value;
}

test('M6 online WAL backup restores the saved card, protected media and durable notification', async t => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'enterprise-card-backup-'));
  const liveFile = join(directory, 'live.sqlite');
  const backupDirectory = join(directory, 'snapshot');
  const restoreDirectory = join(directory, 'recovery');
  const backupFile = join(backupDirectory, 'merchants.sqlite');
  const restoredFile = join(restoreDirectory, 'merchants.sqlite');
  const adminToken = randomBytes(32).toString('base64url');
  const clock = Date.now();
  const rootConnection = new DatabaseSync(liveFile);
  let live;
  let restored;
  t.after(async () => {
    await Promise.all([live?.close(), restored?.close()]);
    rootConnection.close();
    await removeDatabase(liveFile);
    for (const [path, folder] of [[backupFile, backupDirectory], [restoredFile, restoreDirectory]]) {
      await removeDatabase(path);
      await rmdir(folder).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    await rmdir(directory);
  });
  assert.equal(rootConnection.prepare('PRAGMA journal_mode = WAL').get().journal_mode, 'wal');
  live = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development',
    filename: liveFile, adminToken, port: 0, now: () => clock,
    sendNotification: async () => ({ outcome: 'retry' }),
  });

  const admin = (route, body) => call(live, route, { method: 'POST', token: adminToken, body, status: 201 });
  const merchant = await admin('/api/admin/merchants', { name: '备份演练账号' });
  const { code } = await admin('/api/admin/merchants/' + merchant.id + '/invites');
  const openId = 'backup-recovery-fixture';
  const { token } = await admin('/api/dev/sessions', { openId });
  await call(live, '/api/dev/invite/redemptions', { method: 'POST', token, body: { code } });
  const merchantPath = '/api/merchants/' + merchant.id;
  const owner = (path, options = {}) => call(live, merchantPath + path, { token, ...options });
  const upload = () => owner('/media', { method: 'POST', status: 201, body: { kind: 'image', data: image.toString('base64') } });
  const publicImage = await upload();
  const qr = await upload();
  const contact = { name: '备份合成联系人', phone: '010-00001234', address: '合成地址', qrMediaId: qr.id };
  await owner('/company/contact', { method: 'PUT', body: contact });
  await owner('/company/profile', {
    method: 'PUT', body: { name: '备份前资料', description: '原发布版文字', intro: { enabled: true, mediaIds: [publicImage.id] } },
  });
  const { id: template } = await owner('/cards/templates', {
    method: 'POST', status: 201, body: { name: '恢复演练名片', sections: { intro: { selected: true } } },
  });
  const templatePath = '/cards/templates/' + template;
  const publication = await owner(templatePath + '/publish', { method: 'POST' });
  const cardPath = '/api/cards/' + publication.card;
  const contactPath = cardPath + '/contact';
  const notificationPath = '/company/notifications';
  await owner(notificationPath, { method: 'PUT', body: { enabled: true, groupName: '本机合成接收端' } });
  const { token: visitor } = await call(live, cardPath + '/visitor', { method: 'POST', status: 201 });
  const { questions } = await call(live, contactPath, { token: visitor });
  const form = {
    revision: publication.revision,
    submissionKey: 'm6-backup-recovery-001',
    answers: { businessType: questions[0].options[0], requirement: '恢复演练合成需求' },
  };
  await call(live, contactPath, { method: 'POST', token: visitor, body: form });
  const pending = await eventually(() => rootConnection.prepare(
    "SELECT id, state, attempts FROM notification_outbox WHERE kind='lead' AND state='pending' AND attempts=1",
  ).get());
  assert.ok((await stat(liveFile + '-wal')).size > 32);

  const captured = await copyLocalDatabase(liveFile, backupDirectory);
  assert.equal(captured.path, backupFile);
  assert.ok(captured.pages > 0);
  assert.deepEqual(await verifyLocalDatabase(backupFile), { path: backupFile, pages: captured.pages });
  assert.deepEqual(await readdir(backupDirectory), ['merchants.sqlite']);
  const backupBytes = await readFile(backupFile);

  await owner('/company/profile', { method: 'PUT', body: { name: '演练期间修改' } });
  await owner(templatePath + '/sync', { method: 'POST' });
  assert.equal((await call(live, cardPath)).company.name, '演练期间修改');
  await assert.rejects(copyLocalDatabase(backupFile, backupDirectory), /已经存在/);
  assert.deepEqual(await readFile(backupFile), backupBytes);

  const recoveryStarted = performance.now();
  const recovered = await copyLocalDatabase(backupFile, restoreDirectory);
  assert.equal(recovered.path, restoredFile);
  assert.deepEqual(await readdir(restoreDirectory), ['merchants.sqlite']);
  const inspector = new DatabaseSync(restoredFile, { readOnly: true });
  try {
    assert.deepEqual(inspector.prepare("SELECT id, state, attempts FROM notification_outbox WHERE kind='lead'").get(), pending);
    assert.equal(inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n, 1);
  } finally {
    inspector.close();
  }
  restored = await startLocalMerchantServer({ ...adminTestOptions(adminToken), authMode: 'development', filename: restoredFile, adminToken, port: 0, now: () => clock + 30_000 });
  const recoveredCard = await call(restored, cardPath);
  assert.equal(recoveredCard.revision, publication.revision);
  assert.equal(recoveredCard.company.name, '备份前资料');
  assert.equal(recoveredCard.company.description, '原发布版文字');
  assert.deepEqual(await call(restored, cardPath + '/media/' + publicImage.id), image);
  await call(restored, cardPath + '/media/' + qr.id, { status: 404 });
  await call(restored, contactPath + '/qr', { status: 401 });
  assert.deepEqual(await call(restored, contactPath + '/qr', { token: visitor }), image);
  assert.equal((await call(restored, contactPath, { token: visitor })).contact.address, contact.address);
  assert.equal((await call(restored, contactPath)).contact.locked, true);
  assert.equal((await call(restored, contactPath, { method: 'POST', token: visitor, body: form })).contact.locked, false);
  await call(restored, merchantPath + notificationPath, { token, status: 401 });
  const { token: fresh } = await call(restored, '/api/dev/sessions', {
    method: 'POST', token: adminToken, body: { openId }, status: 201,
  });
  const delivered = await eventually(async () => {
    const settings = await call(restored, merchantPath + notificationPath, { token: fresh });
    return settings.delivery.delivered === 1 && settings.delivery.pending === 0;
  });
  assert.equal(delivered, true);
  assert.deepEqual(await readFile(backupFile), backupBytes);
  t.diagnostic('合成库备份 ' + captured.elapsedMs + ' ms，恢复至 HTTP 回读和投递 ' + Math.round(performance.now() - recoveryStarted) + ' ms。');
});

test('M6 backup rejects existing directories, symlink paths and damaged or inconsistent data', async t => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'enterprise-card-backup-checks-'));
  const source = join(directory, 'source.sqlite');
  const invalid = join(directory, 'invalid.sqlite');
  const existing = join(directory, 'existing');
  const alias = join(directory, 'alias');
  const attempted = join(directory, 'failed-export');
  const marker = join(existing, 'marker.txt');
  await mkdir(existing);
  await writeFile(marker, '保留原文件');
  t.after(async () => {
    await removeDatabase(source);
    await rm(invalid, { force: true });
    await rm(alias, { force: true });
    await rm(marker, { force: true });
    await rmdir(existing);
    await rmdir(directory);
  });
  openLocalMerchantStore(source).close();
  await assert.rejects(copyLocalDatabase(source, existing), /已经存在/);
  assert.equal(await readFile(marker, 'utf8'), '保留原文件');
  await symlink(directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(verifyLocalDatabase(join(alias, 'source.sqlite')), /普通目录/);
  await assert.rejects(copyLocalDatabase(source, join(alias, 'clone')), /普通目录/);
  await writeFile(invalid, '损坏的 SQLite 文件');
  await assert.rejects(copyLocalDatabase(invalid, attempted));
  await assert.rejects(stat(attempted), { code: 'ENOENT' });
  const broken = new DatabaseSync(source, { enableForeignKeyConstraints: false });
  try {
    broken.prepare('INSERT INTO company_profiles (merchant_id, name) VALUES (?, ?)').run('missing-merchant', '外键不完整');
  } finally {
    broken.close();
  }
  await assert.rejects(verifyLocalDatabase(source), /外键/);
  await assert.rejects(copyLocalDatabase(source, attempted), /外键/);
  await assert.rejects(stat(attempted), { code: 'ENOENT' });
});
