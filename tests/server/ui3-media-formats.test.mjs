import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fixture } from '../support/ui3-http-fixture.mjs';
import { createUi3Database } from '../support/cloudbase-pg-ui3-harness.mjs';
import { seedRuntimeOwner } from '../support/cloudbase-pg-runtime-harness.mjs';
import { UI3_BRIDGE_FILE, UI3_MEDIA_FORMAT_FILE } from '../../src/server/storage/cloudbase-pg/ui3-owner-bridge.mjs';
const MP4 = await readFile(new URL('../fixtures/v2/video-72x72.mp4', import.meta.url));
const MOV = await readFile(new URL('../fixtures/v2/video-72x72.mov', import.meta.url));
const PNG = await readFile(new URL('../fixtures/v2/png-72x72.png', import.meta.url));

for (const backend of ['sqlite', 'pglite']) test(`${backend} MP4/MOV native and JSON retain bytes, PNG cover and strict declarations`, async t => {
  const h = await fixture(t, backend);
  if (h.harness) await h.harness.db.exec("UPDATE storage.buckets SET allowed_mime_types=array_append(allowed_mime_types,'video/quicktime') WHERE id='card-business-private'");
  const endpoint = `/api/merchants/${h.id}/media`;
  for (const transport of ['native', 'json']) for (const [bytes, mime, extension] of [[MP4, 'video/mp4', 'mp4'], [MOV, 'video/quicktime', 'mov']]) {
    let asset;
    if (transport === 'native') {
      const form = new FormData(); form.append('kind', 'video'); form.append('file', new Blob([bytes], { type: mime }), 'clip.' + extension); form.append('poster', PNG.toString('base64'));
      const response = await fetch(h.origin + endpoint + '/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + h.session.token }, body: form });
      asset = await response.json(); assert.equal(response.status, 201, JSON.stringify(asset));
    } else asset = await h.owner('media', { method: 'POST', body: { schemaVersion: 2, kind: 'video', contentType: mime, data: bytes.toString('base64'), posterData: PNG.toString('base64') }, status: 201 });
    assert.equal(asset.kind, 'video'); assert.equal(asset.contentType, mime); assert.equal(asset.hasPoster, true);
    const stored = await h.request(endpoint + '/' + asset.id, { token: h.session.token, binary: true });
    assert.equal(stored.headers.get('content-type'), mime); assert.deepEqual(stored.value, bytes);
    const poster = await h.request(endpoint + '/' + asset.id + '/poster', { token: h.session.token, binary: true });
    assert.equal(poster.headers.get('content-type'), 'image/png'); assert.deepEqual(poster.value, PNG);
  }
  for (const [bytes, wrongMime] of [[MP4, 'video/quicktime'], [MOV, 'video/mp4']]) {
    const form = new FormData(); form.append('kind', 'video'); form.append('file', new Blob([bytes], { type: wrongMime }), 'forged.mov');
    const rejected = await fetch(h.origin + endpoint + '/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + h.session.token }, body: form });
    assert.equal(rejected.status, 415); assert.equal((await rejected.json()).error.code, 'unsupported_media');
    await h.owner('media', { method: 'POST', body: { schemaVersion: 2, kind: 'video', contentType: wrongMime, data: bytes.toString('base64') }, status: 415 });
  }
});

test('additive MOV migration changes only MIME guards/version vectors, preserves data/ACLs and is idempotent', async t => {
  const db = await createUi3Database({ includeUi3: false }); t.after(() => db.close());
  await db.exec(await readFile(new URL('../../cloudbase/migrations/' + UI3_BRIDGE_FILE, import.meta.url), 'utf8'));
  await seedRuntimeOwner({ db, merchantId: 'migration-format-owner' });
  async function data() {
    const tables = (await db.query("SELECT table_schema,table_name FROM information_schema.tables WHERE table_schema IN ('card_app','card_admin') AND table_type='BASE TABLE' ORDER BY table_schema,table_name")).rows;
    return Promise.all(tables.map(async row => [row.table_schema + '.' + row.table_name, (await db.query(`SELECT to_jsonb(t) AS value FROM ${row.table_schema}.${row.table_name} t ORDER BY to_jsonb(t)::text`)).rows]));
  }
  const query = "SELECT p.oid,p.proname,p.proacl,p.prosecdef,p.provolatile,p.proconfig,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='card_app' AND p.proname IN ('media_v1_objects','media_v2_refs','ui2_readiness','ui2_manifest_check') ORDER BY p.proname";
  const before = (await db.query(query)).rows, rows = await data();
  const sql = await readFile(new URL('../../cloudbase/migrations/' + UI3_MEDIA_FORMAT_FILE, import.meta.url), 'utf8');
  await db.exec(sql); const after = (await db.query(query)).rows;
  assert.deepEqual(after.map(({ prosrc, ...rest }) => rest), before.map(({ prosrc, ...rest }) => rest));
  for (const name of ['media_v1_objects', 'media_v2_refs']) {
    let expected = before.find(row => row.proname === name).prosrc;
    if (name === 'media_v1_objects') expected = expected
      .replace("(p_kind='image' AND p_type='video/mp4') OR (p_kind='video' AND p_type<>'video/mp4')", "(p_kind='image' AND p_type IN ('video/mp4','video/quicktime')) OR (p_kind='video' AND p_type NOT IN ('video/mp4','video/quicktime'))")
      .replace("v_ref->>'contentType'='video/mp4'", "v_ref->>'contentType' IN ('video/mp4','video/quicktime')");
    expected = expected.replaceAll("'video/mp4')", "'video/mp4','video/quicktime')");
    assert.equal(after.find(row => row.proname === name).prosrc.trim(), expected.trim());
  }
  assert.deepEqual(await data(), rows);
  await db.exec(sql); assert.deepEqual((await db.query(query)).rows, after); assert.deepEqual(await data(), rows);
  assert.equal((await db.query("SELECT count(*) AS n FROM card_meta.schema_migrations WHERE version='20261211112000'")).rows[0].n, 1);
});
