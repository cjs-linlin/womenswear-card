import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCloudbasePgIdentityClient } from '../../src/server/storage/cloudbase-pg/identity-adapter.mjs';
import { IDENTITY_OPERATIONS } from '../../src/server/storage/cloudbase-pg/identity-registry.mjs';

// This transport executes the actual migrations and RPCs in a fresh in-memory
// PostgreSQL instance. It never reads runtime credentials or opens a disk DB.
export async function createIdentityHarness(t, { role = 'service_role' } = {}) {
  const modulePath = process.env.CARD_PGLITE_MODULE
    ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url));
  const { PGlite } = await import(pathToFileURL(modulePath));
  const db = new PGlite();
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await db.close(); } };
  t?.after(close);
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
        AS $$ SELECT NULLIF(current_setting('request.jwt.claim.role', true), '') $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;
    `);
    const directory = new URL('../../cloudbase/migrations/', import.meta.url);
    const names = await readdir(directory);
    const identity = names.filter(name => /^\d{14}_card_identity\.sql$/.test(name));
    if (identity.length !== 1) throw new Error('Expected exactly one identity migration.');
    await db.exec(await readFile(new URL('20261130093226_card_foundation.sql', directory), 'utf8'));
    await db.exec(await readFile(new URL(identity[0], directory), 'utf8'));
  } catch (error) { await close(); throw error; }
  const envId = 'ethnic-takin-d0ggi8k3n6caca438';
  const apiKey = ['{}', JSON.stringify({ role: 'service_role' }), 'synthetic-identity-harness']
    .map(value => Buffer.from(value).toString('base64url')).join('.');
  const environment = Object.freeze({ CARD_CLOUDBASE_ENV_ID: envId, CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: `https://${envId}.api.tcloudbasegateway.com`, CLOUDBASE_APIKEY: apiKey });
  const names = new Set(Object.values(IDENTITY_OPERATIONS).map(specification => specification.name));
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    if (options.headers?.Authorization !== `Bearer ${apiKey}`) {
      return Response.json({ code: 'INVALID_CREDENTIALS', message: 'Synthetic credentials rejected.' }, { status: 401 });
    }
    const prefix = `${environment.CARD_CLOUDBASE_BASE_URL}/v1/rdb/rest/rpc/`;
    const name = typeof url === 'string' && url.startsWith(prefix) ? url.slice(prefix.length) : '';
    if (options.method !== 'POST' || !names.has(name)) return Response.json({ code: 'DATABASE_PGRST202' }, { status: 404 });
    const parameters = JSON.parse(options.body);
    requests.push({ name, parameters });
    try {
      const { rows } = await db.transaction(async transaction => {
        await transaction.exec('SET LOCAL ROLE service_role');
        await transaction.query("SELECT pg_catalog.set_config('request.jwt.claim.role', $1, true)", [role]);
        const write = Object.hasOwn(parameters, 'p_request');
        return await transaction.query(`SELECT public.${name}($1::jsonb,$2::jsonb${write ? ',$3::jsonb' : ''}) AS value`,
          [JSON.stringify(parameters.p_context), JSON.stringify(parameters.p_args), ...(write ? [JSON.stringify(parameters.p_request)] : [])]);
      });
      return Response.json(rows[0].value);
    } catch (error) {
      const status = typeof error.code === 'string' && /^PT[45]\d{2}$/.test(error.code) ? Number(error.code.slice(2)) : 500;
      return Response.json({ code: `DATABASE_${typeof error.code === 'string' ? error.code : 'UNKNOWN'}`,
        message: status === 500 ? 'Synthetic database failure.' : error.message }, { status });
    }
  };
  const client = createCloudbasePgIdentityClient({ environment, fetchImpl, timeoutMs: 30_000 });
  return Object.freeze({ db, environment, fetchImpl, client, requests, close });
}
