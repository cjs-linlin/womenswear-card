// Custom styled HTML dialogs; no browser alert/confirm/prompt or OS dialog.
const bindings = new WeakMap();
const opened = new Set();
let savedOverflow;

export function bindDialog(dialog) {
  if (bindings.has(dialog)) return dialog;
  const state = { opener: null, downOutside: false };
  bindings.set(dialog, state);
  dialog.setAttribute('aria-modal', 'true');
  dialog.addEventListener('pointerdown', event => { state.downOutside = outside(dialog, event); });
  dialog.addEventListener('click', event => {
    if (state.downOutside && outside(dialog, event) && !isBusy(dialog)) closeDialog(dialog);
    state.downOutside = false;
  });
  dialog.addEventListener('cancel', event => { if (isBusy(dialog)) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    opened.delete(dialog);
    if (!opened.size) document.documentElement.style.overflow = savedOverflow ?? '';
    if (state.opener?.isConnected && !state.opener.disabled) state.opener.focus({ preventScroll: true });
  });
  return dialog;
}
function outside(dialog, event) {
  if (event.target !== dialog) return false;
  const r = dialog.getBoundingClientRect();
  return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
}
function isBusy(dialog) { return dialog.getAttribute('aria-busy') === 'true'; }
export function openDialog(dialog) {
  bindDialog(dialog);
  if (dialog.open) return;
  bindings.get(dialog).opener = document.activeElement;
  if (!opened.size) savedOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';
  opened.add(dialog);
  try { dialog.showModal(); } catch (error) {
    opened.delete(dialog);
    if (!opened.size) document.documentElement.style.overflow = savedOverflow ?? '';
    throw error;
  }
}
export function closeDialog(dialog, returnValue = '') { if (dialog.open) dialog.close(returnValue); }

export function confirmDialog(title, message, { confirmText = '确认', danger = false } = {}) {
  const dialog = document.createElement('dialog'); dialog.className = 'business-dialog';
  const heading = document.createElement('h2'); heading.textContent = title;
  const copy = document.createElement('p'); copy.textContent = message;
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'button'; cancel.textContent = '取消';
  const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'button primary' + (danger ? ' confirm-danger' : ''); confirm.textContent = confirmText;
  actions.append(cancel, confirm); dialog.append(heading, copy, actions); document.body.append(dialog); openDialog(dialog); cancel.focus();
  return new Promise(resolve => {
    let accepted = false;
    cancel.onclick = () => closeDialog(dialog);
    confirm.onclick = () => { accepted = true; closeDialog(dialog); };
    dialog.addEventListener('close', () => { dialog.remove(); resolve(accepted); }, { once: true });
  });
}
