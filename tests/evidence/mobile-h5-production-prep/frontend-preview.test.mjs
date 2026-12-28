import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readPreviewProducts, previewHomeModules, attachHorizontalDrag } from '../../../src/mobile-web/visitor-preview.js';
import { createVisitorView } from '../../../src/visitor-web/visitor-view.js';

const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
const readProject = path => readFile(projectRoot + path, 'utf8');

test('预览跨页读取全部上架款式，与工作台筛选独立',async()=>{
  const paths=[];
  const result=await readPreviewProducts(async path=>{paths.push(path);const page=Number(new URL(path,'http://local').searchParams.get('page'));return {total:205,items:Array.from({length:page<3?100:5},(_,i)=>({id:String((page-1)*100+i)}))};});
  assert.equal(result.length,205);assert.equal(paths.length,3);assert.ok(paths.every(path=>path.includes('archived=0')&&path.includes('limit=100')));
});
test('不静默交付空页/重复页导致的部分列表',async()=>{
  await assert.rejects(readPreviewProducts(async()=>({total:2,items:[]})),/变化/);
  await assert.rejects(readPreviewProducts(async()=>({total:2,items:[{id:'same'}]})),/变化/);
});
test('预览遵循保存顺序、其他模块隐藏、历史门面false强制显示且不修改输入',()=>{
  const value={home:{moduleOrder:['cooperation','hero','business'],modules:{hero:{enabled:false},business:{enabled:false},cooperation:{enabled:true}}}};
  const modules=previewHomeModules(value);assert.deepEqual(modules.slice(0,3).map(x=>x.key),['cooperation','hero','business']);assert.equal(modules[1].enabled,true);assert.equal(modules[2].enabled,false);assert.equal(value.home.modules.hero.enabled,false);
});

test('预览A迟到不能覆盖后打开的B，且切换账号后不落旧资料',async()=>{
  const {VisitorPreview}=await import('../../../src/mobile-web/visitor-preview.js');
  let identity={id:'A'},resolveA,resolveC;
  const pendingA=new Promise(r=>{resolveA=r;}),pendingC=new Promise(r=>{resolveC=r;});let count=0;
  const oldDocument=globalThis.document;
  globalThis.document={activeElement:null,body:{style:{}},documentElement:{style:{}}};
  const fake={sequence:0,app:{},opened:false,root:{querySelector:()=>null},getIdentity:()=>identity,render(){this.renders=(this.renders||0)+1;},close(){this.sequence++;this.opened=false;},api:{request:()=>++count===1?pendingA:count===2?Promise.resolve({home:{name:'B'}}):pendingC}};
  try{
    const a=VisitorPreview.prototype.open.call(fake,'home');
    await VisitorPreview.prototype.open.call(fake,'home');
    resolveA({home:{name:'A'}});await a;assert.equal(fake.data.home.home.name,'B');
    const c=VisitorPreview.prototype.open.call(fake,'home');identity={id:'C'};resolveC({home:{name:'OLD'}});await c;assert.equal(fake.data,null);
  }finally{globalThis.document=oldDocument;}
});

test('访客预览门面不渲染商家简介，保留品牌名/英文名/定位且其他模块描述正常',async()=>{
  const {VisitorPreview}=await import('../../../src/mobile-web/visitor-preview.js');
  const fake=Object.create(VisitorPreview.prototype);
  fake.data={home:{assets:[],home:{moduleOrder:['hero','business','categories','featured','factory','cooperation'],modules:{
    hero:{enabled:true,name:'晨间合成品牌',englishName:'MORNING BRAND',slogan:'独立女装 · 极简日常',description:'幽灵商家简介文本',mediaIds:[]},
    business:{enabled:true,items:[{title:'女装设计',icon:'scissors'}]},
    categories:{enabled:true,items:[{title:'上衣',description:'品类条目说明',mediaIds:[]}]},
    featured:{enabled:true,items:[{title:'挺括白衬衫',description:'主打条目说明',mediaIds:[]}]},
    factory:{enabled:true,title:'自有工厂',description:'工厂模块说明',mediaIds:[]},
    cooperation:{enabled:true,items:[{title:'起订量',description:'合作条目说明'}]},
  }}}};
  const html=VisitorPreview.prototype.home.call(fake);
  assert.ok(!html.includes('幽灵商家简介文本'),'hero description must not be rendered');
  assert.ok(!html.includes('vp-hero-description'),'hero description class must not be rendered');
  assert.ok(!html.includes('intro'),'no hero intro block is rendered');
  assert.match(html,/data-vp-module="hero"/);
  assert.ok(html.includes('晨间合成品牌'),'brand name kept');
  assert.ok(html.includes('MORNING BRAND'),'english name kept');
  assert.ok(html.includes('独立女装 · 极简日常'),'slogan kept');
  for(const text of ['品类条目说明','主打条目说明','工厂模块说明','合作条目说明'])assert.ok(html.includes(text),'other module description stays: '+text);
});

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function cssBlock(css, selector) {
  const match = new RegExp(escapeRegExp(selector) + '\\s*\\{([^}]*)\\}').exec(css);
  assert.ok(match, 'missing CSS rule: ' + selector);
  return match[1];
}
function assertHorizontalTrackStyles(css, selector) {
  const body = cssBlock(css, selector);
  for (const pattern of [
    /overflow-x\s*:\s*auto/, /overflow-y\s*:\s*hidden/, /-webkit-overflow-scrolling\s*:\s*touch/,
    /touch-action\s*:\s*pan-x pan-y/, /overscroll-behavior-x\s*:\s*contain/,
    /scrollbar-width\s*:\s*none/, /-ms-overflow-style\s*:\s*none/, /max-width\s*:\s*100%/,
  ]) assert.match(body, pattern, selector + ' missing ' + pattern);
  assert.ok(css.includes(selector + '::-webkit-scrollbar'), selector + ' must hide webkit scrollbar');
}

test('访客预览主打款式使用静态封面，不嵌套横向画廊遮挡外层触摸滑动',async()=>{
  const {VisitorPreview}=await import('../../../src/mobile-web/visitor-preview.js');
  const fake=Object.create(VisitorPreview.prototype);
  fake.data={home:{assets:[],home:{moduleOrder:['featured'],modules:{featured:{enabled:true,items:[{title:'款一',description:'说明',mediaIds:['f1','f2']},{title:'款二',description:'',mediaIds:[]}]}}}}};
  const html=VisitorPreview.prototype.home.call(fake);
  const start=html.indexOf('vp-featured"');
  const featured=start<0?'':html.slice(start,html.indexOf('</section>',start));
  assert.ok(featured.includes('class="vp-featured-item"'));
  assert.ok(featured.includes('class="vp-slide"'),'featured item renders direct cover slide');
  assert.ok(!featured.includes('vp-gallery'),'featured item must not nest a horizontal gallery');
  assert.equal((featured.match(/class="vp-media-empty"/g)||[]).length,1,'missing media renders empty placeholder');
});

test('访客预览与 /c 横向轨道具备触摸/隐藏滚动条/拖拽态样式', async () => {
  const previewCss = await readProject('src/mobile-web/visitor-preview.css');
  const visitorCss = await readProject('src/visitor-web/visitor.css');
  for (const selector of ['.vp-featured-strip', '.vp-category-strip', '.vp-gallery', '.vp-filters']) assertHorizontalTrackStyles(previewCss, selector);
  for (const selector of ['.category-strip', '.featured-strip', '.tag-tabs', '.gallery']) assertHorizontalTrackStyles(visitorCss, selector);
  for (const selector of ['.vp-featured-item', '.vp-category-card', '.vp-slide', '.vp-filters button']) {
    const body = cssBlock(previewCss, selector);
    assert.match(body, /flex-shrink\s*:\s*0/, selector + ' flex-shrink');
    assert.match(body, /min-width\s*:\s*0/, selector + ' min-width');
  }
  for (const selector of ['.featured-card', '.category-card', '.tag-tab', '.gallery-slide']) {
    const body = cssBlock(visitorCss, selector);
    assert.match(body, /flex-shrink\s*:\s*0/, selector + ' flex-shrink');
    assert.match(body, /min-width\s*:\s*0/, selector + ' min-width');
  }
  const previewDragging = /\.vp-featured-strip\.is-dragging[^{]*\{([^}]*)\}/.exec(previewCss);
  assert.ok(previewDragging, 'preview dragging state rule exists');
  assert.match(previewDragging[1], /cursor\s*:\s*grabbing/);
  assert.match(previewDragging[1], /user-select\s*:\s*none/);
  assert.match(previewDragging[1], /scroll-snap-type\s*:\s*none/);
  const visitorDragging = /\.category-strip\.is-dragging[\s\S]*?\{([^}]*)\}/.exec(visitorCss);
  assert.ok(visitorDragging, '/c dragging state rule exists');
  assert.match(visitorDragging[1], /cursor\s*:\s*grabbing/);
  assert.match(visitorDragging[1], /user-select\s*:\s*none/);
  assert.match(visitorDragging[1], /scroll-snap-type\s*:\s*none/);
  assert.match(cssBlock(visitorCss, '.poster-image'), /aspect-ratio\s*:\s*5 \/ 8/);
  assert.match(cssBlock(visitorCss, '.product-photo'), /aspect-ratio\s*:\s*3 \/ 4/);
});

test('访客预览图片补齐 async/首屏 eager/high/首屏外 lazy', async () => {
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const fake = Object.create(VisitorPreview.prototype);
  fake.column = 'new';
  const imgTags = html => html.match(/<img\b[^>]*>/g) || [];
  const mediaHtml = VisitorPreview.prototype.media.call(fake, ['m1', 'm2'], [], { name: '主打' });
  for (const tag of imgTags(mediaHtml)) assert.match(tag, /decoding="async"/);
  const slides = imgTags(mediaHtml).filter(tag => tag.includes('vp-slide'));
  assert.equal(slides.length, 2);
  assert.match(slides[0], /loading="eager"/);
  assert.match(slides[0], /fetchpriority="high"/);
  assert.match(slides[1], /loading="lazy"/);
  assert.ok(!slides[1].includes('fetchpriority'));

  fake.data = {
    products: Array.from({ length: 6 }, (_, i) => ({ id: 'p' + i, name: '款' + i, mediaIds: ['m' + i], categoryId: '' })),
    categories: [{ id: '', name: '全部' }],
    card: {
      tags: [{ id: 'new', name: '新款', count: 6 }, { id: 'hot', name: '热销', count: 1 }],
      showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'selected', productIds: ['p3'] } } },
    },
  };
  const productsHtml = VisitorPreview.prototype.products.call(fake);
  const productImgs = imgTags(productsHtml).filter(tag => tag.includes('/api/mobile/media/'));
  assert.equal(productImgs.length, 6);
  for (const tag of productImgs) assert.match(tag, /decoding="async"/);
  for (let i = 0; i < 4; i++) assert.match(productImgs[i], /loading="eager"/, 'product ' + i + ' eager');
  assert.match(productImgs[0], /fetchpriority="high"/);
  assert.match(productImgs[4], /loading="lazy"/);
  assert.match(productImgs[5], /loading="lazy"/);

  fake.data = { home: { assets: [], home: { moduleOrder: ['hero', 'categories', 'featured', 'cooperation'], modules: {
    hero: { enabled: true, name: '品牌', mediaIds: ['hero1'] },
    categories: { enabled: true, items: [{ title: '上衣', description: '', mediaIds: ['c1'] }, { title: '裙装', description: '', mediaIds: ['c2'] }] },
    featured: { enabled: true, items: [{ title: '白衬衫', description: '', mediaIds: ['f1'] }] },
    cooperation: { enabled: true, items: [] },
  } } } };
  const homeHtml = VisitorPreview.prototype.home.call(fake);
  for (const tag of imgTags(homeHtml)) assert.match(tag, /decoding="async"/);
  const heroImg = imgTags(homeHtml).find(tag => tag.includes('vp-slide'));
  assert.match(heroImg, /loading="eager"/);
  assert.match(heroImg, /fetchpriority="high"/);
  const categoryImg = imgTags(homeHtml).find(tag => tag.includes('alt="上衣"') && !tag.includes('icon'));
  assert.match(categoryImg, /loading="lazy"/);

  fake.data = { home: { assets: [], home: { modules: { hero: { name: '品牌', englishName: 'BRAND' } } } }, contact: { qrMediaId: 'qr1' } };
  const contactHtml = VisitorPreview.prototype.contact.call(fake);
  for (const tag of imgTags(contactHtml)) assert.match(tag, /decoding="async"/);
  const qr = imgTags(contactHtml).find(tag => tag.includes('vp-qr'));
  assert.match(qr, /loading="eager"/);
  assert.match(qr, /fetchpriority="high"/);
});

test('/c 访客页图片补齐 async/首屏 eager/high/首屏外 lazy', () => {
  const view = createVisitorView({ mediaUrl: id => '/media/' + id });
  const imgTags = html => html.match(/<img\b[^>]*>/g) || [];
  const assertAllAsync = (html, label) => {
    const tags = imgTags(html);
    assert.ok(tags.length > 0, label + ' renders images');
    for (const tag of tags) assert.match(tag, /decoding="async"/, label + ' image lacks decoding=async: ' + tag);
  };

  const items = Array.from({ length: 6 }, (_, i) => ({ title: 'T' + i, description: '', mediaIds: ['m' + i] }));
  const homeHtml = view.home({ overview: { home: { moduleOrder: ['hero', 'categories', 'featured', 'factory'], modules: {
    hero: { enabled: true, name: '品牌', mediaIds: ['hero1'] },
    categories: { enabled: true, items },
    featured: { enabled: true, items },
    factory: { enabled: true, title: '工厂', mediaIds: ['f1', 'f2'] },
  } } } });
  assertAllAsync(homeHtml, 'home');
  const hero = imgTags(homeHtml).find(tag => tag.includes('hero-img'));
  assert.match(hero, /loading="eager"/);
  assert.match(hero, /fetchpriority="high"/);
  const homeCategoryImgs = homeHtml.slice(homeHtml.indexOf('category-strip')).match(/<img\b[^>]*>/g).filter(tag => tag.includes('data-media-id'));
  assert.match(homeCategoryImgs[0], /loading="eager"/);
  assert.match(homeCategoryImgs[0], /fetchpriority="high"/);
  assert.match(homeCategoryImgs[2], /loading="lazy"/);
  const homeFeaturedImgs = homeHtml.slice(homeHtml.indexOf('featured-strip')).match(/<img\b[^>]*>/g).filter(tag => tag.includes('data-media-id'));
  assert.match(homeFeaturedImgs[0], /loading="eager"/);
  assert.match(homeFeaturedImgs[0], /fetchpriority="high"/);
  assert.match(homeFeaturedImgs[2], /loading="lazy"/);
  const factoryImgs = homeHtml.slice(homeHtml.indexOf('factory-strip')).match(/<img\b[^>]*>/g).filter(tag => tag.includes('data-media-id'));
  assert.match(factoryImgs[0], /loading="eager"/);
  assert.match(factoryImgs[1], /loading="lazy"/);

  const productsHtml = view.products({
    tags: [], tagId: null, loading: false, error: '',
    items: Array.from({ length: 6 }, (_, i) => ({ id: 'p' + i, name: '款' + i, sku: 'S' + i, mediaIds: ['m' + i] })),
  });
  assertAllAsync(productsHtml, 'products');
  const productImgs = imgTags(productsHtml).filter(tag => tag.includes('data-media-id'));
  assert.equal(productImgs.length, 6);
  for (let i = 0; i < 4; i++) assert.match(productImgs[i], /loading="eager"/, 'product ' + i + ' eager');
  assert.match(productImgs[0], /fetchpriority="high"/);
  assert.match(productImgs[4], /loading="lazy"/);

  const detailHtml = view.detail({
    detail: { kind: 'product', item: { id: 'p1', name: '白衬衫', mediaIds: ['g1', 'g2', 'g3'], tagIds: ['old-tag'] } },
    favorites: [],
  });
  assert.ok(!detailHtml.includes('detail-tag'), '/c product detail must not render legacy tag chips');
  assert.ok(!detailHtml.includes('old-tag'), '/c product detail must not expose legacy tag ids');
  assertAllAsync(detailHtml, 'detail');
  const galleryImgs = detailHtml.slice(detailHtml.indexOf('class="gallery"')).match(/<img\b[^>]*>/g).filter(tag => tag.includes('data-media-id'));
  assert.match(galleryImgs[0], /loading="eager"/);
  assert.match(galleryImgs[0], /fetchpriority="high"/);
  assert.match(galleryImgs[1], /loading="lazy"/);
  assert.match(galleryImgs[2], /loading="lazy"/);

  const contactHtml = view.contact({
    overview: { home: { modules: { hero: { name: '品牌', englishName: 'BRAND' } } }, merchantName: '品牌' },
    state: { loading: false, error: '', locked: false, contact: { name: '联系人', qrMediaId: 'qr1' }, questionnaire: null, qrUrl: 'blob:qr', favoritesItems: [] },
  });
  assertAllAsync(contactHtml, 'contact');
  const qr = imgTags(contactHtml).find(tag => tag.includes('contact-qr'));
  assert.match(qr, /loading="eager"/);
  assert.match(qr, /fetchpriority="high"/);

  const lightboxHtml = view.lightbox({ name: '白衬衫', src: '/media/g1' });
  assertAllAsync(lightboxHtml, 'lightbox');
  assert.match(imgTags(lightboxHtml).find(tag => tag.includes('lightbox-image')), /loading="eager"/);
  const posterHtml = view.posterResult({ dataUrl: 'data:image/png;base64,AA==', style: 'minimal', brandName: '品牌' });
  assertAllAsync(posterHtml, 'posterResult');
  assert.match(imgTags(posterHtml).find(tag => tag.includes('poster-image')), /loading="eager"/);
});

test('工厂模块预览、扫码页与管理端手机预览统一为深色居中版式', async () => {
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const view = createVisitorView({ mediaUrl: id => '/media/' + id });
  const overview = { home: { moduleOrder: ['factory'], modules: { factory: {
    enabled: true,
    title: '广州源头柔性产线·严控版型与成衣品控',
    description: '专注女装打版与成衣品控\n支持小单快反',
    mediaIds: ['f1', 'f2'],
  } } } };

  const publicHtml = view.home({ overview });
  assert.ok(publicHtml.includes('class="home-section home-factory" data-module="factory"'));
  assert.ok(publicHtml.includes('<div class="section-head section-head-dark"><h2>广州源头柔性产线·严控版型与成衣品控</h2><p>FACTORY</p></div>'));
  assert.ok(publicHtml.includes('class="factory-carousel" data-autoplay="4000"'));
  assert.ok(publicHtml.includes('class="factory-slide media-img"'));
  assert.ok(publicHtml.includes('<p class="factory-desc">专注女装打版与成衣品控\n支持小单快反</p>'));

  const fake = Object.create(VisitorPreview.prototype);
  fake.column = 'new';
  fake.data = { home: { assets: [], home: overview.home } };
  const previewHtml = VisitorPreview.prototype.home.call(fake);
  assert.match(previewHtml, /<section class="vp-factory" data-vp-module="factory">/);
  assert.ok(previewHtml.includes('<div class="vp-factory-heading"><h2>广州源头柔性产线·严控版型与成衣品控</h2><p>FACTORY</p></div>'));
  assert.ok(previewHtml.includes('class="vp-gallery-wrap vp-factory-media"'));
  assert.ok(previewHtml.includes('class="vp-gallery"'));
  assert.ok(previewHtml.includes('<p class="vp-factory-desc">专注女装打版与成衣品控\n支持小单快反</p>'));
  assert.ok(previewHtml.indexOf('vp-factory-heading') < previewHtml.indexOf('vp-factory-media'));
  assert.ok(previewHtml.indexOf('vp-factory-media') < previewHtml.indexOf('vp-factory-desc'));

  const visitorCss = await readProject('src/visitor-web/visitor.css');
  const factoryBlock = cssBlock(visitorCss, '.home-factory');
  assert.match(factoryBlock, /margin-top\s*:\s*24px/);
  assert.match(factoryBlock, /padding-bottom\s*:\s*32px/);
  assert.match(factoryBlock, /background\s*:\s*var\(--dark\)/);
  assert.match(factoryBlock, /color\s*:\s*var\(--on-dark\)/);
  assert.match(cssBlock(visitorCss, '.home-section'), /padding\s*:\s*42px clamp\(18px,\s*5vw,\s*28px\)/);
  assert.match(cssBlock(visitorCss, '.section-head'), /text-align\s*:\s*center/);
  assert.match(cssBlock(visitorCss, '.home-factory .section-head h2'), /color\s*:\s*var\(--on-dark\)/);
  const visitorSub = cssBlock(visitorCss, '.home-factory .section-head p');
  assert.match(visitorSub, /color\s*:\s*rgba\(255,\s*255,\s*255,\s*\.55\)/);
  assert.match(visitorSub, /text-transform\s*:\s*uppercase/);
  assert.match(cssBlock(visitorCss, '.factory-slide'), /aspect-ratio\s*:\s*16 \/ 9/);
  assert.match(cssBlock(visitorCss, '.factory-slide'), /border-radius\s*:\s*12px/);
  const visitorDesc = cssBlock(visitorCss, '.factory-desc');
  assert.match(visitorDesc, /text-align\s*:\s*center/);
  assert.match(visitorDesc, /font-size\s*:\s*12px/);
  assert.match(visitorDesc, /color\s*:\s*rgba\(255,\s*255,\s*255,\s*\.78\)/);

  const previewCss = await readProject('src/mobile-web/visitor-preview.css');
  const previewFactory = cssBlock(previewCss, '.vp-factory');
  assert.match(previewFactory, /margin-top\s*:\s*24px/);
  assert.match(previewFactory, /padding\s*:\s*42px clamp\(18px,5vw,28px\) 32px/);
  assert.match(previewFactory, /background\s*:\s*#161616/);
  assert.match(previewFactory, /color\s*:\s*#f5f4f1/);
  assert.match(cssBlock(previewCss, '.vp-factory-heading'), /text-align\s*:\s*center/);
  assert.match(cssBlock(previewCss, '.vp-factory-heading h2'), /color\s*:\s*#f5f4f1/);
  const previewSub = cssBlock(previewCss, '.vp-factory-heading p');
  assert.match(previewSub, /letter-spacing\s*:\s*\.26em/);
  assert.match(previewSub, /color\s*:\s*rgba\(255,255,255,\.55\)/);
  assert.match(previewSub, /text-transform\s*:\s*uppercase/);
  assert.match(cssBlock(previewCss, '.vp-factory-media .vp-slide'), /aspect-ratio\s*:\s*16\/9/);
  assert.match(cssBlock(previewCss, '.vp-factory-media .vp-slide'), /border-radius\s*:\s*12px/);
  const previewDesc = cssBlock(previewCss, '.vp-factory-desc');
  assert.match(previewDesc, /text-align\s*:\s*center/);
  assert.match(previewDesc, /font-size\s*:\s*12px/);
  assert.match(previewDesc, /color\s*:\s*rgba\(255,255,255,\.78\)/);

  const adminPreviewJs = await readProject('src/admin-web/home-preview.js');
  assert.match(adminPreviewJs, /id === 'factory'/);
  assert.match(adminPreviewJs, /factoryHeading\.append\(element\('h3', \{\}, title\), element\('small', \{\}, english\)\)/);
  assert.match(adminPreviewJs, /phone-factory-desc/);
  const builderCss = await readProject('src/admin-web/content-builder.css');
  const adminFactory = cssBlock(builderCss, '.phone-module.phone-factory');
  assert.match(adminFactory, /padding\s*:/);
  assert.match(adminFactory, /background\s*:\s*#161616/);
  assert.match(adminFactory, /color\s*:\s*#f5f4f1/);
  assert.match(cssBlock(builderCss, '.phone-factory header'), /text-align\s*:\s*center/);
  assert.match(cssBlock(builderCss, '.phone-factory h3'), /color\s*:\s*#f5f4f1/);
  const adminSub = cssBlock(builderCss, '.phone-factory small');
  assert.match(adminSub, /letter-spacing\s*:\s*\.18em/);
  assert.match(adminSub, /text-transform\s*:\s*uppercase/);
  assert.match(cssBlock(builderCss, '.phone-factory img, .phone-factory video'), /border-radius\s*:\s*8px/);
  assert.match(cssBlock(builderCss, '.phone-factory .phone-factory-desc'), /text-align\s*:\s*center/);
});

test('公开名片 H5 页面标题只显示品牌名，详情页只显示款式名，无 Tab 前缀', async () => {
  const visitorJs = await readProject('src/visitor-web/visitor.js');
  const visitorHtml = await readProject('src/visitor-web/index.html');
  for (const source of [visitorJs, visitorHtml]) {
    assert.ok(!source.includes('款式 · '), 'no 款式 prefix in title source');
    assert.ok(!source.includes('联系 · '), 'no 联系 prefix in title source');
  }
  const titleFn = /function updateTitle\(\) \{([\s\S]*?)\n\}/.exec(visitorJs);
  assert.ok(titleFn, 'updateTitle exists');
  assert.ok(!titleFn[1].includes('state.tab'), 'title does not depend on the active tab');
  assert.match(titleFn[1], /let title = brandName\(\);/);
  assert.match(titleFn[1], /if \(state\.error\) title = '名片不存在或已停用';/);
  assert.match(titleFn[1], /else if \(state\.detail\) \{[\s\S]*?title = item\.name \|\| item\.title \|\| brandName\(\);/);
  assert.match(titleFn[1], /document\.title = title;/);
});

function createEventRoot() {
  const listeners = [];
  return {
    listeners,
    addEventListener(type, listener, options) {
      listeners.push({ type, listener, capture: options === true || Boolean(options && options.capture), options });
    },
    dispatch(type, event) {
      const current = {
        defaultPrevented: false,
        propagationStopped: false,
        ...event,
        preventDefault() { current.defaultPrevented = true; },
        stopPropagation() { current.propagationStopped = true; },
      };
      const ordered = [
        ...listeners.filter(entry => entry.type === type && entry.capture),
        ...listeners.filter(entry => entry.type === type && !entry.capture),
      ];
      for (const entry of ordered) {
        if (current.propagationStopped) break;
        entry.listener(current);
      }
      return current;
    },
  };
}
function createTrack({ scrollLeft = 0, scrollWidth = 600, clientWidth = 300, parent = null } = {}) {
  const classes = new Set();
  const track = {
    scrollLeft,
    scrollWidth,
    clientWidth,
    parentElement: parent,
    captured: null,
    released: null,
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name),
    },
    setPointerCapture(pointerId) { track.captured = pointerId; },
    releasePointerCapture(pointerId) { track.released = pointerId; },
    closest() { return track; },
  };
  return track;
}
function createTarget(track) {
  return { closest() { return track; }, parentElement: track };
}

test('横向拖拽辅助只绑定一次：鼠标/笔拖动、点击抑制、触摸放行与滚轮规则', () => {
  const root = createEventRoot();
  const track = createTrack({ scrollLeft: 100 });
  const target = createTarget(track);
  const selector = '.vp-featured-strip, .vp-gallery';
  assert.equal(attachHorizontalDrag(root, selector), true);
  const listenerCount = root.listeners.length;
  assert.equal(attachHorizontalDrag(root, selector), false, 'second attach must be a no-op');
  assert.equal(root.listeners.length, listenerCount);
  const wheelListener = root.listeners.find(entry => entry.type === 'wheel');
  assert.equal(wheelListener?.options?.passive, false, 'wheel listener must be non-passive');

  // Touch is left to the browser's native scrolling.
  root.dispatch('pointerdown', { target, pointerType: 'touch', button: 0, pointerId: 5, clientX: 200 });
  const touchMove = root.dispatch('pointermove', { target, pointerId: 5, clientX: 120, buttons: 1, cancelable: true });
  assert.equal(track.scrollLeft, 100);
  assert.equal(touchMove.defaultPrevented, false);
  assert.equal(track.classList.contains('is-dragging'), false);

  // Movement within the 4px threshold stays a click.
  root.dispatch('pointerdown', { target, pointerType: 'mouse', button: 0, pointerId: 7, clientX: 200 });
  root.dispatch('pointermove', { target, pointerId: 7, clientX: 203, buttons: 1, cancelable: true });
  assert.equal(track.scrollLeft, 100);
  assert.equal(track.classList.contains('is-dragging'), false);
  root.dispatch('pointerup', { target, pointerId: 7 });
  const normalClick = root.dispatch('click', { target });
  assert.equal(normalClick.defaultPrevented, false, 'non-dragged click must pass through');

  // Drag beyond threshold scrolls the track, captures the pointer and suppresses one click.
  root.dispatch('pointerdown', { target, pointerType: 'mouse', button: 0, pointerId: 8, clientX: 200 });
  const dragMove = root.dispatch('pointermove', { target, pointerId: 8, clientX: 150, buttons: 1, cancelable: true });
  assert.equal(track.scrollLeft, 150, 'drag moves scrollLeft by drag distance');
  assert.equal(track.classList.contains('is-dragging'), true);
  assert.equal(track.captured, 8);
  assert.equal(dragMove.defaultPrevented, true);
  root.dispatch('pointerup', { target, pointerId: 8 });
  assert.equal(track.classList.contains('is-dragging'), false);
  assert.equal(track.released, 8);
  const suppressedClick = root.dispatch('click', { target });
  assert.equal(suppressedClick.defaultPrevented, true);
  assert.equal(suppressedClick.propagationStopped, true);
  const nextClick = root.dispatch('click', { target });
  assert.equal(nextClick.defaultPrevented, false, 'click suppression is one-shot');

  // Wheel: only horizontal deltaX or Shift+deltaY scrolls the track; vertical wheel stays with the page.
  track.scrollLeft = 0;
  const verticalWheel = root.dispatch('wheel', { target, deltaX: 0, deltaY: 40, shiftKey: false, ctrlKey: false });
  assert.equal(verticalWheel.defaultPrevented, false);
  assert.equal(track.scrollLeft, 0);
  const diagonalWheel = root.dispatch('wheel', { target, deltaX: 10, deltaY: 30, shiftKey: false, ctrlKey: false });
  assert.equal(diagonalWheel.defaultPrevented, false);
  assert.equal(track.scrollLeft, 0);
  const horizontalWheel = root.dispatch('wheel', { target, deltaX: 30, deltaY: 0, shiftKey: false, ctrlKey: false });
  assert.equal(horizontalWheel.defaultPrevented, true);
  assert.equal(track.scrollLeft, 30);
  const shiftWheel = root.dispatch('wheel', { target, deltaX: 0, deltaY: 25, shiftKey: true, ctrlKey: false });
  assert.equal(shiftWheel.defaultPrevented, true);
  assert.equal(track.scrollLeft, 55);
  const ctrlWheel = root.dispatch('wheel', { target, deltaX: 20, deltaY: 0, shiftKey: false, ctrlKey: true });
  assert.equal(ctrlWheel.defaultPrevented, false);
  assert.equal(track.scrollLeft, 55);
});

test('嵌套横向轨道优先最内层可滚动容器，单图画廊不抢外层横滑', () => {
  const outer = createTrack({ scrollLeft: 0, scrollWidth: 600, clientWidth: 300 });
  const singleGallery = createTrack({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300, parent: outer });
  const singleRoot = createEventRoot();
  attachHorizontalDrag(singleRoot, '.vp-featured-strip, .vp-gallery');
  const singleTarget = createTarget(singleGallery);
  singleRoot.dispatch('pointerdown', { target: singleTarget, pointerType: 'mouse', button: 0, pointerId: 1, clientX: 200 });
  singleRoot.dispatch('pointermove', { target: singleTarget, pointerId: 1, clientX: 180, buttons: 1, cancelable: true });
  assert.equal(singleGallery.scrollLeft, 0);
  assert.equal(outer.scrollLeft, 20, 'non-scrollable nested gallery falls through to outer strip');

  const outer2 = createTrack({ scrollLeft: 0, scrollWidth: 600, clientWidth: 300 });
  const multiGallery = createTrack({ scrollLeft: 0, scrollWidth: 900, clientWidth: 300, parent: outer2 });
  const multiRoot = createEventRoot();
  attachHorizontalDrag(multiRoot, '.vp-featured-strip, .vp-gallery');
  const multiTarget = createTarget(multiGallery);
  multiRoot.dispatch('pointerdown', { target: multiTarget, pointerType: 'mouse', button: 0, pointerId: 2, clientX: 200 });
  multiRoot.dispatch('pointermove', { target: multiTarget, pointerId: 2, clientX: 180, buttons: 1, cancelable: true });
  assert.equal(multiGallery.scrollLeft, 20, 'scrollable nested gallery handles its own drag');
  assert.equal(outer2.scrollLeft, 0);
});

test('预览与 /c 在持久根节点绑定横向拖拽辅助且不在 render/paint 重复绑定', async () => {
  const previewJs = await readProject('src/mobile-web/visitor-preview.js');
  const visitorJs = await readProject('src/visitor-web/visitor.js');
  assert.match(previewJs, /attachHorizontalDrag\(this\.root\)/);
  assert.match(previewJs, /horizontalDragRoots\.has\(root\)/);
  const previewRender = /render\(\) \{([\s\S]*?)\r?\n  \}\r?\n  async click/.exec(previewJs);
  assert.ok(previewRender, 'preview render method extracted');
  assert.ok(!previewRender[1].includes('attachHorizontalDrag'), 'render must not rebind drag listeners');
  assert.match(visitorJs, /HORIZONTAL_TRACKS = '\.featured-strip, \.category-strip, \.tag-tabs, \.gallery'/);
  assert.match(visitorJs, /attachHorizontalDrag\(viewRoot\)/);
  assert.match(visitorJs, /horizontalDragRoots\.has\(root\)/);
  assert.match(visitorJs, /\{ passive: false \}/);
  assert.match(visitorJs, /Math\.abs\(dx\) > Math\.abs\(dy\)/);
  assert.match(visitorJs, /event\.shiftKey && dy !== 0/);
  const visitorPaint = /function paint\([\s\S]*?\r?\n\}/.exec(visitorJs);
  assert.ok(visitorPaint, 'visitor paint method extracted');
  assert.ok(!visitorPaint[0].includes('attachHorizontalDrag'), 'paint must not rebind drag listeners');
});

test('预览打开产品视图时并行请求 /card，并记录 2 栏目与 v2 展示配置', async () => {
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const paths = [];
  const oldDocument = globalThis.document;
  globalThis.document = { activeElement: null, body: { style: {} }, documentElement: { style: {} } };
  const api = {
    request(path) {
      paths.push(path);
      if (path === '/home') return Promise.resolve({ home: { modules: { hero: { name: '品牌' } } }, assets: [] });
      if (path === '/products?archived=0&page=1&limit=100') return Promise.resolve({ total: 1, items: [{ id: 'p1', name: '款一', mediaIds: [], categoryId: '' }] });
      if (path === '/categories') return Promise.resolve({ items: [] });
      if (path === '/card') return Promise.resolve({
        tags: [{ id: 'new', name: '新款', count: 1 }, { id: 'hot', name: '热销', count: 0 }],
        showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'selected', productIds: [] } } },
      });
      return Promise.reject(new Error('unexpected ' + path));
    },
  };
  const fake = { sequence: 0, app: {}, opened: false, root: { querySelector: () => null }, getIdentity: () => 'A', render() {}, api };
  try {
    await VisitorPreview.prototype.open.call(fake, 'products');
    assert.ok(paths.includes('/card'), 'products preview must request /card');
    assert.ok(paths.includes('/categories'), 'products preview still requests /categories for row subtitles');
    assert.equal(fake.column, 'new', 'default column is new');
    assert.equal(fake.data.products.length, 1);
    assert.deepEqual(fake.data.card.tags.map(tag => tag.id), ['new', 'hot']);
    assert.equal(fake.data.card.showcase.version, 2);
  } finally {
    globalThis.document = oldDocument;
  }
});

test('预览产品视图显示 2 个全局栏目：tab 名称来自 /card、默认 new、selected 仅显示选中款、空态复用该系列暂无款式、无旧分类筛选', async () => {
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const fake = Object.create(VisitorPreview.prototype);
  fake.column = 'new';
  fake.data = {
    products: Array.from({ length: 6 }, (_, i) => ({ id: 'p' + i, name: '款' + i, mediaIds: [], categoryId: i % 2 ? 'c1' : 'c2' })),
    categories: [{ id: 'c1', name: '上衣' }, { id: 'c2', name: '裙装' }],
    card: {
      tags: [{ id: 'new', name: '上新', count: 6 }, { id: 'hot', name: '热卖', count: 2 }],
      showcase: { version: 2, columns: { new: { mode: 'all', productIds: [] }, hot: { mode: 'selected', productIds: ['p4', 'p1'] } } },
    },
  };
  const html = VisitorPreview.prototype.products.call(fake);
  assert.match(html, /<div class="vp-filters"[^>]*aria-label="展示栏目"/);
  const tabs = [...html.matchAll(/<button\b[^>]*data-vp-column="([^"]+)"[^>]*>([^<]*)<\/button>/g)];
  assert.deepEqual(tabs.map(tab => tab[1]), ['new', 'hot'], 'exactly two column tabs');
  assert.deepEqual(tabs.map(tab => tab[2]), ['上新', '热卖'], 'column names come from /card tags');
  assert.match(html, /data-vp-column="new"[^>]*aria-pressed="true"/);
  assert.match(html, /data-vp-column="hot"[^>]*aria-pressed="false"/);
  assert.ok(!html.includes('data-vp-category'), 'old merchant category filter is removed');
  assert.equal((html.match(/data-vp-product=/g) || []).length, 6, 'new column mode all shows all products');
  assert.ok(html.includes('>上衣<') && html.includes('>裙装<'), 'merchant category stays as product subtitle');

  fake.column = 'hot';
  const hotHtml = VisitorPreview.prototype.products.call(fake);
  assert.match(hotHtml, /data-vp-column="hot"[^>]*aria-pressed="true"/);
  const hotProducts = [...hotHtml.matchAll(/data-vp-product="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(hotProducts, ['p1', 'p4'], 'selected column filters products in list order');
  assert.ok(!hotHtml.includes('data-vp-product="p0"'));

  fake.data.card.showcase.columns.hot = { mode: 'selected', productIds: [] };
  const emptyHtml = VisitorPreview.prototype.products.call(fake);
  assert.ok(emptyHtml.includes('该系列暂无款式'), 'empty column reuses 该系列暂无款式');
  assert.equal((emptyHtml.match(/data-vp-product=/g) || []).length, 0);
});

test('预览点击栏目 tab 切换当前栏并保持焦点在 data-vp-column', async () => {
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const fake = Object.create(VisitorPreview.prototype);
  fake.opened = true; fake.screen = 'products'; fake.column = 'new';
  let renders = 0, focusedSelector = '';
  fake.render = () => { renders++; };
  fake.root = { querySelector: selector => { focusedSelector = selector; return { focus() {} }; } };
  const oldCss = globalThis.CSS;
  globalThis.CSS = { escape: value => String(value) };
  try {
    const button = { dataset: { vpColumn: 'hot' } };
    await VisitorPreview.prototype.click.call(fake, { target: { closest: () => button } });
  } finally {
    if (oldCss === undefined) delete globalThis.CSS; else globalThis.CSS = oldCss;
  }
  assert.equal(fake.column, 'hot');
  assert.equal(renders, 1);
  assert.equal(focusedSelector, '[data-vp-column="hot"]');
});

test('预览详情不显示旧标签', async () => {
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const fake = Object.create(VisitorPreview.prototype);
  fake.data = {
    home: { assets: [] },
    card: { tags: [{ id: 'new', name: '上新' }, { id: 'hot', name: '热卖' }] },
  };
  fake.detail = { id: 'p1', name: '白衬衫', description: '说明', mediaIds: ['m1'], tagIds: ['old-tag'], categoryName: '上衣' };
  const html = VisitorPreview.prototype.detailHtml.call(fake);
  assert.ok(html.includes('白衬衫') && html.includes('说明'));
  for (const token of ['detail-tag', 'old-tag', '上新', '热卖']) assert.ok(!html.includes(token), 'preview detail must not render old tags: ' + token);
});

test('/c 产品视图显示 API 的 2 个展示栏目，空栏复用空态，详情无旧标签，openCategory 默认首栏', async () => {
  const view = createVisitorView({ mediaUrl: id => '/media/' + id });
  const twoTags = [{ id: 'new', name: '上新', count: 1 }, { id: 'hot', name: '热卖', count: 0 }];
  const productsHtml = view.products({
    tags: twoTags, tagId: 'new', loading: false, error: '',
    items: [{ id: 'p1', name: '款一', sku: 'S1', mediaIds: ['m1'] }],
  });
  assert.match(productsHtml, /class="tag-tabs" role="tablist" aria-label="展示栏目"/);
  const tabs = [...productsHtml.matchAll(/<button\b[^>]*class="tag-tab"[^>]*data-tag-id="([^"]+)"[^>]*aria-selected="([^"]+)"/g)];
  assert.deepEqual(tabs.map(tab => tab[1]), ['new', 'hot']);
  assert.deepEqual(tabs.map(tab => tab[2]), ['true', 'false']);
  assert.ok(productsHtml.includes('上新') && productsHtml.includes('热卖'));

  const emptyHtml = view.products({ tags: twoTags, tagId: 'hot', loading: false, error: '', items: [] });
  assert.ok(emptyHtml.includes('该系列暂无款式'));
  assert.ok(emptyHtml.includes('class="empty-hint"'));
  assert.ok(emptyHtml.includes('<div class="empty-state">'));
  const loadingHtml = view.products({ tags: twoTags, tagId: 'new', loading: true, error: '', items: [] });
  assert.ok(loadingHtml.includes('products-loading'));
  const errorHtml = view.products({ tags: twoTags, tagId: 'new', loading: false, error: '读取失败', items: [] });
  assert.ok(errorHtml.includes('读取失败') && errorHtml.includes('data-action="retry-products"'));

  const detailHtml = view.detail({
    detail: { kind: 'product', item: { id: 'p1', name: '白衬衫', sku: 'S1', description: '说明', tagIds: ['old-tag'], mediaIds: ['g1'] } },
    favorites: [],
  });
  for (const text of ['白衬衫', '款号', '说明', 'data-action="favorite"', 'data-action="share"', 'data-action="view-contact"']) assert.ok(detailHtml.includes(text), 'detail keeps ' + text);
  assert.ok(!/detail-tags|detail-tag/.test(detailHtml), 'detail drops old tag chips');
  assert.ok(!detailHtml.includes('old-tag'));

  const featuredHtml = view.detail({ detail: { kind: 'featured', item: { title: '主打款', description: '主打说明', mediaIds: ['g1'] } }, favorites: [] });
  assert.ok(featuredHtml.includes('主打款') && featuredHtml.includes('主打说明'));

  const visitorJs = await readProject('src/visitor-web/visitor.js');
  const visitorCss = await readProject('src/visitor-web/visitor.css');
  const visitorView = await readProject('src/visitor-web/visitor-view.js');
  assert.ok(!/\btagNames\b/.test(visitorJs) && !/\btagNames\b/.test(visitorView), 'old tagNames plumbing removed');
  assert.ok(!/detail-tags|detail-tag/.test(visitorView) && !/detail-tags|detail-tag/.test(visitorCss), 'old detail tag markup/styles removed');
  assert.match(visitorJs, /async function openCategory\(\)[\s\S]*?state\.tagId = state\.tags\[0\]\?\.id \|\| 'new'/);
  assert.ok(!/tag\.name === title/.test(visitorJs), 'openCategory no longer matches legacy tag names');
  assert.match(visitorJs, /async function selectTag\(tagId\) \{\s*if \(!\[['"]new['"], ['"]hot['"]\]\.includes\(tagId\) \|\| state\.tab !== 'products'\) return;/);
  assert.match(visitorJs, /params\.set\('tagId', tagId\)/);
  assert.match(visitorJs, /HORIZONTAL_TRACKS = '\.featured-strip, \.category-strip, \.tag-tabs, \.gallery'/);
  for (const selector of ['.tag-tabs', '.tag-tab', '.empty-state']) assert.ok(cssBlock(visitorCss, selector).length > 0, 'keeps ' + selector);
});

test('/c 首页默认标题与 /m 预览一致、支持保存标题覆盖并遵守排序与隐藏开关', () => {
  const view = createVisitorView({ mediaUrl: id => '/media/' + id });
  const overview = { home: { moduleOrder: ['cooperation', 'hero', 'business', 'categories', 'featured', 'factory'], modules: {
    hero: { enabled: false, name: '品牌', mediaIds: [] },
    business: { enabled: true, items: [{ title: '来图定制', icon: 'scissors' }] },
    categories: { enabled: true, items: [{ title: '上衣', description: '', mediaIds: [] }] },
    featured: { enabled: false, items: [{ title: '白衬衫', description: '', mediaIds: [] }] },
    factory: { enabled: true, title: '自有工厂', description: '说明', mediaIds: [] },
    cooperation: { enabled: true, title: '定制合作', englishTitle: 'CUSTOM PARTNER', items: [{ title: '起订', description: '30 件' }] },
  } } };
  const html = view.home({ overview });
  for (const text of ['主营业务', 'OUR BUSINESS', '生产品类', 'PRODUCT CATEGORIES', '自有工厂', 'FACTORY', '定制合作', 'CUSTOM PARTNER']) assert.ok(html.includes(text), 'missing heading: ' + text);
  for (const text of ['风格方向', 'STYLE', '作品分类', 'COLLECTIONS', '精选主打', 'FEATURED', '作品说明', 'NOTES']) assert.ok(!html.includes(text), 'stale heading: ' + text);
  assert.ok(!html.includes('白衬衫'), 'hidden featured module skipped');
  assert.ok(html.includes('data-module="hero"'), 'hero stays visible like /m preview');
  const order = [...html.matchAll(/data-module="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(order, ['cooperation', 'hero', 'business', 'categories', 'factory']);
  assert.ok(html.indexOf('定制合作') < html.indexOf('主营业务'), 'saved module order preserved');
});

test('/c 与 /m 预览联系卡：精简锁卡、电话复制按钮、无空二维码裂图', async () => {
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const view = createVisitorView({ mediaUrl: id => '/media/' + id });
  const overview = { merchantName: '品牌', home: { modules: { hero: { name: '品牌', englishName: 'BRAND' } } } };
  const locked = view.contact({ overview, state: { loading: false, error: '', locked: true, contact: null, questionnaire: null, qrUrl: '', favoritesItems: [] } });
  assert.ok(locked.includes('locked-lock') && locked.includes('填写问卷查看联系方式'));
  for (const text of ['联系方式已保护', '填写问卷后即可查看联系人、电话与微信号。']) assert.ok(!locked.includes(text), 'locked stale copy removed: ' + text);
  const unlocked = view.contact({ overview, state: { loading: false, error: '', locked: false, contact: { name: '联系人', phone: '138 0013 8000', qrMediaId: 'qr1' }, questionnaire: null, qrUrl: '', favoritesItems: [] } });
  assert.ok(!unlocked.includes('<img class="contact-qr"'), 'QR image waits for authenticated blob URL');
  assert.ok(!unlocked.includes('has-qr'), 'no QR padding before image is ready');
  const withQr = view.contact({ overview, state: { loading: false, error: '', locked: false, contact: { name: '联系人', phone: '138 0013 8000', qrMediaId: 'qr1' }, questionnaire: null, qrUrl: 'blob:qr', favoritesItems: [] } });
  assert.ok(withQr.includes('<img class="contact-qr"') && withQr.includes('src="blob:qr"'));
  assert.ok(withQr.includes('data-action="copy-phone"') && withQr.includes('href="tel:13800138000"'));
  const fake = Object.create(VisitorPreview.prototype);
  fake.data = { home: { assets: [], home: { modules: { hero: { name: '品牌', englishName: 'BRAND' } } } }, contact: { name: '联系人', phone: '138 0013 8000', wechatId: 'wx', address: '地址', qrMediaId: 'qr1', assets: [{ id: 'qr1' }] } };
  const previewHtml = VisitorPreview.prototype.contact.call(fake);
  assert.ok(previewHtml.includes('vp-contact-phone-row') && previewHtml.includes('data-vp-copy-phone') && previewHtml.includes('class="vp-qr"'));
  assert.ok(!previewHtml.includes('vp-locked-panel'));
  fake.data.contact = { name: '联系人', phone: '138 0013 8000', qrMediaId: 'qr1', assets: [{ id: 'other' }] };
  assert.ok(!VisitorPreview.prototype.contact.call(fake).includes('class="vp-qr"'), 'missing QR asset is hidden');
  fake.data.contact = { locked: true };
  const previewLocked = VisitorPreview.prototype.contact.call(fake);
  assert.ok(previewLocked.includes('vp-locked-panel') && previewLocked.includes('填写问卷查看联系方式'));
  assert.ok(!previewLocked.includes('联系方式已保护'));
  const visitorCss = await readProject('src/visitor-web/visitor.css');
  const previewCss = await readProject('src/mobile-web/visitor-preview.css');
  assert.match(cssBlock(visitorCss, '.contact-phone'), /font-size\s*:\s*15px/);
  assert.match(cssBlock(visitorCss, '.contact-phone'), /font-weight\s*:\s*500/);
  assert.match(cssBlock(visitorCss, '.contact-copy-phone'), /width\s*:\s*44px/);
  assert.match(cssBlock(visitorCss, '.contact-copy-phone'), /height\s*:\s*44px/);
  assert.match(cssBlock(previewCss, '.vp-contact-info .vp-contact-phone'), /font-size\s*:\s*15px/);
  assert.match(cssBlock(previewCss, '.vp-copy-phone'), /width\s*:\s*44px/);
});


test('访客端顶栏精修：无悬浮海报按钮、无页面标题、栏目居中且预览同步', async () => {
  const html = await readProject('src/visitor-web/index.html');
  assert.ok(!html.includes('poster-trigger') && !html.includes('open-poster') && !html.includes('名片海报'), 'visitor index drops floating poster button');
  const view = createVisitorView({ mediaUrl: id => '/media/' + id });
  const productsHtml = view.products({ tags: [{ id: 'new', name: '当季新款', count: 2 }, { id: 'hot', name: '品牌热销', count: 2 }], tagId: 'new', loading: false, error: '', items: [] });
  assert.ok(!productsHtml.includes('view-header') && !productsHtml.includes('款式画册'), 'products page drops title header');
  const contactHtml = view.contact({ overview: { merchantName: '品牌', home: { modules: { hero: { name: '品牌' } } } }, state: { loading: false, error: '', locked: true, contact: null, questionnaire: null, qrUrl: '', favoritesItems: [] } });
  assert.ok(!contactHtml.includes('view-header') && !contactHtml.includes('<h1 class="view-title">联系</h1>'), 'contact page drops title header');
  const visitorCss = await readProject('src/visitor-web/visitor.css');
  assert.match(cssBlock(visitorCss, '.tag-tabs'), /justify-content\s*:\s*(?:safe )?center/);
  assert.match(cssBlock(visitorCss, '.products-view'), /padding-top\s*:/);
  assert.match(cssBlock(visitorCss, '.contact-view'), /padding-top\s*:/);
  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const fake = Object.create(VisitorPreview.prototype);
  fake.column = 'new';
  fake.data = { products: [], categories: [], card: { tags: [{ id: 'new', name: '当季新款' }, { id: 'hot', name: '品牌热销' }], showcase: { columns: { new: { mode: 'all' }, hot: { mode: 'all' } } } } };
  const previewProducts = VisitorPreview.prototype.products.call(fake);
  assert.ok(!previewProducts.includes('款式画册') && !previewProducts.includes('view-header'));
  fake.data = { home: { assets: [], home: { modules: { hero: { name: '品牌', englishName: 'BRAND' } } } }, contact: { name: '联系人', phone: '13800138000' } };
  const previewContact = VisitorPreview.prototype.contact.call(fake);
  assert.ok(!previewContact.includes('view-header') && !previewContact.includes('<h1'));
  const previewCss = await readProject('src/mobile-web/visitor-preview.css');
  assert.match(cssBlock(previewCss, '.vp-filters'), /justify-content\s*:\s*(?:safe )?center/);
  assert.match(cssBlock(previewCss, '.vp-contact-page'), /padding\s*:\s*16px/);
});

test('首页品牌门面多图轮播与生产品类自动轮播（/c 与预览同步）', async () => {
  const view = createVisitorView({ mediaUrl: id => '/media/' + id });
  const homeData = ids => ({ home: { moduleOrder: ['hero', 'categories'], modules: {
    hero: { enabled: true, name: '品牌', englishName: 'BRAND', slogan: '定位', mediaIds: ids },
    categories: { enabled: true, items: [
      { title: '上衣', description: '', mediaIds: ['c1'] },
      { title: '裙装', description: '', mediaIds: ['c2'] },
    ] },
  } } });
  const home = view.home({ overview: homeData(['h1', 'h2', 'h3']) });
  assert.match(home, /class="hero-media hero-carousel" data-autoplay="4000"/);
  assert.match(home, /class="hero-strip" tabindex="0"/);
  assert.equal((home.match(/class="media-img hero-img hero-slide" data-slide/g) || []).length, 3);
  for (const id of ['h1', 'h2', 'h3']) assert.ok(home.includes('src="/media/' + id + '"'), 'hero renders ' + id);
  assert.equal((home.match(/class="hero-dots"/g) || []).length, 1);
  const dotsStart = home.indexOf('class="hero-dots"'), shadeStart = home.indexOf('class="hero-shade"');
  assert.ok(dotsStart > 0 && shadeStart > dotsStart, 'hero copy/shade stays outside sliding strip');
  assert.equal((home.slice(dotsStart, shadeStart).match(/data-action="scroll-slide"/g) || []).length, 3);
  assert.match(home, /<div class="category-strip" data-autoplay="4000" tabindex="0"/);
  assert.equal((home.match(/class="category-card" data-slide/g) || []).length, 2);

  const single = view.home({ overview: homeData(['h1']) });
  const singleHero = single.slice(single.indexOf('<section class="hero"'), single.indexOf('</section>', single.indexOf('<section class="hero"')) + 10);
  assert.ok(!singleHero.includes('hero-carousel') && !singleHero.includes('hero-strip') && !singleHero.includes('hero-dots') && !singleHero.includes('data-autoplay'), 'single hero image stays static');
  assert.equal((singleHero.match(/hero-img/g) || []).length, 1);

  const { VisitorPreview } = await import('../../../src/mobile-web/visitor-preview.js');
  const fake = Object.create(VisitorPreview.prototype);
  fake.column = 'new';
  fake.data = { home: { assets: [], home: homeData(['h1', 'h2', 'h3']).home } };
  const preview = VisitorPreview.prototype.home.call(fake);
  const previewHero = preview.slice(preview.indexOf('<section class="vp-hero"'), preview.indexOf('</section>', preview.indexOf('<section class="vp-hero"')) + 10);
  assert.match(previewHero, /class="vp-gallery-wrap vp-hero-media" data-autoplay="4000"/);
  assert.equal((previewHero.match(/class="vp-slide" data-slide/g) || []).length, 3);
  assert.equal((previewHero.match(/data-vp-slide=/g) || []).length, 3);
  assert.ok(previewHero.indexOf('vp-hero-copy') > previewHero.indexOf('vp-hero-shade'), 'preview copy stays outside hero media');
  assert.match(preview, /<div class="vp-category-strip" data-autoplay="4000" tabindex="0"/);
  assert.equal((preview.match(/class="vp-category-card" data-slide/g) || []).length, 2);

  fake.data = { home: { assets: [], home: homeData(['h1']).home } };
  const previewSingle = VisitorPreview.prototype.home.call(fake);
  const previewSingleHero = previewSingle.slice(previewSingle.indexOf('<section class="vp-hero"'), previewSingle.indexOf('</section>', previewSingle.indexOf('<section class="vp-hero"')) + 10);
  assert.ok(!previewSingleHero.includes('data-autoplay') && !previewSingleHero.includes('data-vp-slide='), 'single preview hero stays static');

  const visitorJs = await readProject('src/visitor-web/visitor.js');
  const previewJs = await readProject('src/mobile-web/visitor-preview.js');
  const visitorCss = await readProject('src/visitor-web/visitor.css');
  const previewCss = await readProject('src/mobile-web/visitor-preview.css');
  assert.ok(visitorJs.includes("wrapper.matches?.('.hero-strip, .category-strip')"));
  assert.ok(visitorJs.includes("track.matches?.('.category-strip') && track.scrollWidth <= track.clientWidth + 1"));
  assert.ok(visitorJs.includes("closest?.('.hero-strip, .featured-strip, .factory-strip, .category-strip')"));
  assert.ok(visitorJs.includes('.hero-dots button'));
  assert.ok(previewJs.includes('.vp-gallery, .vp-featured-strip, .vp-category-strip'));
  assert.ok(previewJs.includes("track.matches?.('.vp-category-strip') && track.scrollWidth <= track.clientWidth + 1"));
  assert.ok(previewJs.includes('autoplay:heroIds.length > 1'));
  for (const js of [visitorJs, previewJs]) {
    assert.match(js, /prefers-reduced-motion: reduce/);
    assert.match(js, /visibilityState === 'hidden'/);
    assert.match(js, /Date\.now\(\) \+ 4500/);
  }
  assert.ok(cssBlock(visitorCss, '.hero-strip').includes('scroll-snap-type: x mandatory'));
  assert.ok(cssBlock(visitorCss, '.hero-dots').includes('border-radius: 999px'));
  assert.ok(cssBlock(visitorCss, '.hero-dots').includes('background: rgba(255, 255, 255'));
  assert.ok(/\.vp-hero-media \.vp-dots\{[^}]*bottom:10px/.test(previewCss));
  assert.ok(/\.vp-hero-media \.vp-dots\{[^}]*border-radius:999px/.test(previewCss));
});
