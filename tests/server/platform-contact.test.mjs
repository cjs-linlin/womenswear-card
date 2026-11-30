import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { adminTestOptions, fetchAsFixtureAdmin } from '../support/admin-fixture.mjs';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzGkAAAAASUVORK5CYII=', 'base64');
const base = '/api/admin/platform-contact';
const publicBase = '/api/public/platform-contact';
function form(bytes = PHOTO, kind = 'image') {
  const body = new FormData(); body.append('kind', kind); body.append('file', new Blob([bytes], { type: 'application/octet-stream' }), 'sample.bin'); return body;
}
async function fixture(t, platformContactDefaults) {
  const directory = await mkdtemp(join(tmpdir(), 'card-platform-contact-'));
  const filename = join(directory, 'test.sqlite'), token = 'platform-fixture-' + randomUUID();
  const service = await startLocalMerchantServer({ ...adminTestOptions(token), authMode: 'development', filename, port: 0, platformContactDefaults });
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const admin = (path = base, options = {}) => fetchAsFixtureAdmin(service.url + path, { ...options, headers: { Authorization: 'Bearer ' + token, ...options.headers } });
  const put = body => admin(base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { filename, service, admin, put, read: async () => (await fetch(service.url + publicBase)).json() };
}

test('public contact is a narrow anonymous projection and empty configuration is friendly', async t => {
  const f = await fixture(t, {});
  const result = await f.read();
  assert.deepEqual(result, { wechatId: '', phone: '', qrUrl: '', note: '添加微信获取开通码' });
  assert.equal((await fetch(f.service.url + base)).status, 401);
  assert.equal((await fetch(f.service.url + base, { headers: { Authorization: 'Bearer merchant-or-forged-token' } })).status, 401);
  assert.equal((await fetch(f.service.url + base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal((await fetch(f.service.url + base + '/qr', { method: 'POST', body: form() })).status, 401);
});

test('environment defaults apply only before the administrator saves, including an intentional clear', async t => {
  const before = { wechat: process.env.PLATFORM_WECHAT_ID, phone: process.env.PLATFORM_PHONE };
  process.env.PLATFORM_WECHAT_ID = 'sample_support'; process.env.PLATFORM_PHONE = '13800000000';
  t.after(() => { for (const [key,value] of [['PLATFORM_WECHAT_ID',before.wechat],['PLATFORM_PHONE',before.phone]]) { if(value===undefined)delete process.env[key];else process.env[key]=value; } });
  const f = await fixture(t);
  assert.equal((await f.read()).wechatId, 'sample_support');
  assert.equal((await f.read()).phone, '13800000000');
  assert.equal((await f.put({ wechatId: '', phone: '', qrAssetId: null, note: '' })).status, 200);
  assert.deepEqual(await f.read(), { wechatId: '', phone: '', qrUrl: '', note: '' });
});

test('administrator updates trim public fields and reject invalid or private input atomically', async t => {
  const f = await fixture(t, {});
  const body = { wechatId: '  sample_admin  ', phone: ' +86 13800000000 ', note: ' 添加微信获取开通码 ', qrAssetId: null };
  assert.equal((await f.put(body)).status, 200);
  const expected = { wechatId: 'sample_admin', phone: '+86 13800000000', note: '添加微信获取开通码', qrUrl: '' };
  assert.deepEqual(await f.read(), expected);
  assert.equal((await (await f.admin()).json()).qrAssetId, null);
  for(const patch of [{phone:'javascript:alert(1)'},{wechatId:'bad\nvalue'},{note:'字'.repeat(101)},{wechatId:'a'.repeat(65)},{qrAssetId:'missing'},{adminToken:'private'},{note:1}]){
    assert.equal((await f.put({...body,...patch})).status,400);
    assert.deepEqual(await f.read(), expected);
  }
  const denied = await f.admin(base, { method: 'PUT', headers: { Origin: 'https://outside.invalid', 'Content-Type':'application/json' }, body:JSON.stringify(body) });
  assert.equal(denied.status,403);
});

test('QR upload is administrator-only and only the currently bound platform image becomes public', async t => {
  const f = await fixture(t, {});
  const upload = async () => { const response=await f.admin(base+'/qr',{method:'POST',body:form()});assert.equal(response.status,201);return response.json(); };
  const first=await upload();
  assert.equal((await fetch(f.service.url+publicBase+'/qr/'+first.id)).status,404);
  assert.equal((await fetch(f.service.url+first.previewUrl)).status,401);
  const preview=await f.admin(first.previewUrl); assert.equal(preview.status,200);assert.deepEqual(Buffer.from(await preview.arrayBuffer()),PHOTO);
  assert.equal((await f.put({qrAssetId:first.id})).status,200);
  const current=await f.read();assert.ok(!('qrAssetId' in current));assert.match(current.qrUrl,/^\/api\/public\/platform-contact\/qr\//);
  const image=await fetch(f.service.url+current.qrUrl);assert.equal(image.headers.get('content-type'),'image/png');assert.equal(image.headers.get('cache-control'),'no-store');assert.equal(image.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await image.arrayBuffer()),PHOTO);
  const second=await upload();assert.equal((await f.put({qrAssetId:second.id})).status,200);
  assert.equal((await fetch(f.service.url+current.qrUrl)).status,404);
  assert.equal((await fetch(f.service.url+(await f.read()).qrUrl)).status,200);
  assert.equal((await f.put({qrAssetId:null})).status,200);
  assert.equal((await fetch(f.service.url+publicBase+'/qr/'+second.id)).status,404);
});

test('merchant images cannot be bound or exposed as platform QR assets and no synthetic platform merchant is created', async t => {
  const f=await fixture(t,{});const store=openLocalMerchantStore(f.filename);
  assert.equal(store.listMerchants().length,0);
  const merchant=store.createMerchant('合成资料账号');const image=store.uploadMedia(merchant.id,{kind:'image',bytes:PHOTO});store.close();
  assert.equal((await f.put({qrAssetId:image.id})).status,400);
  assert.equal((await fetch(f.service.url+publicBase+'/qr/'+image.id)).status,404);
  assert.equal((await f.admin(base+'/media/'+image.id)).status,404);
});

test('platform images reuse file signature and size validation', async t => {
  const f=await fixture(t,{});
  assert.equal((await f.admin(base+'/qr',{method:'POST',body:form(Buffer.from('not an image'))})).status,415);
  assert.equal((await f.admin(base+'/qr',{method:'POST',body:form(Buffer.alloc(5*1024*1024+1))})).status,413);
  assert.equal((await f.admin(base+'/qr',{method:'POST',body:form(PHOTO,'video')})).status,400);
  const forged=form();forged.append('sourceMediaId','merchant-image');assert.equal((await f.admin(base+'/qr',{method:'POST',body:forged})).status,400);
  assert.equal((await f.admin(base+'/qr',{method:'POST',body:new FormData()})).status,400);
});

test('safe initialization is repeatable and preserves saved contact and existing merchant data', async t => {
  const directory=await mkdtemp(join(tmpdir(),'card-platform-migrate-'));t.after(()=>rm(directory,{recursive:true,force:true}));const filename=join(directory,'test.sqlite');
  let store=openLocalMerchantStore(filename);const merchant=store.createMerchant('保留的合成资料');const image=store.uploadPlatformContactQr({kind:'image',bytes:PHOTO});
  store.savePlatformContact({wechatId:'sample_admin',qrAssetId:image.id,note:'联系开通'});store.close();
  for(let i=0;i<3;i++){store=openLocalMerchantStore(filename);assert.equal(store.getMerchant(merchant.id).name,'保留的合成资料');assert.equal(store.listMerchants().length,1);assert.equal(store.getPlatformContact().qrAssetId,image.id);assert.deepEqual(Buffer.from(store.getPlatformContactQr(image.id,{publicOnly:true}).content),PHOTO);store.close();}
});
