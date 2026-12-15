// Isolated headless Chrome only. Never attaches to an existing browser/profile.
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

const pause = ms => new Promise(resolvePause => setTimeout(resolvePause, ms));

class CdpPage {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.exceptions = [];
    this.requests = [];
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const item = this.pending.get(message.id);
        if (!item) return;
        this.pending.delete(message.id);
        clearTimeout(item.timer);
        if (message.error) item.reject(new Error(message.error.message));
        else item.resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      } else if (message.method === 'Network.requestWillBeSent') {
        const request = message.params.request;
        this.requests.push({ path: new URL(request.url).pathname, method: request.method });
      }
    });
  }

  call(method, params = {}) {
    const id = ++this.sequence;
    const promise = new Promise((resolveCall, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 15000);
      this.pending.set(id, { resolve: resolveCall, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
    promise.catch(() => {});
    return promise;
  }

  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression: typeof expression === 'function' ? `(${expression.toString()})()` : expression,
      awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  }

  async waitFor(expression, timeout = 10000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await this.evaluate(expression)) return;
      await pause(40);
    }
    throw new Error('Headless condition timed out: ' + String(expression));
  }

  async navigate(url) {
    await this.call('Page.navigate', { url });
    await this.waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  }

  async setViewport(width, height) {
    await this.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  async screenshot(path) {
    const { data } = await this.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(path, Buffer.from(data, 'base64'));
  }

  async close() {
    this.socket.close();
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(new Error('Page closed')); }
    this.pending.clear();
  }
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolveOpen, reject) => {
    socket.addEventListener('open', resolveOpen, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  return new CdpPage(socket);
}

export async function launchHeadlessBrowser({ width = 1440, height = 900 } = {}) {
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ];
  let executable;
  for (const candidate of candidates) {
    try { await access(candidate); executable = candidate; break; } catch {}
  }
  if (!executable) throw new Error('No existing Chromium executable found.');
  const profile = await mkdtemp(join(tmpdir(), 'codex-plain-card-visual-'));
  const chrome = spawn(executable, [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
  chrome.on('error', () => {});
  const portFile = join(profile, 'DevToolsActivePort');
  let endpoint;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      const [port, path] = (await readFile(portFile, 'utf8')).trim().split(/\r?\n/);
      endpoint = { http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}${path}` };
      break;
    } catch { await pause(80); }
  }
  if (!endpoint) { chrome.kill(); await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); throw new Error('Isolated headless browser did not start.'); }
  const browser = await connect(endpoint.ws);
  const pages = [];
  return {
    async newPage() {
      const target = await (await fetch(endpoint.http + '/json/new?about:blank', { method: 'PUT' })).json();
      const page = await connect(target.webSocketDebuggerUrl);
      pages.push(page);
      await page.call('Page.enable');
      await page.call('Runtime.enable');
      await page.call('Network.enable');
      await page.setViewport(width, height);
      return page;
    },
    async close() {
      for (const page of pages) await page.close();
      await browser.call('Browser.close').catch(() => {});
      await browser.close();
      await pause(300);
      if (chrome.exitCode === null) chrome.kill();
      const absolute = resolve(profile);
      const tempRoot = resolve(tmpdir()) + sep;
      if (!absolute.startsWith(tempRoot) || !absolute.slice(tempRoot.length).startsWith('codex-plain-card-visual-')) {
        throw new Error('Refusing profile cleanup outside this isolated task.');
      }
      await rm(absolute, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    },
  };
}

