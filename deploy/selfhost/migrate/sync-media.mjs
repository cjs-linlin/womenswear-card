#!/usr/bin/env node
// Copies every object of the CloudBase private bucket card-business-private to
// the self-hosted media directory and mirrors storage.objects metadata.
// Read-only against CloudBase (list + GET only); safe to re-run.
//
// Usage:
//   node sync-media.mjs [--dry-run]
// Env (defaults in parentheses):
//   CLOUDBASE_APIKEY     CloudBase env API key. Preferred: put it in the
//                        temporary file TRANSFER_ENV_FILE (chmod 600) and delete
//                        that file once the migration is verified. Never pass it
//                        as a command line argument (visible in `ps`).
//   TRANSFER_ENV_FILE    (/opt/apps/card/.transfer.env)
//   CLOUDBASE_BASE_URL   (https://${CARD_CLOUDBASE_ENV_ID}.api.tcloudbasegateway.com)
//   MEDIA_DIR            (/opt/apps/card/media)  LOCAL files under this directory
//                        plus a ".meta.json" sidecar per object, identical to
//                        the disk layout used by local-blob-store.mjs
//   COMPOSE_FILE         (/opt/apps/card/repo/deploy/selfhost/docker-compose.yml)
//   ENV_FILE             (/opt/apps/card/.env)

import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

const BUCKET = 'card-business-private';
const PREFIX = 'business/v1/';
const MAX_BYTES = 18 * 1024 * 1024;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime']);
const KEY_PATTERN = /^business\/v1\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)+$/;
const META_SUFFIX = '.meta.json';
const MAX_BUFFER = 64 * 1024 * 1024;
const LIST_LIMIT = 100;

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function parseEnvFile(path, { optional = false } = {}) {
  const values = {};
  let text;
  try { text = readFileSync(path, 'utf8'); }
  catch (error) {
    if (optional) return values;
    fail(`cannot read env file ${path}: ${error.message}`);
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) continue;
    let value = line.slice(index + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    values[line.slice(0, index).trim()] = value;
  }
  return values;
}

const dryRun = process.argv.includes('--dry-run');
const composeFile = process.env.COMPOSE_FILE ?? '/opt/apps/card/repo/deploy/selfhost/docker-compose.yml';
const envFile = process.env.ENV_FILE ?? '/opt/apps/card/.env';
const transferFile = process.env.TRANSFER_ENV_FILE ?? '/opt/apps/card/.transfer.env';
const mediaDirArg = process.env.MEDIA_DIR ?? '/opt/apps/card/media';
const env = parseEnvFile(envFile);
const transfer = parseEnvFile(transferFile, { optional: true });

// Refuse a world/group readable secret file (best effort; only meaningful on POSIX).
try {
  const info = statSync(transferFile);
  if ((info.mode & 0o077) !== 0) console.warn(`WARN: ${transferFile} is readable by group/others; run: chmod 600 ${transferFile}`);
} catch { /* file missing is handled below */ }

const apiKey = process.env.CLOUDBASE_APIKEY || transfer.CLOUDBASE_APIKEY || '';
if (apiKey.length < 16 || /[\x00-\x1f\x7f]/u.test(apiKey)) fail('CLOUDBASE_APIKEY is missing (env or TRANSFER_ENV_FILE)');
const envId = env.CARD_CLOUDBASE_ENV_ID || 'ethnic-takin-d0ggi8k3n6caca438';
const baseUrl = (process.env.CLOUDBASE_BASE_URL || `https://${envId}.api.tcloudbasegateway.com`).replace(/\/+$/, '');
const pgUser = env.POSTGRES_USER || 'postgres';
const pgDb = env.POSTGRES_DB || 'card';
const mediaDir = resolve(mediaDirArg);
const mediaPrefix = mediaDir.endsWith(sep) ? mediaDir : mediaDir + sep;

function psql(sql, { tuples = false } = {}) {
  const args = ['compose', '--env-file', envFile, '-f', composeFile, 'exec', '-T', 'postgres',
    'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', pgUser, '-d', pgDb];
  if (tuples) args.push('-t', '-A', '-F', '|');
  const result = spawnSync('docker', args, { input: sql, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (result.error) fail(`cannot run docker compose psql: ${result.error.message}`);
  if (result.status !== 0) {
    if (result.stderr) console.error(result.stderr.trim());
    fail('psql failed');
  }
  return result.stdout;
}

const authHeaders = { Authorization: `Bearer ${apiKey}`, 'Accept-Encoding': 'identity' };
async function apiFetch(target, options = {}, timeoutMs = 120_000) {
  return fetch(target, { ...options, headers: { ...authHeaders, ...options.headers }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
}

// ---- 1. enumerate the private bucket (read-only) ----------------------------
async function listAll() {
  const items = [];
  const seen = new Set();
  let cursor = null;
  for (;;) {
    const response = await apiFetch(`${baseUrl}/v1/storages/object/list/${BUCKET}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: PREFIX, limit: LIST_LIMIT, with_delimiter: false,
        sortBy: { column: 'name', order: 'asc' }, ...(cursor === null ? {} : { cursor }) }),
    });
    if (response.status !== 200) fail(`list returned HTTP ${response.status}`);
    const page = await response.json();
    if (!page || !Array.isArray(page.objects) || typeof page.hasNext !== 'boolean') fail('unexpected list response');
    for (const entry of page.objects) {
      const key = entry?.key ?? entry?.name;
      const size = entry?.metadata?.size;
      const mimetype = entry?.metadata?.mimetype;
      const createdAtMs = Date.parse(entry?.created_at);
      if (typeof key !== 'string' || !KEY_PATTERN.test(key) || key.includes('..')) fail(`unsafe object key in listing: ${key}`);
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES) fail(`bad size for ${key}: ${size}`);
      if (!TYPES.has(mimetype)) fail(`bad mimetype for ${key}: ${mimetype}`);
      if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0) fail(`bad created_at for ${key}`);
      if (seen.has(key)) fail(`duplicate key in listing: ${key}`);
      seen.add(key);
      items.push({ key, bytes: size, contentType: mimetype, createdAtMs });
    }
    if (!page.hasNext) break;
    if (typeof page.nextCursor !== 'string' || !page.nextCursor || page.nextCursor === cursor) fail('bad list cursor');
    cursor = page.nextCursor;
  }
  items.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return items;
}

console.log(`listing ${BUCKET} prefix=${PREFIX} from ${baseUrl} ...`);
const items = await listAll();
const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0);
console.log(`listed objects=${items.length} bytes=${totalBytes}`);
if (dryRun) {
  for (const item of items) console.log(`  ${item.contentType} ${item.bytes} ${item.key}`);
  console.log('dry run: nothing downloaded or written');
  process.exit(0);
}
if (!items.length) fail('listing returned no objects; refusing to continue');

// ---- 2. download into MEDIA_DIR with .meta.json sidecars --------------------
function targetFor(key) {
  const parts = key.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes('\0'))) fail(`unsafe key: ${key}`);
  const target = resolve(mediaDir, ...parts);
  if (!target.startsWith(mediaPrefix)) fail(`key escapes media dir: ${key}`);
  return target;
}
const metaTargetFor = target => target + META_SUFFIX;

async function readExisting(item, target) {
  let info;
  try { info = await stat(target); } catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
  if (!info.isFile() || info.size !== item.bytes) return null;
  let meta;
  try { meta = JSON.parse(await readFile(metaTargetFor(target), 'utf8')); } catch { return null; }
  if (!meta || meta.bytes !== item.bytes || meta.contentType !== item.contentType
    || meta.createdAtMs !== item.createdAtMs || !/^[0-9a-f]{64}$/.test(meta.sha256 ?? '')) return null;
  const bytes = await readFile(target);
  if (bytes.length !== item.bytes || sha256(bytes) !== meta.sha256) return null;
  return { bytes: meta.bytes, contentType: meta.contentType, createdAtMs: meta.createdAtMs, sha256: meta.sha256 };
}

async function writeExclusive(path, data) {
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(data); } finally { await handle.close(); }
}

async function download(item, target) {
  const url = `${baseUrl}/v1/storages/object/${BUCKET}/${item.key.split('/').map(encodeURIComponent).join('/')}`;
  const response = await apiFetch(url, { method: 'GET' });
  if (response.status !== 200) fail(`GET ${item.key} returned HTTP ${response.status}`);
  const contentType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== item.contentType) fail(`GET ${item.key} content-type ${contentType} != ${item.contentType}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length !== item.bytes) fail(`GET ${item.key} size ${bytes.length} != ${item.bytes}`);
  const sha = sha256(bytes);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const token = randomUUID().slice(0, 8);
  const tmpObject = `${target}.tmp-${token}`, tmpMeta = `${metaTargetFor(target)}.tmp-${token}`;
  const meta = { bytes: item.bytes, contentType: item.contentType, createdAtMs: item.createdAtMs, sha256: sha };
  try {
    await writeExclusive(tmpObject, bytes);
    await writeExclusive(tmpMeta, JSON.stringify(meta));
    await rename(tmpObject, target);
    await rename(tmpMeta, metaTargetFor(target));
  } finally {
    await unlink(tmpObject).catch(() => {});
    await unlink(tmpMeta).catch(() => {});
  }
  return meta;
}

const synced = [];
let downloaded = 0, cached = 0;
let index = 0;
for (const item of items) {
  index += 1;
  const target = targetFor(item.key);
  const existing = await readExisting(item, target);
  let meta, state;
  if (existing) { meta = existing; cached += 1; state = 'cached'; }
  else { meta = await download(item, target); downloaded += 1; state = 'downloaded'; }
  synced.push({ item, meta, state });
  console.log(`[${index}/${items.length}] ${state} ${item.bytes}b ${item.key}`);
}
console.log(`files: downloaded=${downloaded} cached=${cached} total=${synced.length}`);

// ---- 3. mirror storage.objects metadata -------------------------------------
function stableId(key) {
  const h = createHash('sha256').update(`card-selfhost-storage:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const rows = synced.map(({ item, meta }) => ({
  id: stableId(item.key), bucket_id: BUCKET, name: item.key,
  metadata: { size: meta.bytes, mimetype: meta.contentType }, version: null,
  created_at: new Date(meta.createdAtMs).toISOString(),
}));
const payload = JSON.stringify(rows);
let tag = '$storage_rows$';
while (payload.includes(tag)) tag = `$storage_rows_${randomUUID().slice(0, 8)}$`;
const syncSql = [
  'BEGIN;',
  `INSERT INTO storage.objects (id, bucket_id, name, metadata, version, created_at)`,
  `SELECT id, bucket_id, name, metadata, version, created_at FROM jsonb_populate_recordset(NULL::storage.objects, ${tag}${payload}${tag}::jsonb)`,
  `ON CONFLICT (bucket_id, name) DO UPDATE SET metadata = EXCLUDED.metadata, created_at = EXCLUDED.created_at;`,
  'COMMIT;',
  '',
].join('\n');
psql(syncSql);
console.log(`storage.objects upserted rows=${rows.length}`);

// ---- 4. verification --------------------------------------------------------
function walkKeys(root) {
  const keys = [];
  const stack = [''];
  while (stack.length) {
    const relative = stack.pop();
    const directory = relative ? join(root, ...relative.split('/')) : root;
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); }
    catch (error) { if (error?.code === 'ENOENT') continue; throw error; }
    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) stack.push(child);
      else if (entry.isFile() && KEY_PATTERN.test(child)) keys.push(child);
    }
  }
  keys.sort();
  return keys;
}
const diskKeys = walkKeys(mediaDir);
const listedKeys = new Set(items.map(item => item.key));
const missingOnDisk = items.filter(item => {
  try { return statSync(targetFor(item.key)).size !== item.bytes; } catch { return true; }
});
const extraOnDisk = diskKeys.filter(key => !listedKeys.has(key));

const storageRows = Number(psql(`SELECT count(*) FROM storage.objects WHERE bucket_id = '${BUCKET}';\n`, { tuples: true }).trim());
const expectedStorage = items.length;

// Database references: ui2_media_objects rows and merchant_media object refs.
const ui2Refs = Number(psql(`SELECT count(*) FROM card_app.ui2_media_objects WHERE bucket = '${BUCKET}';\n`, { tuples: true }).trim());
const ui2Missing = Number(psql(`SELECT count(*) FROM card_app.ui2_media_objects u WHERE u.bucket = '${BUCKET}'
  AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = u.bucket AND o.name = u.object_key
    AND (o.metadata->>'size')::bigint = u.bytes);\n`, { tuples: true }).trim());
const refOut = psql(`SELECT o.ref->>'bucket', o.ref->>'bytes', o.ref->>'contentType', o.ref->>'objectKey'
  FROM card_app.merchant_media m CROSS JOIN LATERAL jsonb_each(m.objects) AS o(k, ref)
  WHERE o.ref->>'bucket' = '${BUCKET}';\n`, { tuples: true });
const merchantRefs = refOut.trim() ? refOut.trim().split('\n').length : 0;
const merchantBad = refOut.trim() ? refOut.trim().split('\n').filter(line => {
  const [bucket, bytes, mime, key] = line.split('|');
  const row = synced.find(entry => entry.item.key === key);
  return bucket !== BUCKET || !row || String(row.item.bytes) !== bytes || row.item.contentType !== mime;
}).length : 0;

console.log('--- verification ---');
console.log(`listed=${items.length} disk_files=${diskKeys.length} missing_or_wrong_size=${missingOnDisk.length} unexpected_disk_files=${extraOnDisk.length}`);
console.log(`storage.objects=${storageRows} expected=${expectedStorage}`);
console.log(`ui2_media_objects refs=${ui2Refs} broken=${ui2Missing}`);
console.log(`merchant_media refs=${merchantRefs} broken=${merchantBad}`);
if (missingOnDisk.length || extraOnDisk.length || storageRows !== expectedStorage || ui2Missing !== 0 || merchantBad !== 0) {
  if (extraOnDisk.length) console.log(`unexpected disk files: ${extraOnDisk.slice(0, 10).join(', ')}`);
  fail('verification failed');
}
console.log(`sync complete: objects=${items.length} bytes=${totalBytes}`);
