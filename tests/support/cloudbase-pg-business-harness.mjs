import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCloudbasePgBusinessClient, createCloudbasePgBusinessFixture } from '../../src/server/storage/cloudbase-pg/business-runtime.mjs';
import { BUSINESS_RPC_DESCRIPTORS } from '../../src/server/storage/cloudbase-pg/business-registry.mjs';
import { createMemoryBlobStore } from '../../src/server/storage/cloudbase-pg/media-adapter.mjs';

export const BUSINESS_MIGRATION_FILES = Object.freeze([
  '20261130093226_card_foundation.sql', '20261130113000_card_identity.sql',
  '20261130120000_card_business_shared.sql', '20261130121000_card_content.sql',
  '20261130122000_card_cards.sql', '20261130123000_card_engagement.sql', '20261130124000_card_media_interfaces.sql',
]);
export async function createBusinessDatabase() {
  const { PGlite } = await import(pathToFileURL(process.env.CARD_PGLITE_MODULE
    ?? fileURLToPath(new URL('../../.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url))));
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
      AS $$ SELECT NULLIF(current_setting('request.jwt.claim.role',true),'') $$;
      GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
      GRANT EXECUTE ON FUNCTION auth.role() TO anon,authenticated,service_role;`);
    for (const file of BUSINESS_MIGRATION_FILES) await db.exec(await readFile(new URL(`../../cloudbase/migrations/${file}`, import.meta.url), 'utf8'));
    return db;
  } catch (error) { await db.close(); throw error; }
}
export async function createBusinessHarness(t, { now = Date.now, role = 'service_role', adminConfiguration = {},
  sendNotification, credentials, beforeRpc, afterRpc, blobStore = createMemoryBlobStore() } = {}) {
  const db = await createBusinessDatabase();
  const environment = { CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CLOUDBASE_APIKEY: ['{}', JSON.stringify({ role: 'service_role' }), 'synthetic-business-only'].map(v => Buffer.from(v).toString('base64url')).join('.') };
  const prefix = `${environment.CARD_CLOUDBASE_BASE_URL}/v1/rdb/rest/rpc/`, allowed = new Set(BUSINESS_RPC_DESCRIPTORS.map(d => d.name));
  const requests = [];
  const fetchImpl = async (url, options) => {
    if (options.headers?.Authorization !== `Bearer ${environment.CLOUDBASE_APIKEY}`) return Response.json({ code: 'INVALID_CREDENTIALS' }, { status: 401 });
    const name = typeof url === 'string' && url.startsWith(prefix) ? url.slice(prefix.length) : '';
    if (options.method !== 'POST' || !allowed.has(name)) return Response.json({ code: 'DATABASE_PGRST202' }, { status: 404 });
    const parameters = JSON.parse(options.body);
    requests.push({ name, parameters });
    await beforeRpc?.(name, parameters);
    try {
      const { rows } = await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE service_role');
        await tx.query("SELECT set_config('request.jwt.claim.role',$1,true)", [role]);
        return tx.query(`SELECT public.${name}($1::jsonb,$2::jsonb${parameters.p_request ? ',$3::jsonb' : ''}) AS value`,
          [JSON.stringify(parameters.p_context), JSON.stringify(parameters.p_args), ...(parameters.p_request ? [JSON.stringify(parameters.p_request)] : [])]);
      });
      await afterRpc?.(name, parameters, rows[0].value);
      return Response.json(rows[0].value);
    } catch (error) {
      const status = /^PT[45]\d{2}$/.test(error.code) ? Number(error.code.slice(2)) : 500;
      return Response.json({ code: `DATABASE_${error.code ?? 'UNKNOWN'}`, message: status === 500 ? 'Synthetic database failure.' : error.message }, { status });
    }
  };
  const client = createCloudbasePgBusinessClient({ environment, fetchImpl, timeoutMs: 30_000 });
  let fixture;
  try { fixture = await createCloudbasePgBusinessFixture({ client, now, adminConfiguration, blobStore, sendNotification, credentials }); }
  catch (error) { await client.close(); await db.close(); throw error; }
  let closePromise;
  const close = () => closePromise ??= (async () => { await fixture.close(); blobStore.clear?.(); await db.close(); })();
  t?.after(close);
  return { ...fixture, db, client, requests, environment, blobStore, close };
}
