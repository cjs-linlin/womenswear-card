import { createHash, randomUUID } from 'node:crypto';
import { MerchantStoreError } from './storage/errors.mjs';
import { resolveStudioConnection } from './studio-proxy.mjs';
import { createStudioClient, MOBILE_JOB_ID } from './mobile-ai-studio.mjs';

export const PIPELINE_CATEGORY_CONFIDENCE_THRESHOLD = 0.6;
export const PIPELINE_KEYFRAME_MIN = 3;
export const PIPELINE_KEYFRAME_MAX = 5;
const PIPELINE_WORKER_METHODS = Object.freeze([
  'aiPipelineClaimNext', 'aiPipelineHeartbeat', 'aiPipelineUpdate', 'aiPipelineReleaseLease',
  'aiPipelineAttachJob', 'aiPipelineRefundReservation', 'aiPipelineCreateDraftProduct',
  'aiPipelineUpdateDraftProduct', 'aiPipelineGetMedia', 'aiPipelineImportImage', 'aiPipelineCategories',
]);
const STAGE_LABELS = Object.freeze({ 'active-flat': '平拍图重绘', 'active-model': '模特图重绘' });
const MODEL_POSE_ID = /^[A-Za-z0-9_-]{1,64}$/;

class PipelineWorkerStopped extends Error {}
class PipelineLeaseLost extends Error {}
class PipelineStepTimeout extends Error {
  constructor(label) { super(`timeout:${label}`); this.label = label; }
}
class PipelineJobFailed extends Error {
  constructor() { super('job_failed'); }
}
class PipelineStageError extends Error {}

export function evenlySampleFrames(indices, count) {
  const unique = [...new Set(indices.filter(Number.isInteger))].sort((a, b) => a - b);
  if (unique.length <= count) return unique;
  if (count <= 0) return [];
  if (count === 1) return [unique[Math.floor(unique.length / 2)]];
  const result = [];
  for (let index = 0; index < count; index += 1) {
    const position = Math.round(index * (unique.length - 1) / (count - 1));
    const value = unique[position];
    if (!result.includes(value)) result.push(value);
  }
  return result;
}

export function selectPipelineKeyframes(frames, picks) {
  const indices = [...new Set((Array.isArray(frames) ? frames : [])
    .filter(frame => frame && Number.isInteger(frame.index))
    .map(frame => frame.index))].sort((a, b) => a - b);
  if (!indices.length) return [];
  const available = new Set(indices);
  const maximum = Math.min(PIPELINE_KEYFRAME_MAX, indices.length);
  const minimum = Math.min(PIPELINE_KEYFRAME_MIN, indices.length);
  const selected = [];
  for (const item of Array.isArray(picks) ? picks : []) {
    const index = typeof item === 'object' && item !== null ? item.index : item;
    if (Number.isInteger(index) && available.has(index) && !selected.includes(index)) {
      selected.push(index);
      if (selected.length >= maximum) break;
    }
  }
  if (selected.length >= minimum) return selected;
  const remaining = indices.filter(index => !selected.includes(index));
  const needed = minimum - selected.length;
  return [...selected, ...evenlySampleFrames(remaining, needed)].slice(0, maximum);
}

export function formatGeneratedDescription(sellingPoint, tags) {
  const point = typeof sellingPoint === 'string' ? sellingPoint.trim() : '';
  const tagText = (Array.isArray(tags) ? tags : []).map(tag => `#${tag}`).join(' ');
  return [point, tagText].filter(Boolean).join(' ').slice(0, 1000);
}

export function normalizeGeneratedCopy(raw, categories = []) {
  const name = raw && typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 100) : 'AI 上新款';
  const sellingPoint = raw && typeof raw.sellingPoint === 'string' ? raw.sellingPoint.trim().slice(0, 200) : '';
  const tags = [];
  if (raw && Array.isArray(raw.tags)) {
    for (const item of raw.tags) {
      if (typeof item !== 'string') continue;
      const tag = item.trim().replace(/^#+/, '').trim().slice(0, 20);
      if (tag && !tags.includes(tag)) tags.push(tag);
      if (tags.length >= 4) break;
    }
  }
  const description = formatGeneratedDescription(sellingPoint, tags);
  const confidence = raw && typeof raw.categoryConfidence === 'number' && Number.isFinite(raw.categoryConfidence)
    ? Math.min(1, Math.max(0, raw.categoryConfidence)) : null;
  const knownCategories = new Set((Array.isArray(categories) ? categories : [])
    .map(item => item?.id).filter(id => typeof id === 'string' && id));
  const categoryId = raw && typeof raw.categoryId === 'string'
    && knownCategories.has(raw.categoryId)
    && confidence !== null && confidence >= PIPELINE_CATEGORY_CONFIDENCE_THRESHOLD
    ? raw.categoryId : null;
  return { name, description, tags, categoryId, confidence };
}

export function pipelineRequestId(pipelineId, step, reservationId) {
  const digest = createHash('sha256').update(`${pipelineId}:${step}:${reservationId}`).digest('hex').slice(0, 40);
  return `pl-${step}-${digest}`;
}

function isImageContentType(value) {
  return /^image\/(jpeg|png|webp)$/.test(String(value || '').toLowerCase());
}

function imageFilename(contentType, base) {
  const type = String(contentType || '').toLowerCase();
  const extension = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  return `${base}.${extension}`;
}

function isoDate(value, fallback) {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function createMobileAiPipelineWorker({
  store, storageContext, studioConfiguration, fetchImpl, now = Date.now,
  workerId = `pipeline-${process.pid}-${randomUUID().slice(0, 8)}`,
  leaseMs = 30_000, pollIntervalMs = 1500, jobPollMs = 1000, stepTimeoutMs = 10 * 60 * 1000,
  globalConcurrency = 3, logger = console,
} = {}) {
  if (!Number.isInteger(globalConcurrency) || globalConcurrency < 1 || globalConcurrency > 32) {
    throw new RangeError('globalConcurrency 必须是 1 到 32 之间的整数。');
  }
  const studio = createStudioClient(studioConfiguration, fetchImpl);
  const enabled = PIPELINE_WORKER_METHODS.every(name => typeof store?.[name] === 'function')
    && resolveStudioConnection(studioConfiguration) !== null;
  const controller = new AbortController();
  const stopWaiters = new Set();
  const activeTasks = new Set();
  let stopped = false;
  let scheduled = null;
  let pumping = false;
  let pendingWake = false;

  function runService(fn) {
    return storageContext?.runWorker ? storageContext.runWorker(fn) : fn();
  }

  function throwIfInterrupted(task) {
    if (stopped) throw new PipelineWorkerStopped();
    if (task?.leaseLost) throw new PipelineLeaseLost();
  }

  function isInterruption(error) {
    return error instanceof PipelineWorkerStopped || error instanceof PipelineLeaseLost
      || error?.code === 'ai_pipeline_conflict' || error?.code === 'storage_closed';
  }

  async function callStore(fn, task) {
    if (task?.leaseLost) throw new PipelineLeaseLost();
    return runService(fn);
  }

  function wait(milliseconds) {
    if (stopped) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer);
        stopWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, milliseconds);
      timer.unref?.();
      stopWaiters.add(done);
    });
  }

  async function update(pipelineId, patch, task) {
    const result = await callStore(() => store.aiPipelineUpdate(pipelineId, workerId, patch), task);
    return result.pipeline;
  }

  async function attachJob(pipelineId, step, jobId, task) {
    const result = await callStore(() => store.aiPipelineAttachJob(pipelineId, workerId, step, jobId), task);
    return result.pipeline;
  }

  async function refund(pipelineId, step, reason, task) {
    return callStore(() => store.aiPipelineRefundReservation(pipelineId, workerId, step, reason), task);
  }

  async function importImage(merchantId, payload, task) {
    return callStore(() => store.aiPipelineImportImage(merchantId, payload), task);
  }

  async function loadMedia(merchantId, mediaId, task) {
    return callStore(() => store.aiPipelineGetMedia(merchantId, mediaId), task);
  }

  async function loadKeyframeFiles(record, task) {
    if (!Array.isArray(record.keyframeMediaIds) || !record.keyframeMediaIds.length) {
      throw new PipelineStageError('缺少关键帧');
    }
    const files = [];
    for (const [index, mediaId] of record.keyframeMediaIds.entries()) {
      const media = await loadMedia(record.merchantId, mediaId, task);
      const contentType = String(media?.contentType || '').toLowerCase();
      const bytes = media?.content instanceof Uint8Array ? Buffer.from(media.content) : null;
      if (!bytes || !bytes.length || !isImageContentType(contentType)) {
        throw new PipelineStageError('关键帧素材无效');
      }
      files.push({ bytes, contentType, filename: imageFilename(contentType, `keyframe-${index + 1}`) });
    }
    return files;
  }

  function assertJobId(result) {
    if (!result || typeof result.jobId !== 'string' || !MOBILE_JOB_ID.test(result.jobId)) {
      throw new PipelineStageError('任务提交结果无效');
    }
    return result.jobId;
  }

  function validPoseId(value) {
    return typeof value === 'string' && MODEL_POSE_ID.test(value) ? value : '';
  }

  function assertModelSubmission(result) {
    const jobId = assertJobId(result);
    const poseId = validPoseId(result?.poseId);
    if (!poseId) throw new PipelineStageError('任务提交结果无效');
    return { jobId, poseId };
  }

  function assertImagePayload(payload) {
    if (!payload || !/^image\/(jpeg|png|webp)$/.test(String(payload.contentType || '').toLowerCase())
      || !(payload.bytes instanceof Uint8Array) || !payload.bytes.length) {
      throw new PipelineStageError('生成图片无效');
    }
    return { contentType: String(payload.contentType).toLowerCase(), bytes: Buffer.from(payload.bytes) };
  }

  async function pollJob(record, jobId, startedAtMs, label, task) {
    for (;;) {
      throwIfInterrupted(task);
      if (now() - startedAtMs >= stepTimeoutMs) throw new PipelineStepTimeout(label);
      let status;
      try {
        status = await studio.getJob({ merchantId: record.merchantId, jobId, signal: controller.signal });
      } catch (error) {
        if (isInterruption(error)) throw error;
        throwIfInterrupted(task);
        if (error instanceof MerchantStoreError && ['ai_job_not_found', 'ai_job_failed'].includes(error.code)) {
          throw new PipelineJobFailed();
        }
        await wait(jobPollMs);
        continue;
      }
      if (status?.status === 'succeeded') return status;
      if (status?.status === 'failed') throw new PipelineJobFailed();
      if (!['queued', 'running'].includes(status?.status)) throw new PipelineJobFailed();
      await wait(jobPollMs);
    }
  }

  async function failInitialStage(record, failedStep, errorCode, message, task) {
    try {
      await refund(record.id, 'flat', message, task);
    } catch (error) {
      if (isInterruption(error)) throw error;
      throwIfInterrupted(task);
      throw error;
    }
    try {
      await refund(record.id, 'model', message, task);
    } catch (error) {
      if (isInterruption(error)) throw error;
      throwIfInterrupted(task);
      throw error;
    }
    return update(record.id, { status: 'failed', failedStep, errorCode, errorMessage: message }, task);
  }

  async function processExtract(record, task) {
    let current = record;
    try {
      if (!Array.isArray(current.keyframeMediaIds) || !current.keyframeMediaIds.length) {
        const media = await loadMedia(current.merchantId, current.sourceVideoMediaId, task);
        const bytes = media?.content instanceof Uint8Array ? Buffer.from(media.content) : null;
        if (!bytes || !bytes.length) throw new PipelineStageError('视频素材无效');
        const contentType = typeof media.contentType === 'string' && media.contentType
          ? media.contentType.toLowerCase() : 'video/mp4';
        const filename = contentType === 'video/quicktime' ? 'source.mov'
          : contentType === 'video/webm' ? 'source.webm' : 'source.mp4';
        const extracted = await studio.extractVideo({
          bytes, filename, contentType, targetFrames: 20, signal: controller.signal,
        });
        throwIfInterrupted(task);
        const session = extracted?.session;
        if (!session || typeof session.id !== 'string' || !Array.isArray(session.frames)) {
          throw new PipelineStageError('抽帧结果无效');
        }
        const frames = session.frames.filter(frame => frame && Number.isInteger(frame.index));
        if (!frames.length) throw new PipelineStageError('抽帧结果为空');
        let picks = [];
        try {
          const picked = await studio.aiPick(session.id, { signal: controller.signal });
          picks = Array.isArray(picked?.picks) ? picked.picks
            : Array.isArray(picked?.session?.aiPick?.picks) ? picked.session.aiPick.picks : [];
        } catch (error) {
          if (isInterruption(error)) throw error;
          throwIfInterrupted(task);
          picks = [];
        }
        const selected = selectPipelineKeyframes(frames, picks);
        if (!selected.length) throw new PipelineStageError('未选出关键帧');
        const mediaIds = [];
        for (const index of selected) {
          throwIfInterrupted(task);
          const frame = await studio.sessionFrame(session.id, index, 'card', { signal: controller.signal });
          const image = assertImagePayload(frame);
          const asset = await importImage(current.merchantId, image, task);
          mediaIds.push(asset.id);
        }
        return update(current.id, { keyframeMediaIds: mediaIds, status: 'flat_running' }, task);
      }
      return update(current.id, { status: 'flat_running' }, task);
    } catch (error) {
      if (isInterruption(error)) throw error;
      throwIfInterrupted(task);
      const timeout = error instanceof PipelineStepTimeout;
      const message = timeout ? '视频抽帧超时，已退还 2 次额度，请重试。' : '视频抽帧失败，已退还 2 次额度，请重试。';
      return failInitialStage(current, 'extract', timeout ? 'ai_pipeline_extract_timeout' : 'ai_pipeline_extract_failed', message, task);
    }
  }

  async function processFlat(record, task) {
    let current = record;
    const startedAt = isoDate(record.updatedAt, now());
    try {
      if (!current.flatStudioJobId) {
        const files = await loadKeyframeFiles(current, task);
        const submitted = await studio.submitFlatLayPipeline({
          merchantId: current.merchantId,
          files,
          requestId: pipelineRequestId(current.id, 'flat', current.flatReservationId),
          signal: controller.signal,
        });
        current = await attachJob(current.id, 'flat', assertJobId(submitted), task);
      }
      throwIfInterrupted(task);
      await pollJob(current, current.flatStudioJobId, startedAt, 'flat', task);
      const image = assertImagePayload(await studio.getJobImage({
        merchantId: current.merchantId, jobId: current.flatStudioJobId, variant: 'card', signal: controller.signal,
      }));
      const asset = await importImage(current.merchantId, image, task);
      return update(current.id, { status: 'copy_running', flatMediaId: asset.id }, task);
    } catch (error) {
      if (isInterruption(error)) throw error;
      throwIfInterrupted(task);
      const timeout = error instanceof PipelineStepTimeout;
      const message = timeout ? '平拍图生成超时，已退还 2 次额度，请重试。' : '平拍图生成失败，已退还 2 次额度，请重试。';
      return failInitialStage(current, 'flat', timeout ? 'ai_pipeline_flat_timeout' : 'ai_pipeline_flat_failed', message, task);
    }
  }

  async function processCopy(record, task) {
    let current = record;
    if (!current.draftProductId) {
      try {
        const created = await callStore(() => store.aiPipelineCreateDraftProduct(current.id, workerId, {
          name: 'AI 上新款',
          description: '',
          mediaIds: [current.flatMediaId],
        }), task);
        current = created.pipeline;
      } catch (error) {
        if (isInterruption(error)) throw error;
        throwIfInterrupted(task);
        return failInitialStage(current, 'flat', 'ai_pipeline_flat_failed', '草稿商品创建失败，已退还 2 次额度，请重试。', task);
      }
    }
    if (!current.generatedName) {
      let copy;
      try {
        const categoryResult = await callStore(() => store.aiPipelineCategories(current.merchantId), task);
        const categories = Array.isArray(categoryResult?.items)
          ? categoryResult.items.filter(item => item && typeof item.id === 'string' && item.id
            && typeof item.name === 'string' && item.name).slice(0, 50)
            .map(item => ({ id: item.id, name: item.name }))
          : [];
        const raw = await studio.garmentName({
          merchantId: current.merchantId, jobId: current.flatStudioJobId, categories, signal: controller.signal,
        });
        copy = normalizeGeneratedCopy(raw, categories);
      } catch (error) {
        if (isInterruption(error)) throw error;
        throwIfInterrupted(task);
        copy = normalizeGeneratedCopy(null, []);
      }
      current = await update(current.id, {
        generatedName: copy.name,
        generatedDescription: copy.description,
        generatedTags: copy.tags,
        categoryId: copy.categoryId,
        categoryConfidence: copy.confidence,
      }, task);
    }
    try {
      await callStore(() => store.aiPipelineUpdateDraftProduct(current.id, workerId, {
        name: current.generatedName || 'AI 上新款',
        description: current.generatedDescription || '',
        categoryId: current.categoryId ?? null,
        mediaIds: [current.flatMediaId],
      }), task);
    } catch (error) {
      if (isInterruption(error)) throw error;
      throwIfInterrupted(task);
      try {
        current = await update(current.id, {
          generatedName: 'AI 上新款', generatedDescription: '', generatedTags: [],
          categoryId: null, categoryConfidence: null,
        }, task);
        await callStore(() => store.aiPipelineUpdateDraftProduct(current.id, workerId, {
          name: 'AI 上新款', description: '', categoryId: null, mediaIds: [current.flatMediaId],
        }), task);
      } catch (fallbackError) {
        if (isInterruption(fallbackError)) throw fallbackError;
        throwIfInterrupted(task);
        return failInitialStage(current, 'flat', 'ai_pipeline_flat_failed', '草稿商品创建失败，已退还 2 次额度，请重试。', task);
      }
    }
    return update(current.id, { status: 'model_running' }, task);
  }

  async function processModel(record, task) {
    let current = record;
    const startedAt = isoDate(record.updatedAt, now());
    let submittedPoseId = '';
    try {
      if (!current.flatMediaId) throw new PipelineStageError('缺少平拍图');
      if (!current.modelStudioJobId) {
        const flat = await loadMedia(current.merchantId, current.flatMediaId, task);
        const bytes = flat?.content instanceof Uint8Array ? Buffer.from(flat.content) : null;
        const contentType = String(flat?.contentType || '').toLowerCase();
        if (!bytes || !bytes.length || !isImageContentType(contentType)) throw new PipelineStageError('平拍图素材无效');
        const excludePoseId = validPoseId(current.poseId);
        const submitted = await studio.submitModelShotPipeline({
          merchantId: current.merchantId,
          files: [{ bytes, contentType, filename: imageFilename(contentType, 'flat') }],
          modelId: current.modelId,
          sceneId: current.sceneId || 'studio',
          excludePoseId: excludePoseId || undefined,
          requestId: pipelineRequestId(current.id, 'model', current.modelReservationId),
          signal: controller.signal,
        });
        const accepted = assertModelSubmission(submitted);
        submittedPoseId = accepted.poseId;
        current = await attachJob(current.id, 'model', accepted.jobId, task);
        current = await update(current.id, { activePoseId: submittedPoseId }, task);
      }
      throwIfInterrupted(task);
      const finalStatus = await pollJob(current, current.modelStudioJobId, startedAt, 'model', task);
      const poseId = validPoseId(current.activePoseId) || validPoseId(finalStatus?.poseId) || submittedPoseId;
      const image = assertImagePayload(await studio.getJobImage({
        merchantId: current.merchantId, jobId: current.modelStudioJobId, variant: 'card', signal: controller.signal,
      }));
      const asset = await importImage(current.merchantId, image, task);
      await callStore(() => store.aiPipelineUpdateDraftProduct(current.id, workerId, {
        mediaIds: [asset.id, current.flatMediaId],
      }), task);
      return update(current.id, {
        status: 'pending_confirm',
        modelMediaId: asset.id,
        ...(poseId ? { poseId } : {}),
        activePoseId: null,
        failedStep: null,
        errorCode: null,
        errorMessage: null,
      }, task);
    } catch (error) {
      if (isInterruption(error)) throw error;
      throwIfInterrupted(task);
      const timeout = error instanceof PipelineStepTimeout;
      const message = timeout ? '模特图生成超时，已退还 1 次额度，可重绘模特图。' : '模特图生成失败，已退还 1 次额度，可重绘模特图。';
      await refund(current.id, 'model', message, task);
      return update(current.id, {
        status: 'partial_failed',
        activePoseId: null,
        failedStep: 'model',
        errorCode: timeout ? 'ai_pipeline_model_timeout' : 'ai_pipeline_model_failed',
        errorMessage: message,
      }, task);
    }
  }

  async function processActive(record, task) {
    let current = record;
    const op = current.activeOp;
    const startedAt = isoDate(record.updatedAt, now());
    const label = op === 'flat' ? 'active-flat' : 'active-model';
    let submittedPoseId = '';
    try {
      if (!['flat', 'model'].includes(op)) throw new PipelineStageError('重绘类型无效');
      if (!current.activeStudioJobId) {
        let submitted;
        if (op === 'flat') {
          const files = await loadKeyframeFiles(current, task);
          submitted = await studio.submitFlatLayPipeline({
            merchantId: current.merchantId,
            files,
            requestId: pipelineRequestId(current.id, `active-flat`, current.activeReservationId),
            signal: controller.signal,
          });
          current = await attachJob(current.id, 'active', assertJobId(submitted), task);
        } else {
          if (!current.flatMediaId) throw new PipelineStageError('缺少平拍图');
          const flat = await loadMedia(current.merchantId, current.flatMediaId, task);
          const bytes = flat?.content instanceof Uint8Array ? Buffer.from(flat.content) : null;
          const contentType = String(flat?.contentType || '').toLowerCase();
          if (!bytes || !bytes.length || !isImageContentType(contentType)) throw new PipelineStageError('平拍图素材无效');
          const excludePoseId = validPoseId(current.poseId);
          submitted = await studio.submitModelShotPipeline({
            merchantId: current.merchantId,
            files: [{ bytes, contentType, filename: imageFilename(contentType, 'flat') }],
            modelId: current.activeModelId || current.modelId,
            sceneId: current.activeSceneId || current.sceneId || 'studio',
            excludePoseId: excludePoseId || undefined,
            requestId: pipelineRequestId(current.id, 'active-model', current.activeReservationId),
            signal: controller.signal,
          });
          const accepted = assertModelSubmission(submitted);
          submittedPoseId = accepted.poseId;
          current = await attachJob(current.id, 'active', accepted.jobId, task);
          current = await update(current.id, { activePoseId: submittedPoseId }, task);
        }
      }
      throwIfInterrupted(task);
      const finalStatus = await pollJob(current, current.activeStudioJobId, startedAt, label, task);
      const image = assertImagePayload(await studio.getJobImage({
        merchantId: current.merchantId, jobId: current.activeStudioJobId, variant: 'card', signal: controller.signal,
      }));
      const asset = await importImage(current.merchantId, image, task);
      if (op === 'flat') {
        const mediaIds = current.modelMediaId ? [current.modelMediaId, asset.id] : [asset.id];
        await callStore(() => store.aiPipelineUpdateDraftProduct(current.id, workerId, { mediaIds }), task);
        return update(current.id, {
          flatMediaId: asset.id,
          activeOp: null,
          activeOpStatus: null,
          activeReservationId: null,
          activeStudioJobId: null,
          activeModelId: null,
          activeSceneId: null,
          activePoseId: null,
          activeError: null,
        }, task);
      }
      const poseId = validPoseId(current.activePoseId) || validPoseId(finalStatus?.poseId) || submittedPoseId;
      await callStore(() => store.aiPipelineUpdateDraftProduct(current.id, workerId, {
        mediaIds: [asset.id, current.flatMediaId],
      }), task);
      return update(current.id, {
        modelMediaId: asset.id,
        modelId: current.activeModelId || current.modelId,
        sceneId: current.activeSceneId || current.sceneId || 'studio',
        ...(poseId ? { poseId } : {}),
        status: 'pending_confirm',
        failedStep: null,
        errorCode: null,
        errorMessage: null,
        activeOp: null,
        activeOpStatus: null,
        activeReservationId: null,
        activeStudioJobId: null,
        activeModelId: null,
        activeSceneId: null,
        activePoseId: null,
        activeError: null,
      }, task);
    } catch (error) {
      if (isInterruption(error)) throw error;
      throwIfInterrupted(task);
      const timeout = error instanceof PipelineStepTimeout;
      const prefix = STAGE_LABELS[label];
      const reason = `${prefix}${timeout ? '超时' : '失败'}，已退还 1 次额度。`;
      const result = await refund(current.id, 'active', reason, task);
      return result.pipeline;
    }
  }

  async function processClaimed(initial, task = { leaseLost: false }) {
    let record = initial;
    const heartbeatInterval = Math.max(250, Math.min(Math.floor(leaseMs / 3), 20_000));
    let heartbeatBusy = false;
    const heartbeat = setInterval(async () => {
      if (heartbeatBusy || stopped || task.leaseLost) return;
      heartbeatBusy = true;
      try {
        const result = await runService(() => store.aiPipelineHeartbeat(record.id, workerId, leaseMs));
        if (!result?.alive) task.leaseLost = true;
      } catch {
        task.leaseLost = true;
      } finally {
        heartbeatBusy = false;
      }
    }, heartbeatInterval);
    heartbeat.unref?.();
    try {
      for (let guard = 0; guard < 12; guard += 1) {
        throwIfInterrupted(task);
        if (record.activeOpStatus === 'running') {
          await processActive(record, task);
          return;
        }
        switch (record.status) {
          case 'queued':
            record = await update(record.id, {
              status: Array.isArray(record.keyframeMediaIds) && record.keyframeMediaIds.length
                ? 'flat_running' : 'extracting',
            }, task);
            continue;
          case 'extracting':
            record = await processExtract(record, task);
            continue;
          case 'flat_running':
            record = await processFlat(record, task);
            continue;
          case 'copy_running':
            record = await processCopy(record, task);
            continue;
          case 'model_running':
            record = await processModel(record, task);
            continue;
          default:
            return;
        }
      }
    } finally {
      clearInterval(heartbeat);
      try {
        await runService(() => store.aiPipelineReleaseLease(record.id, workerId));
      } catch { /* Lease expiry/recovery owns a failed release. */ }
    }
  }

  async function processNext() {
    if (!enabled || stopped) return false;
    let claim;
    try {
      claim = await runService(() => store.aiPipelineClaimNext(workerId, leaseMs));
    } catch (error) {
      if (stopped) return false;
      throw error;
    }
    if (!claim?.claimed || !claim.pipeline) return false;
    await processClaimed(claim.pipeline, { leaseLost: false });
    return true;
  }

  let pumpWork = null;

  function schedule(delay) {
    if (!enabled || stopped || scheduled || pumping || activeTasks.size >= globalConcurrency) return;
    scheduled = setTimeout(() => {
      scheduled = null;
      startCycle();
    }, delay);
    scheduled.unref?.();
  }

  function scheduleImmediate() {
    if (!enabled || stopped) return;
    if (scheduled) {
      clearTimeout(scheduled);
      scheduled = null;
    }
    schedule(0);
  }

  function launchTask(pipeline) {
    const task = { leaseLost: false };
    const work = processClaimed(pipeline, task)
      .catch(error => {
        if (!stopped && !isInterruption(error)) {
          logger?.warn?.('AI 上新流水线任务暂时无法处理，将重新检查。');
        }
      })
      .finally(() => {
        activeTasks.delete(work);
        if (!stopped) {
          pendingWake = true;
          scheduleImmediate();
        }
      });
    activeTasks.add(work);
  }

  function startCycle() {
    if (!enabled || stopped || pumping) return;
    if (activeTasks.size >= globalConcurrency) return;
    pumping = true;
    const work = (async () => {
      try {
        while (!stopped && enabled && activeTasks.size < globalConcurrency) {
          let claim;
          try {
            claim = await runService(() => store.aiPipelineClaimNext(workerId, leaseMs));
          } catch (error) {
            if (!stopped) {
              pendingWake = true;
              logger?.warn?.('AI 上新流水线任务暂时无法处理，将重新检查。');
            }
            break;
          }
          if (stopped) break;
          if (!claim?.claimed || !claim.pipeline) break;
          launchTask(claim.pipeline);
        }
      } finally {
        pumping = false;
        pumpWork = null;
        if (!stopped && enabled && activeTasks.size < globalConcurrency) {
          if (pendingWake) {
            pendingWake = false;
            schedule(0);
          } else {
            schedule(pollIntervalMs);
          }
        }
      }
    })();
    pumpWork = work;
  }

  return {
    enabled,
    workerId,
    globalConcurrency,
    start() {
      if (!enabled || stopped) return;
      schedule(0);
    },
    wake() {
      if (!enabled || stopped) return;
      pendingWake = true;
      if (scheduled) {
        clearTimeout(scheduled);
        scheduled = null;
      }
      if (pumping || activeTasks.size >= globalConcurrency) return;
      startCycle();
    },
    runOnce: processNext,
    close() {
      if (!stopped) {
        stopped = true;
        pendingWake = false;
        if (scheduled) {
          clearTimeout(scheduled);
          scheduled = null;
        }
        controller.abort();
        for (const done of [...stopWaiters]) done();
      }
      return Promise.allSettled([pumpWork, ...activeTasks]).then(() => {});
    },
  };
}
