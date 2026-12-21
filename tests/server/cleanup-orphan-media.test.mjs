import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MEDIA_ROWS_SQL, MIN_AGE_MS, classifyOrphanMedia, parseCleanupArgs, runOrphanMediaCleanup,
} from '../../scripts/cleanup-orphan-media.mjs';

const DB_NOW = '2026-12-21T00:00:00.000Z';
const DB_NOW_MS = Date.parse(DB_NOW);
const OLD = '2026-12-02T04:00:00.000Z';
const RECENT = '2026-12-20T12:00:00.000Z'; // 12h before DB_NOW

const jwt = (payload = { role: 'service_role' }) => ['{}', JSON.stringify(payload), 'synthetic-signature']
  .map(value => Buffer.from(value).toString('base64url')).join('.');

function environment() {
  return {
    CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438',
    CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CARD_CLOUDBASE_STORAGE_BUCKET: 'card-business-private',
    CARD_CLOUDBASE_APIKEY: jwt(),
  };
}

const mediaRef = (merchantId, mediaId, part, bytes) => ({
  bucket: 'card-business-private', objectKey: `business/v1/merchant/${merchantId}/${mediaId}/${part}`,
  contentType: 'image/png', bytes, sha256: 'a'.repeat(64),
});

function mediaRow({ id, merchantId = 'merchant-a', kind = 'image', bytes = 1000, sourceId = null, createdAt = OLD, posterBytes = null }) {
  return {
    id, merchant_id: merchantId, kind, bytes: String(bytes), source_id: sourceId,
    objects: {
      main: mediaRef(merchantId, id, 'main', bytes),
      ...(posterBytes === null ? {} : { poster: mediaRef(merchantId, id, 'poster', posterBytes) }),
    },
    created_at: createdAt, db_now: DB_NOW,
  };
}

function fakeExecPgsql({ mediaRows, currentIds = [], publicationIds = [], recheckCurrentIds = null }) {
  const calls = [];
  let currentSelects = 0;
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, body });
    assert.ok(url.endsWith('/v1/rdb/exec-pgsql'));
    assert.equal(init.headers.Authorization, `Bearer ${environment().CARD_CLOUDBASE_APIKEY}`);
    if (body.sql.includes('card_publications')) {
      return Response.json(publicationIds.map(media_id => ({ media_id })));
    }
    if (body.sql.includes('regexp_matches')) {
      currentSelects += 1;
      const ids = currentSelects > 1 && recheckCurrentIds ? recheckCurrentIds : currentIds;
      return Response.json(ids.map(media_id => ({ media_id })));
    }
    if (body.sql === MEDIA_ROWS_SQL) return Response.json(mediaRows);
    if (body.sql.startsWith('DELETE FROM card_app.merchant_media')) {
      const [id, merchantId] = body.parameters;
      const row = mediaRows.find(item => item.id === id && item.merchant_id === merchantId);
      return Response.json(row ? [{ id }] : []);
    }
    if (body.sql.startsWith('DELETE FROM card_app.ui2_media_objects')) {
      return Response.json([{ object_key: body.parameters[1] }]);
    }
    throw new Error(`Unexpected SQL: ${body.sql}`);
  };
  return { calls, fetchImpl };
}

test('parseCleanupArgs defaults to dry-run and requires an explicit --execute', () => {
  assert.deepEqual(parseCleanupArgs([]), { mode: 'dry-run' });
  assert.deepEqual(parseCleanupArgs(['--dry-run']), { mode: 'dry-run' });
  assert.deepEqual(parseCleanupArgs(['--execute']), { mode: 'execute' });
  for (const argv of [['--execute', '--dry-run'], ['--force'], ['--execute', '--execute'], ['--dry-run', '--dry-run'], ['execute']]) {
    assert.throws(() => parseCleanupArgs(argv), /用法/);
  }
});

test('classifyOrphanMedia keeps referenced, half-orphan, recent and dependency rows out of the plan', () => {
  const mediaRows = [
    mediaRow({ id: '11111111-1111-4111-8111-111111111111', createdAt: OLD }), // current -> skipped
    mediaRow({ id: '22222222-2222-4222-8222-222222222222', createdAt: OLD }), // published-only half-orphan -> skipped
    mediaRow({ id: '33333333-3333-4333-8333-333333333333', createdAt: RECENT }), // younger than 24h -> skipped
    mediaRow({ id: '44444444-4444-4444-8444-444444444444', createdAt: null }), // missing age -> skipped
    mediaRow({ id: '55555555-5555-4555-8555-555555555555', createdAt: OLD, bytes: 2000, posterBytes: 300 }), // eligible
    mediaRow({ id: '66666666-6666-4666-8666-666666666666', sourceId: '77777777-7777-4777-8777-777777777777', createdAt: OLD }), // derived copy
    mediaRow({ id: '77777777-7777-4777-8777-777777777777', createdAt: OLD, bytes: 500 }), // original of derived copy
    mediaRow({ id: '88888888-8888-4888-8888-888888888888', createdAt: OLD }), // referenced as source by kept row -> skipped
    mediaRow({ id: '99999999-9999-4999-8999-999999999999', sourceId: '88888888-8888-4888-8888-888888888888', createdAt: OLD }),
  ];
  const currentRefs = new Set(['11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999']);
  const publicationRefs = new Set(['22222222-2222-4222-8222-222222222222']);
  const result = classifyOrphanMedia({ mediaRows, currentRefs, publicationRefs, dbNowMs: DB_NOW_MS });
  assert.deepEqual(result.eligible.map(entry => entry.mediaId), [
    '66666666-6666-4666-8666-666666666666', // derived first
    '55555555-5555-4555-8555-555555555555',
    '77777777-7777-4777-8777-777777777777',
  ]);
  assert.deepEqual(result.totals, { mediaRows: 3, objects: 4, reclaimableBytes: 1000 + 2300 + 500 });
  assert.equal(result.skipped.current.length, 2);
  assert.equal(result.skipped.halfOrphan.length, 1);
  assert.equal(result.skipped.recent.length, 1);
  assert.equal(result.skipped.missingAge.length, 1);
  assert.equal(result.skipped.dependency.length, 1);
  assert.equal(result.eligible.find(entry => entry.mediaId.startsWith('5555')).objects.length, 2);
  assert.equal(MIN_AGE_MS, 86_400_000);
});

test('classifyOrphanMedia accepts jsonb objects returned as strings by some SQL transports', () => {
  const mediaRows = [mediaRow({ id: '55555555-5555-4555-8555-555555555555', createdAt: OLD, bytes: 2000 })];
  mediaRows[0].objects = JSON.stringify(mediaRows[0].objects);
  const result = classifyOrphanMedia({ mediaRows, currentRefs: new Set(), publicationRefs: new Set(), dbNowMs: DB_NOW_MS });
  assert.deepEqual(result.eligible.map(entry => entry.mediaId), ['55555555-5555-4555-8555-555555555555']);
  assert.deepEqual(result.totals, { mediaRows: 1, objects: 1, reclaimableBytes: 2000 });
  mediaRows[0].objects = '{not json';
  const malformed = classifyOrphanMedia({ mediaRows, currentRefs: new Set(), publicationRefs: new Set(), dbNowMs: DB_NOW_MS });
  assert.equal(malformed.totals.mediaRows, 0);
  assert.equal(malformed.skipped.invalid.length, 1);
});

test('cleanup script dry-run (default) only reads: prints orphan list, count and reclaimable bytes without deleting', async () => {
  const mediaRows = [
    mediaRow({ id: '55555555-5555-4555-8555-555555555555', createdAt: OLD, bytes: 2000, posterBytes: 300 }),
    mediaRow({ id: '22222222-2222-4222-8222-222222222222', createdAt: OLD }),
  ];
  const fake = fakeExecPgsql({ mediaRows, publicationIds: ['22222222-2222-4222-8222-222222222222'] });
  const removed = [];
  const logs = [];
  const report = await runOrphanMediaCleanup({
    environment: environment(), fetchImpl: fake.fetchImpl, blobStore: { remove: async ref => { removed.push(ref.objectKey); return { deleted: true }; } },
    log: line => logs.push(line),
  });
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.orphanMediaRows, 1);
  assert.equal(report.orphanObjects, 2);
  assert.equal(report.reclaimableBytes, 2300);
  assert.equal(report.skipped.halfOrphan.mediaRows, 1);
  assert.equal(report.orphans[0].mediaId, '55555555-5555-4555-8555-555555555555');
  assert.deepEqual(report.orphans[0].objects.map(item => item.objectKey), [
    'business/v1/merchant/merchant-a/55555555-5555-4555-8555-555555555555/main',
    'business/v1/merchant/merchant-a/55555555-5555-4555-8555-555555555555/poster',
  ]);
  assert.equal(fake.calls.length, 3);
  assert.ok(fake.calls.every(call => call.body.sql.trim().startsWith('SELECT') || call.body.sql.trim().startsWith('WITH')));
  assert.equal(removed.length, 0);
  assert.equal(logs.length, 1);
  assert.equal(JSON.parse(logs[0]).mode, 'dry-run');
});

test('cleanup script --execute deletes only eligible pure orphans, row first then object then inventory snapshot', async () => {
  const mediaRows = [
    mediaRow({ id: '55555555-5555-4555-8555-555555555555', createdAt: OLD, bytes: 2000, posterBytes: 300 }),
    mediaRow({ id: '22222222-2222-4222-8222-222222222222', createdAt: OLD }),
    mediaRow({ id: '11111111-1111-4111-8111-111111111111', createdAt: OLD }),
  ];
  const fake = fakeExecPgsql({
    mediaRows, currentIds: ['11111111-1111-4111-8111-111111111111'],
    publicationIds: ['22222222-2222-4222-8222-222222222222'],
  });
  const removed = [];
  const logs = [];
  const report = await runOrphanMediaCleanup({
    environment: environment(), argv: ['--execute'], fetchImpl: fake.fetchImpl,
    blobStore: { remove: async ref => { removed.push(ref.objectKey); return { deleted: true }; } },
    log: line => logs.push(line),
  });
  assert.equal(report.mode, 'execute');
  assert.equal(report.failed, 0);
  assert.deepEqual(report.removed, { mediaRows: 1, objects: 2, bytes: 2300 });
  assert.deepEqual(removed, [
    'business/v1/merchant/merchant-a/55555555-5555-4555-8555-555555555555/main',
    'business/v1/merchant/merchant-a/55555555-5555-4555-8555-555555555555/poster',
  ]);
  const deletes = fake.calls.filter(call => call.body.sql.startsWith('DELETE'));
  assert.equal(deletes.length, 3);
  assert.equal(deletes.filter(call => call.body.sql.startsWith('DELETE FROM card_app.merchant_media')).length, 1);
  assert.ok(deletes.some(call => call.body.sql.startsWith('DELETE FROM card_app.merchant_media WHERE id = $1 AND merchant_id = $2 RETURNING id')));
  assert.equal(deletes.filter(call => call.body.sql.startsWith('DELETE FROM card_app.ui2_media_objects')).length, 2);
  assert.ok(deletes.every(call => !call.body.parameters.includes('22222222-2222-4222-8222-222222222222')));
  assert.ok(deletes.every(call => !call.body.parameters.includes('11111111-1111-4111-8111-111111111111')));
  const events = logs.map(line => JSON.parse(line));
  assert.equal(events[0].action, 'start');
  assert.equal(events.filter(event => event.action === 'cleanup').length, 2);
  assert.equal(events.at(-1).action, 'summary');
});

test('cleanup script --execute re-checks references and skips anything newly referenced', async () => {
  const mediaRows = [mediaRow({ id: '55555555-5555-4555-8555-555555555555', createdAt: OLD })];
  const fake = fakeExecPgsql({ mediaRows, recheckCurrentIds: ['55555555-5555-4555-8555-555555555555'] });
  const removed = [];
  const report = await runOrphanMediaCleanup({
    environment: environment(), argv: ['--execute'], fetchImpl: fake.fetchImpl,
    blobStore: { remove: async ref => { removed.push(ref.objectKey); return { deleted: true }; } },
    log: () => {},
  });
  assert.equal(report.skippedBecameReferenced, 1);
  assert.deepEqual(report.removed, { mediaRows: 0, objects: 0, bytes: 0 });
  assert.equal(removed.length, 0);
  assert.equal(fake.calls.filter(call => call.body.sql.startsWith('DELETE')).length, 0);
});
