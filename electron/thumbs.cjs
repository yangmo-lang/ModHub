// 預覽圖縮圖快取：MOD 的預覽圖常是好幾 MB 的原圖，卡片只需要 400 px 寬
// modimg://img/?p=<路徑>&w=<寬> 時產生 JPEG 縮圖，存在 %APPDATA%\modhub\thumbs\（依路徑、大小、修改時間、寬度命名）
// 原圖已經夠小、或是 Electron 讀不了的格式（WebP、GIF 動圖），就直接用原圖
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WIDTHS = [160, 240, 400, 640]; // 只允許這幾種寬度，避免快取被任意參數塞爆
const MAX_FILES = 4000;

/** 要求的寬度 → 允許的寬度（往上取） */
function pickWidth(w) {
  const n = Number(w) || 0;
  if (n <= 0) return 0;
  return WIDTHS.find((x) => x >= n) || WIDTHS[WIDTHS.length - 1];
}

function thumbName(file, st, w) {
  return `${crypto.createHash('sha1').update(`${path.resolve(file)}|${st.size}|${Math.round(st.mtimeMs)}|${w}`).digest('hex')}.jpg`;
}

/**
 * 取得縮圖路徑；做不了縮圖時回傳 null（呼叫端改用原圖）
 * @param make (file, width) => Buffer | null   實際縮圖（Electron 的 nativeImage）
 */
function getThumb(dir, file, width, make) {
  const w = pickWidth(width);
  if (!w) return null;
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  if (st.size < 150 * 1024) return null; // 原圖很小，不值得
  const out = path.join(dir, thumbName(file, st, w));
  if (fs.existsSync(out)) return out;
  let buf = null;
  try { buf = make(file, w); } catch { buf = null; }
  if (!buf || !buf.length) return null;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${out}.tmp`, buf);
  fs.renameSync(`${out}.tmp`, out);
  return out;
}

/** 快取超過上限時刪掉最舊的（啟動時跑一次） */
function prune(dir, max = MAX_FILES) {
  let files;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')); } catch { return 0; }
  if (files.length <= max) return 0;
  const withTime = files.map((f) => {
    const full = path.join(dir, f);
    let t = 0;
    try { t = fs.statSync(full).mtimeMs; } catch {}
    return { full, t };
  }).sort((a, b) => a.t - b.t);
  const drop = withTime.slice(0, files.length - max);
  for (const d of drop) { try { fs.rmSync(d.full, { force: true }); } catch {} }
  return drop.length;
}

/** Electron nativeImage 版的縮圖函式（讀不了或原圖不比目標寬就回傳 null） */
function nativeMaker(nativeImage) {
  return (file, w) => {
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return null;
    const size = img.getSize();
    if (size.width <= w * 1.2) return null;
    return img.resize({ width: w, quality: 'good' }).toJPEG(85);
  };
}

module.exports = { WIDTHS, pickWidth, thumbName, getThumb, prune, nativeMaker };
