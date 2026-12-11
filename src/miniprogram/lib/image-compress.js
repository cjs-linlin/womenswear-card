const { IMAGE_POLICY, compressionAttempts, assertFileSize } = require('./media-policy');
const PROCESS_TIMEOUT_MS = 15000;
let nextNormalizedImage = 0;

function cancelledError() {
  const error = new Error('已取消，可重试或移除。');
  error.cancelled = true;
  return error;
}

function platformCall(start, control, message, onLateResult) {
  if (control?.cancelled) return Promise.reject(cancelledError());
  return new Promise((resolve, reject) => {
    let settled = false;
    let unlisten = () => {};
    const finish = (error, result) => {
      if (settled) { if (!error) onLateResult?.(result); return; }
      settled = true;
      clearTimeout(timer);
      unlisten();
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error(message + '（超时），请重试。')), PROCESS_TIMEOUT_MS);
    unlisten = control?.listen(() => finish(cancelledError())) || unlisten;
    if (settled) { unlisten(); return; }
    try { start(result => finish(null, result), () => finish(new Error(message + '，请重新选择。'))); }
    catch { finish(new Error(message + '，请重新选择。')); }
  });
}

function removeTempFile(path) {
  if (!path) return;
  try { wx.getFileSystemManager().unlink({ filePath: path, fail() {} }); } catch { /* best effort for generated files only */ }
}

async function imageInfo(path, control) {
  return platformCall((success, fail) => wx.getImageInfo({ src: path, success, fail }), control, '图片尺寸读取失败');
}

async function actualFileSize(path, control) {
  const result = await platformCall((success, fail) => {
    if (typeof wx.getFileInfo === 'function') wx.getFileInfo({ filePath: path, success, fail });
    else wx.getFileSystemManager().getFileInfo({ filePath: path, success, fail });
  }, control, '文件大小读取失败');
  if (!Number.isSafeInteger(result?.size) || result.size <= 0) throw new Error('文件大小无法读取，请重新选择。');
  return result.size;
}

function headerFormat(bytes, kind = 'image') {
  const ascii = (start, end) => Array.from(bytes.slice(start, end), value => String.fromCharCode(value)).join('');
  if (kind === 'image') {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: 'jpeg', contentType: 'image/jpeg', extension: 'jpg' };
    if (bytes.length >= 16 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value) && ascii(12, 16) === 'IHDR') return { type: 'png', contentType: 'image/png', extension: 'png' };
    if (bytes.length >= 16 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { type: 'webp', contentType: 'image/webp', extension: 'webp' };
  } else if (bytes.length >= 16 && ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (brand === 'qt  ') return { type: 'mov', contentType: 'video/quicktime', extension: 'mov' };
    if (['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'avc1', 'mp41', 'mp42', 'M4V ', 'M4VH', 'dash', 'MSNV'].includes(brand)) return { type: 'mp4', contentType: 'video/mp4', extension: 'mp4' };
  }
  throw new Error(kind === 'image' ? '图片实际格式不支持，请选择 JPG、PNG 或 WebP 图片。' : '视频格式不支持，请选择 MP4 或 MOV 视频。');
}

function headerBytes(data) {
  try {
    // Prefer text across the native bridge: it has no JS realm identity.
    // Validate every hex pair before reusing the existing magic-byte checks.
    if (typeof data === 'string') {
      if (data.length > 64 || !/^(?:[0-9a-f]{2})*$/i.test(data)) return null;
      return Uint8Array.from(data.match(/../g) || [], pair => parseInt(pair, 16));
    }
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, Math.min(data.byteLength, 32));
    // The native bridge can return a genuine buffer from another JS realm.
    // Its internal brand is valid even when instanceof the local constructor is false.
    const getter = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
    const length = getter.call(data);
    return new Uint8Array(data, 0, Math.min(length, 32));
  } catch { return null; }
}

function headerReadError(data, kind, stage, dataRead, hasData) {
  const detail = { reader: 'header-read-20261212', code: 'MEDIA_HEADER_DATA',
    kind: ['image', 'video'].includes(kind) ? kind : 'other',
    stage: ['file-header', 'image-output', 'poster-output', 'copy-verify', 'video-input'].includes(stage) ? stage : 'file-header',
    valueType: typeof data, tag: 'other', dataRead, hasData, isView: false, localBuffer: false, bufferBrand: false, headerBytes: null };
  // Diagnostics contain only fixed tags, booleans and bounded header lengths.
  // Never log the result, file path, file bytes or arbitrary Symbol.toStringTag values.
  try {
    const tag = Object.prototype.toString.call(data);
    if (['[object ArrayBuffer]', '[object SharedArrayBuffer]', '[object Uint8Array]', '[object Uint8ClampedArray]', '[object Int8Array]', '[object Uint16Array]', '[object Int16Array]', '[object Uint32Array]', '[object Int32Array]', '[object Float32Array]', '[object Float64Array]', '[object BigInt64Array]', '[object BigUint64Array]', '[object DataView]', '[object Object]', '[object Array]', '[object String]', '[object Number]', '[object Boolean]', '[object Null]', '[object Undefined]'].includes(tag)) detail.tag = tag;
  } catch { /* Diagnostic getters must never replace the upload error. */ }
  try { detail.isView = ArrayBuffer.isView(data); } catch { /* best effort */ }
  try { detail.localBuffer = Object.getPrototypeOf(data) === ArrayBuffer.prototype; } catch { /* best effort */ }
  try {
    const length = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get.call(data);
    detail.bufferBrand = true; detail.headerBytes = Math.min(length, 32);
  } catch { /* Not a genuine ArrayBuffer. */ }
  try { if (detail.isView) { const length = data.byteLength; if (Number.isSafeInteger(length) && length >= 0) detail.headerBytes = Math.min(length, 32); } } catch { /* detached view */ }
  try {
    const sdk = wx.getAppBaseInfo?.()?.SDKVersion;
    if (typeof sdk === 'string' && /^\d{1,3}(?:\.\d{1,3}){1,3}$/.test(sdk)) detail.SDKVersion = sdk;
  } catch { /* Older runtimes do not expose this optional metadata. */ }
  const error = new Error('文件实际格式无法读取，请重新选择。');
  error.code = detail.code; error.diagnostic = detail;
  try { console.warn('[media-header-read]', detail); } catch { /* Logging cannot affect failure handling. */ }
  return error;
}

async function actualFileFormat(path, kind, control, stage = 'file-header') {
  const result = await platformCall((success, fail) => wx.getFileSystemManager().readFile({
    filePath: path, encoding: 'hex', position: 0, length: 32, success, fail,
  }), control, kind === 'image' ? '图片实际格式读取失败' : '视频实际格式读取失败');
  let data, dataRead = false, hasData = false;
  try { data = result?.data; dataRead = true; } catch { /* Unreadable callback envelope. */ }
  try { hasData = Object.prototype.hasOwnProperty.call(result, 'data'); } catch { /* Diagnostic metadata is optional. */ }
  const bytes = headerBytes(data);
  if (!bytes) throw headerReadError(data, kind, stage, dataRead, hasData);
  return headerFormat(bytes, kind);
}

async function normalizeFilePath(path, bytes, format, control) {
  // uploadFile infers the multipart MIME from this actual path, not a form field.
  // Some WeChat encoders return JPEG bytes under a stale .png or extensionless name.
  if ((format.type === 'jpeg' ? /\.jpe?g$/i : new RegExp('\\.' + format.extension + '$', 'i')).test(path)) return path;
  const manager = wx.getFileSystemManager();
  if (!wx.env?.USER_DATA_PATH || typeof manager.copyFile !== 'function') throw new Error('当前微信无法规范图片格式，请更新微信后重试。');
  const target = wx.env.USER_DATA_PATH + '/processed-' + (format.contentType.startsWith('video/') ? 'video' : 'image') + '-' + Date.now() + '-' + (++nextNormalizedImage) + '.' + format.extension;
  try {
    await platformCall((success, fail) => manager.copyFile({ srcPath: path, destPath: target, success, fail }), control,
      '图片格式规范失败', () => removeTempFile(target));
    if (await actualFileSize(target, control) !== bytes) throw new Error('图片复制校验失败，请重新选择。');
    const copiedFormat = await actualFileFormat(target, format.contentType.split('/')[0], control, 'copy-verify');
    if (copiedFormat.contentType !== format.contentType) throw new Error('文件复制校验失败，请重新选择。');
    if (control?.cancelled) throw cancelledError();
    return target;
  } catch (error) { removeTempFile(target); throw error; }
}

async function canvasCandidate(path, attempt, control, fileType = 'jpg') {
  let canvas;
  try { canvas = wx.createOffscreenCanvas({ type: '2d', width: attempt.width, height: attempt.height }); }
  catch { throw new Error('当前微信无法转换此图片，请更新微信或选择 JPG 图片。'); }
  try {
    canvas.width = attempt.width;
    canvas.height = attempt.height;
    const image = canvas.createImage();
    await platformCall((success, fail) => { image.onload = success; image.onerror = fail; image.src = path; }, control, '图片转换读取失败');
    const context = canvas.getContext('2d');
    if (fileType === 'jpg') { context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await platformCall((success, fail) => wx.canvasToTempFilePath({ canvas, fileType, quality: attempt.quality / 100, success, fail }),
      control, '图片转换压缩失败', late => { if (late?.tempFilePath !== path) removeTempFile(late?.tempFilePath); });
  } finally {
    // Release the potentially large backing buffer even when decoding/export fails.
    canvas.width = 1;
    canvas.height = 1;
  }
}

async function compressImage(file, control, stage = 'image-output') {
  if (!file?.tempFilePath) throw new Error('图片已失效，请重新选择。');
  const originalPath = file.tempFilePath;
  const original = await imageInfo(originalPath, control);
  const attempts = compressionAttempts(original.width, original.height);
  let useCanvas = false;
  for (const [index, attempt] of attempts.entries()) {
    let output;
    try {
      // Native encoders may preserve PNG/WebP despite their reported metadata.
      // Inspect their actual output instead of requiring JPEG. Only oversize
      // results are retried with bounded lossy JPEG conversion.
      let result;
      if (useCanvas) result = await canvasCandidate(originalPath, attempt, control);
      else try {
        result = await platformCall((success, fail) => wx.compressImage({ src: originalPath,
          quality: attempt.quality, compressedWidth: attempt.width, compressedHeight: attempt.height, success, fail }),
        control, '图片压缩失败', late => { if (late?.tempFilePath !== originalPath) removeTempFile(late?.tempFilePath); });
      } catch (error) {
        if (error.cancelled || !original.type || /^jpe?g$/i.test(original.type)) throw error;
        const oversized = await actualFileSize(originalPath, control) > IMAGE_POLICY.maxBytes;
        result = await canvasCandidate(originalPath, attempt, control, oversized ? 'jpg' : 'png');
        useCanvas = oversized;
      }
      output = result?.tempFilePath;
      if (!output || output === originalPath) throw new Error('图片压缩未生成新文件，请重新选择。');
      const dimensions = await imageInfo(output, control);
      if (!Number.isFinite(dimensions.width) || !Number.isFinite(dimensions.height) || dimensions.width < 1 || dimensions.height < 1
        || dimensions.width > attempt.width || dimensions.height > attempt.height) throw new Error('图片压缩尺寸不符合要求，请重新选择。');
      const size = await actualFileSize(output, control);
      if (size <= IMAGE_POLICY.maxBytes) {
        assertFileSize('image', size);
        const format = await actualFileFormat(output, 'image', control, stage);
        const normalized = await normalizeFilePath(output, size, format, control);
        if (normalized !== output) { removeTempFile(output); output = normalized; }
        if (control?.cancelled) throw cancelledError();
        const fileName = output.replace(/^.*[\\/]/, '');
        return { ...file, ...format, tempFilePath: output, path: output, fileName, filename: fileName, name: fileName,
          mimeType: format.contentType, size, width: dimensions.width, height: dimensions.height, quality: attempt.quality };
      }
    } catch (error) {
      if (output && output !== originalPath) removeTempFile(output);
      throw error;
    }
    removeTempFile(output);
    useCanvas = true;
  }
  throw new Error('图片压缩后仍超过 300 KB，请更换图片。');
}

module.exports = { compressImage, imageInfo, actualFileSize, actualFileFormat, normalizeFilePath, headerFormat, platformCall, removeTempFile };
