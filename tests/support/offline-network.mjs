// Test-runner preload: prevent accidental CloudBase, WeChat or other outbound
// TCP traffic while permitting each test's own loopback server and CDP socket.
// Usage: node --import ./tests/support/offline-network.mjs --test ...
import { Socket } from 'node:net';

const originalConnect = Socket.prototype.connect;
const loopback = host => typeof host === 'string'
  && (host === 'localhost' || host === '::1' || host === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host));

Socket.prototype.connect = function (...args) {
  // Node also forwards its internally normalized [options, callback] tuple.
  let first = args[0];
  if (Array.isArray(first)) first = first[0];
  const options = first !== null && typeof first === 'object' ? first
    : typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))
      ? { port: first, host: typeof args[1] === 'string' ? args[1] : 'localhost' }
      : { path: first };
  if (options.port !== undefined && loopback(options.host ?? 'localhost')) {
    return Reflect.apply(originalConnect, this, args);
  }
  // Local IPC stays local; a remote Windows named pipe is not an offline path.
  if (typeof options.path === 'string'
    && (!options.path.startsWith('\\\\') || options.path.startsWith('\\\\.\\pipe\\'))) {
    return Reflect.apply(originalConnect, this, args);
  }
  const error = new Error('离线测试禁止非回环网络连接。');
  error.code = 'OFFLINE_NETWORK_BLOCKED';
  throw error;
};
