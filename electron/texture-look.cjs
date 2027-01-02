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

/** BC5：兩個通道（法線圖） */
const bc5 = (b, at) => [(b[at] + b[at + 1]) / 2, (b[at + 8] + b[at + 9]) / 2, 255, 255];
function readerOf(h) {
  const four = h.toString('latin1', 84, 88);
  const fmt = four === 'DX10' ? h.readUInt32LE(128) : 0;
  return fmt >= 97 && fmt <= 99 ? bc7 : fmt === 82 || fmt === 83 || four === 'ATI2' || four === 'BC5U' ? bc5 : four === 'DXT5' || (fmt >= 76 && fmt <= 78) ? bc3 : four === 'DXT1' || (fmt >= 70 && fmt <= 72) ? bc1 : null;
}

const seen = new Map();
/** 同一個檔案只看一次：切換造型、列出選項時會問很多遍；檔案改過就重看 */
function once(kind, file, make) {
  let key;
  try { const s = fs.statSync(file); key = `${kind}|${file}|${s.size}|${s.mtimeMs}`; } catch { return make(); }
  if (!seen.has(key)) { if (seen.size > 4000) seen.clear(); seen.set(key, make()); }
  return seen.get(key);
}
const look = (file) => once('look', file, () => lookAt(file));

/** @returns { mean: [r, g, b, a], dark: 幾乎全黑的比例, spread: 平均離均差 }；看不懂的格式回 null */
function lookAt(file, n = 32) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const h = Buffer.alloc(148);
    fs.readSync(fd, h, 0, 148, 0);
    if (h.readUInt32LE(0) !== 0x20534444) return null;
    const four = h.toString('latin1', 84, 88);
    const read = readerOf(h);
    if (!read) return null;
    if (!(h.readUInt32LE(12) > 0 && h.readUInt32LE(16) > 0 && h.readUInt32LE(12) <= 16384 && h.readUInt32LE(16) <= 16384)) return null;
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

/** 法線圖：紅綠兩個通道平均在正中間。有些 MOD 把別的圖也取名 NormalMap，要看內容 */
const isNormal = (l) => Boolean(l) && Math.abs(l.mean[0] - 127.5) < 14 && Math.abs(l.mean[1] - 127.5) < 14 && !(Math.abs(l.mean[2] - 127.5) < 8 && Math.abs(l.mean[3] - 127.5) < 8 && l.spread > 10);

/**
 * 這個部位用到的地方有多少是透明的（0～1）：決定要不要照透明度鏤空
 * 有些遊戲把別的資料（發光、材質）放在透明度裡，那種整片都很低
 */
function clearPart(buf, uv) {
  if (buf.length < 148 || buf.readUInt32LE(0) !== 0x20534444) return 0;
  const read = readerOf(buf);
  if (read !== bc7 && read !== bc3) return 0;
  const [bh, bw] = [Math.ceil(buf.readUInt32LE(12) / 4), Math.ceil(buf.readUInt32LE(16) / 4)];
  const head = buf.toString('latin1', 84, 88) === 'DX10' ? 148 : 128;
  if (!bw || !bh || head + bw * bh * 16 > buf.length) return 0;
  const step = Math.max(1, Math.floor(uv.length / 2 / 3000));
  let n = 0;
  let low = 0;
  let between = 0;
  for (let i = 0; i < uv.length / 2; i += step) {
    const [u, v] = [uv[i * 2] - Math.floor(uv[i * 2]), uv[i * 2 + 1] - Math.floor(uv[i * 2 + 1])];
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    const x = Math.min(bw - 1, Math.floor(u * bw));
    const y = Math.min(bh - 1, Math.floor(v * bh));
    n++;
    const a = read(buf, head + (y * bw + x) * 16)[3];
    if (a < 100) low++;
    if (a > 70 && a < 215) between++;
  }
  return n && between / n < 0.12 ? low / n : 0; // 中間值很多的是別的資料，不是透明度
}

/** 材質圖（終末地）：紅 = 金屬、綠 = 縫隙陰影（多半全白）、藍 = 其他、透明度 = 光滑 */
const isMaterial = (l) => Boolean(l) && l.mean[1] > 195 && Math.max(l.mean[0], l.mean[1], l.mean[2]) - Math.min(l.mean[0], l.mean[1], l.mean[2]) > 25 && l.mean[3] < 200;

const GRID = 192;
/** 整張圖抽成 192×192 格，記下最常見的顏色（圖集裡沒用到的底色）是哪些格；底色太少或幾乎整張都是的，沒辦法拿來比 */
const gridOf = (file) => once('grid', file, () => {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const h = Buffer.alloc(148);
    fs.readSync(fd, h, 0, 148, 0);
    const [ht, w] = [h.readUInt32LE(12), h.readUInt32LE(16)];
    const read = h.readUInt32LE(0) === 0x20534444 && ht > 0 && w > 0 && ht <= 16384 && w <= 16384 ? readerOf(h) : null;
    if (!read) return null;
    const size = read === bc1 ? 8 : 16;
    const [bh, bw] = [Math.ceil(ht / 4), Math.ceil(w / 4)];
    const row = Buffer.alloc(bw * size);
    const head = h.toString('latin1', 84, 88) === 'DX10' ? 148 : 128;
    const keys = new Int32Array(GRID * GRID);
    const count = new Map();
    for (let y = 0; y < GRID; y++) {
      if (fs.readSync(fd, row, 0, row.length, head + Math.floor(((y + 0.5) * bh) / GRID) * row.length) < row.length) return null;
      for (let x = 0; x < GRID; x++) {
        const c = read(row, Math.floor(((x + 0.5) * bw) / GRID) * size);
        const k = (c[0] >> 3) | ((c[1] >> 3) << 5) | ((c[2] >> 3) << 10) | ((c[3] >> 3) << 15);
        keys[y * GRID + x] = k;
        count.set(k, (count.get(k) || 0) + 1);
      }
    }
    const [top, n] = [...count].sort((a, b) => b[1] - a[1])[0];
    return { empty: Uint8Array.from(keys, (k) => (k === top ? 1 : 0)), share: n / keys.length };
  } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
});
/** 貼圖座標有多少落在底色上、碰到幾個不同的格子 */
function onEmpty(grid, uv) {
  const cells = new Set();
  let low = 0;
  let n = 0;
  const step = Math.max(1, Math.floor(uv.length / 2 / 6000));
  for (let i = 0; i < uv.length / 2; i += step) {
    const [u, v] = [uv[i * 2] - Math.floor(uv[i * 2]), uv[i * 2 + 1] - Math.floor(uv[i * 2 + 1])];
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    const c = Math.min(GRID - 1, Math.floor(v * GRID)) * GRID + Math.min(GRID - 1, Math.floor(u * GRID));
    n++;
    if (grid.empty[c]) low++;
    cells.add(c);
  }
  return { low, n, cells: cells.size };
}

/** 任意位置的大概顏色：只讀那一個區塊。抽樣幾百個點用，不用整張讀進來 */
function sampler(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const h = Buffer.alloc(148);
    fs.readSync(fd, h, 0, 148, 0);
    const [ht, w] = [h.readUInt32LE(12), h.readUInt32LE(16)];
    const read = h.readUInt32LE(0) === 0x20534444 && ht > 0 && w > 0 && ht <= 16384 && w <= 16384 ? readerOf(h) : null;
    if (!read) { fs.closeSync(fd); return null; }
    const size = read === bc1 ? 8 : 16;
    const [bh, bw] = [Math.ceil(ht / 4), Math.ceil(w / 4)];
    const head = h.toString('latin1', 84, 88) === 'DX10' ? 148 : 128;
    const b = Buffer.alloc(size);
    const at = (u, v) => {
      if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
      const x = Math.min(bw - 1, Math.floor((u - Math.floor(u)) * bw));
      const y = Math.min(bh - 1, Math.floor((v - Math.floor(v)) * bh));
      return fs.readSync(fd, b, 0, size, head + (y * bw + x) * size) === size ? read(b, 0) : null;
    };
    at.close = () => { try { fs.closeSync(fd); } catch { /* 已經關了 */ } };
    return at;
  } catch { if (fd !== null) try { fs.closeSync(fd); } catch { /* 已經關了 */ } return null; }
}

module.exports = { sampler, gridOf, onEmpty, isMaterial, once, look, notColor, isNormal, clearPart };
