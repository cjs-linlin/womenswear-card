import { readFile } from 'node:fs/promises';

const ENDPOINT = 'https://api.weixin.qq.com/sns/jscode2session';
const MAX_RESPONSE_BYTES = 32 * 1024;
const validAppId = value => typeof value === 'string' && /^wx[0-9a-fA-F]{16}$/.test(value);
const validSecret = value => typeof value === 'string' && /^[0-9a-f]{32}$/i.test(value);
const validCode = value => typeof value === 'string' && value.length > 0 && value.length <= 512
  && !/[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value);
const validOpenId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

const ERRORS = Object.freeze({
  invalid_wechat_code: [400, '微信登录未完成，请重新登录。'],
  wechat_code_expired: [401, '微信登录已失效，请重新登录。'],
  wechat_configuration_error: [503, '登录服务暂不可用，请稍后重试。'],
  wechat_rate_limited: [429, '登录操作频繁，请稍后重试。'],
  wechat_unavailable: [503, '登录服务暂不可用，请稍后重试。'],
});

export class WechatLoginError extends Error {
  constructor(code) {
    const safeCode = typeof code === 'string' && Object.hasOwn(ERRORS, code) ? code : 'wechat_unavailable';
    const [status, message] = ERRORS[safeCode];
    super(message);
    this.name = 'WechatLoginError';
    this.status = status;
    this.code = safeCode;
  }
}

function validateConfiguration(configuration, expectedAppId) {
  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)
    || !validAppId(configuration.appId) || !validSecret(configuration.appSecret)
    || (expectedAppId !== undefined && (!validAppId(expectedAppId) || configuration.appId !== expectedAppId))) {
    throw new WechatLoginError('wechat_configuration_error');
  }
  return { appId: configuration.appId, appSecret: configuration.appSecret };
}

export async function readWechatConfiguration(filename, options = {}) {
  try {
    const { expectedAppId } = options;
    const source = await readFile(filename, 'utf8');
    if (Buffer.byteLength(source, 'utf8') > MAX_RESPONSE_BYTES) throw new WechatLoginError('wechat_configuration_error');
    return validateConfiguration(JSON.parse(source), expectedAppId);
  } catch {
    // Neither filesystem paths nor JSON parse errors may disclose private configuration.
    throw new WechatLoginError('wechat_configuration_error');
  }
}

function providerError(errcode) {
  if ([40029, 40163].includes(errcode)) return new WechatLoginError('wechat_code_expired');
  if ([45009, 45011].includes(errcode)) return new WechatLoginError('wechat_rate_limited');
  if ([40001, 40013, 40125, 40164, 41002, 41004].includes(errcode)) {
    return new WechatLoginError('wechat_configuration_error');
  }
  return new WechatLoginError('wechat_unavailable');
}

export function createWechatCodeExchange(options = {}) {
  let appId, appSecret, fetchImpl, timeoutMs;
  try {
    ({ appId, appSecret, fetchImpl = globalThis.fetch, timeoutMs = 5000 } = options);
    validateConfiguration({ appId, appSecret });
    if (typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000) {
      throw new WechatLoginError('wechat_configuration_error');
    }
  } catch {
    throw new WechatLoginError('wechat_configuration_error');
  }

  const exchange = async (code) => {
    if (!validCode(code)) throw new WechatLoginError('invalid_wechat_code');
    const controller = new AbortController();
    let response;
    let reader;
    let timeout;
    const cancelBody = () => {
      try {
        const pending = reader ? reader.cancel() : response?.body?.cancel();
        pending?.catch(() => {});
      } catch {
        // Cancellation is best effort and must not replace the controlled login error.
      }
    };

    const request = async () => {
      const parameters = new URLSearchParams({ appid: appId, secret: appSecret, js_code: code, grant_type: 'authorization_code' });
      response = await fetchImpl(ENDPOINT + '?' + parameters, {
        method: 'GET', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json' },
      });
      if (controller.signal.aborted) {
        cancelBody();
        throw new WechatLoginError('wechat_unavailable');
      }
      if (response?.status === 429) throw new WechatLoginError('wechat_rate_limited');
      if (!response || !Number.isInteger(response.status) || response.status < 200 || response.status >= 300
        || response.redirected) throw new WechatLoginError('wechat_unavailable');
      const contentLength = response.headers?.get('content-length');
      if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > MAX_RESPONSE_BYTES) {
        throw new WechatLoginError('wechat_unavailable');
      }
      reader = response.body?.getReader();
      if (!reader) throw new WechatLoginError('wechat_unavailable');
      const chunks = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (controller.signal.aborted) throw new WechatLoginError('wechat_unavailable');
        if (done) break;
        if (!(value instanceof Uint8Array)) throw new WechatLoginError('wechat_unavailable');
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) throw new WechatLoginError('wechat_unavailable');
        chunks.push(Buffer.from(value));
      }
      reader.releaseLock();
      reader = undefined;
      const result = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new WechatLoginError('wechat_unavailable');
      if (Object.hasOwn(result, 'errcode')) {
        if (!Number.isInteger(result.errcode)) throw new WechatLoginError('wechat_unavailable');
        if (result.errcode !== 0) throw providerError(result.errcode);
      }
      if (!validOpenId(result.openid)) throw new WechatLoginError('wechat_unavailable');
      return { openId: result.openid };
    };

    try {
      // One deadline covers fetch and the complete bounded response body, even for a fetch implementation ignoring abort.
      return await Promise.race([
        new Promise((_, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(new WechatLoginError('wechat_unavailable'));
          }, timeoutMs);
        }),
        request(),
      ]);
    } catch (error) {
      if (error instanceof WechatLoginError) throw error;
      throw new WechatLoginError('wechat_unavailable');
    } finally {
      clearTimeout(timeout);
      controller.abort();
      cancelBody();
    }
  };
  Object.defineProperty(exchange, 'appId', { value: appId, enumerable: true });
  return exchange;
}
