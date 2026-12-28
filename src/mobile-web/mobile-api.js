export class MobileApiError extends Error {
  constructor(message, status = 0, code = '') { super(message); this.name = 'MobileApiError'; this.status = status; this.code = code; }
}

export class MobileApi {
  constructor(onUnauthorized) { this.onUnauthorized = onUnauthorized; this.generation = 0; this.controllers = new Set(); }
  reset() { this.generation++; for (const controller of this.controllers) controller.abort(); this.controllers.clear(); }
  request(path, options = {}) {
    return this.requestBase('/api/mobile', path, options);
  }
  requestAi(path, options = {}) {
    return this.requestBase('/api/m/ai', path, options);
  }
  async requestBase(base, path, { method = 'GET', body, headers = {}, allowUnauthorized = false } = {}) {
    const generation = this.generation;
    const controller = new AbortController(); this.controllers.add(controller);
    const binaryBody = typeof FormData !== 'undefined' && body instanceof FormData
      || typeof Blob !== 'undefined' && body instanceof Blob
      || body instanceof ArrayBuffer || ArrayBuffer.isView(body);
    const requestHeaders = binaryBody
      ? { ...headers }
      : body === undefined ? { ...headers }
        : { 'Content-Type': 'application/json', ...headers };
    try {
      const response = await fetch(base + path, {
        method, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: requestHeaders,
        ...(body === undefined ? {} : { body: binaryBody ? body : JSON.stringify(body) }),
      });
      let value = null;
      if (response.status !== 204) {
        try { value = await response.json(); }
        catch (error) {
          if (error.name === 'AbortError' || generation !== this.generation) throw new DOMException('已取消', 'AbortError');
          throw new MobileApiError('服务器响应异常，请稍后重试。', response.status);
        }
      }
      if (generation !== this.generation) throw new DOMException('已取消', 'AbortError');
      if (!response.ok) {
        const error = new MobileApiError(value?.error?.message || '操作失败，请重试。', response.status, value?.error?.code || '');
        if (response.status === 401 && !allowUnauthorized) this.onUnauthorized?.();
        throw error;
      }
      return value;
    } catch (error) {
      if (generation !== this.generation || error.name === 'AbortError') throw new DOMException('已取消', 'AbortError');
      if (error instanceof MobileApiError) throw error;
      throw new MobileApiError(navigator.onLine === false ? '当前离线，请联网后重试。' : '连接失败，请检查网络后重试。');
    } finally { this.controllers.delete(controller); }
  }
}

export const mediaUrl = (id, poster = false) => '/api/mobile/media/' + encodeURIComponent(id) + (poster ? '/poster' : '');
