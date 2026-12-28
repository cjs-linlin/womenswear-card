import { AdminContentSession, homeIds, homeLabels, element, clone, newKey } from './admin-api.js';
import { renderHomePreview } from './home-preview.js';
import { businessIcons } from './icon-catalog.js';
import { openImageCrop } from './image-crop.js';
import { prepareVideo } from './media-upload.js';
import { openDialog, closeDialog, confirmDialog } from './ui-dialog.js';
import { CatalogBatch } from './catalog-batch.js';
import { openStudioLibrary, downloadStudioImage, compressStudioFile } from './studio-library.js';
import { qrSvg } from './qr-code.js';

export function createContentBuilder({ request: rawRequest, onClose, onUnauthorized, onGoStudio }) {
  const request = async (...args) => { try { return await rawRequest(...args); } catch (error) { if (error.status === 401) { close(); onUnauthorized?.(); } throw error; } };
  const root = element('section', { id: 'content-builder', className: 'content-builder', hidden: true, 'aria-label': '内容代建' });
  root.innerHTML = '<header class="builder-header"><div class="builder-heading"><button type="button" class="builder-back" id="builder-exit" aria-label="返回账号管理"><svg class="builder-back-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg><span>返回账号管理</span></button><h1 id="builder-title">内容代建</h1></div><nav class="builder-modes" aria-label="代建内容"><button type="button" class="builder-mode" data-builder-mode="home" aria-current="page">首页六模块</button><button type="button" class="builder-mode" data-builder-mode="batch">展示库批量录款</button></nav><div class="builder-header-actions"><button type="button" class="button" id="builder-go-studio">去生图</button><button type="button" class="button" id="builder-reload">重新读取</button><button type="button" class="button" id="builder-preview">生成预览码</button><button type="button" class="button primary" id="builder-save">保存发布</button></div></header><p id="builder-status" class="status-message" role="status" hidden></p><div id="builder-home" class="builder-workspace"><section class="builder-editor"><nav id="builder-module-tabs" class="builder-module-tabs" aria-label="首页模块"></nav><div id="builder-form" class="builder-form"></div></section><aside class="builder-preview"><div class="builder-preview-heading"><h2>小程序实时预览</h2><span class="muted">当前草稿</span></div><div class="phone-frame"><div id="builder-phone"></div></div></aside></div><section id="builder-batch" class="builder-batch" hidden></section>';
  document.querySelector('.app-shell').append(root);
  const $ = id => root.querySelector('#' + id);
  let session, data, home, current = 'hero', mode = 'home', busy = false, dirty = new Set(), layoutDirty = false, generation = 0, batch, preview;
  const backgroundState = new Map();
  const notify = message => { $('builder-status').textContent = message || ''; $('builder-status').hidden = !message; };
  const active = value => value === generation && !root.hidden;
  const updateControls = () => { root.querySelectorAll('.builder-header button,.builder-module-tabs button').forEach(button => button.disabled = busy); $('builder-form').inert = busy; root.setAttribute('aria-busy', String(busy)); };
  const pictureUrl = id => { const asset = data.home.assets?.find(asset => asset.id === id); return session.mediaUrl(id, asset?.kind === 'video' && asset.hasPoster); };
  const renderPreview = () => renderHomePreview($('builder-phone'), home, data.uiConfig.config, (id, poster = false) => session.mediaUrl(id, poster), data.home.assets || []);
  const mark = () => { dirty.add(current); renderPreview(); };
  const handleError = error => { notify(error.message); if (error.status === 401) { close(); onUnauthorized?.(); } };
  const field = (parent, label, value, onChange, { multiline = false, maximum = 100, required = false } = {}) => {
    const wrapper = element('label', { className: 'builder-field' }); wrapper.append(element('span', {}, label + (required ? ' *' : '')));
    const input = element(multiline ? 'textarea' : 'input', { maxlength: maximum, required, rows: multiline ? 3 : undefined, 'aria-label': label }); input.value = value || ''; input.oninput = () => { onChange(input.value); mark(); }; wrapper.append(input); parent.append(wrapper); return input;
  };
  async function uploadInto(files, mediaIds, ratio, maximum, allowVideo = false) {
    if (busy) return; const token = generation; busy = true; updateControls(); notify('正在处理媒体…');
    try {
      for (const file of files) {
        if (mediaIds.length >= maximum) throw new Error(`最多 ${maximum} 份素材。`);
        const video = allowVideo && file.type.startsWith('video/');
        if (allowVideo && video && mediaIds.some(id => data.home.assets?.find(asset => asset.id === id)?.kind === 'video')) throw new Error('工厂素材最多支持 1 个视频，图片与视频合计不超过 3 项。');
        const prepared = video ? prepareVideo(file) : await openImageCrop(file, { ratio });
        if (!prepared || !active(token)) continue;
        const result = await session.upload(prepared, { kind: video ? 'video' : 'image' });
        if (!active(token)) return; mediaIds.push(result.id); data.home.assets = [...new Map([...(data.home.assets || []), ...session.data.home.assets, result].map(asset => [asset.id, asset])).values()]; mark();
      }
      notify('');
    } catch (error) { if (active(token)) handleError(error); }
    finally { if (active(token)) { busy = false; renderForm(); renderPreview(); updateControls(); } }
  }
  async function importStudioInto(mediaIds, ratio, maximum) {
    if (busy) return;
    const remaining = maximum - mediaIds.length;
    if (remaining <= 0) { notify(`最多 ${maximum} 份素材。`); return; }
    const items = await openStudioLibrary({ maxSelect: remaining });
    if (!items.length || !active(generation)) return;
    const token = generation; busy = true; updateControls(); notify('正在导入生图库图片…');
    try {
      for (const item of items) {
        if (!active(token)) return;
        if (mediaIds.length >= maximum) throw new Error(`最多 ${maximum} 份素材。`);
        const prepared = await compressStudioFile(await downloadStudioImage(item), { ratio });
        const result = await session.upload(prepared, { kind: 'image' });
        if (!active(token)) return;
        mediaIds.push(result.id);
        data.home.assets = [...new Map([...(data.home.assets || []), ...session.data.home.assets, result].map(asset => [asset.id, asset])).values()];
        mark();
      }
      notify('');
    } catch (error) { if (active(token)) handleError(error); }
    finally { if (active(token)) { busy = false; renderForm(); renderPreview(); updateControls(); } }
  }
  function mediaEditor(parent, mediaIds, { ratio = '3:4', maximum = 1, video = false } = {}) {
    const section = element('div', { className: 'builder-media' });
    for (const id of mediaIds) { const tile = element('div', { className: 'builder-media-tile', style: `--media-ratio:${ratio.replace(':', '/')}` }); const asset = data.home.assets?.find(asset => asset.id === id); tile.append(asset?.kind === 'video' ? element('video', { src: session.mediaUrl(id), controls: true, preload: 'metadata', 'aria-label': '工厂视频' }) : element('img', { src: pictureUrl(id), alt: '已选素材' })); const remove = element('button', { type: 'button', className: 'button subtle', 'aria-label': '移除素材', onclick: () => { mediaIds.splice(mediaIds.indexOf(id), 1); mark(); renderForm(); } }, '移除'); tile.append(remove); section.append(tile); }
    const label = element('label', { className: 'builder-upload', tabindex: 0, role: 'button' }); label.append(element('span', {}, `+ ${ratio} 添加${video ? '图片或视频' : '图片'}`));
    const input = element('input', { type: 'file', accept: video ? 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime' : 'image/jpeg,image/png,image/webp', multiple: maximum > 1, 'aria-label': '上传' + homeLabels[homeIds.indexOf(current)] + '素材' }); input.onchange = () => uploadInto([...input.files], mediaIds, ratio, maximum, video); label.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); input.click(); } }; label.append(input);
    const studioPick = element('button', { type: 'button', className: 'button subtle compact studio-pick-button', onclick: () => importStudioInto(mediaIds, ratio, maximum) }, '从生图库选图');
    section.append(label, studioPick); parent.append(section);
  }
  async function iconPicker(item) {
    const dialog = element('dialog', { className: 'icon-picker-dialog', 'aria-label': '选择业务图标' }); dialog.append(element('h2', {}, '选择业务图标'));
    const grid = element('div', { className: 'business-icon-grid' }); let choice = item.icon, confirmed = false;
    businessIcons.forEach(icon => { const button = element('button', { type: 'button', 'aria-label': icon.label, 'aria-pressed': String(icon.key === choice) }); button.append(element('img', { src: icon.src, alt: '' })); button.onclick = () => { choice = icon.key; grid.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', 'false')); button.setAttribute('aria-pressed', 'true'); }; grid.append(button); });
    const actions = element('div', { className: 'dialog-actions' }); const cancel = element('button', { type: 'button', className: 'button', onclick: () => closeDialog(dialog) }, '取消'); const confirm = element('button', { type: 'button', className: 'button primary', onclick: () => { confirmed = true; item.icon = choice; mark(); renderForm(); closeDialog(dialog); } }, '确认选择'); actions.append(cancel, confirm); dialog.append(grid, actions); document.body.append(dialog); openDialog(dialog); dialog.addEventListener('close', () => { dialog.remove(); if (confirmed) $('builder-form').querySelector(`[data-home-item="${item.id}"] .icon-choice`)?.focus({ preventScroll: true }); }, { once: true });
  }
  function renderForm() {
    const target = $('builder-form'); target.replaceChildren(); const module = home.modules[current];
    const top = element('div', { className: 'builder-section-heading' }); top.append(element('h2', {}, homeLabels[homeIds.indexOf(current)]));
    const toggle = element('input', { type: 'checkbox', role: 'switch', 'aria-label': '显示' + homeLabels[homeIds.indexOf(current)], 'data-locked': current === 'hero' ? 'true' : 'false', disabled: current === 'hero' }); toggle.checked = current === 'hero' || module.enabled; toggle.onchange = () => { module.enabled = toggle.checked; layoutDirty = true; mark(); };
    const position = home.moduleOrder.indexOf(current);
    top.append(toggle);
    for (const [label, step] of [['上移', -1], ['下移', 1]]) { const button = element('button', { type: 'button', className: 'button subtle compact', disabled: position + step < 0 || position + step >= 6, onclick: () => { [home.moduleOrder[position], home.moduleOrder[position + step]] = [home.moduleOrder[position + step], home.moduleOrder[position]]; layoutDirty = true; renderTabs(); renderForm(); renderPreview(); } }, label); top.append(button); }
    target.scrollTop = 0; target.append(top);
    if (current === 'hero') {
      mediaEditor(target, module.mediaIds, { maximum: 3 });
      field(target, '中文品牌名', module.name, value => module.name = value, { required: true });
      field(target, '英文品牌名', module.englishName, value => module.englishName = value);
      field(target, '一句话定位', module.slogan, value => module.slogan = value, { maximum: 20 });
      field(target, '品牌简介', module.description, value => module.description = value, { multiline: true, maximum: 1000 });
    } else if (current === 'factory') {
      mediaEditor(target, module.mediaIds, { ratio: '16:9', maximum: 3, video: true });
      field(target, '实力标题', module.title, value => module.title = value);
      field(target, '补充简述', module.description, value => module.description = value, { maximum: 60 });
    } else {
      const maximum = current === 'business' ? 6 : 30;
      (module.items || []).forEach((item, index) => {
        const card = element('section', { className: 'builder-item', 'data-home-item': item.id }); const toolbar = element('div', { className: 'builder-item-toolbar' }); toolbar.append(element('span', { className: 'muted' }, `${index + 1}`));
        for (const [label, step] of [['上移', -1], ['下移', 1]]) toolbar.append(element('button', { type: 'button', className: 'button subtle compact', disabled: index + step < 0 || index + step >= module.items.length, onclick: () => { [module.items[index], module.items[index + step]] = [module.items[index + step], module.items[index]]; mark(); renderForm(); } }, label));
        toolbar.append(element('button', { type: 'button', className: 'button subtle compact', onclick: () => { module.items.splice(index, 1); mark(); renderForm(); } }, '删除')); card.append(toolbar);
        if (current === 'business') { const button = element('button', { type: 'button', className: 'button icon-choice', 'aria-label': '选择业务图标', onclick: () => iconPicker(item) }); const icon = businessIcons.find(icon => icon.key === item.icon); if (icon) button.append(element('img', { src: icon.src, alt: '' })); button.append(element('span', {}, '选择图标')); card.append(button); }
        else if (current !== 'cooperation') mediaEditor(card, item.mediaIds);
        field(card, current === 'cooperation' ? '标签名称' : '名称', item.title, value => item.title = value, { required: true });
        if (current !== 'business') field(card, current === 'cooperation' ? '内容' : '一句话说明', item.description, value => item.description = value, { multiline: current === 'cooperation', maximum: current === 'cooperation' ? 1000 : 20 });
        target.append(card);
      });
      target.append(element('button', { type: 'button', className: 'button', disabled: module.items.length >= maximum, onclick: () => { module.items.push({ id: 'home_' + newKey(), title: '', ...(current === 'business' ? { icon: 'pen-tool' } : current === 'cooperation' ? { description: '' } : { description: '', mediaIds: [] }) }); dirty.add(current); renderForm(); } }, '添加条目'));
    }
    updateControls();
  }
  function renderTabs() {
    const nav = $('builder-module-tabs'); nav.replaceChildren();
    for (const id of home.moduleOrder) nav.append(element('button', { type: 'button', 'aria-current': current === id ? 'page' : undefined, onclick: () => { current = id; renderTabs(); renderForm(); } }, homeLabels[homeIds.indexOf(id)]));
  }
  async function saveHome() {
    if (busy) return; const token = generation; busy = true; updateControls(); notify('正在保存…');
    try {
      for (const id of [...dirty]) { try { await session.write('home.module', { moduleId: id, module: home.modules[id] }); } catch (error) { if (active(token)) { current = id; renderTabs(); renderForm(); } throw error; } if (!active(token)) return; dirty.delete(id); }
      if (layoutDirty) { await session.write('home.layout', { moduleOrder: home.moduleOrder, visibility: Object.fromEntries(homeIds.map(id => [id, id === 'hero' || home.modules[id].enabled])) }); layoutDirty = false; }
      await session.load(); if (!active(token)) return; data = session.data; notify('');
    } catch (error) { if (active(token)) handleError(error); }
    finally { if (active(token)) { busy = false; updateControls(); } }
  }
  async function previewCode() {
    if (busy || batch?.busy) return;
    if (dirty.size || layoutDirty) { notify('请先保存当前草稿，再生成只读预览码。'); return; }
    busy = true; updateControls(); const token = generation;
    try {
      await session.load(); const template = { schemaVersion: 2, name: '后台只读预览', sections: Object.fromEntries(homeIds.map(id => [id, { selected: id === 'hero' || home.modules[id].enabled }])), publicGroupSelections: [], displayLimit: null };
      preview = await request(session.path('/previews'), { method: 'POST', body: { expectedDataVersion: session.data.dataVersion, template, ttlSeconds: 900 } });
      if (!active(token)) return;
      const url = new URL('/admin/preview.html#' + preview.token, location.origin).href;
      const dialog = element('dialog', { className: 'preview-code-dialog', 'aria-label': '只读预览码' }); dialog.append(element('h2', {}, '只读预览码'));
      const code = element('div', { className: 'preview-qr' }); code.innerHTML = qrSvg(url); const link = element('a', { href: url, target: '_blank', rel: 'noopener' }, '打开只读预览');
      const expires = element('p', { className: 'muted' }, '有效至 ' + new Date(preview.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }));
      const actions = element('div', { className: 'dialog-actions' }); const previewId = preview.id;
      actions.append(element('button', { type: 'button', className: 'button', onclick: async event => { event.currentTarget.disabled = true; try { await request(session.path('/previews/' + previewId), { method: 'DELETE' }); closeDialog(dialog); } catch (error) { handleError(error); event.currentTarget.disabled = false; } } }, '撤销预览'), element('button', { type: 'button', className: 'button primary', onclick: () => closeDialog(dialog) }, '关闭'));
      dialog.append(code, link, expires, actions); document.body.append(dialog); openDialog(dialog); dialog.addEventListener('close', () => dialog.remove(), { once: true });
    } catch (error) { if (active(token)) handleError(error); }
    finally { if (active(token)) { busy = false; updateControls(); } }
  }
  async function open(merchant) {
    close(); const token = ++generation; const currentSession = new AdminContentSession(merchant.id, request); session = currentSession; root.hidden = false; busy = true; notify('正在读取内容…'); $('builder-title').textContent = merchant.name + ' · 内容代建'; updateControls();
    for (const sibling of root.parentElement.children) if (sibling !== root) { backgroundState.set(sibling, sibling.inert); sibling.inert = true; }
    $('builder-exit').focus({ preventScroll: true });
    try { const loaded = await currentSession.load(); if (!active(token) || session !== currentSession) return; data = loaded; home = clone(data.home.home); current = 'hero'; dirty = new Set(); layoutDirty = false; busy = false; renderTabs(); renderForm(); renderPreview(); batch = new CatalogBatch($('builder-batch'), session, notify, { onGoStudio: goStudio }); await batch.initialize(); if (!active(token)) return; setMode('home'); notify(''); }
    catch (error) { if (active(token)) handleError(error); }
    finally { if (active(token)) { busy = false; updateControls(); } }
  }
  function close() { generation++; root.hidden = true; batch?.dispose(); batch = null; preview = null; for (const [sibling, previous] of backgroundState) sibling.inert = previous; backgroundState.clear(); for (const id of ['builder-form','builder-phone','builder-batch','builder-module-tabs']) $(id).replaceChildren(); notify(''); }
  async function goStudio() {
    if (busy || batch?.busy) return;
    if ((dirty.size || layoutDirty) && !await confirmDialog('去生图', '尚有未保存的首页修改，确认离开？')) return;
    close(); onGoStudio?.();
  }
  function setMode(value) { mode = value; $('builder-home').hidden = value !== 'home'; $('builder-batch').hidden = value !== 'batch'; $('builder-save').textContent = value === 'home' ? '保存发布' : '保存录款'; root.querySelectorAll('[data-builder-mode]').forEach(button => { if (button.dataset.builderMode === value) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); }); }
  $('builder-exit').onclick = async () => { if (busy || batch?.busy) return; if ((dirty.size || layoutDirty) && !await confirmDialog('退出代建', '尚有未保存的首页修改，确认退出？')) return; close(); onClose?.(); };
  $('builder-go-studio').onclick = goStudio;
  $('builder-reload').onclick = async () => { if (busy || batch?.busy) return; if ((dirty.size || layoutDirty) && !await confirmDialog('重新读取', '将丢弃未保存的首页修改，继续读取？')) return; await open({ id: session.id, name: $('builder-title').textContent.replace(' · 内容代建', '') }); };
  $('builder-save').onclick = () => mode === 'home' ? saveHome() : batch?.save(); $('builder-preview').onclick = previewCode;
  root.querySelectorAll('[data-builder-mode]').forEach(button => button.onclick = () => { if (!busy && !batch?.busy) setMode(button.dataset.builderMode); });
  root.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); if (!busy && !batch?.busy) $('builder-exit').click(); } });
  return { open, close };
}
