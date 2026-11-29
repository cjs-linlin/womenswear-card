import { readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
const entries = await readdir(tmpdir(), { withFileTypes: true });
const ownTemporaryDirectories = entries.filter(entry => entry.isDirectory() && entry.name.startsWith('codex-plain-card-visual-'));
const result = { timestamp: new Date().toISOString(), roleTemporaryDirectoriesRemaining: ownTemporaryDirectories.length,
  inspectedOnlyTaskPrefix: 'codex-plain-card-visual-', deletedExistingUserData: false };
await writeFile('D:/AI-Workspace/Projects/服装平台/tests/evidence/plain-card-20261128/visual-cleanup-audit.json', JSON.stringify(result, null, 2));
console.log(result);
if (ownTemporaryDirectories.length) process.exitCode = 1;
