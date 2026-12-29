import { createHmac, timingSafeEqual } from 'node:crypto';
import { MerchantStoreError } from './storage/errors.mjs';
import { readMobileToken, checkMobileOrigin, mobileCookieHeaders } from './mobile-merchant-routes.mjs';
import {
  createStudioClient, MOBILE_JOB_ID, MODEL_IMAGE_VERSION, MODEL_OPTION_ID,
  STUDIO_SHORT_TIMEOUT_MS, STUDIO_TIMEOUT_MS,
} from './mobile-ai-studio.mjs';
import { aiQuotaNotEnabled } from './storage/domain/mobile-ai.mjs';

const MAX_JSON_BYTES = 16 * 1024;
const MAX_VIDEO_BYTES = 18 * 1024 * 1024;
const MAX_FLAT_BODY_BYTES = 40 * 1024 * 1024;
const MAX_FLAT_FILE_BYTES = 15 * 1024 * 1024;
const MAX_REFS = 3;
const MAX_FRAME_REFS = 5;
const MIN_FRAMES = 12;
const MAX_FRAMES = 30;
const STUDIO_SESSION_ID = /^vf-[A-Za-z0-9_-]{1,64}$/;
const IMAGE_TYPE = /^image\/(jpeg|png|webp|gif|avif)$/;
const MODEL_MEDIA_TYPE = /^image\/(jpeg|png|webp)$/;
const PIPELINE_METHODS = Object.freeze([
  'mobileCreateAiPipeline', 'mobileListAiPipelines', 'mobileGetAiPipeline',
  'mobileRedrawAiPipeline', 'mobileRetryAiPipeline',
]);
const PIPELINE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_SCENE_ID = 'studio';

const fail = (code, status, message) => new MerchantStoreError(code, status, message);
const invalidInput = (message = '请检查填写内容。') => fail('invalid_mobile_input', 400, message);

export function isMobileAiPath(pathname) {
  return pathname === '/api/m/ai' || pathname.startsWith('/api/m/ai/');
}

function noQuery(url) {
  if ([...url.searchParams].length) throw invalidInput('请求参数不正确。');
}

function parseQuery(url, allowed) {
  const query = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (!allowed.includes(key) || Object.hasOwn(query, key)) throw invalidInput('请求参数不正确。');
    query[key] = value;
  }
  return query;
}

function safeFilename(value) {
  const name = String(value || '').replace(/^.*[\\/]/, '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120);
  return name || 'image.jpg';
}

function parseFrameIndices(value) {
  let parsed;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) throw invalidInput(`请选择 1–${MAX_FRAME_REFS} 张抽帧。`);
    if (text.startsWith('[')) {
      try { parsed = JSON.parse(text); } catch { throw invalidInput('抽帧编号格式不正确。'); }
    } else {
      parsed = text.split(/[,\s]+/).filter(Boolean).map(part => Number(part));
    }
  } else parsed = value;
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > MAX_FRAME_REFS) throw invalidInput(`请选择 1–${MAX_FRAME_REFS} 张抽帧。`);
  const indices = [];
  for (const item of parsed) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item > 10_000 || indices.includes(item)) {
      throw invalidInput('抽帧编号格式不正确。');
    }
    indices.push(item);
  }
  return indices;
}

function parseModelOptionId(value, label) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw invalidInput(`${label}无效。`);
  const text = value.trim();
  if (!text) return '';
  if (!MODEL_OPTION_ID.test(text)) throw invalidInput(`${label}无效。`);
  return text;
}

function parseSceneId(value) {
  return parseModelOptionId(value, '场景选项') || DEFAULT_SCENE_ID;
}

function parseMediaIds(value) {
  if (value === undefined || value === null || value === '') return [];
  let parsed;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { throw invalidInput('图片素材格式不正确。'); }
  } else parsed = value;
  if (!Array.isArray(parsed) || parsed.length > MAX_REFS) throw invalidInput(`服装参考图最多 ${MAX_REFS} 张。`);
  const ids = [];
  for (const item of parsed) {
    if (typeof item !== 'string' || !item.trim() || item.trim().length > 128 || ids.includes(item.trim())) {
      throw invalidInput('图片素材格式不正确。');
    }
    ids.push(item.trim());
  }
  return ids;
}

function parsePipelineImageIds(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_REFS) {
    throw invalidInput(`请选择 1–${MAX_REFS} 张有效的图片素材。`);
  }
  const ids = [];
  for (const item of value) {
    if (typeof item !== 'string' || !PIPELINE_ID.test(item) || ids.includes(item)) {
      throw invalidInput(`请选择 1–${MAX_REFS} 张有效的图片素材。`);
    }
    ids.push(item);
  }
  return ids;
}

function signSession(studioSessionId, merchantId, secret) {
  const payload = Buffer.from(JSON.stringify({ v: 1, m: merchantId, s: studioSessionId })).toString('base64url');
  const signature = createHmac('sha256', secret).update('card-mobile-ai-session:' + payload).digest('base64url');
  return `ai1.${payload}.${signature}`;
}

function verifySession(token, merchantId, secret) {
  if (typeof token !== 'string' || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'ai1') return null;
  const expected = createHmac('sha256', secret).update('card-mobile-ai-session:' + parts[1]).digest('base64url');
  const supplied = Buffer.from(parts[2]);
  const wanted = Buffer.from(expected);
  if (supplied.length !== wanted.length || !timingSafeEqual(supplied, wanted)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
  if (payload?.v !== 1 || payload?.m !== merchantId || typeof payload?.s !== 'string' || !STUDIO_SESSION_ID.test(payload.s)) return null;
  return payload.s;
}

function transformSession(raw, merchantId, secret) {
  if (!raw || typeof raw !== 'object' || !STUDIO_SESSION_ID.test(raw.id || '') || !Array.isArray(raw.frames)) {
    throw fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
  }
  const token = signSession(raw.id, merchantId, secret);
  const frameBase = `/api/m/ai/video-frames/sessions/${encodeURIComponent(token)}/frames/`;
  const frames = raw.frames.filter(frame => frame && Number.isInteger(frame.index)).map(frame => ({
    index: frame.index,
    timeSec: Number(frame.timeSec) || 0,
    frameNumber: Number(frame.frameNumber) || 0,
    width: Number(frame.width) || 0,
    height: Number(frame.height) || 0,
    segment: Number(frame.segment) || 0,
    thumbUrl: `${frameBase}${frame.index}?variant=thumb`,
    originalUrl: `${frameBase}${frame.index}?variant=original`,
  }));
  let aiPick = null;
  if (raw.aiPick && Array.isArray(raw.aiPick.picks)) {
    const picks = raw.aiPick.picks.filter(item => item && Number.isInteger(item.index)).map(item => ({
      index: item.index,
      category: String(item.category || '').slice(0, 20),
      reason: String(item.reason || '').slice(0, 200),
    }));
    if (picks.length) aiPick = { picks };
  }
  return {
    id: token,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    filename: typeof raw.filename === 'string' ? raw.filename.slice(0, 120) : '',
    targetFrames: Number(raw.targetFrames) || frames.length,
    frames,
    aiPick,
  };
}

async function readBody(request, limit, tooLargeMessage = '上传内容过大。') {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    request.resume();
    throw fail('media_too_large', 413, tooLargeMessage);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) {
      request.resume();
      throw fail('media_too_large', 413, tooLargeMessage);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

async function readJson(request, limit = MAX_JSON_BYTES) {
  const body = await readBody(request, limit, '请求内容过大。');
  try {
    const value = JSON.parse(body.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not object');
    return value;
  } catch {
    throw invalidInput('请求内容格式不正确。');
  }
}

export function createMobileAiDispatcher({
  store, sendJson, now = Date.now, publicOrigin, studioConfiguration, fetchImpl, wakePipeline = () => {},
} = {}) {
  const studio = createStudioClient(studioConfiguration, fetchImpl);

  function requireCapable() {
    if (typeof store?.mobileGetAiQuota !== 'function' || typeof store?.mobileReserveAiFlatJob !== 'function') {
      throw fail('mobile_backend_unsupported', 503, '当前存储暂不支持 AI 平拍。');
    }
  }

  function requirePipelineCapable() {
    if (!PIPELINE_METHODS.every(name => typeof store?.[name] === 'function')) {
      throw fail('mobile_backend_unsupported', 503, '当前存储暂不支持 AI 一键上新。');
    }
  }

  async function sessionFor(request) {
    const token = readMobileToken(request);
    if (!token) throw fail('mobile_session_required', 401, '登录已过期，请重新登录。');
    const session = await store.mobileGetSession(token);
    if (!session?.merchant?.id) throw fail('mobile_session_required', 401, '登录已过期，请重新登录。');
    return { token, merchantId: session.merchant.id };
  }

  async function requireEnabled(token) {
    const quota = await store.mobileGetAiQuota(token);
    if (!quota.enabled) throw aiQuotaNotEnabled();
    return quota;
  }

  async function parseFlatLayMultipart(request) {
    const contentType = request.headers['content-type'] || '';
    if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) throw invalidInput('请使用文件上传接口。');
    const body = await readBody(request, MAX_FLAT_BODY_BYTES, '参考图片总大小超过限制。');
    let form;
    try {
      form = await new Request('http://localhost/ai-flat-lay', { method: 'POST', headers: { 'Content-Type': contentType }, body }).formData();
    } catch {
      throw invalidInput('上传内容不完整，请重新选择。');
    }
    const allowed = new Set(['files', 'file', 'sessionId', 'frameIndices']);
    if ([...form.keys()].some(key => !allowed.has(key))) throw invalidInput('请求包含不支持的字段。');
    const entries = [...form.getAll('files'), ...form.getAll('file')];
    const sessionRaw = form.get('sessionId');
    const indicesRaw = form.get('frameIndices');
    if (entries.length) {
      if (sessionRaw !== null || indicesRaw !== null) throw invalidInput('图片与抽帧素材只能二选一。');
      if (entries.length > MAX_REFS) throw invalidInput('参考图最多 3 张。');
      const files = [];
      for (const entry of entries) {
        if (!entry || typeof entry === 'string' || typeof entry.arrayBuffer !== 'function') throw invalidInput('参考图格式不正确。');
        if (!entry.size || entry.size > MAX_FLAT_FILE_BYTES) throw fail('media_too_large', 413, '单张参考图不能超过 15 MB。');
        files.push({
          bytes: Buffer.from(await entry.arrayBuffer()),
          filename: safeFilename(entry.name),
          contentType: typeof entry.type === 'string' && entry.type ? entry.type : 'application/octet-stream',
        });
      }
      return { kind: 'files', files };
    }
    if (typeof sessionRaw !== 'string' || !sessionRaw.trim()) throw invalidInput('请选择 1–3 张参考图，或选择抽帧画面。');
    if (indicesRaw === null) throw invalidInput(`请选择 1–${MAX_FRAME_REFS} 张抽帧。`);
    return { kind: 'session', sessionId: sessionRaw.trim(), frameIndices: parseFrameIndices(indicesRaw) };
  }

  async function parseModelShotMultipart(request) {
    const contentType = request.headers['content-type'] || '';
    if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) throw invalidInput('请使用文件上传接口。');
    const body = await readBody(request, MAX_FLAT_BODY_BYTES, '参考图片总大小超过限制。');
    let form;
    try {
      form = await new Request('http://localhost/ai-model-shot', { method: 'POST', headers: { 'Content-Type': contentType }, body }).formData();
    } catch {
      throw invalidInput('上传内容不完整，请重新选择。');
    }
    const allowed = new Set(['files', 'file', 'mediaIds', 'modelId', 'sceneId', 'excludePoseId']);
    if ([...form.keys()].some(key => !allowed.has(key))) throw invalidInput('请求包含不支持的字段。');
    for (const key of ['mediaIds', 'modelId', 'sceneId', 'excludePoseId']) {
      if (form.getAll(key).length > 1) throw invalidInput('请求包含不支持的字段。');
    }
    const modelId = parseModelOptionId(form.get('modelId'), '模特选项');
    const sceneId = parseSceneId(form.get('sceneId'));
    const excludePoseId = parseModelOptionId(form.get('excludePoseId'), '姿势选项');
    const mediaIds = parseMediaIds(form.get('mediaIds'));
    const entries = [...form.getAll('files'), ...form.getAll('file')];
    if (mediaIds.length + entries.length > MAX_REFS) throw invalidInput(`服装参考图最多 ${MAX_REFS} 张。`);
    if (!mediaIds.length && !entries.length) throw invalidInput(`请选择 1–${MAX_REFS} 张服装参考图，或选择抽帧画面。`);
    const files = [];
    for (const entry of entries) {
      if (!entry || typeof entry === 'string' || typeof entry.arrayBuffer !== 'function') throw invalidInput('参考图格式不正确。');
      if (!entry.size || entry.size > MAX_FLAT_FILE_BYTES) throw fail('media_too_large', 413, '单张参考图不能超过 15 MB。');
      files.push({
        bytes: Buffer.from(await entry.arrayBuffer()),
        filename: safeFilename(entry.name),
        contentType: typeof entry.type === 'string' && entry.type ? entry.type : 'application/octet-stream',
      });
    }
    return { kind: 'files', mediaIds, files, modelId, sceneId, excludePoseId };
  }

  async function resolveModelMediaFiles(token, mediaIds) {
    const files = [];
    for (const mediaId of mediaIds) {
      let media;
      try {
        media = await store.mobileGetMedia(token, mediaId);
      } catch (error) {
        if (error instanceof MerchantStoreError && error.code === 'media_not_found') throw invalidInput('素材已失效，请重新选择。');
        throw error;
      }
      const contentType = typeof media?.contentType === 'string' ? media.contentType.toLowerCase() : '';
      const bytes = media?.content instanceof Uint8Array ? Buffer.from(media.content) : null;
      if (!bytes || !bytes.length || !MODEL_MEDIA_TYPE.test(contentType)) {
        throw invalidInput('仅支持 JPEG、PNG 或 WebP 参考图。');
      }
      if (bytes.length > MAX_FLAT_FILE_BYTES) throw fail('media_too_large', 413, '单张参考图不能超过 15 MB。');
      const extension = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
      files.push({ bytes, filename: `media-${files.length + 1}.${extension}`, contentType });
    }
    return files;
  }

  function transformModelOptions(payload) {
    if (!payload || typeof payload !== 'object') {
      throw fail('ai_service_unavailable', 503, 'AI 模特图选项暂不可用，请稍后再试。');
    }
    const models = (Array.isArray(payload.models) ? payload.models : [])
      .filter(item => item && typeof item.id === 'string' && MODEL_OPTION_ID.test(item.id) && typeof item.name === 'string' && item.name.trim())
      .map(item => {
        const version = typeof item.imageVersion === 'string' && MODEL_IMAGE_VERSION.test(item.imageVersion)
          ? item.imageVersion : '';
        return {
          id: item.id,
          name: item.name.trim().slice(0, 20),
          imageUrl: `/api/m/ai/model-options/models/${encodeURIComponent(item.id)}/image${version ? `?v=${version}` : ''}`,
        };
      });
    const scenes = (Array.isArray(payload.scenes) ? payload.scenes : [])
      .filter(item => item && typeof item.id === 'string' && MODEL_OPTION_ID.test(item.id) && typeof item.name === 'string' && item.name.trim())
      .map(item => ({ id: item.id, name: item.name.trim().slice(0, 20) }));
    if (!models.length || !scenes.length) {
      throw fail('ai_service_unavailable', 503, 'AI 模特图选项暂不可用，请稍后再试。');
    }
    return {
      models,
      scenes,
      defaultModelId: models.some(item => item.id === payload.defaultModelId) ? payload.defaultModelId : models[0].id,
      defaultSceneId: scenes.some(item => item.id === payload.defaultSceneId) ? payload.defaultSceneId : scenes[0].id,
      size: '3:4',
    };
  }

  async function resolveSessionInput(input, merchantId) {
    const configuration = studio.connection();
    const studioSessionId = verifySession(input.sessionId, merchantId, configuration.internalToken);
    if (!studioSessionId) throw fail('ai_session_expired', 404, '素材已过期，请重新选择视频。');
    return { studioSessionId, frameIndices: input.frameIndices };
  }

  async function submitFlatLay(token, merchantId, input) {
    let upstream;
    if (input.kind === 'session') {
      const resolved = await resolveSessionInput(input, merchantId);
      upstream = { kind: 'json', payload: { merchantId, sessionId: resolved.studioSessionId, frameIndices: resolved.frameIndices } };
    } else {
      upstream = { kind: 'files', files: input.files };
    }
    const reservation = await store.mobileReserveAiFlatJob(token);
    try {
      let result;
      if (upstream.kind === 'json') {
        result = await studio.request({
          method: 'POST', path: '/api/internal/merchant/flat-lay', context: 'submit', timeoutMs: STUDIO_TIMEOUT_MS,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(upstream.payload),
        });
      } else {
        const form = new FormData();
        form.append('merchantId', merchantId);
        for (const file of upstream.files) {
          form.append('files', new Blob([file.bytes], { type: file.contentType }), file.filename);
        }
        result = await studio.request({
          method: 'POST', path: '/api/internal/merchant/flat-lay', context: 'submit', timeoutMs: STUDIO_TIMEOUT_MS, body: form,
        });
      }
      if (typeof result.jobId !== 'string' || !MOBILE_JOB_ID.test(result.jobId)) {
        throw fail('ai_flat_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
      }
      const attached = await store.mobileAttachAiFlatJob(token, reservation.reservationId, result.jobId);
      return { jobId: result.jobId, status: 'queued', remainingToday: attached.quota.remainingToday };
    } catch (error) {
      try { await store.mobileReleaseAiFlatJob(token, reservation.reservationId); } catch { /* keep original error */ }
      if (error instanceof MerchantStoreError) throw error;
      throw fail('ai_flat_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
    }
  }

  async function submitModelShot(token, merchantId, input) {
    const reservation = await store.mobileReserveAiFlatJob(token);
    try {
      let upstream;
      if (input.kind === 'session') {
        const resolved = await resolveSessionInput(input, merchantId);
        upstream = {
          kind: 'json',
          payload: {
            merchantId,
            sessionId: resolved.studioSessionId,
            frameIndices: resolved.frameIndices,
            ...(input.modelId ? { modelId: input.modelId } : {}),
            sceneId: input.sceneId || DEFAULT_SCENE_ID,
            ...(input.excludePoseId ? { excludePoseId: input.excludePoseId } : {}),
          },
        };
      } else {
        const mediaFiles = await resolveModelMediaFiles(token, input.mediaIds || []);
        upstream = {
          kind: 'files',
          files: [...mediaFiles, ...(input.files || [])],
          modelId: input.modelId,
          sceneId: input.sceneId || DEFAULT_SCENE_ID,
          excludePoseId: input.excludePoseId || '',
        };
      }
      let result;
      if (upstream.kind === 'json') {
        result = await studio.request({
          method: 'POST', path: '/api/internal/merchant/model-shot', context: 'model-submit', timeoutMs: STUDIO_TIMEOUT_MS,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(upstream.payload),
        });
      } else {
        const form = new FormData();
        form.append('merchantId', merchantId);
        if (upstream.modelId) form.append('modelId', upstream.modelId);
        if (upstream.sceneId) form.append('sceneId', upstream.sceneId);
        if (upstream.excludePoseId) form.append('excludePoseId', upstream.excludePoseId);
        for (const file of upstream.files) {
          form.append('files', new Blob([file.bytes], { type: file.contentType }), file.filename);
        }
        result = await studio.request({
          method: 'POST', path: '/api/internal/merchant/model-shot', context: 'model-submit', timeoutMs: STUDIO_TIMEOUT_MS, body: form,
        });
      }
      if (typeof result.jobId !== 'string' || !MOBILE_JOB_ID.test(result.jobId)) {
        throw fail('ai_model_unavailable', 503, 'AI 模特图服务暂不可用，请稍后再试。');
      }
      const attached = await store.mobileAttachAiFlatJob(token, reservation.reservationId, result.jobId);
      const poseId = typeof result.poseId === 'string' && MODEL_OPTION_ID.test(result.poseId) ? result.poseId : '';
      return {
        jobId: result.jobId, status: 'queued', remainingToday: attached.quota.remainingToday,
        ...(poseId ? { poseId } : {}),
      };
    } catch (error) {
      try { await store.mobileReleaseAiFlatJob(token, reservation.reservationId); } catch { /* keep original error */ }
      if (error instanceof MerchantStoreError) throw error;
      throw fail('ai_model_unavailable', 503, 'AI 模特图服务暂不可用，请稍后再试。');
    }
  }

  async function dispatch(request, response, url) {
    if (!isMobileAiPath(url.pathname)) return false;
    requireCapable();
    const path = url.pathname, method = request.method;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) checkMobileOrigin(request, publicOrigin);
    const { token, merchantId } = await sessionFor(request);
    const respond = (status, value) => { sendJson(response, status, value); return true; };

    if (path === '/api/m/ai/quota') {
      if (method !== 'GET') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      return respond(200, await store.mobileGetAiQuota(token));
    }

    if (path === '/api/m/ai/model-options') {
      if (method !== 'GET') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      const result = await studio.request({
        method: 'GET', path: '/api/internal/merchant/model-options',
        timeoutMs: STUDIO_SHORT_TIMEOUT_MS, context: 'options',
      });
      return respond(200, transformModelOptions(result));
    }

    const modelOptionImage = /^\/api\/m\/ai\/model-options\/models\/([^/]+)\/image$/.exec(path);
    if (modelOptionImage) {
      if (!['GET', 'HEAD'].includes(method)) throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      const query = parseQuery(url, ['v']);
      let version = '';
      if (query.v !== undefined) {
        if (!MODEL_IMAGE_VERSION.test(query.v)) throw invalidInput('图片版本无效。');
        version = query.v;
      }
      let modelId;
      try { modelId = decodeURIComponent(modelOptionImage[1]); } catch { throw invalidInput('模特选项无效。'); }
      if (!MODEL_OPTION_ID.test(modelId)) throw invalidInput('模特选项无效。');
      const result = await studio.request({
        method: 'GET',
        path: `/api/internal/merchant/model-options/models/${encodeURIComponent(modelId)}/image${version ? `?v=${version}` : ''}`,
        binary: true, timeoutMs: STUDIO_SHORT_TIMEOUT_MS, context: 'options',
      });
      if (!/^image\//.test(result.contentType)) {
        throw fail('ai_service_unavailable', 503, 'AI 模特图选项暂不可用，请稍后再试。');
      }
      response.writeHead(200, {
        'Content-Type': result.contentType, 'Content-Length': result.bytes.length,
        'Cache-Control': version ? 'private, max-age=31536000, immutable' : 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(method === 'HEAD' ? undefined : result.bytes);
      return true;
    }

    if (path === '/api/m/ai/video-frames/extract') {
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      await requireEnabled(token);
      const query = parseQuery(url, ['targetFrames', 'filename']);
      const targetFrames = query.targetFrames === undefined ? 20 : Number(query.targetFrames);
      if (!Number.isInteger(targetFrames) || targetFrames < MIN_FRAMES || targetFrames > MAX_FRAMES) {
        throw invalidInput(`抽帧数量需为 ${MIN_FRAMES}–${MAX_FRAMES} 的整数。`);
      }
      const filename = safeFilename(query.filename || 'video.mp4');
      if (!/\.(mp4|mov|webm)$/i.test(filename)) throw invalidInput('仅支持 MP4、MOV 或 WebM 视频。');
      const contentType = String(request.headers['content-type'] || '').toLowerCase();
      if (contentType && !contentType.startsWith('video/') && !contentType.startsWith('application/octet-stream')) {
        throw invalidInput('仅支持上传视频文件。');
      }
      const body = await readBody(request, MAX_VIDEO_BYTES, '视频不能超过 18 MB，请更换视频。');
      if (!body.length) throw invalidInput('视频文件为空。');
      const result = await studio.request({
        method: 'POST', path: `/api/video-frames/extract?targetFrames=${targetFrames}&filename=${encodeURIComponent(filename)}`,
        headers: { 'Content-Type': contentType || 'application/octet-stream' }, body, timeoutMs: STUDIO_TIMEOUT_MS, context: 'extract',
      });
      const configuration = studio.connection();
      return respond(200, { session: transformSession(result.session, merchantId, configuration.internalToken) });
    }

    if (path === '/api/m/ai/video-frames/ai-pick') {
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      await requireEnabled(token);
      noQuery(url);
      const payload = await readJson(request);
      if (Object.keys(payload).some(key => key !== 'sessionId') || typeof payload.sessionId !== 'string') {
        throw invalidInput('请选择有效的视频素材。');
      }
      const studioSessionId = verifySession(payload.sessionId, merchantId, studio.connection().internalToken);
      if (!studioSessionId) throw fail('ai_session_expired', 404, '素材已过期，请重新选择视频。');
      const result = await studio.request({
        method: 'POST', path: `/api/video-frames/sessions/${studioSessionId}/ai-pick`,
        timeoutMs: STUDIO_TIMEOUT_MS, context: 'pick',
      });
      const configuration = studio.connection();
      return respond(200, { session: transformSession(result.session ?? result, merchantId, configuration.internalToken) });
    }

    const frameRoute = /^\/api\/m\/ai\/video-frames\/sessions\/([^/]+)\/frames\/(\d+)$/.exec(path);
    if (frameRoute) {
      if (!['GET', 'HEAD'].includes(method)) throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      const query = parseQuery(url, ['variant']);
      const variant = query.variant === undefined ? 'thumb' : query.variant;
      if (!['thumb', 'original'].includes(variant)) throw invalidInput('图片类型不正确。');
      let sessionToken;
      try { sessionToken = decodeURIComponent(frameRoute[1]); } catch { throw fail('ai_session_expired', 404, '素材已过期，请重新选择视频。'); }
      const configuration = studio.connection();
      const studioSessionId = verifySession(sessionToken, merchantId, configuration.internalToken);
      if (!studioSessionId) throw fail('ai_session_expired', 404, '素材已过期，请重新选择视频。');
      const index = Number(frameRoute[2]);
      if (!Number.isSafeInteger(index) || index > 10_000) throw invalidInput('抽帧编号格式不正确。');
      const result = await studio.request({
        method: 'GET', path: `/api/video-frames/sessions/${studioSessionId}/frames/${index}?variant=${variant}`,
        binary: true, timeoutMs: STUDIO_SHORT_TIMEOUT_MS, context: 'session',
      });
      if (!/^image\//.test(result.contentType)) throw fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
      response.writeHead(200, {
        'Content-Type': result.contentType, 'Content-Length': result.bytes.length,
        'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
      });
      response.end(method === 'HEAD' ? undefined : result.bytes);
      return true;
    }

    if (path === '/api/m/ai/pipelines') {
      requirePipelineCapable();
      if (method === 'GET') {
        noQuery(url);
        return respond(200, await store.mobileListAiPipelines(token));
      }
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      const payload = await readJson(request);
      const allowed = ['videoMediaId', 'sourceVideoMediaId', 'imageMediaIds', 'modelId', 'sceneId'];
      if (Object.keys(payload).some(key => !allowed.includes(key))) {
        throw invalidInput('请求包含不支持的字段。');
      }
      if (Object.hasOwn(payload, 'videoMediaId') && Object.hasOwn(payload, 'sourceVideoMediaId')) {
        throw invalidInput('请求包含不支持的字段。');
      }
      const hasVideo = Object.hasOwn(payload, 'videoMediaId') || Object.hasOwn(payload, 'sourceVideoMediaId');
      const hasImages = Object.hasOwn(payload, 'imageMediaIds');
      if (hasVideo === hasImages) throw invalidInput('请选择视频或 1–3 张图片素材。');
      let sourceVideoMediaId = '';
      let imageMediaIds = null;
      if (hasVideo) {
        const value = Object.hasOwn(payload, 'videoMediaId') ? payload.videoMediaId : payload.sourceVideoMediaId;
        if (typeof value !== 'string' || !PIPELINE_ID.test(value)) {
          throw invalidInput('请选择有效的视频素材。');
        }
        sourceVideoMediaId = value;
      } else {
        imageMediaIds = parsePipelineImageIds(payload.imageMediaIds);
      }
      const modelId = parseModelOptionId(payload.modelId, '模特选项');
      const sceneId = parseSceneId(payload.sceneId);
      if (!modelId) throw invalidInput('模特选项无效。');
      const result = await store.mobileCreateAiPipeline(token, hasImages
        ? { imageMediaIds, modelId, sceneId }
        : { sourceVideoMediaId, modelId, sceneId });
      wakePipeline();
      return respond(201, result);
    }

    const pipelineRedraw = /^\/api\/m\/ai\/pipelines\/([^/]+)\/redraw$/.exec(path);
    if (pipelineRedraw) {
      requirePipelineCapable();
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      let pipelineId;
      try { pipelineId = decodeURIComponent(pipelineRedraw[1]); } catch { throw invalidInput('请求参数不正确。'); }
      const payload = await readJson(request);
      if (Object.keys(payload).some(key => !['op', 'modelId', 'sceneId'].includes(key))) {
        throw invalidInput('请求包含不支持的字段。');
      }
      if (!['flat', 'model'].includes(payload.op)) throw invalidInput('请选择有效的重绘类型。');
      const input = { op: payload.op };
      if (Object.hasOwn(payload, 'modelId')) {
        const modelId = parseModelOptionId(payload.modelId, '模特选项');
        if (!modelId) throw invalidInput('模特选项无效。');
        input.modelId = modelId;
      }
      if (Object.hasOwn(payload, 'sceneId')) {
        input.sceneId = parseSceneId(payload.sceneId);
      }
      if (payload.op === 'flat' && (Object.hasOwn(input, 'modelId') || Object.hasOwn(input, 'sceneId'))) {
        throw invalidInput('平拍图重绘不支持切换模特或场景。');
      }
      const result = await store.mobileRedrawAiPipeline(token, pipelineId, input);
      wakePipeline();
      return respond(200, result);
    }

    const pipelineRetry = /^\/api\/m\/ai\/pipelines\/([^/]+)\/retry$/.exec(path);
    if (pipelineRetry) {
      requirePipelineCapable();
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      if (request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) > 0) {
        request.resume();
        throw invalidInput('此操作不接受请求内容。');
      }
      let pipelineId;
      try { pipelineId = decodeURIComponent(pipelineRetry[1]); } catch { throw invalidInput('请求参数不正确。'); }
      const result = await store.mobileRetryAiPipeline(token, pipelineId);
      wakePipeline();
      return respond(200, result);
    }

    const pipelineGet = /^\/api\/m\/ai\/pipelines\/([^/]+)$/.exec(path);
    if (pipelineGet) {
      requirePipelineCapable();
      if (method !== 'GET') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      let pipelineId;
      try { pipelineId = decodeURIComponent(pipelineGet[1]); } catch { throw invalidInput('请求参数不正确。'); }
      return respond(200, await store.mobileGetAiPipeline(token, pipelineId));
    }

    if (path === '/api/m/ai/flat-lay') {
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      const contentType = String(request.headers['content-type'] || '').toLowerCase();
      let input;
      if (contentType.startsWith('multipart/form-data')) {
        input = await parseFlatLayMultipart(request);
      } else if (contentType.startsWith('application/json')) {
        const payload = await readJson(request);
        if (Object.keys(payload).some(key => !['sessionId', 'frameIndices'].includes(key))) {
          throw invalidInput('请求包含不支持的字段。');
        }
        if (typeof payload.sessionId !== 'string' || !payload.sessionId.trim() || !Array.isArray(payload.frameIndices)) {
          throw invalidInput(`请选择 1–${MAX_FRAME_REFS} 张抽帧，或上传参考图。`);
        }
        input = { kind: 'session', sessionId: payload.sessionId.trim(), frameIndices: parseFrameIndices(payload.frameIndices) };
      } else {
        throw invalidInput('请使用文件上传或抽帧选择。');
      }
      return respond(200, await submitFlatLay(token, merchantId, input));
    }

    if (path === '/api/m/ai/model-shot') {
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      const contentType = String(request.headers['content-type'] || '').toLowerCase();
      let input;
      if (contentType.startsWith('multipart/form-data')) {
        input = await parseModelShotMultipart(request);
      } else if (contentType.startsWith('application/json')) {
        const payload = await readJson(request);
        const allowed = ['sessionId', 'frameIndices', 'modelId', 'sceneId', 'mediaIds', 'excludePoseId'];
        if (Object.keys(payload).some(key => !allowed.includes(key))) {
          throw invalidInput('请求包含不支持的字段。');
        }
        const modelId = parseModelOptionId(payload.modelId, '模特选项');
        const sceneId = parseSceneId(payload.sceneId);
        const excludePoseId = parseModelOptionId(payload.excludePoseId, '姿势选项');
        const hasSession = payload.sessionId !== undefined;
        const hasMedia = payload.mediaIds !== undefined;
        if (hasSession && hasMedia) throw invalidInput('图片与抽帧素材只能二选一。');
        if (hasSession) {
          if (typeof payload.sessionId !== 'string' || !payload.sessionId.trim() || !Array.isArray(payload.frameIndices)) {
            throw invalidInput(`请选择 1–${MAX_FRAME_REFS} 张抽帧，或上传参考图。`);
          }
          input = {
            kind: 'session', sessionId: payload.sessionId.trim(),
            frameIndices: parseFrameIndices(payload.frameIndices), modelId, sceneId, excludePoseId,
          };
        } else if (hasMedia) {
          if (payload.frameIndices !== undefined) throw invalidInput('图片与抽帧素材只能二选一。');
          const mediaIds = parseMediaIds(payload.mediaIds);
          if (!mediaIds.length) throw invalidInput(`请选择 1–${MAX_REFS} 张服装参考图，或选择抽帧画面。`);
          input = { kind: 'files', mediaIds, files: [], modelId, sceneId, excludePoseId };
        } else {
          throw invalidInput(`请选择 1–${MAX_REFS} 张服装参考图，或选择抽帧画面。`);
        }
      } else {
        throw invalidInput('请使用文件上传或抽帧选择。');
      }
      return respond(200, await submitModelShot(token, merchantId, input));
    }

    const jobImage = /^\/api\/m\/ai\/jobs\/([^/]+)\/image$/.exec(path);
    if (jobImage) {
      if (!['GET', 'HEAD'].includes(method)) throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      const query = parseQuery(url, ['variant']);
      const variant = query.variant === undefined ? 'original' : query.variant;
      if (!['original', 'thumb'].includes(variant)) throw invalidInput('图片类型不正确。');
      let jobId;
      try { jobId = decodeURIComponent(jobImage[1]); } catch { throw fail('ai_job_not_found', 404, 'AI 平拍任务不存在。'); }
      await store.mobileGetAiFlatJob(token, jobId);
      const result = await studio.request({
        method: 'GET', path: `/api/internal/merchant/jobs/${jobId}/image?merchantId=${encodeURIComponent(merchantId)}&variant=${variant}`,
        binary: true, timeoutMs: STUDIO_SHORT_TIMEOUT_MS, context: 'job',
      });
      if (!/^image\//.test(result.contentType)) throw fail('ai_service_unavailable', 503, 'AI 平拍服务暂不可用，请稍后再试。');
      response.writeHead(200, {
        'Content-Type': result.contentType, 'Content-Length': result.bytes.length,
        'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
      });
      response.end(method === 'HEAD' ? undefined : result.bytes);
      return true;
    }

    const jobStatus = /^\/api\/m\/ai\/jobs\/([^/]+)$/.exec(path);
    if (jobStatus) {
      if (method !== 'GET') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      let jobId;
      try { jobId = decodeURIComponent(jobStatus[1]); } catch { throw fail('ai_job_not_found', 404, 'AI 平拍任务不存在。'); }
      await store.mobileGetAiFlatJob(token, jobId);
      let upstream;
      try {
        upstream = await studio.request({
          method: 'GET', path: `/api/internal/merchant/jobs/${jobId}?merchantId=${encodeURIComponent(merchantId)}`,
          timeoutMs: STUDIO_SHORT_TIMEOUT_MS, context: 'job',
        });
      } catch (error) {
        if (error instanceof MerchantStoreError && error.code === 'ai_job_not_found') {
          const refunded = await store.mobileRefundAiFlatJob(token, jobId);
          return respond(200, {
            jobId, status: 'failed', error: '生成任务已失效，请重新提交。', remainingToday: refunded.quota.remainingToday,
          });
        }
        throw error;
      }
      const status = ['queued', 'running', 'succeeded', 'failed'].includes(upstream.status) ? upstream.status : 'failed';
      if (status === 'failed') {
        const refunded = await store.mobileRefundAiFlatJob(token, jobId);
        const errorText = typeof upstream.error === 'string' && upstream.error.trim()
          ? upstream.error.trim().slice(0, 500) : '生成失败，请重新生成。';
        return respond(200, { jobId, status, error: errorText, remainingToday: refunded.quota.remainingToday });
      }
      const quota = await store.mobileGetAiQuota(token);
      return respond(200, { jobId, status, remainingToday: quota.remainingToday });
    }

    if (path === '/api/m/ai/garment-name') {
      if (method !== 'POST') throw fail('mobile_method_not_allowed', 405, '请求方法不支持。');
      noQuery(url);
      const payload = await readJson(request);
      const keys = Object.keys(payload);
      const hasJob = keys.length === 1 && keys[0] === 'jobId' && typeof payload.jobId === 'string' && payload.jobId.trim();
      const hasMedia = keys.length === 1 && keys[0] === 'mediaId' && typeof payload.mediaId === 'string' && payload.mediaId.trim();
      if (!hasJob && !hasMedia) throw invalidInput('请选择要写文案的款式图片。');
      let result;
      if (hasJob) {
        await store.mobileGetAiFlatJob(token, payload.jobId);
        result = await studio.request({
          method: 'POST', path: '/api/ai/garment-name', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ merchantId, jobId: payload.jobId }), timeoutMs: STUDIO_TIMEOUT_MS, context: 'garment',
        });
      } else {
        await requireEnabled(token);
        const media = await store.mobileGetMedia(token, payload.mediaId.trim());
        const contentType = typeof media?.contentType === 'string' ? media.contentType.toLowerCase() : '';
        const bytes = media?.content instanceof Uint8Array ? Buffer.from(media.content) : null;
        if (!bytes || !bytes.length || !/^image\/(jpeg|png|webp|gif|avif)$/.test(contentType)) {
          throw invalidInput('仅支持对图片生成文案。');
        }
        if (bytes.length > 30 * 1024 * 1024) throw fail('media_too_large', 413, '图片不能超过 30 MB。');
        const extension = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp'
          : contentType === 'image/gif' ? 'gif' : contentType === 'image/avif' ? 'avif' : 'jpg';
        const form = new FormData();
        form.append('file', new Blob([bytes], { type: contentType }), `garment.${extension}`);
        result = await studio.request({
          method: 'POST', path: '/api/ai/garment-name', body: form, timeoutMs: STUDIO_TIMEOUT_MS, context: 'garment',
        });
      }
      const name = typeof result.name === 'string' ? result.name.trim().slice(0, 100) : '';
      const sellingPoint = typeof result.sellingPoint === 'string' ? result.sellingPoint.trim().slice(0, 1000) : '';
      const tags = Array.isArray(result.tags) ? result.tags.filter(tag => typeof tag === 'string' && tag.trim()).map(tag => tag.trim().slice(0, 20)).slice(0, 4) : [];
      if (!name) throw fail('ai_service_unavailable', 503, 'AI 写文案暂不可用，请稍后再试。');
      return respond(200, { name, sellingPoint, tags });
    }

    throw fail('route_not_found', 404, '找不到接口。');
  }

  return async (request, response, url) => {
    try {
      return await dispatch(request, response, url);
    } catch (error) {
      if (error?.code === 'mobile_session_required') {
        response.setHeader('Set-Cookie', mobileCookieHeaders(request, '', undefined, publicOrigin));
      }
      throw error;
    }
  };
}
