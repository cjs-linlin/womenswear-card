import { mediaUrl, MobileApiError } from './mobile-api.js';

export const UPLOAD_MAX_SIDE = 1600;
export const UPLOAD_MAX_BYTES = 300 * 1024;
export const UPLOAD_IMAGE_QUALITY = 0.84;
export const MAX_UPLOAD_CONCURRENCY = 3;
const UPLOAD_QUALITY_STEPS = [UPLOAD_IMAGE_QUALITY, 0.72, 0.60];
const SUPPORTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const abortError = () => new DOMException('已取消', 'AbortError');
function checkAbort(signal) { if (signal?.aborted) throw abortError(); }

export function fitUploadSize(width, height, maxSide = UPLOAD_MAX_SIDE) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), resized: scale < 1 };
}

export function shouldSkipUploadCompression(width, height, size, maxSide = UPLOAD_MAX_SIDE, maxBytes = UPLOAD_MAX_BYTES) {
  return size <= maxBytes && width <= maxSide && height <= maxSide;
}

export function uploadFileName(name, type) {
  const base = String(name || '').replace(/\.[^.]+$/, '') || 'image';
  return base + (type === 'image/webp' ? '.webp' : '.jpg');
}

async function decodeImage(file, signal) {
  checkAbort(signal);
  if (!SUPPORTED_IMAGE_TYPES.includes(file.type) || !file.size || file.size > 64 * 1024 * 1024) {
    throw new Error('请选择 JPEG、PNG、WebP 或 GIF 图片；HEIC 请先转为 JPEG。');
  }
  let source;
  if (typeof createImageBitmap === 'function') {
    // Modern decoders apply EXIF orientation with imageOrientation=from-image.
    try { source = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch {
      try { source = await createImageBitmap(file); } catch { /* Safari uses the Image fallback below. */ }
    }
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

function toCanvasBlob(canvas, type, quality) {
  return new Promise(resolve => {
    try { canvas.toBlob(value => resolve(value || null), type, quality); }
    catch { resolve(null); }
  });
}

async function encodeCanvasAttempt(canvas, type, quality, signal) {
  checkAbort(signal);
  const blob = await toCanvasBlob(canvas, type, quality);
  checkAbort(signal);
  return blob && blob.type === type ? blob : null;
}

// Prefer WebP; unsupported encoders return another MIME type or null, so fall back to JPEG.
export async function encodeCanvasBlob(canvas, { quality = UPLOAD_IMAGE_QUALITY, signal, type } = {}) {
  if (type) {
    const blob = await encodeCanvasAttempt(canvas, type, quality, signal);
    if (!blob) throw new Error('压缩失败，请更换图片。');
    return blob;
  }
  const webp = await encodeCanvasAttempt(canvas, 'image/webp', quality, signal);
  if (webp) return webp;
  const jpeg = await encodeCanvasAttempt(canvas, 'image/jpeg', quality, signal);
  if (jpeg) return jpeg;
  throw new Error('压缩失败，请更换图片。');
}

// Canvas resize + WebP/JPEG compression for /m uploads. Small compliant originals and
// compression failures fall back to the original File so the upload stays recoverable.
export async function compressImage(file, { signal } = {}) {
  const { source, width, height } = await decodeImage(file, signal);
  try {
    if (shouldSkipUploadCompression(width, height, file.size)) return file;
    try {
      const base = fitUploadSize(width, height);
      const attempts = [
        { ...base, quality: UPLOAD_QUALITY_STEPS[0] },
        { ...base, quality: UPLOAD_QUALITY_STEPS[1] },
        { ...base, quality: UPLOAD_QUALITY_STEPS[2] },
        { width: Math.max(1, Math.round(base.width * 0.75)), height: Math.max(1, Math.round(base.height * 0.75)), quality: 0.72 },
      ];
      const canvas = document.createElement('canvas');
      let drawn = '';
      const draw = attempt => {
        const key = attempt.width + 'x' + attempt.height;
        if (drawn === key) return true;
        canvas.width = attempt.width; canvas.height = attempt.height;
        const context = canvas.getContext('2d');
        if (!context) return false;
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        drawn = key;
        return true;
      };
      if (!draw(attempts[0])) return file;
      let type = 'image/webp';
      let best = await encodeCanvasAttempt(canvas, type, attempts[0].quality, signal);
      if (!best) { type = 'image/jpeg'; best = await encodeCanvasAttempt(canvas, type, attempts[0].quality, signal); }
      if (!best) return file;
      for (let index = 1; index < attempts.length && (best.size > UPLOAD_MAX_BYTES || best.size >= file.size); index++) {
        const attempt = attempts[index];
        if (!draw(attempt)) break;
        const next = await encodeCanvasAttempt(canvas, type, attempt.quality, signal);
        if (next && next.size < best.size) best = next;
        if (best.size <= UPLOAD_MAX_BYTES && best.size < file.size) break;
      }
      if (best.size >= file.size) return file;
      if (best.size > UPLOAD_MAX_BYTES) {
        const error = new Error('图片压缩后仍超过 300 KB，请更换图片。');
        error.code = 'upload_oversize';
        throw error;
      }
      return new File([best], uploadFileName(file.name, type), { type, lastModified: file.lastModified });
    } catch (error) {
      if (error?.name === 'AbortError' || error?.code === 'upload_oversize') throw error;
      return file;
    }
  } finally { source.close?.(); }
}

export const CROP_MAX_ZOOM = 3;
export const CROP_MAX_SIDE = 1600;
const CROP_IMAGE_QUALITY = UPLOAD_IMAGE_QUALITY;
const CROP_SVG_PATHS = {
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
};
function cropSvg(name, size) {
  return `<svg class="crop-icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CROP_SVG_PATHS[name]}</svg>`;
}

export function parseCropRatio(ratio = '3:4') {
  const match = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(String(ratio ?? ''));
  let w = match ? Number(match[1]) : 3;
  let h = match ? Number(match[2]) : 4;
  if (!(w > 0) || !(h > 0)) { w = 3; h = 4; }
  return { label: `${w}:${h}`, w, h, value: w / h };
}

export function cropRectFor(width, height, ratioValue, offsetX = 0, offsetY = 0, zoom = 1) {
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const ratio = Number(ratioValue) > 0 ? Number(ratioValue) : 3 / 4;
  const safeZoom = Math.min(CROP_MAX_ZOOM, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
  const cropWidth = Math.min(safeWidth, safeHeight * ratio) / safeZoom;
  const cropHeight = cropWidth / ratio;
  const x = Math.min(safeWidth - cropWidth, Math.max(0, (safeWidth - cropWidth) / 2 + (Number(offsetX) || 0)));
  const y = Math.min(safeHeight - cropHeight, Math.max(0, (safeHeight - cropHeight) / 2 + (Number(offsetY) || 0)));
  return { x, y, width: cropWidth, height: cropHeight };
}

export function clampCropState(width, height, ratioValue, { offsetX = 0, offsetY = 0, zoom = 1 } = {}) {
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const safeZoom = Math.min(CROP_MAX_ZOOM, Math.max(1, Number.isFinite(Number(zoom)) ? Number(zoom) : 1));
  const rect = cropRectFor(safeWidth, safeHeight, ratioValue, offsetX, offsetY, safeZoom);
  return {
    zoom: safeZoom,
    offsetX: rect.x - (safeWidth - rect.width) / 2,
    offsetY: rect.y - (safeHeight - rect.height) / 2,
  };
}

export function cropOutputSize(rect, maxSide = CROP_MAX_SIDE) {
  const width = Math.max(1, Number(rect?.width) || 1);
  const height = Math.max(1, Number(rect?.height) || 1);
  const limit = Number(maxSide) > 0 ? Number(maxSide) : CROP_MAX_SIDE;
  const scale = Math.min(1, limit / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function cropDialogBody(ratioInfo) {
  return `<header class="crop-head">
    <button type="button" class="crop-close" data-dialog-close aria-label="关闭"><span class="crop-close-visual">${cropSvg('x', 16)}</span></button>
    <h2 id="dialog-title" class="crop-title">裁剪图片</h2>
    <span class="crop-head-spacer" aria-hidden="true"></span>
  </header>
  <p class="crop-hint" data-crop-hint>拖动缩放 · 保持 ${ratioInfo.label} 展示比例</p>
  <div class="crop-stage">
    <div class="crop-frame" data-crop-frame style="--crop-ratio:${ratioInfo.value};aspect-ratio:${ratioInfo.w} / ${ratioInfo.h}">
      <canvas class="crop-canvas" data-crop-canvas width="600" height="${Math.max(1, Math.round(600 / ratioInfo.value))}" aria-label="拖动图片调整裁剪位置"></canvas>
      <div class="crop-guide" aria-hidden="true"></div>
      <span class="crop-corner crop-corner-tl" aria-hidden="true"></span>
      <span class="crop-corner crop-corner-tr" aria-hidden="true"></span>
      <span class="crop-corner crop-corner-bl" aria-hidden="true"></span>
      <span class="crop-corner crop-corner-br" aria-hidden="true"></span>
      <span class="crop-lock" data-crop-lock>${cropSvg('lock', 11)}<span>${ratioInfo.label} 锁定</span></span>
    </div>
  </div>
  <p class="error-text crop-error" id="dialog-error" role="alert" hidden></p>
  <footer class="crop-foot">
    <div class="crop-zoom">
      <button type="button" class="crop-zoom-btn" data-crop-zoom-out aria-label="缩小">${cropSvg('minus', 18)}</button>
      <input type="range" class="crop-range" data-crop-range min="1" max="${CROP_MAX_ZOOM}" step="0.05" value="1" aria-label="缩放">
      <button type="button" class="crop-zoom-btn" data-crop-zoom-in aria-label="放大">${cropSvg('plus', 18)}</button>
      <output class="crop-percent" data-crop-percent>100%</output>
    </div>
    <div class="crop-actions">
      <button type="button" class="crop-tool" data-crop-reset aria-label="重置">${cropSvg('reset', 16)}<span>重置</span></button>
      <button type="button" class="crop-tool crop-cancel" data-dialog-close aria-label="取消">${cropSvg('x', 16)}<span>取消</span></button>
      <button type="button" class="crop-confirm" data-crop-confirm data-dialog-submit>${cropSvg('check', 16)}<span>确认裁剪</span></button>
    </div>
  </footer>`;
}

// Opens the shared crop dialog (TA56j) and resolves the cropped JPEG File, or null on cancel.
// The dialog lifecycle (inert, focus trap/restore, Escape/mask close) is provided by the host's showDialog/closeDialog.
export async function openImageCrop(file, { ratio = '3:4', signal, showDialog, closeDialog, root } = {}) {
  if (signal?.aborted) return null;
  let decoded;
  try {
    decoded = await decodeImage(file, signal);
  } catch (error) {
    if (error?.name === 'AbortError') return null;
    throw error;
  }
  const { source, width, height } = decoded;
  if (signal?.aborted) { source.close?.(); return null; }
  const dialogRoot = root || document.querySelector('#dialog-root');
  if (typeof showDialog !== 'function' || !dialogRoot) {
    source.close?.();
    throw new Error('当前页面无法打开裁剪弹层。');
  }
  const ratioInfo = parseCropRatio(ratio);
  let resolvePromise;
  const promise = new Promise(resolve => { resolvePromise = resolve; });
  let finished = false, released = false, submitting = false;
  let drag = null, offsetX = 0, offsetY = 0, zoom = 1;
  let rect = cropRectFor(width, height, ratioInfo.value);
  const release = () => {
    if (released) return;
    released = true;
    try { source.close?.(); } catch { /* bitmap may already be closed */ }
    signal?.removeEventListener('abort', onAbort);
  };
  const finish = (value, { close = false } = {}) => {
    if (finished) return false;
    finished = true;
    release();
    if (close && dialogRoot.querySelector('.crop-dialog') && typeof closeDialog === 'function') closeDialog();
    resolvePromise(value);
    return true;
  };
  const onAbort = () => { finish(null, { close: true }); };

  showDialog({
    title: '裁剪图片',
    variant: 'crop',
    body: cropDialogBody(ratioInfo),
    returnFocus: '[data-sheet]',
    onSubmit: async () => {
      if (submitting || finished) return false;
      if (signal?.aborted) { finish(null, { close: true }); return false; }
      submitting = true;
      const dialogEl = dialogRoot.querySelector('.crop-dialog');
      const confirmButton = dialogRoot.querySelector('.crop-confirm');
      const label = confirmButton?.querySelector('span') || null;
      const originalLabel = label ? label.textContent : '';
      const errorNode = dialogRoot.querySelector('#dialog-error');
      if (errorNode) { errorNode.hidden = true; errorNode.textContent = ''; }
      dialogEl?.setAttribute('aria-busy', 'true');
      if (label) label.textContent = '处理中';
      try {
        const currentRect = cropRectFor(width, height, ratioInfo.value, offsetX, offsetY, zoom);
        const { width: outWidth, height: outHeight } = cropOutputSize(currentRect);
        const output = document.createElement('canvas');
        output.width = outWidth; output.height = outHeight;
        const context = output.getContext('2d');
        if (!context) throw new Error('当前浏览器无法处理图片。');
        context.fillStyle = '#fff'; context.fillRect(0, 0, outWidth, outHeight);
        context.drawImage(source, currentRect.x, currentRect.y, currentRect.width, currentRect.height, 0, 0, outWidth, outHeight);
        let blob;
        try { blob = await encodeCanvasBlob(output, { quality: CROP_IMAGE_QUALITY, signal }); }
        catch (error) {
          if (error?.name === 'AbortError') throw error;
          throw new Error('裁剪失败，请重试。');
        }
        if (signal?.aborted) { finish(null, { close: true }); return false; }
        const result = new File([blob], uploadFileName(file.name, blob.type), { type: blob.type, lastModified: file.lastModified });
        return finish(result, { close: true }) ? result : false;
      } finally {
        submitting = false;
        if (!finished) {
          dialogEl?.setAttribute('aria-busy', 'false');
          if (label) label.textContent = originalLabel;
        }
      }
    },
    onClose: () => { finish(null); },
  });

  const canvas = dialogRoot.querySelector('.crop-canvas');
  if (!canvas) {
    release();
    if (dialogRoot.querySelector('.crop-dialog') && typeof closeDialog === 'function') closeDialog();
    throw new Error('裁剪弹层初始化失败。');
  }
  const range = dialogRoot.querySelector('[data-crop-range]');
  const percent = dialogRoot.querySelector('[data-crop-percent]');
  const zoomOut = dialogRoot.querySelector('[data-crop-zoom-out]');
  const zoomIn = dialogRoot.querySelector('[data-crop-zoom-in]');
  const resetButton = dialogRoot.querySelector('[data-crop-reset]');

  const drawPreview = () => {
    rect = cropRectFor(width, height, ratioInfo.value, offsetX, offsetY, zoom);
    const context = canvas.getContext?.('2d');
    if (!context) return;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
  };
  const setView = ({ zoom: nextZoom = zoom, offsetX: nextOffsetX = offsetX, offsetY: nextOffsetY = offsetY } = {}) => {
    const normalized = clampCropState(width, height, ratioInfo.value, { zoom: nextZoom, offsetX: nextOffsetX, offsetY: nextOffsetY });
    zoom = normalized.zoom;
    offsetX = normalized.offsetX;
    offsetY = normalized.offsetY;
    if (range) range.value = String(Number(zoom.toFixed(2)));
    if (percent) percent.textContent = Math.round(zoom * 100) + '%';
    drawPreview();
  };

  range?.addEventListener('input', () => { if (!submitting) setView({ zoom: Number(range.value) }); });
  zoomOut?.addEventListener('click', () => { if (!submitting) setView({ zoom: zoom - 0.1 }); });
  zoomIn?.addEventListener('click', () => { if (!submitting) setView({ zoom: zoom + 0.1 }); });
  resetButton?.addEventListener('click', () => { if (!submitting) setView({ zoom: 1, offsetX: 0, offsetY: 0 }); });

  canvas.addEventListener('pointerdown', event => {
    if (submitting || drag) return;
    event.preventDefault?.();
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, offsetX, offsetY };
    if (typeof canvas.setPointerCapture === 'function') { try { canvas.setPointerCapture(event.pointerId); } catch { /* pointer capture unavailable */ } }
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId || submitting) return;
    const bounds = canvas.getBoundingClientRect?.();
    const scale = bounds && bounds.width ? rect.width / bounds.width : 1;
    setView({
      offsetX: drag.offsetX - (event.clientX - drag.x) * scale,
      offsetY: drag.offsetY - (event.clientY - drag.y) * scale,
    });
  });
  const endDrag = event => {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    const pointerId = drag.pointerId;
    drag = null;
    if (typeof canvas.releasePointerCapture === 'function') { try { canvas.releasePointerCapture(pointerId); } catch { /* ignore */ } }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', () => { drag = null; });

  setView({ zoom: 1, offsetX: 0, offsetY: 0 });
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  }
  return promise;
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
    while (!this.disposed && this.active < MAX_UPLOAD_CONCURRENCY) {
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
      const previousUrl = item.url;
      item.mediaId = value.id; item.url = mediaUrl(value.id); item.state = 'done'; item.percent = 100; item.error = ''; item.file = null;
      if (previousUrl?.startsWith('blob:')) URL.revokeObjectURL(previousUrl);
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
