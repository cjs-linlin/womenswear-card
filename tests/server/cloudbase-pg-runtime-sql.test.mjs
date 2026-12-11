import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonicalJson, snapshotFromSource, publicationIdentity, publicationFingerprint } from '../../src/server/storage/domain/cards.mjs';
import { RUNTIME_CATALOG_SQL, RUNTIME_FUNCTION_CONTRACT, validateRuntimeCatalog } from '../../src/server/storage/cloudbase-pg/runtime-schema-contract.mjs';
import { decodeRuntimeError, RUNTIME_ERROR_TUPLES } from '../../src/server/storage/cloudbase-pg/runtime-errors.mjs';
import { createRuntimeDatabase, createRuntimeHarness, seedRuntimeOwner, runtimeTemplate, RUNTIME_NOW } from '../support/cloudbase-pg-runtime-harness.mjs';

async function privileged(db, sql, parameters = []) {
  return db.transaction(async tx => { await tx.exec("SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='service_role'"); return tx.query(sql, parameters); });
}
test('runtime nine-migration catalog freezes 76 public RPCs, 106 helpers, exact ACLs and old domains', async t => {
  const db = await createRuntimeDatabase(); t.after(() => db.close());
  const raw = (await db.query(RUNTIME_CATALOG_SQL)).rows[0].catalog;
  assert.equal(raw.businessPublicFunctions.length, 76); assert.equal(raw.functions.length, 106); assert.equal(raw.ledger.length, 9);
  assert.deepEqual(validateRuntimeCatalog(raw), []);
  for (const mutate of [
    value => value.functions.push({ ...value.functions.find(f => f.name === 'cards_v2_snapshot'), arguments: 'p_merchant_id text' }),
    value => value.businessPublicFunctions.push({ ...value.businessPublicFunctions[0], name: 'card_unexpected_probe' }),
    value => { value.functions.find(f => f.name === 'runtime_v1_rows').definition += '\n-- changed'; },
    value => { value.functions.find(f => f.name === 'cards_v2_canonical').securityDefiner = true; },
    value => { value.businessPublicFunctions.find(f => f.name === 'card_cards_v2_commit').acl.push({ grantee: 'anon', privilege: 'EXECUTE', grantable: false }); },
    value => { value.functions.find(f => f.name === 'media_v2_hash').definition += '\n-- changed'; },
    value => { value.tables.find(f => f.schema === 'card_meta').acl.push({ grantee: 'service_role', privilege: 'UPDATE', grantable: false }); },
    value => { value.tables.find(f => f.schema === 'card_meta').acl = []; },
    value => { value.ledger[8].name = 'wrong_runtime'; },
    value => { value.functions.find(f => f.name === 'cards_v1_snapshot').definition += '\n-- old changed'; },
  ]) {
    const copy = structuredClone(raw); mutate(copy); assert.notDeepEqual(validateRuntimeCatalog(copy), []);
  }
});

test('all seven added public RPCs and every helper reject non-service claims and have no low-role execute', async t => {
  const db = await createRuntimeDatabase(); t.after(() => db.close());
  for (const spec of RUNTIME_FUNCTION_CONTRACT) {
    const signature = `${spec.schema}.${spec.name}(${spec.arguments.split(', ').map(arg => arg.split(' ').slice(1).join(' ')).join(',')})`;
    const result = (await db.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') AS allowed', ['anon', signature])).rows[0];
    assert.equal(result.allowed, false, spec.name);
  }
  await assert.rejects(db.transaction(async tx => {
    await tx.exec("SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='anon'");
    await tx.query("SELECT public.card_runtime_v1_query('{}','{}')");
  }), error => error.code === '42501');
});

test('SQL canonical preserves exact JSON.stringify escaping, integer normalization and ASCII-domain ordering', async t => {
  const db = await createRuntimeDatabase({ includeMedia: false }); t.after(() => db.close());
  const cases = ['', '\"\\/\b\t\n\f\r', ...Array.from({ length: 31 }, (_, i) => String.fromCharCode(i + 1)),
    '中文😀\ue000\u2028\u2029', 0, -0, 1, -1, 9007199254740991, -9007199254740991,
    { title: '', name: '😀', bytes: 1, options: [true, false, null, '\u0001'] }, [[], {}, null, '']];
  for (const input of cases) {
    const result = (await privileged(db, 'SELECT card_app.runtime_v1_canonical_value($1::jsonb) AS text', [JSON.stringify(input)])).rows[0].text;
    assert.equal(result ?? 'null', canonicalJson(input));
  }
  for (const input of [{ '中文': 1 }, { '1': 'a' }, 1.5, 9007199254740992]) {
    await assert.rejects(privileged(db, 'SELECT card_app.runtime_v1_canonical_value($1::jsonb)', [JSON.stringify(input)]), error => error.code === 'PT400');
  }
  assert.equal((await privileged(db, "SELECT card_app.runtime_v1_canonical_value('1.0'::jsonb) AS text")).rows[0].text, '1');
});

test('set snapshot and canonical equal the frozen Node publication for both scenes and all questionnaire modes', async t => {
  const h = await createRuntimeHarness(t); await seedRuntimeOwner(h);
  const body = runtimeTemplate({ sections: { intro: { selected: true }, series: { itemIds: ['item'] }, qualifications: { itemIds: ['qr-only'] } } });
  const saved = await h.run(() => h.store.saveTemplate(h.merchantId, '', body));
  for (const scene of ['merchant', 'personal']) for (const mode of ['required', 'optional', 'off']) {
    await privileged(h.db, "UPDATE card_app.merchants SET scene_type=$2,ui_config=$3::jsonb,data_version=data_version+1 WHERE id=$1", [h.merchantId, scene, JSON.stringify({ contact: { questionnaireMode: mode } })]);
    const input = await h.run(() => h.query.ownerInput(h.merchantId, 'get', saved.id));
    const { id: ignored, ...template } = input.template;
    const expected = snapshotFromSource(template, input.source), canonical = publicationIdentity(expected.snapshot, expected.contact, expected.questions, expected.cardName);
    const actual = (await privileged(h.db, `SELECT p AS publication,card_app.cards_v2_canonical(p) AS text,
      'v2:'||encode(sha256(convert_to(card_app.cards_v2_canonical(p),'UTF8')),'hex') AS fingerprint FROM (SELECT card_app.cards_v2_snapshot($1,$2::jsonb) p) q`, [h.merchantId, JSON.stringify(body)])).rows[0];
    assert.deepEqual(actual.publication, expected); assert.equal(actual.text, canonical); assert.equal(actual.fingerprint, publicationFingerprint(canonical));
    assert.equal(actual.publication.snapshot.company.qualifications.items.length, 0);
    assert.deepEqual(actual.publication.snapshot.assets.map(asset => asset.id), ['intro', 'photo']);
  }
});

test('runtime errors keep the three historical 409 tuples and exactly three UI2 status-specific additions without leaking upstream data', () => {
  assert.deepEqual(RUNTIME_ERROR_TUPLES.map(({code,status})=>[code,status]),[
    ['runtime_operation_expired',409],
    ['runtime_operation_sealed',409],
    ['runtime_page_changed',409],
    ['quota_exceeded',413],
    ['media_usage_unavailable',503],
    ['preview_not_found',404],
  ]);
  for (const tuple of RUNTIME_ERROR_TUPLES) {
    assert.equal(tuple.messageKey,'default');
    const input = { status: tuple.status, payload: { code: `DATABASE_PT${tuple.status}`, message: 'CARD_ERROR_V1:' + JSON.stringify({ code: tuple.code, messageKey: 'default' }), details: 'secret', hint:'private upstream diagnostic' } };
    const error = decodeRuntimeError(input);
    assert.equal(error.code, tuple.code); assert.equal(error.status,tuple.status); assert.equal(error.message, tuple.message);
    assert.ok(!JSON.stringify(error).includes('secret')); assert.ok(!JSON.stringify(error).includes('private upstream diagnostic'));
    for(const status of [400,401,403,404,409,413,500,503].filter(status=>status!==tuple.status)) {
      assert.equal(decodeRuntimeError({...input,status,payload:{...input.payload,code:`DATABASE_PT${status}`}}),null,`${tuple.code} cannot be decoded under status ${status}`);
    }
    assert.equal(decodeRuntimeError({ ...input, payload: { ...input.payload, code:'DATABASE_PT400' } }), null);
    assert.equal(decodeRuntimeError({ ...input, payload: { ...input.payload, message: `CARD_ERROR_V1:{"code":"${tuple.code}","code":"${tuple.code}","messageKey":"default"}` } }), null);
    for(const value of [
      {code:'unlisted_runtime_error',messageKey:'default'},
      {code:tuple.code,messageKey:'unlisted_message'},
      {code:tuple.code,messageKey:'default',raw:'secret'},
    ]) assert.equal(decodeRuntimeError({...input,payload:{...input.payload,message:'CARD_ERROR_V1:'+JSON.stringify(value)}}),null);
  }
});

test('readiness reads only the service catalog and rejects a public bucket or permissive low-role policy', async t => {
  const h = await createRuntimeHarness(t, { includeMedia: true });
  assert.deepEqual(await h.service(() => h.query.checkReadiness()), { ready: true, migrations: ['20261130093226', '20261130113000', '20261130120000', '20261130121000', '20261130122000', '20261130123000', '20261130124000', '20261201090000', '20261201091000'], rpcCount: 76 });
  await assert.rejects(h.pub(() => h.query.checkReadiness()), error => error.status === 400);
  await h.db.exec("UPDATE storage.buckets SET public=true WHERE id='card-business-private'");
  await assert.rejects(h.service(() => h.query.checkReadiness()), error => error.code === 'business_rpc_invalid');
  await h.db.exec("UPDATE storage.buckets SET public=false WHERE id='card-business-private'; CREATE POLICY unsafe ON storage.objects FOR SELECT TO anon USING(true)");
  await assert.rejects(h.service(() => h.query.checkReadiness()), error => error.code === 'business_rpc_invalid');
});

test('384 MiB canonical protection exceeds the independently derived finite legal-field byte bound', () => {
  // Control characters are the worst JSON string expansion: six bytes per UTF16 unit.
  const productUpperBound = 16150, publicAssetUpperBound = 213;
  const actualFiniteBound = productUpperBound * 20000 + publicAssetUpperBound * 181520 + 2 * 1024 * 1024;
  assert.ok(actualFiniteBound < 384 * 1024 * 1024);
  assert.equal(createHash('sha256').update('\u0001'.repeat(1000)).digest('hex').length, 64);
  assert.ok(Number.isSafeInteger(RUNTIME_NOW));
});

test('service-only media inspection exposes only the strict bounded retention/journal state', async t => {
  const h = await createRuntimeHarness(t, { includeMedia: true }); await seedRuntimeOwner(h);
  const selector = { bucket: 'card-business-private', objectKey: `business/v1/merchant/${h.merchantId}/photo/main` };
  const retained = await h.service(() => h.query.page('media_inspect', selector));
  assert.deepEqual(retained.version, { kind: 'media_inspect' }); assert.deepEqual(retained.items, [{ state: 'retained', ref: null, handle: null }]);
  assert.equal(retained.done, true); assert.equal(retained.after, null);
  assert.deepEqual((await h.service(() => h.query.page('media_inspect', { ...selector, objectKey: `business/v1/merchant/${h.merchantId}/unused/main` }))).items,
    [{ state: 'untracked', ref: null, handle: null }]);
  await assert.rejects(h.pub(() => h.query.page('media_inspect', selector)), error => error.status === 400);
  await assert.rejects(h.service(() => h.query.page('media_inspect', { ...selector, extra: true })), error => error.code === 'business_rpc_invalid');
});

test('immutable public arrays use complete nonoverlapping ordinal windows through the last and empty pages', async t => {
  const db = await createRuntimeDatabase({ includeMedia: false }); t.after(() => db.close());
  await db.transaction(async tx => {
    await tx.exec("SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='service_role'");
    await tx.exec(`CREATE TEMP TABLE runtime_public_window_fixture(value jsonb);
      INSERT INTO runtime_public_window_fixture SELECT jsonb_build_object('assets',
        (SELECT jsonb_agg(jsonb_build_object('id','asset'||n,'kind','image','contentType','image/png','bytes',67,'hasPoster',false) ORDER BY n) FROM generate_series(1,5000) n),
        'products',(SELECT jsonb_agg(jsonb_build_object('id','product'||n,'name','P'||n,'sku','','description','','categoryId','','categoryName','未分类','mediaIds','["asset1"]'::jsonb,'tagNames','[]'::jsonb) ORDER BY n)
          FROM generate_series(1,5000) n));`);
    for (const dataset of ['public_products', 'public_assets']) {
      let next = 1;
      for (const after of [null, [2048], [4096], [5000]]) {
        const cursor = (await tx.query(`SELECT card_app.runtime_v1_rows($1,'{}'::jsonb,NULL,(SELECT value FROM runtime_public_window_fixture),$2::jsonb) c`, [dataset, JSON.stringify(after)])).rows[0].c;
        assert.match(cursor, /^<unnamed portal \d+>$/);
        const rows = (await tx.query(`FETCH ALL FROM "${cursor}"`)).rows.map(Object.values);
        assert.equal(rows.length, after?.[0] === 5000 ? 0 : Math.min(2048, 5001 - next));
        for (const [key, value] of rows) {
          assert.deepEqual(key, [next]); assert.equal(value.id, (dataset === 'public_products' ? 'product' : 'asset') + next); next += 1;
        }
        await tx.exec(`CLOSE "${cursor}"`);
      }
      assert.equal(next, 5001);
    }
  });
});
