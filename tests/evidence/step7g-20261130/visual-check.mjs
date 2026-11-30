// 当前 WCC 节点和 WXSS 的网页映射；合成状态，非微信原生运行截图。
// 仅复用项目已有的全新临时 profile 无头浏览器，不连接用户浏览器或 IDE。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { mountPage, mountComponent, event } from '../../miniprogram/scene-harness.mjs';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const mini = join(project, 'src/miniprogram');
const output = fileURLToPath(new URL('./', import.meta.url));
const context = { window: { __webview_engine_version__: 0.02 }, console };
vm.createContext(context);
vm.runInContext(await readFile(join(project, '.tmp/step7g-20261130/build/wxml.js'), 'utf8'), context);
const require = createRequire(import.meta.url);
const { resolveUiConfig, navigationTabs } = require(join(mini, 'lib/ui-config.js'));
const { makeCompanyView } = require(join(mini, 'pages/enterprise/model.js'));
globalThis.wx = { showShareMenu() {}, hideShareMenu() {}, getWindowInfo: () => ({ windowWidth: 390 }) };
const clone = value => structuredClone(value);
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const rpx = (text, width) => text.replace(/(-?[\d.]+)rpx/g, (_, value) => Number(value) * width / 750 + 'px');
const components = Object.fromEntries(['merchant-catalog', 'merchant-contact', 'merchant-cards', 'merchant-notification', 'media-uploads'].map(key =>
  ['wx-' + key, { key, path: `components/${key}/index.wxml`, instance: mountComponent(`components/${key}/index.js`) }]));

async function stylesheet(filename, seen = new Set()) {
  const absolute = resolve(filename);
  if (seen.has(absolute)) return '';
  seen.add(absolute);
  let css = await readFile(absolute, 'utf8');
  for (const match of [...css.matchAll(/@import\s+['"]([^'"]+)['"];?/g)]) css = css.replace(match[0], await stylesheet(join(dirname(absolute), match[1]), seen));
  return css;
}
const styles = {};
function componentStyles(css, key) {
  const scope = '.mapped-' + key;
  return css.replace(/(^|[{}])\s*([^{}@]+)\{/g, (_, before, selectors) => before + selectors.split(',').map(selector => {
    selector = selector.trim();
    return selector.startsWith(':host') ? selector.replace(':host', scope) : scope + ' ' + selector;
  }).join(',') + '{');
}
for (const page of ['pages/index/index', 'pages/card/index', 'pages/templates/editor', 'pages/catalog/product', 'pages/templates/picker', 'pages/media/crop']) {
  const sheets = await Promise.all(['app.wxss', page + '.wxss'].map(file => stylesheet(join(mini, file))));
  for (const component of Object.values(components)) sheets.push(componentStyles(await stylesheet(join(mini, component.path.replace('.wxml', '.wxss'))), component.key));
  styles[page] = sheets.join('\n')
    .replace(/(^|[\s,}])page(?=[\s,{:.>\[])/g, '$1.mini-page')
    .replace(/(^|[\s,}])text(?=[\s,{:.>\[])/g, '$1span')
    .replace(/(^|[\s,}])image(?=[\s,{:.>\[])/g, '$1img');
}
function html(node, data, width) {
  if (node === undefined || node === null) return '';
  if (typeof node !== 'object') return escape(node);
  if (node.tag === 'virtual') return (node.children || []).map(child => html(child, data, width)).join('');
  const component = components[node.tag];
  if (component) return `<view class="mapped-component mapped-${component.key}">` + context.$gwx(component.path)({ ...data[component.key], ...node.attr }, {}, {}).children.map(child => html(child, data, width)).join('') + '</view>';
  const name = node.tag?.replace(/^wx-/, '') || 'view';
  const tag = name === 'page' ? 'div' : name === 'image' ? 'img' : name === 'text' ? 'span' : name;
  const attrs = { ...node.attr };
  if (name === 'page') attrs.class = 'mini-page';
  let attributes = '';
  if (name === 'input' && attrs.password) attributes += ' type="password"';
  const inline = [];
  if (name === 'swiper') inline.push('--next-margin:' + rpx(attrs.nextMargin || attrs['next-margin'] || '0rpx', width));
  if (name === 'scroll-view') inline.push(attrs['scroll-x'] || attrs.scrollX ? 'overflow-x:auto;overflow-y:hidden' : 'overflow-y:auto;overflow-x:hidden');
  for (let [key, value] of Object.entries(attrs)) {
    if (/^(bind|catch|session|merchant|uiConfig)/i.test(key) || value == null || (value === false && !key.startsWith('aria'))) continue;
    if (key === 'ariaRole') key = 'role'; else key = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    if (key === 'style') { inline.push(rpx(String(value), width)); continue; }
    if (key === 'mode') { if (value === 'aspectFit') inline.push('object-fit:contain'); continue; }
    if (name === 'textarea' && key === 'value') continue;
    if (value === true && ['disabled', 'checked', 'hidden'].includes(key)) attributes += ' ' + key;
    else if (typeof value !== 'object') attributes += ` ${key}="${escape(value)}"`;
  }
  if (inline.length) attributes += ` style="${escape(inline.join(';'))}"`;
  let children = (node.children || []).map(child => html(child, data, width)).join('');
  if (name === 'textarea') children = escape(attrs.value || '');
  return ['img', 'input'].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${children}</${tag}>`;
}
function state(scene, width = 390) {
  const personal = !scene.startsWith('merchant-');
  const uiConfig = resolveUiConfig(personal ? 'personal' : 'merchant', scene.startsWith('long-') ? {
    tabs: { company: '导航文案'.repeat(5), products: '作品导航'.repeat(5), contact: '联系导航'.repeat(5) },
    introModules: { services: '这是很长的模块标题用于检查自然换行' },
    showcase: { showCode: true, codeLabel: '自定义编号标签'.repeat(2), codePlaceholder: '提示'.repeat(50), searchPlaceholder: '搜索提示'.repeat(25) },
  } : undefined);
  if (scene.includes('questionnaire') && !scene.includes('-off-')) uiConfig.contact.questionnaireMode = scene.includes('optional') || scene.startsWith('personal-') ? 'optional' : 'required';
  const questions = [
    { id: 'businessType', title: '来访目的', type: 'select', required: true, options: ['了解资料', '交流沟通'], placeholder: '请选择' },
    { id: 'requirement', title: '留言内容', type: 'textarea', required: true, options: [], placeholder: '请填写留言' },
    { id: 'contact', title: '联系方式', type: 'text', required: false, options: [], placeholder: '选填' },
  ];
  const company = { name: personal ? '合成作品作者' : '合成商贸资料', englishName: 'SAMPLE', slogan: personal ? '设计 · 开发 · 记录' : '设计与样式展示', description: '合成简介，仅用于隔离布局检查。',
    intro: { enabled: true, mediaIds: scene === 'peek-intro' ? ['sample-image', 'second-image'] : ['sample-image'] }, services: { enabled: true, items: [{ id: 'service', title: personal ? '界面设计' : '样式设计', description: '合成内容说明', mediaIds: ['sample-image'] }, { id: 'service-2', title: '图像与排版', description: '合成说明', mediaIds: [] }] },
    series: { enabled: true, items: [{ id: 'series', title: '合成作品', description: '合成作品说明', mediaIds: ['sample-image'] }] },
    cases: { enabled: true, items: [{id: 'case', title: '项目记录', description: '以图片和文字记录过程。', mediaIds: ['sample-image']}] }, qualifications: { enabled: true, items: [{id: 'document', title: '交流方式', description: '补充说明与合作信息。', mediaIds: ['sample-image']}] },
    assets: [{ id: 'sample-image', kind: 'image', src: '/sample.svg' }, { id: 'second-image', kind: 'image', src: '/sample.svg' }], uiConfig };
  const contact = { locked: false, name: '合成联系人', phone: '13800000000', address: '合成联系地址', qrMediaId: '' };
  const product = { id: 'product', name: scene.startsWith('long-') ? '用于检查换行和省略的很长很长的作品名称'.repeat(3) : '合成展示内容', sku: 'SAMPLE-001', description: '以克制的排版呈现作品与细节。\n这里是合成的内容说明，仅用于隔离布局检查。', categoryId: 'category', categoryName: '合成分类', tagNames: ['精选', '设计', '更多标签'], mediaIds: ['sample-image', 'second-image'], cover: '/sample.svg' };
  if (scene === 'long-guest-product-detail') product.sku = 'A'.repeat(80);
  const data = Object.fromEntries(Object.values(components).map(component => [component.key, clone(component.instance.data)]));
  if (scene === 'short-home') company.description = '记录与分享。';
  if (scene === 'long-home') company.description = '保留日常的观察，也记录作品背后的思考。'.repeat(18) + '\n' + 'LongUnbrokenText'.repeat(10);
  if (scene === 'empty-intro') company.description = '';
  if (scene === 'no-media') {
    company.intro.mediaIds = [];
    for (const key of ['services','series','cases','qualifications']) for (const item of company[key].items) item.mediaIds = ['unavailable-image'];
  }
  if (scene === 'title-only') for (const key of ['services','series','cases','qualifications']) for (const item of company[key].items) item.description = '';
  if (scene === 'multi-cards') company.series.items.push({id:'series-2',title:'另一组作品',description:'不同内容保持同一画册排版。',mediaIds:['sample-image']});
  if (scene === 'swiper-service') company.services.items[0].mediaIds = ['sample-image','second-image'];
  if (scene === 'long-captions') {
    company.services.title = '这是一个较长的章节标题用于检查自然换行';
    for (const key of ['services','series','cases','qualifications']) for (const item of company[key].items) {
      item.title = '这是较长的子项名称，需要自然换行。'.repeat(3);
      item.description = '长说明也应保持在卡片底部，避免遮住图片主体。'.repeat(6) + ' LongText'.repeat(8);
    }
  }
  const workspace = mountPage('pages/index/index.js');
  const media = Object.fromEntries(company.assets.map(asset => [asset.id, asset]));
  const companyView = makeCompanyView(company, media);
  if (scene === 'description-only' || scene === 'image-only') {
    // 直接构造共享模板的边界状态；不改变实际业务对条目名称的过滤规则。
    for (const item of [...companyView.services,...companyView.groups.flatMap(group=>group.items)]) {
      item.title = '';
      if (scene === 'image-only') item.description = '';
    }
  }
  workspace.setData({ statusBarHeight: 34, navigationHeight: 44, navigationPadding: 80, workspace: true, company, companyView, companyMedia: media, uiConfig, tabs: navigationTabs(uiConfig, true) });
  let pagePath = 'pages/index/index', page = workspace;
  if (scene.startsWith('cards-')) {
    workspace.setData({selectedTab:'cards'});
    const cards=mountComponent('components/merchant-cards/index.js');
    cards.active=true;
    cards.setData({loading:false,items:[{id:'card-a',name:'日常名片',companyName:company.name,cover:'/sample.svg'},
      {id:'card-b',name:scene==='cards-long-menu'?'一个较长的模板名称用于检查省略和对齐':'作品精选',companyName:company.name,cover:'/sample.svg'}]});
    if(scene.includes('menu'))cards.openSyncMenu(event({id:'card-b'}));
    if(scene==='cards-busy-menu')cards.setData({syncing:'card-b',syncKind:'sent'});
    data['merchant-cards']=cards.data;
  } else if (scene.endsWith('questionnaire-preview')) {
    workspace.setData({selectedTab: 'contact'});
    const component = mountComponent('components/merchant-contact/index.js');
    component.setData({loading: false, company, contact, resolvedUiConfig: uiConfig, questions});
    component.previewQuestions();
    data['merchant-contact'] = component.data;
  } else if (scene.startsWith('crop-')) {
    pagePath = 'pages/media/crop'; page = mountPage(pagePath + '.js');
    const { fitFrame, INTRO_MEDIA_RATIO } = require(join(mini, 'lib/image-crop.js'));
    const frameWidth = Math.max(200, width - 48);
    const frame = fitFrame(1200, 1800, frameWidth, frameWidth / INTRO_MEDIA_RATIO);
    page.setData({ statusBarHeight: 34, navigationHeight: 44, title: '调整展示区域', src: '/portrait.svg', frame, ready: true });
  } else if (scene.startsWith('picker-')) {
    pagePath = 'pages/templates/picker'; page = mountPage(pagePath + '.js');
    page.selected = new Set(['product', 'p2']);
    page.setData({ statusBarHeight: 34, navigationHeight: 44, navigationPadding: 80, uiConfig, category: {id: '', name: '未分类', total: 2}, loading: false,
      matches: ['product', 'p2'], items: [{...product, selected: true}, {...product, id: 'p2', name: '另一个合成作品', selected: true}], total: 2 });
    page.updateCounts(scene === 'picker-limited' ? 1 : null);
    if (scene === 'picker-dialog') page.openLimit();
  } else if (scene === 'login' || scene.startsWith('activation')) {
    workspace.setData({ workspace: false, inviteOpen: scene !== 'login', inviteError: scene === 'activation-error' ? '请输入开通码。' : '' });
  } else if (scene.includes('product-') && !scene.includes('guest-')) {
    pagePath = 'pages/catalog/product'; page = mountPage(pagePath + '.js');
    page.active = true; page.mediaById = media;
    page.setData({ statusBarHeight: 34, navigationHeight: 44, navigationPadding: 80, uiConfig, loading: false,
      categories: [{ id: '', name: '未分类' }, { id: 'category', name: '设计作品' }],
      tags: product.tagNames.map((name, i) => ({id: 'tag-' + i, name})),
      draft: { ...page.data.draft, name: product.name, description: product.description, categoryId: 'category', tagIds: ['tag-0','tag-1','tag-2'], sku: product.sku, mediaIds: product.mediaIds } });
    page.updateDraft(page.data.draft); page.switchMode(scene.includes('detail') ? 'view' : 'edit');
    if (scene.includes('category')) page.openCategorySheet();
    if (scene === 'product-category-add' || scene === 'product-category-error') {
      page.addCategory(); page.inputCategoryName(event({}, scene === 'product-category-error' ? '设计作品' : '网站设计'));
      if (scene === 'product-category-error') page.createCategory();
    }
  } else if (scene.startsWith('notification-')) {
    workspace.setData({ selectedTab: 'contact', contactEditing: true, contactTitle: '留言通知' });
    Object.assign(data['merchant-contact'], { loading: false, mode: 'notification' });
    Object.assign(data['merchant-notification'], { config: { mode: 'simulated', status: 'unconfigured' }, stage: 'unbound', statusLabel: '未绑定', canBind: true,
      bindingOpen: scene !== 'notification-idle', bindingHelpOpen: scene === 'notification-help', hasAddress: scene === 'notification-help', webhookUrl: scene === 'notification-help' ? 'synthetic' : '' });
  } else if (scene.endsWith('-catalog') && !scene.includes('guest-')) {
    workspace.data.selectedTab = 'products';
    Object.assign(data['merchant-catalog'], { uiConfig, resolvedUiConfig: uiConfig, listState: 'ready', taxonomyLoading: false, products: [product, {...product,id:'p2',name:'另一个合成作品',sku:'',tagNames:['简约'],cover:'/sample.svg'}], categories: [{ id: 'category', name: '合成分类' }], total: 2 });
  } else if (scene.endsWith('-contact') && !scene.startsWith('guest-')) {
    workspace.data.selectedTab = 'contact';
    Object.assign(data['merchant-contact'], { loading: false, uiConfig, resolvedUiConfig: uiConfig, company, contact });
  } else if (scene.endsWith('-editor') || scene === 'personal-editor') {
    workspace.editCompany();
    if (scene !== 'personal-editor') workspace.enterCompanyModule(event({ key: scene.replace('-editor', '') }));
  } else if (scene.endsWith('template')) {
    pagePath = 'pages/templates/editor'; page = mountPage(pagePath + '.js');
    page.company = company; page.categories = [{ id: 'category', name: '合成分类', total: 1 }]; page.assets = { 'sample-image': '/sample.svg' }; page.expanded = new Set(scene === 'collapsed-template' ? [] : ['services', 'series']);
    page.setData({ uiConfig, loading: false, statusBarHeight: 34, navigationHeight: 44, navigationPadding: 80 });
    page.renderDraft({ name: '合成名片模板', sections: { intro: { selected: true }, services: { itemIds: ['service', 'service-2'], limit: scene === 'limited-template' ? 1 : null }, series: { itemIds: ['series'], limit: null } }, categories: [] }, false);
  } else if (scene.startsWith('preview') || scene.includes('guest-')) {
    pagePath = 'pages/card/index'; page = mountPage(pagePath + '.js');
    page.setData({ mode: scene.startsWith('preview') ? 'preview' : 'guest', statusBarHeight: 34, navigationHeight: 44, navigationPadding: 80, canShare: scene.startsWith('preview') });
    page.applyProjection({ company, products: [product], assets: company.assets, contact, uiConfig, revision: 'synthetic', productCount: 1, previewName: '合成名片预览' });
    if (scene.endsWith('-catalog')) page.setData({ selectedTab: 'products', products: [{...product, cover: '/sample.svg'}, {...product,id:'p2',name:'另一个合成作品',sku:'',tagNames:['简约'],cover:'/sample.svg'}], filterCount: 2 });
    if (scene.endsWith('-catalog')) page.setData({likes: {p2: true}});
    if (scene.includes('product-detail')) page.setData({ detail: product, detailKind: 'product', detailTitle: product.name, photos: company.assets, activePhoto: 0 });
    if (scene.endsWith('questionnaire')) page.setData({selectedTab: 'contact', questions, questionnaireOpen: true, contactLoading: false, contactError: '', answers: {businessType: '交流沟通'}});
    if (scene === 'guest-contact') { page.data.selectedTab = 'contact'; page.applyContactResult({ revision: 'synthetic', questions: [], contact }); }
  }
  return { data: { ...data, root: page.data }, pagePath, uiConfig };
}
const scenes = ['merchant-home','personal-home','guest-home','preview-home','short-home','long-home','empty-intro','no-media','title-only','description-only','image-only','long-captions','multi-cards','swiper-service','cards-list','cards-menu','cards-long-menu','cards-busy-menu',
  'merchant-guest-catalog','guest-catalog','merchant-product-detail','product-detail','merchant-guest-product-detail','guest-product-detail','preview-guest-product-detail','long-guest-product-detail',
  'merchant-guest-questionnaire','guest-optional-questionnaire','guest-off-questionnaire','merchant-questionnaire-preview','personal-questionnaire-preview'];
const homeScenes = new Set(scenes.slice(0,14));
let browser, tab;
const results = [];
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
    if (url.pathname === '/portrait.svg') { response.setHeader('Content-Type', 'image/svg+xml'); return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1800"><rect width="1200" height="1800" fill="#dededc"/><rect x="220" y="140" width="760" height="1520" rx="90" fill="#b9bab6"/><path d="M220 1100L600 680L980 1100V1660H220Z" fill="#a5a6a2"/></svg>'); }
    if (url.pathname === '/sample.svg') { response.setHeader('Content-Type', 'image/svg+xml'); return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600"><rect width="1000" height="600" fill="#e5e5e3"/><path d="M0 500L280 170L500 380L760 100L1000 360V600H0Z" fill="#bcbdb9"/></svg>'); }
    if (url.pathname.startsWith('/scene/')) {
      const name = url.pathname.slice(7), width = Number(url.searchParams.get('width') || 390);
      const { data, pagePath } = state(name, width);
      const tree = context.$gwx(pagePath + '.wxml')(data.root, {}, {});
      response.setHeader('Content-Type', 'text/html;charset=utf-8');
      return response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>网页映射 · 非微信原生</title><style>html,body{margin:0;height:100%}view,scroll-view,root-portal{display:block}scroll-view{scrollbar-width:none}scroll-view::-webkit-scrollbar{display:none}img{display:inline-block;object-fit:cover}button,input,textarea{font:inherit}input,textarea{padding:0;border:0;outline:0;background:transparent}swiper{display:block;overflow:hidden}swiper-item{display:block;width:calc(100% - var(--next-margin,0px));height:100%}swiper-item:not(:first-child){display:none}${rpx(styles[pagePath], width)}</style><body class="mini-page">${html(tree, data, width)}<div style="position:fixed;right:4px;top:4px;font:10px sans-serif;color:#777;pointer-events:none">网页映射 · 非微信原生</div></body></html>`);
    }
    const filename = resolve(mini, '.' + url.pathname);
    if (!filename.startsWith(resolve(mini) + sep)) { response.writeHead(403); return response.end(); }
    response.setHeader('Content-Type', 'image/png'); response.end(await readFile(filename));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
try {
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
  browser = await launchHeadlessBrowser({ width: 390, height: 844 });
  tab = await browser.newPage();
  for (const width of [320, 390, 430]) for (const scene of scenes) {
    await tab.setViewport(width, 844);
    await tab.navigate(`http://127.0.0.1:${server.address().port}/scene/${scene}?width=${width}`);
    await tab.waitFor('Array.from(document.images).every(image => image.complete)');
    if (scene.includes('product-detail')) await tab.evaluate(() => {
      const info = document.querySelector('.showcase-detail-info'), scroll = document.querySelector('.content');
      scroll.scrollTop += info.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 18;
    });
    const observation = await tab.evaluate(() => ({ text: document.body.innerText,
      font: getComputedStyle(document.querySelector('.topbar-title') || document.querySelector('.crop-header')).fontFamily,
      overflow: document.documentElement.scrollWidth > innerWidth,
      missingImages: Array.from(document.images).filter(image => !image.naturalWidth).map(image => image.getAttribute('src')),
      tabs: Array.from(document.querySelectorAll('.tab-label')).map(element => ({ text: element.textContent, right: element.getBoundingClientRect().right, left: element.getBoundingClientRect().left, width: element.getBoundingClientRect().width })),
      skuVisible: document.body.innerText.includes('SAMPLE-001'),
      ratios: Array.from(document.querySelectorAll('.intro-frame,.company-gallery,.editor-media-tile,.crop-viewport')).map(element => {
        const rect = element.getBoundingClientRect(); return { selector: element.className, width: rect.width, height: rect.height, ratio: rect.width / rect.height };
      }).filter(item => item.width && item.height),
      footer: document.querySelector('.notification-footer')?.getBoundingClientRect().toJSON(),
      bindingInput: document.querySelector('#notification-group')?.getBoundingClientRect().toJSON(),
      templateFooter: document.querySelector('.editor-footer') ? {
        columns: getComputedStyle(document.querySelector('.editor-footer')).gridTemplateColumns.split(' ').length,
        lastButtonRight: document.querySelector('#template-save').getBoundingClientRect().right,
      } : null,
      cardTagCounts: Array.from(document.querySelectorAll('.showcase-card-tags')).map(element => element.children.length),
      cardTitleWeights: Array.from(document.querySelectorAll('.showcase-card-title')).map(element => getComputedStyle(element).fontWeight),
      editBadges: document.querySelectorAll('.catalog-edit-overlay').length,
      detailTitle: document.querySelector('.showcase-detail-title')?.textContent,
      detailPills: Array.from(document.querySelectorAll('.showcase-attribute')).map(element => element.textContent),
      descriptionPresent: !!document.querySelector('.showcase-description'),
      categoryHeader: document.querySelector('.category-heading') ? {
        left: document.querySelector('.category-heading').getBoundingClientRect().left,
        right: document.querySelector('#product-add-category')?.getBoundingClientRect().right,
        list: document.querySelector('.category-options').getBoundingClientRect().toJSON(),
      } : null,
      picker: document.querySelector('.picker-filters') ? {
        centers: Array.from(document.querySelector('.picker-filters').children).map(element => { const rect = element.getBoundingClientRect(); return rect.top + rect.height / 2; }),
        limitBorder: getComputedStyle(document.querySelector('#picker-limit')).borderWidth,
        limitBackground: getComputedStyle(document.querySelector('#picker-limit')).backgroundColor,
        photoCount: document.querySelectorAll('.picker-photo img').length,
      } : null,
      introChoices: document.querySelector('.module-options') ? {
        images: document.querySelectorAll('.module-options img').length,
        underlines: Array.from(document.querySelectorAll('.module-text-action')).map(element => getComputedStyle(element).textDecorationLine),
        dropdowns: document.querySelectorAll('.module-options .range-arrow').length,
      } : null,
      chapters: Array.from(document.querySelectorAll('.section-heading')).map(element => {
        const title=element.querySelector('.section-title'), style=getComputedStyle(title), section=element.closest('.company-section');
        return {align:style.textAlign,weight:style.fontWeight,size:parseFloat(style.fontSize)*750/innerWidth,tracking:parseFloat(style.letterSpacing)*750/innerWidth,
          topMargin:parseFloat(getComputedStyle(section).marginTop)*750/innerWidth,
          rules:Array.from(element.querySelectorAll('.section-rule')).map(rule=>({width:rule.getBoundingClientRect().width*750/innerWidth,height:rule.getBoundingClientRect().height*750/innerWidth}))};
      }),
      quote: document.querySelector('.company-description') ? (()=>{const element=document.querySelector('.company-description'),style=getComputedStyle(element);return {background:style.backgroundColor,leftRule:parseFloat(style.borderLeftWidth)*750/innerWidth,radius:parseFloat(style.borderRadius)*750/innerWidth,lineHeight:parseFloat(style.lineHeight)/parseFloat(style.fontSize)};})() : null,
      albumCards: Array.from(document.querySelectorAll('.service-cover,.case-card')).map(card=>{
        const gallery=card.querySelector('.company-gallery'),copy=card.querySelector('.company-card-copy'),image=gallery?.getBoundingClientRect();
        return {background:getComputedStyle(card).backgroundColor,radius:parseFloat(getComputedStyle(card).borderRadius)*750/innerWidth,
          copy:!!copy,hasTitle:!!card.querySelector('.company-item-title'),hasDescription:!!card.querySelector('.company-item-description'),
          captionBelowImage:!copy||!image?.height||copy.getBoundingClientRect().top>=image.bottom-1,
          shadow:getComputedStyle(card).boxShadow,
          small:card.classList.contains('case-card')&&!card.classList.contains('single'),
          padding:copy?[parseFloat(getComputedStyle(copy).paddingTop)*750/innerWidth,parseFloat(getComputedStyle(copy).paddingLeft)*750/innerWidth]:null,
          lineHeight:card.querySelector('.company-item-description')?parseFloat(getComputedStyle(card.querySelector('.company-item-description')).lineHeight)/parseFloat(getComputedStyle(card.querySelector('.company-item-description')).fontSize):null,
        };
      }),
      paper:getComputedStyle(document.querySelector('.content')).backgroundColor,
      templateButtons:Array.from(document.querySelectorAll('.template-card .template-footer')).map(footer=>({count:footer.children.length,labels:Array.from(footer.children).map(item=>item.textContent.trim()),columns:getComputedStyle(footer).gridTemplateColumns.split(' ').length})),
      menu:document.querySelector('.sync-menu-sheet')?{redundantHeading:!!document.querySelector('.sync-menu-title,.sync-menu-context'),
        actions:Array.from(document.querySelectorAll('.sync-menu-option')).map(item=>({title:item.querySelector('.sync-option-title').textContent,description:item.querySelector('.sync-option-description').textContent})),
        cards:Array.from(document.querySelectorAll('.sync-menu-option')).map(item=>({background:getComputedStyle(item).backgroundColor,radius:parseFloat(getComputedStyle(item).borderRadius)*750/innerWidth})),
        cardGap:parseFloat(getComputedStyle(document.querySelector('.sync-menu-options')).gap)*750/innerWidth,
        cancelGap:(document.querySelector('#template-sync-menu-cancel').getBoundingClientRect().top-document.querySelector('.sync-menu-options').getBoundingClientRect().bottom)*750/innerWidth,
        bottom:document.querySelector('.sync-menu-sheet').getBoundingClientRect().bottom,
        cancel:!!document.querySelector('#template-sync-menu-cancel')}:null,
      hearts:Array.from(document.querySelectorAll('.guest-like')).map(item=>({
        liked:item.classList.contains('is-liked'),pressed:item.getAttribute('aria-pressed'),
        size:item.getBoundingClientRect().width*750/innerWidth,background:getComputedStyle(item).backgroundColor,
        iconSize:item.querySelector('img').getBoundingClientRect().width*750/innerWidth,filter:getComputedStyle(item.querySelector('img')).filter,
      })),
      pills:Array.from(document.querySelectorAll('.showcase-attribute')).map(item=>({
        code:item.classList.contains('showcase-code'),text:item.textContent,display:getComputedStyle(item).display,
        width:item.getBoundingClientRect().width,height:item.getBoundingClientRect().height,
        font:getComputedStyle(item).fontSize,containerWidth:item.parentElement.getBoundingClientRect().width,
        textWidth:item.querySelector('span')?.getBoundingClientRect().width,copyWidth:item.querySelector('button')?.getBoundingClientRect().width,
      })),
      duplicateProductPhotos:document.querySelectorAll('.guest-product-extras,.guest-product-extra,.preview-detail-photo').length,
      topGallery:document.querySelectorAll('.guest-product-slide,.gallery-photo').length,
      topThumbnails:document.querySelectorAll('.guest-product-thumb,.thumbnail').length,
      questionnaire:(()=>{
        const header=document.querySelector('.guest-questionnaire-header,.question-preview-header'); if(!header)return null;
        const group=header.querySelector('.guest-questionnaire-heading,.question-preview-title-group'),body=document.querySelector('.guest-questionnaire-body,.question-preview-content'),first=body?.firstElementChild;
        return {title:group.querySelector('.heading').textContent,subtitle:group.querySelector('.guest-questionnaire-intro,.question-preview-intro').textContent,
          gap:parseFloat(getComputedStyle(group).gap)*750/innerWidth,padding:parseFloat(getComputedStyle(header).paddingBottom)*750/innerWidth,
          border:getComputedStyle(header).borderBottomColor,bodyGap:first?(first.getBoundingClientRect().top-header.getBoundingClientRect().bottom)*750/innerWidth:null,
          originalField:!!Array.from(body.querySelectorAll('.guest-question-label,.label')).find(item=>item.textContent.includes('留言内容'))};
      })(),
    }));
    assert.equal(observation.overflow, false, `${scene}/${width} horizontal overflow`);
    assert.match(observation.font, /PingFang SC/, `${scene}/${width} current font tokens`);
    assert.deepEqual(observation.missingImages, [], `${scene}/${width} missing images`);
    assert.ok(!observation.text.includes('undefined'), `${scene}/${width} undefined label`);
    assert.ok(observation.tabs.every(item => item.left >= 0 && item.right <= width + 1), `${scene}/${width} tab out of bounds`);
    if (scene.endsWith('-catalog')) assert.equal(observation.skuVisible, scene.startsWith('merchant-') || scene.startsWith('long-'));
    if ((scene.includes('guest-') && !scene.includes('product-detail')) || (scene.startsWith('preview') && !scene.includes('product-detail'))) assert.equal(observation.tabs.length, 3);
    else if (scene.endsWith('intro')) assert.equal(observation.tabs.length, 4);
    for (const ratio of observation.ratios) assert.ok(Math.abs(ratio.ratio - 3 / 2) < .02, `${scene}/${width} image ratio ${JSON.stringify(ratio)}`);
    if(homeScenes.has(scene)){
    assert.equal(observation.paper,'rgb(247, 247, 245)');
    assert.ok(observation.chapters.length > 0);
    for(const chapter of observation.chapters){
      assert.equal(chapter.align,'center'); assert.equal(chapter.weight,'600'); assert.ok(Math.abs(chapter.size-32)<.2); assert.ok(Math.abs(chapter.tracking-4)<.2);
      assert.ok(Math.abs(chapter.topMargin-52)<.2); assert.equal(chapter.rules.length,2);
      assert.ok(chapter.rules.every(rule=>Math.abs(rule.width-28)<.2&&Math.abs(rule.height-1)<.2));
    }
    if(scene==='empty-intro')assert.equal(observation.quote,null);
    else {assert.equal(observation.quote.background,'rgb(255, 255, 255)');assert.ok(observation.quote.leftRule<=750/width);assert.ok(Math.abs(observation.quote.radius-16)<.2);assert.ok(Math.abs(observation.quote.lineHeight-1.65)<.01);}
    assert.ok(observation.albumCards.every(card=>card.background==='rgb(255, 255, 255)'&&card.shadow!=='none'&&Math.abs(card.radius-16)<.2&&card.captionBelowImage));
    for(const card of observation.albumCards){
      if(card.padding){assert.ok(Math.abs(card.padding[0]-(card.small?14:16))<.2);assert.ok(Math.abs(card.padding[1]-(card.small?18:20))<.2);}
      if(card.lineHeight!==null)assert.ok(Math.abs(card.lineHeight-1.5)<.01);
    }
    if(scene==='image-only')assert.ok(observation.albumCards.every(card=>!card.copy));
    if(scene==='description-only')assert.ok(observation.albumCards.every(card=>!card.hasTitle));
    if(scene==='title-only')assert.ok(observation.albumCards.every(card=>!card.hasDescription));
    } else if(scene.startsWith('cards-')) {
      assert.notEqual(observation.paper,'rgb(247, 247, 245)');
      assert.equal(observation.templateButtons.length,2);
      assert.ok(observation.templateButtons.every(item=>item.count===2&&item.columns===2&&item.labels[0].endsWith('转发')&&item.labels[1]==='更新同步'));
      if(scene.includes('menu')){
        assert.equal(observation.menu.actions.length,2);
        assert.deepEqual(observation.menu.actions.map(item=>item.title),['更新已发名片','仅更新当前模板']);
        assert.equal(observation.menu.redundantHeading,false);
        assert.ok(observation.menu.cards.every(item=>item.background==='rgb(247, 247, 245)'&&Math.abs(item.radius-16)<.2));
        assert.ok(Math.abs(observation.menu.cardGap-16)<.2);
        assert.ok(Math.abs(observation.menu.cancelGap-24)<.2);
        assert.ok(Math.abs(observation.menu.bottom-844)<1);assert.equal(observation.menu.cancel,true);
      } else assert.equal(observation.menu,null);
    }
    assert.ok(observation.cardTagCounts.every(count => count <= 2));
    assert.ok(observation.cardTitleWeights.every(weight => weight === '500'));
    if (scene.includes('guest-')) assert.equal(observation.editBadges, 0);
    if (scene.endsWith('-catalog') && !scene.includes('guest-')) assert.equal(observation.editBadges, 2);
    for(const heart of observation.hearts){assert.ok(Math.abs(heart.size-52)<.2);assert.ok(Math.abs(heart.iconSize-28)<.2);assert.equal(heart.background,'rgba(0, 0, 0, 0.24)');assert.equal(heart.pressed,String(heart.liked));}
    if(observation.hearts.length){assert.equal(observation.hearts.length,2);assert.notEqual(observation.hearts[0].filter,observation.hearts[1].filter);}
    if (scene.includes('product-detail')) {
      assert.ok(observation.detailTitle); assert.equal(observation.descriptionPresent, true);
      assert.equal(observation.duplicateProductPhotos,0);assert.equal(observation.topGallery,2);assert.equal(observation.topThumbnails,2);
      if(!scene.startsWith('long-'))assert.ok(Math.max(...observation.pills.map(p=>p.height))-Math.min(...observation.pills.map(p=>p.height))<1,'pill heights aligned');
      for(const pill of observation.pills){assert.ok(pill.width<=pill.containerWidth+1);if(pill.code){assert.ok(['flex','inline-flex'].includes(pill.display));if(pill.copyWidth&& !scene.startsWith('long-'))assert.ok(pill.width-pill.textWidth-pill.copyWidth<30,'code pill has no unexplained stretch');}}
    }
    if(scene.endsWith('questionnaire')&&!scene.includes('-off-')||scene.endsWith('questionnaire-preview')){
      const header=observation.questionnaire;assert.ok(header);assert.equal(header.title,'联系信息');assert.equal(header.originalField,true);
      assert.ok(Math.abs(header.gap-8)<.2);assert.ok(Math.abs(header.padding-24)<.2);assert.equal(header.border,'rgb(240, 239, 234)');assert.ok(Math.abs(header.bodyGap-24)<.2);
      assert.equal(header.subtitle,scene.includes('optional')||scene.startsWith('personal-')?'可选择留言沟通':'填写后查看联系方式');
    }
    if(scene==='guest-off-questionnaire')assert.equal(observation.questionnaire,null);
    if (observation.categoryHeader?.right) {
      assert.ok(Math.abs(observation.categoryHeader.left - observation.categoryHeader.list.left) < 1);
      assert.ok(Math.abs(observation.categoryHeader.right - observation.categoryHeader.list.right) < 1);
    }
    if (observation.picker) {
      assert.ok(Math.max(...observation.picker.centers) - Math.min(...observation.picker.centers) < 1);
      assert.equal(observation.picker.limitBorder, '0px');
      assert.equal(observation.picker.limitBackground, 'rgb(244, 243, 239)');
      assert.ok(observation.picker.photoCount > 0);
    }
    if (observation.introChoices) {
      assert.equal(observation.introChoices.images, 0);
      assert.equal(observation.introChoices.dropdowns, 0);
      assert.ok(observation.introChoices.underlines.every(value => value === 'none'));
    }
    if (scene === 'product-edit') assert.equal(observation.text.split('新增内容').length - 1, 1);
    if (scene.startsWith('activation')) {
      assert.ok(observation.text.includes('绑定开通码'));
      assert.ok(!observation.text.includes('账号尚未开通'));
    }
    if (scene.startsWith('notification-')) assert.ok(!observation.text.includes('取消'));
    if (observation.footer) assert.ok(Math.abs(observation.footer.bottom - 844) < 1);
    if (scene.endsWith('template')) {
      assert.equal(observation.templateFooter.columns, 2);
      assert.ok(observation.templateFooter.lastButtonRight > width - 24);
      assert.ok(!observation.text.includes('项目经历'));
      assert.ok(!observation.text.includes('合作流程'));
    }
    const screenshot = `${scene}-${width}-web-map.png`;
    await tab.screenshot(join(output, screenshot));
    let sectionScreenshot=null;
    if(homeScenes.has(scene)){
      await tab.evaluate(()=>{const section=document.querySelector('#company-services'),scroll=document.querySelector('.content');scroll.scrollTop+=section.getBoundingClientRect().top-scroll.getBoundingClientRect().top-14;});
      sectionScreenshot=`${scene}-${width}-modules-web-map.png`;
      await tab.screenshot(join(output,sectionScreenshot));
    }
    results.push({ scene, width, screenshot, sectionScreenshot, ...observation });
  }
  assert.deepEqual(tab.exceptions, []);
} finally {
  await browser?.close();
  await new Promise(yes => server.close(yes));
  delete globalThis.wx; delete globalThis.Page; delete globalThis.Component;
  await writeFile(join(output, 'visual-results.json'), JSON.stringify({ method: 'Current official WCC nodes and current WXSS, synthetic state, new temporary headless Chromium profile; NOT native WeChat', scenes: results, runtimeExceptions: tab?.exceptions || [], browserClosed: true, serverClosed: true }, null, 2));
}
console.log({ scenarios: results.length, mappedScreenshots: results.length + results.filter(result=>result.sectionScreenshot).length, horizontalOverflow: results.filter(result => result.overflow).length, runtimeExceptions: tab.exceptions.length });
