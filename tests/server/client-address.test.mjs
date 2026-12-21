import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMediaRefererAllowed, resolveClientAddress } from '../../src/server/client-address.mjs';

const request = (headers = {}, remoteAddress = '127.0.0.1') => ({ headers, socket: { remoteAddress } });

test('resolveClientAddress ignores X-Forwarded-For unless trustProxy is explicitly enabled', () => {
  const req = request({ 'x-forwarded-for': '203.0.113.1' }, '10.0.0.5');
  assert.equal(resolveClientAddress(req), '10.0.0.5');
  assert.equal(resolveClientAddress(req, { trustProxy: false }), '10.0.0.5');
  assert.equal(resolveClientAddress(req, { trustProxy: true }), '203.0.113.1');
});

test('trusted proxy takes the right-most valid X-Forwarded-For entry appended by the gateway', () => {
  const cases = [
    ['203.0.113.9', '203.0.113.9'],
    ['198.51.100.7, 203.0.113.9', '203.0.113.9'],
    ['garbage, 192.0.2.10', '192.0.2.10'],
    ['192.0.2.44, 2001:db8::1', '2001:db8::1'],
    [['198.51.100.7', '203.0.113.9'], '203.0.113.9'],
    [' 203.0.113.9 , ', '203.0.113.9'],
  ];
  for (const [header, expected] of cases) {
    assert.equal(resolveClientAddress(request({ 'x-forwarded-for': header }, '10.0.0.5'), { trustProxy: true }), expected, JSON.stringify(header));
  }
});

test('trusted proxy falls back to the socket address for missing or malformed headers', () => {
  const cases = [
    undefined,
    '',
    'not-an-ip',
    '198.51.100.7, garbage',
    '198.51.100.7:8080',
  ];
  for (const header of cases) {
    const headers = header === undefined ? {} : { 'x-forwarded-for': header };
    assert.equal(resolveClientAddress(request(headers, '10.0.0.5'), { trustProxy: true }), '10.0.0.5', String(header));
  }
  assert.equal(resolveClientAddress({ headers: {}, socket: {} }, { trustProxy: true }), 'unknown');
});

test('isMediaRefererAllowed allows empty Referer and same-host http(s) referers', () => {
  const req = headers => request(headers);
  for (const headers of [
    { host: 'card.zisen.work' },
    { host: 'card.zisen.work', referer: '' },
    { host: 'card.zisen.work', referer: 'https://card.zisen.work/c/abc' },
    { host: 'card.zisen.work', referer: 'http://card.zisen.work/c/abc?x=1' },
    { host: '127.0.0.1:8787', referer: 'http://127.0.0.1:8787/c/abc' },
    { host: 'CARD.zisen.work', referer: 'https://card.zisen.work/c/abc' },
  ]) {
    assert.equal(isMediaRefererAllowed(req(headers)), true, JSON.stringify(headers));
  }
});

test('isMediaRefererAllowed rejects external, malformed and non-http referers', () => {
  for (const headers of [
    { host: 'card.zisen.work', referer: 'https://evil.example/hotlink' },
    { host: 'card.zisen.work', referer: 'https://card.zisen.work.evil.example/' },
    { host: 'card.zisen.work', referer: 'https://sub.card.zisen.work/' },
    { host: 'card.zisen.work', referer: 'not a url' },
    { host: 'card.zisen.work', referer: '//card.zisen.work/c/x' },
    { host: 'card.zisen.work', referer: 'javascript:alert(1)' },
    { host: 'card.zisen.work', referer: 'file:///etc/passwd' },
    { host: 'card.zisen.work', referer: ['https://card.zisen.work/', 'https://evil.example/'] },
    { host: '127.0.0.1:8787', referer: 'http://127.0.0.1:9999/c/abc' },
    { referer: 'https://card.zisen.work/c/abc' },
  ]) {
    assert.equal(isMediaRefererAllowed(request(headers)), false, JSON.stringify(headers));
  }
});
