// All supported builds share the verified HTTPS service.
const API_ORIGIN = 'https://card.zisen.work';

function developmentApi() {
  try {
    const device = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync();
    const account = wx.getAccountInfoSync ? wx.getAccountInfoSync() : {};
    const version = account.miniProgram && account.miniProgram.envVersion;
    if (version === 'trial' || version === 'release') return API_ORIGIN;
    if (version && version !== 'develop') return '';
    if (device.platform === 'devtools') return API_ORIGIN;
    return version === 'develop' && ['ios', 'android'].includes(device.platform) ? API_ORIGIN : '';
  } catch {
    return '';
  }
}

const { publicationRequest, tokenNamespace } = require('./publication-operation');
let currentWx, protocols = new Map(), ownerScopes = new Map();
// The mini program can authenticate, bind an invite and forward an existing
// saved card. Content authoring is available only in the independent Web app.
function permittedRequest(path, { method = 'GET', data } = {}) {
  if (method === 'GET' || method === 'HEAD') return true;
  if (method === 'POST' && ['/api/auth/wechat', '/api/auth/invite'].includes(path)) return true;
  const template = /^\/api\/merchants\/[\w-]+\/cards\/templates\/[\w-]+/;
  if (method === 'POST' && new RegExp(template.source + '/publish$').test(path)) return data === undefined;
  if (method === 'POST' && new RegExp(template.source + '/operations$').test(path)) return data?.operation === 'publish' && Object.keys(data).length === 1;
  // Abort only a pending forward receipt after an authoritative conflict.
  return method === 'DELETE' && new RegExp(template.source + '/operations/[0-9a-f-]{36}\\?operation=publish&').test(path);
}
function rawRequest(path, { method = 'GET', token, data, timeout = 8000, onTask, extraHeaders } = {}) {
  if (!permittedRequest(path, {method, data})) return Promise.reject(new Error('内容管理请使用网页版后台。'));
  const origin = developmentApi();
  if (!origin) {
    return Promise.reject(new Error('服务暂不可用，请稍后重试。'));
  }

  if (currentWx !== wx) { currentWx = wx; protocols = new Map(); ownerScopes = new Map(); }
  const header = { ...extraHeaders };
  if (token) header.Authorization = `Bearer ${token}`;
  if (data !== undefined) header['Content-Type'] = 'application/json';

  return new Promise((resolve, reject) => {
    const task = wx.request({
      url: origin + path,
      method,
      header,
      data,
      timeout,
      success(response) {
        const protocol = Object.entries(response.header || {}).find(([key]) => key.toLowerCase() === 'x-card-publication-protocol')?.[1];
        if (protocol === 'v2') protocols.set(origin, 'v2');
        const ownerScope = Object.entries(response.header || {}).find(([key]) => key.toLowerCase() === 'x-card-owner-scope')?.[1];
        const sessionToken = token || (path === '/api/auth/wechat' ? response.data?.token : undefined);
        if (response.statusCode >= 200 && response.statusCode < 300 && /^[0-9a-f]{64}$/.test(ownerScope || '')
          && typeof sessionToken === 'string' && /^[A-Za-z0-9_-]{43}$/.test(sessionToken)) {
          ownerScopes.set(origin + ':' + tokenNamespace(sessionToken), ownerScope);
        }
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(response.data);
          return;
        }
        const details = response.data && response.data.error;
        const message = details && details.message;
        const error = new Error(message || '请求失败，请重试。');
        error.status = response.statusCode;
        error.code = details && details.code;
        reject(error);
      },
      fail() {
        reject(new Error('暂时无法连接，请稍后重试。'));
      },
    });
    onTask?.(task);
  });
}

async function request(path, options = {}) {
  if (currentWx !== wx) { currentWx = wx; protocols = new Map(); ownerScopes = new Map(); }
  const publication = options.method === 'POST' && /^\/api\/merchants\/[^/]+\/cards\/templates\/[^/]+\/publish$/.test(path);
  const origin = developmentApi();
  const publish = async () => {
    const scopeKey = origin + ':' + tokenNamespace(options.token);
    if (!ownerScopes.has(scopeKey)) await rawRequest('/api/auth/session', { token: options.token, onTask: options.onTask });
    const ownerScope = ownerScopes.get(scopeKey);
    if (!ownerScope) throw new Error('发布身份核对未完成，请稍后重试。');
    return publicationRequest(rawRequest,origin,path,{...options,ownerScope,timeout:options.timeout ?? 55_000});
  };
  if (publication && protocols.get(origin) === 'v2') return publish();
  try { return await rawRequest(path, options); }
  catch (error) {
    if (publication && error.status === 428 && error.code === 'publication_prepare_required') {
      protocols.set(origin, 'v2');
      return publish();
    }
    throw error;
  }
}

module.exports = { developmentApi, request };
