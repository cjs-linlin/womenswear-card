import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile, cp, access } from 'node:fs/promises';
import { resolve, join, relative, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const mobile = join(root, 'src/mobile-web');
const output = join(root, 'tests/evidence/mobile-merchant-h5');
const build = join(root, '.tmp/mobile-merchant-h5/web-build');
async function walk(dir) { return (await Promise.all((await readdir(dir, { withFileTypes: true })).map(e => e.isDirectory() ? walk(join(dir, e.name)) : join(dir, e.name)))).flat(); }
const sha = buffer => createHash('sha256').update(buffer).digest('hex');
const rel = path => relative(root, path).replaceAll('\\', '/');
const protectedBaseline = JSON.parse(await readFile(join(root, '.tmp/mobile-merchant-h5/protected-baseline.json'), 'utf8'));
const protectedChecks = [];
for (const [folder, before] of Object.entries(protectedBaseline)) {
  const files = await walk(join(root, folder));
  const after = Object.fromEntries(await Promise.all(files.map(async path => [relative(join(root, folder), path).replaceAll('\\', '/'), sha(await readFile(path))])));
  assert.deepEqual(after, before, `Protected directory changed: ${folder}`);
  protectedChecks.push({ folder, files: files.length, unchanged: true });
}
const mobileFiles = await walk(mobile);
const serverFiles = (await walk(join(root, 'src/server'))).filter(path => /(?:local-mobile[^\\/]*|mobile-merchant[^\\/]*)\.mjs$/.test(path));
const common = ['src/server/local-server.mjs', 'src/server/local-merchant-store.mjs', 'src/server/local-merchant-content.mjs', 'src/server/storage/contracts.mjs', 'src/server/storage/cloudbase-pg/ui2-content-rules.mjs', 'src/admin-web/app.js', 'src/admin-web/merchant-login.js'].map(p => join(root, p));
const scripts = [...new Set([...mobileFiles.filter(path => extname(path) === '.js'), ...serverFiles, ...common])];
const syntax = scripts.map(path => {
  const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, `${rel(path)}: ${result.stderr}`); return { file: rel(path), passed: true };
});
const manifestFile = mobileFiles.find(path => /manifest\.(?:json|webmanifest)$/.test(path));
assert.ok(manifestFile, 'PWA manifest exists');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
assert.equal(manifest.display, 'standalone'); assert.ok(manifest.start_url.startsWith('/m')); assert.ok(manifest.scope.startsWith('/m'));
const assets = [];
function sourceFor(reference, owner) {
  const value = reference.split(/[?#]/)[0];
  if (value.startsWith('/m/')) return join(mobile, value.slice(3));
  if (value === '/admin/media-policy.js') return join(root, 'src/miniprogram/lib/media-policy.js');
  if (value.startsWith('/admin/')) return join(root, 'src/admin-web', value.slice(7));
  if (value.startsWith('.')) return resolve(dirname(owner), value);
  return null;
}
async function checkReference(reference, owner) {
  if (!reference || reference.startsWith('#') || reference.startsWith('data:')) return;
  assert.ok(!/^https?:\/\//i.test(reference), `External build dependency: ${reference}`);
  const path = sourceFor(reference, owner);
  if (path) { await access(path); assets.push({ from: rel(owner), reference, file: rel(path) }); }
}
const html = await readFile(join(mobile, 'index.html'), 'utf8');
assert.match(html, /apple-mobile-web-app-capable/);
assert.match(html, /name=["']viewport["']/);
for (const match of html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) await checkReference(match[1], join(mobile, 'index.html'));
for (const file of mobileFiles.filter(p => /\.(?:js|css|html)$/.test(p))) {
  const source = await readFile(file, 'utf8');
  assert.ok(!/<web-view\b/i.test(source), `Forbidden web-view: ${rel(file)}`);
  assert.ok(!/\b(?:alert|confirm|prompt)\s*\(/.test(source), `Native dialog call: ${rel(file)}`);
  if (extname(file) === '.js') for (const match of source.matchAll(/\b(?:from\s*|import\s*)["']([^"']+)["']/g)) await checkReference(match[1], file);
  if (extname(file) === '.css') for (const match of source.matchAll(/url\(["']?([^"')]+)["']?\)/g)) await checkReference(match[1], file);
}
const iconChecks = [];
for (const icon of manifest.icons || []) {
  await checkReference(icon.src, manifestFile);
  const path = sourceFor(icon.src.startsWith('/') ? icon.src : './' + icon.src, manifestFile);
  assert.ok(path, 'Resolvable PWA icon');
  const bytes = await readFile(path);
  if (icon.type === 'image/png' || path.endsWith('.png')) {
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    assert.equal(`${width}x${height}`, icon.sizes); iconChecks.push({ src: icon.src, width, height });
  }
}
assert.ok(iconChecks.some(row => row.width === 192)); assert.ok(iconChecks.some(row => row.width === 512));
await mkdir(build, { recursive: true }); await cp(mobile, join(build, 'm'), { recursive: true });
// Include every public shared dependency. Private APIs/media and local database
// files are intentionally outside this static build.
await cp(join(root, 'src/admin-web/ui-kit'), join(build, 'admin/ui-kit'), { recursive: true });
await cp(join(root, 'src/admin-web/assets'), join(build, 'admin/assets'), { recursive: true });
await cp(join(root, 'src/miniprogram/lib/media-policy.js'), join(build, 'admin/media-policy.js'));
await cp(manifestFile, join(build, 'm/manifest.json'));
await writeFile(join(build, 'README.txt'), 'Local /m static build. Mount with the matching local merchant backend. No database, credentials, private media, or production configuration is packaged.\n');
const digests = Object.fromEntries(await Promise.all([...new Set([...mobileFiles, ...scripts, join(root, 'src/admin-web/styles.css')])].map(async path => [rel(path), sha(await readFile(path))])));
const report = { passed: true, createdAt: new Date().toISOString(), method: 'Node syntax + exact static references + PWA PNG dimensions + isolated static build + protected directory SHA-256 comparison', syntax, assets, iconChecks, protectedChecks, digests, build };
await writeFile(join(output, 'build-check.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: true, javascript: syntax.length, references: assets.length, iconChecks, protectedChecks, build }, null, 2));
