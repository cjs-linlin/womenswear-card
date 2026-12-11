const { request } = require('./api');

function ownerPath(context, path) {
  if (!context || typeof context.merchantId !== 'string' || !/^[\w-]{1,128}$/.test(context.merchantId)
    || typeof context.sessionToken !== 'string' || !context.sessionToken) throw new Error('登录信息已失效，请重新登录。');
  return `/api/merchants/${encodeURIComponent(context.merchantId)}/${path}`;
}
function ownerRequest(context, path, options = {}) {
  return request(ownerPath(context, path), { ...options, token: context.sessionToken });
}
const readConfig = (context, options) => ownerRequest(context, 'company/ui-config', options);
const getHome = (context, options) => ownerRequest(context, 'company/home', options);
function saveHomeModule(context, key, body, options) {
  if (!['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'].includes(key)) return Promise.reject(new Error('首页模块不存在。'));
  return ownerRequest(context, `company/home/${key}`, { ...options, method: 'PUT', data: body });
}
const saveHomeLayout = (context, body, options) => ownerRequest(context, 'company/home/layout', { ...options, method: 'PUT', data: body });
const saveContactMode = (context, body, options) => ownerRequest(context, 'company/contact/mode', { ...options, method: 'PUT', data: body });
const getContact = (context, options) => ownerRequest(context, 'company/contact?schemaVersion=2', options);
const mediaUsage = (context, options) => ownerRequest(context, 'media/usage', options);
module.exports = { ownerRequest, readConfig, getHome, saveHomeModule, saveHomeLayout, saveContactMode, getContact, mediaUsage };
