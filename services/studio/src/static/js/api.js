// 与本地 / 云端 FastAPI 服务通信的最小客户端（同源；本地带会话令牌头，云端由前置代理注入内部令牌）。
const token = () => (typeof window !== 'undefined' && window.__ST_TOKEN__) || '';
const basePath = () => {
  const raw = (typeof window !== 'undefined' && window.__ST_BASE_PATH__) || '';
  return String(raw).replace(/\/+$/, '');
};

export function withBase(path) {
  return basePath() + path;
}

export class ApiError extends Error {
  constructor(message, code = 'REQUEST_FAILED', status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function request(method, path, { json, form } = {}) {
  const headers = {};
  if (token()) headers['X-ST-Token'] = token();
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  let response;
  try {
    response = await fetch(withBase(path), { method, headers, body });
  } catch (error) {
    throw new ApiError('无法连接生图工作台服务，请确认启动器或容器仍在运行', 'NETWORK_ERROR', 0);
  }
  let data = null;
  try { data = await response.json(); } catch { /* 非 JSON 响应 */ }
  if (!response.ok || (data && data.error)) {
    const detail = data && data.error ? data.error : {};
    throw new ApiError(detail.message || `请求失败（${response.status}）`, detail.code || 'REQUEST_FAILED', response.status);
  }
  return data;
}

export const api = {
  getState: () => request('GET', '/api/state'),
  updateSettings: (payload) => request('PUT', '/api/settings', { json: payload }),
  setSecret: (channel, apiKey) => request('PUT', '/api/secrets', { json: { channel, apiKey } }),
  setVisionKey: (apiKey) => request('PUT', '/api/vision/key', { json: { apiKey } }),
  probeChannel: (payload) => request('POST', '/api/settings/probe', { json: payload }),
  probeVision: (payload) => request('POST', '/api/settings/vision-probe', { json: payload }),
  openDataDirectory: () => request('POST', '/api/data/open-directory'),

  createPreset: (payload) => request('POST', '/api/presets', { json: payload }),
  updatePreset: (id, payload) => request('PUT', `/api/presets/${encodeURIComponent(id)}`, { json: payload }),
  deletePreset: (id) => request('DELETE', `/api/presets/${encodeURIComponent(id)}`),

  createCategory: (name) => request('POST', '/api/categories', { json: { name } }),
  renameCategory: (oldName, newName) => request('POST', '/api/categories/rename', { json: { oldName, newName } }),
  deleteCategory: (name) => request('POST', '/api/categories/delete', { json: { name } }),

  uploadAsset: (form) => request('POST', '/api/assets', { form }),
  updateAsset: (id, payload) => request('PATCH', `/api/assets/${encodeURIComponent(id)}`, { json: payload }),
  deleteAsset: (id) => request('DELETE', `/api/assets/${encodeURIComponent(id)}`),

  uploadRef: (form) => request('POST', '/api/refs', { form }),
  createSession: () => request('POST', '/api/sessions'),
  importOriginal: (form) => request('POST', '/api/history/import', { form }),
  deleteHistory: (id) => request('DELETE', `/api/history/${encodeURIComponent(id)}`),
  generate: (payload) => request('POST', '/api/generate', { json: payload }),
  listJobs: () => request('GET', '/api/jobs'),
  getJob: (id) => request('GET', `/api/jobs/${encodeURIComponent(id)}`),
  cancelJob: (id) => request('POST', `/api/jobs/${encodeURIComponent(id)}/cancel`),
  dismissJob: (id) => request('POST', `/api/jobs/${encodeURIComponent(id)}/dismiss`),

  pickVideoFrames: (sessionId) => request('POST', `/api/video-frames/sessions/${encodeURIComponent(sessionId)}/ai-pick`, { json: {} }),
  saveFramePack: (payload) => request('POST', '/api/frame-packs', { json: payload }),
  getFramePack: (id) => request('GET', `/api/frame-packs/${encodeURIComponent(id)}`),
  deleteFramePack: (id) => request('DELETE', `/api/frame-packs/${encodeURIComponent(id)}`),
  fillRefsFromFramePack: (id, indices) => request('POST', `/api/frame-packs/${encodeURIComponent(id)}/to-refs`, { json: { indices } }),
};

export function uploadVideoFile(file, targetFrames, { onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const query = 'targetFrames=' + encodeURIComponent(targetFrames)
      + '&filename=' + encodeURIComponent(file.name || 'video.mp4');
    xhr.open('POST', withBase('/api/video-frames/extract?' + query));
    if (token()) xhr.setRequestHeader('X-ST-Token', token());
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !onProgress) return;
      const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      onProgress(percent);
    };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* 非 JSON 响应 */ }
      if (xhr.status >= 200 && xhr.status < 300 && data && !data.error) {
        resolve(data);
        return;
      }
      const detail = data && data.error ? data.error : {};
      reject(new ApiError(detail.message || `视频处理失败（${xhr.status}）`, detail.code || 'REQUEST_FAILED', xhr.status));
    };
    xhr.onerror = () => reject(new ApiError('无法连接生图工作台服务，视频上传失败', 'NETWORK_ERROR', 0));
    xhr.onabort = () => reject(new ApiError('已取消视频上传', 'ABORTED', 0));
    xhr.send(file);
  });
}

export function assetThumbUrl(id) { return withBase(`/api/thumbs/assets/${encodeURIComponent(id)}`); }
export function assetImageUrl(id) { return withBase(`/api/images/assets/${encodeURIComponent(id)}`); }
export function historyThumbUrl(id) { return withBase(`/api/thumbs/history/${encodeURIComponent(id)}`); }
export function historyImageUrl(id) { return withBase(`/api/images/history/${encodeURIComponent(id)}`); }
export function refThumbUrl(id) { return withBase(`/api/thumbs/refs/${encodeURIComponent(id)}`); }
export function refImageUrl(id) { return withBase(`/api/images/refs/${encodeURIComponent(id)}`); }
