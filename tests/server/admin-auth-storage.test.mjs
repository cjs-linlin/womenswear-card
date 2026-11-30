import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, mkdtemp, readFile, readdir, rm, rmdir, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  hashAdminPassword, openLocalAdminAuth, readAdminConfiguration, validateAdminConfiguration,
} from '../../src/server/local-admin-auth.mjs';

// Independent storage probes. All files are created in fresh OS temporary
// directories; no application service, existing database or external transport.
const USERNAME = 'independent-storage-admin';
const PASSWORD = 'independent-storage-password-8A';
const LOGIN = { username: USERNAME, password: PASSWORD };
const authError = status => error => error?.name === 'AdminAuthError' && error.status === status;
const request = token => ({ headers: { cookie: 'card_admin_session=' + token }, socket: {} });

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'card-admin-independent-'));
  const businessFilename = join(directory, 'business.sqlite');
  const sessionFilename = join(directory, 'auth.sqlite');
  const stores = [];
  let time = Date.parse('2026-11-30T00:00:00Z');
  t.after(async () => {
    for (const store of stores) store.close();
    // Only unlink explicitly created files in this new temporary directory.
    for (const filename of await readdir(directory)) await rm(join(directory, filename), { force: true });
    await rmdir(directory);
  });
  return {
    directory, businessFilename, sessionFilename,
    advance(ms) { time += ms; },
    async open(changes = {}) {
      const store = await openLocalAdminAuth({ businessFilename, now: () => time,
        configuration: { username: USERNAME, password: PASSWORD, sessionFilename, ...changes } });
      stores.push(store);
      return store;
    },
  };
}

test('independent shared-store logout immediately invalidates both factories and remains revoked after reopen', async t => {
  const f = await fixture(t);
  const first = await f.open();
  const second = await f.open();
  const session = await first.login(LOGIN);
  assert.equal(first.requireSession(request(session.token)).admin.id, USERNAME);
  assert.equal(second.requireSession(request(session.token)).admin.id, USERNAME);
  second.revoke(session.token);
  assert.throws(() => first.requireSession(request(session.token)), authError(401));
  assert.throws(() => second.requireSession(request(session.token)), authError(401));
  first.close();
  second.close();
  const reopened = await f.open();
  assert.throws(() => reopened.requireSession(request(session.token)), authError(401));
  const database = new DatabaseSync(f.sessionFilename, { readOnly: true });
  try { assert.equal(database.prepare('SELECT count(*) AS count FROM admin_sessions').get().count, 0); }
  finally { database.close(); }
});

test('independent credential rotation rejects old sessions and login on all previously opened factories', async t => {
  const f = await fixture(t);
  const first = await f.open();
  const second = await f.open();
  const oldSession = await first.login(LOGIN);
  const rotatedPassword = PASSWORD + '-rotated';
  const current = await f.open({ password: rotatedPassword });
  for (const old of [first, second]) {
    assert.throws(() => old.requireSession(request(oldSession.token)), authError(401));
    await assert.rejects(old.login(LOGIN), authError(503));
  }
  await assert.rejects(current.login(LOGIN), authError(401));
  const newSession = await current.login({ username: USERNAME, password: rotatedPassword });
  assert.equal(current.requireSession(request(newSession.token)).admin.id, USERNAME);
  assert.throws(() => first.requireSession(request(newSession.token)), authError(401));
  const reopened = await f.open({ password: rotatedPassword });
  assert.equal(reopened.requireSession(request(newSession.token)).admin.id, USERNAME);
});

test('independent rotation during an old in-flight KDF fails closed before issuing a token', async t => {
  const f = await fixture(t);
  const rotatedPassword = PASSWORD + '-new-hash';
  const rotatedHash = await hashAdminPassword(rotatedPassword);
  const stale = await f.open();
  const pendingLogin = stale.login(LOGIN);
  const rejection = assert.rejects(pendingLogin, authError(503));
  const current = await f.open({ password: undefined, passwordHash: rotatedHash });
  await rejection;
  const database = new DatabaseSync(f.sessionFilename, { readOnly: true });
  try { assert.equal(database.prepare('SELECT count(*) AS count FROM admin_sessions').get().count, 0); }
  finally { database.close(); }
  assert.ok((await current.login({ username: USERNAME, password: rotatedPassword })).token);
});

test('independent username, Origin and absolute-TTL policy changes rotate the persisted credential epoch', async t => {
  const f = await fixture(t);
  const hash = await hashAdminPassword(PASSWORD);
  let configuration = { password: undefined, passwordHash: hash };
  let previous = await f.open(configuration);
  let input = LOGIN;
  for (const change of [
    { publicOrigin: 'https://admin.example.test' },
    { sessionTtlMs: 30_000 },
    { username: USERNAME + '-renamed' },
  ]) {
    const session = await previous.login(input);
    configuration = { ...configuration, ...change };
    const next = await f.open(configuration);
    assert.throws(() => previous.requireSession(request(session.token)), authError(401));
    assert.throws(() => next.requireSession(request(session.token)), authError(401));
    await assert.rejects(previous.login(input), authError(503));
    previous = next;
    input = { username: configuration.username ?? USERNAME, password: PASSWORD };
  }
  const last = await previous.login(input);
  f.advance(29_999);
  assert.equal(previous.requireSession(request(last.token)).admin.id, input.username);
  f.advance(1);
  assert.throws(() => previous.requireSession(request(last.token)), authError(401));
});

test('independent non-authentication SQLite is rejected without changing its bytes or schema', async t => {
  const f = await fixture(t);
  const database = new DatabaseSync(f.sessionFilename);
  database.exec("CREATE TABLE independent_business(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO independent_business VALUES(1,'synthetic-sentinel')");
  database.close();
  const before = await readFile(f.sessionFilename);
  await assert.rejects(f.open(), authError(503));
  assert.deepEqual(await readFile(f.sessionFilename), before);
  const reopened = new DatabaseSync(f.sessionFilename, { readOnly: true });
  try {
    assert.deepEqual(reopened.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name), ['independent_business']);
    assert.equal(reopened.prepare('SELECT value FROM independent_business').get().value, 'synthetic-sentinel');
    assert.equal(reopened.prepare('PRAGMA application_id').get().application_id, 0);
  } finally { reopened.close(); }
});

test('independent view-only SQLite is also a foreign database and must be rejected without writes', async t => {
  const f = await fixture(t);
  const database = new DatabaseSync(f.sessionFilename);
  database.exec('CREATE VIEW independent_business_view AS SELECT 1 AS synthetic_value');
  database.close();
  const before = await readFile(f.sessionFilename);
  const attempt = f.open();
  await attempt.then(async () => {
    const inspected = new DatabaseSync(f.sessionFilename, { readOnly: true });
    try {
      t.diagnostic(JSON.stringify({
        foreignDatabaseOpened: true,
        applicationId: inspected.prepare('PRAGMA application_id').get().application_id,
        schema: inspected.prepare("SELECT type,name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all(),
        bytesChanged: !(await readFile(f.sessionFilename)).equals(before),
      }));
    } finally { inspected.close(); }
  }, () => {});
  await assert.rejects(attempt, authError(503));
  assert.deepEqual(await readFile(f.sessionFilename), before);
});

test('independent sqliteX-prefixed foreign table and view are refused without changing either file', async t => {
  const f = await fixture(t);
  for (const [kind, ddl] of [
    ['table', 'CREATE TABLE sqliteXbusiness_table(id INTEGER PRIMARY KEY)'],
    ['view', 'CREATE VIEW sqliteXbusiness_view AS SELECT 1 AS synthetic_value'],
  ]) {
    const sessionFilename = join(f.directory, kind + '.sqlite');
    const database = new DatabaseSync(sessionFilename);
    database.exec(ddl);
    database.close();
    const before = await readFile(sessionFilename);
    await assert.rejects(f.open({ sessionFilename }), authError(503), kind);
    assert.deepEqual(await readFile(sessionFilename), before, kind);
  }
});

test('independent incompatible SQLite application id is refused before a schema mutation', async t => {
  const f = await fixture(t);
  const database = new DatabaseSync(f.sessionFilename);
  database.exec('PRAGMA application_id=123456789');
  database.close();
  const before = await readFile(f.sessionFilename);
  await assert.rejects(f.open(), authError(503));
  assert.deepEqual(await readFile(f.sessionFilename), before);
});

test('independent hardlink and direct business-database aliases are refused with business bytes intact', async t => {
  const f = await fixture(t);
  const business = new DatabaseSync(f.businessFilename);
  business.exec('CREATE TABLE independent_business(id INTEGER PRIMARY KEY)');
  business.close();
  const before = await readFile(f.businessFilename);
  await assert.rejects(f.open({ sessionFilename: f.businessFilename }), authError(503));
  await link(f.businessFilename, f.sessionFilename);
  await assert.rejects(f.open(), authError(503));
  assert.deepEqual(await readFile(f.businessFilename), before);
  assert.deepEqual(await readFile(f.sessionFilename), before);
});

test('independent symbolic-link business alias is refused when the test platform permits file symlinks', async t => {
  const f = await fixture(t);
  const business = new DatabaseSync(f.businessFilename);
  business.exec('CREATE TABLE independent_business(id INTEGER PRIMARY KEY)');
  business.close();
  const before = await readFile(f.businessFilename);
  try { await symlink(f.businessFilename, f.sessionFilename, 'file'); }
  catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('Windows did not permit creation of a new temporary file symlink'); return; }
    throw error;
  }
  await assert.rejects(f.open(), authError(503));
  assert.deepEqual(await readFile(f.businessFilename), before);
});

test('independent production and malformed configuration matrix refuses unsafe values', async () => {
  const base = { username: USERNAME, password: PASSWORD };
  for (const configuration of [{}, { username: USERNAME }, { password: PASSWORD }, base,
    { ...base, publicOrigin: 'http://127.0.0.1' },
    { ...base, publicOrigin: 'https://admin.example.test', sessionFilename: ':memory:' }]) {
    assert.throws(() => validateAdminConfiguration(configuration, { production: true }), authError(503));
  }
  for (const publicOrigin of ['null', 'https://admin.example.test/', 'https://admin.example.test/path',
    'https://user:password@admin.example.test', 'https://admin.example.test#fragment',
    'https://admin.example.test?query', 'http://example.test', 'file:///tmp/synthetic',
    'https://admin.example.test:443', 'https://ADMIN.example.test']) {
    assert.throws(() => validateAdminConfiguration({ ...base, publicOrigin }, { production: false }), authError(503));
  }
  const validHash = await hashAdminPassword(PASSWORD);
  for (const passwordHash of ['invalid', validHash.replace('32768', '1048576'), validHash.replace('$8$3$', '$8$9999$'),
    validHash + '=', validHash.slice(0, -1), validHash.replace(/^scrypt/, 'argon2')]) {
    assert.throws(() => validateAdminConfiguration({ username: USERNAME, passwordHash }), authError(503));
  }
  for (const sessionTtlMs of [0, -1, 86_400_001, 1.5, NaN, Infinity, '1000']) {
    assert.throws(() => validateAdminConfiguration({ ...base, sessionTtlMs }), authError(503));
  }
  for (const value of ['Infinity', '0', '1.5', '0001', '86401', '-1']) {
    assert.throws(() => readAdminConfiguration({ ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: PASSWORD,
      ADMIN_SESSION_TTL_SECONDS: value }), authError(503));
  }
  assert.equal(validateAdminConfiguration({ ...base, publicOrigin: 'https://admin.example.test',
    sessionFilename: 'synthetic-persistent-auth.sqlite' }, { production: true }).enabled, true);
});

test('independent invalid configuration creates neither session nor business directories', async t => {
  const f = await fixture(t);
  const missing = join(f.directory, 'must-not-exist');
  for (const configuration of [{ username: USERNAME }, { username: USERNAME, password: 'short' },
    { username: USERNAME, password: PASSWORD, unknownOption: true },
    { username: USERNAME, password: PASSWORD, passwordHash: 'invalid' },
    { username: USERNAME, password: PASSWORD, publicOrigin: 'https://admin.example.test/path' }]) {
    await assert.rejects(openLocalAdminAuth({ businessFilename: join(missing, 'business.sqlite'),
      configuration: { ...configuration, sessionFilename: join(missing, 'auth.sqlite') } }), authError(503));
    await assert.rejects(stat(missing), { code: 'ENOENT' });
  }
  assert.deepEqual(await readdir(f.directory), []);
});

test('independent persisted rows contain only a salted verifier and token digest while Cookie flags remain precise', async t => {
  const f = await fixture(t);
  const store = await f.open();
  const session = await store.login(LOGIN);
  const database = new DatabaseSync(f.sessionFilename, { readOnly: true });
  try {
    const credential = database.prepare('SELECT * FROM admin_credentials').get();
    const row = database.prepare('SELECT * FROM admin_sessions').get();
    assert.match(credential.password_verifier, /^scrypt\$32768\$8\$3\$/);
    assert.notEqual(credential.password_verifier, createHash('sha256').update(PASSWORD).digest('hex'));
    assert.equal(row.token_digest, createHash('sha256').update(session.token).digest('hex'));
    assert.equal(row.expires_at - row.created_at, 3_600_000);
    const text = JSON.stringify({ credential, row });
    assert.ok(!text.includes(PASSWORD));
    assert.ok(!text.includes(session.token));
  } finally { database.close(); }
  const cookie = store.setCookie(session.token, session.expiresAt, { socket: {} });
  assert.match(cookie, /; Path=\/; HttpOnly; SameSite=Lax; Max-Age=3600$/);
  assert.doesNotMatch(cookie, /Domain=|Secure/);
  const tlsCookie = store.setCookie(session.token, session.expiresAt, { socket: { encrypted: true } });
  assert.match(tlsCookie, /; Secure;/);
});
