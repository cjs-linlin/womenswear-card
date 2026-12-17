import { openDialog, closeDialog } from './ui-dialog.js';
import { makeUploadForm } from './media-upload.js';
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
    closeDialog(dialog);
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
  openDialog(dialog);
  void load();
});
element('platform-contact-retry').addEventListener('click', load);
for (const button of dialog.querySelectorAll('[data-platform-close]')) button.addEventListener('click', () => closeDialog(dialog));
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
  if (!file.size) { feedback('请选择有效图片。', true); return; }
  const turn = generation;
  controls(true); feedback('正在上传…');
  try {
    const body = await makeUploadForm(file, { signal: controller.signal });
    if (!current(turn)) return;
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
    closeDialog(dialog);
    element('admin-status').hidden = false;
    element('admin-status').textContent = '开通联系方式已保存。';
    element('admin-status').classList.remove('error');
  } catch (error) { failure(error, turn); }
  finally { if (current(turn)) controls(false); }
});
element('platform-qr-image').addEventListener('error', () => { if (dialog.open && loaded) feedback('二维码预览失败，可替换或清空后保存。', true); });

// Visitor showcase columns: independent drawer state; shares only the dialog helpers above.
const showcaseDialog = element('visitor-showcase-dialog');
const showcaseForm = element('visitor-showcase-form');
const showcaseFields = element('visitor-showcase-fields');
const showcaseSave = element('visitor-showcase-save');
let showcaseGeneration = 0, showcaseController, showcaseLoaded = false, showcaseBusy = false;

function showcaseFeedback(message = '', error = false) {
  const status = element('visitor-showcase-status');
  status.textContent = message;
  status.classList.toggle('error', error);
}
function showcaseControls(pending) {
  showcaseBusy = pending;
  showcaseFields.disabled = pending || !showcaseLoaded;
  showcaseSave.disabled = pending || !showcaseLoaded;
  showcaseDialog.setAttribute('aria-busy', String(pending));
}
function showcaseCurrent(turn) { return turn === showcaseGeneration && showcaseDialog.open && !element('admin-nav').hidden; }
async function showcaseApi(path, options, turn) {
  let response;
  try { response = await fetch(path, { credentials: 'same-origin', signal: showcaseController.signal, ...options }); }
  catch (error) { if (error.name === 'AbortError') throw error; throw new Error('暂时无法连接，请稍后重试。'); }
  const result = await response.json().catch(() => null);
  if (!showcaseCurrent(turn)) return null;
  if (response.status === 401) {
    closeDialog(showcaseDialog);
    document.dispatchEvent(new CustomEvent('admin-session-expired'));
    return null;
  }
  if (!response.ok) throw new Error(result?.error?.message || '操作失败，请重试。');
  if (!result || typeof result !== 'object') throw new Error('返回内容无法读取，请重试。');
  return result;
}
function showcaseFailure(error, turn) {
  if (showcaseCurrent(turn) && error.name !== 'AbortError') showcaseFeedback(error.message || '暂时无法连接，请稍后重试。', true);
}
function showcaseNameValid(name) {
  const length = Array.from(name).length;
  return length >= 1 && length <= 20 && !/[\x00-\x1f\x7f]/.test(name);
}
function showcaseAsciiLower(value) { return value.replace(/[A-Z]/g, character => String.fromCharCode(character.charCodeAt(0) + 32)); }
async function loadShowcase() {
  showcaseController?.abort();
  showcaseController = new AbortController();
  const turn = ++showcaseGeneration;
  showcaseLoaded = false;
  showcaseSave.textContent = '保存';
  showcaseControls(true);
  showcaseFeedback('正在读取…');
  element('visitor-showcase-retry').hidden = true;
  try {
    const showcase = await showcaseApi('/api/admin/visitor-showcase', {}, turn);
    if (!showcase || !showcaseCurrent(turn)) return;
    const columns = Array.isArray(showcase.columns) ? showcase.columns : [];
    const names = new Map(columns.map(column => [column?.id, column?.name]));
    element('visitor-showcase-new').value = typeof names.get('new') === 'string' ? names.get('new') : '';
    element('visitor-showcase-hot').value = typeof names.get('hot') === 'string' ? names.get('hot') : '';
    showcaseLoaded = true;
    showcaseFeedback();
  } catch (error) {
    showcaseFailure(error, turn);
    if (showcaseCurrent(turn)) element('visitor-showcase-retry').hidden = false;
  } finally { if (showcaseCurrent(turn)) showcaseControls(false); }
}
element('open-visitor-showcase').addEventListener('click', () => {
  if (element('admin-nav').hidden || showcaseDialog.open) return;
  openDialog(showcaseDialog);
  void loadShowcase();
});
element('visitor-showcase-retry').addEventListener('click', loadShowcase);
for (const button of showcaseDialog.querySelectorAll('[data-showcase-close]')) button.addEventListener('click', () => closeDialog(showcaseDialog));
showcaseDialog.addEventListener('close', () => {
  if (showcaseDialog.open) return;
  showcaseGeneration++;
  showcaseController?.abort();
  showcaseLoaded = false;
  showcaseBusy = false;
  showcaseForm.reset();
  showcaseSave.textContent = '保存';
  showcaseFeedback();
  element('visitor-showcase-retry').hidden = true;
  showcaseControls(false);
});
showcaseForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!showcaseLoaded || showcaseBusy) return;
  const trimNew = element('visitor-showcase-new').value.trim();
  const trimHot = element('visitor-showcase-hot').value.trim();
  if (!showcaseNameValid(trimNew)) { showcaseFeedback('栏目一名称需为 1 到 20 个字符，且不能包含控制字符。', true); return; }
  if (!showcaseNameValid(trimHot)) { showcaseFeedback('栏目二名称需为 1 到 20 个字符，且不能包含控制字符。', true); return; }
  if (showcaseAsciiLower(trimNew) === showcaseAsciiLower(trimHot)) { showcaseFeedback('两个栏目名称不能相同。', true); return; }
  const turn = showcaseGeneration;
  const body = { columns: [{ id: 'new', name: trimNew }, { id: 'hot', name: trimHot }] };
  showcaseControls(true);
  showcaseSave.textContent = '保存中';
  showcaseFeedback('正在保存…');
  try {
    const showcase = await showcaseApi('/api/admin/visitor-showcase', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, turn);
    if (!showcase || !showcaseCurrent(turn)) return;
    closeDialog(showcaseDialog);
    element('admin-status').hidden = false;
    element('admin-status').textContent = '访客端展示栏目设置已保存。';
    element('admin-status').classList.remove('error');
  } catch (error) { showcaseFailure(error, turn); }
  finally { if (showcaseCurrent(turn)) { showcaseSave.textContent = '保存'; showcaseControls(false); } }
});
