import { openDialog, closeDialog } from './ui-dialog.js';
import { element } from './admin-api.js';

// Credentials belong to the private merchant login, not the public contact phone.
// The unified mobile entry and server-generated one-time passwords replace the
// legacy independent invitation link UI; old backend APIs remain untouched.
export function mountMerchantLogin({ request, onUnauthorized }) {
  const dialog = element('dialog', { id: 'merchant-login-dialog', className: 'business-dialog merchant-login-dialog', 'aria-labelledby': 'merchant-login-heading' });
  const body = element('div', { className: 'merchant-login-body' });
  const heading = element('h2', { id: 'merchant-login-heading' }, '登录凭证');
  const name = element('p', { className: 'muted', id: 'merchant-login-name' });
  const fields = element('div', { className: 'merchant-login-fields' });
  const entry = element('input', { id: 'merchant-login-entry', type: 'text', readonly: true, autocomplete: 'off' });
  const phone = element('input', { id: 'merchant-login-phone', type: 'tel', inputmode: 'numeric', autocomplete: 'off', maxlength: 11 });
  const password = element('input', { id: 'merchant-login-password', className: 'merchant-login-password', type: 'text', readonly: true, autocomplete: 'off', placeholder: '尚未生成密码' });
  for (const [input, title] of [[entry, '统一登录入口'], [phone, '唯一登录手机号'], [password, '登录密码']]) {
    const row = element('div', { className: 'config-field' });
    row.append(element('label', { for: input.id }, title), input);
    fields.append(row);
  }
  const note = element('p', { className: 'muted small' }, '手机端统一入口为 /m。登录密码由服务端随机生成（12–128 位），仅显示一次请立即复制；重置后原手机登录会话失效。');
  const message = element('p', { id: 'merchant-login-status', className: 'merchant-login-message', role: 'status', 'aria-live': 'polite' });
  const actions = element('div', { className: 'dialog-actions merchant-login-actions' });
  const close = element('button', { type: 'button', className: 'button', id: 'merchant-login-close' }, '关闭');
  const copy = element('button', { type: 'button', className: 'button', id: 'merchant-login-copy', disabled: true }, '一键复制登录信息');
  const save = element('button', { type: 'button', className: 'button primary', id: 'merchant-login-save' }, '生成初始密码');
  actions.append(close, copy, save);
  body.append(heading, name, fields, note, message, actions); dialog.append(body); document.body.append(dialog);
  let merchant = null, sequence = 0, busy = false, passwordValue = '', lastSummary = null;
  function origin() { return typeof location !== 'undefined' && location && location.origin ? location.origin : ''; }
  function entryUrl() { return origin() + '/m'; }
  function lock(value) {
    busy = value; phone.disabled = value; save.disabled = value; close.disabled = value;
    copy.disabled = value || !passwordValue;
    dialog.setAttribute('aria-busy', String(value));
  }
  function resetPassword() { passwordValue = ''; password.value = ''; }
  function setMessage(text, tone = '') { message.textContent = text; if (tone) message.dataset.tone = tone; else delete message.dataset.tone; }
  function clear() {
    sequence++; merchant = null; lastSummary = null; resetPassword(); lock(false);
    closeDialog(dialog); setMessage(''); name.textContent = ''; phone.value = ''; entry.value = '';
  }
  async function copyLoginInfo() {
    if (busy || !passwordValue) return;
    const loginPhone = phone.value.trim() || lastSummary?.phone || '';
    const text = `登录入口：${entry.value || entryUrl()}\n登录手机号：${loginPhone}\n登录密码：${passwordValue}`;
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
  async function generatePassword() {
    if (busy || !merchant) return;
    const value = phone.value.trim();
    if (!/^1[3-9]\d{9}$/.test(value)) { setMessage('请输入 11 位大陆手机号。', 'error'); phone.focus(); return; }
    const current = ++sequence, id = merchant.id;
    setMessage('');
    lock(true);
    try {
      const result = await request(`/api/admin/merchants/${encodeURIComponent(id)}/mobile-credentials/reset`, { method: 'POST', body: { phone: value } });
      if (current !== sequence || !dialog.open) return;
      lastSummary = { configured: true, phone: result.phone, updatedAt: result.updatedAt };
      phone.value = result.phone || value;
      passwordValue = result.password || '';
      password.value = passwordValue;
      save.textContent = '重置密码';
      setMessage('已生成新密码，仅显示一次，请立即复制；重置后原手机登录会话失效。', 'success');
    } catch (error) {
      if (current !== sequence) return;
      if (error.status === 401) { clear(); onUnauthorized?.(); return; }
      setMessage(error.message || '生成失败，请重试。', 'error');
    } finally { if (current === sequence) lock(false); }
  }
  close.onclick = () => { if (!busy) closeDialog(dialog); };
  copy.onclick = () => { void copyLoginInfo(); };
  save.onclick = () => { void generatePassword(); };
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    sequence++; resetPassword(); lastSummary = null; phone.disabled = false; save.disabled = false; close.disabled = false;
    copy.disabled = true; dialog.setAttribute('aria-busy', 'false');
  });
  return {
    clear,
    async open(item) {
      if (busy) return;
      merchant = item; lastSummary = null; resetPassword();
      name.textContent = item.name; entry.value = entryUrl(); phone.value = '';
      setMessage('正在读取…'); save.textContent = '生成初始密码';
      const current = ++sequence; openDialog(dialog); lock(true);
      try {
        const result = await request(`/api/admin/merchants/${encodeURIComponent(item.id)}/mobile-credentials`);
        if (current !== sequence || !dialog.open) return;
        lastSummary = result;
        phone.value = result.phone || '';
        const configured = Boolean(result.configured || result.phone);
        save.textContent = configured ? '重置密码' : '生成初始密码';
        setMessage(configured ? '已设置登录凭证，可重置密码。' : '尚未设置登录凭证。填写手机号后生成初始密码。');
      } catch (error) {
        if (current !== sequence) return;
        if (error.status === 401) { clear(); onUnauthorized?.(); return; }
        setMessage(error.message || '读取失败，请关闭后重试。', 'error');
      } finally { if (current === sequence) { lock(false); phone.focus(); } }
    },
  };
}
