import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const ENDPOINT = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send';

export function normalizeWeComWebhook(input) {
  if (typeof input !== 'string' || input.length > 512) return null;
  try {
    const url = new URL(input.trim());
    const key = url.searchParams.get('key');
    if (url.origin !== 'https://qyapi.weixin.qq.com' || url.pathname !== '/cgi-bin/webhook/send'
      || url.username || url.password || url.hash || url.searchParams.size !== 1
      || !/^[A-Za-z0-9_-]{16,128}$/.test(key ?? '')) return null;
    return ENDPOINT + '?key=' + key;
  } catch {
    return null;
  }
}

export function createWeComCredentials(encryptionKey) {
  if (encryptionKey === undefined) return null;
  if (typeof encryptionKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encryptionKey)
    || Buffer.from(encryptionKey, 'base64url').toString('base64url') !== encryptionKey) {
    throw new Error('CARD_WECOM_ENCRYPTION_KEY 需要使用 32 字节的 base64url 密钥。');
  }
  const key = Buffer.from(encryptionKey, 'base64url');
  const context = (merchantId, bindingId) => Buffer.from(merchantId + '\0' + bindingId);
  return {
    rateKey(webhook) {
      return 'wecom:' + createHmac('sha256', key).update('card-wecom-rate\0').update(webhook).digest('hex');
    },
    seal(webhook, merchantId, bindingId) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(context(merchantId, bindingId));
      const encrypted = Buffer.concat([cipher.update(webhook, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
    },
    open(secret, merchantId, bindingId) {
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, secret.subarray(0, 12));
        decipher.setAAD(context(merchantId, bindingId));
        decipher.setAuthTag(secret.subarray(12, 28));
        return Buffer.concat([decipher.update(secret.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

export function createWeComWebhookSender({ getWebhook, fetchImpl = fetch }) {
  return async ({ destination, message, signal }) => {
    let webhook;
    try {
      webhook = normalizeWeComWebhook(await getWebhook(destination.bindingId, destination.merchantId));
      if (!webhook) return { outcome: 'failed' };
    } catch {
      return { outcome: 'failed' };
    }
    try {
      const response = await fetchImpl(webhook, {
        method: 'POST', redirect: 'manual', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: message } }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429) return { outcome: 'retry' };
        return { outcome: response.status === 408 || response.status >= 500 ? 'unknown' : 'failed' };
      }
      const result = await response.json();
      if (result.errcode === 0) return { outcome: 'delivered' };
      if (result.errcode === -1 || result.errcode === 45009) return { outcome: 'retry' };
      return { outcome: Number.isInteger(result.errcode) ? 'failed' : 'unknown' };
    } catch {
      return { outcome: 'unknown' };
    }
  };
}
