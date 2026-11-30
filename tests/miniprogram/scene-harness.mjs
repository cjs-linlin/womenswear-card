import { createRequire } from 'node:module';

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
  return { storage, calls };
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
