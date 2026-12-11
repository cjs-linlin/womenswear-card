const { developmentApi, request } = require('./api');
const { IMAGE_POLICY, VIDEO_MAX_BYTES, assertFileSize } = require('./media-policy');
const { compressImage, actualFileSize, actualFileFormat, normalizeFilePath, platformCall, removeTempFile } = require('./image-compress');

const LIMITS = { image: IMAGE_POLICY.maxBytes, video: VIDEO_MAX_BYTES };
const recentTimings = [];
let nextJob = 0;

function cancellation() {
  const listeners = new Set();
  return {
    cancelled: false,
    listen(fn) { listeners.add(fn); if (this.cancelled) fn(); return () => listeners.delete(fn); },
    cancel() { this.cancelled = true; for (const fn of [...listeners]) fn(); listeners.clear(); },
  };
}

function cancelledError() {
  const error = new Error('已取消，可重试或移除。');
  error.cancelled = true;
  return error;
}

function deadline(pending, ms, message, control, abort) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let unlisten = () => {};
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unlisten();
      if (error) reject(error); else resolve(value);
    };
    const stop = error => { finish(error); abort?.(); };
    const timer = setTimeout(() => stop(new Error(message)), ms);
    unlisten = control?.listen(() => stop(cancelledError())) || unlisten;
    Promise.resolve(pending).then(value => finish(null, value), error => finish(error));
  });
}

function pickMedia(kind, count, control) {
  const started = Date.now();
  const pending = new Promise((resolve, reject) => {
    const options = {
      sourceType: ['album', 'camera'],
      fail(error) {
        if (/cancel/i.test(error?.errMsg || '')) resolve([]);
        else reject(new Error('无法打开相册或相机，请检查微信的照片权限后重试。'));
      },
    };
    const limit = Math.max(1, Math.min(count, 9));
    if (typeof wx.chooseMedia === 'function') {
      wx.chooseMedia({
        ...options, count: kind === 'video' ? 1 : limit, mediaType: [kind], sizeType: ['compressed'],
        success: result => resolve(result.tempFiles || []),
      });
    } else if (kind === 'image' && typeof wx.chooseImage === 'function') {
      wx.chooseImage({
        ...options, count: limit, sizeType: ['compressed'],
        success: result => resolve((result.tempFiles || []).map(file => ({ ...file, tempFilePath: file.path }))),
      });
    } else if (kind === 'video' && typeof wx.chooseVideo === 'function') {
      wx.chooseVideo({ ...options, compressed: false, success: file => resolve([file]) });
    } else reject(new Error('当前微信环境无法选择此类文件。'));
  });
  return deadline(pending, 120000, '文件选择超时，请重新添加。', control).finally(() => {
    recentTimings.push({ kind, phase: 'selection', elapsedMs: Date.now() - started });
    if (recentTimings.length > 20) recentTimings.shift();
  });
}

function checkSession(token) {
  if (!developmentApi() || !token) {
    const error = new Error('请先登录工作台。');
    error.status = 401;
    throw error;
  }
}

async function optionalVideoPoster(path, control) {
  // Prefer the native picker's thumbnail. Older pickers sometimes omit it;
  // supported runtimes can decode one frame without touching the video bytes.
  if (typeof wx.createVideoDecoder !== 'function' || typeof wx.createOffscreenCanvas !== 'function') return '';
  let decoder, source, canvas;
  const release = method => { try { Promise.resolve(decoder?.[method]?.()).catch(() => {}); } catch { /* optional native cleanup */ } };
  try {
    decoder = wx.createVideoDecoder();
    await deadline(Promise.resolve(decoder.start({ source: path, mode: 1 })), 2500, '视频封面读取超时。', control, () => release('stop'));
    let frame;
    for (let i = 0; i < 20 && !frame; i++) {
      if (control?.cancelled) throw cancelledError();
      frame = decoder.getFrameData();
      if (!frame) await deadline(new Promise(resolve => setTimeout(resolve, 40)), 100, '视频封面读取超时。', control);
    }
    if (!frame || !Number.isSafeInteger(frame.width) || !Number.isSafeInteger(frame.height) || frame.width < 1 || frame.height < 1 || frame.width * frame.height > 8_294_400) return '';
    const rgba = frame.data instanceof ArrayBuffer ? new Uint8Array(frame.data) : ArrayBuffer.isView(frame.data) ? new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength) : null;
    if (!rgba || rgba.length !== frame.width * frame.height * 4) return '';
    source = wx.createOffscreenCanvas({ type: '2d', width: frame.width, height: frame.height });
    const context = source.getContext('2d'), pixels = context.createImageData(frame.width, frame.height);
    pixels.data.set(rgba); context.putImageData(pixels, 0, 0);
    const width = Math.min(IMAGE_POLICY.maxWidth, frame.width), height = Math.max(1, Math.round(frame.height * width / frame.width));
    canvas = wx.createOffscreenCanvas({ type: '2d', width, height });
    canvas.getContext('2d').drawImage(source, 0, 0, width, height);
    const output = await platformCall((success, fail) => wx.canvasToTempFilePath({ canvas, fileType: 'jpg', quality: .8, success, fail }), control,
      '视频封面生成失败', late => removeTempFile(late?.tempFilePath));
    return output?.tempFilePath || '';
  } catch (error) {
    if (error.cancelled || control?.cancelled) throw cancelledError();
    // A missing/unsupported thumbnail API must not reject a valid video.
    return '';
  } finally {
    release('stop'); release('remove');
    if (source) { source.width = 1; source.height = 1; }
    if (canvas) { canvas.width = 1; canvas.height = 1; }
  }
}

async function uploadFile(merchantId, token, kind, file, control, update = () => {}) {
  checkSession(token);
  if (control?.cancelled) throw cancelledError();
  if (!LIMITS[kind] || !file?.tempFilePath) throw new Error('文件已失效，请重新选择。');
  const started = Date.now();
  const path = '/api/merchants/' + encodeURIComponent(merchantId) + '/media';
  let task;
  let transport = 'native';
  let preparedAt = started;
  const temporaryFiles = new Set();
  try {
    update('preparing', 0);
    if (kind === 'image') {
      file = await compressImage(file, control);
      delete file.posterData;
      temporaryFiles.add(file.tempFilePath);
    } else {
      // Video bytes never enter the image crop/compressor. Verify the actual
      // container and measured size, including MOV's QuickTime declaration.
      const size = assertFileSize('video', await actualFileSize(file.tempFilePath, control));
      const format = await actualFileFormat(file.tempFilePath, 'video', control, 'video-input');
      const videoPath = await normalizeFilePath(file.tempFilePath, size, format, control);
      if (videoPath !== file.tempFilePath) temporaryFiles.add(videoPath);
      file = { ...file, ...format, tempFilePath: videoPath, size };
      if (!file.thumbTempFilePath && !file.posterData) {
        const posterPath = await optionalVideoPoster(videoPath, control);
        if (posterPath) { temporaryFiles.add(posterPath); file.thumbTempFilePath = posterPath; }
      }
    }
    if (kind === 'video' && (file.thumbTempFilePath || file.posterData)) {
      let posterPath = file.thumbTempFilePath;
      if (!posterPath) {
        if (typeof file.posterData !== 'string' || !file.posterData.length || !wx.env?.USER_DATA_PATH) throw new Error('无法读取视频封面，请重新选择。');
        posterPath = wx.env.USER_DATA_PATH + '/media-poster-' + Date.now() + '-' + (++nextJob) + '.jpg';
        temporaryFiles.add(posterPath);
        await platformCall((success, fail) => wx.getFileSystemManager().writeFile({
          filePath: posterPath, data: file.posterData, encoding: 'base64', success, fail,
        }), control, '视频封面写入失败', () => removeTempFile(posterPath));
      }
      const poster = await compressImage({ tempFilePath: posterPath }, control, 'poster-output');
      temporaryFiles.add(poster.tempFilePath);
      file.posterData = await deadline(new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
        filePath: poster.tempFilePath, encoding: 'base64',
        success: result => resolve(result.data), fail: () => reject(new Error('无法读取视频封面，请重新选择。')),
      })), 15000, '读取视频封面超时，请重新选择。', control);
      if (typeof file.posterData !== 'string' || !file.posterData.length || file.posterData.length > Math.ceil(IMAGE_POLICY.maxBytes / 3) * 4) throw new Error('视频封面读取失败，请重新选择。');
    }
    preparedAt = Date.now();
    if (control?.cancelled) throw cancelledError();
    if (typeof wx.uploadFile === 'function') {
      update('uploading', 0);
      const pending = new Promise((resolve, reject) => {
        task = wx.uploadFile({
          url: developmentApi() + path + '/upload', filePath: file.tempFilePath, name: 'file',
          header: { Authorization: 'Bearer ' + token }, formData: { kind, ...(file.posterData ? { poster: file.posterData } : {}),
            ...(file.sourceMediaId ? { sourceMediaId: file.sourceMediaId } : {}) }, timeout: 45000,
          success(result) {
            let body;
            try { body = typeof result.data === 'string' ? JSON.parse(result.data) : result.data; }
            catch { reject(new Error('上传响应不完整，请重试。')); return; }
            if (result.statusCode >= 200 && result.statusCode < 300 && body?.id) { resolve(body); return; }
            const error = new Error(body?.error?.message || (result.statusCode === 404
              ? '上传暂不可用，请稍后重试。' : '文件上传失败，请重试。'));
            error.status = result.statusCode;
            error.code = body?.error?.code;
            reject(error);
          },
          fail(error) {
            reject(control?.cancelled ? cancelledError() : new Error(
              /timeout/i.test(error?.errMsg || '') ? '上传超时，请重试。' : '上传连接失败，请检查手机和电脑的 Wi-Fi 后重试。'));
          },
        });
        task?.onProgressUpdate?.(event => update('uploading', Math.max(0, Math.min(100, Number(event.progress) || 0))));
      });
      return await deadline(pending, 46000, '上传超时，请重试。', control, () => task?.abort?.());
    }
    // Compatibility for old runtimes and the local API harness.
    transport = 'json';
    update('preparing', 0);
    const reading = new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
      filePath: file.tempFilePath, encoding: 'base64',
      success: result => resolve(result.data), fail: () => reject(new Error('无法读取文件，请重新选择。')),
    }));
    const data = await deadline(reading, 15000, '读取文件超时，请重新添加。', control);
    if (control?.cancelled) throw cancelledError();
    update('uploading', null);
    return await deadline(request(path, {
      method: 'POST', token, data: { kind, data, contentType: file.contentType, ...(file.posterData ? { posterData: file.posterData } : {}),
        ...(file.sourceMediaId ? { sourceMediaId: file.sourceMediaId } : {}) }, timeout: 45000, onTask: value => { task = value; },
    }), 46000, '上传超时，请重新添加。', control, () => task?.abort?.());
  } finally {
    for (const path of temporaryFiles) removeTempFile(path);
    recentTimings.push({ kind, bytes: file.size || 0, transport, prepareMs: preparedAt - started, elapsedMs: Date.now() - started });
    if (recentTimings.length > 20) recentTimings.shift();
  }
}

async function chooseAndUpload(merchantId, token, kind, count = 1, onSelection) {
  checkSession(token);
  if (!LIMITS[kind]) throw new Error('请选择图片或视频。');
  const files = await pickMedia(kind, count);
  if (!files.length || onSelection?.() === false) return [];
  const uploaded = [];
  try {
    for (const file of files) uploaded.push({ ...await uploadFile(merchantId, token, kind, file), src: file.tempFilePath, posterSrc: file.thumbTempFilePath || '' });
    return uploaded;
  } catch (error) { error.uploaded = uploaded; throw error; }
}

function createMediaQueue({ merchantId, token, onChange, onUploaded, onError, prepareFile }) {
  let jobs = [];
  let selecting = false;
  let running = null;
  let selectControl;
  let disposed = false;
  const emit = () => {
    if (disposed) return;
    onChange({
      choosing: selecting,
      uploading: jobs.some(job => ['queued', 'preparing', 'uploading'].includes(job.state)),
      jobs: jobs.map(({ id, kind, src, state, progress, error }) => ({
        id, kind, src, state, progress, error,
        busy: ['queued', 'preparing', 'uploading'].includes(state),
        label: state === 'queued' ? '等待上传' : state === 'preparing' ? '正在处理文件'
          : state === 'uploading' ? (progress === null ? '正在上传' : '正在上传 ' + progress + '%') : error,
      })),
    });
  };
  async function drain() {
    if (running || disposed) return running;
    running = (async () => {
      for (;;) {
        const job = jobs.find(item => item.state === 'queued');
        if (!job || disposed) return;
        job.control = cancellation();
        try {
          const asset = await uploadFile(merchantId, token, job.kind, job.file, job.control, (state, progress) => {
            if (!jobs.includes(job) || job.control.cancelled || disposed) return;
            Object.assign(job, { state, progress });
            emit();
          });
          if (disposed || !jobs.includes(job) || job.control.cancelled) continue;
          jobs = jobs.filter(item => item !== job);
          onUploaded({ ...asset, src: job.file.tempFilePath, posterSrc: job.file.thumbTempFilePath || '' }, { replaceId: job.replaceId });
        } catch (error) {
          if (!disposed && jobs.includes(job)) {
            Object.assign(job, { state: 'failed', error: error.message || '上传失败，请重试。' });
            emit();
            await onError?.(error, { id: job.id, kind: job.kind });
          }
        }
        emit();
      }
    })();
    try { await running; } finally { running = null; }
  }
  return {
    async add(kind, file, { replaceId } = {}) {
      if (disposed || selecting || jobs.some(job => job.state !== 'failed')) return false;
      checkSession(token);
      jobs.push({ id: 'upload-' + (++nextJob), kind, file, replaceId,
        src: kind === 'image' ? file.tempFilePath : (file.thumbTempFilePath || ''),
        state: 'queued', progress: 0, error: '' });
      emit();
      await drain();
      return true;
    },
    async choose(kind, count = 1) {
      if (disposed || selecting || jobs.some(job => job.state !== 'failed')) return;
      checkSession(token);
      selecting = true;
      const control = cancellation();
      selectControl = control;
      emit();
      try {
        const selected = await pickMedia(kind, count, control);
        const files = [];
        const seen = new Set();
        for (const file of selected) {
          if (disposed || control.cancelled) return;
          if (seen.has(file.tempFilePath)) continue;
          seen.add(file.tempFilePath);
          const prepared = prepareFile ? await prepareFile(file, kind, control) : file;
          if (prepared) files.push(prepared);
        }
        if (disposed || control.cancelled) return;
        for (const file of files) jobs.push({
          id: 'upload-' + (++nextJob), kind, file,
          src: kind === 'image' ? file.tempFilePath : (file.thumbTempFilePath || ''),
          state: 'queued', progress: 0, error: '',
        });
        selecting = false;
        emit();
        await drain();
      } catch (error) {
        if (!disposed && !error.cancelled) await onError?.(error);
      } finally { if (selectControl === control) { selecting = false; emit(); } }
    },
    retry(id) {
      const job = jobs.find(item => item.id === id);
      if (!job || job.state !== 'failed' || disposed) return;
      Object.assign(job, { state: 'queued', progress: 0, error: '' });
      emit();
      return drain();
    },
    remove(id) {
      const job = jobs.find(item => item.id === id);
      jobs = jobs.filter(item => item !== job);
      job?.control?.cancel();
      emit();
    },
    cancel(id) {
      const job = jobs.find(item => item.id === id);
      if (!job) return;
      if (job.control) job.control.cancel();
      else { Object.assign(job, { state: 'failed', error: '已取消，可重试或移除。' }); emit(); }
    },
    cancelSelection() { selectControl?.cancel(); selecting = false; emit(); },
    dispose() {
      disposed = true;
      selectControl?.cancel();
      for (const job of jobs) job.control?.cancel();
      jobs = [];
    },
  };
}

module.exports = { chooseAndUpload, createMediaQueue, createMediaControl: cancellation, recentTimings };
