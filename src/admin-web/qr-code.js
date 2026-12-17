// QR Model 2, version 6, level L, byte mode. Two RS(86,68) blocks,
// mask 0, BCH format information and a four-module quiet zone.
export function qrSvg(text, { dark = '#18181B' } = {}) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 134) throw new Error('预览地址过长，请使用较短的后台域名。');
  const bits = [], append = (value, width) => { for (let i = width - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  append(4, 4); append(bytes.length, 8); for (const byte of bytes) append(byte, 8);
  append(0, Math.min(4, 1088 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((value, bit) => value * 2 + bit, 0));
  for (let pad = 0; data.length < 136; pad++) data.push(pad % 2 ? 0x11 : 0xEC);
  const multiply = (x, y) => { let result = 0; while (y) { if (y & 1) result ^= x; y >>>= 1; x <<= 1; if (x & 256) x ^= 0x11D; } return result; };
  let generator = [1], root = 1;
  for (let i = 0; i < 18; i++) { const next = Array(generator.length + 1).fill(0); generator.forEach((coefficient, j) => { next[j] ^= coefficient; next[j + 1] ^= multiply(coefficient, root); }); generator = next; root = multiply(root, 2); }
  const blocks = [data.slice(0, 68), data.slice(68)];
  const ecc = blocks.map(block => { const message = [...block, ...Array(18).fill(0)]; for (let i = 0; i < 68; i++) { const factor = message[i]; for (let j = 0; j <= 18; j++) message[i + j] ^= multiply(generator[j], factor); } return message.slice(68); });
  const code = []; for (let i = 0; i < 68; i++) for (const block of blocks) code.push(block[i]); for (let i = 0; i < 18; i++) for (const block of ecc) code.push(block[i]);
  const size = 41, matrix = Array.from({ length: size }, () => Array(size).fill(false)), reserved = matrix.map(row => row.slice());
  const set = (x, y, value) => { if (x >= 0 && x < size && y >= 0 && y < size) { matrix[y][x] = !!value; reserved[y][x] = true; } };
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const distance = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, distance !== 2 && distance !== 4); }
  for (let i = 8; i < size - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(34 + dx, 34 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  const format = 0x77C4, bit = i => (format >>> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i)); set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i)); set(8, size - 8, true);
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical++) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - vertical : vertical;
      for (let j = 0; j < 2; j++) { const x = right - j; if (!reserved[y][x]) { const value = index < code.length * 8 ? (code[index >>> 3] >>> (7 - (index & 7))) & 1 : 0; matrix[y][x] = !!(value ^ Number((x + y) % 2 === 0)); index++; } }
    }
  }
  let path = ''; matrix.forEach((row, y) => row.forEach((value, x) => { if (value) path += `M${x + 4},${y + 4}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 49 49" role="img" aria-label="只读预览二维码" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h49v49H0z"/><path fill="${dark}" d="${path}"/></svg>`;
}
