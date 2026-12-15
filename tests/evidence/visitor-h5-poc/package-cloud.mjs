// SPIKE ONLY: assemble the minimal CloudRun build context under .tmp/cloudrun-package.
import { rm, mkdir, cp, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join, relative } from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const out = resolve(root, '.tmp/cloudrun-package');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

// The worktree itself lives under an external .tmp directory, so only test the
// path relative to the project root when filtering excluded entries.
const skip = source => /(?:^|[\\/])(?:\.private|\.tmp|node_modules)(?:[\\/]|$)|\.(?:sqlite|db)(?:-|$)/i.test(relative(root, source) || '.');
const copyOptions = source => ({ recursive: true, filter: sourcePath => !skip(sourcePath) });
for (const dir of ['src/server', 'src/admin-web', 'src/mobile-web']) {
  await cp(join(root, dir), join(out, dir), copyOptions());
}
async function copyFile(from, to) {
  await mkdir(resolve(to, '..'), { recursive: true });
  await cp(join(root, from), join(out, to));
}
// Only the single static policy file is needed; the rest of src/miniprogram stays out.
await copyFile('src/miniprogram/lib/media-policy.js', 'src/miniprogram/lib/media-policy.js');
await copyFile('tests/evidence/mobile-merchant-h5/fixture-image.mjs', 'tests/evidence/mobile-merchant-h5/fixture-image.mjs');
await copyFile('tests/evidence/visitor-h5-poc/serve.mjs', 'tests/evidence/visitor-h5-poc/serve.mjs');
await copyFile('tests/support/offline-network.mjs', 'tests/support/offline-network.mjs');
await copyFile('tests/evidence/visitor-h5-poc/cloud.Dockerfile', 'Dockerfile');
await cp(join(root, 'tests/evidence/visitor-h5-poc/assets'), join(out, 'tests/evidence/visitor-h5-poc/assets'), { recursive: true });

async function walk(directory) {
  let files = 0, bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) { const nested = await walk(full); files += nested.files; bytes += nested.bytes; }
    else { const info = await stat(full); files++; bytes += info.size; }
  }
  return { files, bytes };
}
const summary = await walk(out);
console.log(JSON.stringify({ packageDir: out, files: summary.files, bytes: summary.bytes, kibs: Math.round(summary.bytes / 1024) }, null, 2));
