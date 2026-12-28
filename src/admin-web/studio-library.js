import { element } from './admin-api.js';
import { openDialog, closeDialog } from './ui-dialog.js';

export const STUDIO_OUTPUTS_URL = '/admin/studio/api/internal/outputs?kind=generated&limit=40';
export const STUDIO_GARMENT_NAME_URL = '/admin/studio/api/ai/garment-name';

function safeStudioAssetUrl(value, id, variant) {
  if (typeof value === 'string' && value.startsWith('/admin/studio/') && !value.startsWith('//')) return value;
  const fallback = `/admin/studio/api/internal/outputs/${encodeURIComponent(String(id ?? ''))}/image`;
  return variant === 'thumb' ? fallback + '?variant=thumb' : fallback;
}

export function studioThumbUrl(item) {
  return safeStudioAssetUrl(item?.thumbUrl, item?.id, 'thumb');
}

export function studioImageUrl(item) {
  return safeStudioAssetUrl(item?.imageUrl, item?.id, 'original');
}

export function studioPresetName(item) {
  const name = typeof item?.presetName === 'string' ? item.presetName.trim() : '';
  return name || (item?.kind === 'imported' ? '导入原图' : '未命名预设');
}

export function formatStudioTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(date);
  } catch {
    return date.toLocaleString('zh-CN');
  }
}

export function filterStudioOutputs(items, { presetName = 'all', query = '' } = {}) {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  return (Array.isArray(items) ? items : []).filter(item => {
    if (presetName && presetName !== 'all' && studioPresetName(item) !== presetName) return false;
    if (!needle) return true;
    const haystack = [studioPresetName(item), item?.prompt ?? '', item?.model ?? '', item?.kind ?? ''].join(' ').toLowerCase();
    return haystack.includes(needle);
  });
}

async function responseError(response, fallback) {
  let payload;
  try { payload = await response.json(); } catch {}
  const message = payload?.error?.message || (typeof payload?.detail === 'string' ? payload.detail : '');
  return new Error(message || `${fallback}（${response.status}）`);
}

export async function fetchStudioOutputs({ fetchImpl = fetch } = {}) {
  const response = await fetchImpl(STUDIO_OUTPUTS_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw await responseError(response, '读取生图库失败。');
  const payload = await response.json();
  if (!payload || payload.ok === false || !Array.isArray(payload.items)) throw new Error('生图库返回的数据格式无效。');
  return payload.items;
}

export async function downloadStudioImage(item, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(studioImageUrl(item), { headers: { Accept: 'image/*' } });
  if (!response.ok) throw await responseError(response, '读取生图图片失败。');
  const blob = await response.blob();
  const mediaType = String(item?.mediaType || response.headers?.get?.('content-type') || blob.type || 'image/jpeg').split(';')[0].trim();
  const extension = mediaType === 'image/png' ? 'png' : mediaType === 'image/webp' ? 'webp' : 'jpg';
  return new File([blob], `studio-${String(item?.id ?? 'image').replace(/[^A-Za-z0-9_-]/g, '_')}.${extension}`, {
    type: mediaType || 'image/jpeg', lastModified: Date.now(),
  });
}

export async function compressStudioFile(file, { ratio = '3:4', signal } = {}) {
  const [{ compressImage }, { fixedCrop }] = await Promise.all([import('./media-upload.js'), import('./image-crop.js')]);
  const image = await createImageBitmap(file);
  try {
    const crop = fixedCrop(image.width, image.height, ratio);
    return await compressImage(file, { crop, signal });
  } finally {
    image.close();
  }
}

export async function requestGarmentName({ historyId, file, fetchImpl = fetch } = {}) {
  let response;
  if (typeof historyId === 'string' && historyId.trim()) {
    response = await fetchImpl(STUDIO_GARMENT_NAME_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ historyId: historyId.trim() }),
    });
  } else if (file) {
    const form = new FormData();
    form.append('file', file, file.name || 'garment.jpg');
    response = await fetchImpl(STUDIO_GARMENT_NAME_URL, { method: 'POST', headers: { Accept: 'application/json' }, body: form });
  } else {
    throw new Error('请先添加图片。');
  }
  let payload;
  try { payload = await response.json(); } catch {}
  if (!response.ok || !payload?.ok) {
    const message = payload?.error?.message || (typeof payload?.detail === 'string' ? payload.detail : '');
    throw new Error(message || `AI 写名称失败（${response.status}）`);
  }
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (!name) throw new Error('AI 未返回款式名称。');
  return { name, sellingPoint: typeof payload.sellingPoint === 'string' ? payload.sellingPoint.trim() : '' };
}

// Opens the multi-select picker. Resolves with the selected output records
// (or an empty array when cancelled); downloading happens after confirmation.
export function openStudioLibrary({ title = '从生图库选图', maxSelect = Infinity, fetchImpl = fetch } = {}) {
  return new Promise(resolve => {
    const dialog = element('dialog', { className: 'studio-picker-dialog', 'aria-label': title });
    const heading = element('div', { className: 'dialog-heading' });
    heading.append(element('h2', {}, title), element('button', { type: 'button', className: 'dialog-close studio-picker-cancel', 'aria-label': '关闭', autofocus: true }, '×'));
    const body = element('div', { className: 'studio-picker-body' });
    const tools = element('div', { className: 'studio-picker-tools' });
    const filter = element('select', { className: 'studio-picker-filter', 'aria-label': '按预设类型筛选' });
    const search = element('input', { type: 'search', className: 'studio-picker-search', 'aria-label': '搜索生图记录', placeholder: '搜索预设或提示词', autocomplete: 'off' });
    const counter = element('span', { className: 'muted small studio-picker-count' }, '正在读取…');
    tools.append(filter, search, counter);
    const status = element('p', { className: 'status-message studio-picker-status', role: 'status' });
    const grid = element('div', { className: 'studio-picker-grid', 'aria-live': 'polite' });
    const actions = element('div', { className: 'dialog-actions' });
    const cancel = element('button', { type: 'button', className: 'button studio-picker-cancel' }, '取消');
    const confirm = element('button', { type: 'button', className: 'button primary studio-picker-confirm', disabled: true }, '导入所选');
    actions.append(cancel, confirm);
    body.append(tools, status, grid);
    dialog.append(heading, body, actions);

    let items = [], selected = new Set(), settled = false, loading = true;
    const notify = message => { status.textContent = message || ''; status.hidden = !message; };
    const updateConfirm = () => {
      counter.textContent = loading ? '正在读取…' : `已选 ${selected.size} 张 / 共 ${items.length} 张`;
      confirm.disabled = loading || !selected.size;
      confirm.textContent = selected.size ? `导入所选（${selected.size}）` : '导入所选';
    };
    const renderGrid = () => {
      const filtered = filterStudioOutputs(items, { presetName: filter.value, query: search.value });
      grid.replaceChildren();
      if (!filtered.length) {
        grid.append(element('p', { className: 'studio-picker-empty' }, loading ? '正在加载生图库…' : '没有符合条件的生图记录。'));
        updateConfirm();
        return;
      }
      for (const item of filtered) {
        const checked = selected.has(item.id);
        const card = element('label', { className: 'studio-pick-card' + (checked ? ' is-selected' : ''), 'data-studio-id': item.id });
        const checkbox = element('input', { type: 'checkbox', 'aria-label': `选择 ${studioPresetName(item)} ${formatStudioTime(item.createdAt)}`.trim() });
        checkbox.checked = checked;
        checkbox.onchange = () => {
          if (checkbox.checked) {
            if (selected.size >= maxSelect) {
              checkbox.checked = false;
              notify(`最多选择 ${Number.isFinite(maxSelect) ? maxSelect : 40} 张图片。`);
              return;
            }
            selected.add(item.id);
          } else {
            selected.delete(item.id);
          }
          notify('');
          card.classList.toggle('is-selected', checkbox.checked);
          updateConfirm();
        };
        const image = element('img', { src: studioThumbUrl(item), alt: `${studioPresetName(item)}缩略图`, loading: 'lazy' });
        const meta = element('div', { className: 'studio-pick-meta' });
        const time = element('time', { datetime: item.createdAt || '' }, formatStudioTime(item.createdAt));
        const prompt = element('p', { className: 'studio-pick-prompt', title: item.prompt || '' }, item.prompt || '');
        meta.append(element('span', { className: 'studio-pick-preset' }, studioPresetName(item)), time, prompt);
        card.append(checkbox, image, meta);
        grid.append(card);
      }
      updateConfirm();
    };
    const load = async () => {
      loading = true; notify(''); grid.replaceChildren(); grid.append(element('p', { className: 'studio-picker-empty' }, '正在加载生图库…')); updateConfirm();
      dialog.setAttribute('aria-busy', 'true');
      try {
        items = await fetchStudioOutputs({ fetchImpl });
        if (!dialog.isConnected) return;
        const presets = [...new Set(items.map(studioPresetName))];
        filter.replaceChildren(element('option', { value: 'all' }, '全部预设'));
        for (const preset of presets) filter.append(element('option', { value: preset }, preset));
        loading = false; dialog.setAttribute('aria-busy', 'false');
        renderGrid();
      } catch (error) {
        if (!dialog.isConnected) return;
        loading = false; dialog.setAttribute('aria-busy', 'false');
        items = []; grid.replaceChildren();
        notify(error.message || '读取生图库失败。');
        updateConfirm();
      }
    };
    const close = () => { if (dialog.open) closeDialog(dialog); };
    heading.querySelector('.studio-picker-cancel').onclick = close;
    cancel.onclick = close;
    confirm.onclick = () => {
      const chosen = items.filter(item => selected.has(item.id));
      settled = true; close(); resolve(chosen);
    };
    filter.onchange = renderGrid;
    search.oninput = renderGrid;
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (!settled) resolve([]);
    }, { once: true });
    document.body.append(dialog);
    openDialog(dialog);
    updateConfirm();
    void load();
  });
}
