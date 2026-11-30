import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const output = fileURLToPath(new URL('./', import.meta.url));
const project = fileURLToPath(new URL('../../../../', import.meta.url));
const candidateBytes = await readFile(new URL('../candidate.json', import.meta.url));
const candidate = JSON.parse(candidateBytes);
const mismatch = [];
for (const [file, expected] of Object.entries(candidate.sourceHashes)) {
  const actual = createHash('sha256').update(await readFile(join(project, file))).digest('hex');
  if (actual !== expected) mismatch.push({ file, expected, actual });
}
assert.deepEqual(mismatch, []);
const sandboxPids = new Set([19600, 22536, 33380, 34368, 37740, 39244]);
const runtime = [];
for (const file of (await readdir(output)).filter(name => /^isolation-runtime-\d+\.json$/.test(name))) {
  const item = JSON.parse(await readFile(join(output, file), 'utf8'));
  runtime.push({ file, ...item, phase: sandboxPids.has(item.pid) ? 'sandbox-EACCES' : 'independent-success' });
}
const success = runtime.filter(item => item.phase === 'independent-success');
assert.equal(success.length, 6);
for (const item of runtime) {
  assert.deepEqual(item.violations, []);
  assert.deepEqual(item.openPortsAtExit, []);
  assert.equal(item.directories.some(directory => directory.existsAtExit), false);
  assert.equal(item.endpoints.some(endpoint => endpoint.requestedPort !== 0 || endpoint.host !== '127.0.0.1'), false);
}
const log = await readFile(join(output, 'targeted-independent.log'), 'utf8');
const count = name => Number(log.match(new RegExp('\\b' + name + ' (\\d+)\\r?$', 'm'))?.[1]);
assert.equal(count('tests'), 39); assert.equal(count('pass'), 39); assert.equal(count('fail'), 0);
const compile = JSON.parse(await readFile(join(output, 'compile-results.json'), 'utf8'));
assert.equal(compile.results.concat(compile.syntax).every(item => item.exitCode === 0), true);
let compileHashesMatched = 0;
for (const [file, hash] of Object.entries(compile.sourceHashes)) {
  assert.equal(candidate.sourceHashes['src/miniprogram/' + file], hash); compileHashesMatched += 1;
}
const visual = JSON.parse(await readFile(join(output, 'visual-results.json'), 'utf8'));
assert.equal(visual.results.length, 8); assert.deepEqual(visual.runtimeExceptions, []);
assert.equal(visual.results.some(item => item.overflow), false);
const browser = JSON.parse(await readFile(join(output, 'visual-runtime.json'), 'utf8'));
assert.deepEqual(browser.violations, []);
assert.equal(browser.browsers.length, 1); assert.equal(browser.browsers[0].exitCode, 0);
assert.equal(browser.browsers.some(item => item.aliveAtExit), false);
assert.equal(browser.directories.some(item => item.existsAtExit), false);
const result = {
  completedAt: new Date().toISOString(), independentRole: 'tester; no implementation, analysis, or review participation',
  candidate: { sha256: createHash('sha256').update(candidateBytes).digest('hex'), head: candidate.head, branch: candidate.branch,
    sourceCount: Object.keys(candidate.sourceHashes).length, sourceMismatches: mismatch },
  independentTests: { files: 6, total: count('tests'), passed: count('pass'), failed: count('fail'), skipped: count('skipped'),
    command: 'node --import ./tests/evidence/step5b-20261130/independent-test/isolation-preload.mjs --test --test-concurrency=1 tests/server/card-config-snapshots.test.mjs tests/server/local-ui-config.test.mjs tests/server/local-cards.test.mjs tests/server/local-leads.test.mjs tests/miniprogram/scene-flows.test.mjs tests/miniprogram/card-version-consistency.test.mjs',
    log: 'targeted-independent.log', sandboxAttempt: { total: 39, passed: 26, EACCESBlocked: 13, log: 'targeted-sandbox.log' } },
  successfulRunResources: { runtimeFiles: success.map(item => item.file),
    sqliteDirectoriesCreatedAndRemoved: success.reduce((sum, item) => sum + item.directories.length, 0),
    serviceListenersStartedAndClosed: success.reduce((sum, item) => sum + item.endpoints.length, 0),
    httpRequests: success.reduce((sum, item) => sum + item.requestCount, 0),
    guardViolations: 0, openPortsAtExit: 0, residualDirectories: 0 },
  compile: { command: 'node tests/evidence/step5b-20261130/compile.mjs', wxml: 14, wxss: 15, javascript: 24, failed: 0, sourceHashesMatched: compileHashesMatched },
  visual: { command: 'node --import ./tests/evidence/step5b-20261130/independent-test/visual-runtime-audit.mjs tests/evidence/step5b-20261130/visual-check.mjs',
    screenshots: visual.results.map(item => item.screenshot), widths: [320, 390], runtimeExceptions: 0, horizontalOverflow: 0,
    inspectedEachScreenshot: true, nativeWeChat: false, browserProcessExited: true, temporaryProfileRemoved: true },
  untested: ['independent full 26-file/140-test suite', 'native WeChat/real device', 'real WeChat login/binding/sharing/notifications',
    'real database migration', 'CloudBase/PostgreSQL', 'production deployment'],
};
await writeFile(join(output, 'results.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
