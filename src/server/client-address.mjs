import { isIP } from 'node:net';

// Rate-limit bucket key. Behind CloudBase CloudRun the TCP peer is the gateway,
// so every visitor would share one bucket. Only when CARD_TRUSTED_PROXY=1 is
// configured does the right-most X-Forwarded-For entry get used: the trusted
// gateway appends the real peer last, so client-supplied left entries cannot
// rotate the bucket.
export function resolveClientAddress(request, { trustProxy = false } = {}) {
  const socketAddress = request?.socket?.remoteAddress;
  const fallback = typeof socketAddress === 'string' && socketAddress.length > 0 ? socketAddress : 'unknown';
  if (!trustProxy) return fallback;
  const header = request?.headers?.['x-forwarded-for'];
  if (header === undefined) return fallback;
  const values = Array.isArray(header) ? header : [header];
  let candidate = null;
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const part of value.split(',')) {
      const entry = part.trim();
      if (entry) candidate = entry;
    }
  }
  if (candidate !== null && isIP(candidate) !== 0) return candidate;
  return fallback;
}

// Light hotlink guard for visitor media. Missing/empty Referer is always
// allowed so in-app browsers (WeChat), Safari and private mode keep working.
// A present Referer must be http(s) and its host must equal the request Host.
export function isMediaRefererAllowed(request) {
  const raw = request?.headers?.referer;
  if (raw === undefined || raw === '') return true;
  if (typeof raw !== 'string') return false;
  let referer;
  try { referer = new URL(raw); } catch { return false; }
  if (referer.protocol !== 'http:' && referer.protocol !== 'https:') return false;
  const host = request?.headers?.host;
  if (typeof host !== 'string' || !host) return false;
  return referer.host.toLowerCase() === host.toLowerCase();
}
