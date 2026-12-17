import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createRuntimeDatabase, seedRuntimeOwner, RUNTIME_NOW, RUNTIME_OWNER, RUNTIME_ENVIRONMENT } from '../support/cloudbase-pg-runtime-harness.mjs';
import { createBusinessBus, businessDigest } from '../../src/server/storage/cloudbase-pg/business-bus.mjs';
import { BUSINESS_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/business-registry.mjs';
import { RUNTIME_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/runtime-registry.mjs';
import { MEDIA_RUNTIME_RPC_DESCRIPTORS, mediaRuntimeDigest } from '../../src/server/storage/cloudbase-pg/media-runtime-registry.mjs';
import { MEDIA_RUNTIME_CATALOG_SQL, validateMediaRuntimeCatalog } from '../../src/server/storage/cloudbase-pg/media-runtime-schema-contract.mjs';
import { decodeRuntimeError } from '../../src/server/storage/cloudbase-pg/runtime-errors.mjs';
import { createProductionMediaExtension } from '../../src/server/storage/cloudbase-pg/production-media-adapter.mjs';
import { createCardExtension } from '../../src/server/storage/cloudbase-pg/card-adapter.mjs';
import { createContentExtension } from '../../src/server/storage/cloudbase-pg/content-adapter.mjs';
import { createEngagementExtension } from '../../src/server/storage/cloudbase-pg/engagement-adapter.mjs';
import { createProductionCardExtension } from '../../src/server/storage/cloudbase-pg/production-card-adapter.mjs';
import { createRuntimeQuery } from '../../src/server/storage/cloudbase-pg/runtime-query.mjs';
import { createCloudbasePgBlobStore } from '../../src/server/storage/cloudbase-pg/blob-store.mjs';
import { sendHttpMedia, parseMediaRange } from '../../src/server/http-media.mjs';
import { dispatchLocalCards } from '../../src/server/local-card-routes.mjs';
import { dispatchLocalContent } from '../../src/server/local-content-routes.mjs';
import { dispatchLocalLeads } from '../../src/server/local-lead-routes.mjs';
import { dispatchPlatformContact } from '../../src/server/local-platform-contact-routes.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const VIDEO = Buffer.alloc(24); VIDEO.writeUInt32BE(24); VIDEO.write('ftyp', 4);
const error = (code, status) => e => e.code === code && e.status === status;
const mediaName = operation => `card_media_v2_${operation}`;
const adminActor = { kind: 'admin', epoch: 'e'.repeat(43), tokenDigest: 'b'.repeat(64) };

async function fixture(t) {
  const db = await createRuntimeDatabase();
  t.after(() => db.close());
  const requests = [], data = new Map(), providerCalls = [], fault = {};
  let now = RUNTIME_NOW;
  const refs = new Map();
  const add = async (ref, bytes, createdAtMs = now) => {
    data.set(ref.objectKey, Buffer.from(bytes)); refs.set(ref.objectKey, { ...ref });
    await db.query(`INSERT INTO storage.objects(id,bucket_id,name,metadata,created_at) VALUES($1,$2,$3,$4::jsonb,$5) ON CONFLICT(bucket_id,name) DO UPDATE SET metadata=excluded.metadata`,
      [randomUUID(), ref.bucket, ref.objectKey, JSON.stringify({ size: bytes.length, mimetype: ref.contentType }), new Date(createdAtMs)]);
  };
  const blobStore = {
    kind: 'cloudbase-pg-private', bucket: 'card-business-private', prefix: 'business/v1/',
    async put(ref, bytes) {
      providerCalls.push(['put', ref.objectKey]);
      const staged = (await db.query(`SELECT count(*) AS n FROM card_app.operation_requests r WHERE r.operation='card_media_v2_stage' AND r.result->'manifest'->'objects' @> $1::jsonb`,
        [JSON.stringify({ [ref.objectKey.endsWith('/poster') ? 'poster' : 'main']: ref })])).rows[0].n;
      assert.ok(Number(staged) > 0, 'durable stage precedes the first object write');
      if (fault.poster && ref.objectKey.endsWith('/poster')) throw new Error('synthetic poster failure');
      await add(ref, bytes);
    },
    async get(ref) { providerCalls.push(['get', ref.objectKey]); if (!data.has(ref.objectKey)) throw new Error('synthetic missing'); return { bytes: Buffer.from(data.get(ref.objectKey)), contentType: ref.contentType }; },
    async getRange(ref, range) { providerCalls.push(['range', ref.objectKey, range]); return { bytes: Buffer.from(data.get(ref.objectKey).subarray(range.start, range.end + 1)), contentType: ref.contentType, totalBytes: ref.bytes, ...range }; },
    async info(ref) { return data.has(ref.objectKey) ? { bytes: ref.bytes, contentType: ref.contentType } : null; },
    async *listPages({ cursor = null } = {}) {
      const sorted = [...refs.values()].filter(ref => data.has(ref.objectKey) && (cursor === null || ref.objectKey > cursor)).sort((a,b)=>a.objectKey<b.objectKey?-1:a.objectKey>b.objectKey?1:0);
      for (let index = 0; index < sorted.length || index === 0; index += 100) {
        const values = sorted.slice(index,index+100), done = index+100>=sorted.length;
        yield { items: values.map(({sha256,...ref})=>({...ref,createdAtMs:now-3600000})), cursor:done?null:values.at(-1).objectKey, done };
        if (done) break;
      }
    },
    async hashUnknownObject({createdAtMs,...ref}) { providerCalls.push(['hash',ref.objectKey]); return {...ref,sha256:businessDigest(data.get(ref.objectKey))}; },
    async remove(ref) {
      providerCalls.push(['delete', ref.objectKey]);
      const fence = (await db.query(`SELECT count(*) AS n FROM card_app.operation_requests WHERE operation='card_media_v2_fence' AND result->>'objectKey'=$1`, [ref.objectKey])).rows[0].n;
      assert.ok(Number(fence) > 0, 'durable same-lock fence precedes deletion');
      if (fault.deleteBefore) throw new Error('synthetic delete unavailable');
      data.delete(ref.objectKey); refs.delete(ref.objectKey);
      await db.query('DELETE FROM storage.objects WHERE bucket_id=$1 AND name=$2', [ref.bucket, ref.objectKey]);
      if (fault.deleteAfter) throw new Error('synthetic lost delete response');
    },
  };
  const descriptors = [...BUSINESS_RPC_DESCRIPTORS, ...RUNTIME_RPC_DESCRIPTORS, ...MEDIA_RUNTIME_RPC_DESCRIPTORS];
  const client = { async rpc(name, parameters) {
    requests.push({ name, parameters });
    if (fault.beforeRpc) await fault.beforeRpc(name, parameters);
    let value;
    try {
      value = (await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE service_role');
        await tx.query("SELECT set_config('request.jwt.claim.role','service_role',true)");
        return tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb${parameters.p_request ? ',$3::jsonb' : ''}) AS value`,
          [JSON.stringify(parameters.p_context), JSON.stringify(parameters.p_args), ...(parameters.p_request ? [JSON.stringify(parameters.p_request)] : [])]);
      })).rows[0].value;
    } catch (e) {
      throw decodeRuntimeError({ status: Number(e.code?.slice(2)), payload: { code: e.code, message: e.message } }) ?? e;
    }
    if (fault.afterRpc) await fault.afterRpc(name, parameters, value);
    return value;
  } };
  const core = createBusinessBus({ client, descriptors, now: () => now, blobStore });
  const run = fn => core.runWithContext({ actor: RUNTIME_OWNER }, fn);
  const service = fn => core.runWithContext({ actor: { kind: 'service' } }, fn);
  const pub = fn => core.runWithContext({ actor: { kind: 'public' } }, fn);
  const admin = fn => core.runWithContext({ actor: adminActor }, fn);
  const media = createProductionMediaExtension(core.bus, { blobStore, client, runMaintenance: service });
  const cards = createProductionCardExtension(core.bus, { query: createRuntimeQuery({ bus: core.bus }), client });
  const methods = { ...createContentExtension(core.bus).methods, ...createCardExtension(core.bus).methods,
    ...createEngagementExtension(core.bus).methods, ...cards.methods, ...media.methods };
  const h = { db, client, merchantId: 'runtime-owner', requests, providerCalls, blobStore, data, refs, add, fault,
    core, bus: core.bus, run, service, pub, admin, methods, media, cards, setNow: v => { now = v; } };
  await seedRuntimeOwner(h);
  const rows = (await db.query('SELECT objects FROM card_app.merchant_media')).rows;
  for (const row of rows) await add(row.objects.main, Buffer.alloc(24));
  await db.query(`INSERT INTO card_admin.admin_credentials(id,username,password_verifier,credential_source,credential_epoch,session_policy) VALUES(1,'synthetic-admin','synthetic-unusable-hash','hash',$1,'[]'::jsonb)`, [adminActor.epoch]);
  await db.query(`INSERT INTO card_admin.admin_sessions(token_digest,credential_epoch,created_at,expires_at) VALUES($1,$2,$3,$4)`, [adminActor.tokenDigest, adminActor.epoch, new Date(RUNTIME_NOW - 60000), new Date(RUNTIME_NOW + 7 * 86400000)]);
  t.after(() => core.close());
  return h;
}
function stageArgs(h, { kind = 'owner', mediaKind = 'image', withPoster = false, issuedAtMs = RUNTIME_NOW } = {}) {
  const mediaId = randomUUID(), material = mediaKind === 'video' ? VIDEO : PNG;
  const ref = (part, bytes, contentType) => ({ bucket: 'card-business-private', objectKey: `business/v1/${kind === 'owner' ? `merchant/${h.merchantId}` : 'platform'}/${mediaId}/${part}`, contentType, bytes: bytes.length, sha256: businessDigest(bytes) });
  return { operationId: randomUUID(), issuedAtMs, kind, merchantId: kind === 'owner' ? h.merchantId : null, mediaId,
    mediaKind, contentType: mediaKind === 'video' ? 'video/mp4' : 'image/png', bytes: material.length, sourceMediaId: null,
    objects: { main: ref('main', material, mediaKind === 'video' ? 'video/mp4' : 'image/png'), ...(withPoster ? { poster: ref('poster', PNG, 'image/png') } : {}) } };
}
const stageHandle = value => ({ operationId: value.operationId, issuedAtMs: value.issuedAtMs, stageHash: value.stageHash });
const call = (h, operation, args) => h.bus.callRuntime(mediaName(operation), args);

test('media runtime validates the actual additive catalog and rejects drift/overloads', async t => {
  const h = await fixture(t);
  const rows = (await h.db.query(MEDIA_RUNTIME_CATALOG_SQL)).rows[0].functions;
  assert.deepEqual(validateMediaRuntimeCatalog(rows), []);
  assert.ok(validateMediaRuntimeCatalog([...rows, { ...rows[0], arguments: 'p_other text' }]).includes('mediaRuntime.functions.exactSignatures'));
  const modified = structuredClone(rows); modified[0].securityDefiner = true;
  assert.ok(validateMediaRuntimeCatalog(modified).some(v => v.endsWith('.security')));
  modified[0].definition += '\n-- changed';
  assert.ok(validateMediaRuntimeCatalog(modified).some(v => v.endsWith('.definition')));
  const counts = (await h.db.query("SELECT (SELECT count(*) FROM card_meta.schema_migrations) AS migrations,(SELECT count(*) FROM information_schema.tables WHERE table_schema IN ('card_app','card_admin') AND table_type='BASE TABLE') AS tables")).rows[0];
  assert.equal(Number(counts.migrations), 9); assert.equal(Number(counts.tables), 21);
});

test('stage/commit are immutable and authorized; missing Storage metadata rolls back; GC order fences late commits', async t => {
  const h = await fixture(t), args = stageArgs(h), staged = await h.run(() => call(h, 'stage', args));
  assert.equal(staged.stageHash, mediaRuntimeDigest(args));
  assert.equal(staged.state, 'uploading');
  assert.deepEqual(await h.run(() => call(h, 'stage', args)), staged);
  await assert.rejects(h.run(() => call(h, 'stage', { ...args, bytes: args.bytes + 1, objects: { main: { ...args.objects.main, bytes: args.bytes + 1 } } })), error('idempotency_conflict', 409));
  await assert.rejects(h.pub(() => call(h, 'stage', stageArgs(h))), error('merchant_session_required', 401));
  await assert.rejects(h.run(() => call(h, 'commit', stageHandle(staged))), error('blob_store_unavailable', 503));
  assert.equal((await h.db.query('SELECT count(*) AS n FROM card_app.merchant_media WHERE id=$1', [args.mediaId])).rows[0].n, 0);
  const pending = await h.service(() => call(h, 'gc_claim', { ...stageHandle(staged), objects: null })); assert.equal(pending.state, 'pending');
  await h.add(args.objects.main, PNG);
  const claim = await h.service(() => call(h, 'gc_claim', { ...stageHandle(staged), objects: args.objects }));
  assert.equal(claim.state, 'delete_claimed');
  await assert.rejects(h.run(() => call(h, 'commit', stageHandle(staged))), error('runtime_operation_sealed', 409));
  await assert.rejects(h.run(() => call(h, 'stage', args)), error('runtime_operation_sealed', 409));
  await assert.rejects(h.service(() => call(h, 'gc_finish', { operationId: args.operationId, claimId: claim.claimId, stageHash: staged.stageHash, deleted: [args.objects.main] })), error('business_rpc_invalid', 400));
  await h.blobStore.remove(args.objects.main);
  assert.deepEqual(await h.service(() => call(h, 'gc_finish', { operationId: args.operationId, claimId: claim.claimId, stageHash: staged.stageHash, deleted: [args.objects.main] })), { state: 'deleted', remaining: {} });
  const committedArgs = stageArgs(h), prepared = await h.run(() => call(h, 'stage', committedArgs)); await h.add(committedArgs.objects.main, PNG);
  const committed = await h.run(() => call(h, 'commit', stageHandle(prepared)));
  assert.deepEqual(await h.run(() => call(h, 'commit', stageHandle(prepared))), committed);
  assert.equal((await h.service(() => call(h, 'gc_claim', { ...stageHandle(prepared), objects: committedArgs.objects }))).state, 'keep');
  assert.equal((await h.run(() => call(h, 'reconcile', stageHandle(prepared)))).state, 'committed');
});

test('upload adapter stages before bytes, compensates poster failures, and retains unknown commit results after revocation', async t => {
  const h = await fixture(t);
  const uploaded = await h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'image', bytes: PNG }));
  const cropped = await h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'image', bytes: PNG, sourceMediaId: uploaded.id }));
  assert.equal(cropped.sourceMediaId, uploaded.id);
  h.fault.poster = true;
  const before = h.data.size;
  await assert.rejects(h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'video', bytes: VIDEO, posterBytes: PNG })));
  assert.equal(h.data.size, before, 'only the failed manifest is compensated');
  assert.equal((await h.db.query("SELECT result->>'state' AS state FROM card_app.operation_requests WHERE operation='card_media_v2_stage' ORDER BY created_at DESC,request_id DESC")).rows.some(r => r.state === 'deleted'), true);
  h.fault.poster = false;
  let handle;
  h.fault.afterRpc = async (name, params) => {
    if (name === mediaName('commit')) {
      handle = params.p_args;
      await h.db.query('UPDATE card_app.wechat_sessions SET revoked_at=$1 WHERE token_digest=$2', [new Date(RUNTIME_NOW), RUNTIME_OWNER.tokenDigest]);
      throw new Error('synthetic lost successful commit response');
    }
  };
  const count = h.data.size;
  await assert.rejects(h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'image', bytes: PNG })));
  assert.equal(h.data.size, count + 1, 'unknown successful commit is never deleted after authority changed');
  h.fault.afterRpc = undefined;
  const recovered = await h.service(() => call(h, 'reconcile', handle)); assert.equal(recovered.state, 'committed');
  await h.db.query('UPDATE card_app.wechat_sessions SET revoked_at=NULL WHERE token_digest=$1', [RUNTIME_OWNER.tokenDigest]);
  const extensionAfterRestart = createProductionMediaExtension(h.bus, { blobStore: h.blobStore, client: h.client, runMaintenance: h.service });
  assert.deepEqual((await h.run(() => extensionAfterRestart.methods.getMedia(h.merchantId, recovered.mediaId))).content, PNG);
  assert.equal(h.requests.some(r => /card_media_v1_(?:finalize|platform_finalize)$/.test(r.name)), false);
});

test('GC resumes unknown deletes, protects historical/source/private references, and fences aged no-stage orphans', async t => {
  const h = await fixture(t), args = stageArgs(h), staged = await h.run(() => call(h, 'stage', args)); await h.add(args.objects.main, PNG);
  h.fault.deleteBefore = true;
  const initial = await h.service(() => call(h, 'gc_claim', { ...stageHandle(staged), objects: args.objects }));
  assert.equal(initial.state, 'delete_claimed');
  await assert.rejects(h.blobStore.remove(args.objects.main));
  assert.deepEqual(await h.service(() => call(h, 'gc_finish', { operationId: args.operationId, stageHash: staged.stageHash, claimId: initial.claimId, deleted: [] })), { state: 'deleting', remaining: args.objects });
  h.fault.deleteBefore = false; h.fault.deleteAfter = true;
  const afterRestart = createProductionMediaExtension(h.bus, { blobStore: h.blobStore, client: h.client, runMaintenance: h.service });
  const swept = await h.service(() => afterRestart.controls.sweepMedia({ limit: 1 }));
  assert.equal(swept.deleted, 1); assert.equal(h.data.has(args.objects.main.objectKey), false);
  h.fault.deleteAfter = false;
  const kept = stageArgs(h), keptStage = await h.run(() => call(h, 'stage', kept)); await h.add(kept.objects.main, PNG);
  await h.db.query(`UPDATE card_app.merchants SET contact=contact||jsonb_build_object('qrMediaId',$2::text) WHERE id=$1`, [h.merchantId, kept.mediaId]);
  assert.equal((await h.service(() => call(h, 'gc_claim', { ...stageHandle(keptStage), objects: kept.objects }))).state, 'keep');
  const orphan = stageArgs(h).objects.main; await h.add(orphan, PNG, RUNTIME_NOW - 3600000);
  const hash = mediaRuntimeDigest([orphan.bucket, orphan.objectKey]);
  const operationId = `${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20,32)}`;
  const claim = await h.service(() => call(h, 'gc_claim', { operationId, issuedAtMs: RUNTIME_NOW, stageHash: mediaRuntimeDigest({ main: orphan }), objects: { main: orphan } }));
  assert.equal(claim.state, 'delete_claimed');
  await h.blobStore.remove(orphan);
  await h.service(() => call(h, 'gc_finish', { operationId, claimId: claim.claimId, stageHash: claim.stageHash, deleted: [orphan] }));
});

test('all seven byte chains authorize before genuine Range; current pointer, revision and private QR restrictions remain', async t => {
  const h = await fixture(t);
  const image = await h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'image', bytes: PNG }));
  const qr = await h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'image', bytes: PNG }));
  const video = await h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'video', bytes: VIDEO, posterBytes: PNG }));
  await h.run(() => h.methods.saveProfile(h.merchantId, { name: '合成资料', intro: { enabled: true, mediaIds: [image.id, video.id, qr.id] } }));
  await h.run(() => h.methods.saveContact(h.merchantId, { name: '合成联系', phone: '13812345678', address: '', qrMediaId: qr.id }));
  await h.run(() => h.methods.saveQuestionnaire(h.merchantId, { questions: [{ id: 'note', title: '合成留言', type: 'text', required: false }] }));
  const template = await h.run(() => h.methods.saveTemplate(h.merchantId, null, { name: '媒体测试', sections: { intro: { selected: true } }, categories: [] }));
  const operation = await h.run(() => h.cards.controls.prepare(h.merchantId, template.id, 'publish'));
  const published = await h.run(() => h.cards.controls.runWithPublicationOperation(operation, () => h.methods.publishCard(h.merchantId, template.id)));
  const visitor = await h.pub(() => h.methods.createCardVisitor(published.card));
  const beforeDenied = h.providerCalls.length;
  await assert.rejects(h.pub(() => h.media.controls.readRange({ method: 'readCardContactQr', args: [published.card, visitor.token, published.revision], range: { start: 0, end: 2 } })), error('card_contact_locked', 403));
  assert.equal(h.providerCalls.length, beforeDenied);
  await h.pub(() => h.methods.submitCardContact(published.card, visitor.token, { revision: published.revision, submissionKey: 'synthetic-media-grant', answers: {} }));
  const platform = await h.admin(() => h.methods.uploadPlatformContactQr({ kind: 'image', bytes: PNG }));
  await h.db.query("INSERT INTO card_app.system_settings(id,auth_kind,qr_asset_id) VALUES(1,'wechat',$1) ON CONFLICT(id) DO UPDATE SET qr_asset_id=excluded.qr_asset_id", [platform.id]);
  const chains = [
    [h.run, 'getMedia', [h.merchantId, image.id], PNG], [h.run, 'getMediaPoster', [h.merchantId, video.id], PNG],
    [h.pub, 'readPublishedMedia', [published.card, image.id, published.revision, false], PNG],
    [h.pub, 'readPublishedMedia', [published.card, video.id, published.revision, true], PNG],
    [h.pub, 'readCardContactQr', [published.card, visitor.token, published.revision], PNG],
    [h.admin, 'getPlatformContactQr', [platform.id, { publicOnly: false }], PNG],
    [h.pub, 'getPlatformContactQr', [platform.id, { publicOnly: true }], PNG],
  ];
  for (const [run, method, args, expected] of chains) {
    assert.deepEqual((await run(() => h.methods[method](...args))).content, expected);
    const before = h.providerCalls.length;
    const range = await run(() => h.media.controls.readRange({ method, args, range: { start: 1, end: 4 } }));
    assert.deepEqual(range.content, expected.subarray(1, 5)); assert.equal(h.providerCalls.length, before + 1); assert.equal(h.providerCalls.at(-1)[0], 'range');
  }
  await assert.rejects(h.pub(() => h.media.controls.readRange({ method: 'readPublishedMedia', args: [published.card, qr.id, published.revision], range: { start: 0, end: 1 } })), error('media_not_found', 404));
  await h.db.query('UPDATE card_app.shared_cards SET active=false WHERE card=$1', [published.card]);
  const before = h.providerCalls.length;
  await assert.rejects(h.pub(() => h.media.controls.readRange({ method: 'readPublishedMedia', args: [published.card, image.id, published.revision], range: { start: 0, end: 1 } })), error('card_not_found', 404));
  assert.equal(h.providerCalls.length, before);
});

test('HTTP parses single/open/suffix ranges, 416 and HEAD only after authorization; PG publications require a pre-obtained handle', async () => {
  assert.deepEqual(parseMediaRange('bytes=2-4', 10), { start: 2, end: 4 });
  assert.deepEqual(parseMediaRange('bytes=2-', 10), { start: 2, end: 9 });
  assert.deepEqual(parseMediaRange('bytes=-3', 10), { start: 7, end: 9 });
  for (const value of ['bytes=10-', 'bytes=-0', 'bytes=0-1,3-4', 'bytes=a-b', 'bytes=-', 'bytes=2-1']) assert.equal(parseMediaRange(value, 10), false);
  let authorized = false, reads = 0, body, status, headers;
  const response = { writeHead(s, h) { status = s; headers = h; }, end(value) { body = value; } };
  const controls = { async resolveMedia() { authorized = true; return { bytes: 10, contentType: 'video/mp4' }; },
    async readRange({ range }) { reads++; assert.equal(authorized, true); return { bytes: range.end-range.start+1, contentType: 'video/mp4', content: Buffer.alloc(range.end-range.start+1), range: { ...range, size: 10 } }; } };
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=-3' } }, response, { mediaControls: controls, method: 'getMedia', args: [] });
  assert.equal(status, 206); assert.equal(headers['Content-Range'], 'bytes 7-9/10'); assert.equal(body.length, 3);
  assert.equal(headers['Cache-Control'], 'no-store'); assert.equal(headers['ETag'], undefined);
  await sendHttpMedia({ method: 'HEAD', headers: { range: 'bytes=0-2' } }, response, { mediaControls: controls, method: 'getMedia', args: [] });
  assert.equal(status, 206); assert.equal(body, undefined); assert.equal(reads, 1);
  assert.equal(headers['Cache-Control'], 'no-store'); assert.equal(headers['ETag'], undefined);
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=11-' } }, response, { mediaControls: controls, method: 'getMedia', args: [] });
  assert.equal(status, 416); assert.equal(headers['Content-Range'], 'bytes */10'); assert.equal(headers['Cache-Control'], 'no-store');
  // A controls fixture without sha256 cannot derive an ETag and falls back to no-store.
  await sendHttpMedia({ method: 'HEAD', headers: {} }, response, { mediaControls: controls, method: 'getMedia', args: [],
    cache: { mode: 'negotiated', vary: 'Cookie' } });
  assert.equal(status, 200); assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(headers['ETag'], undefined); assert.equal(headers['Vary'], undefined);
  const shaControls = { async resolveMedia() { authorized = true; return { bytes: 10, contentType: 'video/mp4', sha256: 'a'.repeat(64) }; } };
  await sendHttpMedia({ method: 'GET', headers: { range: 'bytes=11-' } }, response,
    { mediaControls: shaControls, method: 'getMedia', args: [], cache: { mode: 'negotiated', vary: 'Cookie' } });
  assert.equal(status, 416); assert.equal(headers['Cache-Control'], 'no-store'); assert.equal(headers['ETag'], undefined);
  assert.equal(headers['Vary'], undefined);
  let dispatched = 0;
  const request = { method: 'POST', headers: {}, resume() {} };
  let json;
  await dispatchLocalCards(request, {}, new URL('https://example.test/api/merchants/m/cards/templates/t/publish'),
    { store: { publishCard() { dispatched++; } }, getMerchant: async () => ({}), sendJson: (_, s, v) => { status = s; json = v; }, publicationControls: {} });
  assert.equal(status, 428); assert.equal(json.error.code, 'publication_prepare_required'); assert.equal(dispatched, 0);
});

test('all six RPCs reject unauthenticated SQL roles and extra fields; owner binding, age and late revocation remain authoritative', async t => {
  const h = await fixture(t);
  for (const descriptor of MEDIA_RUNTIME_RPC_DESCRIPTORS) {
    await assert.rejects(h.db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE service_role');
      await tx.query("SELECT set_config('request.jwt.claim.role','anon',true)");
      return tx.query(`SELECT public.${descriptor.name}($1::jsonb,$2::jsonb)`, [JSON.stringify({ actor: { kind: 'service' }, nowMs: RUNTIME_NOW, clockSampleMs: Date.now() }), '{}']);
    }), e => e.code === '42501');
  }
  const args = stageArgs(h);
  for (const override of [{ bytes: 'not-a-number' }, { bytes: 0.5 }, { issuedAtMs: 'not-a-number' }, { extra: true }, { objects: { main: { ...args.objects.main, bytes: 'invalid' } } }]) {
    await assert.rejects(h.run(() => call(h, 'stage', { ...args, ...override })), error('business_rpc_invalid', 400));
  }
  await assert.rejects(h.run(() => call(h, 'stage', stageArgs(h, { issuedAtMs: RUNTIME_NOW - 300001 }))), error('runtime_operation_expired', 409));
  const staged = await h.run(() => call(h, 'stage', args));
  for (const [operation, input] of [ ['commit', { ...stageHandle(staged), extra: true }], ['reconcile', { ...stageHandle(staged), extra: true }],
    ['gc_page', { after: null, limit: 1, extra: true }], ['gc_claim', { ...stageHandle(staged), objects: null, extra: true }],
    ['gc_finish', { operationId: args.operationId, claimId: 'c'.repeat(64), stageHash: staged.stageHash, deleted: [], extra: true }] ]) {
    await assert.rejects(h.service(() => call(h, operation, input)), error('business_rpc_invalid', 400));
  }
  await assert.rejects(h.run(() => call(h, 'stage', { ...args, merchantId: 'another-owner' })), error('merchant_not_found', 404));
  await assert.rejects(h.run(() => call(h, 'reconcile', { ...stageHandle(staged), stageHash: 'd'.repeat(64) })), error('idempotency_conflict', 409));
  await h.add(args.objects.main, PNG);
  h.fault.beforeRpc = async name => { if (name === mediaName('commit')) await h.db.query('UPDATE card_app.wechat_sessions SET revoked_at=$1 WHERE token_digest=$2', [new Date(RUNTIME_NOW), RUNTIME_OWNER.tokenDigest]); };
  await assert.rejects(h.run(() => call(h, 'commit', stageHandle(staged))), error('merchant_session_required', 401));
  h.fault.beforeRpc = undefined;
  assert.equal((await h.db.query('SELECT count(*) AS n FROM card_app.merchant_media WHERE id=$1', [args.mediaId])).rows[0].n, 0);
  await h.db.query('UPDATE card_app.wechat_sessions SET revoked_at=NULL WHERE token_digest=$1', [RUNTIME_OWNER.tokenDigest]);
  h.setNow(RUNTIME_NOW + 86400001);
  await assert.rejects(h.run(() => call(h, 'commit', stageHandle(staged))), error('runtime_operation_expired', 409));
});

test('stage response loss retries the identical manifest before putting any bytes', async t => {
  const h = await fixture(t);
  let lost = false;
  h.fault.afterRpc = async name => { if (name === mediaName('stage') && !lost) { lost = true; throw new Error('synthetic stage response loss'); } };
  const media = await h.run(() => h.methods.uploadMedia(h.merchantId, { kind: 'image', bytes: PNG }));
  const stages = h.requests.filter(r => r.name === mediaName('stage'));
  assert.equal(stages.length, 2); assert.deepEqual(stages[0].parameters.p_args, stages[1].parameters.p_args);
  assert.equal(h.providerCalls.filter(([kind]) => kind === 'put').length, 1);
  assert.equal(stages[0].parameters.p_args.mediaId, media.id);
});

test('a sealed late upload is reclaimed through its original claim and orphan handles survive another sweep', async t => {
  const h = await fixture(t), args = stageArgs(h), staged = await h.run(() => call(h, 'stage', args));
  await h.add(args.objects.main, PNG, RUNTIME_NOW - 3600000);
  const claim = await h.service(() => call(h, 'gc_claim', { ...stageHandle(staged), objects: args.objects }));
  await h.blobStore.remove(args.objects.main);
  await h.service(() => call(h, 'gc_finish', { operationId: claim.operationId, claimId: claim.claimId, stageHash: claim.stageHash, deleted: [args.objects.main] }));
  // A previously accepted remote POST can appear after a confirmed deletion.
  await h.add(args.objects.main, PNG, RUNTIME_NOW - 3600000);
  await h.service(() => h.media.controls.sweepMedia({ limit: 100 }));
  assert.equal(h.data.has(args.objects.main.objectKey), false);
  await assert.rejects(h.run(() => call(h, 'commit', stageHandle(staged))), error('runtime_operation_sealed', 409));
  assert.equal((await h.service(() => h.media.controls.sweepMedia({ limit: 100 }))).deleted, 0);
});

test('more than 100 retained prefix objects cannot starve later orphans, including after a worker restart', async t => {
  const h = await fixture(t);
  for (let i = 0; i < 105; i++) {
    const id = `keeper-${String(i).padStart(3, '0')}`, ref = { bucket: 'card-business-private',
      objectKey: `business/v1/merchant/${h.merchantId}/${id}/main`, contentType: 'image/png', bytes: PNG.length, sha256: businessDigest(PNG) };
    await h.add(ref, PNG, RUNTIME_NOW - 3600000);
    await h.db.query(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects) VALUES($1,$2,'image','image/png',$3,$4::jsonb)`, [id,h.merchantId,PNG.length,JSON.stringify({main:ref})]);
  }
  const first = stageArgs(h).objects.main;
  await h.add(first, PNG, RUNTIME_NOW - 3600000);
  assert.deepEqual(await h.service(() => h.media.controls.sweepMedia({ limit: 1 })), { claimed: 1, deleted: 1 });
  assert.equal(h.data.has(first.objectKey), false);
  const second = stageArgs(h).objects.main;
  await h.add(second, PNG, RUNTIME_NOW - 3600000);
  const restarted = createProductionMediaExtension(h.bus, { blobStore: h.blobStore, client: h.client, runMaintenance: h.service });
  assert.deepEqual(await h.service(() => restarted.controls.sweepMedia({ limit: 1 })), { claimed: 1, deleted: 1 });
  assert.equal(h.data.has(second.objectKey), false);
  assert.equal((await h.db.query("SELECT count(*) AS n FROM card_app.merchant_media WHERE id LIKE 'keeper-%'")).rows[0].n, 105);
});

test('an aborted sweep stops awaiting a maintenance RPC without starting object deletion', async t => {
  const h = await fixture(t), controller = new AbortController();
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  h.fault.beforeRpc = name => name === mediaName('gc_page') ? new Promise(resolve => { release = resolve; entered(); }) : undefined;
  const work = h.core.runWithContext({ actor: { kind: 'service' }, signal: controller.signal }, () => h.media.controls.sweepMedia({ limit: 1 }));
  await waiting; controller.abort();
  await assert.rejects(work, error('storage_backend_unavailable',503));
  assert.equal(h.providerCalls.some(([kind])=>kind==='delete'),false);
  release();
});

for (const retained of [0, 105]) test(`a resumed ${retained ? 'provider cursor' : 'same-page key'} sweep wraps once to collect a lower orphan`, async t => {
  const h=await fixture(t);
  const ref=id=>({bucket:'card-business-private',objectKey:`business/v1/merchant/${h.merchantId}/${id}/main`,contentType:'image/png',bytes:PNG.length,sha256:businessDigest(PNG)});
  for(let i=0;i<retained;i++) {
    const id=`wrap-keeper-${String(i).padStart(3,'0')}`,value=ref(id);
    await h.add(value,PNG,RUNTIME_NOW-3600000);
    await h.db.query("INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects) VALUES($1,$2,'image','image/png',$3,$4::jsonb)",[id,h.merchantId,PNG.length,JSON.stringify({main:value})]);
  }
  const first=ref('zzz-wrap-first'),second=ref('000-wrap-second');
  await h.add(first,PNG,RUNTIME_NOW-3600000);
  assert.deepEqual(await h.service(()=>h.media.controls.sweepMedia({limit:1})),{claimed:1,deleted:1});
  const saved=(await h.db.query("SELECT result FROM card_app.operation_requests WHERE operation='card_media_v2_scan_checkpoint'")).rows[0].result;
  assert.equal(saved.afterKey,first.objectKey);assert.equal(saved.cursor!==null,retained!==0);
  await h.add(second,PNG,RUNTIME_NOW-3600000);
  const restarted=createProductionMediaExtension(h.bus,{blobStore:h.blobStore,client:h.client,runMaintenance:h.service});
  assert.deepEqual(await h.service(()=>restarted.controls.sweepMedia({limit:1})),{claimed:1,deleted:1});
  assert.equal(h.data.has(second.objectKey),false);
  assert.equal(h.providerCalls.filter(([kind,key])=>['get','hash','delete'].includes(kind)&&key.includes('wrap-keeper-')).length,0);
});

for (const failure of ['lost reset response','concurrent reset']) test(`a ${failure} stops before wrapping or deleting a lower orphan`,async t=>{
  const h=await fixture(t);
  const ref=id=>({bucket:'card-business-private',objectKey:`business/v1/merchant/${h.merchantId}/${id}/main`,contentType:'image/png',bytes:PNG.length,sha256:businessDigest(PNG)});
  const first=ref('zzz-reset-first'),second=ref('000-reset-second');
  await h.add(first,PNG,RUNTIME_NOW-3600000);
  assert.deepEqual(await h.service(()=>h.media.controls.sweepMedia({limit:1})),{claimed:1,deleted:1});
  await h.add(second,PNG,RUNTIME_NOW-3600000);
  let resets=0;
  const isReset=(name,params)=>name===mediaName('gc_finish')&&params.p_args.scan&&params.p_args.next.cursor===null&&params.p_args.next.afterKey===null;
  if(failure==='lost reset response')h.fault.afterRpc=(name,params)=>{if(isReset(name,params)&&++resets===1)throw new Error('synthetic lost acknowledged reset');};
  else h.fault.beforeRpc=async(name,params)=>{if(isReset(name,params)&&++resets===1)await h.service(()=>call(h,'gc_finish',{scan:params.p_args.scan,next:params.p_args.next}));};
  await assert.rejects(h.service(()=>h.media.controls.sweepMedia({limit:1})),error('storage_backend_unavailable',503));
  assert.equal(h.data.has(second.objectKey),true);
  assert.equal(h.providerCalls.filter(([kind,key])=>kind==='delete'&&key===second.objectKey).length,0);
  h.fault.afterRpc=undefined;h.fault.beforeRpc=undefined;
  const restarted=createProductionMediaExtension(h.bus,{blobStore:h.blobStore,client:h.client,runMaintenance:h.service});
  assert.deepEqual(await h.service(()=>restarted.controls.sweepMedia({limit:1})),{claimed:1,deleted:1});
  assert.equal(h.data.has(second.objectKey),false);
});

test('native provider metadata pages resume a durable checkpoint and download only the orphan after 105 retained objects', async t => {
  const h = await fixture(t), retainedKeys = new Set(), fullGets = [], listRequests = [];
  for (let i = 0; i < 105; i++) {
    const id = `native-keeper-${String(i).padStart(3,'0')}`;
    const bytes = i === 0 ? Buffer.concat([VIDEO,Buffer.alloc(18874368-VIDEO.length)]) : PNG;
    const ref = { bucket:'card-business-private',objectKey:`business/v1/merchant/${h.merchantId}/${id}/main`,
      contentType:i===0?'video/mp4':'image/png',bytes:bytes.length,sha256:businessDigest(bytes) };
    await h.add(ref,bytes,RUNTIME_NOW-3600000); retainedKeys.add(ref.objectKey);
    await h.db.query(`INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
      [id,h.merchantId,i===0?'video':'image',ref.contentType,bytes.length,JSON.stringify({main:ref})]);
  }
  const orphanId = 'zzz-native-orphan', orphan = { bucket:'card-business-private',objectKey:`business/v1/merchant/${h.merchantId}/${orphanId}/main`,
    contentType:'image/png',bytes:PNG.length,sha256:businessDigest(PNG) };
  await h.add(orphan,PNG,RUNTIME_NOW-3600000);
  const prefix=`${RUNTIME_ENVIRONMENT.CARD_CLOUDBASE_BASE_URL}/v1/storages/`;
  const blob = createCloudbasePgBlobStore({ environment:RUNTIME_ENVIRONMENT,fetchImpl:async (url,options) => {
    assert.equal(options.redirect,'error'); assert.equal(options.headers.Authorization,`Bearer ${RUNTIME_ENVIRONMENT.CLOUDBASE_APIKEY}`);
    if(url===`${prefix}bucket/card-business-private`) return Response.json({id:'card-business-private',public:false,file_size_limit:18874368,
      allowed_mime_types:['image/png','image/jpeg','image/gif','image/webp','video/mp4','video/quicktime']});
    if(url===`${prefix}object/list/card-business-private`) {
      const request=JSON.parse(options.body);listRequests.push(request);
      assert.equal(request.with_delimiter,false);assert.equal(request.prefix,'business/v1/');assert.equal(request.limit,100);
      const after=request.cursor?Buffer.from(request.cursor,'base64url').toString():null;
      const refs=[...h.refs.values()].filter(ref=>h.data.has(ref.objectKey)&&(after===null||ref.objectKey>after))
        .sort((a,b)=>a.objectKey<b.objectKey?-1:a.objectKey>b.objectKey?1:0), page=refs.slice(0,request.limit);
      return Response.json({folders:[],objects:page.map(ref=>({key:ref.objectKey,name:ref.objectKey,created_at:new Date(RUNTIME_NOW-3600000).toISOString(),metadata:{size:ref.bytes,mimetype:ref.contentType}})),
        hasNext:refs.length>page.length,nextCursor:refs.length>page.length?Buffer.from(page.at(-1).objectKey).toString('base64url'):null});
    }
    const info=url.startsWith(`${prefix}object/info/`),key=decodeURIComponent(url.slice(`${prefix}object/${info?'info/':''}card-business-private/`.length)),ref=h.refs.get(key);
    if(options.method==='DELETE') {h.refs.delete(key);h.data.delete(key);await h.db.query('DELETE FROM storage.objects WHERE bucket_id=$1 AND name=$2',['card-business-private',key]);return Response.json({message:'deleted'});}
    if(!ref||!h.data.has(key)) return Response.json({error:'missing'},{status:404});
    if(info) return Response.json({bucket_id:ref.bucket,name:key,size:ref.bytes,content_type:ref.contentType,created_at:new Date(RUNTIME_NOW-3600000).toISOString()});
    fullGets.push(key);
    if(retainedKeys.has(key)) throw new Error('A retained normal object must never be downloaded by GC');
    return new Response(h.data.get(key),{headers:{'Content-Type':ref.contentType,'Content-Length':String(ref.bytes)}});
  } });
  t.after(()=>blob.close());await blob.verifyPrivateBucket();
  let checkpoints=0;
  h.fault.afterRpc=async(name,params)=>{if(name===mediaName('gc_finish')&&params.p_args.scan&&++checkpoints===45)throw new Error('synthetic lost checkpoint response after commit');};
  const first=createProductionMediaExtension(h.bus,{blobStore:blob,client:h.client,runMaintenance:h.service});
  await assert.rejects(h.service(()=>first.controls.sweepMedia({limit:1})),error('storage_backend_unavailable',503));
  const saved=(await h.db.query("SELECT result,request_hash FROM card_app.operation_requests WHERE scope='runtime:media:v2:gc-scan' AND operation='card_media_v2_scan_checkpoint' AND request_id='storage'")).rows[0];
  assert.equal(saved.result.version,45);assert.ok(saved.result.afterKey);assert.equal(saved.request_hash,mediaRuntimeDigest(saved.result));
  assert.deepEqual(fullGets,[]);h.fault.afterRpc=undefined;
  const restarted=createProductionMediaExtension(h.bus,{blobStore:blob,client:h.client,runMaintenance:h.service});
  assert.deepEqual(await h.service(()=>restarted.controls.sweepMedia({limit:1})),{claimed:1,deleted:1});
  assert.deepEqual(fullGets,[orphan.objectKey]);assert.equal(h.data.has(orphan.objectKey),false);
  assert.ok(listRequests.length>=3);assert.ok(listRequests.some(r=>r.cursor));
  assert.deepEqual(await h.service(()=>restarted.controls.sweepMedia({limit:1})),{claimed:0,deleted:0});
  const terminal=(await h.db.query("SELECT result FROM card_app.operation_requests WHERE scope='runtime:media:v2:gc-scan' AND operation='card_media_v2_scan_checkpoint' AND request_id='storage'")).rows[0].result;
  assert.equal(terminal.cursor,null);assert.equal(terminal.afterKey,null);assert.ok(terminal.version>45);
  assert.equal((await h.db.query("SELECT count(*) AS n FROM card_app.merchant_media WHERE id LIKE 'native-keeper-%'")).rows[0].n,105);
  assert.deepEqual(fullGets,[orphan.objectKey],'normal objects including a real 18 MiB object remain undownloaded across all sweeps');
});

test('media inspection is service-only and scan checkpoints use strict fixed-scope CAS without granting deletion', async t => {
  const h=await fixture(t),args=stageArgs(h),staged=await h.run(()=>call(h,'stage',args));
  const inspect=objectKey=>h.bus.callRuntime('card_runtime_v1_query',{dataset:'media_inspect',selector:{bucket:'card-business-private',objectKey},version:null,after:null});
  assert.equal((await h.service(()=>inspect(`business/v1/merchant/${h.merchantId}/photo/main`))).items[0].state,'retained');
  const tracked=(await h.service(()=>inspect(args.objects.main.objectKey))).items[0];
  assert.equal(tracked.state,'staged');assert.deepEqual(tracked.ref,args.objects.main);assert.deepEqual(tracked.handle,stageHandle(staged));
  assert.equal((await h.service(()=>inspect(stageArgs(h).objects.main.objectKey))).items[0].state,'untracked');
  await assert.rejects(h.run(()=>inspect(args.objects.main.objectKey)),error('identity_rpc_invalid',400));
  const initial={cursor:null,afterKey:null,version:0},next={cursor:null,afterKey:args.objects.main.objectKey};
  await assert.rejects(h.run(()=>call(h,'gc_finish',{scan:initial,next})),error('identity_rpc_invalid',400));
  await assert.rejects(h.service(()=>call(h,'gc_finish',{scan:initial,next:{...next,cursor:'https://example.test/private'}})),error('business_rpc_invalid',400));
  const saved=await h.service(()=>call(h,'gc_finish',{scan:initial,next}));
  assert.deepEqual(saved,{scan:{...next,version:1},updated:true});
  assert.deepEqual(await h.service(()=>call(h,'gc_finish',{scan:initial,next:{cursor:null,afterKey:null}})),{scan:saved.scan,updated:false});
  assert.equal((await h.service(()=>call(h,'gc_page',{after:null,limit:1}))).scan.version,1);
  const fenceCount=(await h.db.query("SELECT count(*) AS n FROM card_app.operation_requests WHERE operation='card_media_v2_fence'")).rows[0].n;
  assert.equal(fenceCount,0,'a scan checkpoint never acts as a deletion claim');
});

test('all seven HTTP media paths serve 206/HEAD/416 through the authorized Range controls', async () => {
  const card = 'c'.repeat(43), media = 'media-one';
  const paths = [
    [`/api/merchants/m/media/${media}`, 'getMedia'], [`/api/merchants/m/media/${media}/poster`, 'getMediaPoster'],
    [`/api/cards/${card}/media/${media}?v=r`, 'readPublishedMedia'], [`/api/cards/${card}/media/${media}/poster?v=r`, 'readPublishedMedia'],
    [`/api/cards/${card}/contact/qr?v=r`, 'readCardContactQr'], [`/api/admin/platform-contact/media/${media}`, 'getPlatformContactQr'],
    [`/api/public/platform-contact/qr/${media}`, 'getPlatformContactQr'],
  ];
  for (const [path, expectedMethod] of paths) for (const [range, method, expectedStatus, expectedLength] of [
    ['bytes=1-3', 'GET', 206, 3], ['bytes=8-', 'GET', 206, 2], ['bytes=-2', 'GET', 206, 2],
    ['bytes=1-3', 'HEAD', 206, 3], ['bytes=100-', 'GET', 416, 0], ['bytes=0-1,4-5', 'GET', 416, 0],
  ]) {
    let status, headers, content, read = 0, authorized = 0;
    const request = { method, headers: { range, authorization: 'Bearer synthetic' } }, url = new URL(path, 'https://example.test');
    const response = { writeHead(s, h) { status = s; headers = h; }, end(c) { content = c; } };
    const dependencies = { store: {}, getMerchant: async () => ({}), authorizeAdmin: async () => ({}),
      mediaControls: { async resolveMedia({ method: selected }) { authorized++; assert.equal(selected, expectedMethod); return { bytes: 10, contentType: 'video/mp4' }; },
        async readRange({ method: selected, range: selectedRange }) { read++; assert.ok(authorized); assert.equal(selected, expectedMethod); return { bytes: selectedRange.end-selectedRange.start+1,
          contentType: 'video/mp4', content: Buffer.alloc(selectedRange.end-selectedRange.start+1), range: { ...selectedRange, size: 10 } }; } } };
    const handled = await dispatchLocalContent(request,response,url,dependencies) || await dispatchLocalCards(request,response,url,dependencies)
      || await dispatchLocalLeads(request,response,url,dependencies) || await dispatchPlatformContact({ request,response,pathname:url.pathname,...dependencies });
    assert.equal(handled, true, path); assert.equal(status, expectedStatus, path); assert.equal(headers['Content-Length'], expectedLength);
    assert.equal(headers['Cache-Control'], 'no-store'); assert.equal(headers['ETag'], undefined); assert.equal(headers['Vary'], undefined);
    assert.equal(authorized, 1); assert.equal(read, expectedStatus === 206 && method === 'GET' ? 1 : 0);
    assert.equal(content?.length ?? 0, method === 'HEAD' ? 0 : expectedLength);
  }
});
