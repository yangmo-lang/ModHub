// MOD 資料夾的目錄清單快取
// 一個 MOD 常有上千個貼圖 / 緩衝檔（星鐵 48 個 MOD 實測 4 萬多個檔案），掃描時找預覽圖、數 ini、讀按鍵、衝突偵測
// 會把同一批資料夾列舉好幾次，每次啟用 / 停用後又整份重來。這裡只記掃描用得到的項目（子資料夾、連結、ini、圖片、_cover.*），
// 之後只要問資料夾本身的時間有沒有變。
//
// 不能顯示舊資料，所以：
//   - 只記「名稱清單」，檔案內容不記（ini 內容另外依大小 + 修改時間快取）
//   - NTFS 上新增 / 刪除 / 改名都會更新資料夾的修改時間；修改時間可以被解壓縮工具設回舊值，
//     所以連同 ChangeTime（工具改不了）與檔案 ID（整個資料夾被換掉）一起比對
//   - FAT32 / exFAT / 網路磁碟不保證更新資料夾時間：不快取
//   - 剛變動過的資料夾不信任（系統時鐘精度有限，同一瞬間的第二次變動時間可能相同）
const fs = require('node:fs');
const path = require('node:path');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const SETTLE_MS = 2000;
const MAX_DIRS = 50000; // 改名 / 刪掉的舊路徑會留著，超過就整個清掉重來
const REUSE_MS = 1500;

const cache = new Map(); // 資料夾路徑 → { sig, entries, trusted }
let pass = null; // 一次同步操作裡已經確認過的資料夾，不重複列舉
let stats = null; // 同一次操作裡查過的檔案資訊（路徑 → Stats）：掃描、按鍵、衝突、函式庫會問同一批檔案

/** fs.statSync；在 batch 裡同一個路徑只問一次硬碟（每問一次防毒都會看一次，幾百個 MOD 就會頓一下） */
function stat(p) {
  const hit = stats?.get(p);
  if (hit) return hit;
  const st = fs.statSync(p);
  stats?.set(p, st);
  return st;
}

function relevant(e) {
  if (e.isDirectory() || e.isSymbolicLink()) return true; // 連結只拿來告訴使用者有這些，不會跟進去
  if (!e.isFile()) return false;
  const name = e.name.toLowerCase();
  if (name === 'desktop.ini') return false; // 在檔案總管換過資料夾圖示就會有，不是 MOD 的 ini
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  return ext === '.ini' || IMAGE_EXT.has(ext) || name.startsWith('_cover') || name === '.modhub.json';
}

/** NTFS 才有 ::$INDEX_ALLOCATION 這個資料流名稱；網路路徑一律不算（依磁碟根路徑快取避免每層資料夾重複 statSync） */
const reliableRootCache = new Map();
function timesReliable(dir) {
  if (process.platform !== 'win32') return true;
  if (dir.startsWith('\\\\') || dir.startsWith('//')) return false;
  const root = require('node:path').parse(require('node:path').resolve(dir)).root.toLowerCase();
  if (root && reliableRootCache.has(root)) return reliableRootCache.get(root);
  let ok = false;
  try { ok = fs.statSync(`${dir}::$INDEX_ALLOCATION`).isDirectory(); } catch { ok = false; }
  if (root) reliableRootCache.set(root, ok);
  return ok;
}

/**
 * fs.readdirSync(dir, { withFileTypes: true }) 的快取版，只回傳掃描用得到的項目；讀不到回傳 []
 * 回傳的是複本，呼叫端可以就地排序
 */
function list(dir) {
  let hit = cache.get(dir);
  if (hit && pass?.has(dir)) return hit.entries.slice();
  let sig;
  let changedAt;
  try {
    const st = stat(dir); // 一定要在列舉之前：列舉途中的變動下次才比得出來
    sig = `${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
    changedAt = Math.max(st.mtimeMs, st.ctimeMs);
  } catch {
    cache.delete(dir);
    return [];
  }
  if (!hit || !hit.trusted || hit.sig !== sig) {
    const readAt = Date.now();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).filter(relevant);
    } catch {
      cache.delete(dir);
      return [];
    }
    if (cache.size >= MAX_DIRS) cache.clear();
    hit = { sig, entries, trusted: readAt - changedAt > SETTLE_MS && timesReliable(dir) };
    cache.set(dir, hit);
  }
  pass?.add(dir);
  return hit.entries.slice();
}

let last = null; // 上一批查過的結果 { pass, stats, at }
let drop = null;
let gen = 0; // ModHub 改過檔案就加一：prime 查到一半時被改過，查到的要丟掉
/** ModHub 自己改了檔案：上一批查到的不能再沿用 */
function forget() {
  gen += 1;
  release();
}
/** 只是不再沿用（時間到了、換掃別的）：檔案沒有變，不影響正在查的 prime */
function release() {
  clearTimeout(drop);
  last = null;
}

function keep(seen) {
  clearTimeout(drop);
  last = { ...seen, at: Date.now() };
  drop = setTimeout(release, REUSE_MS);
  drop.unref?.();
}

/**
 * 在一次「同步」操作裡，每個資料夾只確認一次
 * reuse：接著上一批做的事（掃描完馬上查衝突），剛查過的資料夾和檔案不用再問一次
 * primed：prime 的結果（null 就照常自己查）
 */
function batch(fn, { reuse = false, primed = null } = {}) {
  if (pass) return fn();
  const kept = reuse && last && Date.now() - last.at < REUSE_MS ? last : null;
  if (!kept) release();
  const seen = kept || (primed?.gen === gen && { pass: primed.pass, stats: primed.stats }) || { pass: new Set(), stats: new Map() };
  ({ pass, stats } = seen);
  try {
    const result = fn();
    if (!kept) {
      keep(seen);
    }
    return result;
  } finally { pass = null; stats = null; }
}

const PRIME_AT_ONCE = 32;
const PRIME_DEPTH = 8; // 更深的照舊用到才查
const statOf = (p) => new Promise((r) => { fs.stat(p, (e, st) => r(e ? null : st)); });
const readOf = (p) => new Promise((r) => { fs.readdir(p, { withFileTypes: true }, (e, l) => r(e ? null : l)); });

/**
 * 掃描前先在背景把整個 Mods 的資料夾和 ini 查過一遍，接著用 batch(fn, { primed }) 掃描就不用再問硬碟。
 * 幾百個 MOD 有幾千個要查，在掃描裡同步地查會讓所有視窗停住零點幾秒。
 * 查的途中 ModHub 改了檔案（forget），查到的就不用，掃描自己重查
 * @returns 給 batch 的 primed；途中被改過是 null
 */
async function prime(root) {
  const mine = gen;
  const seen = { pass: new Set(), stats: new Map() };
  const todo = [{ p: root, depth: 0 }];
  const one = async ({ p, depth, file }) => {
    const st = await statOf(p);
    if (!st) return;
    seen.stats.set(p, st);
    if (file) return;
    const sig = `${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
    let hit = cache.get(p);
    if (!hit || !hit.trusted || hit.sig !== sig) {
      const readAt = Date.now();
      const entries = await readOf(p);
      if (!entries || gen !== mine) return;
      if (cache.size >= MAX_DIRS) cache.clear();
      hit = { sig, entries: entries.filter(relevant), trusted: readAt - Math.max(st.mtimeMs, st.ctimeMs) > SETTLE_MS && timesReliable(p) };
      cache.set(p, hit);
    }
    seen.pass.add(p);
    for (const e of hit.entries) {
      const full = path.join(p, e.name);
      if (e.isDirectory()) { if (depth < PRIME_DEPTH) todo.push({ p: full, depth: depth + 1 }); } else if (/\.ini$|^\.modhub\.json$/i.test(e.name)) todo.push({ p: full, file: true });
    }
  };
  await new Promise((done) => {
    let active = 0;
    const pump = () => {
      if (gen !== mine) todo.length = 0;
      if (!todo.length && !active) { done(); return; }
      while (active < PRIME_AT_ONCE && todo.length) {
        active += 1;
        one(todo.pop()).catch(() => {}).finally(() => { active -= 1; pump(); });
      }
    };
    pump();
  });
  return gen === mine ? { ...seen, gen } : null;
}

const clear = () => { cache.clear(); forget(); };

module.exports = { list, stat, batch, prime, forget, clear, SETTLE_MS };
