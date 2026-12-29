import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import vm from 'node:vm';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const mobileRoot = join(root, 'src/mobile-web');
const lucideRoot = join(root, 'src/admin-web/assets/lucide');
const ADMIN = { username: 'synthetic-static-admin', password: 'Synthetic-static-admin-2026!', sessionFilename: ':memory:' };
const NEW_ICONS = ['house', 'id-card', 'chevron-right', 'chevron-down', 'qr-code', 'map-pin', 'user', 'lock'];

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'mobile-web-static-'));
  const filename = join(directory, 'isolated.sqlite');
  const service = await startLocalMerchantServer({
    filename, port: 0, authMode: 'development', adminConfiguration: ADMIN,
    storeFactory: async ({ filename: dbFile, options }) => createAsyncMerchantStore(openLocalMerchantStore(dbFile, options)),
  });
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  async function send(path, { method = 'GET', headers = {}, body, redirect = 'follow' } = {}) {
    const response = await fetch(service.url + path, { method, headers, body, redirect });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, bytes, text: bytes.toString('utf8') };
  }
  return { service, send };
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => entry.isDirectory()
    ? walk(join(directory, entry.name))
    : [join(directory, entry.name)]));
  return nested.flat();
}

function dockerignoreMatcher(text) {
  const lines = text.split(/\r?\n/).filter(line => line && !line.startsWith('#'));
  const expression = pattern => {
    let result = '';
    for (let i = 0; i < pattern.length; i++) {
      if (pattern.slice(i, i + 3) === '**/') { result += '(?:.*/)?'; i += 2; }
      else if (pattern.slice(i, i + 2) === '**') { result += '.*'; i++; }
      else if (pattern[i] === '*') result += '[^/]*';
      else if (pattern[i] === '?') result += '[^/]';
      else result += pattern[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^(?:' + result.replace(/\/$/, '') + ')(?:/.*)?$');
  };
  const rules = lines.map(line => ({ include: line.startsWith('!'), regex: expression(line.replace(/^!/, '')) }));
  return { lines, included: path => rules.reduce((state, rule) => rule.regex.test(path) ? rule.include : state, true) };
}

function readServiceWorker(source) {
  const sandbox = { self: { addEventListener() {} } };
  vm.createContext(sandbox);
  const value = vm.runInContext(`${source}\n;({ cache: CACHE, shell: SHELL })`, sandbox, { timeout: 1000 });
  return { cache: value.cache, shell: Array.from(value.shell) };
}

test('mobile-web static shell and new lucide assets are served with public headers', async t => {
  const f = await fixture(t);
  const assetRoutes = [
    ['/m/', 'index.html', 'text/html; charset=utf-8'],
    ['/m/index.html', 'index.html', 'text/html; charset=utf-8'],
    ['/m/styles.css', 'styles.css', 'text/css; charset=utf-8'],
    ['/m/visitor-preview.css', 'visitor-preview.css', 'text/css; charset=utf-8'],
    ...['app.js', 'card-poster.js', 'mobile-api.js', 'upload-queue.js', 'sw.js', 'visitor-preview.js', 'mag-video.js'].map(file =>
      ['/m/' + file, file, 'text/javascript; charset=utf-8']),
    ['/m/manifest.webmanifest', 'manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['/m/assets/lock.svg', 'assets/lock.svg', 'image/svg+xml'],
    ['/m/icons/icon-192.png', 'icons/icon-192.png', 'image/png'],
    ['/m/icons/icon-512.png', 'icons/icon-512.png', 'image/png'],
    ...NEW_ICONS.map(name => ['/admin/assets/lucide/' + name + '.svg', null, 'image/svg+xml']),
  ];
  for (const [path, file, type] of assetRoutes) {
    const source = file === null ? await readFile(join(lucideRoot, path.split('/').pop())) : await readFile(join(mobileRoot, file));
    const get = await f.send(path);
    assert.equal(get.status, 200, path);
    assert.equal(get.headers.get('cache-control'), 'no-store', path);
    assert.equal(get.headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(get.headers.get('content-security-policy'), "frame-ancestors 'none'", path);
    assert.equal(get.headers.get('content-type'), type, path);
    assert.ok(get.bytes.length > 0, path);
    assert.ok(get.bytes.equals(source), path);
  }
  for (const path of ['/m', '/m?from=bookmark']) {
    const redirect = await f.send(path, { redirect: 'manual' });
    assert.equal(redirect.status, 302, path);
    assert.equal(redirect.headers.get('location'), '/m/', path);
    assert.equal(redirect.headers.get('cache-control'), 'no-store', path);
  }
  for (const path of ['/m/unknown.js', '/m/README.md', '/admin/assets/lucide/unknown.svg', '/admin/assets/lucide/LICENSE.md']) {
    const missing = await f.send(path);
    assert.equal(missing.status, 404, path);
    assert.equal(missing.headers.get('cache-control'), 'no-store', path);
  }

  const indexText = await readFile(join(mobileRoot, 'index.html'), 'utf8');
  assert.match(indexText, /<meta name="theme-color" content="#F6F7F8">/);
  assert.doesNotMatch(indexText, /#F5F6F8/i);
  const stylesLink = indexText.indexOf('<link rel="stylesheet" href="/m/styles.css">');
  const previewLink = indexText.indexOf('<link rel="stylesheet" href="/m/visitor-preview.css">');
  assert.ok(stylesLink >= 0 && previewLink > stylesLink, 'visitor-preview.css follows styles.css');
  assert.doesNotMatch(indexText, /<style\b/i);
  assert.doesNotMatch(indexText, /\son[a-z]+\s*=/i);
  assert.ok(!indexText.includes('/admin/ui-kit/'), 'index.html must not load admin ui-kit stylesheet');
  assert.doesNotMatch(indexText, /ui-kit\.css/i);
  const scriptTags = [...indexText.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptTags.length, 1);
  assert.match(scriptTags[0][1], /\bsrc="\/m\/app\.js"/);
  assert.equal(scriptTags[0][2].trim(), '');
  for (const match of indexText.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    const response = await f.send(match[1]);
    assert.equal(response.status, 200, match[1]);
  }

  const manifest = JSON.parse(await readFile(join(mobileRoot, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.background_color, '#F6F7F8');
  assert.equal(manifest.theme_color, '#F6F7F8');
  assert.equal(manifest.id, '/m/');
  assert.equal(manifest.start_url, '/m/');
  assert.equal(manifest.scope, '/m/');
  for (const icon of manifest.icons) {
    const response = await f.send(icon.src);
    assert.equal(response.status, 200, icon.src);
    assert.equal(response.headers.get('content-type'), 'image/png', icon.src);
  }

  const previewCss = await readFile(join(mobileRoot, 'visitor-preview.css'), 'utf8');
  assert.ok(previewCss.startsWith('.visitor-preview{position:fixed;'));
  assert.match(previewCss, /\.vp-header\{/);
  assert.match(previewCss, /\.vp-contact-card\{/);
  for (const legacy of ['.header-actions', '.preview-trigger', '.menu-trigger', '.module-locked', '.hero-lock-row', '.app-header', '.merchant-name']) {
    assert.ok(!previewCss.includes(legacy), 'legacy selector remains: ' + legacy);
  }
  const appSource = await readFile(join(mobileRoot, 'app.js'), 'utf8');
  assert.ok(appSource.includes('<a class="login-icp" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">粤ICP备2026173420号-3</a>'), 'login page renders the minimal ICP footer link');
  const mobileCss = await readFile(join(mobileRoot, 'styles.css'), 'utf8');
  assert.match(mobileCss, /\.login-icp\s*\{[^}]*font-size:\s*var\(--m-fs-10\)[^}]*color:\s*var\(--m-muted\)/, 'login ICP footer stays minimal muted small text');
  const posterSource = await readFile(join(mobileRoot, 'card-poster.js'), 'utf8');
  assert.ok(!posterSource.includes('扫码查看名片'), 'card poster must not render the removed scan caption');
  for (const legacy of ['下载图片', 'hero.description', '#f0efeb', '#171717', 'productSku', '款号', 'poster-download', 'hero.slogan']) {
    assert.ok(!posterSource.includes(legacy), 'card poster must not keep legacy drawing: ' + legacy);
  }
  for (const token of ['#1A1A1A', '#F7F5F0', '#F9F8F6', '#0C0C0C', 'drawTrackedText', 'fitTrackedText', "qrSvg(url, { dark: '#0C0C0C' })"]) {
    assert.ok(posterSource.includes(token), 'card poster missing: ' + token);
  }
  assert.ok(!/englishName\s*\|\|\s*brandName/.test(posterSource), 'english eyebrow must never fall back to the Chinese brand name');
  assert.match(posterSource, /englishName:\s*text\(hero\.englishName\),/);
  assert.match(posterSource, /englishName:\s*text\(englishName\)\.toUpperCase\(\)/);
});

test('wechat site verification file is served at the site root exactly and allowed in the Docker context', async t => {
  const verificationPath = '/db88ad9508bfe999518e45414826e70b.txt';
  const expectedText = '86e9bbd5fd74b11f8bd15c41193c3fa2e2e1c603';
  const source = await readFile(join(root, 'src/server/wechat-site-verification.txt'));
  assert.equal(source.toString('utf8'), expectedText);
  assert.equal(source.length, 40);
  const f = await fixture(t);
  const get = await f.send(verificationPath);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(get.headers.get('content-length'), '40');
  assert.equal(get.headers.get('cache-control'), 'no-store');
  assert.equal(get.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(get.bytes.equals(source));
  assert.equal(get.text, expectedText);
  const head = await f.send(verificationPath, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(head.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(head.headers.get('content-length'), '40');
  assert.equal(head.headers.get('cache-control'), 'no-store');
  const post = await f.send(verificationPath, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
  assert.equal(post.headers.get('cache-control'), 'no-store');

  const { included } = dockerignoreMatcher(await readFile(join(root, '.dockerignore'), 'utf8'));
  assert.equal(included('src/server/wechat-site-verification.txt'), true, 'verification file must be included in the Docker build context');
  const dockerfile = await readFile(join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^COPY --chown=node:node src\/server\/ \.\/src\/server\/$/m);
});

test('mobile service worker v29 caches only public shell paths and every entry responds 200', async t => {
  const source = await readFile(join(mobileRoot, 'sw.js'), 'utf8');
  const { cache, shell } = readServiceWorker(source);
  assert.equal(cache, 'card-mobile-public-shell-v29');
  assert.match(source, /key\.startsWith\('card-mobile-public-shell-'\) && key !== CACHE/);
  assert.equal(new Set(shell).size, shell.length, 'shell entries must be unique');
  assert.equal(shell.length, 61, 'shell entry count');
  const mobileFiles = (await walk(mobileRoot)).map(file => '/m/' + relative(mobileRoot, file).replaceAll('\\', '/')).filter(entry => entry !== '/m/sw.js').sort();
  const shellMobileFiles = shell.filter(entry => entry.startsWith('/m/') && !entry.endsWith('/')).sort();
  assert.deepEqual(shellMobileFiles, mobileFiles, 'shell covers exactly the existing mobile static files');
  const lucideFiles = (await readdir(lucideRoot)).filter(name => name.endsWith('.svg')).sort();
  const shellLucide = shell.filter(entry => entry.startsWith('/admin/assets/lucide/')).map(entry => entry.split('/').pop());
  assert.equal(shellLucide.length, 45, 'shell caches no additional lucide icons');
  assert.ok(shellLucide.every(name => lucideFiles.includes(name)), 'shell lucide icons must exist in assets');
  assert.ok(shell.every(entry => !entry.startsWith('/admin/ui-kit/')), 'admin ui-kit assets must not be cached by /m shell');
  assert.ok(shell.every(entry => !/\.woff2?$/i.test(entry)), 'font assets must not be cached by /m shell');
  for (const required of [
    '/m/', '/m/index.html', '/m/styles.css', '/m/card-poster.js', '/m/app.js', '/m/mobile-api.js',
    '/m/upload-queue.js', '/m/visitor-preview.js', '/m/visitor-preview.css', '/m/mag-video.js', '/m/assets/lock.svg',
    '/m/manifest.webmanifest', '/m/icons/icon-192.png', '/m/icons/icon-512.png',
    '/admin/media-policy.js', '/admin/qr-code.js',
    ...NEW_ICONS.map(name => '/admin/assets/lucide/' + name + '.svg'),
    ...['archive', 'check', 'copy', 'eye', 'pencil', 'plus', 'search', 'tags', 'trash-2', 'x',
      'image', 'video', 'grip-vertical', 'lock', 'scissors', 'layers', 'gem', 'factory', 'handshake',
      'shirt', 'phone', 'sliders-horizontal', 'send'].map(name => '/admin/assets/lucide/' + name + '.svg'),
  ]) assert.ok(shell.includes(required), 'shell missing ' + required);
  const f = await fixture(t);
  for (const entry of shell) {
    assert.ok(entry.startsWith('/m/') || entry.startsWith('/admin/'), 'unexpected cache path ' + entry);
    assert.ok(!entry.includes('/api/'), 'API path must not be cached ' + entry);
    assert.ok(!entry.includes('?') && !entry.includes('#'), 'query/hash path must not be cached ' + entry);
    assert.ok(!entry.includes('..'), 'traversal path must not be cached ' + entry);
    const response = await f.send(entry);
    assert.equal(response.status, 200, entry);
    assert.equal(response.headers.get('cache-control'), 'no-store', entry);
    assert.ok(response.bytes.length > 0, entry);
  }
});

test('dockerignore positive allowlist covers mobile-web, all lucide SVGs and new icons, while denying private paths', async () => {
  const text = await readFile(join(root, '.dockerignore'), 'utf8');
  const { lines, included } = dockerignoreMatcher(text);

  const mobileFiles = (await walk(mobileRoot))
    .map(file => 'src/mobile-web/' + relative(mobileRoot, file).replaceAll('\\', '/')).sort();
  for (const file of mobileFiles) assert.equal(included(file), true, 'mobile file not allowed: ' + file);
  const mobileExplicit = lines.filter(line => line.startsWith('!src/mobile-web/') && !line.endsWith('/')).sort();
  assert.deepEqual(mobileExplicit, mobileFiles.map(file => '!' + file).sort());

  const lucideFiles = (await readdir(lucideRoot)).filter(name => name.endsWith('.svg')).sort();
  for (const name of NEW_ICONS) assert.ok(lucideFiles.includes(name + '.svg'), 'missing lucide asset ' + name);
  for (const name of lucideFiles) assert.equal(included('src/admin-web/assets/lucide/' + name), true, 'lucide file not allowed: ' + name);
  const lucideExplicit = lines.filter(line => line.startsWith('!src/admin-web/assets/lucide/') && line.endsWith('.svg')).sort();
  assert.deepEqual(lucideExplicit, lucideFiles.map(name => '!src/admin-web/assets/lucide/' + name).sort());
  assert.equal(included('src/admin-web/merchant-login.js'), true);
  assert.equal(included('src/admin-web/ui-kit/assets/fonts/Inter-latin-1.woff2'), true);
  assert.equal(included('src/visitor-web/visitor.js'), true);

  for (const denied of [
    '.env.production',
    '.private/production.json',
    '.tmp/build/secrets.txt',
    'src/mobile-web/.private/credentials.json',
    'src/mobile-web/local.sqlite',
    'src/mobile-web/local.sqlite-journal',
    'src/server/local-data/merchants.sqlite',
    'src/server/node_modules/module/index.mjs',
    'wechat-login.json',
    'tests/evidence/mobile-merchant-h5/preview.mjs',
  ]) assert.equal(included(denied), false, 'private/test path included: ' + denied);

  const dockerfile = await readFile(join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^COPY --chown=node:node src\/mobile-web\/ \.\/src\/mobile-web\/$/m);
  assert.match(dockerfile, /^COPY --chown=node:node src\/admin-web\/ \.\/src\/admin-web\/$/m);
});

function loadPosterExports(source) {
  const code = source
    .replace(/^import .*;\r?$/gm, '')
    .replace(/\bexport\s+(?=(?:async\s+)?(?:const|let|var|function)\b)/g, '');
  const sandbox = {};
  vm.createContext(sandbox);
  return vm.runInContext(`${code}\n;({ POSTER_WIDTH, POSTER_HEIGHT, POSTER_STYLES, POSTER_FONTS, POSTER_QR_CARDS, galleryImageLayout, posterSources, fitTrackedText, drawTrackedText })`, sandbox, { timeout: 1000 });
}
const plain = value => JSON.parse(JSON.stringify(value));
const rectsOf = value => plain(value);

test('round 2 posters share identical drawing code with pen geometry, tracking and gallery degradation', async () => {
  const mobileSource = await readFile(join(mobileRoot, 'card-poster.js'), 'utf8');
  const visitorSource = await readFile(join(root, 'src/visitor-web/visitor-poster.js'), 'utf8');
  const sharedBlock = source => {
    const start = source.indexOf('// --- shared poster drawing');
    const end = source.indexOf('// --- end shared poster drawing ---');
    assert.ok(start >= 0 && end > start, 'shared poster block markers must exist');
    return source.slice(start, end);
  };
  assert.equal(sharedBlock(mobileSource), sharedBlock(visitorSource), 'card-poster.js and visitor-poster.js must share identical drawing code');

  const poster = loadPosterExports(mobileSource);
  assert.equal(poster.POSTER_WIDTH, 750);
  assert.equal(poster.POSTER_HEIGHT, 1200);
  assert.deepEqual(plain(poster.POSTER_STYLES), ['minimal', 'gallery', 'single']);
  assert.equal(plain(poster.POSTER_QR_CARDS).minimal.x, 558);
  assert.equal(plain(poster.POSTER_QR_CARDS).minimal.y, 1008);
  assert.equal(plain(poster.POSTER_QR_CARDS).minimal.width, 144);
  assert.equal(plain(poster.POSTER_QR_CARDS).minimal.height, 144);
  assert.deepEqual(plain(poster.POSTER_QR_CARDS.minimal.inner), { x: 568, y: 1018, width: 124, height: 124 });
  assert.deepEqual(plain(poster.POSTER_QR_CARDS.gallery), { x: 574, y: 1024, width: 128, height: 128, inner: { x: 584, y: 1034, width: 108, height: 108 } });
  assert.deepEqual(plain(poster.POSTER_QR_CARDS.single), { x: 574, y: 1028, width: 128, height: 128, inner: { x: 584, y: 1038, width: 108, height: 108 } });

  assert.match(poster.POSTER_FONTS.serif, /"Noto Serif SC"/);
  assert.match(poster.POSTER_FONTS.sans, /"Noto Sans SC"/);
  assert.match(poster.POSTER_FONTS.latin, /"Inter"/);
  for (const stack of Object.values(plain(poster.POSTER_FONTS))) assert.ok(!/https?:\/\//.test(stack), 'font stacks must stay local');
  for (const source of [mobileSource, visitorSource]) {
    assert.ok(!/https?:\/\//.test(source), 'poster source must not reference external URLs');
    assert.ok(!/@font-face/.test(source), 'poster source must not declare web fonts');
    for (const legacy of ['扫码查看名片', '下载图片', 'hero.description', '#f0efeb', '#171717', 'productSku', '款号']) {
      assert.ok(!source.includes(legacy), 'poster must not keep legacy drawing: ' + legacy);
    }
    for (const token of ['#1A1A1A', '#F7F5F0', '#F9F8F6', '#0C0C0C', 'drawTrackedText', 'fitTrackedText']) {
      assert.ok(source.includes(token), 'poster missing: ' + token);
    }
  }

  assert.deepEqual(rectsOf(poster.galleryImageLayout(3)), [
    { x: 48, y: 192, width: 406, height: 764 },
    { x: 464, y: 192, width: 238, height: 376 },
    { x: 464, y: 578, width: 238, height: 378 },
  ]);
  assert.deepEqual(rectsOf(poster.galleryImageLayout(2)), [
    { x: 48, y: 192, width: 406, height: 764 },
    { x: 464, y: 192, width: 238, height: 764 },
  ]);
  assert.deepEqual(rectsOf(poster.galleryImageLayout(1)), [{ x: 48, y: 192, width: 654, height: 764 }]);
  assert.deepEqual(rectsOf(poster.galleryImageLayout(0)), [{ x: 48, y: 192, width: 654, height: 764 }]);

  const hero = { mediaIds: ['hero1'] };
  const featured = [{ mediaIds: ['hero1'] }, { mediaIds: ['f1'] }];
  const products = [{ mediaIds: ['p1'] }, { mediaIds: ['p2'] }, { mediaIds: ['p3'] }];
  assert.deepEqual(Array.from(poster.posterSources('gallery', hero, featured, products)), ['hero1', 'f1', 'p1']);
  assert.deepEqual(Array.from(poster.posterSources('minimal', hero, featured, products)), ['hero1']);
  assert.deepEqual(Array.from(poster.posterSources('single', hero, featured, [{ mediaIds: ['p1'] }])), ['p1']);
  assert.deepEqual(Array.from(poster.posterSources('single', hero, featured, [])), ['hero1']);
  assert.deepEqual(Array.from(poster.posterSources('gallery', { mediaIds: [] }, [], [])), []);

  const metricCtx = () => {
    const ctx = {
      calls: [],
      save() {}, restore() {},
      measureText: value => ({ width: Array.from(value).length * 10 }),
      fillText(value, x, y) { ctx.calls.push({ value, x, y }); },
    };
    return ctx;
  };
  const ctx = metricCtx();
  assert.equal(poster.fitTrackedText(ctx, 'ABC', 2, 100), 'ABC');
  assert.equal(poster.fitTrackedText(ctx, 'ABCDEF', 2, 50), 'ABC…');
  const centered = metricCtx();
  poster.drawTrackedText(centered, 'AB', 100, 10, 2, 'center');
  assert.equal(centered.textBaseline, 'top');
  assert.equal(centered.textAlign, 'left');
  assert.deepEqual(centered.calls.map(call => call.value), ['A', 'B']);
  assert.equal(centered.calls[0].x, 89);
  assert.equal(centered.calls[1].x, 101);
  assert.ok(centered.calls.every(call => call.y === 10));
  const right = metricCtx();
  poster.drawTrackedText(right, 'AB', 100, 10, 2, 'right');
  assert.equal(right.calls[0].x, 78);
  const truncated = metricCtx();
  poster.drawTrackedText(truncated, 'ABCDEF', 0, 0, 2, 'left', 50);
  assert.deepEqual(truncated.calls.map(call => call.value), ['A', 'B', 'C', '…']);
});

test('qr-code.js keeps the default #18181B foreground and accepts a poster dark color', async () => {
  const source = await readFile(join(root, 'src/admin-web/qr-code.js'), 'utf8');
  assert.match(source, /export function qrSvg\(text, \{ dark = '#18181B' \} = \{\}\)/);
  const code = source.replace(/\bexport\s+(?=function\b)/g, '');
  const sandbox = { TextEncoder };
  vm.createContext(sandbox);
  const { qrSvg } = vm.runInContext(`${code}\n;({ qrSvg })`, sandbox, { timeout: 1000 });
  const url = 'http://127.0.0.1/c/demo';
  const defaultSvg = qrSvg(url);
  assert.ok(defaultSvg.includes('<path fill="#18181B"'));
  assert.ok(!defaultSvg.includes('#0C0C0C'));
  const posterSvg = qrSvg(url, { dark: '#0C0C0C' });
  assert.ok(posterSvg.includes('<path fill="#0C0C0C"'));
  assert.ok(!posterSvg.includes('#18181B'));
  assert.equal(posterSvg.replace('#0C0C0C', '#18181B'), defaultSvg, 'only the dark fill changes');
});

test('AI 视频抽帧上传卡片、紧凑工具栏与 AI 推荐默认勾选已接线', async () => {
  const appSource = await readFile(join(mobileRoot, 'app.js'), 'utf8');
  const css = await readFile(join(mobileRoot, 'styles.css'), 'utf8');
  for (const token of [
    'function defaultAiFrameSelection(session)',
    'class="ai-video-upload"',
    '上传短视频自动抽帧',
    '支持 MP4 / MOV，不超过 18 MB',
    'class="ai-video-toolbar"',
    '重新选择视频',
    '已选 ${material.picked.length} / ${AI_MAX_FRAME_REFS} 张',
    'material.picked = defaultAiFrameSelection(material.session);',
    'return selected.length ? selected : [frames[0].index];',
  ]) assert.ok(appSource.includes(token), 'app.js missing ' + token);
  assert.ok(!appSource.includes('选择短视频</button>'), 'legacy small video button must be removed');
  assert.match(css, /\.ai-video-upload\s*\{[^}]*border:\s*1px dashed var\(--m-line-strong\)/);
  assert.match(css, /\.ai-video-upload\s*\{[^}]*background:\s*var\(--m-fill\)/);
  assert.match(css, /\.ai-video-upload-title\s*\{[^}]*font-size:\s*var\(--m-fs-13\)/);
  assert.match(css, /\.ai-video-upload-sub\s*\{[^}]*color:\s*var\(--m-muted\)/);
  assert.match(css, /\.ai-video-toolbar\s*\{[^}]*justify-content:\s*space-between/);
  assert.match(css, /\.ai-video-reselect\s*\{[^}]*min-height:\s*32px/);
});

test('AI 模特图类型、素材带入与预设模特选择已接线且无场景选择控件', async () => {
  const appSource = await readFile(join(mobileRoot, 'app.js'), 'utf8');
  const css = await readFile(join(mobileRoot, 'styles.css'), 'utf8');
  for (const token of [
    'function newAiMaterialState()',
    'materials: { flat: newAiMaterialState(), model: newAiMaterialState() }',
    'function prepareAiModelMaterials(ai)',
    'function ensureAiModelOptions(',
    "api.requestAi('/model-options')",
    "api.requestAi('/model-shot'",
    'function aiModelPickerHtml(ai)',
    '正在加载模特…',
    'data-ai-options-retry',
    '重新加载',
    'data-ai-type="model"',
    'data-ai-model-section',
    'data-ai-model="${esc(model.id)}"',
    'function aiGenerateLabel(ai)',
    "生成模特图",
    'AI 正在生成${noun}…',
    "ai.type === 'model' ? 'ai-model.png' : 'ai-flat-lay.png'",
    'storeAiPending(ai.jobId, state.merchant.id, ai.type)',
    '可切换模特，重绘会自动换一个姿势',
  ]) assert.ok(appSource.includes(token), 'app.js missing ' + token);
  assert.ok(!appSource.includes('当前仅平拍图可用'), 'legacy disabled model type comment must be removed');
  assert.ok(!appSource.includes('data-ai-scene'), 'manual model scene picker must be removed');
  assert.ok(!appSource.includes('sceneId'), 'frontend must not send or store sceneId');
  assert.ok(!appSource.includes('模特与场景'), 'legacy scene loading copy must be removed');
  assert.match(css, /\.ai-model-card\s*\{[^}]*border:\s*1\.5px solid transparent/);
  assert.match(css, /\.ai-model-card\[aria-pressed=true\]\s*\{[^}]*border-color:\s*var\(--m-accent\)/);
  assert.match(css, /\.ai-model-thumb\s*\{[^}]*aspect-ratio:\s*3\s*\/\s*4/);
  assert.match(css, /\.ai-model-check\s*\{[^}]*background:\s*var\(--m-accent\)/);
  assert.ok(!css.includes('.ai-scene-list'), 'scene picker styles must be removed');
});

test('mobile card account entry, compact drawer and 180x288 preview are wired without legacy logout rows', async () => {
  const appSource = await readFile(join(mobileRoot, 'app.js'), 'utf8');
  const css = await readFile(join(mobileRoot, 'styles.css'), 'utf8');
  for (const token of [
    'data-action="card-account"', 'aria-label="当前账号"', 'aria-haspopup="dialog"', "icon('user')",
    'openAccountPanel', 'dialog-drawer account-drawer',
    "api.request('/auth/logout', { method: 'POST', allowUnauthorized: true })",
    'data-account-action="switch"', 'data-account-action="logout"', 'data-account-phone', 'data-account-brand',
    '切换账号', '退出登录', "brandHeader('card'",
  ]) assert.ok(appSource.includes(token), 'app.js missing ' + token);
  assert.ok(!/data-action="logout"/.test(appSource), 'legacy bottom logout action must stay removed');
  assert.ok(!appSource.includes('data-action="logout"'));
  assert.ok(!appSource.includes('accountLabel'));
  assert.ok(!/function logout\(/.test(appSource));

  assert.match(css, /\.card-poster-frame\s*\{[^}]*min-height:\s*288px/);
  assert.match(css, /\.card-poster-preview\s*\{[^}]*width:\s*180px[^}]*height:\s*288px[^}]*aspect-ratio:\s*5\s*\/\s*8[^}]*object-fit:\s*contain/);
  assert.match(css, /\.card-poster-placeholder\s*\{[^}]*width:\s*180px[^}]*height:\s*288px/);
  assert.match(css, /\.dialog\.dialog-drawer\.account-drawer\s*\{[^}]*min-height:\s*0[^}]*height:\s*auto[^}]*max-height:\s*88dvh/);
  assert.match(css, /\.account-entry\s*\{[^}]*width:\s*44px[^}]*height:\s*44px/);
  assert.match(css, /\.account-entry-inner\s*\{[^}]*width:\s*32px[^}]*height:\s*32px[^}]*border-radius:\s*var\(--m-r-pill\)/);
  assert.match(css, /\.account-switch\s*\{[^}]*background:\s*var\(--m-accent\)/);
  assert.match(css, /\.account-logout\s*\{[^}]*background:\s*var\(--m-danger-soft\)[^}]*color:\s*var\(--m-danger\)/);
  assert.ok(!css.includes('.card-account'));
});

test('new lucide SVGs are standard 24px stroke assets and every referenced icon is served', async t => {
  const lucideFiles = (await readdir(lucideRoot)).filter(name => name.endsWith('.svg')).sort();
  for (const name of NEW_ICONS) {
    const source = await readFile(join(lucideRoot, name + '.svg'), 'utf8');
    assert.match(source, /^<svg\b/, name);
    assert.match(source, /\bwidth="24"/, name);
    assert.match(source, /\bheight="24"/, name);
    assert.match(source, /\bviewBox="0 0 24 24"/, name);
    assert.match(source, /\bfill="none"/, name);
    assert.match(source, /\bstroke="#18181B"/, name);
    assert.match(source, /\bstroke-width="1\.5"/, name);
    assert.match(source, /\bstroke-linecap="round"/, name);
    assert.match(source, /\bstroke-linejoin="round"/, name);
    assert.match(source, /<(?:path|rect|circle|line|polyline|polygon|ellipse)\b/, name);
    assert.doesNotMatch(source, /<svg[^>]*>\s*<\/svg>/, name);
  }

  const iconSet = new Set(lucideFiles.map(name => name.slice(0, -4)));
  const referenced = new Set();
  for (const file of ['app.js', 'visitor-preview.js']) {
    const source = await readFile(join(mobileRoot, file), 'utf8');
    for (const match of source.matchAll(/['"]([a-z0-9-]+)['"]/g)) if (iconSet.has(match[1])) referenced.add(match[1]);
  }
  for (const name of ['layers', 'shirt', 'phone', 'heart', 'image', 'chevron-left']) assert.ok(referenced.has(name), 'icon reference not detected: ' + name);

  const f = await fixture(t);
  for (const name of iconSet) {
    const response = await f.send('/admin/assets/lucide/' + name + '.svg');
    assert.equal(response.status, 200, name);
    assert.equal(response.headers.get('content-type'), 'image/svg+xml', name);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', name);
    assert.equal(response.headers.get('cache-control'), 'no-store', name);
    assert.ok(response.bytes.length > 0, name);
  }
  for (const name of referenced) {
    const response = await f.send('/admin/assets/lucide/' + name + '.svg');
    assert.equal(response.status, 200, 'app.js icon not served: ' + name);
  }
});
