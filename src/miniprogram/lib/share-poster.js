const WIDTH = 720;
const HEIGHT = 1120;

function assertCurrent(current) {
  if (current()) return;
  const error = new Error('海报操作已结束。');
  error.code = 'poster_scope_ended';
  throw error;
}

function posterCall(run, message, current) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { assertCurrent(current); } catch (cancelled) { reject(cancelled); return; }
      if (error) {
        const failure = new Error(message);
        failure.errMsg = error.errMsg || error.message || '';
        reject(failure);
      } else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('timeout')), 20000);
    try {
      assertCurrent(current);
      run(value => finish(null, value), error => finish(error || new Error(message)));
    } catch (error) { finish(error); }
  });
}

function textLines(context, value, maxWidth, maxLines) {
  const characters = Array.from(String(value || '').replace(/\s+/g, ' ').trim());
  const lines = [];
  let index = 0;
  for (let row = 0; row < maxLines && index < characters.length; row++) {
    let line = '';
    while (index < characters.length && (!line || context.measureText(line + characters[index]).width <= maxWidth)) line += characters[index++];
    if (row === maxLines - 1 && index < characters.length) {
      while (line && context.measureText(line + '…').width > maxWidth) line = Array.from(line).slice(0, -1).join('');
      line += '…';
    }
    lines.push(line);
  }
  return lines;
}

function drawText(context, value, x, y, width, size, lineHeight, maxLines, color, weight = 'normal') {
  context.font = weight + ' ' + size + 'px sans-serif';
  context.fillStyle = color;
  const lines = textLines(context, value, width, maxLines);
  lines.forEach((line, index) => context.fillText(line, x, y + index * lineHeight));
  return lines.length * lineHeight;
}

async function createSharePoster(component, item, current) {
  assertCurrent(current);
  const canvas = await posterCall(success => component.createSelectorQuery().select('#share-poster-canvas').fields({ node: true }).exec(result => success(result?.[0]?.node)),
    '无法读取海报画布，请稍后重试。', current);
  if (!canvas) throw new Error('当前微信版本无法生成海报，请使用一键转发。');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('海报画布不可用，请使用一键转发。');
  let cover;
  if (item.cover) {
    cover = canvas.createImage();
    await posterCall((success, fail) => {
      cover.onload = success;
      cover.onerror = fail;
      cover.src = item.cover;
    }, '海报封面读取失败，请稍后重试。', current);
    if (!(cover.width > 0 && cover.height > 0)) throw new Error('海报封面无法读取，请稍后重试。');
  }
  assertCurrent(current);
  context.fillStyle = '#F5F6F8';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = '#FFFFFF';
  context.fillRect(28, 28, WIDTH - 56, HEIGHT - 56);
  context.fillStyle = '#EEF0F4';
  context.fillRect(52, 52, 616, 594);
  if (cover) {
    const factor = Math.max(616 / cover.width, 594 / cover.height);
    const sourceWidth = 616 / factor, sourceHeight = 594 / factor;
    context.drawImage(cover, (cover.width - sourceWidth) / 2, (cover.height - sourceHeight) / 2, sourceWidth, sourceHeight, 52, 52, 616, 594);
  } else {
    drawText(context, '名片', 92, 296, 536, 64, 76, 1, '#6B7280');
  }
  drawText(context, item.brand || '名片工具', 60, 706, 600, 26, 34, 1, '#6B7280');
  const titleHeight = drawText(context, item.title || '我的名片', 60, 754, 600, 38, 48, 2, '#18181B', 'bold');
  drawText(context, item.description || '打开名片，查看完整介绍与款式。', 60, 770 + titleHeight, 600, 26, 38, 3, '#4B5563');
  context.fillStyle = '#E5E7EB';
  context.fillRect(60, 1010, 600, 1);
  drawText(context, '查看完整内容', 60, 1043, 600, 23, 30, 1, '#18181B');
  drawText(context, '请通过微信转发的名片卡片打开', 60, 1076, 600, 23, 30, 1, '#6B7280');
  const result = await posterCall((success, fail) => wx.canvasToTempFilePath({ canvas, x: 0, y: 0, width: WIDTH, height: HEIGHT,
    destWidth: WIDTH, destHeight: HEIGHT, fileType: 'jpg', quality: 0.92, success, fail }, component), '海报生成失败，请稍后重试。', current);
  if (!result?.tempFilePath) throw new Error('海报生成失败，请稍后重试。');
  return result.tempFilePath;
}

module.exports = { createSharePoster, posterCall };
