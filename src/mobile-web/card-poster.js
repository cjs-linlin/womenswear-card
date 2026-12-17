// Canvas poster renderer (750 x 1200 PNG) for the merchant mobile workbench.
// Uses the shared QR generator from /admin/qr-code.js and mobile media routes only.
import { qrSvg } from '/admin/qr-code.js';

// --- shared poster drawing (kept identical in card-poster.js and visitor-poster.js) ---
export const POSTER_WIDTH = 750;
export const POSTER_HEIGHT = 1200;
export const POSTER_STYLES = Object.freeze(['minimal', 'gallery', 'single']);

export const POSTER_FONTS = Object.freeze({
  serif: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif',
  sans: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif',
  latin: '"Inter", "Helvetica Neue", "Segoe UI", Arial, sans-serif',
});
const font = (weight, size, stack) => `${weight} ${size}px ${stack}`;

export const POSTER_QR_CARDS = Object.freeze({
  minimal: Object.freeze({ x: 558, y: 1008, width: 144, height: 144, inner: Object.freeze({ x: 568, y: 1018, width: 124, height: 124 }) }),
  gallery: Object.freeze({ x: 574, y: 1024, width: 128, height: 128, inner: Object.freeze({ x: 584, y: 1034, width: 108, height: 108 }) }),
  single: Object.freeze({ x: 574, y: 1028, width: 128, height: 128, inner: Object.freeze({ x: 584, y: 1038, width: 108, height: 108 }) }),
});
const GALLERY_CONTENT = Object.freeze({ x: 48, y: 192, width: 654, height: 764 });

const text = value => typeof value === 'string' ? value.trim() : '';
const list = value => Array.isArray(value) ? value : [];
const firstMedia = value => list(value?.mediaIds).find(id => typeof id === 'string' && id) || '';

function loadImage(source, timeoutMs = 6000) {
  return new Promise(resolve => {
    if (!source) { resolve(null); return; }
    const image = new Image();
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    image.onload = () => finish(image.naturalWidth > 0 && image.naturalHeight > 0 ? image : null);
    image.onerror = () => finish(null);
    image.src = source;
  });
}

function qrSource(url) {
  const svg = qrSvg(url, { dark: '#0C0C0C' }).replace('<svg ', '<svg width="490" height="490" ');
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function roundRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function verticalGradient(ctx, y, height, stops) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function drawCover(ctx, image, x, y, width, height) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
  ctx.restore();
}

function trackedWidth(ctx, value, spacing) {
  const chars = Array.from(String(value ?? ''));
  if (!chars.length) return 0;
  let width = 0;
  for (const character of chars) width += ctx.measureText(character).width + spacing;
  return width - spacing;
}

export function fitTrackedText(ctx, value, spacing = 0, maxWidth = 0) {
  const chars = Array.from(String(value ?? ''));
  if (!maxWidth || trackedWidth(ctx, chars.join(''), spacing) <= maxWidth) return chars.join('');
  while (chars.length > 1 && trackedWidth(ctx, chars.join('') + '…', spacing) > maxWidth) chars.pop();
  return chars.join('') + '…';
}

export function drawTrackedText(ctx, value, x, y, spacing = 0, align = 'left', maxWidth = 0) {
  if (!value) return 0;
  const fitted = fitTrackedText(ctx, value, spacing, maxWidth);
  const chars = Array.from(fitted);
  const width = trackedWidth(ctx, fitted, spacing);
  let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (const character of chars) {
    ctx.fillText(character, cursor, y);
    cursor += ctx.measureText(character).width + spacing;
  }
  ctx.restore();
  return width;
}

function drawText(ctx, value, { x, y, weight, size, stack, color, spacing = 0, align = 'left', maxWidth = 0, alpha = 1 }) {
  if (!value) return;
  ctx.save();
  ctx.font = font(weight, size, stack);
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  drawTrackedText(ctx, value, x, y, spacing, align, maxWidth);
  ctx.restore();
}

function drawRule(ctx, x, y, width, height, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, width, height);
  ctx.restore();
}

function drawPlaceholder(ctx, rect, top, bottom) {
  ctx.save();
  ctx.fillStyle = verticalGradient(ctx, rect.y, rect.height, [[0, top], [1, bottom]]);
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

function drawQrCard(ctx, qrImage, card) {
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  roundRectPath(ctx, card.x, card.y, card.width, card.height, 8);
  ctx.fill();
  if (qrImage) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrImage, card.inner.x, card.inner.y, card.inner.width, card.inner.height);
  }
  ctx.restore();
}

export function galleryImageLayout(count) {
  const total = Math.max(0, Math.min(3, Number(count) || 0));
  if (total >= 3) return [
    Object.freeze({ x: 48, y: 192, width: 406, height: 764 }),
    Object.freeze({ x: 464, y: 192, width: 238, height: 376 }),
    Object.freeze({ x: 464, y: 578, width: 238, height: 378 }),
  ];
  if (total === 2) return [
    Object.freeze({ x: 48, y: 192, width: 406, height: 764 }),
    Object.freeze({ x: 464, y: 192, width: 238, height: 764 }),
  ];
  return [Object.freeze({ ...GALLERY_CONTENT })];
}

export function posterSources(style, hero, featuredItems, productList) {
  if (style === 'minimal') return [firstMedia(hero)];
  if (style === 'single') return [firstMedia(productList?.[0]) || firstMedia(hero)];
  const ids = [];
  const add = id => { if (typeof id === 'string' && id && !ids.includes(id) && ids.length < 3) ids.push(id); };
  add(firstMedia(hero));
  for (const item of list(featuredItems)) add(firstMedia(item));
  for (const product of list(productList)) add(firstMedia(product));
  return ids;
}

function drawMinimal(ctx, data, images, qrImage) {
  ctx.save();
  ctx.fillStyle = '#1A1A1A';
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  const heroImage = images[0];
  if (heroImage) drawCover(ctx, heroImage, 0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  else drawPlaceholder(ctx, { x: 0, y: 0, width: POSTER_WIDTH, height: POSTER_HEIGHT }, '#3f3d38', '#151515');
  ctx.fillStyle = verticalGradient(ctx, 840, 360, [[0, '#0C0C0C00'], [1, '#0C0C0CC7']]);
  ctx.fillRect(0, 840, POSTER_WIDTH, 360);
  ctx.restore();
  if (data.englishName) {
    drawText(ctx, data.englishName, { x: 375, y: 48, weight: 500, size: 22, stack: POSTER_FONTS.latin, color: '#FFFFFF', spacing: 5.2, align: 'center', maxWidth: 654, alpha: 0.92 });
  }
  drawText(ctx, data.brandName, { x: 48, y: 1040, weight: 400, size: 64, stack: POSTER_FONTS.serif, color: '#FFFFFF', spacing: 2, maxWidth: 480 });
  drawRule(ctx, 48, 1142, 64, 2, '#FFFFFF');
  drawQrCard(ctx, qrImage, POSTER_QR_CARDS.minimal);
}

function drawGallery(ctx, data, images, qrImage) {
  ctx.save();
  ctx.fillStyle = '#F7F5F0';
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  ctx.restore();
  drawText(ctx, data.brandName, { x: 48, y: 56, weight: 400, size: 56, stack: POSTER_FONTS.serif, color: '#181818', spacing: 1, maxWidth: 350 });
  if (data.englishName) {
    drawText(ctx, data.englishName, { x: 702, y: 88, weight: 500, size: 22, stack: POSTER_FONTS.latin, color: '#737373', spacing: 4.8, align: 'right', maxWidth: 280 });
  }
  drawRule(ctx, 48, 158, 654, 2, '#DDD9D0');
  const loaded = images.filter(Boolean).slice(0, 3);
  if (!loaded.length) {
    drawPlaceholder(ctx, GALLERY_CONTENT, '#E7E3DA', '#DDD8CD');
  } else {
    const rects = galleryImageLayout(loaded.length);
    loaded.forEach((image, index) => {
      const rect = rects[index];
      if (rect) drawCover(ctx, image, rect.x, rect.y, rect.width, rect.height);
    });
  }
  drawRule(ctx, 48, 988, 654, 2, '#DDD9D0');
  if (data.address) {
    drawText(ctx, data.address, { x: 48, y: 1070, weight: 400, size: 20, stack: POSTER_FONTS.sans, color: '#8A857C', spacing: 2, maxWidth: 500 });
  }
  drawQrCard(ctx, qrImage, POSTER_QR_CARDS.gallery);
}

function drawSingle(ctx, data, images, qrImage) {
  ctx.save();
  ctx.fillStyle = '#F9F8F6';
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  ctx.restore();
  drawText(ctx, '单品推荐', { x: 48, y: 48, weight: 500, size: 22, stack: POSTER_FONTS.sans, color: '#555555', spacing: 2, maxWidth: 340 });
  if (data.englishName) {
    drawText(ctx, data.englishName, { x: 702, y: 48, weight: 500, size: 22, stack: POSTER_FONTS.latin, color: '#555555', spacing: 4.8, align: 'right', maxWidth: 280 });
  }
  drawRule(ctx, 48, 100, 654, 2, '#E2DFD9');
  const productImage = images[0];
  if (productImage) drawCover(ctx, productImage, 48, 116, 654, 872);
  else drawPlaceholder(ctx, { x: 48, y: 116, width: 654, height: 872 }, '#E9E6DF', '#DDD8CD');
  if (data.productName) {
    drawText(ctx, data.productName, { x: 48, y: 1028, weight: 400, size: 48, stack: POSTER_FONTS.serif, color: '#181818', spacing: 1, maxWidth: 500 });
  }
  drawText(ctx, data.brandName, { x: 48, y: 1104, weight: 400, size: 22, stack: POSTER_FONTS.sans, color: '#888888', spacing: 3, maxWidth: 500 });
  drawQrCard(ctx, qrImage, POSTER_QR_CARDS.single);
}

function drawPoster(ctx, style, data, images, qrImage) {
  if (style === 'gallery') drawGallery(ctx, data, images, qrImage);
  else if (style === 'single') drawSingle(ctx, data, images, qrImage);
  else drawMinimal(ctx, data, images, qrImage);
}

async function renderPoster({ style = 'minimal', slug = '', url = '', brandName = '', englishName = '', address = '', productName = '', hero = {}, featuredItems = [], productList = [], mediaUrl }) {
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前设备不支持生成海报。');
  const safeStyle = POSTER_STYLES.includes(style) ? style : 'minimal';
  const posterUrl = text(url) || (location.origin + '/c/' + encodeURIComponent(slug || ''));
  let qrImage = null;
  try { qrImage = await loadImage(qrSource(posterUrl)); } catch { qrImage = null; }
  const sources = posterSources(safeStyle, hero, featuredItems, productList);
  const images = await Promise.all(sources.map(id => loadImage(id ? mediaUrl(id) : null)));
  const data = {
    brandName: text(brandName) || '名片',
    englishName: text(englishName).toUpperCase(),
    address: text(address),
    productName: text(productName),
  };
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawPoster(ctx, safeStyle, data, images, qrImage);
  return canvas.toDataURL('image/png');
}
// --- end shared poster drawing ---

export const MOBILE_POSTER_WIDTH = POSTER_WIDTH;
export const MOBILE_POSTER_HEIGHT = POSTER_HEIGHT;
export const MOBILE_POSTER_STYLES = POSTER_STYLES;

export async function buildMobileCardPoster({ style = 'minimal', slug, url, home, contact, merchantName = '', products = [] }) {
  const hero = home?.modules?.hero || {};
  const productList = list(products);
  return renderPoster({
    style, slug, url,
    brandName: text(hero.name) || text(merchantName),
    englishName: text(hero.englishName),
    address: text(contact?.address),
    productName: text(productList[0]?.name),
    hero,
    featuredItems: list(home?.modules?.featured?.items),
    productList,
    mediaUrl: id => '/api/mobile/media/' + encodeURIComponent(id),
  });
}
