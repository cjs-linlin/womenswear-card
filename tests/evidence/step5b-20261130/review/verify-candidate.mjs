import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('../../../../', import.meta.url);
const evidence = new URL('../', import.meta.url);
const baseline = JSON.parse(await readFile(new URL('baseline.json', evidence), 'utf8'));
const candidateBytes = await readFile(new URL('candidate.json', evidence));
const candidate = JSON.parse(candidateBytes);
const actual = {};
for (const file of Object.keys(candidate.sourceHashes)) {
  actual[file] = createHash('sha256').update(await readFile(new URL(file, root))).digest('hex');
}
const mismatches = Object.keys(actual).filter(file => actual[file] !== candidate.sourceHashes[file]);
const changed = Object.keys(actual).filter(file => actual[file] !== baseline.sourceHashes[file]);
const result = { checkedAt: new Date().toISOString(), head: candidate.head, branch: candidate.branch,
  candidateManifestSha256: createHash('sha256').update(candidateBytes).digest('hex'),
  sourceCount: Object.keys(actual).length, mismatches,
  changedSinceStep5b: changed, unchangedSourceCount: Object.keys(actual).length - changed.length,
  changedSourceHashes: Object.fromEntries(changed.map(file => [file, actual[file]])) };
const outputName = process.argv[2] || 'candidate-verification.json';
if (!/^[a-z0-9-]+\.json$/.test(outputName)) throw new Error('Expected a simple JSON evidence filename');
await writeFile(new URL(outputName, import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
if (mismatches.length) process.exitCode = 1;
