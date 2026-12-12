import { element, newKey } from './admin-api.js';
import { openImageCrop } from './image-crop.js';

const databaseName = 'card-admin-batch-v2';
async function queueDatabase() {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(databaseName, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('queues');
    opening.onsuccess = () => resolve(opening.result); opening.onerror = () => reject(opening.error);
  });
}
async function queueStorage(id, value) {
  const db = await queueDatabase();
  try { return await new Promise((resolve, reject) => {
    const tx = db.transaction('queues', value === undefined ? 'readonly' : 'readwrite');
    const query = value === undefined ? tx.objectStore('queues').get(id) : tx.objectStore('queues').put(value, id);
    let result; query.onsuccess = () => { result = query.result; }; tx.oncomplete = () => resolve(result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  }); } finally { db.close(); }
}

export class CatalogBatch {
  constructor(container, session, notify) { this.container = container; this.session = session; this.notify = notify; this.rows = []; this.busy = false; this.disposed = false; }
  async initialize() {
    try { this.rows = (await queueStorage(this.session.id)) || []; this.rows.forEach(row => { if (row.status === 'saving') row.status = 'failed'; }); }
    catch { this.notify('当前浏览器无法保存待办，刷新前请完成录入。'); }
    this.render();
  }
  async persist() { try { await queueStorage(this.session.id, this.rows); } catch { this.notify('待办无法保存到浏览器，请保持此页直到完成。'); } }
  async addFiles(files, target) {
    if (this.busy || this.disposed) return;
    this.busy = true; this.render();
    try {
      for (const file of files) {
        if (target && target.files.length >= 9) throw new Error('每款最多 9 张图片。');
        if (!target && this.rows.filter(row => row.status !== 'saved').length >= 50) throw new Error('每批最多 50 款，请先完成当前录入。');
        const prepared = await openImageCrop(file, { ratio: '3:4' });
        if (!prepared || this.disposed) continue;
        const row = target || { id: newKey(), requestKey: newKey(), name: file.name.replace(/\.[^.]+$/, '').slice(0, 100), sku: '', tags: '', files: [], mediaIds: [], status: 'ready', error: '', body: null };
        row.files.push(prepared); if (!target) this.rows.push(row);
        await this.persist(); this.render();
      }
    } catch (error) { if (error.name !== 'AbortError') this.notify(error.message); }
    finally { this.busy = false; this.render(); }
  }
  async runRow(row) {
    if (row.status === 'saved') return;
    row.status = 'saving'; row.error = ''; await this.persist(); this.render();
    try {
      if (!row.body) {
        if (!row.name.trim()) throw new Error('请填写款式名称。');
        if (!row.files.length) throw new Error('请添加图片。');
        while (row.mediaIds.length < row.files.length) {
          const media = await this.session.upload(row.files[row.mediaIds.length]); row.mediaIds.push(media.id); await this.persist();
        }
        const labels = [...new Set(row.tags.split(/[,，、]/).map(value => value.trim()).filter(Boolean))];
        const tagIds = [];
        for (const name of labels) {
          const { items: tags } = await this.session.request(this.session.path('/catalog/tags'));
          const tag = tags.find(tag => tag.name === name) || await this.session.request(this.session.path('/catalog/tags'), { method: 'POST', body: { name } });
          tagIds.push(tag.id);
        }
        await this.session.load();
        row.body = { requestKey: row.requestKey, clientItemId: row.id, expectedDataVersion: this.session.data.dataVersion, resource: 'product', payload: { product: { schemaVersion: 2, name: row.name.trim(), sku: row.sku.trim(), description: '', tagIds, mediaIds: row.mediaIds } } };
        await this.persist();
      }
      const receipt = await this.session.request(this.session.path(), { method: 'PUT', body: row.body });
      row.productId = receipt.id; row.status = 'saved'; row.files = []; row.error = ''; this.session.data.dataVersion = receipt.dataVersion;
    } catch (error) {
      row.status = 'failed'; row.error = error.message;
      if (error.status >= 400 && error.status < 500) row.body = null;
    }
    await this.persist(); this.render();
  }
  async save() {
    if (this.busy || this.disposed) return;
    this.busy = true; this.render();
    try { for (const row of this.rows.filter(row => row.status !== 'saved')) { if (this.disposed) break; await this.runRow(row); } }
    finally { this.busy = false; this.render(); }
    const failed = this.rows.filter(row => row.status === 'failed').length;
    this.notify(failed ? `${failed} 款未完成，可逐行重试。` : '');
  }
  fileLabel(input, text) {
    const label = element('label', { className: 'builder-upload batch-upload', role: 'button', tabindex: input.disabled ? -1 : 0, 'aria-disabled': String(input.disabled) }, text);
    label.append(input); label.onkeydown = event => { if (!input.disabled && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); input.click(); } };
    return label;
  }
  render() {
    if (this.disposed) return;
    this.container.replaceChildren();
    const tools = element('div', { className: 'batch-toolbar' });
    const pick = element('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, id: 'batch-files', 'aria-label': '批量添加款式图片', disabled: this.busy });
    pick.onchange = () => this.addFiles([...pick.files]);
    const clear = element('button', { type: 'button', className: 'button subtle', disabled: this.busy, onclick: async () => { this.rows = this.rows.filter(row => row.status !== 'saved'); await this.persist(); this.render(); } }, '清除已完成');
    const pickLabel = this.fileLabel(pick, '+ 3:4 批量添加图片');
    tools.append(pickLabel, element('span', { className: 'muted' }, '每张 ≤ 300 KB'), clear); this.container.append(tools);
    const scroll = element('div', { className: 'batch-table-scroll' }); const table = element('table', { className: 'batch-table', 'aria-label': '批量录款' });
    const head = element('thead'); const headings = element('tr');
    for (const title of ['图片', '名称', '款号', '标签', '状态', '操作']) headings.append(element('th', { scope: 'col' }, title)); head.append(headings); table.append(head);
    const tbody = element('tbody');
    for (const row of this.rows) {
      const tr = element('tr', { 'data-batch-id': row.id }); const locked = this.busy || row.status === 'saved' || !!row.body;
      const media = element('td'); const thumb = element('div', { className: 'batch-thumbnails' });
      if (row.files[0]) { const url = URL.createObjectURL(row.files[0]); const image = element('img', { src: url, alt: '待录款式' }); image.onload = () => URL.revokeObjectURL(url); thumb.append(image); }
      else if (row.mediaIds[0]) thumb.append(element('img', { src: this.session.mediaUrl(row.mediaIds[0]), alt: '已录款式' }));
      const more = element('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, 'aria-label': '追加同款图片', disabled: locked }); more.onchange = () => this.addFiles([...more.files], row);
      media.append(thumb, element('small', {}, `${row.files.length || row.mediaIds.length} 张`), this.fileLabel(more, '+ 添加图片')); tr.append(media);
      for (const [key, label, maximum] of [['name', '款式名称', 100], ['sku', '款号', 80], ['tags', '标签，以逗号分隔', 500]]) {
        const cell = element('td'), input = element('input', { 'aria-label': label, maxlength: maximum, disabled: locked }); input.value = row[key]; input.oninput = () => { row[key] = input.value; this.persist(); }; cell.append(input); tr.append(cell);
      }
      const result = element('td', { className: 'batch-row-result', role: 'status' }, row.status === 'saved' ? '已完成' : row.status === 'saving' ? '正在保存…' : row.error || '待录入');
      const actions = element('td');
      const retry = element('button', { className: 'button compact', type: 'button', disabled: this.busy || row.status === 'saved', onclick: async () => { this.busy = true; try { await this.runRow(row); } finally { this.busy = false; this.render(); } } }, row.status === 'failed' ? '重试此行' : '保存此行');
      const remove = element('button', { className: 'button subtle compact', type: 'button', disabled: this.busy || !!row.body, onclick: async () => { this.rows = this.rows.filter(item => item !== row); await this.persist(); this.render(); } }, '移除');
      actions.append(retry, remove); tr.append(result, actions); tbody.append(tr);
    }
    table.append(tbody); scroll.append(table);
    if (!this.rows.length) scroll.append(element('div', { className: 'builder-empty' }, '添加图片开始录款'));
    this.container.append(scroll);
  }
  dispose() { this.disposed = true; }
}
