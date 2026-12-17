// Isolated headless acceptance for factory short video upload + magazine player,
// snap/autoplay carousels and the public visitor H5. Uses a temporary SQLite
// database, synthetic assets and a fresh hidden browser profile only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';
import { garmentPng } from './fixture-image.mjs';
import { openLocalMerchantStore } from '../../../src/server/local-merchant-store.mjs';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { createAsyncMerchantStore } from '../../../src/server/storage/contracts.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const evidenceDir = join(root, 'tests/evidence/mobile-merchant-h5');
const outputDir = join(evidenceDir, 'video-home-e2e');
await mkdir(outputDir, { recursive: true });

const pause = ms => new Promise(resolveWait => setTimeout(resolveWait, ms));
const checks = [];
function check(label, condition, detail = '') {
  assert.ok(condition, `${label}${detail ? ' :: ' + JSON.stringify(detail) : ''}`);
  checks.push(label);
}
function checkEqual(label, actual, expected) {
  assert.deepEqual(actual, expected, label);
  checks.push(label);
}

const browser = await launchHeadlessBrowser({ width: 390, height: 844 });
const tempDir = await mkdtemp(join(tmpdir(), 'mobile-video-home-'));
const dbFile = join(tempDir, 'isolated.sqlite');
const videoFile = join(tempDir, 'factory-demo.mp4');
let service, raw, page;

try {
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x2f6fed:s=320x240:d=10:r=24',
    '-vf', 'drawbox=x=0:y=90:w=320:h=60:color=0xf2c94c:t=fill,drawbox=x=0:y=0:w=320:h=10:color=0xffffff:t=fill',
    '-c:v', 'libx264', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoFile,
  ]);
  check('生成合成 4:3 MP4 测试视频', (await readFile(videoFile)).length > 500);

  service = await startLocalMerchantServer({
    filename: dbFile, port: 0, authMode: 'development',
    adminConfiguration: { username: 'synthetic-video-admin', password: 'Synthetic-video-admin-2026!', sessionFilename: ':memory:' },
    storeFactory: async ({ filename, options }) => {
      raw = openLocalMerchantStore(filename, options);
      return createAsyncMerchantStore(raw);
    },
  });
  const base = service.url;
  const phone = '13800000077';
  const password = 'VideoTest@2026!';
  const merchant = raw.createMerchant('合成视频验收商家');
  await raw.setMobileCredentials(merchant.id, { phone, password });
  const uploadImage = variant => raw.uploadMedia(merchant.id, { kind: 'image', bytes: garmentPng({ variant }), schemaVersion: 2 });
  const heroMedia = uploadImage(0);
  const categoryA = uploadImage(1);
  const categoryB = uploadImage(2);
  const featuredA = uploadImage(3);
  const featuredB = uploadImage(4);
  const factoryImage = uploadImage(5);
  const saveModuleRaw = (id, module) => raw.saveHomeModule(merchant.id, id, {
    expectedDataVersion: raw.getHome(merchant.id).dataVersion, module,
  });
  saveModuleRaw('hero', {
    enabled: true, name: '翎间视频工坊', englishName: 'LIN VIDEO', slogan: '轻影像·慢工艺',
    description: '合成视频验收简介', mediaIds: [heroMedia.id],
  });
  saveModuleRaw('business', { enabled: false, items: [] });
  saveModuleRaw('categories', {
    enabled: true,
    items: [
      { id: 'cat-video-1', title: '连衣裙', description: '春夏系列', mediaIds: [categoryA.id] },
      { id: 'cat-video-2', title: '外套', description: '秋冬系列', mediaIds: [categoryB.id] },
    ],
  });
  saveModuleRaw('featured', {
    enabled: true,
    items: [
      { id: 'feat-video-1', title: '挺括白衬衫', description: '直身廓形', mediaIds: [featuredA.id] },
      { id: 'feat-video-2', title: '柔和针织衫', description: '细腻针织', mediaIds: [featuredB.id] },
    ],
  });
  saveModuleRaw('factory', {
    enabled: true, title: '自有工厂', description: '柔性供应链与质检。', mediaIds: [factoryImage.id],
  });
  saveModuleRaw('cooperation', { enabled: false, items: [] });
  raw.saveContact(merchant.id, {
    schemaVersion: 2, name: '林然', phone: '138 0013 8000', address: '杭州市余杭区合成路 88 号',
    wechatId: 'lin_studio', qrMediaId: heroMedia.id,
  });

  const loginResponse = await fetch(base + '/api/mobile/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ phone, password }),
  });
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.get('set-cookie')?.split(';')[0];
  const cardResponse = await fetch(base + '/api/mobile/card', { headers: { Cookie: cookie } });
  assert.equal(cardResponse.status, 200);
  const slug = (await cardResponse.json()).slug;
  const api = async path => {
    const response = await fetch(base + path, { headers: { Cookie: cookie } });
    const data = await response.json();
    return { status: response.status, data };
  };

  page = await browser.newPage();
  const waitFor = async (expression, timeout = 15000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await page.evaluate(expression)) return;
      await pause(40);
    }
    throw new Error('Headless condition timed out: ' + expression);
  };
  const fill = (selector, value) => page.evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) throw new Error('Missing ${selector}'); node.value = ${JSON.stringify(value)}; node.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const click = selector => page.evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) throw new Error('Missing ${selector}'); node.click(); })()`);
  const setFiles = async (selector, paths) => {
    const { root: documentNode } = await page.call('DOM.getDocument', { depth: 0 });
    const { nodeId } = await page.call('DOM.querySelector', { nodeId: documentNode.nodeId, selector });
    if (!nodeId) throw new Error('Missing file input: ' + selector);
    await page.call('DOM.setFileInputFiles', { nodeId, files: paths });
  };

  await page.navigate(base + '/m/');
  await waitFor('Boolean(document.querySelector("#login-form")) && !document.querySelector(".loading-state")');
  await fill('#login-form [name="phone"]', phone);
  await fill('#login-form [name="password"]', password);
  await page.evaluate('document.querySelector("#login-form").requestSubmit()');
  await waitFor('Boolean(document.querySelector("[data-nav=home]")) && !document.querySelector(".loading-state")', 15000);
  await click('[data-nav="home"]');
  await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")', 15000);

  // Upload a short video into an existing factory image, confirming mixed media and poster capture.
  await click('[data-module="factory"]');
  await waitFor('Boolean(document.querySelector(".sheet[data-sheet=module]")) && document.querySelector("#sheet-title")?.textContent === "工厂实力"');
  const inputInfo = await page.evaluate(`(() => {
    const input = document.querySelector('[data-file-add="module-root"]');
    return {
      accept: input?.getAttribute('accept') || '',
      multiple: Boolean(input?.multiple),
      addText: document.querySelector('[data-queue-add="module-root"]')?.textContent.trim() || '',
      existing: document.querySelectorAll('[data-upload-target="module-root"] .upload-tile').length,
    };
  })()`);
  checkEqual('工厂上传入口支持图片与视频混排', inputInfo, {
    accept: 'image/*,video/mp4,video/quicktime', multiple: true, addText: '添加图片或视频', existing: 1,
  });
  await setFiles('[data-file-add="module-root"]', [videoFile]);
  await waitFor('document.querySelectorAll("[data-upload-target=module-root] .upload-tile").length === 2', 15000);
  await waitFor('Boolean(document.querySelector(\'[data-upload-target="module-root"] .upload-tile[data-kind="video"][data-state="done"]\'))', 45000);
  const tileInfo = await page.evaluate(`(() => {
    const tile = document.querySelector('[data-upload-target="module-root"] .upload-tile[data-kind="video"]');
    const video = tile?.querySelector('video');
    return {
      kind: tile?.dataset.kind || '',
      state: tile?.dataset.state || '',
      tag: tile?.querySelector('.cover-tag')?.textContent.trim() || '',
      hasReplace: Boolean(tile?.querySelector('[data-queue-replace]')),
      src: video?.getAttribute('src') || '',
      poster: video?.getAttribute('poster') || '',
      muted: Boolean(video?.muted),
    };
  })()`);
  check('视频上传完成并生成封面与视频瓦片', tileInfo.kind === 'video' && tileInfo.state === 'done' && !tileInfo.hasReplace && tileInfo.muted, tileInfo);
  const videoId = /\/api\/mobile\/media\/([\w-]+)/.exec(tileInfo.src)?.[1] || '';
  check('视频媒体地址来自上传结果', Boolean(videoId), tileInfo.src);
  check('前端自动截帧后瓦片展示封面', tileInfo.poster.includes('/poster'), tileInfo.poster);
  await click('.upload-tile[data-kind="video"] [data-queue-preview]');
  await waitFor('document.querySelector("#dialog-title")?.textContent === "媒体预览" && Boolean(document.querySelector(".preview-video .mag-video video")) && !document.querySelector(".preview-video video[controls]")');
  const modalPlayer = await page.evaluate(`(() => {
    const player = document.querySelector('.preview-video .mag-video');
    const video = player?.querySelector('video');
    return {
      controls: video?.hasAttribute('controls') || false,
      playsinline: video?.hasAttribute('playsinline') || false,
      webkit: video?.hasAttribute('webkit-playsinline') || false,
      x5: video?.getAttribute('x5-video-player-type') || '',
      disablePip: video?.hasAttribute('disablepictureinpicture') || false,
      toggle: Boolean(player?.querySelector('[data-mag-video-toggle]')),
      mute: Boolean(player?.querySelector('[data-mag-video-mute]')),
      progress: Boolean(player?.querySelector('.mag-video-progress [data-mag-video-progress]')),
    };
  })()`);
  checkEqual('媒体预览使用无原生 controls 的杂志风播放器', modalPlayer, {
    controls: false, playsinline: true, webkit: true, x5: 'h5', disablePip: true, toggle: true, mute: true, progress: true,
  });
  await page.evaluate('document.querySelector("#dialog-root [data-dialog-close]")?.click()');
  await waitFor('!document.querySelector("#dialog-root .preview-video")');
  await click('[data-action="save-module"]');
  await waitFor('!document.querySelector(".sheet[data-sheet=module]") && document.querySelectorAll("[data-module-card]").length === 6', 15000);

  const homeAfterUpload = await api('/api/mobile/home');
  const savedFactory = homeAfterUpload.data.home.modules.factory;
  check('工厂保存保留原图片并追加视频（1 视频 + 图片 <= 3）',
    savedFactory.mediaIds.includes(videoId) && savedFactory.mediaIds.includes(factoryImage.id) && savedFactory.mediaIds.length === 2,
    savedFactory.mediaIds);
  const savedVideoAsset = homeAfterUpload.data.assets.find(asset => asset.id === videoId);
  checkEqual('后端视频资产记录 kind 与 hasPoster', savedVideoAsset && {
    kind: savedVideoAsset.kind, hasPoster: savedVideoAsset.hasPoster, contentType: savedVideoAsset.contentType,
  }, { kind: 'video', hasPoster: true, contentType: 'video/mp4' });
  const posterResponse = await fetch(`${base}/api/mobile/media/${videoId}/poster`, { headers: { Cookie: cookie } });
  const posterBytes = Buffer.from(await posterResponse.arrayBuffer());
  check('上传视频封面可通过 /poster 读取', posterResponse.status === 200 && posterResponse.headers.get('content-type')?.startsWith('image/') && posterBytes.length > 100,
    { status: posterResponse.status, type: posterResponse.headers.get('content-type'), bytes: posterBytes.length });

  // /m visitor preview: magazine player, no black-bar cover layout, snap tracks and autoplay.
  await click('[data-nav="home"]');
  await waitFor('document.querySelectorAll("[data-module-card]").length === 6 && !document.querySelector(".loading-state")');
  await click('[data-action="visitor-preview"]');
  await waitFor('Boolean(document.querySelector("#visitor-preview-root .visitor-preview .vp-hero"))', 15000);
  await waitFor('Boolean(document.querySelector(".visitor-preview .vp-factory .mag-video video"))', 15000);
  await waitFor('document.querySelector(".visitor-preview .vp-factory video")?.readyState >= 1', 15000);

  const previewPlayer = await page.evaluate(`(() => {
    const section = document.querySelector('.visitor-preview .vp-factory');
    const slide = section.querySelector('.vp-video-slide');
    const player = slide.querySelector('.mag-video');
    const video = player.querySelector('video');
    const slideRect = slide.getBoundingClientRect(), videoRect = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    return {
      controls: video.hasAttribute('controls'),
      playsinline: video.hasAttribute('playsinline'),
      webkit: video.hasAttribute('webkit-playsinline'),
      x5: video.getAttribute('x5-video-player-type'),
      disablePip: video.hasAttribute('disablepictureinpicture'),
      objectFit: style.objectFit,
      borderRadius: getComputedStyle(player).borderRadius,
      muted: video.muted,
      poster: video.getAttribute('poster') || '',
      aspect: slideRect.width / slideRect.height,
      fills: Math.abs(slideRect.width - videoRect.width) < 2 && Math.abs(slideRect.height - videoRect.height) < 2,
      playButton: getComputedStyle(player.querySelector('.mag-video-play')).opacity,
      progressHeight: getComputedStyle(player.querySelector('.mag-video-progress')).height,
      muteButton: Boolean(player.querySelector('.mag-video-mute')),
    };
  })()`);
  checkEqual('预览工厂视频：cover 铺满、无黑边、隐藏原生 controls、圆角 16:9',
    { controls: previewPlayer.controls, playsinline: previewPlayer.playsinline, webkit: previewPlayer.webkit,
      x5: previewPlayer.x5, disablePip: previewPlayer.disablePip, objectFit: previewPlayer.objectFit,
      muted: previewPlayer.muted, fills: previewPlayer.fills, progressHeight: previewPlayer.progressHeight,
      muteButton: previewPlayer.muteButton, borderRadius: previewPlayer.borderRadius },
    { controls: false, playsinline: true, webkit: true, x5: 'h5', disablePip: true, objectFit: 'cover',
      muted: true, fills: true, progressHeight: '2px', muteButton: true, borderRadius: '12px' });
  check('工厂视频容器为 16:9 且带 poster', Math.abs(previewPlayer.aspect - 16 / 9) < 0.05 && previewPlayer.poster.includes('/poster'),
    { aspect: previewPlayer.aspect, poster: previewPlayer.poster });
  check('暂停时显示居中半透明播放键', Number(previewPlayer.playButton) === 1, previewPlayer.playButton);

  await page.evaluate(`document.querySelector('.visitor-preview .vp-factory [data-mag-video-toggle]').click()`);
  await waitFor('Boolean(document.querySelector(".visitor-preview .vp-factory video")) && !document.querySelector(".visitor-preview .vp-factory video").paused', 5000);
  await pause(450);
  const playing = await page.evaluate(`(() => {
    const player = document.querySelector('.visitor-preview .vp-factory .mag-video');
    const video = player.querySelector('video');
    return {
      paused: video.paused,
      playingClass: player.classList.contains('is-playing'),
      playOpacity: getComputedStyle(player.querySelector('.mag-video-play')).opacity,
      progress: parseFloat(player.querySelector('[data-mag-video-progress]').style.width) || 0,
    };
  })()`);
  check('点击画面播放：播放键淡出且进度线前进', !playing.paused && playing.playingClass && Number(playing.playOpacity) < 0.15 && playing.progress > 0, playing);
  await page.evaluate(`document.querySelector('.visitor-preview .vp-factory [data-mag-video-mute]').click()`);
  await waitFor('document.querySelector(".visitor-preview .vp-factory video")?.muted === false');
  check('右下角静音图标可切换为有声', (await page.evaluate('document.querySelector(".visitor-preview .vp-factory video").muted')) === false);
  await page.evaluate(`document.querySelector('.visitor-preview .vp-factory [data-mag-video-mute]').click()`);
  await waitFor('document.querySelector(".visitor-preview .vp-factory video")?.muted === true');
  await page.evaluate(`document.querySelector('.visitor-preview .vp-factory [data-mag-video-toggle]').click()`);
  await waitFor('document.querySelector(".visitor-preview .vp-factory video")?.paused === true');

  const previewMotion = await page.evaluate(`(() => {
    const root = document.querySelector('#visitor-preview-root');
    const scroll = root.querySelector('.vp-scroll');
    const featuredWrap = root.querySelector('.vp-featured-carousel');
    const featuredStrip = root.querySelector('.vp-featured-strip');
    const cards = [...featuredStrip.querySelectorAll('.vp-featured-item')];
    const stripRect = featuredStrip.getBoundingClientRect();
    const firstRect = cards[0].getBoundingClientRect(), secondRect = cards[1].getBoundingClientRect();
    const mediaRect = cards[0].querySelector('.vp-slide').getBoundingClientRect();
    const categoryStrip = root.querySelector('.vp-category-strip');
    const categoryCards = [...categoryStrip.querySelectorAll('.vp-category-card')];
    const gallery = root.querySelector('.vp-factory-media .vp-gallery');
    const dots = [...root.querySelectorAll('.vp-featured-dots button')];
    return {
      scrollSnap: getComputedStyle(scroll).scrollSnapType,
      heroSnap: scroll.hasAttribute('data-hero-snap'),
      featuredSnap: getComputedStyle(featuredStrip).scrollSnapType,
      featuredAlign: getComputedStyle(cards[0]).scrollSnapAlign,
      featuredStop: getComputedStyle(cards[0]).scrollSnapStop,
      widthRatio: firstRect.width / stripRect.width,
      nextVisible: secondRect.left < stripRect.right && secondRect.left > firstRect.right,
      mediaRatio: mediaRect.width / mediaRect.height,
      categorySnap: getComputedStyle(categoryStrip).scrollSnapType,
      categoryAlignFirst: getComputedStyle(categoryCards[0]).scrollSnapAlign,
      categoryAlignSecond: getComputedStyle(categoryCards[1]).scrollSnapAlign,
      categoryStop: getComputedStyle(categoryCards[1]).scrollSnapStop,
      factorySnap: getComputedStyle(gallery).scrollSnapType,
      factoryStop: getComputedStyle(gallery.querySelector('.vp-video-slide')).scrollSnapStop,
      dotActiveWidth: parseFloat(getComputedStyle(dots[0], '::after').width),
      dotIdleWidth: parseFloat(getComputedStyle(dots[1], '::after').width),
      dotActiveRadius: parseFloat(getComputedStyle(dots[0], '::after').borderRadius),
    };
  })()`);
  check('预览首屏纵向轻吸附（边界轻贴合，非整页 mandatory）',
    previewMotion.heroSnap && !previewMotion.scrollSnap.includes('mandatory'), previewMotion);
  const previewBoundary = await page.evaluate(`(() => {
    const scroll = document.querySelector('.visitor-preview .vp-scroll');
    const hero = scroll.querySelector('.vp-hero'), next = hero.nextElementSibling;
    const boundary = next.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
    scroll.scrollTop = boundary - 24;
    return boundary;
  })()`);
  await pause(900);
  const previewSettled = await page.evaluate(`document.querySelector('.visitor-preview .vp-scroll').scrollTop`);
  check('预览首屏边界轻吸附生效', Math.abs(previewSettled - previewBoundary) <= 3, { previewBoundary, previewSettled });
  check('预览主打款式/分类/工厂轮播强吸附且主打卡 76%–80%、3:4、露出下一张边缘',
    previewMotion.featuredSnap === 'x mandatory' && previewMotion.featuredAlign === 'center' &&
    previewMotion.featuredStop === 'always' && previewMotion.widthRatio >= 0.76 && previewMotion.widthRatio <= 0.80 &&
    previewMotion.nextVisible && Math.abs(previewMotion.mediaRatio - 0.75) < 0.015 &&
    previewMotion.categorySnap === 'x mandatory' && previewMotion.categoryAlignFirst === 'start' &&
    previewMotion.categoryAlignSecond === 'center' && previewMotion.categoryStop === 'always' &&
    previewMotion.factorySnap === 'x mandatory' && previewMotion.factoryStop === 'always', previewMotion);
  check('预览圆点为当前细长胶囊 + 其余小点',
    previewMotion.dotActiveWidth > previewMotion.dotIdleWidth && previewMotion.dotActiveWidth >= 12 && previewMotion.dotIdleWidth <= 7,
    previewMotion);

  // Autoplay: featured advances after ~4s when visible; drag pauses; release resumes after 4.5s.
  await page.evaluate(`document.querySelector('.visitor-preview .vp-featured-carousel').scrollIntoView({ block: 'center' })`);
  await pause(300);
  const featuredInitial = Number(await page.evaluate(`document.querySelector('.visitor-preview .vp-featured-carousel').dataset.activeIndex`));
  const featuredExpected = (featuredInitial + 1) % 2;
  await waitFor(`document.querySelector('.visitor-preview .vp-featured-carousel').dataset.activeIndex === ${JSON.stringify(String(featuredExpected))}`, 7500);
  await pause(900);
  const featuredAdvanced = await page.evaluate(`(() => {
    const wrap = document.querySelector('.visitor-preview .vp-featured-carousel');
    return { index: wrap.dataset.activeIndex, pressed: [...wrap.querySelectorAll('.vp-dots button')].map(button => button.getAttribute('aria-pressed')), scrollLeft: wrap.querySelector('.vp-featured-strip').scrollLeft };
  })()`);
  check('预览主打款式 4000ms 自动轮播并同步圆点', featuredAdvanced.index === String(featuredExpected) &&
    featuredAdvanced.pressed.join(',') === (featuredExpected === 1 ? 'false,true' : 'true,false') &&
    (featuredExpected === 1 ? featuredAdvanced.scrollLeft > 0 : featuredAdvanced.scrollLeft < 5), featuredAdvanced);
  const pausedIndex = featuredAdvanced.index;
  await page.evaluate(`(() => {
    const wrap = document.querySelector('.visitor-preview .vp-featured-carousel');
    wrap.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'touch' }));
  })()`);
  await pause(5000);
  const duringDrag = await page.evaluate(`document.querySelector('.visitor-preview .vp-featured-carousel').dataset.activeIndex`);
  check('用户触摸/拖拽时轮播立即暂停', duringDrag === pausedIndex, { duringDrag, pausedIndex });
  await page.evaluate(`(() => {
    const wrap = document.querySelector('.visitor-preview .vp-featured-carousel');
    wrap.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'touch' }));
  })()`);
  await waitFor(`document.querySelector('.visitor-preview .vp-featured-carousel').dataset.activeIndex !== ${JSON.stringify(duringDrag)}`, 7000);
  check('松手延迟 4500ms 后恢复自动轮播', true);

  // Playing video locks the factory carousel so autoplay does not switch away.
  await page.evaluate(`document.querySelector('.visitor-preview .vp-factory').scrollIntoView({ block: 'center' })`);
  await pause(300);
  if (await page.evaluate('document.querySelector(".visitor-preview .vp-factory video").paused')) {
    await page.evaluate(`document.querySelector('.visitor-preview .vp-factory [data-mag-video-toggle]').click()`);
  }
  await waitFor('!document.querySelector(".visitor-preview .vp-factory video").paused', 5000);
  const factoryIndex = await page.evaluate(`document.querySelector('.visitor-preview .vp-factory-media').dataset.activeIndex`);
  await pause(5200);
  const factoryLocked = await page.evaluate(`document.querySelector('.visitor-preview .vp-factory-media').dataset.activeIndex`);
  check('当前轮播页视频播放时锁定不自动切走', factoryLocked === factoryIndex, { factoryIndex, factoryLocked });
  await page.screenshot(join(outputDir, 'preview-factory-video-390.png'));
  await page.evaluate(`document.querySelector('.visitor-preview .vp-factory [data-mag-video-toggle]').click()`);
  await waitFor('document.querySelector(".visitor-preview .vp-factory video").paused === true');

  // Public /c page shares the player, snap, dots and autoplay behavior.
  await page.navigate(`${base}/c/${slug}`);
  await waitFor('Boolean(document.querySelector(".home-view .hero")) && Boolean(document.querySelector(".home-view .home-featured"))', 15000);
  await waitFor('Boolean(document.querySelector(".home-factory .mag-video video"))', 15000);
  await waitFor('document.querySelector(".home-factory .mag-video video")?.readyState >= 1', 15000);
  const visitorPage = await page.evaluate(`(() => {
    const htmlStyle = getComputedStyle(document.documentElement);
    const featured = document.querySelector('.featured-strip');
    const cards = [...featured.querySelectorAll('.featured-card')];
    const stripRect = featured.getBoundingClientRect(), firstRect = cards[0].getBoundingClientRect(), secondRect = cards[1].getBoundingClientRect();
    const mediaRect = cards[0].querySelector('.featured-media').getBoundingClientRect();
    const category = document.querySelector('.category-strip');
    const factoryStrip = document.querySelector('.factory-strip');
    const player = document.querySelector('.home-factory .mag-video');
    const slide = player.closest('.factory-slide');
    const slideRect = slide.getBoundingClientRect();
    const video = player.querySelector('video');
    const videoRect = video.getBoundingClientRect();
    const featuredDots = [...document.querySelectorAll('.featured-dots .dot')];
    const factoryDots = [...document.querySelectorAll('.factory-dots .dot')];
    return {
      htmlSnap: document.documentElement.classList.contains('home-snap'),
      snapType: htmlStyle.scrollSnapType,
      featuredSnap: getComputedStyle(featured).scrollSnapType,
      featuredAlign: getComputedStyle(cards[0]).scrollSnapAlign,
      featuredStop: getComputedStyle(cards[0]).scrollSnapStop,
      widthRatio: firstRect.width / stripRect.width,
      nextVisible: secondRect.left < stripRect.right && secondRect.left > firstRect.right,
      mediaRatio: mediaRect.width / mediaRect.height,
      categorySnap: getComputedStyle(category).scrollSnapType,
      categoryAlignFirst: getComputedStyle(category.querySelector('.category-card')).scrollSnapAlign,
      categoryAlignSecond: getComputedStyle(category.querySelectorAll('.category-card')[1]).scrollSnapAlign,
      factorySnap: getComputedStyle(factoryStrip).scrollSnapType,
      factoryStop: getComputedStyle(slide).scrollSnapStop,
      factoryAspect: slideRect.width / slideRect.height,
      controls: video.hasAttribute('controls'),
      playsinline: video.hasAttribute('playsinline'),
      webkit: video.hasAttribute('webkit-playsinline'),
      x5: video.getAttribute('x5-video-player-type'),
      disablePip: video.hasAttribute('disablepictureinpicture'),
      objectFit: getComputedStyle(video).objectFit,
      fills: Math.abs(slideRect.width - videoRect.width) < 2 && Math.abs(slideRect.height - videoRect.height) < 2,
      muted: video.muted,
      poster: video.getAttribute('poster') || '',
      playButton: Boolean(player.querySelector('.mag-video-play')),
      muteButton: Boolean(player.querySelector('.mag-video-mute')),
      progressHeight: getComputedStyle(player.querySelector('.mag-video-progress')).height,
      featuredDotActive: parseFloat(getComputedStyle(featuredDots[0], '::after').width),
      featuredDotIdle: parseFloat(getComputedStyle(featuredDots[1], '::after').width),
      factoryDotActive: parseFloat(getComputedStyle(factoryDots[0], '::after').width),
      factoryDotIdle: parseFloat(getComputedStyle(factoryDots[1], '::after').width),
      autoplayWrappers: document.querySelectorAll('.home-view [data-autoplay="4000"]').length,
    };
  })()`);
  check('访客 H5 首屏纵向轻吸附 + 横向强吸附/78%/3:4/下张露边',
    visitorPage.htmlSnap && !visitorPage.snapType.includes('mandatory') && visitorPage.featuredSnap === 'x mandatory' &&
    visitorPage.featuredAlign === 'center' && visitorPage.featuredStop === 'always' &&
    visitorPage.widthRatio >= 0.76 && visitorPage.widthRatio <= 0.80 && visitorPage.nextVisible &&
    Math.abs(visitorPage.mediaRatio - 0.75) < 0.015 && visitorPage.categorySnap === 'x mandatory' &&
    visitorPage.categoryAlignFirst === 'start' && visitorPage.categoryAlignSecond === 'center' &&
    visitorPage.factorySnap === 'x mandatory' && visitorPage.factoryStop === 'always', visitorPage);
  const visitorBoundary = await page.evaluate(`(() => {
    const hero = document.querySelector('.home-view > .hero'), next = hero.nextElementSibling;
    const boundary = next.getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, boundary - 24);
    return boundary;
  })()`);
  await pause(900);
  const visitorSettled = await page.evaluate('window.scrollY');
  check('访客 H5 首屏边界轻吸附生效', Math.abs(visitorSettled - visitorBoundary) <= 3, { visitorBoundary, visitorSettled });
  await page.evaluate('window.scrollTo(0, 0)');
  await pause(200);
  check('访客 H5 工厂视频使用杂志播放器、16:9 cover 无黑边并带 poster',
    visitorPage.factoryAspect > 1.70 && visitorPage.factoryAspect < 1.85 && !visitorPage.controls &&
    visitorPage.playsinline && visitorPage.webkit && visitorPage.x5 === 'h5' && visitorPage.disablePip &&
    visitorPage.objectFit === 'cover' && visitorPage.fills && visitorPage.muted &&
    visitorPage.poster.includes('/poster') && visitorPage.playButton && visitorPage.muteButton &&
    visitorPage.progressHeight === '2px', visitorPage);
  check('访客 H5 主打与工厂圆点为细长胶囊 + 小点',
    visitorPage.featuredDotActive > visitorPage.featuredDotIdle && visitorPage.featuredDotActive >= 12 &&
    visitorPage.factoryDotActive > visitorPage.factoryDotIdle && visitorPage.factoryDotActive >= 12,
    visitorPage);
  await page.evaluate(`document.querySelector('.home-factory [data-mag-video-toggle]').click()`);
  await waitFor('!document.querySelector(".home-factory video").paused', 5000);
  await pause(450);
  const visitorPlaying = await page.evaluate(`(() => {
    const player = document.querySelector('.home-factory .mag-video');
    const video = player.querySelector('video');
    return {
      paused: video.paused,
      opacity: getComputedStyle(player.querySelector('.mag-video-play')).opacity,
      progress: parseFloat(player.querySelector('[data-mag-video-progress]').style.width) || 0,
    };
  })()`);
  check('访客 H5 点击播放后播放键淡出且进度线前进',
    !visitorPlaying.paused && Number(visitorPlaying.opacity) < 0.15 && visitorPlaying.progress > 0, visitorPlaying);
  await page.evaluate(`document.querySelector('.home-factory [data-mag-video-toggle]').click()`);
  await waitFor('document.querySelector(".home-factory video").paused === true');
  await page.evaluate(`document.querySelector('.featured-carousel').scrollIntoView({ block: 'center' })`);
  await pause(300);
  const visitorFeaturedInitial = Number(await page.evaluate(`document.querySelector('.featured-carousel').dataset.activeIndex`));
  const visitorExpected = (visitorFeaturedInitial + 1) % 2;
  await waitFor(`document.querySelector('.featured-carousel').dataset.activeIndex === ${JSON.stringify(String(visitorExpected))}`, 7500);
  await pause(900);
  const visitorAdvanced = await page.evaluate(`(() => {
    const wrap = document.querySelector('.featured-carousel');
    return { index: wrap.dataset.activeIndex, pressed: [...wrap.querySelectorAll('.featured-dots button')].map(button => button.getAttribute('aria-pressed')), scrollLeft: wrap.querySelector('.featured-strip').scrollLeft };
  })()`);
  check('访客 H5 主打款式 4000ms 自动轮播并同步圆点',
    visitorAdvanced.index === String(visitorExpected) &&
    visitorAdvanced.pressed.join(',') === (visitorExpected === 1 ? 'false,true' : 'true,false') &&
    (visitorExpected === 1 ? visitorAdvanced.scrollLeft > 0 : visitorAdvanced.scrollLeft < 5), visitorAdvanced);
  await page.screenshot(join(outputDir, 'visitor-home-390.png'));
  checkEqual('无头浏览器页面无未捕获异常', page.exceptions, []);

  await writeFile(join(outputDir, 'results.json'), JSON.stringify({ passed: true, checks }, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ passed: true, checks: checks.length }) + '\n');
} finally {
  try { await page?.close(); } catch {}
  try { await browser.close(); } catch {}
  try { await service?.close(); } catch {}
  try {
    const absolute = resolve(tempDir), prefix = resolve(tmpdir()) + sep;
    if (absolute.startsWith(prefix) && absolute.slice(prefix.length).startsWith('mobile-video-home-')) {
      await rm(absolute, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    }
  } catch {}
}
