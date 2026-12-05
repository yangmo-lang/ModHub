// 自訂背景圖：把使用者選的圖片複製到 userData/background，設定只記複製後的路徑
// （原圖被移動或刪除也不影響；modimg:// 只允許讀這個資料夾內的圖片）
const fs = require('node:fs');
const path = require('node:path');

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'];
const MAX_BYTES = 50 * 1024 * 1024;

const bgDir = (userDataDir) => path.join(userDataDir, 'background');

function isImage(p) {
  return IMAGE_EXTS.includes(path.extname(p || '').slice(1).toLowerCase());
}

/** 清掉資料夾裡除了 keep 以外的舊背景 */
function cleanup(dir, keep) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    const p = path.join(dir, n);
    if (keep && path.resolve(p) === path.resolve(keep)) continue;
    try { fs.rmSync(p, { force: true }); } catch { /* 檔案被占用就留到下次 */ }
  }
}

/** 複製 src 成新的背景檔，回傳新路徑；檔名帶時間戳，避免瀏覽器快取到舊圖 */
function importBackground(userDataDir, src, now = Date.now()) {
  if (!isImage(src)) throw new Error('只支援 PNG、JPG、WebP、GIF、BMP、AVIF 圖片');
  const st = fs.statSync(src);
  if (!st.isFile()) throw new Error('找不到圖片檔');
  if (st.size > MAX_BYTES) throw new Error('圖片太大（上限 50 MB）');
  const dir = bgDir(userDataDir);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `bg-${now}${path.extname(src).toLowerCase()}`);
  fs.copyFileSync(src, dest);
  cleanup(dir, dest);
  return dest;
}

function clearBackground(userDataDir) {
  cleanup(bgDir(userDataDir), null);
}

/** 介面傳來的遮罩 / 模糊數值，限制在合理範圍 */
function clampStyle({ bgDim, bgBlur } = {}) {
  const out = {};
  if (bgDim !== undefined) out.bgDim = Math.min(95, Math.max(0, Math.round(Number(bgDim) || 0)));
  if (bgBlur !== undefined) out.bgBlur = Math.min(30, Math.max(0, Math.round(Number(bgBlur) || 0)));
  return out;
}

module.exports = { IMAGE_EXTS, bgDir, isImage, importBackground, clearBackground, clampStyle };
