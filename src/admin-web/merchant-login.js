import { openDialog, closeDialog } from './ui-dialog.js';
import { element } from './admin-api.js';

// Credentials belong to the private merchant login, not the public contact phone.
// Administrators can enter a custom 6-128 character password or generate one
// locally; both are saved by PUT and stored as a scrypt verifier on the server.
const RANDOM_PASSWORD_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function mountMerchantLogin({ request, onUnauthorized }) {
  const dialog = element('dialog', { id: 'merchant-login-dialog', className: 'business-dialog merchant-login-dialog', 'aria-labelledby': 'merchant-login-heading' });
  const body = element('div', { className: 'merchant-login-body' });
  const heading = element('h2', { id: 'merchant-login-heading' }, '登录凭证');
  const name = element('p', { className: 'muted', id: 'merchant-login-name' });
  const fields = element('div', { className: 'merchant-login-fields' });
  const entry = element('input', { id: 'merchant-login-entry', type: 'text', readonly: true, autocomplete: 'off' });
  const phone = element('input', { id: 'merchant-login-phone', type: 'tel', inputmode: 'numeric', autocomplete: 'off', maxlength: 11 });
  const password = element('input', { id: 'merchant-login-password', className: 'merchant-login-password', type: 'text', autocomplete: 'off', minlength: '6', maxlength: '128', placeholder: '输入 6–128 位登录密码' });
  const random = element('button', { type: 'button', id: 'merchant-login-random', className: 'button compact' }, '随机生成');
  const passwordRow = element('div', { className: 'merchant-login-password-row' });
  passwordRow.append(password, random);
  for (const [input, title, control] of [[entry, '统一登录入口'], [phone, '唯一登录手机号'], [password, '登录密码', passwordRow]]) {
    const row = element('div', { className: 'config-field' + (input === password ? ' password-field' : '') });
    row.append(element('label', { for: input.id }, title), control ?? input);
    fields.append(row);
  }
  const note = element('p', { className: 'muted small' }, '手机端统一入口为 /m。登录密码可手动输入或随机生成（6–128 位），保存后原手机登录会话失效；密码仅本次显示，请立即复制。');
  const message = element('p', { id: 'merchant-login-status', className: 'merchant-login-message', role: 'status', 'aria-live': 'polite' });
  const actions = element('div', { className: 'dialog-actions merchant-login-actions' });
  const close = element('button', { type: 'button', className: 'button', id: 'merchant-login-close' }, '关闭');
  const copy = element('button', { type: 'button', className: 'button', id: 'merchant-login-copy', disabled: true }, '一键复制登录信息');
  const save = element('button', { type: 'button', className: 'button primary', id: 'merchant-login-save' }, '保存登录凭证');
  actions.append(close, copy, save);
  body.append(heading, name, fields, note, message, actions); dialog.append(body); document.body.append(dialog);
  let merchant = null, sequence = 0, busy = false, savedPassword = '', savedPhone = '', lastSummary = null;
  function origin() { return typeof location !== 'undefined' && location && location.origin ? location.origin : ''; }
  function entryUrl() { return origin() + '/m'; }
  function syncCopy() {
    copy.disabled = busy || !savedPassword || phone.value.trim() !== savedPhone || password.value !== savedPassword;
  }
  function lock(value) {
    busy = value; phone.disabled = value; password.disabled = value; random.disabled = value; save.disabled = value; close.disabled = value;
    syncCopy();
    dialog.setAttribute('aria-busy', String(value));
  }
  function clearSaved() { savedPassword = ''; savedPhone = ''; }
  function resetPassword() { clearSaved(); password.value = ''; syncCopy(); }
  function setMessage(text, tone = '') { message.textContent = text; if (tone) message.dataset.tone = tone; else delete message.dataset.tone; }
  function invalidateSaved() {
    const had = Boolean(savedPassword || savedPhone);
    clearSaved();
    if (had && message.dataset.tone === 'success') setMessage('');
    syncCopy();
  }
  function clear() {
    sequence++; merchant = null; lastSummary = null; resetPassword(); lock(false);
    closeDialog(dialog); setMessage(''); name.textContent = ''; phone.value = ''; entry.value = '';
    save.textContent = '保存登录凭证'; copy.disabled = true;
  }
  async function copyLoginInfo() {
    if (busy || !savedPassword) return;
    const loginPhone = savedPhone || lastSummary?.phone || phone.value.trim();
    const text = `登录入口：${entry.value || entryUrl()}\n登录手机号：${loginPhone}\n登录密码：${savedPassword}`;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const proxy = document.createElement('textarea');
        proxy.value = text; proxy.setAttribute('readonly', ''); proxy.style.position = 'fixed'; proxy.style.opacity = '0';
        document.body.append(proxy); proxy.select(); document.execCommand('copy'); proxy.remove();
      }
      setMessage('登录信息已复制。', 'success');
    } catch {
      setMessage('复制失败，请手动选择并复制。', 'error');
    }
  }
  function generateRandomPassword() {
    if (busy || !merchant) return;
    const values = new Uint32Array(16);
    globalThis.crypto.getRandomValues(values);
    let value = '';
    for (let index = 0; index < 16; index++) value += RANDOM_PASSWORD_CHARSET[values[index] % RANDOM_PASSWORD_CHARSET.length];
    password.value = value;
    clearSaved();
    syncCopy();
    setMessage('已随机生成密码，保存后生效。');
  }
  async function saveCredentials() {
    if (busy || !merchant) return;
    const value = phone.value.trim(), inputPassword = password.value;
    if (!/^1[3-9]\d{9}$/.test(value)) { setMessage('请输入 11 位大陆手机号。', 'error'); phone.focus(); return; }
    if (typeof inputPassword !== 'string' || inputPassword.length < 6 || inputPassword.length > 128
      || !inputPassword.trim() || /[\x00-\x1f\x7f]/.test(inputPassword)) {
      setMessage('请输入 6–128 位登录密码，不能为全空格。', 'error'); password.focus(); return;
    }
    const current = ++sequence, id = merchant.id;
    setMessage('');
    lock(true);
    try {
      const result = await request(`/api/admin/merchants/${encodeURIComponent(id)}/mobile-credentials`, { method: 'PUT', body: { phone: value, password: inputPassword } });
      if (current !== sequence || !dialog.open) return;
      lastSummary = { configured: true, phone: result.phone, updatedAt: result.updatedAt };
      savedPassword = inputPassword;
      savedPhone = result.phone;
      phone.value = result.phone;
      password.value = inputPassword;
      save.textContent = '保存修改';
      setMessage('保存成功，请立即复制登录信息；原手机登录会话已失效。', 'success');
      syncCopy();
    } catch (error) {
      if (current !== sequence) return;
      if (error.status === 401) { clear(); onUnauthorized?.(); return; }
      setMessage(error.message || '保存失败，请重试。', 'error');
    } finally { if (current === sequence) lock(false); }
  }
  password.addEventListener('input', () => { if (password.value !== savedPassword || phone.value.trim() !== savedPhone) invalidateSaved(); else syncCopy(); });
  phone.addEventListener('input', () => { if (phone.value.trim() !== savedPhone || password.value !== savedPassword) invalidateSaved(); else syncCopy(); });
  close.onclick = () => { if (!busy) closeDialog(dialog); };
  random.onclick = () => { generateRandomPassword(); };
  copy.onclick = () => { void copyLoginInfo(); };
  save.onclick = () => { void saveCredentials(); };
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    sequence++; clearSaved(); password.value = ''; lastSummary = null;
    busy = false; phone.disabled = false; password.disabled = false; random.disabled = false; save.disabled = false; close.disabled = false;
    save.textContent = '保存登录凭证'; copy.disabled = true; dialog.setAttribute('aria-busy', 'false');
  });
  return {
    clear,
    async open(item) {
      if (busy) return;
      merchant = item; lastSummary = null; resetPassword(); phone.value = '';
      name.textContent = item.name; entry.value = entryUrl();
      setMessage('正在读取…'); save.textContent = '保存登录凭证';
      const current = ++sequence; openDialog(dialog); lock(true);
      try {
        const result = await request(`/api/admin/merchants/${encodeURIComponent(item.id)}/mobile-credentials`);
        if (current !== sequence || !dialog.open) return;
        lastSummary = result;
        phone.value = result.phone || '';
        const configured = Boolean(result.configured || result.phone);
        save.textContent = configured ? '保存修改' : '保存登录凭证';
        setMessage(configured ? '已设置登录凭证，可修改密码或重新生成。' : '尚未设置登录凭证。填写手机号并设置登录密码。');
      } catch (error) {
        if (current !== sequence) return;
        if (error.status === 401) { clear(); onUnauthorized?.(); return; }
        setMessage(error.message || '读取失败，请关闭后重试。', 'error');
      } finally {
        if (current === sequence) {
          lock(false);
          (phone.value ? password : phone).focus();
        }
      }
    },
  };
}
