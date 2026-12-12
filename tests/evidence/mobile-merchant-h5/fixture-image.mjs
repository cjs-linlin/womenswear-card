// Deterministic synthetic garments for the isolated local acceptance database.
// No production asset or personal photo is read by this fixture.
import { deflateSync } from 'node:zlib';

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(kind, data) {
  const type = Buffer.from(kind), size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([size, type, data, crc]);
}
function inside(x, y, points) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
export function garmentPng({ width = 720, height = 960, variant = 0, noise = false } = {}) {
  const shirt = [[.36,.2],[.23,.27],[.11,.43],[.24,.52],[.3,.45],[.3,.82],[.7,.82],[.7,.45],[.76,.52],[.89,.43],[.77,.27],[.64,.2],[.6,.26],[.4,.26]];
  const coat = [[.38,.18],[.25,.25],[.12,.55],[.24,.59],[.32,.41],[.3,.84],[.7,.84],[.68,.41],[.76,.59],[.88,.55],[.75,.25],[.62,.18],[.55,.25],[.45,.25]];
  const points = variant % 2 ? coat : shirt;
  const background = variant % 2 ? [226,230,228] : [234,231,226];
  const cloth = variant % 2 ? [104,115,113] : [248,246,240];
  const rowLength = width * 3 + 1, pixels = Buffer.alloc(rowLength * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x / width, v = y / height, garment = inside(u, v, points);
    const seam = garment && (Math.abs(u - .5) < .002 || Math.abs(v - .79) < .002);
    const shade = garment ? Math.round((u - .5) * 8 - (v - .5) * 4) : Math.round((v - .5) * 7);
    const texture = noise ? ((x * 7919 + y * 104729 + (x ^ y) * 17) % 45) - 22 : 0;
    for (let c = 0; c < 3; c++) pixels[y * rowLength + 1 + x * 3 + c] = Math.max(0, Math.min(255, (garment ? cloth : background)[c] + shade + texture - (seam ? 15 : 0)));
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
