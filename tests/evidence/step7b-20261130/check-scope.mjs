import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const baseline = JSON.parse(await readFile(new URL('baseline.json', import.meta.url), 'utf8'));
const source = execFileSync('rg', ['--files', 'src'], { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/).map(path => path.replaceAll('\\', '/')).sort();
assert.deepEqual(source, Object.keys(baseline.sourceHashes).sort(), 'no unrelated source additions or removals');
const hashes = {}, changed = [];
for (const file of source) {
  hashes[file] = createHash('sha256').update(await readFile(resolve(root, file))).digest('hex');
  if (hashes[file] !== baseline.sourceHashes[file]) changed.push(file);
}
assert.ok(changed.every(file => file.startsWith('src/miniprogram/')), 'backend and admin must remain byte-identical');
const javascriptChanges = changed.filter(file => file.endsWith('.js'));
assert.deepEqual(javascriptChanges, ['src/miniprogram/pages/catalog/product.js', 'src/miniprogram/pages/index/index.js', 'src/miniprogram/pages/templates/editor.js']);
const candidate = { branch: baseline.branch, baseHead: baseline.head, comparedTo: 'working-tree hashes captured before Step 7B; not HEAD',
  changedSourceFiles: changed, unchangedSourceFiles: source.length - changed.length, sourceHashes: hashes,
  candidateHash: createHash('sha256').update(JSON.stringify(hashes)).digest('hex') };
await writeFile(new URL('candidate.json', import.meta.url), JSON.stringify(candidate, null, 2) + '\n');
console.log({ changedSourceFiles: changed.length, unchangedSourceFiles: candidate.unchangedSourceFiles,
  backendAndAdminUnchanged: true, candidateHash: candidate.candidateHash });
