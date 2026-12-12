// Independent offline package verification. No candidate refresh, native app,
// browser attachment, environment credentials or production network access.
import { readdir, readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const mini = join(root, 'src/miniprogram');
const output = join(root, 'tests/evidence/v2-pure-showcase/independent-compile');
await mkdir(output, { recursive: true });
async function walk(dir) {
  return (await Promise.all((await readdir(dir, { withFileTypes: true }))
    .filter(row => !row.name.includes('.private'))
    .map(row => row.isDirectory() ? walk(join(dir, row.name)) : join(dir, row.name)))).flat();
}
const files = (await walk(mini)).filter(file => /\.(js|json|wxml|wxss)$/.test(file));
const app = JSON.parse(await readFile(join(mini, 'app.json'), 'utf8'));
const digest = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const before = Object.fromEntries(await Promise.all(files.map(async file => [relative(mini, file).replaceAll('\\', '/'), await digest(file)])));
const results = [], references = [], failures = [];
const binaries = 'D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
const wxssRoots = ['app.wxss', ...app.pages.map(page => page + '.wxss'),
  ...files.map(file => relative(mini, file).replaceAll('\\', '/')).filter(file => /^components\/.+\/index\.wxss$/.test(file)).sort()];
for (const [ext, binary, flags, target] of [['.wxml', 'wcc.exe', ['-d'], 'wxml.js'], ['.wxss', 'wcsc.exe', ['-pc', String(wxssRoots.length)], 'wxss.js']]) {
  let inputs = files.filter(file => file.endsWith(ext)).map(file => relative(mini, file).replaceAll('\\', '/')).sort();
  if (ext === '.wxss') inputs = [...wxssRoots, ...inputs.filter(file => !wxssRoots.includes(file))];
  const result = spawnSync(join(binaries, binary), [...flags, '-o', join(output, target), ...inputs], { cwd: mini, encoding: 'utf8', windowsHide: true });
  results.push({ binary, count: inputs.length, ...(ext === '.wxss' ? { pageRootCount: wxssRoots.length } : {}), status: result.status, stderr: result.stderr, error: result.error?.message });
}
for (const file of files.filter(file => file.endsWith('.js'))) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true });
  results.push({ file: relative(mini, file).replaceAll('\\', '/'), status: result.status, stderr: result.stderr, error: result.error?.message });
  for (const [, target] of (await readFile(file, 'utf8')).matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    try { references.push({ from: relative(mini, file), to: relative(mini, createRequire(file).resolve(target)) }); }
    catch { failures.push({ from: relative(mini, file), missing: target }); }
  }
}
async function verify(from, target) {
  try { await access(target); references.push({ from: relative(mini, from), to: relative(mini, target) }); }
  catch { failures.push({ from: relative(mini, from), missing: relative(mini, target) }); }
}
for (const file of files) {
  const text = await readFile(file, 'utf8');
  if (file.endsWith('.json')) for (const target of Object.values(JSON.parse(text).usingComponents || {})) {
    const base = target.startsWith('/') ? join(mini, target.slice(1)) : resolve(dirname(file), target);
    for (const ext of ['.js', '.json', '.wxml', '.wxss']) await verify(file, base + ext);
  }
  if (/\.(?:wxml|wxss)$/.test(file)) for (const match of text.matchAll(/(?:<(?:import|include)\b[^>]*\bsrc=['"]([^'"]+)['"]|@import\s+['"]([^'"]+)['"])/g)) {
    const target = match[1] || match[2];
    await verify(file, target.startsWith('/') ? join(mini, target.slice(1)) : resolve(dirname(file), target));
  }
}
for (const page of app.pages) for (const ext of ['.js', '.json', '.wxml', '.wxss']) await verify(join(mini, 'app.json'), join(mini, page + ext));
const changed = [];
for (const [file, sha] of Object.entries(before)) if (await digest(join(mini, file)) !== sha) changed.push(file);
const report = { passed: results.every(row => row.status === 0) && !failures.length && !changed.length, createdAt: new Date().toISOString(), sourceRoot: mini, method: 'Official offline WCC/WCSC, Node syntax, JSON and local references; no native WeChat or device claim', pages: app.pages, javascript: files.filter(file => file.endsWith('.js')).length, json: files.filter(file => file.endsWith('.json')).length, results, references, failures, changedDuringRun: changed, sourceDigests: before };
await writeFile(join(output, 'checks.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.passed, compilers: results.slice(0, 2), pages: report.pages, javascript: report.javascript, json: report.json, references: references.length, failures, changedDuringRun: changed }, null, 2));
if (!report.passed) process.exitCode = 1;
