import { renderHomePreview } from './home-preview.js';
const token = location.hash.slice(1), status = document.getElementById('preview-status'), content = document.getElementById('preview-content');
const path = '/api/content-previews/' + encodeURIComponent(token);
async function load() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('预览地址无效。');
  const response = await fetch(path, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  const data = await response.json(); if (!response.ok) throw new Error(data.error?.message || '预览已失效。');
  const snapshot = data.snapshot;
  renderHomePreview(content, snapshot.company?.home || snapshot.home || {}, snapshot.uiConfig || {}, (id, poster = false) => path + '/media/' + encodeURIComponent(id) + (poster ? '/poster' : ''), snapshot.assets || []);
  content.hidden = false; status.textContent = '只读预览 · 有效至 ' + new Date(data.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}
load().catch(error => { status.textContent = error.message; content.hidden = true; });
