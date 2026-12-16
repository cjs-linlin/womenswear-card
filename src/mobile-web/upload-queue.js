import '/admin/media-policy.js';
import { mediaUrl, MobileApiError } from './mobile-api.js';

const policy = globalThis.CardMediaPolicy;
const abortError = () => new DOMException('已取消', 'AbortError');
function checkAbort(signal) { if (signal?.aborted) throw abortError(); }

async function decodeImage(file, signal) {
  checkAbort(signal);
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || !file.size || file.size > 64 * 1024 * 1024) {
    throw new Error('请选择 JPEG、PNG、WebP 或 GIF 图片；HEIC 请先转为 JPEG。');
  }
  let source;
  if (typeof createImageBitmap === 'function') {
    try { source = await createImageBitmap(file); } catch { /* Safari uses the Image fallback below. */ }
  }
  if (!source) {
    const url = URL.createObjectURL(file);
    try {
      source = await new Promise((resolve, reject) => {
        const image = new Image();
        const abort = () => { image.src = ''; reject(abortError()); };
        signal?.addEventListener('abort', abort, { once: true });
        const done = () => signal?.removeEventListener('abort', abort);
        image.onload = () => { done(); resolve(image); };
        image.onerror = () => { done(); reject(new Error('浏览器无法读取这张图片，请换用 JPEG 或 PNG。')); };
        image.src = url;
      });
    } finally { URL.revokeObjectURL(url); }
  }
  const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
  if (!width || !height || width * height > 48_000_000) { source.close?.(); throw new Error('图片尺寸过大，请选择较小图片。'); }
  if (signal?.aborted) { source.close?.(); throw abortError(); }
  return { source, width, height };
}

// Same v2 compression policy as the existing admin uploader, with a Safari decoder fallback.
export async function compressImage(file, { signal } = {}) {
  const { source, width, height } = await decodeImage(file, signal);
  try {
    for (const attempt of policy.compressionAttempts(width, height)) {
      checkAbort(signal);
      const canvas = document.createElement('canvas'); canvas.width = attempt.width; canvas.height = attempt.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('当前浏览器无法处理图片。');
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('压缩失败，请更换图片。')), 'image/jpeg', attempt.quality / 100));
      checkAbort(signal);
      if (blob.size && blob.size <= policy.IMAGE_POLICY.maxBytes) {
        return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
      }
    }
    throw new Error('图片压缩后仍超过 300 KB，请更换图片。');
  } finally { source.close?.(); }
}

export class UploadQueue {
  constructor({ mediaIds = [], assets = [], limit = 9, onChange = () => {}, onUnauthorized = () => {} } = {}) {
    this.limit = limit; this.onChange = onChange; this.onUnauthorized = onUnauthorized; this.active = 0; this.disposed = false; this.sequence = 0;
    this.items = mediaIds.map(id => ({ key: 'saved-' + id, mediaId: id, kind: assets.find(asset => asset.id === id)?.kind || 'image', state: 'done', percent: 100, url: mediaUrl(id) }));
  }
  get mediaIds() { return this.items.filter(item => item.state === 'done').map(item => item.mediaId); }
  get ready() { return this.items.every(item => item.state === 'done'); }
  notify() { if (!this.disposed) this.onChange(this); }
  add(files) {
    if (this.disposed) return;
    const available = this.limit - this.items.length;
    for (const file of Array.from(files).slice(0, available)) {
      this.items.push({ key: 'file-' + ++this.sequence, file, url: URL.createObjectURL(file), kind: 'image', state: 'queued', percent: 0, error: '' });
    }
    this.notify(); this.pump();
    return Math.max(0, files.length - available);
  }
  pump() {
    while (!this.disposed && this.active < 2) {
      const item = this.items.find(entry => entry.state === 'queued'); if (!item) break;
      this.active++; item.state = 'compressing'; item.controller = new AbortController();
      const controller = item.controller;
      this.notify();
      this.run(item, controller).finally(() => { this.active--; this.pump(); });
    }
  }
  async run(item, controller) {
    const current = () => !this.disposed && this.items.includes(item) && item.controller === controller && !controller.signal.aborted;
    try {
      const prepared = await compressImage(item.file, { signal: controller.signal });
      if (!current()) return;
      item.state = 'uploading'; item.percent = 0; this.notify();
      const value = await this.upload(prepared, item, controller.signal);
      if (!current()) return;
      item.mediaId = value.id; item.state = 'done'; item.percent = 100; item.error = ''; item.file = null;
      this.notify();
    } catch (error) {
      if (!current()) return;
      if (error.status === 401) { this.onUnauthorized(); return; }
      item.state = error.name === 'AbortError' ? 'cancelled' : 'error'; item.error = error.message || '上传失败，请重试。'; this.notify();
    }
  }
  upload(file, item, signal) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest(); item.xhr = xhr;
      xhr.open('POST', '/api/mobile/media/upload'); xhr.withCredentials = true; xhr.timeout = 120000;
      const abort = () => { xhr.abort(); reject(abortError()); };
      const finish = fn => value => { signal.removeEventListener('abort', abort); item.xhr = null; fn(value); };
      const succeed = finish(resolve), fail = finish(reject);
      signal.addEventListener('abort', abort, { once: true });
      xhr.upload.onprogress = event => { if (!signal.aborted && !this.disposed && event.lengthComputable) { item.percent = Math.round(event.loaded / event.total * 100); this.notify(); } };
      xhr.onload = () => {
        let value; try { value = JSON.parse(xhr.responseText); } catch { fail(new Error('上传响应异常，请重试。')); return; }
        if (xhr.status < 200 || xhr.status >= 300) fail(new MobileApiError(value?.error?.message || '上传失败，请重试。', xhr.status, value?.error?.code));
        else if (!value?.id) fail(new Error('上传响应缺少图片编号，请重试。'));
        else succeed(value);
      };
      xhr.onerror = () => fail(new Error('网络中断，请重试这张图片。'));
      xhr.ontimeout = () => fail(new Error('上传超时，请重试这张图片。'));
      xhr.onabort = () => fail(abortError());
      const body = new FormData(); body.append('kind', 'image'); body.append('file', file);
      if (signal.aborted) { abort(); return; }
      xhr.send(body);
    });
  }
  cancel(key) {
    const item = this.items.find(entry => entry.key === key); if (!item || item.state === 'done') return;
    item.controller?.abort(); item.state = 'cancelled'; item.error = '已取消'; this.notify();
  }
  replace(key, file) {
    if (this.disposed) return false;
    const index = this.items.findIndex(entry => entry.key === key);
    if (index < 0 || !file) return false;
    const item = this.items[index];
    if (item.kind === 'video') return false;
    item.controller?.abort();
    delete item.controller;
    const previousUrl = item.url;
    item.file = file;
    item.url = URL.createObjectURL(file);
    if (previousUrl?.startsWith('blob:')) URL.revokeObjectURL(previousUrl);
    item.kind = 'image';
    item.mediaId = undefined;
    item.state = 'queued';
    item.percent = 0;
    item.error = '';
    this.notify();
    this.pump();
    return true;
  }
  retry(key) {
    const item = this.items.find(entry => entry.key === key); if (!item || !['error', 'cancelled'].includes(item.state)) return;
    item.state = 'queued'; item.error = ''; item.percent = 0; this.notify(); this.pump();
  }
  remove(key) {
    const index = this.items.findIndex(entry => entry.key === key); if (index < 0) return;
    const [item] = this.items.splice(index, 1); item.controller?.abort(); if (item.file || item.url?.startsWith('blob:')) URL.revokeObjectURL(item.url);
    this.notify(); this.pump();
  }
  first(key) { const index = this.items.findIndex(item => item.key === key); if (index > 0) { this.items.unshift(this.items.splice(index, 1)[0]); this.notify(); } }
  dispose() { this.disposed = true; for (const item of this.items) { item.controller?.abort(); if (item.url?.startsWith('blob:')) URL.revokeObjectURL(item.url); } this.items = []; }
}
