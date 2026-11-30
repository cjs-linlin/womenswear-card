// 只调用官方离线编译器，不连接微信 IDE、服务或身份。
import { readdir, mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const mini = join(project, 'src/miniprogram');
const output = join(project, '.tmp/platform-contact-20261130/build');
const binaries = 'D:/install/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec';
async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? files(join(directory, entry.name))
    : /\.(?:js|wxml|wxss)$/.test(entry.name) ? [join(directory, entry.name)] : []))).flat();
}
await mkdir(output, { recursive: true });
const source = await files(mini), results = [];
for (const [extension, binary, flags, destination] of [
  ['.wxml', 'wcc.exe', ['-d'], 'wxml.js'], ['.wxss', 'wcsc.exe', ['-pc', '17'], 'wxss.js'],
]) {
  const inputs = source.filter(path => path.endsWith(extension)).map(path => relative(mini, path).replaceAll('\\', '/')).sort();
  const result = spawnSync(join(binaries, binary), [...flags, '-o', join(output, destination), ...inputs], { cwd: mini, windowsHide: true, encoding: 'utf8' });
  results.push({ binary, count: inputs.length, exitCode: result.status, error: result.error?.message, stderr: result.stderr });
}
const syntax = source.filter(path => path.endsWith('.js')).map(path => {
  const result = spawnSync(process.execPath, ['--check', path], { windowsHide: true, encoding: 'utf8' });
  return { file: relative(mini, path).replaceAll('\\', '/'), exitCode: result.status, stderr: result.stderr };
});
const sourceHashes = {};
for (const path of source.sort()) sourceHashes[relative(mini, path).replaceAll('\\', '/')] = createHash('sha256').update(await readFile(path)).digest('hex');
await writeFile(new URL('compile-results.json', import.meta.url), JSON.stringify({
  method: 'Official offline WCC/WCSC and Node syntax checks; no IDE or native runtime', results, syntax, sourceHashes,
}, null, 2));
console.log({ results, javascriptFiles: syntax.length, syntaxFailures: syntax.filter(result => result.exitCode !== 0).length });
if (results.concat(syntax).some(result => result.exitCode !== 0)) process.exitCode = 1;
