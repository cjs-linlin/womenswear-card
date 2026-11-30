import assert from 'node:assert/strict';

// Synthetic credentials only. This helper exercises the real login endpoint; it
// never grants authority to a Bearer token inside the application.
export const FIXTURE_ADMIN_USERNAME = 'fixture-administrator';
export const FIXTURE_ADMIN_PASSWORD = 'synthetic-admin-fixture-only-8A';
const fixtures = new Map();

export function adminTestOptions(identifier) {
  assert.equal(typeof identifier, 'string');
  if (!fixtures.has(identifier)) fixtures.set(identifier, new Map());
  return { adminConfiguration: {
    username: FIXTURE_ADMIN_USERNAME,
    password: FIXTURE_ADMIN_PASSWORD,
    sessionFilename: ':memory:',
  } };
}

async function cookieFor(origin, cache) {
  if (!cache.has(origin)) {
    const pending = (async () => {
      const response = await fetch(origin + '/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ username: FIXTURE_ADMIN_USERNAME, password: FIXTURE_ADMIN_PASSWORD }),
      });
      assert.equal(response.status, 200, 'fixture must authenticate through the real administrator login');
      const result = await response.json();
      assert.equal(result.admin?.displayName, FIXTURE_ADMIN_USERNAME);
      const cookie = response.headers.get('set-cookie')?.split(';')[0];
      assert.ok(cookie, 'fixture login must issue an HttpOnly session Cookie');
      return cookie;
    })();
    cache.set(origin, pending);
    pending.catch(() => cache.delete(origin));
  }
  return cache.get(origin);
}

// Adapt only explicitly registered administrator fixture requests. Merchant,
// visitor, unknown-token and unauthenticated requests keep their exact headers.
// New authentication/security tests use fetch directly, without this adapter.
export async function fetchAsFixtureAdmin(input, init = {}) {
  const url = new URL(input);
  const headers = new Headers(init.headers);
  const identifier = /^Bearer (.+)$/.exec(headers.get('authorization') ?? '')?.[1];
  const cache = fixtures.get(identifier);
  const managed = url.pathname.startsWith('/api/admin/')
    || url.pathname === '/api/dev/sessions' || url.pathname === '/api/dev/cards';
  if (!cache || !managed) return fetch(input, init);
  headers.delete('authorization');
  if (!headers.has('origin')) headers.set('Origin', url.origin);
  headers.set('Cookie', await cookieFor(url.origin, cache));
  let response = await fetch(input, { ...init, headers });
  // Existing business fixtures deliberately advance clocks or restart servers.
  // Re-authenticate their explicitly authorized admin, not the application UI.
  if (response.status === 401) {
    await response.arrayBuffer();
    cache.delete(url.origin);
    headers.set('Cookie', await cookieFor(url.origin, cache));
    response = await fetch(input, { ...init, headers });
  }
  return response;
}
