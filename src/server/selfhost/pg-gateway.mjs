import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

// Minimal self-hosted replacement for the CloudBase RDB REST endpoint the
// production runtime talks to: POST /v1/rdb/rest/rpc/<fn> with
// { p_context, p_args, p_request? }. Every RPC runs in one transaction as
// service_role with a fixed request.jwt.claims role claim, so auth.role()
// inside the versioned SQL functions keeps working unchanged.
export const RPC_NAME = /^card_[a-z0-9_]{1,58}$/;
export const RPC_ROUTE = /^\/v1\/rdb\/rest\/rpc\/([^/]+)$/;
// Self-host internal route (not part of the CloudBase RPC contract): keeps
// storage.objects metadata in sync with the local-disk media store.
export const STORAGE_SYNC_ROUTE = '/internal/storage-sync';
const STORAGE_SYNC_ARGS = new Set(['action', 'bucket', 'objectKey', 'bytes', 'contentType', 'createdAtMs', 'id']);
export const DEFAULT_MAX_BODY_BYTES = 9 * 1024 * 1024;
const ERROR_PROTOCOL_PREFIX = 'CARD_ERROR_V1:';
const CLAIMS = JSON.stringify({ role: 'service_role' });
const ALLOWED_KEYS = new Set(['p_context', 'p_args', 'p_request']);

export const RPC_FUNCTIONS_SQL = `SELECT p.proname AS name, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname ~ '^card_[a-z0-9_]+$'`;

export function parseFunctionArity(args) {
  if (args === 'p_context jsonb, p_args jsonb') return 2;
  if (args === 'p_context jsonb, p_args jsonb, p_request jsonb') return 3;
  return null;
}

// Loads the allowlist from the live catalog. Any public card_* function with
// an unexpected signature fails startup instead of being silently exposed.
export async function loadRpcFunctions(pool) {
  const result = await pool.query(RPC_FUNCTIONS_SQL);
  const functions = new Map();
  for (const row of result.rows ?? []) {
    const arity = parseFunctionArity(row.args);
    if (!RPC_NAME.test(row.name) || arity === null || functions.has(row.name)) {
      throw new Error('pg-gateway: unexpected public RPC signature in catalog');
    }
    functions.set(row.name, arity);
  }
  if (functions.size === 0) throw new Error('pg-gateway: no card_* RPC functions found');
  return functions;
}

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = value => createHash('sha256').update(value, 'utf8').digest();

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('body too large'), { tooLarge: true });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(response, status, value, requestId, extraHeaders = {}) {
  if (response.headersSent || response.writableEnded) return;
  const body = Buffer.from(JSON.stringify(value === undefined ? null : value), 'utf8');
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    'X-Request-Id': requestId,
    ...extraHeaders,
  });
  response.end(body);
}

export function createPgGateway({ token, pool, functions, maxBodyBytes = DEFAULT_MAX_BODY_BYTES, logger = console } = {}) {
  if (typeof token !== 'string' || !token || Buffer.byteLength(token, 'utf8') > 1024
    || !pool || typeof pool.connect !== 'function' || typeof pool.query !== 'function'
    || !(functions instanceof Map) || functions.size === 0
    || !Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1024) {
    throw new Error('pg-gateway: invalid configuration');
  }
  const tokenDigest = sha256(token);
  const tokenMatches = provided => timingSafeEqual(sha256(provided), tokenDigest);

  function mapError(error, requestId) {
    const code = typeof error?.code === 'string' ? error.code : '';
    if (/^PT[1-5]\d{2}$/.test(code) && typeof error?.message === 'string'
      && error.message.startsWith(ERROR_PROTOCOL_PREFIX) && Buffer.byteLength(error.message, 'utf8') <= 4096) {
      return { status: Number(code.slice(2)), payload: { code, message: error.message, requestId } };
    }
    if (/timeout exceeded when trying to connect/i.test(String(error?.message ?? '')) || error?.code === 'PGRST003') {
      return { status: 504, payload: { code: 'DATABASE_PGRST003', message: 'Timed out acquiring database connection.', requestId } };
    }
    if (typeof logger?.warn === 'function') {
      logger.warn(`pg-gateway rpc failure requestId=${requestId} sqlstate=${code || 'none'}`);
    }
    return { status: 500, payload: { code: /^[A-Z0-9]{5}$/.test(code) ? `DATABASE_${code}` : 'DATABASE_UNKNOWN',
      message: 'Database request failed.', requestId } };
  }

  async function handle(request, response) {
    const requestId = randomUUID();
    try {
      if (request.method !== 'POST') {
        request.resume();
        return send(response, 405, { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.', requestId }, requestId, { Allow: 'POST' });
      }
      let pathname;
      try { pathname = new URL(request.url ?? '/', 'http://gateway.invalid').pathname; } catch { pathname = ''; }
      const route = RPC_ROUTE.exec(pathname);
      const authorization = request.headers?.authorization;
      if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
        request.resume();
        return send(response, 401, { code: 'MISSING_CREDENTIALS', message: 'Missing credentials.', requestId }, requestId);
      }
      if (!tokenMatches(authorization.slice(7))) {
        request.resume();
        return send(response, 401, { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials.', requestId }, requestId);
      }
      if (pathname === STORAGE_SYNC_ROUTE) {
        let rawSync;
        try { rawSync = await readBody(request, maxBodyBytes); }
        catch (error) {
          if (error?.tooLarge) return send(response, 413, { code: 'PGRST102', message: 'Request body too large.', requestId }, requestId);
          throw error;
        }
        let args;
        try { args = JSON.parse(rawSync); } catch { args = undefined; }
        if (!plain(args) || Object.keys(args).some(key => !STORAGE_SYNC_ARGS.has(key))
          || !['put', 'delete'].includes(args.action)) {
          return send(response, 400, { code: 'STORAGE_SYNC_INVALID', message: 'Invalid storage metadata.', requestId }, requestId);
        }
        let syncClient;
        try { syncClient = await pool.connect(); }
        catch (error) {
          const mapped = mapError(error, requestId);
          return send(response, mapped.status, mapped.payload, requestId);
        }
        try {
          await syncClient.query('BEGIN');
          await syncClient.query("SELECT pg_catalog.set_config('request.jwt.claims', $1, true)", [CLAIMS]);
          await syncClient.query('SET LOCAL ROLE service_role');
          const result = await syncClient.query('SELECT selfhost.storage_sync_v1($1::jsonb) AS value', [JSON.stringify(args)]);
          await syncClient.query('COMMIT');
          const row = result?.rows?.[0];
          return send(response, 200, row && Object.hasOwn(row, 'value') ? row.value : { ok: true }, requestId);
        } catch (error) {
          try { await syncClient.query('ROLLBACK'); } catch { /* ignore */ }
          const code = typeof error?.code === 'string' ? error.code : '';
          if (code === 'P0001') {
            return send(response, 400, { code: 'STORAGE_SYNC_INVALID', message: 'Invalid storage metadata.', requestId }, requestId);
          }
          const mapped = mapError(error, requestId);
          return send(response, mapped.status, mapped.payload, requestId);
        } finally {
          try { syncClient.release?.(); } catch { /* ignore */ }
        }
      }
      if (!route) return send(response, 404, { code: 'NOT_FOUND', message: 'Not found.', requestId }, requestId);
      let name;
      try { name = decodeURIComponent(route[1]); } catch { name = ''; }
      if (!RPC_NAME.test(name)) {
        request.resume();
        return send(response, 400, { code: 'PGRST102', message: 'Invalid RPC name.', requestId }, requestId);
      }
      const arity = functions.get(name);
      if (arity === undefined) {
        request.resume();
        return send(response, 404, { code: 'DATABASE_PGRST202', message: 'Could not find the function.', requestId }, requestId);
      }
      let raw;
      try { raw = await readBody(request, maxBodyBytes); }
      catch (error) {
        if (error?.tooLarge) return send(response, 413, { code: 'PGRST102', message: 'Request body too large.', requestId }, requestId);
        throw error;
      }
      let body;
      try { body = JSON.parse(raw); } catch { body = undefined; }
      if (!plain(body) || Object.keys(body).some(key => !ALLOWED_KEYS.has(key))
        || !plain(body.p_context) || !plain(body.p_args)
        || (Object.hasOwn(body, 'p_request') && body.p_request !== null && !plain(body.p_request))
        || (arity === 3 ? !Object.hasOwn(body, 'p_request') : body.p_request !== undefined && body.p_request !== null)) {
        return send(response, 400, { code: 'PGRST102', message: 'Invalid request body.', requestId }, requestId);
      }
      const parameters = [JSON.stringify(body.p_context), JSON.stringify(body.p_args)];
      let sql = `SELECT public.${name}($1::jsonb, $2::jsonb) AS value`;
      if (arity === 3) {
        sql = `SELECT public.${name}($1::jsonb, $2::jsonb, $3::jsonb) AS value`;
        parameters.push(body.p_request === null ? null : JSON.stringify(body.p_request));
      }
      let client;
      try { client = await pool.connect(); }
      catch (error) {
        const mapped = mapError(error, requestId);
        return send(response, mapped.status, mapped.payload, requestId);
      }
      try {
        await client.query('BEGIN');
        await client.query("SELECT pg_catalog.set_config('request.jwt.claims', $1, true)", [CLAIMS]);
        await client.query('SET LOCAL ROLE service_role');
        const result = await client.query(sql, parameters);
        await client.query('COMMIT');
        const row = result?.rows?.[0];
        const value = row && Object.hasOwn(row, 'value') ? row.value : null;
        return send(response, 200, value, requestId);
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { /* connection may already be unusable */ }
        const mapped = mapError(error, requestId);
        return send(response, mapped.status, mapped.payload, requestId);
      } finally {
        try { client.release?.(); } catch { /* ignore release errors */ }
      }
    } catch {
      return send(response, 500, { code: 'DATABASE_UNKNOWN', message: 'Gateway request failed.', requestId }, requestId);
    }
  }

  return Object.freeze({ handle });
}
