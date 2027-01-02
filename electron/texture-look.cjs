// 貼圖大概長什麼樣子：抽樣看壓縮區塊的端點顏色，不用整張解壓縮。用來分辨顏色貼圖和發光圖、雜訊圖、遮罩
const fs = require('node:fs');

// BC7 每種模式：[分組數, 分組位元, 旋轉位元, 索引選擇位元, 顏色位元, 透明度位元]
const BC7 = [[3, 4, 0, 0, 4, 0], [2, 6, 0, 0, 6, 0], [3, 6, 0, 0, 5, 0], [2, 6, 0, 0, 7, 0], [1, 0, 2, 1, 5, 6], [1, 0, 2, 0, 7, 8], [1, 0, 0, 0, 7, 7], [2, 6, 0, 0, 5, 5]];

/** 一個 BC7 區塊端點的平均顏色 [r, g, b, a]（0～255） */
function bc7(b, at) {
  let mode = 0;
  while (mode < 8 && !(b[at] & (1 << mode))) mode++;
  if (mode > 7) return [0, 0, 0, 0];
  const [sets, part, rot, sel, cb, ab] = BC7[mode];
  let p = mode + 1;
  const take = (n) => { let v = 0; for (let i = 0; i < n; i++, p++) v |= ((b[at + (p >> 3)] >> (p & 7)) & 1) << i; return v; };
  take(part);
  const r = take(rot);
  take(sel);
  const ends = sets * 2;
  const avg = (bits) => { if (!bits) return 255; let s = 0; for (let i = 0; i < ends; i++) s += take(bits); return (s / ends / (2 ** bits - 1)) * 255; };
  const c = [avg(cb), avg(cb), avg(cb), avg(ab)];
  if (r) [c[r - 1], c[3]] = [c[3], c[r - 1]];
  return c;
}
const rgb565 = (v) => [((v >> 11) & 31) * 8.226, ((v >> 5) & 63) * 4.048, (v & 31) * 8.226];
function bc1(b, at) {
  const [x, y] = [rgb565(b.readUInt16LE(at)), rgb565(b.readUInt16LE(at + 2))];
  return [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2, 255];
}
const bc3 = (b, at) => { const c = bc1(b, at + 8); c[3] = (b[at] + b[at + 1]) / 2; return c; };

/** @returns { mean: [r, g, b, a], dark: 幾乎全黑的比例, spread: 平均離均差 }；看不懂的格式回 null */
function look(file, n = 32) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const h = Buffer.alloc(148);
    fs.readSync(fd, h, 0, 148, 0);
    if (h.readUInt32LE(0) !== 0x20534444) return null;
    const four = h.toString('latin1', 84, 88);
    const fmt = four === 'DX10' ? h.readUInt32LE(128) : 0;
    const read = fmt >= 97 && fmt <= 99 ? bc7 : four === 'DXT5' || (fmt >= 76 && fmt <= 78) ? bc3 : four === 'DXT1' || (fmt >= 70 && fmt <= 72) ? bc1 : null;
    if (!read) return null;
    const size = read === bc1 ? 8 : 16;
    const [bh, bw] = [Math.ceil(h.readUInt32LE(12) / 4), Math.ceil(h.readUInt32LE(16) / 4)];
    const row = Buffer.alloc(bw * size);
    const list = [];
    for (let y = 0; y < Math.min(n, bh); y++) {
      if (fs.readSync(fd, row, 0, row.length, (four === 'DX10' ? 148 : 128) + Math.floor(((y + 0.5) * bh) / Math.min(n, bh)) * row.length) < row.length) break;
      for (let x = 0; x < Math.min(n, bw); x++) list.push(read(row, Math.floor(((x + 0.5) * bw) / Math.min(n, bw)) * size));
    }
    if (!list.length) return null;
    const mean = [0, 1, 2, 3].map((c) => list.reduce((s, v) => s + v[c], 0) / list.length);
    const spread = list.reduce((s, v) => s + Math.abs(v[0] - mean[0]) + Math.abs(v[1] - mean[1]) + Math.abs(v[2] - mean[2]), 0) / list.length / 3;
    return { mean, spread, dark: list.filter((v) => Math.max(v[0], v[1], v[2]) < 8).length / list.length };
  } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
}

/** 不會是顏色貼圖：幾乎全黑（發光圖）、整張白（遮罩）、四個通道都平均在中間（雜訊圖） */
function notColor(l) {
  if (!l) return false;
  if (l.dark > 0.9) return true;
  if (l.spread < 2 && Math.min(...l.mean.slice(0, 3)) > 250) return true;
  return l.mean.every((v) => Math.abs(v - 127.5) < 8) && l.spread > 10;
}

module.exports = { look, notColor };
