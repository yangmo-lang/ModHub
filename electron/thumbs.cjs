// 預覽圖縮圖快取：MOD 的預覽圖常是好幾 MB 的原圖，卡片只需要 400 px 寬
// modimg://img/?p=<路徑>&w=<寬> 時產生 JPEG 縮圖，存在 %APPDATA%\modhub\thumbs\（依路徑、大小、修改時間、寬度命名）
// 原圖已經夠小、或是 Electron 讀不了的格式（WebP、GIF 動圖），就直接用原圖
// 主程序用 getThumbAsync：只讀檔頭判斷尺寸、用系統的非同步縮圖、同時最多處理 MAX_CONCURRENT 張，
// 一次開很多張大圖時不會把整個視窗卡住
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WIDTHS = [160, 240, 400, 640]; // 只允許這幾種寬度，避免快取被任意參數塞爆
const MAX_FILES = 4000;
const MAX_BYTES = 150 * 1024 * 1024; // 縮圖總大小上限 150 MB（避免高解析縮圖撐大空間）
const TMP_STALE_MS = 10 * 60 * 1000;
const MAX_CONCURRENT = 2;
const MIN_BYTES = 150 * 1024; // 原圖小於這個大小不值得縮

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
  if (st.size < MIN_BYTES) return null; // 原圖很小，不值得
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

/** 決定要刪哪些最舊的縮圖：同時受檔數上限與總大小上限限制 */
function pickExpired(items, max, maxBytes) {
  let total = items.reduce((s, x) => s + x.size, 0);
  if (items.length <= max && total <= maxBytes) return [];
  const sorted = [...items].sort((a, b) => a.t - b.t);
  const drop = [];
  let left = sorted.length;
  for (const x of sorted) {
    if (left <= max && total <= maxBytes) break;
    drop.push(x);
    left--;
    total -= x.size;
  }
  return drop;
}

/** 快取超過張數或總大小上限時刪掉最舊的（同步版，保留給舊呼叫與測試） */
function prune(dir, max = MAX_FILES, maxBytes = MAX_BYTES) {
  let files;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')); } catch { return 0; }
  const withTime = files.map((f) => {
    const full = path.join(dir, f);
    let t = 0; let size = 0;
    try { const st = fs.statSync(full); t = st.mtimeMs; size = st.size; } catch {}
    return { full, t, size };
  });
  const drop = pickExpired(withTime, max, maxBytes);
  for (const d of drop) { try { fs.rmSync(d.full, { force: true }); } catch {} }
  return drop.length;
}

/** 非同步清理：清掉殘留 .tmp，並依張數與總大小上限刪掉最舊縮圖（批次併發不阻塞主執行緒） */
async function pruneAsync(dir, max = MAX_FILES, maxBytes = MAX_BYTES, now = Date.now()) {
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  const files = entries.filter((e) => e.isFile());
  const items = [];
  let removed = 0;
  const BATCH = 64;
  for (let i = 0; i < files.length; i += BATCH) {
    await Promise.all(files.slice(i, i + BATCH).map(async (e) => {
      const full = path.join(dir, e.name);
      let st;
      try { st = await fs.promises.stat(full); } catch { return; }
      if (e.name.endsWith('.tmp')) {
        if (now - st.mtimeMs > TMP_STALE_MS) {
          try { await fs.promises.rm(full, { force: true }); removed++; } catch {}
        }
        return;
      }
      if (e.name.endsWith('.jpg')) items.push({ full, t: st.mtimeMs, size: st.size });
    }));
  }
  const drop = pickExpired(items, max, maxBytes);
  for (let i = 0; i < drop.length; i += BATCH) {
    await Promise.all(drop.slice(i, i + BATCH).map(async (d) => {
      try { await fs.promises.rm(d.full, { force: true }); removed++; } catch {}
    }));
  }
  return removed;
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

// ---------------- 非同步版本 ----------------

/** 只看檔頭取得圖片寬高（PNG / JPEG / GIF / BMP / WebP），看不懂回傳 null */
function imageSize(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF
  if (buf.toString('ascii', 0, 3) === 'GIF') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  // BMP
  if (buf.toString('ascii', 0, 2) === 'BM' && buf.length >= 26) return { width: buf.readInt32LE(18), height: Math.abs(buf.readInt32LE(22)) };
  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP' && buf.length >= 30) {
    const kind = buf.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }; }
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    return null;
  }
  // JPEG：找 SOFn 區段
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** 讀檔案開頭的尺寸：PNG/GIF/BMP/WebP 全在前 64 bytes，只有 JPEG 找不到 SOF 時才讀 256 KB */
async function readImageSize(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const small = Buffer.alloc(64);
    const { bytesRead } = await fh.read(small, 0, 64, 0);
    const head = small.subarray(0, bytesRead);
    const s = imageSize(head);
    if (s) return s;
    // 只有 JPEG（0xFF 0xD8）的 SOF 可能排在 EXIF 之後
    if (bytesRead >= 2 && head[0] === 0xff && head[1] === 0xd8) {
      const big = Buffer.alloc(256 * 1024);
      const r = await fh.read(big, 0, big.length, 0);
      return imageSize(big.subarray(0, r.bytesRead));
    }
    return null;
  } finally {
    await fh.close();
  }
}

const BATCH_MS = 50; // 這段時間內一起來的算同一批（同一個畫面的圖）

/**
 * 併發限制：同時最多 max 個工作在跑。後來的一批先做，不然快速捲過去的幾百張排在前面，眼前的圖要等十幾秒；
 * 同一批照先後做，畫面才會由上往下出現。舊的最後仍會做完
 */
function limiter(max, { now = Date.now } = {}) {
  let active = 0;
  const batches = []; // { at, jobs }，最後一個最新
  const add = (job) => {
    const last = batches[batches.length - 1];
    if (last && now() - last.at < BATCH_MS) last.jobs.push(job);
    else batches.push({ at: now(), jobs: [job] });
  };
  const next = () => {
    if (active >= max || !batches.length) return;
    active++;
    const batch = batches[batches.length - 1];
    const { fn, resolve, reject } = batch.jobs.shift();
    if (!batch.jobs.length) batches.pop();
    Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; next(); });
  };
  const run = (fn, key) => new Promise((resolve, reject) => { add({ fn, key, resolve, reject }); next(); });
  run.pending = () => active + batches.reduce((n, b) => n + b.jobs.length, 0);
  /** 還在排隊的又被要了一次（捲回來、切分類重畫）：移到最新的一批 */
  run.touch = (key) => {
    for (const b of batches) {
      const i = b.jobs.findIndex((j) => j.key === key);
      if (i < 0) continue;
      const [job] = b.jobs.splice(i, 1);
      if (!b.jobs.length) batches.splice(batches.indexOf(b), 1);
      add(job);
      return;
    }
  };
  return run;
}

const defaultLimit = limiter(MAX_CONCURRENT);
const inflight = new Map(); // 同一張縮圖同時被要很多次時只做一次
const decisionCache = new Map(); // `${dir}|${file}|${st.size}|${st.mtimeMs}|${w}` → out | null
const madeDirs = new Set(); // 已確認建立的縮圖目錄，省去每張圖都呼叫 mkdir
function clearCache() { decisionCache.clear(); madeDirs.clear(); }
const MAX_DECISIONS = 2000;
function rememberDecision(key, val) {
  if (decisionCache.size >= MAX_DECISIONS) decisionCache.clear();
  decisionCache.set(key, val);
  return val;
}

/**
 * getThumb 的非同步版本（主程序用這個）
 * @param make async (file, width, size) => Buffer | null    size 是從檔頭讀到的原圖寬高（可能是 null）
 */
async function getThumbAsync(dir, file, width, make, { limit = defaultLimit, stat = null } = {}) {
  const w = pickWidth(width);
  if (!w) return null;
  let st = stat;
  if (!st) {
    try { st = await fs.promises.stat(file); } catch { return null; }
  }
  if (st.size < MIN_BYTES) return null;
  const dKey = `${dir}|${file}|${st.size}|${st.mtimeMs}|${w}`;
  if (decisionCache.has(dKey)) {
    const cached = decisionCache.get(dKey);
    if (cached === null) return null;
    try { await fs.promises.access(cached); return cached; } catch { decisionCache.delete(dKey); }
  }
  const out = path.join(dir, thumbName(file, st, w));
  try { await fs.promises.access(out); return rememberDecision(dKey, out); } catch {}
  if (inflight.has(out)) { limit.touch?.(out); return inflight.get(out); }
  const job = limit(async () => {
    try { await fs.promises.access(out); return rememberDecision(dKey, out); } catch {}
    let size = null;
    try { size = await readImageSize(file); } catch {}
    if (size && size.width <= w * 1.2) return rememberDecision(dKey, null); // 原圖不比目標寬，直接用原圖
    let buf = null;
    let threw = false;
    try { buf = await make(file, w, size); } catch { threw = true; }
    if (!buf || !buf.length) return threw ? null : rememberDecision(dKey, null);
    if (!madeDirs.has(dir)) {
      await fs.promises.mkdir(dir, { recursive: true });
      madeDirs.add(dir);
    }
    const tmp = `${out}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      await fs.promises.writeFile(tmp, buf);
    } catch (e) {
      if (e?.code === 'ENOENT') {
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(tmp, buf);
      } else throw e;
    }
    await fs.promises.rename(tmp, out);
    return rememberDecision(dKey, out);
  }, out).finally(() => inflight.delete(out));
  inflight.set(out, job);
  return job;
}

/**
 * 產生縮圖：先用 nativeMaker（實測比系統縮圖快 2～3 倍；系統那一個在 Windows 上同樣會占住主執行緒）；
 * 讀不懂的格式（WebP、AVIF…）才交給系統的 nativeImage.createThumbnailFromPath
 */
function nativeMakerAsync(nativeImage, fallback = nativeMaker(nativeImage)) {
  return async (file, w, size) => {
    const small = size && size.width <= w * 1.2;
    const sysFirst = !small && size && /\.jpe?g$/i.test(file) && size.width * size.height > 8e6; // 很大的 JPG 系統的比較快
    const own = sysFirst ? null : fallback(file, w);
    if (own || small) return own;
    if (size && size.width > 0 && size.height > 0 && typeof nativeImage.createThumbnailFromPath === 'function') {
      const h = Math.max(1, Math.round((w * size.height) / size.width));
      try {
        const img = await nativeImage.createThumbnailFromPath(file, { width: w, height: h });
        if (img && !img.isEmpty()) {
          const got = img.getSize();
          // 系統縮圖快取可能給更小的版本或不同比例，差太多就不用
          if (got.width >= w * 0.9 && Math.abs(got.width / got.height - size.width / size.height) < 0.05) return img.toJPEG(85);
        }
      } catch {}
    }
    return sysFirst ? fallback(file, w) : null;
  };
}

module.exports = { WIDTHS, MAX_BYTES, pickWidth, thumbName, getThumb, getThumbAsync, imageSize, limiter, prune, pruneAsync, clearCache, nativeMaker, nativeMakerAsync };
