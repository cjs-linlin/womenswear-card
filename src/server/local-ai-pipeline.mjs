import { randomUUID } from 'node:crypto';
import { createContentRules } from './storage/domain/content.mjs';
import { validateUi2MediaUpload } from './storage/cloudbase-pg/ui2-media-policy.mjs';
import {
  aiQuotaDate, aiQuotaSummary, aiQuotaNotEnabled, aiQuotaExhausted,
  aiJobConflict, aiReservationNotFound,
} from './storage/domain/mobile-ai.mjs';
import {
  AI_PIPELINE_QUEUE_LIMIT, AI_PIPELINE_MERCHANT_CONCURRENCY_LIMIT, AI_PIPELINE_STATUSES, AI_PIPELINE_TERMINAL_STATUSES,
  AI_PIPELINE_ID_PATTERN, AI_PIPELINE_MODEL_PATTERN, AI_PIPELINE_POSE_PATTERN, AI_PIPELINE_WORKER_PATTERN,
  AI_PIPELINE_JOB_PATTERN, AI_PIPELINE_UUID_PATTERN,
  aiPipelineNotFound, aiPipelineConflict, aiPipelineQueueFull,
} from './storage/domain/mobile-ai-pipeline.mjs';
import { MerchantStoreError } from './storage/errors.mjs';

const AI_PIPELINE_TABLE_SQL = `CREATE TABLE merchant_ai_pipelines (
  id TEXT PRIMARY KEY NOT NULL,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  source_video_media_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','extracting','flat_running','copy_running','model_running','pending_confirm','partial_failed','failed')),
  model_id TEXT NOT NULL,
  scene_id TEXT NOT NULL,
  pose_id TEXT,
  keyframe_media_ids TEXT NOT NULL DEFAULT '[]',
  draft_product_id TEXT,
  flat_reservation_id TEXT NOT NULL,
  model_reservation_id TEXT NOT NULL,
  flat_studio_job_id TEXT,
  model_studio_job_id TEXT,
  flat_media_id TEXT,
  model_media_id TEXT,
  generated_name TEXT,
  generated_description TEXT,
  generated_tags TEXT NOT NULL DEFAULT '[]',
  category_id TEXT,
  category_confidence REAL CHECK (category_confidence IS NULL OR (category_confidence BETWEEN 0 AND 1)),
  failed_step TEXT CHECK (failed_step IS NULL OR failed_step IN ('extract','flat','model')),
  error_code TEXT,
  error_message TEXT,
  active_op TEXT CHECK (active_op IS NULL OR active_op IN ('flat','model')),
  active_op_status TEXT CHECK (active_op_status IS NULL OR active_op_status IN ('running','failed')),
  active_reservation_id TEXT,
  active_studio_job_id TEXT,
  active_model_id TEXT,
  active_scene_id TEXT,
  active_pose_id TEXT,
  active_error TEXT,
  confirmed_at INTEGER,
  lease_owner TEXT,
  lease_expires_at INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((active_op IS NULL AND active_op_status IS NULL) OR (active_op IS NOT NULL AND active_op_status IS NOT NULL)),
  CHECK ((lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL))
)`;
const AI_PIPELINE_INDEX_SQL = [
  'CREATE INDEX IF NOT EXISTS merchant_ai_pipelines_merchant ON merchant_ai_pipelines(merchant_id, created_at DESC, id DESC)',
  'CREATE INDEX IF NOT EXISTS merchant_ai_pipelines_status ON merchant_ai_pipelines(status, created_at, id)',
  'CREATE INDEX IF NOT EXISTS merchant_ai_pipelines_lease ON merchant_ai_pipelines(lease_expires_at) WHERE lease_owner IS NOT NULL',
];

export function initializeLocalAiPipeline(database) {
  database.exec(AI_PIPELINE_TABLE_SQL.replace(
    'CREATE TABLE merchant_ai_pipelines', 'CREATE TABLE IF NOT EXISTS merchant_ai_pipelines',
  ));
  const columns = database.prepare('PRAGMA table_info(merchant_ai_pipelines)').all();
  const source = columns.find(column => column.name === 'source_video_media_id');
  if (source?.notnull === 1) {
    const names = columns.map(column => `"${String(column.name).replaceAll('"', '""')}"`).join(', ');
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec(AI_PIPELINE_TABLE_SQL.replace(
        'CREATE TABLE merchant_ai_pipelines', 'CREATE TABLE merchant_ai_pipelines_image_source',
      ));
      database.exec(`INSERT INTO merchant_ai_pipelines_image_source (${names}) SELECT ${names} FROM merchant_ai_pipelines`);
      database.exec('DROP TABLE merchant_ai_pipelines');
      database.exec('ALTER TABLE merchant_ai_pipelines_image_source RENAME TO merchant_ai_pipelines');
      for (const sql of AI_PIPELINE_INDEX_SQL) database.exec(sql);
      database.exec('COMMIT');
    } catch (error) {
      try { database.exec('ROLLBACK'); } catch { /* preserve the original migration error */ }
      throw error;
    }
  }
  const currentColumns = new Set(database.prepare('PRAGMA table_info(merchant_ai_pipelines)').all().map(column => column.name));
  if (!currentColumns.has('pose_id')) database.exec('ALTER TABLE merchant_ai_pipelines ADD COLUMN pose_id TEXT');
  if (!currentColumns.has('active_pose_id')) database.exec('ALTER TABLE merchant_ai_pipelines ADD COLUMN active_pose_id TEXT');
  for (const sql of AI_PIPELINE_INDEX_SQL) database.exec(sql);
}

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const invalid = () => new MerchantStoreError('invalid_mobile_input', 400, '请检查填写内容。');
const mediaNotFound = () => new MerchantStoreError('media_not_found', 404, '媒体文件不存在。');
const iso = ms => new Date(Number(ms)).toISOString();
const rules = createContentRules();

function shape(value, required, optional = []) {
  if (!plain(value)
    || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))
    || required.some(key => !Object.hasOwn(value, key))) throw invalid();
}

function resourceId(value) {
  if (typeof value !== 'string' || !AI_PIPELINE_ID_PATTERN.test(value)) throw aiPipelineNotFound();
  return value;
}

function textValue(value, maximum, required = false) {
  if (value === null) {
    if (required) throw invalid();
    return null;
  }
  if (typeof value !== 'string') throw invalid();
  const trimmed = value.trim();
  if (trimmed !== value || (required && !trimmed) || value.length > maximum) throw invalid();
  return value;
}

function modelValue(value) {
  if (typeof value !== 'string' || !AI_PIPELINE_MODEL_PATTERN.test(value)) throw invalid();
  return value;
}

function poseValue(value) {
  if (typeof value !== 'string' || !AI_PIPELINE_POSE_PATTERN.test(value)) throw invalid();
  return value;
}

function workerValue(value) {
  if (typeof value !== 'string' || !AI_PIPELINE_WORKER_PATTERN.test(value)) throw invalid();
  return value;
}

function leaseValue(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1000 || value > 600000) throw invalid();
  return value;
}

function jobValue(value) {
  if (typeof value !== 'string' || !AI_PIPELINE_JOB_PATTERN.test(value)) throw invalid();
  return value;
}

function nullableString(value, maximum, required = false) {
  if (value === null) return null;
  return textValue(value, maximum, required);
}

function nullableId(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || !AI_PIPELINE_ID_PATTERN.test(value)) throw invalid();
  return value;
}

function tagsValue(value) {
  if (!Array.isArray(value) || value.length > 10) throw invalid();
  for (const tag of value) {
    if (typeof tag !== 'string' || !tag || tag.length > 30 || tag.trim() !== tag) throw invalid();
  }
  return value;
}

export function localAiPipeline(database, {
  store, transaction, now = Date.now, withSession, aiQuotaFor,
}) {
  const getPipeline = id => database.prepare('SELECT * FROM merchant_ai_pipelines WHERE id=?').get(id);
  const getMerchantPipeline = (merchantId, id) => database.prepare(
    'SELECT * FROM merchant_ai_pipelines WHERE merchant_id=? AND id=?').get(merchantId, id);
  const getReservation = (merchantId, reservationId) => database.prepare(
    'SELECT * FROM merchant_ai_flat_jobs WHERE reservation_id=? AND merchant_id=?').get(reservationId, merchantId);

  function productFor(row) {
    if (!row.draft_product_id) return null;
    try { return store.getProduct(row.merchant_id, row.draft_product_id); }
    catch (error) { if (error.code === 'product_not_found') return null; throw error; }
  }

  function publicView(row) {
    const product = productFor(row);
    const awaitingConfirm = ['pending_confirm', 'partial_failed'].includes(row.status)
      && row.confirmed_at == null && product !== null && product.archived === true;
    return {
      id: row.id,
      merchantId: row.merchant_id,
      status: row.status,
      sourceVideoMediaId: row.source_video_media_id,
      keyframeMediaIds: JSON.parse(row.keyframe_media_ids),
      draftProductId: row.draft_product_id ?? null,
      modelId: row.model_id,
      sceneId: row.scene_id,
      poseId: row.pose_id ?? null,
      flatMediaId: row.flat_media_id ?? null,
      modelMediaId: row.model_media_id ?? null,
      generatedName: row.generated_name ?? null,
      generatedDescription: row.generated_description ?? null,
      generatedTags: JSON.parse(row.generated_tags),
      categoryId: row.category_id ?? null,
      categoryConfidence: row.category_confidence ?? null,
      failedStep: row.failed_step ?? null,
      errorCode: row.error_code ?? null,
      errorMessage: row.error_message ?? null,
      activeOp: row.active_op ?? null,
      activeOpStatus: row.active_op_status ?? null,
      activeModelId: row.active_model_id ?? null,
      activeSceneId: row.active_scene_id ?? null,
      activePoseId: row.active_pose_id ?? null,
      activeError: row.active_error ?? null,
      awaitingConfirm,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
      finishedAt: row.finished_at == null ? null : iso(row.finished_at),
      product,
    };
  }

  function internalView(row) {
    return {
      ...publicView(row),
      flatReservationId: row.flat_reservation_id,
      modelReservationId: row.model_reservation_id,
      flatStudioJobId: row.flat_studio_job_id ?? null,
      modelStudioJobId: row.model_studio_job_id ?? null,
      activeReservationId: row.active_reservation_id ?? null,
      activeStudioJobId: row.active_studio_job_id ?? null,
      leaseOwner: row.lease_owner ?? null,
      leaseExpiresAt: row.lease_expires_at == null ? null : iso(row.lease_expires_at),
      attemptCount: Number(row.attempt_count),
    };
  }

  function summaryFromDb(merchantId, timeMs) {
    const merchant = database.prepare('SELECT ai_flat_daily_limit AS dailyLimit FROM merchants WHERE id=?').get(merchantId);
    const dailyLimit = Number(merchant?.dailyLimit ?? 0);
    const quotaDate = aiQuotaDate(timeMs);
    const usedToday = Number(database.prepare(
      `SELECT count(*) AS total FROM merchant_ai_flat_jobs WHERE merchant_id=? AND quota_date=? AND state='reserved'`,
    ).get(merchantId, quotaDate).total);
    return aiQuotaSummary(dailyLimit, usedToday);
  }

  function reserveQuota(merchantId, count, at) {
    const summary = aiQuotaFor(merchantId, at).summary;
    if (!summary.enabled) throw aiQuotaNotEnabled();
    if (summary.remainingToday < count) throw aiQuotaExhausted();
    const quotaDate = aiQuotaDate(at);
    const insert = database.prepare(`INSERT INTO merchant_ai_flat_jobs(reservation_id,merchant_id,quota_date,studio_job_id,state,created_at,updated_at)
      VALUES(?,?,?,NULL,'reserved',?,?)`);
    const ids = [];
    for (let index = 0; index < count; index += 1) {
      const id = randomUUID();
      insert.run(id, merchantId, quotaDate, at, at);
      ids.push(id);
    }
    return ids;
  }

  function synchronizeConfirmations(merchantId, at) {
    database.prepare(`UPDATE merchant_ai_pipelines SET confirmed_at=?
      WHERE merchant_id=? AND confirmed_at IS NULL AND draft_product_id IS NOT NULL
        AND EXISTS(SELECT 1 FROM catalog_products c WHERE c.merchant_id=? AND c.id=merchant_ai_pipelines.draft_product_id
          AND c.deleted_at IS NULL AND c.archived=0)`).run(at, merchantId, merchantId);
  }

  function requireLease(row, workerId, at) {
    if (!row || row.lease_owner !== workerId || row.lease_expires_at == null || row.lease_expires_at <= at) {
      throw aiPipelineConflict();
    }
  }

  function isImageMedia(merchantId, mediaId) {
    return Boolean(database.prepare("SELECT 1 FROM merchant_media WHERE merchant_id=? AND id=? AND kind='image'").get(merchantId, mediaId));
  }

  const methods = {
    mobileCreateAiPipeline(token, input) {
      if (!plain(input) || Object.keys(input).some(key => !['sourceVideoMediaId', 'imageMediaIds', 'modelId', 'sceneId'].includes(key))) {
        throw invalid();
      }
      const hasVideo = Object.hasOwn(input, 'sourceVideoMediaId');
      const hasImages = Object.hasOwn(input, 'imageMediaIds');
      if (hasVideo === hasImages) throw invalid();
      const modelId = modelValue(input.modelId);
      const sceneId = Object.hasOwn(input, 'sceneId') ? modelValue(input.sceneId) : 'studio';
      let sourceVideoMediaId = null;
      let imageMediaIds = [];
      if (hasVideo) {
        if (typeof input.sourceVideoMediaId !== 'string' || !AI_PIPELINE_ID_PATTERN.test(input.sourceVideoMediaId)) throw invalid();
        sourceVideoMediaId = input.sourceVideoMediaId;
      } else {
        if (!Array.isArray(input.imageMediaIds) || input.imageMediaIds.length < 1 || input.imageMediaIds.length > 3) throw invalid();
        for (const id of input.imageMediaIds) {
          if (typeof id !== 'string' || !AI_PIPELINE_ID_PATTERN.test(id) || imageMediaIds.includes(id)) throw invalid();
          imageMediaIds.push(id);
        }
      }
      return withSession(token, merchantId => {
        const at = now();
        if (hasVideo) {
          if (!database.prepare("SELECT 1 FROM merchant_media WHERE merchant_id=? AND id=? AND kind='video'")
            .get(merchantId, sourceVideoMediaId)) throw invalid();
        } else {
          for (const mediaId of imageMediaIds) {
            if (!isImageMedia(merchantId, mediaId)) throw invalid();
          }
        }
        const quota = aiQuotaFor(merchantId, at).summary;
        if (!quota.enabled) throw aiQuotaNotEnabled();
        if (quota.remainingToday < 2) throw aiQuotaExhausted();
        const queued = Number(database.prepare(
          "SELECT count(*) AS total FROM merchant_ai_pipelines WHERE merchant_id=? AND status='queued'",
        ).get(merchantId).total);
        if (queued >= AI_PIPELINE_QUEUE_LIMIT) throw aiPipelineQueueFull();
        const [flatReservationId, modelReservationId] = reserveQuota(merchantId, 2, at);
        const id = randomUUID();
        database.prepare(`INSERT INTO merchant_ai_pipelines(id,merchant_id,source_video_media_id,status,model_id,scene_id,
          keyframe_media_ids,flat_reservation_id,model_reservation_id,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, merchantId, sourceVideoMediaId, hasImages ? 'flat_running' : 'queued', modelId, sceneId,
            JSON.stringify(imageMediaIds), flatReservationId, modelReservationId, at, at);
        return { pipeline: publicView(getPipeline(id)), quota: summaryFromDb(merchantId, at) };
      });
    },

    mobileListAiPipelines(token) {
      return withSession(token, merchantId => {
        const at = now();
        synchronizeConfirmations(merchantId, at);
        const rows = database.prepare(`SELECT * FROM merchant_ai_pipelines WHERE merchant_id=?
          ORDER BY created_at DESC, id DESC LIMIT 100`).all(merchantId);
        return { items: rows.map(publicView), quota: summaryFromDb(merchantId, at) };
      });
    },

    mobileGetAiPipeline(token, pipelineId) {
      resourceId(pipelineId);
      return withSession(token, merchantId => {
        const at = now();
        synchronizeConfirmations(merchantId, at);
        const row = getMerchantPipeline(merchantId, pipelineId);
        if (!row) throw aiPipelineNotFound();
        return { pipeline: publicView(row), quota: summaryFromDb(merchantId, at) };
      });
    },

    mobileRedrawAiPipeline(token, pipelineId, input) {
      resourceId(pipelineId);
      shape(input, ['op'], ['modelId', 'sceneId']);
      if (!['flat', 'model'].includes(input.op)) throw invalid();
      if (Object.hasOwn(input, 'modelId')) modelValue(input.modelId);
      if (Object.hasOwn(input, 'sceneId')) modelValue(input.sceneId);
      return withSession(token, merchantId => {
        const at = now();
        synchronizeConfirmations(merchantId, at);
        const row = getMerchantPipeline(merchantId, pipelineId);
        if (!row) throw aiPipelineNotFound();
        if (row.confirmed_at != null || row.active_op_status === 'running'
          || !['pending_confirm', 'partial_failed'].includes(row.status) || !row.draft_product_id) throw aiPipelineConflict();
        const product = database.prepare(
          `SELECT 1 FROM catalog_products WHERE merchant_id=? AND id=? AND deleted_at IS NULL AND archived=1`,
        ).get(merchantId, row.draft_product_id);
        if (!product) throw aiPipelineConflict();
        let modelId = null; let sceneId = null;
        if (input.op === 'flat') {
          if (Object.hasOwn(input, 'modelId') || Object.hasOwn(input, 'sceneId')) throw invalid();
          if (JSON.parse(row.keyframe_media_ids).length === 0) throw aiPipelineConflict();
        } else {
          if (!row.flat_media_id || !isImageMedia(merchantId, row.flat_media_id)) throw aiPipelineConflict();
          modelId = input.modelId ?? row.model_id;
          sceneId = input.sceneId ?? 'studio';
        }
        const [activeReservationId] = reserveQuota(merchantId, 1, at);
        database.prepare(`UPDATE merchant_ai_pipelines SET active_op=?, active_op_status='running',
          active_reservation_id=?, active_studio_job_id=NULL, active_model_id=?, active_scene_id=?,
          active_pose_id=NULL, active_error=NULL, finished_at=NULL, updated_at=? WHERE id=?`)
          .run(input.op, activeReservationId, modelId, sceneId, at, row.id);
        return { pipeline: publicView(getPipeline(row.id)), quota: summaryFromDb(merchantId, at) };
      });
    },

    mobileRetryAiPipeline(token, pipelineId) {
      resourceId(pipelineId);
      return withSession(token, merchantId => {
        const at = now();
        const row = getMerchantPipeline(merchantId, pipelineId);
        if (!row) throw aiPipelineNotFound();
        if (row.status !== 'failed' || row.active_op_status === 'running') throw aiPipelineConflict();
        const keyframes = JSON.parse(row.keyframe_media_ids);
        const sourceVideo = database.prepare(
          "SELECT 1 FROM merchant_media WHERE merchant_id=? AND id=? AND kind='video'",
        ).get(merchantId, row.source_video_media_id);
        if (keyframes.length === 0 && !sourceVideo) throw aiPipelineConflict();
        const [flatReservationId, modelReservationId] = reserveQuota(merchantId, 2, at);
        database.prepare(`UPDATE merchant_ai_pipelines SET status='queued', flat_reservation_id=?, model_reservation_id=?,
          flat_studio_job_id=NULL, model_studio_job_id=NULL, flat_media_id=NULL, model_media_id=NULL,
          generated_name=NULL, generated_description=NULL, generated_tags='[]', category_id=NULL,
          category_confidence=NULL, failed_step=NULL, error_code=NULL, error_message=NULL,
          active_op=NULL, active_op_status=NULL, active_reservation_id=NULL, active_studio_job_id=NULL,
          active_model_id=NULL, active_scene_id=NULL, active_pose_id=NULL, active_error=NULL, confirmed_at=NULL,
          finished_at=NULL, updated_at=? WHERE id=?`)
          .run(flatReservationId, modelReservationId, at, row.id);
        return { pipeline: publicView(getPipeline(row.id)), quota: summaryFromDb(merchantId, at) };
      });
    },

    aiPipelineClaimNext(workerId, leaseMs) {
      workerValue(workerId); leaseValue(leaseMs);
      return transaction(() => {
        const at = now();
        database.prepare('UPDATE merchant_ai_pipelines SET lease_owner=NULL, lease_expires_at=NULL WHERE lease_owner IS NOT NULL AND lease_expires_at<=?').run(at);
        const maxConcurrent = AI_PIPELINE_MERCHANT_CONCURRENCY_LIMIT;
        let row = database.prepare(`SELECT p.* FROM merchant_ai_pipelines p
          WHERE p.lease_owner IS NULL
            AND (SELECT count(*) FROM merchant_ai_pipelines l
              WHERE l.merchant_id=p.merchant_id AND l.lease_owner IS NOT NULL) < ?
            AND (p.status IN ('extracting','flat_running','copy_running','model_running') OR p.active_op_status='running')
          ORDER BY p.updated_at ASC, p.id ASC LIMIT 1`).get(maxConcurrent);
        if (!row) row = database.prepare(`SELECT p.* FROM merchant_ai_pipelines p
          WHERE p.lease_owner IS NULL
            AND (SELECT count(*) FROM merchant_ai_pipelines l
              WHERE l.merchant_id=p.merchant_id AND l.lease_owner IS NOT NULL) < ?
            AND p.status='queued'
          ORDER BY p.created_at ASC, p.id ASC LIMIT 1`).get(maxConcurrent);
        if (!row) return { claimed: false, pipeline: null };
        database.prepare('UPDATE merchant_ai_pipelines SET lease_owner=?, lease_expires_at=?, attempt_count=attempt_count+1 WHERE id=?')
          .run(workerId, at + leaseMs, row.id);
        return { claimed: true, pipeline: internalView(getPipeline(row.id)) };
      });
    },

    aiPipelineHeartbeat(pipelineId, workerId, leaseMs) {
      resourceId(pipelineId); workerValue(workerId); leaseValue(leaseMs);
      return transaction(() => {
        const at = now();
        const row = getPipeline(pipelineId);
        if (!row || row.lease_owner !== workerId || row.lease_expires_at == null || row.lease_expires_at <= at) {
          return { alive: false, leaseExpiresAt: null };
        }
        const expires = at + leaseMs;
        database.prepare('UPDATE merchant_ai_pipelines SET lease_expires_at=? WHERE id=?').run(expires, pipelineId);
        return { alive: true, leaseExpiresAt: iso(expires) };
      });
    },

    aiPipelineUpdate(pipelineId, workerId, patch) {
      resourceId(pipelineId); workerValue(workerId);
      if (!plain(patch) || Object.keys(patch).some(key => ![
        'status', 'keyframeMediaIds', 'flatMediaId', 'modelMediaId', 'generatedName', 'generatedDescription',
        'generatedTags', 'categoryId', 'categoryConfidence', 'failedStep', 'errorCode', 'errorMessage',
        'modelId', 'sceneId', 'poseId', 'activeOp', 'activeOpStatus', 'activeReservationId', 'activeStudioJobId',
        'activeModelId', 'activeSceneId', 'activePoseId', 'activeError',
      ].includes(key))) throw invalid();
      return transaction(() => {
        const at = now();
        const row = getPipeline(pipelineId);
        requireLease(row, workerId, at);
        const assignments = [];
        const values = [];
        const set = (column, value) => { assignments.push(`${column}=?`); values.push(value); };
        if (Object.hasOwn(patch, 'status')) {
          if (typeof patch.status !== 'string' || !AI_PIPELINE_STATUSES.includes(patch.status)) throw invalid();
          set('status', patch.status);
        }
        if (Object.hasOwn(patch, 'keyframeMediaIds')) {
          const ids = patch.keyframeMediaIds;
          if (!Array.isArray(ids) || ids.length > 5) throw invalid();
          for (const id of ids) {
            if (typeof id !== 'string' || !AI_PIPELINE_ID_PATTERN.test(id) || !isImageMedia(row.merchant_id, id)) throw invalid();
          }
          set('keyframe_media_ids', JSON.stringify(ids));
        }
        if (Object.hasOwn(patch, 'flatMediaId')) {
          const value = nullableId(patch.flatMediaId);
          if (value !== null && !isImageMedia(row.merchant_id, value)) throw invalid();
          set('flat_media_id', value);
        }
        if (Object.hasOwn(patch, 'modelMediaId')) {
          const value = nullableId(patch.modelMediaId);
          if (value !== null && !isImageMedia(row.merchant_id, value)) throw invalid();
          set('model_media_id', value);
        }
        if (Object.hasOwn(patch, 'generatedName')) set('generated_name', nullableString(patch.generatedName, 100, true));
        if (Object.hasOwn(patch, 'generatedDescription')) set('generated_description', nullableString(patch.generatedDescription, 1000));
        if (Object.hasOwn(patch, 'generatedTags')) set('generated_tags', JSON.stringify(tagsValue(patch.generatedTags)));
        if (Object.hasOwn(patch, 'categoryId')) set('category_id', nullableId(patch.categoryId));
        if (Object.hasOwn(patch, 'categoryConfidence')) {
          const value = patch.categoryConfidence;
          if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)) throw invalid();
          set('category_confidence', value);
        }
        if (Object.hasOwn(patch, 'failedStep')) {
          if (patch.failedStep !== null && !['extract', 'flat', 'model'].includes(patch.failedStep)) throw invalid();
          set('failed_step', patch.failedStep);
        }
        if (Object.hasOwn(patch, 'errorCode')) set('error_code', nullableString(patch.errorCode, 100));
        if (Object.hasOwn(patch, 'errorMessage')) set('error_message', nullableString(patch.errorMessage, 500));
        if (Object.hasOwn(patch, 'modelId')) set('model_id', modelValue(patch.modelId));
        if (Object.hasOwn(patch, 'sceneId')) set('scene_id', modelValue(patch.sceneId));
        if (Object.hasOwn(patch, 'poseId')) set('pose_id', patch.poseId === null ? null : poseValue(patch.poseId));
        if (Object.hasOwn(patch, 'activeOp')) {
          if (patch.activeOp !== null && !['flat', 'model'].includes(patch.activeOp)) throw invalid();
          set('active_op', patch.activeOp);
        }
        if (Object.hasOwn(patch, 'activeOpStatus')) {
          if (patch.activeOpStatus !== null && !['running', 'failed'].includes(patch.activeOpStatus)) throw invalid();
          set('active_op_status', patch.activeOpStatus);
        }
        if (Object.hasOwn(patch, 'activeReservationId')) {
          const value = patch.activeReservationId;
          if (value !== null && (typeof value !== 'string' || !AI_PIPELINE_UUID_PATTERN.test(value))) throw invalid();
          set('active_reservation_id', value);
        }
        if (Object.hasOwn(patch, 'activeStudioJobId')) {
          const value = patch.activeStudioJobId;
          if (value !== null && (typeof value !== 'string' || !AI_PIPELINE_JOB_PATTERN.test(value))) throw invalid();
          set('active_studio_job_id', value);
        }
        if (Object.hasOwn(patch, 'activeModelId')) {
          set('active_model_id', patch.activeModelId === null ? null : modelValue(patch.activeModelId));
        }
        if (Object.hasOwn(patch, 'activeSceneId')) {
          set('active_scene_id', patch.activeSceneId === null ? null : modelValue(patch.activeSceneId));
        }
        if (Object.hasOwn(patch, 'activePoseId')) {
          set('active_pose_id', patch.activePoseId === null ? null : poseValue(patch.activePoseId));
        }
        if (Object.hasOwn(patch, 'activeError')) set('active_error', nullableString(patch.activeError, 500));
        assignments.push('updated_at=?'); values.push(at);
        database.prepare(`UPDATE merchant_ai_pipelines SET ${assignments.join(',')} WHERE id=?`).run(...values, pipelineId);
        const updated = getPipeline(pipelineId);
        const finishedAt = AI_PIPELINE_TERMINAL_STATUSES.includes(updated.status) && updated.active_op_status !== 'running' ? at : null;
        database.prepare('UPDATE merchant_ai_pipelines SET finished_at=? WHERE id=?').run(finishedAt, pipelineId);
        return { pipeline: internalView(getPipeline(pipelineId)) };
      });
    },

    aiPipelineReleaseLease(pipelineId, workerId) {
      resourceId(pipelineId); workerValue(workerId);
      return transaction(() => {
        const at = now();
        const row = getPipeline(pipelineId);
        if (!row) throw aiPipelineNotFound();
        let released = false;
        if (row.lease_owner === workerId && row.lease_expires_at != null && row.lease_expires_at > at) {
          database.prepare('UPDATE merchant_ai_pipelines SET lease_owner=NULL, lease_expires_at=NULL WHERE id=?').run(pipelineId);
          released = true;
        }
        return { released, pipeline: internalView(getPipeline(pipelineId)) };
      });
    },

    aiPipelineAttachJob(pipelineId, workerId, step, jobId) {
      resourceId(pipelineId); workerValue(workerId);
      if (!['flat', 'model', 'active'].includes(step)) throw invalid();
      jobValue(jobId);
      return transaction(() => {
        const at = now();
        const row = getPipeline(pipelineId);
        requireLease(row, workerId, at);
        const reservationId = step === 'flat' ? row.flat_reservation_id
          : step === 'model' ? row.model_reservation_id : row.active_reservation_id;
        if (!reservationId) throw aiPipelineConflict();
        const other = database.prepare(
          'SELECT reservation_id FROM merchant_ai_flat_jobs WHERE merchant_id=? AND studio_job_id=? AND reservation_id<>?',
        ).get(row.merchant_id, jobId, reservationId);
        if (other) throw aiJobConflict();
        const reservation = getReservation(row.merchant_id, reservationId);
        if (!reservation) throw aiReservationNotFound();
        if (reservation.state !== 'reserved' || (reservation.studio_job_id && reservation.studio_job_id !== jobId)) {
          throw aiJobConflict();
        }
        const column = step === 'flat' ? 'flat_studio_job_id' : step === 'model' ? 'model_studio_job_id' : 'active_studio_job_id';
        if (row[column] && row[column] !== jobId) throw aiJobConflict();
        let changed = false;
        if (!reservation.studio_job_id) {
          database.prepare('UPDATE merchant_ai_flat_jobs SET studio_job_id=?, updated_at=? WHERE reservation_id=? AND merchant_id=?')
            .run(jobId, at, reservationId, row.merchant_id);
          changed = true;
        }
        if (row[column] !== jobId) {
          database.prepare(`UPDATE merchant_ai_pipelines SET ${column}=?, updated_at=? WHERE id=?`).run(jobId, at, pipelineId);
          changed = true;
        }
        if (changed) database.prepare('UPDATE merchant_ai_pipelines SET updated_at=? WHERE id=?').run(at, pipelineId);
        return { pipeline: internalView(getPipeline(pipelineId)) };
      });
    },

    aiPipelineRefundReservation(pipelineId, workerId, step, reason = null) {
      resourceId(pipelineId); workerValue(workerId);
      if (!['flat', 'model', 'active'].includes(step)) throw invalid();
      const normalizedReason = reason === null || reason === undefined ? null : textValue(reason, 200);
      return transaction(() => {
        const at = now();
        const row = getPipeline(pipelineId);
        requireLease(row, workerId, at);
        const reservationId = step === 'flat' ? row.flat_reservation_id
          : step === 'model' ? row.model_reservation_id : row.active_reservation_id;
        if (!reservationId) throw aiPipelineConflict();
        const result = database.prepare(
          `UPDATE merchant_ai_flat_jobs SET state='refunded', updated_at=? WHERE reservation_id=? AND merchant_id=? AND state='reserved'`,
        ).run(at, reservationId, row.merchant_id);
        const refunded = Number(result.changes) > 0;
        if (step === 'active') {
          database.prepare(`UPDATE merchant_ai_pipelines SET active_reservation_id=NULL, active_studio_job_id=NULL,
            active_op_status='failed', active_error=?, finished_at=?, updated_at=? WHERE id=?`)
            .run(normalizedReason ?? '图片生成失败，已退还 1 次额度。', at, at, pipelineId);
        } else {
          database.prepare('UPDATE merchant_ai_pipelines SET updated_at=? WHERE id=?').run(at, pipelineId);
        }
        return {
          refunded,
          quota: summaryFromDb(row.merchant_id, at),
          pipeline: internalView(getPipeline(pipelineId)),
        };
      });
    },

    aiPipelineCreateDraftProduct(pipelineId, workerId, options = {}) {
      resourceId(pipelineId); workerValue(workerId);
      shape(options, [], ['name', 'description', 'mediaIds']);
      return transaction(() => {
        const at = now();
        const row = getPipeline(pipelineId);
        requireLease(row, workerId, at);
        if (row.draft_product_id) return { pipeline: internalView(row) };
        if (!row.flat_media_id) throw aiPipelineConflict();
        const mediaIds = Object.hasOwn(options, 'mediaIds') ? options.mediaIds : [row.flat_media_id];
        const product = rules.product({
          name: Object.hasOwn(options, 'name') ? options.name : 'AI 上新款',
          sku: '', description: Object.hasOwn(options, 'description') ? options.description : '',
          categoryId: null, tagIds: [], mediaIds,
        });
        for (const mediaId of product.mediaIds) {
          if (!isImageMedia(row.merchant_id, mediaId)) throw new MerchantStoreError('invalid_input', 400, '媒体文件不存在或类型不正确。');
        }
        const productId = randomUUID();
        database.prepare(`INSERT INTO catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,archived,created_at)
          VALUES(?,?,?,?,?,NULL,?,1,?)`).run(productId, row.merchant_id, product.name, product.sku, product.description, JSON.stringify(product.mediaIds), at);
        database.prepare('UPDATE merchant_ai_pipelines SET draft_product_id=?, updated_at=? WHERE id=?').run(productId, at, pipelineId);
        return { pipeline: internalView(getPipeline(pipelineId)) };
      });
    },

    aiPipelineUpdateDraftProduct(pipelineId, workerId, patch) {
      resourceId(pipelineId); workerValue(workerId);
      if (!plain(patch) || !Object.keys(patch).length
        || Object.keys(patch).some(key => !['name', 'description', 'categoryId', 'mediaIds'].includes(key))) throw invalid();
      return transaction(() => {
        const at = now();
        const row = getPipeline(pipelineId);
        requireLease(row, workerId, at);
        if (!row.draft_product_id) throw aiPipelineConflict();
        const current = database.prepare(
          'SELECT * FROM catalog_products WHERE merchant_id=? AND id=? AND deleted_at IS NULL',
        ).get(row.merchant_id, row.draft_product_id);
        if (!current) throw aiPipelineConflict();
        const existingTags = database.prepare(
          'SELECT tag_id FROM catalog_product_tags WHERE merchant_id=? AND product_id=? ORDER BY tag_id',
        ).all(row.merchant_id, row.draft_product_id).map(item => item.tag_id);
        const product = rules.product({
          name: Object.hasOwn(patch, 'name') ? patch.name : current.name,
          sku: current.sku,
          description: Object.hasOwn(patch, 'description') ? patch.description : current.description,
          categoryId: Object.hasOwn(patch, 'categoryId') ? patch.categoryId : current.category_id,
          tagIds: existingTags,
          mediaIds: Object.hasOwn(patch, 'mediaIds') ? patch.mediaIds : JSON.parse(current.media_ids),
        });
        for (const mediaId of product.mediaIds) {
          if (!isImageMedia(row.merchant_id, mediaId)) throw new MerchantStoreError('invalid_input', 400, '媒体文件不存在或类型不正确。');
        }
        if (product.categoryId && !database.prepare(
          'SELECT 1 FROM catalog_categories WHERE merchant_id=? AND id=?',
        ).get(row.merchant_id, product.categoryId)) throw new MerchantStoreError('invalid_input', 400, '分类不存在，请重新选择。');
        database.prepare(`UPDATE catalog_products SET name=?, sku=?, description=?, category_id=?, media_ids=?
          WHERE merchant_id=? AND id=? AND deleted_at IS NULL`)
          .run(product.name, product.sku, product.description, product.categoryId || null, JSON.stringify(product.mediaIds), row.merchant_id, row.draft_product_id);
        database.prepare('UPDATE merchant_ai_pipelines SET updated_at=? WHERE id=?').run(at, pipelineId);
        return { pipeline: internalView(getPipeline(pipelineId)) };
      });
    },

    aiPipelineGetMedia(merchantId, mediaId) {
      if (typeof merchantId !== 'string' || !AI_PIPELINE_ID_PATTERN.test(merchantId)
        || typeof mediaId !== 'string' || !AI_PIPELINE_ID_PATTERN.test(mediaId)) throw mediaNotFound();
      const row = database.prepare(
        'SELECT content_type AS contentType, bytes, content FROM merchant_media WHERE merchant_id=? AND id=?',
      ).get(merchantId, mediaId);
      if (!row) throw mediaNotFound();
      return { contentType: row.contentType, bytes: Number(row.bytes), content: Buffer.from(row.content) };
    },

    aiPipelineCategories(merchantId) {
      if (typeof merchantId !== 'string' || !AI_PIPELINE_ID_PATTERN.test(merchantId)) throw invalid();
      if (!database.prepare('SELECT 1 FROM merchants WHERE id=?').get(merchantId)) {
        throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
      }
      return store.listTerms(merchantId, 'categories');
    },

    aiPipelineImportImage(merchantId, input) {
      if (typeof merchantId !== 'string' || !AI_PIPELINE_ID_PATTERN.test(merchantId)) throw invalid();
      if (!plain(input) || !Object.hasOwn(input, 'bytes') || !Buffer.isBuffer(input.bytes)) throw invalid();
      const bytes = Buffer.from(input.bytes);
      validateUi2MediaUpload({ schemaVersion: 2, kind: 'image', bytes, contentType: input.contentType });
      return transaction(() => {
        if (!database.prepare('SELECT 1 FROM merchants WHERE id=?').get(merchantId)) {
          throw new MerchantStoreError('merchant_not_found', 404, '账号不存在。');
        }
        const id = randomUUID();
        try {
          database.prepare('INSERT INTO merchant_media(id,merchant_id,kind,content_type,bytes,content) VALUES(?,?,?,?,?,?)')
            .run(id, merchantId, 'image', input.contentType, bytes.length, bytes);
        } catch (error) {
          if (error?.message?.includes('UI2_MEDIA_QUOTA_EXCEEDED')) {
            throw new MerchantStoreError('quota_exceeded', 413, '媒体空间不足，请清理后重试。');
          }
          if (error?.message?.includes('UI2_MEDIA_BYTES_INVALID')) {
            throw new MerchantStoreError('media_too_large', 413, '文件超过上传大小限制。');
          }
          throw error;
        }
        return { id, kind: 'image', contentType: input.contentType, bytes: bytes.length, hasPoster: false };
      });
    },
  };

  return methods;
}
