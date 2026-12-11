import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const JPEG_FIXTURE = readFileSync(new URL('../fixtures/v2/jpeg-72x72.jpg', import.meta.url));

const require = createRequire(import.meta.url);
const root = '../../src/miniprogram/';

export function setData(changes) {
  for (const [key, value] of Object.entries(changes)) {
    const path = key.replace(/\[(\d+)\]/g, '.$1').split('.');
    let target = this.data;
    path.slice(0, -1).forEach((part, i) => {
      target = target[part] ??= /^\d+$/.test(path[i + 1]) ? [] : {};
    });
    target[path.at(-1)] = value;
  }
}

export function mountPage(path) {
  let definition;
  globalThis.Page = value => { definition = value; };
  const file = root + path;
  delete require.cache[require.resolve(file)];
  require(file);
  return { ...definition, data: structuredClone(definition.data), setData };
}

export function mountComponent(path, properties = {}) {
  let definition;
  globalThis.Component = value => { definition = value; };
  const file = root + path;
  delete require.cache[require.resolve(file)];
  require(file);
  const defaults = Object.fromEntries(Object.entries(definition.properties).map(([key, value]) => [key,
    value === String ? '' : value === Boolean ? false : value === Object ? null : value.value]));
  const instance = { ...definition.methods, lifetimes: definition.lifetimes, observers: definition.observers,
    data: { ...defaults, ...structuredClone(definition.data), ...properties }, setData, triggerEvent() {} };
  for (const [key, value] of Object.entries(properties)) definition.observers?.[key]?.call(instance, value);
  return instance;
}

// Platform adapter only: generated files have their own bytes and paths, so the
// application must compress and measure them exactly as it does in WeChat.
export function installMediaFiles(api, fixtures = {}, { interceptReads = true } = {}) {
  const files = new Map(Object.entries(fixtures));
  const processed = [];
  const previousManager = api.getFileSystemManager;
  const getFile = path => {
    const file = files.get(path);
    if (!file || !Buffer.isBuffer(file.bytes)) throw new Error('Unknown media fixture: ' + path);
    return file;
  };
  const resultFile = (sourcePath, width, height, quality) => {
    const source = getFile(sourcePath);
    const bytes = Buffer.from(source.jpegBytes || (source.bytes[0] === 0xff && source.bytes[1] === 0xd8 ? source.bytes : JPEG_FIXTURE));
    const tempFilePath = '/isolated/processed-' + (processed.length + 1) + '.jpg';
    files.set(tempFilePath, { bytes, width, height, type: 'jpeg', jpegBytes: bytes });
    processed.push({ sourcePath, tempFilePath, width, height, quality, bytes: bytes.length });
    return { tempFilePath };
  };
  api.getImageInfo = options => {
    try { const { width, height, type } = getFile(options.src); options.success({ width, height, type }); }
    catch (error) { options.fail?.(error); }
  };
  api.getFileInfo = options => {
    try { options.success({ size: getFile(options.filePath).bytes.length }); }
    catch (error) { options.fail?.(error); }
  };
  api.compressImage = options => {
    try { options.success(resultFile(options.src, options.compressedWidth, options.compressedHeight, options.quality)); }
    catch (error) { options.fail?.(error); }
  };
  api.createOffscreenCanvas = options => {
    const canvas = { ...options,
      createImage: () => ({ set src(path) { this.path = path; queueMicrotask(() => this.onload()); } }),
      getContext: () => ({ fillRect() {}, drawImage(image) { canvas.sourcePath = image.path; } }),
    };
    return canvas;
  };
  api.canvasToTempFilePath = options => {
    try {
      if (options.fileType !== 'jpg') throw new Error('Expected JPEG export');
      options.success(resultFile(options.canvas.sourcePath, options.canvas.width, options.canvas.height, options.quality * 100));
    } catch (error) { options.fail?.(error); }
  };
  api.getFileSystemManager = () => {
    const previous = previousManager?.() || {};
    return { ...previous,
      readFile(options) {
        if (!interceptReads && options.encoding === 'base64') return previous.readFile(options);
        try { const bytes = getFile(options.filePath).bytes;
          const slice = bytes.subarray(options.position || 0, options.length ? (options.position || 0) + options.length : undefined);
          options.success({ data: options.encoding ? slice.toString(options.encoding) : Uint8Array.from(slice).buffer }); }
        catch (error) { options.fail?.(error); }
      },
      copyFile(options) {
        try { const source = getFile(options.srcPath); files.set(options.destPath, { ...source, bytes: Buffer.from(source.bytes) }); options.success?.({}); }
        catch (error) { options.fail?.(error); }
      },
      getFileInfo: api.getFileInfo,
      unlink(options) { files.delete(options.filePath); options.success?.(); },
    };
  };
  api.env = { USER_DATA_PATH: '/isolated', ...(api.env || {}) };
  return { files, processed };
}

export function installWx(t, handler) {
  const previous = { wx: globalThis.wx, Page: globalThis.Page, Component: globalThis.Component };
  t.after(() => Object.assign(globalThis, previous));
  const storage = new Map(), calls = [];
  globalThis.wx = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getWindowInfo: () => ({ statusBarHeight: 44 }),
    getMenuButtonBoundingClientRect: () => ({ top: 48, bottom: 80, left: 280, right: 367, height: 32 }),
    getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    hideShareMenu() {}, showShareMenu() {}, showToast() {}, navigateBack() {},
    request(options) {
      const parsed = new URL(options.url);
      const call = { path: parsed.pathname + parsed.search, method: options.method, data: options.data,
        token: options.header?.Authorization?.replace(/^Bearer /, '') };
      calls.push(call);
      Promise.resolve().then(() => handler(call)).then(result => {
        options.success({ statusCode: result.status ?? 200, data: result.body ?? result });
      }).catch(error => options.fail({ errMsg: error.message }));
      return { abort() {} };
    },
    downloadFile(options) {
      calls.push({ path: new URL(options.url).pathname, method: 'DOWNLOAD' });
      options.success({ statusCode: 200, tempFilePath: '/isolated/' + calls.length + '.png' });
    },
  };
  return { storage, calls, media: installMediaFiles(globalThis.wx) };
}

export const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
export const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
export async function until(predicate, description = 'pending page update') {
  const end = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() >= end) throw new Error('Timed out: ' + description);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
