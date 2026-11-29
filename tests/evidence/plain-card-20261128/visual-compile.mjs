import { readdir, mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const project = 'D:/AI-Workspace/Projects/服装平台';
const mini = join(project, 'src/miniprogram');
const evidence = join(project, 'tests/evidence/plain-card-20261128');
const output = 'D:/AI-Workspace/.archive/plain-card-20261128/build';
const binaries = 'D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]))).flat();
}
await mkdir(output, { recursive: true });
const source = await files(mini);
const results = [];
for (const [extension, binary, flags, destination, count] of [
  ['.wxml', 'wcc.exe', ['-d'], 'visual-wxml.js', 14],
  ['.wxss', 'wcsc.exe', ['-pc', '15'], 'visual-wxss.js', 15],
]) {
  const inputs = source.filter(path => path.endsWith(extension)).map(path => relative(mini, path).replaceAll('\\', '/')).sort();
  if (inputs.length !== count) throw new Error('Unexpected current input count: ' + extension + ': ' + inputs.length);
  const result = spawnSync(join(binaries, binary), [...flags, '-o', join(output, destination), ...inputs], { cwd: mini, windowsHide: true, encoding: 'utf8' });
  const artifact = result.status === 0 ? await readFile(join(output, destination)) : null;
  results.push({ binary, count: inputs.length, inputs, exitCode: result.status, flags, output: destination,
    outputBytes: artifact?.length, sha256: artifact && createHash('sha256').update(artifact).digest('hex'),
    stdout: result.stdout, stderr: result.stderr, error: result.error?.message });
}
await writeFile(join(evidence, 'visual-compile-results.json'), JSON.stringify({ timestamp: new Date().toISOString(), method: 'Official offline executables only; current source inputs; no GUI or SDK', results }, null, 2));
console.log(results.map(({ binary, count, exitCode, outputBytes }) => ({ binary, count, exitCode, outputBytes })));
if (results.some(result => result.exitCode !== 0)) process.exitCode = 1;
