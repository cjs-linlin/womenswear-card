// Canvas poster renderer (750 x 1200 PNG) for the merchant mobile workbench.
// Uses the shared QR generator from /admin/qr-code.js and mobile media routes only.
import { qrSvg } from '/admin/qr-code.js';

export const MOBILE_POSTER_WIDTH = 750;
export const MOBILE_POSTER_HEIGHT = 1200;
export const MOBILE_POSTER_STYLES = Object.freeze(['minimal', 'gallery', 'single']);
const POSTER_QR = Object.freeze({
  x: 500, y: 936, size: 200,
  cardX: 480, cardY: 916, cardWidth: 240, cardHeight: 240,
});
const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const font = (weight, size) => `${weight} ${size}px ${FONT_STACK}`;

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
  const svg = qrSvg(url).replace('<svg ', '<svg width="200" height="200" ');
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

function fitText(ctx, value, maxWidth) {
  const chars = Array.from(String(value ?? ''));
  let result = chars.join('');
  if (ctx.measureText(result).width <= maxWidth) return result;
  while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxWidth) chars.pop();
  return chars.join('') + '…';
}

function wrapLines(ctx, value, maxWidth, maxLines) {
  const chars = Array.from(String(value ?? ''));
  const lines = [];
  let index = 0;
  while (index < chars.length && lines.length < maxLines) {
    let line = '';
    while (index < chars.length) {
      const next = line + chars[index];
      if (line && ctx.measureText(next).width > maxWidth) break;
      line = next;
      index++;
    }
    lines.push(line);
  }
  if (index < chars.length && lines.length) {
    let last = Array.from(lines[lines.length - 1]);
    while (last.length > 1 && ctx.measureText(last.join('') + '…').width > maxWidth) last.pop();
    lines[lines.length - 1] = last.join('') + '…';
  }
  return lines;
}

function drawQr(ctx, qrImage) {
  const { x, y, size, cardX, cardY, cardWidth, cardHeight } = POSTER_QR;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  roundRectPath(ctx, cardX, cardY, cardWidth, cardHeight, 16);
  ctx.fill();
  if (qrImage) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrImage, x, y, size, size);
  }
  ctx.restore();
}

function drawCaption(ctx, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = font(400, 22);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('扫码查看名片', POSTER_QR.x + POSTER_QR.size / 2, 1182);
  ctx.restore();
}

function drawDivider(ctx, x, y, width, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, width, 1);
  ctx.restore();
}

function drawTextBlock(ctx, { x, y, maxWidth, brandName, englishName, slogan, nameColor, englishColor, sloganColor, nameSize = 40, englishSize = 18, sloganSize = 22, sloganLines = 2 }) {
  let baseline = y;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = nameColor;
  ctx.font = font(600, nameSize);
  ctx.fillText(fitText(ctx, brandName, maxWidth), x, baseline);
  baseline += englishSize + 12;
  if (englishName) {
    ctx.fillStyle = englishColor;
    ctx.font = font(400, englishSize);
    ctx.fillText(fitText(ctx, englishName, maxWidth), x, baseline);
    baseline += sloganSize + 10;
  }
  if (slogan) {
    ctx.fillStyle = sloganColor;
    ctx.font = font(400, sloganSize);
    for (const line of wrapLines(ctx, slogan, maxWidth, sloganLines)) {
      ctx.fillText(line, x, baseline);
      baseline += sloganSize + 10;
    }
  }
  ctx.restore();
}

function drawMinimal(ctx, data, images, qrImage) {
  const { brandName, englishName, slogan } = data;
  const heroImage = images[0];
  ctx.fillStyle = '#171717';
  ctx.fillRect(0, 0, MOBILE_POSTER_WIDTH, 900);
  if (heroImage) {
    drawCover(ctx, heroImage, 0, 0, MOBILE_POSTER_WIDTH, 900);
    ctx.fillStyle = verticalGradient(ctx, 540, 360, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.42)']]);
    ctx.fillRect(0, 540, MOBILE_POSTER_WIDTH, 360);
  } else {
    ctx.fillStyle = verticalGradient(ctx, 0, 900, [[0, '#3f3d38'], [1, '#151515']]);
    ctx.fillRect(0, 0, MOBILE_POSTER_WIDTH, 900);
  }
  ctx.fillStyle = '#f7f6f2';
  ctx.fillRect(0, 900, MOBILE_POSTER_WIDTH, MOBILE_POSTER_HEIGHT - 900);
  drawTextBlock(ctx, {
    x: 48, y: 986, maxWidth: 390, brandName, englishName, slogan,
    nameColor: '#161616', englishColor: '#7b7a75', sloganColor: '#4f4e4a',
    nameSize: 42, englishSize: 18, sloganSize: 22, sloganLines: 2,
  });
  drawQr(ctx, qrImage);
  drawCaption(ctx, '#777570');
}

function drawGallery(ctx, data, images, qrImage) {
  const { brandName, englishName } = data;
  ctx.fillStyle = '#f0efeb';
  ctx.fillRect(0, 0, MOBILE_POSTER_WIDTH, MOBILE_POSTER_HEIGHT);
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#171717';
  ctx.font = font(600, 40);
  ctx.fillText(fitText(ctx, brandName, 654), 48, 94);
  if (englishName) {
    ctx.fillStyle = '#7d7c77';
    ctx.font = font(400, 18);
    ctx.fillText(fitText(ctx, englishName, 654), 49, 128);
  }
  ctx.restore();
  drawDivider(ctx, 48, 152, 654, '#d3d1cb');
  const frames = [
    { x: 48, y: 178 }, { x: 363, y: 178 }, { x: 48, y: 532 }, { x: 363, y: 532 },
  ];
  const frameWidth = 315, frameHeight = 332, inset = 10;
  frames.forEach((frame, index) => {
    ctx.save();
    ctx.fillStyle = 'rgba(23, 23, 23, 0.08)';
    ctx.fillRect(frame.x + 5, frame.y + 5, frameWidth, frameHeight);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(frame.x, frame.y, frameWidth, frameHeight);
    const image = images[index];
    const innerX = frame.x + inset, innerY = frame.y + inset;
    const innerWidth = frameWidth - inset * 2, innerHeight = frameHeight - inset * 2;
    if (image) drawCover(ctx, image, innerX, innerY, innerWidth, innerHeight);
    else {
      ctx.fillStyle = verticalGradient(ctx, innerY, innerHeight, [[0, '#dcdad4'], [1, '#c8c5be']]);
      ctx.fillRect(innerX, innerY, innerWidth, innerHeight);
    }
    ctx.restore();
  });
  ctx.fillStyle = '#171717';
  ctx.fillRect(0, 900, MOBILE_POSTER_WIDTH, MOBILE_POSTER_HEIGHT - 900);
  drawTextBlock(ctx, {
    x: 48, y: 984, maxWidth: 390, brandName, englishName, slogan: data.slogan,
    nameColor: '#f5f4f1', englishColor: '#b8b6b1', sloganColor: '#d5d3ce',
    nameSize: 40, englishSize: 18, sloganSize: 20, sloganLines: 2,
  });
  drawQr(ctx, qrImage);
  drawCaption(ctx, '#a9a7a2');
}

function drawSingle(ctx, data, images, qrImage) {
  const { brandName, englishName, slogan, productName, productSku } = data;
  ctx.fillStyle = '#161616';
  ctx.fillRect(0, 0, MOBILE_POSTER_WIDTH, MOBILE_POSTER_HEIGHT);
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#b9b7b2';
  ctx.font = font(500, 22);
  ctx.fillText('单品推荐', 64, 56);
  ctx.restore();
  const image = images[0];
  ctx.save();
  ctx.fillStyle = '#232220';
  ctx.fillRect(64, 84, 622, 716);
  if (image) drawCover(ctx, image, 64, 84, 622, 716);
  else {
    ctx.fillStyle = verticalGradient(ctx, 84, 716, [[0, '#3a3833'], [1, '#1d1c1a']]);
    ctx.fillRect(64, 84, 622, 716);
  }
  ctx.restore();
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f5f4f1';
  ctx.font = font(600, 36);
  ctx.fillText(fitText(ctx, productName, 622), 64, 858);
  if (productSku) {
    ctx.fillStyle = '#a9a7a2';
    ctx.font = font(400, 20);
    ctx.fillText(fitText(ctx, '款号 · ' + productSku, 622), 65, 896);
  }
  ctx.restore();
  drawTextBlock(ctx, {
    x: 48, y: 988, maxWidth: 390, brandName, englishName, slogan,
    nameColor: '#f5f4f1', englishColor: '#b3b1ac', sloganColor: '#cfcdc8',
    nameSize: 34, englishSize: 18, sloganSize: 20, sloganLines: 2,
  });
  drawQr(ctx, qrImage);
  drawCaption(ctx, '#9d9b96');
}

export async function buildMobileCardPoster({ style = 'minimal', slug, url, home, contact, merchantName = '', products = [] }) {
  const canvas = document.createElement('canvas');
  canvas.width = MOBILE_POSTER_WIDTH;
  canvas.height = MOBILE_POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前设备不支持生成海报。');
  const safeStyle = MOBILE_POSTER_STYLES.includes(style) ? style : 'minimal';
  const hero = home?.modules?.hero || {};
  const featuredItems = list(home?.modules?.featured?.items);
  const productList = list(products);
  const mediaUrl = id => '/api/mobile/media/' + encodeURIComponent(id);
  let sources;
  if (safeStyle === 'minimal') {
    sources = [firstMedia(hero)];
  } else if (safeStyle === 'single') {
    sources = [firstMedia(productList[0]) || firstMedia(hero)];
  } else {
    const ids = [];
    const add = id => { if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id); };
    add(firstMedia(hero));
    for (const item of featuredItems) add(firstMedia(item));
    for (const product of productList) add(firstMedia(product));
    sources = ids.slice(0, 4);
  }
  const posterUrl = text(url) || (location.origin + '/c/' + encodeURIComponent(slug || ''));
  let qrImage = null;
  try { qrImage = await loadImage(qrSource(posterUrl)); } catch { qrImage = null; }
  const images = await Promise.all(sources.map(id => loadImage(id ? mediaUrl(id) : null)));
  const brandName = text(hero.name) || text(merchantName) || '名片';
  const data = {
    brandName,
    englishName: text(hero.englishName),
    slogan: text(hero.slogan) || text(hero.description),
    productName: text(productList[0]?.name) || text(hero.name) || brandName,
    productSku: text(productList[0]?.sku),
    contactName: text(contact?.name),
  };
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (safeStyle === 'gallery') drawGallery(ctx, data, images, qrImage);
  else if (safeStyle === 'single') drawSingle(ctx, data, images, qrImage);
  else drawMinimal(ctx, data, images, qrImage);
  return canvas.toDataURL('image/png');
}
