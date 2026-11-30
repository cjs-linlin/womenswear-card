// Evidence-only confinement for the already-read static web-map and its freshly
// spawned headless browser. Existing browsers and services are not permitted.
import fs from 'node:fs';
import net from 'node:net';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const directories = [], browsers = [], listeners = [], requests = [], violations = [];
const ownedPorts = new Set();
const originalMkdtemp = fs.promises.mkdtemp;
fs.promises.mkdtemp = async function (...args) {
  const directory = await originalMkdtemp.apply(this, args);
  directories.push(resolve(String(directory)));
  return directory;
};
const originalReadFile = fs.promises.readFile;
fs.promises.readFile = async function (...args) {
  const content = await originalReadFile.apply(this, args);
  const path = typeof args[0] === 'string' ? resolve(args[0]) : '';
  if (basename(path) === 'DevToolsActivePort' && directories.includes(dirname(path))) {
    const port = Number(String(content).trim().split(/\r?\n/)[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid own browser endpoint');
    ownedPorts.add(port);
  }
  return content;
};
const originalSpawn = childProcess.spawn;
childProcess.spawn = function (executable, args, options) {
  const profileArgument = args?.find(value => value.startsWith('--user-data-dir='));
  const profile = profileArgument && resolve(profileArgument.slice('--user-data-dir='.length));
  if (!/[/\\](chrome|msedge)\.exe$/i.test(executable) || !directories.includes(profile)
    || dirname(profile) !== resolve(tmpdir()) || !basename(profile).startsWith('codex-plain-card-visual-')
    || !args.includes('--headless=new') || !args.includes('--remote-debugging-port=0')
    || !args.includes('--disable-background-networking') || !args.includes('--disable-sync') || options?.windowsHide !== true) {
    violations.push({ kind: 'spawn', executable });
    throw new Error('Independent web-map forbids an unconfined browser launch');
  }
  const child = originalSpawn.call(this, executable, args, options);
  browsers.push({ child, executable, profile });
  return child;
};
const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (args[0] !== 0 || args[1] !== '127.0.0.1') throw new Error('Only a fresh port0 web-map listener is permitted');
  this.once('listening', () => { const port = this.address().port; ownedPorts.add(port); listeners.push({ requestedPort: 0, host: '127.0.0.1', actualPort: port }); });
  return originalListen.apply(this, args);
};
const checkUrl = input => {
  const url = new URL(input);
  if (!['http:', 'ws:'].includes(url.protocol) || url.hostname !== '127.0.0.1' || !ownedPorts.has(Number(url.port))) {
    violations.push({ kind: 'destination', protocol: url.protocol, host: url.hostname, port: url.port });
    throw new Error('Independent web-map forbids existing or external endpoints');
  }
  requests.push({ protocol: url.protocol, port: Number(url.port), path: url.pathname });
};
const originalFetch = globalThis.fetch;
globalThis.fetch = function (input, options) { checkUrl(input); return originalFetch.call(this, input, options); };
const OriginalWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class extends OriginalWebSocket {
  constructor(url, protocols) { checkUrl(url); super(url, protocols); }
};
syncBuiltinESMExports();
process.once('exit', () => {
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  fs.writeFileSync(fileURLToPath(new URL('visual-runtime.json', import.meta.url)), JSON.stringify({
    listeners, requests, violations,
    browsers: browsers.map(({ child, executable, profile }) => ({ pid: child.pid, executable, profile, exitCode: child.exitCode, signalCode: child.signalCode, aliveAtExit: child.pid ? alive(child.pid) : false })),
    directories: directories.map(path => ({ path, existsAtExit: fs.existsSync(path) })),
  }, null, 2));
});
