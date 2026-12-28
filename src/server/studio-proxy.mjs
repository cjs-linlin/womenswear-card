import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

export const STUDIO_BASE_PATH = '/admin/studio';
export const STUDIO_UPSTREAM_TIMEOUT_MS = 300_000;

const DISABLED_CONFIGURATION = Object.freeze({ enabled: false });
const REQUEST_BLOCKED_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'transfer-encoding', 'upgrade', 'host', 'cookie', 'authorization', 'proxy-authorization',
  'origin', 'referer', 'expect', 'x-studio-internal-token',
]);
const RESPONSE_BLOCKED_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'transfer-encoding', 'upgrade',
]);

export function isStudioPath(pathname) {
  return pathname === STUDIO_BASE_PATH || pathname.startsWith(STUDIO_BASE_PATH + '/');
}

// The studio integration is optional: absent or incomplete values simply keep
// the submodule disabled, so the core card service still starts normally.
export function readStudioConfiguration(environment = process.env) {
  const rawUrl = typeof environment?.STUDIO_UPSTREAM_URL === 'string' ? environment.STUDIO_UPSTREAM_URL.trim() : '';
  const internalToken = typeof environment?.STUDIO_INTERNAL_TOKEN === 'string' ? environment.STUDIO_INTERNAL_TOKEN.trim() : '';
  if (!rawUrl || !internalToken || !/^[\x21-\x7e]{1,1024}$/.test(internalToken)) return DISABLED_CONFIGURATION;
  let upstream;
  try {
    upstream = new URL(rawUrl);
  } catch {
    return DISABLED_CONFIGURATION;
  }
  if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password
    || upstream.search || upstream.hash || upstream.pathname !== '/') return DISABLED_CONFIGURATION;
  return Object.freeze({ enabled: true, upstreamUrl: upstream.origin, internalToken });
}

export function resolveStudioConnection(configuration) {
  if (!configuration || configuration.enabled !== true) return null;
  if (typeof configuration.upstreamUrl !== 'string' || typeof configuration.internalToken !== 'string') return null;
  if (!configuration.internalToken.trim() || !/^[\x21-\x7e]{1,1024}$/.test(configuration.internalToken)) return null;
  try {
    const upstream = new URL(configuration.upstreamUrl);
    if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password
      || upstream.search || upstream.hash || upstream.pathname !== '/') return null;
    return { upstream, internalToken: configuration.internalToken };
  } catch {
    return null;
  }
}

function sendJson(response, status, body, method) {
  if (response.headersSent || response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(method === 'HEAD' ? undefined : JSON.stringify(body));
}

function acceptsHtml(request) {
  const accept = request.headers.accept;
  return typeof accept === 'string' && (accept.includes('text/html') || accept.includes('application/xhtml+xml'));
}

function isPageRequest(request, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (pathname === STUDIO_BASE_PATH || pathname === STUDIO_BASE_PATH + '/') return true;
  if (pathname.startsWith(STUDIO_BASE_PATH + '/api/') || pathname.startsWith(STUDIO_BASE_PATH + '/static/')) return false;
  return acceptsHtml(request);
}

function rewriteLocation(location, upstream) {
  if (typeof location !== 'string') return location;
  try {
    const resolved = new URL(location, upstream);
    if (resolved.origin !== upstream.origin) return location;
    if (isStudioPath(resolved.pathname)) return resolved.pathname + resolved.search + resolved.hash;
    return STUDIO_BASE_PATH + '/';
  } catch {
    return location;
  }
}

function upstreamHeaders(request, upstream, internalToken) {
  const headers = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (REQUEST_BLOCKED_HEADERS.has(lower)) continue;
    headers[lower] = value;
  }
  headers.host = upstream.host;
  headers['x-studio-internal-token'] = internalToken;
  return headers;
}

function responseHeaders(upstreamResponse, upstream) {
  const headers = {};
  for (const [name, value] of Object.entries(upstreamResponse.headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (RESPONSE_BLOCKED_HEADERS.has(lower)) continue;
    headers[lower] = lower === 'location' ? rewriteLocation(value, upstream) : value;
  }
  return headers;
}

// Authenticates with the existing administrator session, strips any client
// supplied studio token, injects the server token and streams both directions.
// Returns a promise that resolves once the response has finished (or failed),
// so the production server keeps the request tracked until streaming completes.
export async function dispatchStudioProxy({ request, response, pathname, url, authorizeAdmin, studioConfiguration } = {}) {
  const method = request.method;
  const pageRequest = isPageRequest(request, pathname);
  try {
    await authorizeAdmin(request);
  } catch (error) {
    if (pageRequest && error?.status === 401) {
      request.resume();
      response.writeHead(302, { Location: '/admin/', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end();
      return true;
    }
    throw error;
  }

  const configuration = resolveStudioConnection(studioConfiguration);
  if (!configuration) {
    request.resume();
    sendJson(response, 503, { error: { code: 'studio_not_configured', message: '生图工作台暂未配置。' } }, method);
    return true;
  }

  const { upstream, internalToken } = configuration;
  const search = url?.search ?? '';
  const targetPath = pathname + search;
  const transportRequest = upstream.protocol === 'https:' ? httpsRequest : httpRequest;
  const options = {
    protocol: upstream.protocol,
    hostname: upstream.hostname,
    port: upstream.port || undefined,
    method,
    path: targetPath,
    headers: upstreamHeaders(request, upstream, internalToken),
    agent: false,
  };

  return new Promise(resolve => {
    let settled = false;
    const finish = () => { if (settled) return; settled = true; resolve(true); };
    const fail = (status, code, message) => {
      if (response.headersSent || response.writableEnded) {
        response.destroy();
      } else {
        sendJson(response, status, { error: { code, message } }, method);
      }
      finish();
    };

    let upstreamRequest;
    try {
      upstreamRequest = transportRequest(options, upstreamResponse => {
        try {
          const status = upstreamResponse.statusCode ?? 502;
          const headers = responseHeaders(upstreamResponse, upstream);
          response.writeHead(status, headers);
          if (method === 'HEAD') {
            upstreamResponse.resume();
            response.end();
            finish();
            return;
          }
          upstreamResponse.on('error', () => { response.destroy(); finish(); });
          upstreamResponse.on('aborted', () => { response.destroy(); finish(); });
          response.on('finish', finish);
          response.on('close', finish);
          upstreamResponse.pipe(response);
        } catch {
          upstreamResponse.resume();
          fail(502, 'studio_upstream_error', '生图工作台暂时无法响应。');
        }
      });
    } catch {
      request.resume();
      fail(502, 'studio_upstream_unreachable', '生图工作台暂时无法连接。');
      return;
    }

    upstreamRequest.setTimeout(STUDIO_UPSTREAM_TIMEOUT_MS, () => {
      const error = new Error('studio upstream timeout');
      error.code = 'studio_upstream_timeout';
      upstreamRequest.destroy(error);
    });
    upstreamRequest.on('error', error => {
      if (response.headersSent) {
        response.destroy();
        finish();
      } else if (error?.code === 'studio_upstream_timeout') {
        fail(504, 'studio_upstream_timeout', '生图工作台响应超时，请稍后重试。');
      } else {
        fail(502, 'studio_upstream_unreachable', '生图工作台暂时无法连接。');
      }
    });
    request.on('aborted', () => upstreamRequest.destroy());
    request.on('error', () => upstreamRequest.destroy());
    response.on('close', () => { if (!response.writableFinished) upstreamRequest.destroy(); });
    request.pipe(upstreamRequest);
  });
}
