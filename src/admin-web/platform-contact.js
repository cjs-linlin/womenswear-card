// Standalone DOM module; authentication remains owned by app.js and the server.
const element = id => document.getElementById(id);
const dialog = element('platform-contact-dialog');
const form = element('platform-contact-form');
const fields = element('platform-contact-fields');
const save = element('platform-contact-save');
let generation = 0, controller, qrAssetId = null, loaded = false, busy = false;

function feedback(message = '', error = false) {
  element('platform-contact-status').textContent = message;
  element('platform-contact-status').classList.toggle('error', error);
}
function controls(pending) {
  busy = pending;
  fields.disabled = pending || !loaded;
  save.disabled = pending || !loaded;
  dialog.setAttribute('aria-busy', String(pending));
}
function qrPreview(url = '') {
  element('platform-qr-preview').hidden = !url;
  element('platform-qr-clear').hidden = !url;
  if (url) element('platform-qr-image').src = url;
  else element('platform-qr-image').removeAttribute('src');
  element('platform-qr-upload').textContent = url ? '替换图片' : '上传图片';
}
function current(turn) { return turn === generation && dialog.open && !element('admin-nav').hidden; }
async function api(path, options, turn) {
  let response;
  try { response = await fetch(path, { credentials: 'same-origin', signal: controller.signal, ...options }); }
  catch (error) { if (error.name === 'AbortError') throw error; throw new Error('暂时无法连接，请稍后重试。'); }
  const result = await response.json().catch(() => null);
  if (!current(turn)) return null;
  if (response.status === 401) {
    dialog.close();
    document.dispatchEvent(new CustomEvent('admin-session-expired'));
    return null;
  }
  if (!response.ok) throw new Error(result?.error?.message || '操作失败，请重试。');
  if (!result || typeof result !== 'object') throw new Error('返回内容无法读取，请重试。');
  return result;
}
function failure(error, turn) {
  if (current(turn) && error.name !== 'AbortError') feedback(error.message || '暂时无法连接，请重试。', true);
}
async function load() {
  controller?.abort();
  controller = new AbortController();
  const turn = ++generation;
  loaded = false;
  controls(true);
  feedback('正在读取…');
  element('platform-contact-retry').hidden = true;
  try {
    const contact = await api('/api/admin/platform-contact', {}, turn);
    if (!contact || !current(turn)) return;
    element('platform-contact-note').value = contact.note;
    element('platform-contact-wechat').value = contact.wechatId;
    element('platform-contact-phone').value = contact.phone;
    qrAssetId = contact.qrAssetId;
    qrPreview(contact.qrUrl);
    loaded = true;
    feedback();
  } catch (error) {
    failure(error, turn);
    if (current(turn)) element('platform-contact-retry').hidden = false;
  } finally { if (current(turn)) controls(false); }
}
element('open-platform-contact').addEventListener('click', () => {
  if (element('admin-nav').hidden || dialog.open) return;
  dialog.showModal();
  void load();
});
element('platform-contact-retry').addEventListener('click', load);
for (const button of dialog.querySelectorAll('[data-platform-close]')) button.addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
dialog.addEventListener('close', () => {
  // A queued close from the previous opening must not erase a reopened drawer.
  if (dialog.open) return;
  generation++;
  controller?.abort();
  loaded = false;
  qrAssetId = null;
  form.reset();
  qrPreview();
  feedback();
  controls(false);
});
element('platform-qr-upload').addEventListener('click', () => { if (!busy) element('platform-contact-qr').click(); });
element('platform-qr-clear').addEventListener('click', () => { if (!busy) { qrAssetId = null; qrPreview(); element('platform-contact-qr').value = ''; } });
element('platform-contact-qr').addEventListener('change', async () => {
  const input = element('platform-contact-qr'), file = input.files?.[0];
  if (!file || !loaded || busy) return;
  input.value = '';
  if (!file.size || file.size > 5 * 1024 * 1024) { feedback('请选择不超过 5 MB 的图片。', true); return; }
  const body = new FormData(); body.append('kind', 'image'); body.append('file', file);
  const turn = generation;
  controls(true); feedback('正在上传…');
  try {
    const uploaded = await api('/api/admin/platform-contact/qr', { method: 'POST', body }, turn);
    if (!uploaded || !current(turn)) return;
    qrAssetId = uploaded.id;
    qrPreview(uploaded.previewUrl);
    feedback('图片已上传，保存后生效。');
  } catch (error) { failure(error, turn); }
  finally { if (current(turn)) controls(false); }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!loaded || busy) return;
  const turn = generation;
  const body = { note: element('platform-contact-note').value.trim(), wechatId: element('platform-contact-wechat').value.trim(), phone: element('platform-contact-phone').value.trim(), qrAssetId };
  controls(true); feedback('正在保存…');
  try {
    const contact = await api('/api/admin/platform-contact', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, turn);
    if (!contact || !current(turn)) return;
    dialog.close();
    element('admin-status').hidden = false;
    element('admin-status').textContent = '开通联系方式已保存。';
    element('admin-status').classList.remove('error');
  } catch (error) { failure(error, turn); }
  finally { if (current(turn)) controls(false); }
});
element('platform-qr-image').addEventListener('error', () => { if (dialog.open && loaded) feedback('二维码预览失败，可替换或清空后保存。', true); });
