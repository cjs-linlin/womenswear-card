// Operator-only orphan media cleanup. Read-only by default (dry-run).
// Never deletes media that is referenced by current content, products,
// publications snapshots, templates or settings; half-orphans (only referenced
// by old publication snapshots) are always skipped.
//
// Usage:
//   node scripts/cleanup-orphan-media.mjs --dry-run
//   node scripts/cleanup-orphan-media.mjs --execute
//
// Uses the same CloudBase environment variables as the production service
// (CARD_CLOUDBASE_* / CLOUDBASE_APIKEY / CARD_CLOUDBASE_STORAGE_BUCKET).
import { parseCloudbasePgConfig } from '../src/server/storage/cloudbase-pg/config.mjs';
import {
  BUSINESS_MEDIA_BUCKET, createCloudbasePgBlobStore, validateBusinessMediaRef,
} from '../src/server/storage/cloudbase-pg/blob-store.mjs';

export const MIN_AGE_MS = 24 * 60 * 60 * 1000;
const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

// Every location that can hold a live media reference. Publication snapshots
// are kept separate so "published only" half-orphans can be reported/skipped.
export const CURRENT_REFERENCE_SQL = `WITH refs AS (
  SELECT profile::text AS txt FROM card_app.merchants
  UNION ALL SELECT contact::text FROM card_app.merchants
  UNION ALL SELECT questionnaire::text FROM card_app.merchants
  UNION ALL SELECT ui_config::text FROM card_app.merchants
  UNION ALL SELECT selection::text FROM card_app.card_templates
  UNION ALL SELECT media_ids::text FROM card_app.catalog_products
  UNION ALL SELECT showcase::text FROM card_app.visitor_card_settings
  UNION ALL SELECT questionnaire::text FROM card_app.visitor_card_settings
  UNION ALL SELECT card::text FROM card_app.shared_cards
  UNION ALL SELECT intent_products::text FROM card_app.card_leads
)
SELECT DISTINCT lower(mt[1]) AS media_id
FROM refs CROSS JOIN LATERAL regexp_matches(txt, '${UUID_PATTERN}', 'g') AS mt
WHERE txt IS NOT NULL`;

export const PUBLICATION_REFERENCE_SQL = `WITH refs AS (
  SELECT snapshot::text AS txt FROM card_app.card_publications
  UNION ALL SELECT private_snapshot::text FROM card_app.card_publications
)
SELECT DISTINCT lower(mt[1]) AS media_id
FROM refs CROSS JOIN LATERAL regexp_matches(txt, '${UUID_PATTERN}', 'g') AS mt
WHERE txt IS NOT NULL`;

export const MEDIA_ROWS_SQL = `SELECT mm.id, mm.merchant_id, mm.kind, mm.bytes, mm.source_id, mm.objects,
  (SELECT min(so.created_at) FROM storage.objects so
    WHERE so.bucket_id = '${BUSINESS_MEDIA_BUCKET}'
      AND so.name IN (mm.objects->'main'->>'objectKey', mm.objects->'poster'->>'objectKey')) AS created_at,
  now() AS db_now
FROM card_app.merchant_media mm
ORDER BY mm.id`;

// Default is dry-run. Deleting requires the explicit --execute flag.
export function parseCleanupArgs(argv = []) {
  if (!Array.isArray(argv)) throw new Error('参数无效。');
  const dryRun = argv.filter(value => value === '--dry-run').length;
  const execute = argv.filter(value => value === '--execute').length;
  const unknown = argv.filter(value => value !== '--dry-run' && value !== '--execute');
  if (unknown.length || dryRun > 1 || execute > 1 || dryRun && execute) {
    throw new Error('用法：node scripts/cleanup-orphan-media.mjs [--dry-run | --execute]');
  }
  return Object.freeze({ mode: execute === 1 ? 'execute' : 'dry-run' });
}

// Minimal exec-pgsql transport. Never logs the Authorization header or SQL
// parameters that could contain operator data.
export function createExecPgsql({ baseUrl, apiKey, fetchImpl = globalThis.fetch } = {}) {
  if (typeof baseUrl !== 'string' || !baseUrl || typeof apiKey !== 'string' || !apiKey || typeof fetchImpl !== 'function') {
    throw new Error('SQL 执行配置无效。');
  }
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/v1/rdb/exec-pgsql`;
  return async function sql(text, parameters = []) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('SQL 不能为空。');
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(parameters.length ? { sql: text, parameters } : { sql: text }),
    });
    if (!response || response.status !== 200) {
      let code = '';
      try {
        const body = await response?.json?.();
        if (body && typeof body.code === 'string') code = ` (${body.code})`;
      } catch { /* Keep the controlled error below. */ }
      throw new Error(`SQL 执行失败：HTTP ${response?.status ?? 'unknown'}${code}`);
    }
    const value = await response.json();
    if (!Array.isArray(value)) throw new Error('SQL 返回格式无效。');
    return value;
  };
}

function toMs(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// Some SQL transports return jsonb columns as strings; accept both shapes.
function toObjects(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function normalizeRefs(rows) {
  const ids = new Set();
  for (const row of rows) {
    if (row && typeof row.media_id === 'string' && row.media_id) ids.add(row.media_id.toLowerCase());
  }
  return ids;
}

// Pure classification: no I/O, no side effects.
export function classifyOrphanMedia({ mediaRows, currentRefs, publicationRefs, dbNowMs, minAgeMs = MIN_AGE_MS }) {
  if (!Array.isArray(mediaRows) || !Number.isFinite(dbNowMs)) throw new Error('分类输入无效。');
  const current = currentRefs instanceof Set ? currentRefs : new Set(currentRefs ?? []);
  const published = publicationRefs instanceof Set ? publicationRefs : new Set(publicationRefs ?? []);
  const cutoff = dbNowMs - minAgeMs;
  const rows = mediaRows.map(row => ({
    mediaId: String(row.id ?? ''), merchantId: String(row.merchant_id ?? ''), kind: String(row.kind ?? ''),
    declaredBytes: Number(row.bytes) || 0, sourceId: typeof row.source_id === 'string' && row.source_id ? row.source_id : null,
    objects: toObjects(row.objects),
    createdAtMs: toMs(row.created_at),
  }));
  const skipped = { current: [], halfOrphan: [], recent: [], missingAge: [], dependency: [], invalid: [] };
  const candidates = [];
  for (const row of rows) {
    if (!/^[\w-]{1,128}$/.test(row.mediaId) || !/^[\w-]{1,128}$/.test(row.merchantId)) { skipped.invalid.push(row); continue; }
    const key = row.mediaId.toLowerCase();
    if (current.has(key)) { skipped.current.push(row); continue; }
    if (published.has(key)) { skipped.halfOrphan.push(row); continue; }
    if (row.createdAtMs === null) { skipped.missingAge.push(row); continue; }
    if (row.createdAtMs > cutoff) { skipped.recent.push(row); continue; }
    candidates.push(row);
  }
  const candidateIds = new Set(candidates.map(row => row.mediaId));
  const kept = rows.filter(row => !candidateIds.has(row.mediaId));
  const keptAsSource = new Set(kept.map(row => row.sourceId).filter(Boolean));
  const eligible = [];
  for (const row of candidates) {
    if (keptAsSource.has(row.mediaId)) { skipped.dependency.push(row); continue; }
    if (!row.objects || !row.objects.main) { skipped.invalid.push(row); continue; }
    let refs;
    try {
      refs = [row.objects.main, ...(row.objects.poster === undefined ? [] : [row.objects.poster])]
        .map(value => validateBusinessMediaRef(value));
    } catch { skipped.invalid.push(row); continue; }
    eligible.push({
      mediaId: row.mediaId, merchantId: row.merchantId, kind: row.kind, declaredBytes: row.declaredBytes,
      sourceId: row.sourceId, createdAtMs: row.createdAtMs,
      objects: refs.map(ref => ({ bucket: ref.bucket, objectKey: ref.objectKey, contentType: ref.contentType, bytes: ref.bytes, sha256: ref.sha256 })),
      physicalBytes: refs.reduce((total, ref) => total + ref.bytes, 0),
    });
  }
  // Derived copies must be removed before the originals they reference.
  eligible.sort((a, b) => Number(Boolean(b.sourceId)) - Number(Boolean(a.sourceId)) || a.mediaId.localeCompare(b.mediaId));
  return {
    eligible,
    skipped,
    totals: {
      mediaRows: eligible.length,
      objects: eligible.reduce((total, entry) => total + entry.objects.length, 0),
      reclaimableBytes: eligible.reduce((total, entry) => total + entry.physicalBytes, 0),
    },
  };
}

function summarizeSkipped(skipped) {
  return Object.fromEntries(Object.entries(skipped).map(([key, rows]) => [key, {
    mediaRows: rows.length,
    declaredBytes: rows.reduce((total, row) => total + (Number(row.declaredBytes ?? row.bytes) || 0), 0),
  }]));
}

function publicEntry(entry) {
  return {
    mediaId: entry.mediaId, merchantId: entry.merchantId, kind: entry.kind, sourceId: entry.sourceId,
    createdAt: entry.createdAtMs === null ? null : new Date(entry.createdAtMs).toISOString(),
    declaredBytes: entry.declaredBytes, physicalBytes: entry.physicalBytes,
    objects: entry.objects.map(ref => ({ bucket: ref.bucket, objectKey: ref.objectKey, contentType: ref.contentType, bytes: ref.bytes })),
  };
}

async function loadSnapshot(sql) {
  const currentRows = await sql(CURRENT_REFERENCE_SQL);
  const publicationRows = await sql(PUBLICATION_REFERENCE_SQL);
  const mediaRows = await sql(MEDIA_ROWS_SQL);
  return { currentRefs: normalizeRefs(currentRows), publicationRefs: normalizeRefs(publicationRows), mediaRows };
}

export async function runOrphanMediaCleanup({
  environment = process.env, argv = [], fetchImpl = globalThis.fetch, blobStore, log = console.log, now = Date.now,
} = {}) {
  const { mode } = parseCleanupArgs(argv);
  const config = parseCloudbasePgConfig(environment);
  const sql = createExecPgsql({ baseUrl: config.baseUrl, apiKey: config.apiKey, fetchImpl });
  const { currentRefs, publicationRefs, mediaRows } = await loadSnapshot(sql);
  const dbNowMs = toMs(mediaRows.find(row => typeof row.db_now === 'string')?.db_now) ?? now();
  const classified = classifyOrphanMedia({ mediaRows, currentRefs, publicationRefs, dbNowMs });

  if (mode === 'dry-run') {
    const report = {
      mode: 'dry-run', databaseTime: new Date(dbNowMs).toISOString(), minAgeHours: MIN_AGE_MS / 3_600_000,
      mediaRows: mediaRows.length, orphanMediaRows: classified.totals.mediaRows, orphanObjects: classified.totals.objects,
      reclaimableBytes: classified.totals.reclaimableBytes, skipped: summarizeSkipped(classified.skipped),
      orphans: classified.eligible.map(publicEntry),
    };
    log(JSON.stringify(report, null, 2));
    return report;
  }

  // Re-read references right before deleting so anything newly referenced in
  // the meantime is dropped from the plan instead of deleted.
  const recheck = await loadSnapshot(sql);
  const recheckCurrent = recheck.currentRefs;
  const recheckPublished = recheck.publicationRefs;
  const stillEligible = classified.eligible.filter(entry => !recheckCurrent.has(entry.mediaId.toLowerCase())
    && !recheckPublished.has(entry.mediaId.toLowerCase()));
  const becameReferenced = classified.eligible.filter(entry => !stillEligible.includes(entry));
  const store = blobStore ?? createCloudbasePgBlobStore({ environment, fetchImpl });
  const removed = { mediaRows: 0, objects: 0, bytes: 0 };
  const failures = [];
  log(JSON.stringify({ action: 'start', mode: 'execute', plannedMediaRows: stillEligible.length,
    plannedObjects: stillEligible.reduce((total, entry) => total + entry.objects.length, 0),
    plannedBytes: stillEligible.reduce((total, entry) => total + entry.physicalBytes, 0),
    skippedBecameReferenced: becameReferenced.length }));
  for (const entry of stillEligible) {
    let rowDeleted = false;
    try {
      const [row] = await sql(
        entry.sourceId === null
          ? 'DELETE FROM card_app.merchant_media WHERE id = $1 AND merchant_id = $2 RETURNING id'
          : 'DELETE FROM card_app.merchant_media WHERE id = $1 AND merchant_id = $2 AND source_id = $3 RETURNING id',
        entry.sourceId === null ? [entry.mediaId, entry.merchantId] : [entry.mediaId, entry.merchantId, entry.sourceId],
      );
      rowDeleted = row?.id === entry.mediaId;
    } catch (error) {
      failures.push({ mediaId: entry.mediaId, objectKey: null, stage: 'delete-row', message: error?.message ?? 'unknown' });
      log(JSON.stringify({ action: 'failed', mediaId: entry.mediaId, stage: 'delete-row' }));
      continue;
    }
    if (!rowDeleted) {
      log(JSON.stringify({ action: 'skip', mediaId: entry.mediaId, reason: 'row_not_deleted' }));
      continue;
    }
    removed.mediaRows += 1;
    for (const entryRef of entry.objects) {
      let objectDeleted = false;
      try {
        await store.remove(entryRef);
        objectDeleted = true;
        removed.objects += 1;
        removed.bytes += entryRef.bytes;
      } catch (error) {
        failures.push({ mediaId: entry.mediaId, objectKey: entryRef.objectKey, stage: 'remove-object', message: error?.message ?? 'unknown' });
      }
      if (objectDeleted) {
        try {
          await sql('DELETE FROM card_app.ui2_media_objects WHERE bucket = $1 AND object_key = $2 RETURNING object_key',
            [entryRef.bucket, entryRef.objectKey]);
        } catch (error) {
          failures.push({ mediaId: entry.mediaId, objectKey: entryRef.objectKey, stage: 'delete-inventory', message: error?.message ?? 'unknown' });
        }
      }
      log(JSON.stringify({ action: 'cleanup', mediaId: entry.mediaId, merchantId: entry.merchantId, kind: entry.kind,
        objectKey: entryRef.objectKey, bytes: entryRef.bytes, objectDeleted }));
    }
  }
  const report = {
    mode: 'execute', databaseTime: new Date(dbNowMs).toISOString(), mediaRows: mediaRows.length,
    planned: { mediaRows: stillEligible.length, objects: stillEligible.reduce((total, entry) => total + entry.objects.length, 0),
      bytes: stillEligible.reduce((total, entry) => total + entry.physicalBytes, 0) },
    skippedBecameReferenced: becameReferenced.length, removed, failed: failures.length, failures,
    skipped: summarizeSkipped(classified.skipped),
  };
  log(JSON.stringify({ action: 'summary', ...report }));
  return report;
}

if (import.meta.main) {
  try {
    const report = await runOrphanMediaCleanup({ environment: process.env, argv: process.argv.slice(2) });
    if (report.failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`孤儿媒体清理未完成：${error?.message ?? '未知错误'}`);
    process.exitCode = 1;
  }
}
