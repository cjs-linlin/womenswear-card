import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';

// This bootstrap creates an isolated production HTTP process with synthetic
// services only. It never opens a database or permits a provider transport.
const BOOTSTRAP = String.raw`
  import root from './project.config.json' with { type: 'json' };
  import { startProductionMerchantServer, runProductionCli } from './src/server/production-server.mjs';
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const environment = {
    NODE_ENV: 'production', PORT: '8080', CARD_STORAGE_BACKEND: 'cloudbase-pg', CARD_CLOUDBASE_PG_ENABLED: '1',
    CARD_CLOUDBASE_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_CLOUDBASE_REGION: 'ap-shanghai',
    CARD_CLOUDBASE_BASE_URL: 'https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com',
    CARD_CLOUDBASE_STORAGE_BUCKET: 'card-business-private',
    CLOUDBASE_APIKEY: encode({alg:'HS256'}) + '.' + encode({role:'service_role'}) + '.' + Buffer.from('fixture').toString('base64url'),
    CARD_WECHAT_APP_ID: root.appid, CARD_WECHAT_APP_SECRET: 'b'.repeat(32),
    ADMIN_USERNAME: 'child-fixture', ADMIN_PASSWORD: 'Child-fixture-password-123',
    ADMIN_PUBLIC_ORIGIN: 'https://admin.production.invalid',
    CARD_WECOM_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64url'),
  };
  let drains = 0, closes = 0;
  const services = {
    ready: true,
    adminAuth: { enabled:true },
    store: { getPlatformContact: async () => ({note:'synthetic child',wechatId:'',phone:'',qrAssetId:null}),
      drainNotifications: async () => { drains++; throw new Error('worker must remain disabled'); } },
    runRequest: (actor, work) => Promise.resolve().then(work),
    runWorker: work => work(), httpActor: () => ({kind:'public'}),
    close: async () => {
      closes++;
      process.stdout.write(JSON.stringify({ event:'storage-closed', drains, closes }) + '\n');
      process.stdin.destroy();
    },
  };
  const service = await runProductionCli({ startServer: () => startProductionMerchantServer({environment, port:0,
    storageServices: services, wechatFetch: async () => { throw new Error('external transport forbidden'); }}) });
  process.stdout.write(JSON.stringify({event:'listening',port:service.port,host:service.host}) + '\n');
  process.stdin.setEncoding('utf8');
  let input = '';
  process.stdin.on('data', chunk => {
    input += chunk;
    if (!input.includes('\n')) return;
    const signal = input.trim();
    input = '';
    if (signal === 'SIGTERM' || signal === 'SIGINT') process.emit(signal);
  });
`;

function request(port, path) {
  return new Promise((resolve, reject) => {
    const pending = httpRequest({ hostname: '127.0.0.1', port, path, headers: { Host: 'admin.production.invalid' }, agent: false }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    pending.on('error', reject);
    pending.end();
  });
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`new Node production process serves admin and closes once on ${signal}${process.platform === 'win32' ? ' callback (Windows emit)' : ''}`, { timeout: 10_000 }, async t => {
    const child = spawn(process.execPath, ['--input-type=module', '--eval', BOOTSTRAP], {
      cwd: new URL('../../', import.meta.url), windowsHide: true,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const exited = once(child, 'exit');
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
    let stdout = '', stderr = '';
    const messages = [];
    child.stderr.on('data', chunk => { stderr += chunk; });
    const listening = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.stdout.on('data', chunk => {
        stdout += chunk;
        const lines = stdout.split('\n');
        stdout = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('{')) continue;
          const item = JSON.parse(line);
          messages.push(item);
          if (item.event === 'listening') resolve(item);
        }
      });
      child.once('exit', code => { if (!messages.some(item => item.event === 'listening')) reject(new Error(`child exited ${code}: ${stderr}`)); });
    });
    const started = await listening;
    assert.equal(started.host, '0.0.0.0');
    assert.equal((await request(started.port, '/admin/')).status, 200);
    assert.equal((await request(started.port, '/readyz')).status, 200);
    assert.equal(JSON.parse((await request(started.port, '/api/public/platform-contact')).body).note, 'synthetic child');
    if (process.platform === 'win32') child.stdin.write(signal + '\n');
    else child.kill(signal);
    const [code, signalCode] = await exited;
    assert.equal(code, 0, stderr);
    assert.equal(signalCode, null);
    assert.deepEqual(messages.filter(item => item.event === 'storage-closed'), [{ event: 'storage-closed', drains: 0, closes: 1 }]);
    assert.equal(stderr.includes('synthetic-signature'), false);
  });
}
