import { openDialog, closeDialog } from './ui-dialog.js';
import { element } from './admin-api.js';

// Credentials belong to the private merchant login, not the public contact phone.
export function mountMerchantLogin({ request, onUnauthorized }) {
  const dialog = element('dialog', { id: 'merchant-login-dialog', className: 'business-dialog merchant-login-dialog', 'aria-labelledby': 'merchant-login-heading' });
  const form = element('form', { id: 'merchant-login-form', novalidate: true });
  const heading = element('h2', { id: 'merchant-login-heading' }, '手机登录');
  const name = element('p', { className: 'muted', id: 'merchant-login-name' });
  const fields = element('fieldset', { className: 'merchant-login-fields' });
  const phone = element('input', { id: 'merchant-login-phone', type: 'tel', inputmode: 'numeric', autocomplete: 'off', maxlength: 11, required: true });
  const password = element('input', { id: 'merchant-login-password', type: 'password', autocomplete: 'new-password', minlength: 12, maxlength: 128, required: true });
  for (const [input, title] of [[phone, '登录手机号'], [password, '新密码']]) {
    const row = element('div', { className: 'config-field' });
    row.append(element('label', { for: input.id }, title), input); fields.append(row);
  }
  const note = element('p', { className: 'muted small' }, '密码 12–128 位。保存后，该商家原有手机登录将失效。');
  const message = element('p', { id: 'merchant-login-status', className: 'merchant-login-message', role: 'status', 'aria-live': 'polite' });
  const actions = element('div', { className: 'dialog-actions' });
  const cancel = element('button', { type: 'button', className: 'button' }, '取消');
  const save = element('button', { type: 'submit', className: 'button primary', id: 'merchant-login-save' }, '保存登录信息');
  actions.append(cancel, save); form.append(heading, name, fields, note, message, actions); dialog.append(form); document.body.append(dialog);
  let merchant = null, sequence = 0, busy = false;
  function lock(value) { busy = value; fields.disabled = value; save.disabled = value; cancel.disabled = value; dialog.setAttribute('aria-busy', String(value)); }
  function clear() { sequence++; merchant = null; lock(false); closeDialog(dialog); form.reset(); name.textContent = ''; message.textContent = ''; }
  cancel.onclick = () => closeDialog(dialog);
  dialog.addEventListener('close', () => { if (!dialog.open) { sequence++; merchant = null; form.reset(); } });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !merchant) return;
    message.textContent = '';
    if (!/^1[3-9]\d{9}$/.test(phone.value.trim())) { message.textContent = '请输入 11 位大陆手机号。'; phone.focus(); return; }
    if (password.value.length < 12 || password.value.length > 128 || !password.value.trim() || /[\x00-\x1f\x7f]/.test(password.value)) { message.textContent = '密码需要 12–128 位，不能全为空格或包含控制字符。'; password.focus(); return; }
    const current = ++sequence, id = merchant.id;
    lock(true);
    try {
      await request(`/api/admin/merchants/${encodeURIComponent(id)}/mobile-credentials`, { method: 'PUT', body: { phone: phone.value.trim(), password: password.value } });
      if (current !== sequence || !dialog.open) return;
      password.value = ''; message.textContent = '已保存，可在 /m 使用手机号登录。';
      message.dataset.tone = 'success'; save.textContent = '保存新密码';
    } catch (error) {
      if (current !== sequence) return;
      if (error.status === 401) { clear(); onUnauthorized?.(); return; }
      message.dataset.tone = 'error'; message.textContent = error.message || '保存失败，请重试。';
    } finally { if (current === sequence) lock(false); }
  });
  return {
    clear,
    async open(item) {
      if (busy) return;
      merchant = item; form.reset(); name.textContent = item.name; message.textContent = '正在读取…'; delete message.dataset.tone; save.textContent = '保存登录信息';
      const current = ++sequence; openDialog(dialog); lock(true);
      try {
        const result = await request(`/api/admin/merchants/${encodeURIComponent(item.id)}/mobile-credentials`);
        if (current !== sequence || !dialog.open) return;
        phone.value = result.phone || ''; message.textContent = result.configured ? '已开通手机登录，可更换手机号或重置密码。' : '尚未设置手机登录。';
      } catch (error) {
        if (current !== sequence) return;
        if (error.status === 401) { clear(); onUnauthorized?.(); return; }
        message.textContent = error.message || '读取失败，请关闭后重试。';
      } finally { if (current === sequence) { lock(false); phone.focus(); } }
    },
  };
}
