import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const project = fileURLToPath(new URL('../../../../', import.meta.url));
const candidatePath = new URL('../candidate.json', import.meta.url);
const candidateBytes = await readFile(candidatePath);
const candidate = JSON.parse(candidateBytes);
const checks = await Promise.all(Object.entries(candidate.sourceHashes).map(async ([file, expected]) => {
  const actual = createHash('sha256').update(await readFile(join(project, file))).digest('hex');
  return { file, expected, actual, match: actual === expected };
}));
const tests = [
  'tests/server/card-config-snapshots.test.mjs', 'tests/server/local-ui-config.test.mjs',
  'tests/server/local-cards.test.mjs', 'tests/server/local-leads.test.mjs',
  'tests/miniprogram/scene-flows.test.mjs', 'tests/miniprogram/card-version-consistency.test.mjs',
];
const inputs = [...tests, 'tests/miniprogram/scene-fixture.mjs', 'tests/miniprogram/scene-harness.mjs',
  'tests/evidence/step5b-20261130/compile.mjs', 'tests/evidence/step5b-20261130/visual-check.mjs',
  'tests/evidence/plain-card-20261128/visual-headless-helper.mjs'];
const hashes = {};
for (const path of inputs) hashes[path] = createHash('sha256').update(await readFile(join(project, path))).digest('hex');
const result = { recordedAt: new Date().toISOString(), node: process.version, platform: process.platform,
  project, head: candidate.head, branch: candidate.branch,
  candidateSha256: createHash('sha256').update(candidateBytes).digest('hex'),
  sourceCount: checks.length, mismatches: checks.filter(item => !item.match), sourceChecks: checks,
  selectedTests: tests, inputSha256: hashes,
};
await writeFile(new URL('candidate-verification.json', import.meta.url), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ node: result.node, candidateSha256: result.candidateSha256,
  sourceCount: result.sourceCount, mismatches: result.mismatches, selectedTests: tests }, null, 2));
if (result.mismatches.length) process.exitCode = 1;
