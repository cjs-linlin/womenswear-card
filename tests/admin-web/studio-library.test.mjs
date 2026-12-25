import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STUDIO_GARMENT_NAME_URL, STUDIO_OUTPUTS_URL, formatStudioTime, fetchStudioOutputs,
  downloadStudioImage, filterStudioOutputs, requestGarmentName, studioImageUrl,
  studioPresetName, studioThumbUrl,
} from '../../src/admin-web/studio-library.js';

const ITEMS = [
  { id: 'out-1', kind: 'generated', presetName: '平拍图', prompt: '电商产品平拍图，干净背景', createdAt: '2026-12-25T01:30:00.000Z', thumbUrl: '/admin/studio/api/internal/outputs/out-1/image?variant=thumb', imageUrl: '/admin/studio/api/internal/outputs/out-1/image', mediaType: 'image/png' },
  { id: 'out-2', kind: 'generated', presetName: '模特上身图', prompt: '真实模特上身展示', createdAt: '2026-12-24T10:05:00.000Z', thumbUrl: '/admin/studio/api/internal/outputs/out-2/image?variant=thumb', imageUrl: '/admin/studio/api/internal/outputs/out-2/image', mediaType: 'image/jpeg' },
  { id: 'out/3', kind: 'imported', presetName: '', prompt: '导入原图', createdAt: 'not-a-date', thumbUrl: '//evil.invalid/thumb.png', imageUrl: 'https://evil.invalid/original.png' },
];

test('studio library filtering, labels, time and safe same-origin image URLs', () => {
  assert.equal(STUDIO_OUTPUTS_URL, '/admin/studio/api/internal/outputs?kind=generated&limit=40');
  assert.equal(STUDIO_GARMENT_NAME_URL, '/admin/studio/api/ai/garment-name');
  assert.equal(studioPresetName(ITEMS[0]), '平拍图');
  assert.equal(studioPresetName(ITEMS[2]), '导入原图');
  assert.equal(studioPresetName({}), '未命名预设');
  assert.equal(studioThumbUrl(ITEMS[0]), ITEMS[0].thumbUrl);
  assert.equal(studioImageUrl(ITEMS[0]), ITEMS[0].imageUrl);
  assert.equal(studioThumbUrl(ITEMS[2]), '/admin/studio/api/internal/outputs/out%2F3/image?variant=thumb');
  assert.equal(studioImageUrl(ITEMS[2]), '/admin/studio/api/internal/outputs/out%2F3/image');
  assert.match(formatStudioTime(ITEMS[0].createdAt), /2026.*09:30/);
  assert.equal(formatStudioTime('not-a-date'), '');
  assert.equal(formatStudioTime(''), '');
  assert.deepEqual(filterStudioOutputs(ITEMS, { presetName: 'all' }).map(item => item.id), ['out-1', 'out-2', 'out/3']);
  assert.deepEqual(filterStudioOutputs(ITEMS, { presetName: '模特上身图' }).map(item => item.id), ['out-2']);
  assert.deepEqual(filterStudioOutputs(ITEMS, { query: '平拍' }).map(item => item.id), ['out-1']);
  assert.deepEqual(filterStudioOutputs(ITEMS, { presetName: '平拍图', query: '模特' }), []);
  assert.deepEqual(filterStudioOutputs(null), []);
});

test('fetchStudioOutputs requests the generated feed and reports upstream errors', async () => {
  const seen = [];
  const items = await fetchStudioOutputs({ fetchImpl: async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ ok: true, items: ITEMS, total: 3 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  assert.deepEqual(items.map(item => item.id), ['out-1', 'out-2', 'out/3']);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, '/admin/studio/api/internal/outputs?kind=generated&limit=40');
  assert.equal(seen[0].init.headers.Accept, 'application/json');
  assert.equal(seen[0].init.method, undefined);
  await assert.rejects(fetchStudioOutputs({ fetchImpl: async () => new Response(JSON.stringify({ error: { code: 'studio_not_configured', message: '生图工作台暂未配置。' } }), { status: 503 }) }), /生图工作台暂未配置/);
  await assert.rejects(fetchStudioOutputs({ fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }) }), /数据格式无效/);
});

test('downloadStudioImage fetches the original into a safe compressed-ready File', async () => {
  const seen = [];
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);
  const file = await downloadStudioImage(ITEMS[2], { fetchImpl: async (url, init) => {
    seen.push({ url, init });
    return new Response(new Blob([bytes], { type: 'image/png' }), { status: 200, headers: { 'Content-Type': 'image/png' } });
  } });
  assert.equal(seen[0].url, '/admin/studio/api/internal/outputs/out%2F3/image');
  assert.equal(file.name, 'studio-out_3.png');
  assert.equal(file.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [...bytes]);
  await assert.rejects(downloadStudioImage(ITEMS[0], { fetchImpl: async () => new Response(JSON.stringify({ error: { message: '图片不存在' } }), { status: 404 }) }), /图片不存在/);
});

test('requestGarmentName supports historyId JSON and multipart file uploads with error propagation', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, name: ' 针织开衫 ', sellingPoint: ' 柔软亲肤，简约百搭 ', elapsedMs: 10 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const byId = await requestGarmentName({ historyId: ' out-1 ', fetchImpl: fakeFetch });
  assert.deepEqual(byId, { name: '针织开衫', sellingPoint: '柔软亲肤，简约百搭' });
  assert.equal(calls[0].url, '/admin/studio/api/ai/garment-name');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].init.body), { historyId: 'out-1' });

  const file = new File([new Uint8Array([9, 8, 7])], 'garment.jpg', { type: 'image/jpeg' });
  await requestGarmentName({ historyId: 'ignored-when-file', file, fetchImpl: fakeFetch });
  assert.equal(calls.length, 2, 'historyId takes precedence when present');
  const multipart = await requestGarmentName({ file, fetchImpl: fakeFetch });
  assert.deepEqual(multipart, { name: '针织开衫', sellingPoint: '柔软亲肤，简约百搭' });
  assert.equal(calls[2].init.method, 'POST');
  assert.equal(calls[2].init.headers['Content-Type'], undefined, 'multipart boundary is supplied by fetch');
  assert.ok(calls[2].init.body instanceof FormData);
  assert.equal(calls[2].init.body.get('file').name, 'garment.jpg');
  assert.deepEqual([...new Uint8Array(await calls[2].init.body.get('file').arrayBuffer())], [9, 8, 7]);

  await assert.rejects(requestGarmentName({ fetchImpl: fakeFetch }), /请先添加图片/);
  await assert.rejects(requestGarmentName({ historyId: 'out-1', fetchImpl: async () => new Response(JSON.stringify({ error: { code: 'KEY_MISSING', message: '请先在生图工作台设置页配置辅助渠道 API Key。' } }), { status: 400 }) }), /请先在生图工作台设置页配置辅助渠道 API Key/);
  await assert.rejects(requestGarmentName({ historyId: 'out-1', fetchImpl: async () => new Response('bad gateway', { status: 502 }) }), /AI 写名称失败（502）/);
  await assert.rejects(requestGarmentName({ historyId: 'out-1', fetchImpl: async () => new Response(JSON.stringify({ ok: true, name: '' }), { status: 200 }) }), /未返回款式名称/);
});
