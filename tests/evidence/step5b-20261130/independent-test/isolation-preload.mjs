// Evidence-only guard: test processes may listen on port 0 and contact only
// loopback ports opened in the same process. No existing service is allowed.
import fs from 'node:fs';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const ports = new Set(), endpoints = [], requests = [], connections = [], directories = [], violations = [];
const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const first = args[0];
  const port = typeof first === 'object' ? first?.port : first;
  const host = typeof first === 'object' ? first?.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (port !== 0 || host !== '127.0.0.1') {
    violations.push({ kind: 'listen', port, host });
    throw new Error('Independent test isolation forbids non-port0 or non-loopback listeners');
  }
  let actual;
  this.once('listening', () => { actual = this.address().port; ports.add(actual); endpoints.push({ host, requestedPort: 0, actualPort: actual }); });
  this.once('close', () => { if (actual) ports.delete(actual); });
  return originalListen.apply(this, args);
};

const originalFetch = globalThis.fetch;
globalThis.fetch = function (input, init) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !ports.has(Number(url.port))) {
    violations.push({ kind: 'fetch', protocol: url.protocol, host: url.hostname, port: url.port });
    return Promise.reject(new Error('Independent test isolation forbids non-owned HTTP destinations'));
  }
  requests.push({ method: init?.method || 'GET', port: Number(url.port), path: url.pathname });
  return originalFetch.call(this, input, init);
};

const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let options = args[0];
  if (Array.isArray(options)) options = options[0];
  const port = typeof options === 'object' ? options?.port : options;
  const host = typeof options === 'object' ? (options?.host ?? options?.hostname) : args[1];
  if (port !== undefined && (!ports.has(Number(port)) || host !== '127.0.0.1')) {
    violations.push({ kind: 'connect', port, host });
    throw new Error('Independent test isolation forbids non-owned TCP destinations');
  }
  if (port !== undefined) connections.push({ port: Number(port), host });
  return originalConnect.apply(this, args);
};

const originalMkdtemp = fs.promises.mkdtemp;
fs.promises.mkdtemp = async function (...args) {
  const directory = await originalMkdtemp.apply(this, args);
  directories.push(resolve(String(directory)));
  return directory;
};
syncBuiltinESMExports();
process.once('exit', () => {
  const output = fileURLToPath(new URL(`isolation-runtime-${process.pid}.json`, import.meta.url));
  fs.writeFileSync(output, JSON.stringify({ pid: process.pid, command: process.argv, endpoints,
    requestCount: requests.length, requests, connectionCount: connections.length,
    directories: directories.map(path => ({ path, existsAtExit: fs.existsSync(path) })),
    openPortsAtExit: [...ports], violations,
  }, null, 2));
});
