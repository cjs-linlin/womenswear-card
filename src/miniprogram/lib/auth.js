const { request } = require('./api');

const SESSION_KEY = 'enterprise-card:merchant-session:v1';
const unavailable = () => new Error('暂时无法登录，请稍后重试。');

function validToken(token) {
  return typeof token === 'string' && token.length >= 32 && token.length <= 4096 && !/\s/.test(token);
}

function validateMerchant(merchant) {
  if (merchant === null) return null;
  if (!merchant || typeof merchant.id !== 'string' || !/^[\w-]{1,128}$/.test(merchant.id)
    || typeof merchant.enabled !== 'boolean') throw unavailable();
  return merchant;
}

function clearMerchantSession(expectedToken) {
  try {
    if (expectedToken && wx.getStorageSync?.(SESSION_KEY)?.token !== expectedToken) return;
    wx.removeStorageSync?.(SESSION_KEY);
  } catch { /* Login can continue without persistent storage. */ }
}

function saveSession(session) {
  try { wx.setStorageSync?.(SESSION_KEY, { token: session.token, expiresAt: session.expiresAt }); }
  catch { /* The verified session remains available in memory. */ }
}

function loginCode() {
  if (typeof wx.login !== 'function') return Promise.reject(unavailable());
  return new Promise((resolve, reject) => wx.login({
    timeout: 10000,
    success({ code }) { if (typeof code === 'string' && code.trim()) resolve(code); else reject(unavailable()); },
    fail() { reject(new Error('微信登录未完成，请重试。')); },
  }));
}

async function loginWithWeChat(isCurrent = () => true) {
  const code = await loginCode();
  if (!isCurrent()) return null;
  let session;
  try { session = await request('/api/auth/wechat', { method: 'POST', data: { code } }); }
  catch (error) {
    if (!isCurrent()) return null;
    if (error.status === 403) throw new Error('工作台已停用，请联系管理员。');
    throw unavailable();
  }
  if (!isCurrent()) return null;
  if (!session || !validToken(session.token) || !Number.isFinite(Date.parse(session.expiresAt))
    || Date.parse(session.expiresAt) <= Date.now()) throw unavailable();
  const verified = { token: session.token, expiresAt: session.expiresAt, merchant: validateMerchant(session.merchant) };
  if (verified.merchant?.enabled !== false) saveSession(verified);
  return verified;
}

async function restoreMerchantSession(isCurrent = () => true) {
  if (!isCurrent()) return null;
  let saved;
  try { saved = wx.getStorageSync?.(SESSION_KEY); } catch { return null; }
  if (!saved) return null;
  if (!validToken(saved.token) || !Number.isFinite(Date.parse(saved.expiresAt)) || Date.parse(saved.expiresAt) <= Date.now()) {
    clearMerchantSession(saved.token);
    return null;
  }
  try {
    const result = await request('/api/auth/session', { token: saved.token });
    if (!isCurrent()) return null;
    const session = { token: saved.token, expiresAt: saved.expiresAt, merchant: validateMerchant(result?.merchant) };
    if (session.merchant?.enabled === false) {
      clearMerchantSession(saved.token);
      throw Object.assign(new Error('工作台已停用，请联系管理员。'), { status: 403 });
    }
    return session;
  } catch (error) {
    if (!isCurrent()) return null;
    clearMerchantSession(saved.token);
    if (error.status === 401) return null;
    if (error.status === 403) throw new Error('工作台已停用，请联系管理员。');
    throw unavailable();
  }
}

function redeemMerchantInvite(token, code) {
  return request('/api/auth/invite', { method: 'POST', token, data: { code } });
}

module.exports = { loginWithWeChat, restoreMerchantSession, redeemMerchantInvite, clearMerchantSession };
