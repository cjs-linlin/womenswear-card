import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { openLocalMerchantStore } from '../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const webRoot = join(root, 'src/visitor-web');
const ADMIN = { username: 'synthetic-static-admin', password: 'Synthetic-static-admin-2026!', sessionFilename: ':memory:' };
const PASSWORD = 'Synthetic-static-2026!';
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'";
const versionOf = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 12);
const etagOf = bytes => `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"`;
const REVALIDATE = 'public, max-age=0, must-revalidate';
const IMMUTABLE = 'public, max-age=31536000, immutable';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'visitor-h5-static-'));
  const filename = join(directory, 'isolated.sqlite');
  let raw;
  const service = await startLocalMerchantServer({
    filename, port: 0, authMode: 'development', adminConfiguration: ADMIN,
    storeFactory: async ({ filename: dbFile, options }) => {
      raw = openLocalMerchantStore(dbFile, options);
      return createAsyncMerchantStore(raw);
    },
  });
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const merchant = raw.createMerchant('合成静态商家');
  await raw.setMobileCredentials(merchant.id, { phone: '13800000031', password: PASSWORD });

  async function send(path, { method = 'GET', headers = {}, body } = {}) {
    const response = await fetch(service.url + path, { method, headers, body });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, bytes, text: bytes.toString('utf8') };
  }
  const login = await send('/api/mobile/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: service.url },
    body: JSON.stringify({ phone: '13800000031', password: PASSWORD }),
  });
  assert.equal(login.status, 200, login.text);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  const card = await send('/api/mobile/card', { headers: { Cookie: cookie } });
  assert.equal(card.status, 200, card.text);
  const slug = JSON.parse(card.text).slug;
  return { service, send, slug };
}

test('visitor-web static closure matches route allowlist, Dockerfile, dockerignore and local asset references', async t => {
  const files = (await readdir(webRoot, { withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => entry.name).sort();
  assert.deepEqual(files, ['index.html', 'mag-video.js', 'visitor-poster.js', 'visitor-view.js', 'visitor.css', 'visitor.js']);

  const dockerignore = (await readFile(join(root, '.dockerignore'), 'utf8')).split(/\r?\n/).map(line => line.trim());
  const visitorAllow = dockerignore.filter(line => line.startsWith('!src/visitor-web')).sort();
  assert.deepEqual(visitorAllow, ['!src/visitor-web/', ...files.map(name => '!src/visitor-web/' + name)].sort());
  const dockerfile = await readFile(join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^COPY --chown=node:node src\/visitor-web\/ \.\/src\/visitor-web\/$/m);

  const f = await fixture(t);
  const assetRoutes = new Map([
    ['/c/visitor.css', { file: 'visitor.css', type: 'text/css; charset=utf-8' }],
    ...['visitor.js', 'visitor-view.js', 'visitor-poster.js', 'mag-video.js'].map(file =>
      ['/c/' + file, { file, type: 'text/javascript; charset=utf-8' }]),
  ]);
  assert.deepEqual([...assetRoutes.values()].map(item => item.file).sort(), files.filter(name => name !== 'index.html'));
  const sources = new Map();
  for (const [path, asset] of assetRoutes) {
    const source = await readFile(join(webRoot, asset.file));
    sources.set(path, source);
    const version = versionOf(source);
    const etag = etagOf(source);
    const get = await f.send(path);
    assert.equal(get.status, 200, path);
    assert.equal(get.headers.get('cache-control'), REVALIDATE, path);
    assert.equal(get.headers.get('etag'), etag, path);
    assert.equal(get.headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(get.headers.get('content-type'), asset.type, path);
    assert.equal(get.headers.get('content-length'), String(source.length), path);
    assert.ok(get.bytes.equals(source), path);
    const head = await f.send(path, { method: 'HEAD' });
    assert.equal(head.status, 200, path);
    assert.equal(head.bytes.length, 0, path);
    assert.equal(head.headers.get('content-length'), String(source.length), path);
    assert.equal(head.headers.get('content-type'), asset.type, path);
    assert.equal(head.headers.get('cache-control'), REVALIDATE, path);
    assert.equal(head.headers.get('etag'), etag, path);
    const versioned = await f.send(`${path}?v=${version}`);
    assert.equal(versioned.status, 200, path);
    assert.equal(versioned.headers.get('cache-control'), IMMUTABLE, path);
    assert.equal(versioned.headers.get('etag'), etag, path);
    assert.ok(versioned.bytes.equals(source), path);
    const stale = await f.send(`${path}?v=000000000000`);
    assert.equal(stale.status, 200, path);
    assert.equal(stale.headers.get('cache-control'), REVALIDATE, path);
    for (const query of ['', `?v=${version}`]) {
      const revalidated = await f.send(`${path}${query}`, { headers: { 'If-None-Match': etag } });
      assert.equal(revalidated.status, 304, path + query);
      assert.equal(revalidated.bytes.length, 0, path + query);
      assert.equal(revalidated.headers.get('etag'), etag, path + query);
      assert.equal(revalidated.headers.get('cache-control'), query ? IMMUTABLE : REVALIDATE, path + query);
    }
    assert.equal((await f.send(path, { method: 'POST' })).status, 405, path);
  }

  const indexBytes = await readFile(join(webRoot, 'index.html'));
  const indexText = indexBytes.toString('utf8');
  const expectedPage = indexText
    .replace('href="/c/visitor.css"', `href="/c/visitor.css?v=${versionOf(sources.get('/c/visitor.css'))}"`)
    .replace('src="/c/visitor.js"', `src="/c/visitor.js?v=${versionOf(sources.get('/c/visitor.js'))}"`);
  assert.notEqual(expectedPage, indexText, 'index.html references versioned visitor assets');
  const page = await f.send('/c/' + f.slug);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('content-security-policy'), CSP);
  assert.equal(page.text, expectedPage);
  assert.equal(page.headers.get('content-length'), String(Buffer.byteLength(expectedPage)));
  const pageHead = await f.send('/c/' + f.slug, { method: 'HEAD' });
  assert.equal(pageHead.status, 200);
  assert.equal(pageHead.bytes.length, 0);
  assert.equal(pageHead.headers.get('content-length'), String(Buffer.byteLength(expectedPage)));
  assert.equal((await f.send('/c/' + f.slug, { method: 'POST' })).status, 405);

  for (const path of ['/c/foo.js', '/c/visitor.js.map', '/c/README.md', '/c/short', '/c/visitor.js/extra']) {
    const missing = await f.send(path);
    assert.equal(missing.status, 404, path);
    assert.equal(missing.headers.get('cache-control'), 'no-store', path);
  }

  const icpLink = '<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">粤ICP备2026173420号-3</a>';
  assert.ok(indexText.includes(`<footer class="visitor-icp">${icpLink}</footer>`), 'visitor page renders the minimal ICP footer');
  assert.doesNotMatch(indexText.replaceAll('https://beian.miit.gov.cn/', ''), /https?:\/\//);
  assert.doesNotMatch(indexText, /<[^>]+\son[a-z]+\s*=/i);
  const scriptTags = [...expectedPage.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptTags.length, 1);
  assert.match(scriptTags[0][1], new RegExp(`\\bsrc="/c/visitor\\.js\\?v=${versionOf(sources.get('/c/visitor.js'))}"`));
  assert.equal(scriptTags[0][2].trim(), '');

  const localPaths = new Set();
  for (const match of indexText.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (match[1].startsWith('/')) localPaths.add(match[1]);
  }
  for (const file of files.filter(name => /\.(?:js|css)$/.test(name))) {
    const source = await readFile(join(webRoot, file), 'utf8');
    assert.doesNotMatch(source, /https?:\/\//, file);
    assert.doesNotMatch(source, /\b(?:alert|confirm|prompt)\s*\(/, file);
    assert.doesNotMatch(source, /\son[a-z]+\s*=/i, file);
    for (const match of source.matchAll(/['"](\/(?:c|admin|m)\/[A-Za-z0-9_./-]+\.(?:js|css|svg|png|webmanifest))['"]/g)) {
      localPaths.add(match[1]);
    }
    for (const match of source.matchAll(/icon\('([a-z0-9-]+)'\)/g)) {
      localPaths.add('/admin/assets/lucide/' + match[1] + '.svg');
    }
    const iconSet = /const BUSINESS_ICONS = new Set\(\[([\s\S]*?)\]\);/.exec(source);
    if (iconSet) {
      for (const match of iconSet[1].matchAll(/'([a-z0-9-]+)'/g)) {
        localPaths.add('/admin/assets/lucide/' + match[1] + '.svg');
      }
    }
  }
  assert.ok(localPaths.has('/c/visitor.css'));
  assert.ok(localPaths.has('/c/visitor.js'));
  assert.ok(localPaths.has('/c/visitor-view.js'));
  assert.ok(localPaths.has('/c/visitor-poster.js'));
  assert.ok(localPaths.has('/admin/qr-code.js'));
  assert.ok(localPaths.has('/m/assets/lock.svg'));
  for (const path of localPaths) {
    const response = await f.send(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('cache-control'), path.startsWith('/c/') ? REVALIDATE : 'no-store', path);
    assert.ok((response.headers.get('content-type') || '').length > 0, path);
    assert.ok(response.bytes.length > 0, path);
  }
});

test('visitor H5 and mobile preview drop hero intro, poster download and long-press blockers', async () => {
  const mobileRoot = join(root, 'src/mobile-web');
  const view = await readFile(join(webRoot, 'visitor-view.js'), 'utf8');
  const visitorCss = await readFile(join(webRoot, 'visitor.css'), 'utf8');
  const visitorJs = await readFile(join(webRoot, 'visitor.js'), 'utf8');
  const visitorPoster = await readFile(join(webRoot, 'visitor-poster.js'), 'utf8');
  const previewJs = await readFile(join(mobileRoot, 'visitor-preview.js'), 'utf8');
  const previewCss = await readFile(join(mobileRoot, 'visitor-preview.css'), 'utf8');
  const mobileApp = await readFile(join(mobileRoot, 'app.js'), 'utf8');
  const mobileCss = await readFile(join(mobileRoot, 'styles.css'), 'utf8');
  const mobilePoster = await readFile(join(mobileRoot, 'card-poster.js'), 'utf8');

  const heroBody = /function hero\(module\) \{([\s\S]*?)\n  \}/.exec(view);
  assert.ok(heroBody, 'hero() renderer must exist');
  assert.ok(!/\bdescription\b/.test(heroBody[1]), 'visitor hero must not read or render module.description');
  assert.ok(!heroBody[1].includes('hero-intro'), 'visitor hero must not render hero-intro');
  assert.ok(!view.includes('hero-intro'), 'visitor-view.js must not contain hero-intro');
  assert.ok(!visitorCss.includes('.hero-intro'), 'visitor.css must not define .hero-intro');

  assert.ok(!previewJs.includes('vp-hero-description'), 'visitor-preview.js must not render vp-hero-description');
  assert.ok(!previewCss.includes('vp-hero-description'), 'visitor-preview.css must not define vp-hero-description');

  for (const [name, source] of [['visitor-poster.js', visitorPoster], ['card-poster.js', mobilePoster]]) {
    assert.ok(!/hero\.description/.test(source), name + ' must not read hero.description');
    assert.ok(!/\bdescription\b/.test(source), name + ' must not keep description fallback');
    assert.ok(!/\bslogan\b/.test(source), name + ' must not keep the removed hero slogan block');
    assert.ok(!source.includes('扫码查看名片'), name + ' must not render the removed scan caption');
    assert.ok(!source.includes('下载图片'), name + ' must not render a download label');
    assert.ok(!/productSku|款号/.test(source), name + ' must not draw SKU text');
    assert.ok(!source.includes('#f0efeb') && !source.includes('#171717'), name + ' must not keep legacy backgrounds');
    assert.ok(!/englishName\s*\|\|\s*brandName/.test(source), name + ' must not fill the english eyebrow with the brand name');
    assert.ok(!/https?:\/\//.test(source), name + ' must not reference external URLs');
    assert.ok(!/@font-face/.test(source), name + ' must not declare web fonts');
    for (const token of ['#1A1A1A', '#F7F5F0', '#F9F8F6', '#0C0C0C', 'drawTrackedText', 'fitTrackedText', "qrSvg(url, { dark: '#0C0C0C' })"]) {
      assert.ok(source.includes(token), name + ' missing: ' + token);
    }
  }
  assert.match(visitorPoster, /export async function buildVisitorPoster\(\{[^}]*\baddress = ''/);
  assert.ok(visitorJs.includes("api('/contact'"), 'visitor poster reads the existing contact endpoint for the address');
  assert.match(visitorJs, /response\?\.locked === false/);
  assert.match(visitorJs, /buildVisitorPoster\(\{ style, slug, url, overview: state\.overview, products, address \}\)/);

  assert.ok(view.includes('<img class="poster-image"'), 'visitor poster stays a real img element');
  assert.ok(view.includes('长按上方海报保存图片或直接转发'), 'visitor poster hint matches /m wording');
  assert.ok(!view.includes('下载图片'), 'visitor poster must not render a download label');
  assert.ok(!view.includes('poster-download'), 'visitor-view.js must not contain poster-download');
  assert.ok(!view.includes('download-poster'), 'visitor-view.js must not contain download-poster');
  assert.ok(!visitorCss.includes('poster-download'), 'visitor.css must not contain poster-download');
  assert.ok(!visitorPoster.includes('download-poster'), 'visitor-poster.js must not contain download-poster');

  assert.ok(mobileApp.includes('<img class="card-poster-image" id="card-poster-image"'), 'mobile poster stays a real img element');
  assert.ok(mobileApp.includes('长按上方海报保存图片或直接转发'), 'mobile poster hint matches');
  assert.ok(!mobileApp.includes('下载图片'), 'mobile poster must not render a download label');
  assert.ok(!mobileApp.includes('card-poster-download'), 'mobile app.js must not contain card-poster-download');
  assert.ok(!mobileCss.includes('poster-download'), 'mobile styles.css must not contain poster-download');

  for (const [name, source] of [['visitor.css', visitorCss], ['visitor-view.js', view], ['visitor.js', visitorJs], ['mobile styles.css', mobileCss], ['mobile app.js', mobileApp]]) {
    assert.ok(!/-webkit-touch-callout\s*:\s*none/i.test(source), name + ' must not block long-press callout');
    // Drag-only selection guards are allowed; global or non-drag user-select:none is not.
    const checked = name.endsWith('.css') ? source.replace(/([^{}]+)\{([^{}]*)\}/g, (rule, selector, body) => {
      const selectors = selector.split(',').map(item => item.trim()).filter(Boolean);
      if (!selectors.length || !selectors.every(item => item.includes('.is-dragging'))) return rule;
      return selector + '{' + body.replace(/(?:^|[;\s])(?:-webkit-)?user-select\s*:\s*none\s*;?/gi, '') + '}';
    }) : source;
    assert.ok(!/user-select\s*:\s*none/i.test(checked), name + ' must not disable long-press selection outside drag state');
  }
  assert.match(visitorCss, /-webkit-touch-callout:\s*default/, 'visitor poster explicitly keeps default long-press callout');
  assert.match(visitorCss, /\.visitor-icp\s*\{[^}]*font-size:\s*11px[^}]*color:\s*var\(--muted\)/, 'visitor ICP footer stays minimal muted small text');
  assert.match(visitorCss, /\.visitor-icp\s+a\s*\{[^}]*text-decoration:\s*none/, 'visitor ICP link stays minimal without underline');
});

test('/c renders two global showcase columns, drops old tag chips from detail and keeps horizontal tracks', async () => {
  const webRoot = join(root, 'src/visitor-web');
  const view = await readFile(join(webRoot, 'visitor-view.js'), 'utf8');
  const visitorCss = await readFile(join(webRoot, 'visitor.css'), 'utf8');
  const visitorJs = await readFile(join(webRoot, 'visitor.js'), 'utf8');

  // Products view: two-column tablist labelled 展示栏目, keeping .tag-tab styling and empty hint.
  assert.ok(view.includes('aria-label="展示栏目"'), 'products tablist must be labelled 展示栏目');
  assert.ok(view.includes('class="tag-tabs"'), 'products keeps the tagged horizontal track container');
  assert.ok(view.includes('class="tag-tab"'), 'products keeps .tag-tab buttons for the two API columns');
  assert.ok(view.includes('该系列暂无款式'), 'empty column reuses 该系列暂无款式');
  assert.ok(view.includes('class="empty-hint"'), 'empty column keeps the existing empty-hint');
  assert.ok(view.includes('products-loading') && view.includes('retry-products'), 'loading/error branches stay');

  // Detail view: old tag chips and tagNames plumbing are removed.
  assert.ok(!/detail-tags|detail-tag/.test(view), 'visitor-view.js must not render old detail tags');
  assert.ok(!/\btagNames\b/.test(view), 'visitor-view.js must not accept tagNames');
  assert.ok(!/item\.tagIds/.test(view), 'visitor detail must not read legacy tagIds for rendering');
  assert.ok(!/detail-tags|detail-tag/.test(visitorCss), 'visitor.css must not define .detail-tags/.detail-tag');
  assert.ok(!/\btagNames\b/.test(visitorJs), 'visitor.js must not build tagNames for detail');
  assert.match(visitorJs, /view\.detail\(\{ detail: state\.detail, favorites: state\.favorites \}\)/, 'paint passes detail without tagNames');

  // Navigation: selectTag only accepts new/hot, openCategory falls back to the first column.
  assert.match(visitorJs, /async function selectTag\(tagId\) \{\s*if \(!\[['"]new['"], ['"]hot['"]\]\.includes\(tagId\) \|\| state\.tab !== 'products'\) return;/);
  assert.match(visitorJs, /async function openCategory\(\)[\s\S]*?state\.tagId = state\.tags\[0\]\?\.id \|\| 'new'/);
  assert.ok(!/tag\.name === title/.test(visitorJs), 'openCategory must not match legacy tag names');
  assert.match(visitorJs, /params\.set\('tagId', tagId\)/, 'fetchAllProducts passes tagId');
  assert.match(visitorJs, /state\.productsByTag\.set\(state\.tagId, firstProducts\)/, 'products cache keyed by column id');

  // Horizontal tracks preserved.
  assert.match(visitorJs, /HORIZONTAL_TRACKS = '\.featured-strip, \.category-strip, \.tag-tabs, \.gallery'/);
  assert.match(visitorCss, /\.tag-tabs\s*\{[^}]*overflow-x:\s*auto/, '.tag-tabs keeps horizontal scrolling');
  assert.match(visitorCss, /\.empty-state\s*\{/, '.empty-state rule stays');
});
