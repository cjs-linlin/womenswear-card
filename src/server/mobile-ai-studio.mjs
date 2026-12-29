import { MerchantStoreError } from './storage/errors.mjs';
import { resolveStudioConnection } from './studio-proxy.mjs';

export const STUDIO_TIMEOUT_MS = 300_000;
export const STUDIO_SHORT_TIMEOUT_MS = 60_000;
export const MOBILE_JOB_ID = /^mj-[0-9a-f]{32}$/;
export const MODEL_OPTION_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MODEL_IMAGE_VERSION = /^[0-9a-f]{16}$/;

const fail = (code, status, message) => new MerchantStoreError(code, status, message);
const invalidInput = (message = '请检查填写内容。') => fail('invalid_mobile_input', 400, message);

export function mapStudioError(status, payload, context = 'generic') {
  const code = payload?.error?.code;
  if (status === 429 || code === 'VIDEO_EXTRACT_BUSY') {
    return fail('video_extract_busy', 429, '视频处理较忙，请稍后重试。');
  }
  if (code === 'FRAME_SESSION_NOT_FOUND') {
    return fail('ai_session_expired', 404, '素材已过期，请重新选择视频。');
  }
  if (code === 'MERCHANT_JOB_NOT_READY') {
    return fail('ai_job_not_ready', 409, 'AI 任务还在生成中，请稍候。');
  }
  if (code === 'MERCHANT_JOB_FAILED') {
    return fail('ai_job_failed', 409, 'AI 任务生成失败，请重新生成。');
  }
  if (code === 'MERCHANT_JOB_NOT_FOUND') {
    return fail('ai_job_not_found', 404, 'AI 生成任务不存在。');
  }
  if (context === 'model-submit') {
    if (['INVALID_MODEL_OPTION', 'INVALID_SCENE', 'INVALID_IMAGE', 'TOO_MANY_REFS', 'UNSUPPORTED_FIELD', 'INVALID_ARGUMENT'].includes(code)
      && !String(code).startsWith('MERCHANT_MODEL_PRESET')) {
      return invalidInput('素材或选项无效，请重新选择。');
    }
    return fail('ai_model_unavailable', 503, 'AI 模特图服务暂不可用，请稍后再试。');
  }
  if (context === 'submit') {
    if (['INVALID_IMAGE', 'TOO_MANY_REFS', 'UNSUPPORTED_FIELD', 'INVALID_ARGUMENT'].includes(code)
      && !String(code).startsWith('MERCHANT_FLAT_PRESET')) {
      return invalidInput('素材无效，请重新选择。');
    }
    return fail('ai_flat_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
  }
  if (context === 'options') return fail('ai_service_unavailable', 503, 'AI 模特图选项暂不可用，请稍后再试。');
  if (context === 'pick') return fail('ai_service_unavailable', 503, 'AI 挑图暂不可用，请稍后再试。');
  if (context === 'garment') return fail('ai_service_unavailable', 503, 'AI 写文案暂不可用，请稍后再试。');
  if ([400, 413, 415].includes(status)) return invalidInput('素材无效，请重新选择。');
  if (status === 404 && context === 'job') return fail('ai_job_not_found', 404, 'AI 生成任务不存在。');
  if (status === 404 && context === 'session') return fail('ai_session_expired', 404, '素材已过期，请重新选择视频。');
  return fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
}

function appendFiles(form, files) {
  for (const [index, file] of files.entries()) {
    const bytes = Buffer.isBuffer(file?.bytes) ? file.bytes : null;
    if (!bytes || !bytes.length) throw invalidInput('素材无效，请重新选择。');
    form.append('files', new Blob([bytes], { type: file.contentType || 'image/jpeg' }), file.filename || `image-${index + 1}.jpg`);
  }
}

export function createStudioClient(studioConfiguration, fetchImpl = globalThis.fetch) {
  function connection() {
    const configuration = resolveStudioConnection(studioConfiguration);
    if (!configuration) throw fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
    return configuration;
  }

  async function request({
    method = 'GET', path, headers = {}, body, timeoutMs = STUDIO_SHORT_TIMEOUT_MS,
    binary = false, context = 'generic', signal,
  }) {
    const configuration = connection();
    let response;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const requestSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
    try {
      response = await fetchImpl(configuration.upstream.origin + '/admin/studio' + path, {
        method,
        headers: { ...headers, 'X-Studio-Internal-Token': configuration.internalToken },
        body,
        redirect: 'error',
        signal: requestSignal,
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw fail('ai_service_unavailable', 504, 'AI 平拍服务响应超时，请稍后再试。');
      }
      throw fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
    }
    const contentType = String(response.headers.get('content-type') || '');
    if (binary && response.ok) {
      return { contentType, bytes: Buffer.from(await response.arrayBuffer()) };
    }
    let payload = null;
    const raw = Buffer.from(await response.arrayBuffer());
    if (raw.length) {
      try { payload = JSON.parse(raw.toString('utf8')); } catch { payload = null; }
    }
    if (!response.ok) throw mapStudioError(response.status, payload, context);
    if (binary) throw fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
    }
    return payload;
  }

  async function extractVideo({ bytes, filename = 'source.mp4', contentType = 'video/mp4', targetFrames = 20, signal } = {}) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw invalidInput('视频文件为空。');
    return request({
      method: 'POST',
      path: `/api/video-frames/extract?targetFrames=${targetFrames}&filename=${encodeURIComponent(filename)}`,
      headers: { 'Content-Type': contentType || 'application/octet-stream' },
      body: bytes,
      timeoutMs: STUDIO_TIMEOUT_MS,
      context: 'extract',
      signal,
    });
  }

  async function aiPick(sessionId, { signal } = {}) {
    return request({
      method: 'POST',
      path: `/api/video-frames/sessions/${encodeURIComponent(sessionId)}/ai-pick`,
      timeoutMs: STUDIO_TIMEOUT_MS,
      context: 'pick',
      signal,
    });
  }

  async function sessionFrame(sessionId, index, variant = 'card', { signal } = {}) {
    return request({
      method: 'GET',
      path: `/api/video-frames/sessions/${encodeURIComponent(sessionId)}/frames/${index}?variant=${encodeURIComponent(variant)}`,
      binary: true,
      timeoutMs: STUDIO_SHORT_TIMEOUT_MS,
      context: 'session',
      signal,
    });
  }

  async function submitFlatLayPipeline({ merchantId, files, requestId, signal } = {}) {
    if (!Array.isArray(files) || !files.length) throw invalidInput('素材无效，请重新选择。');
    const form = new FormData();
    form.append('merchantId', merchantId);
    form.append('pipelineKeyframes', '1');
    if (requestId) form.append('requestId', requestId);
    appendFiles(form, files);
    return request({
      method: 'POST',
      path: '/api/internal/merchant/flat-lay',
      body: form,
      timeoutMs: STUDIO_TIMEOUT_MS,
      context: 'submit',
      signal,
    });
  }

  async function submitModelShotPipeline({ merchantId, files, modelId, sceneId, excludePoseId, requestId, signal } = {}) {
    if (!Array.isArray(files) || !files.length) throw invalidInput('素材无效，请重新选择。');
    const form = new FormData();
    form.append('merchantId', merchantId);
    if (modelId) form.append('modelId', modelId);
    if (sceneId) form.append('sceneId', sceneId);
    if (excludePoseId) form.append('excludePoseId', excludePoseId);
    if (requestId) form.append('requestId', requestId);
    appendFiles(form, files);
    return request({
      method: 'POST',
      path: '/api/internal/merchant/model-shot',
      body: form,
      timeoutMs: STUDIO_TIMEOUT_MS,
      context: 'model-submit',
      signal,
    });
  }

  async function getJob({ merchantId, jobId, signal } = {}) {
    return request({
      method: 'GET',
      path: `/api/internal/merchant/jobs/${encodeURIComponent(jobId)}?merchantId=${encodeURIComponent(merchantId)}`,
      timeoutMs: STUDIO_SHORT_TIMEOUT_MS,
      context: 'job',
      signal,
    });
  }

  async function getJobImage({ merchantId, jobId, variant = 'card', signal } = {}) {
    return request({
      method: 'GET',
      path: `/api/internal/merchant/jobs/${encodeURIComponent(jobId)}/image?merchantId=${encodeURIComponent(merchantId)}&variant=${encodeURIComponent(variant)}`,
      binary: true,
      timeoutMs: STUDIO_SHORT_TIMEOUT_MS,
      context: 'job',
      signal,
    });
  }

  async function garmentName({ merchantId, jobId, categories, signal } = {}) {
    const payload = { merchantId, jobId };
    if (Array.isArray(categories) && categories.length) payload.categories = categories;
    return request({
      method: 'POST',
      path: '/api/ai/garment-name',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      timeoutMs: STUDIO_TIMEOUT_MS,
      context: 'garment',
      signal,
    });
  }

  return {
    connection, request, extractVideo, aiPick, sessionFrame,
    submitFlatLayPipeline, submitModelShotPipeline, getJob, getJobImage, garmentName,
  };
}
