import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const mini = join(root, 'src/miniprogram'), output = join(root, 'tests/evidence/v2-pure-showcase');
async function walk(dir) {
  return (await Promise.all((await readdir(dir, { withFileTypes: true }))
    .filter(row => !row.name.includes('.private'))
    .map(row => row.isDirectory() ? walk(join(dir, row.name)) : join(dir, row.name)))).flat();
}
const digest = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const files = (await walk(mini)).filter(file => /\.(js|json|wxml|wxss)$/.test(file));
const before = Object.fromEntries(await Promise.all(files.map(async file => [relative(mini, file).replaceAll('\\', '/'), await digest(file)])));
const args = ['--import', './tests/support/offline-network.mjs', '--test', '--test-reporter=tap', 'tests/miniprogram/pure-showcase.test.mjs'];
const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000 });
const changed = [];
for (const [file, expected] of Object.entries(before)) if (await digest(join(mini, file)) !== expected) changed.push(file);
const number = name => Number(result.stdout?.match(new RegExp('^# ' + name + ' (\\d+)$', 'm'))?.[1] || 0);
const report = { passed: result.status === 0 && !changed.length, createdAt: new Date().toISOString(), command: 'node ' + args.join(' '), sourceRoot: mini, node: process.version,
  status: result.status, tests: number('tests'), pass: number('pass'), fail: number('fail'), skipped: number('skipped'),
  stderr: result.stderr, error: result.error?.message, changedDuringRun: changed, sourceDigests: before,
  testSha256: await digest(join(root, 'tests/miniprogram/pure-showcase.test.mjs')),
  boundaries: ['Synthetic VM Page and Component data', 'Official offline WCC trees', 'Native wx transport and canvas APIs mocked', 'Non-loopback Node TCP blocked by preload', 'No production, private credentials, existing browser, desktop app, real WeChat account or real photo album used'],
  notExecuted: ['Native WeChat/real-device rendering, phone dialer, album permission UI and scan-to-mini-program flow'],
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'independent-tests.tap'), result.stdout || '');
await writeFile(join(output, 'independent-results.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.passed, tests: report.tests, pass: report.pass, fail: report.fail, status: report.status, changedDuringRun: changed, stderr: report.stderr, error: report.error }, null, 2));
if (!report.passed) { console.log(result.stdout); process.exitCode = 1; }
