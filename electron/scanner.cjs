// MOD 掃描與啟用/停用邏輯（純 Node，可單獨測試）
//
// 目錄慣例（與 QAQ Manager 相容）：
//   Mods/<分類(角色)>/<MOD>/...   分類資料夾可有 _cover.png/.webp/.jpg
//   Mods/<MOD>/...                未分類 MOD
// 3DMigoto 會略過名稱以 "DISABLED" 開頭的資料夾，因此停用 = 加上 DISABLED_ 前綴。

const fs = require('node:fs');
const path = require('node:path');
const dirCache = require('./dir-cache.cjs');
const { isCopying } = require('./file-ops.cjs');

const DISABLED_RE = /^disabled_?/i;
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const PREVIEW_NAMES = ['_cover', 'preview', 'cover', 'thumbnail', 'icon'];

// 模型貼圖與 MOD 選單的素材不是預覽圖：沒附預覽圖的 MOD 會變成拿一張法線貼圖或按鈕圖當封面
const TEXTURE_FILE_RE = /diffuse|(?:normal|light|material|metal|glow|shadow|specular|roughness|expression)[\s_-]?map|shadow[\s_-]?ramp/i;
const ASSET_DIR_RE = /^(?:res|resources?|menus?|textures?)$/i;
const NAMED_PREVIEW_RE = /^(?:_cover|preview|cover|thumbnail)/i;

/**
 * 資料夾裡可以當預覽圖的圖片。明確取名為 preview / cover 的一律算，放在素材資料夾裡也算
 * @param assets 在素材資料夾（或它的子資料夾）裡
 */
function previewImages(entries, assets) {
  return entries.filter((e) => e.isFile() && IMAGE_EXT.has(path.extname(e.name).toLowerCase())
    && (NAMED_PREVIEW_RE.test(e.name) || (!assets && !TEXTURE_FILE_RE.test(e.name))));
}

function isDisabledName(name) {
  return DISABLED_RE.test(name);
}

/** 遊戲真的會載入：自己啟用，而且所在的分類沒有整個停用 */
const inGame = (m) => Boolean(m.enabled && !m.parentDisabled);

function cleanName(name) {
  return name.replace(DISABLED_RE, '');
}

// Windows 上資料夾裡有檔案被開著時，改名 / 搬移會丟 EPERM 之類的英文錯誤：換成看得懂、知道怎麼處理的訊息
const LOCKED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** 資料夾真的寫不進去（唯讀、沒有權限）：和「被占用」是同一個錯誤碼，試寫一個檔才分得出來 */
function cannotWrite(dir) {
  const probe = path.join(dir, `.modhub-write-${process.pid}-${Date.now()}`);
  try { fs.writeFileSync(probe, ''); } catch (e) { return e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'EROFS'; }
  try { fs.unlinkSync(probe); } catch { /* 剛被掃毒鎖住：空檔案留著也無妨 */ }
  return false;
}
function fsError(e, target) {
  const name = cleanName(path.basename(target));
  let message;
  if (LOCKED_CODES.has(e?.code) && cannotWrite(path.dirname(target))) message = `無法變更「${name}」：沒有寫入「${path.dirname(target)}」的權限。請在檔案總管對這個資料夾按右鍵 → 內容，確認不是唯讀，而且你的帳號有「修改」權限`;
  else if (LOCKED_CODES.has(e?.code)) message = `無法變更「${name}」：資料夾或裡面的檔案正被其他程式使用（遊戲、檔案總管、看圖或壓縮軟體等），關掉後再試一次`;
  else if (e?.code === 'ENOENT') message = `找不到「${name}」的資料夾（可能已在檔案總管改名或刪除），請按「重新掃描」`;
  else return e;
  return Object.assign(new Error(message), { code: e.code });
}

function renameDir(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    throw fsError(e, from);
  }
}

// 排序時忽略 DISABLED_：不然停用一個 MOD，它的卡片就會跳到清單的別處
// 比較器先建好：localeCompare 每比一次都重新準備語言資料，幾百個 MOD 就慢十倍
const nameOrder = new Intl.Collator('zh-Hant', { numeric: true });
const byModName = (a, b) => nameOrder.compare(cleanName(a.name), cleanName(b.name));

// 只拿得到子資料夾、ini、圖片與 _cover.*；沒變動的資料夾不重新列舉（electron/dir-cache.cjs）
const safeReaddir = dirCache.list;

function hasIniDirect(entries) {
  return entries.some((e) => e.isFile() && e.name.toLowerCase().endsWith('.ini'));
}

function findCover(dir, entries = safeReaddir(dir), assets = false) {
  const images = previewImages(entries, assets);
  for (const want of PREVIEW_NAMES) {
    const hit = images.find((e) => path.parse(e.name).name.toLowerCase() === want);
    if (hit) return path.join(dir, hit.name);
  }
  return images.length ? path.join(dir, images[0].name) : null;
}

// 在 MOD 資料夾內（含子層）找預覽圖，最多往下 3 層
function findPreviewDeep(dir, depth = 0, assets = false) {
  const entries = safeReaddir(dir);
  const direct = findCover(dir, entries, assets);
  if (direct || depth >= 3) return direct;
  for (const e of entries) {
    if (e.isDirectory()) {
      const hit = findPreviewDeep(path.join(dir, e.name), depth + 1, assets || ASSET_DIR_RE.test(e.name));
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * MOD 的所有預覽圖（卡片左右切換 / 滑過去輪播用）：封面排第一，其他依路徑排序
 * 只看第一層和往下 2 層，最多 max 張；只有一張時回傳 undefined（卡片照舊只顯示 preview）
 */
function findPreviews(dir, cover, max = 8) {
  const out = [];
  const walk = (d, depth, assets) => {
    const entries = safeReaddir(d).sort((a, b) => nameOrder.compare(a.name, b.name));
    for (const e of previewImages(entries, assets)) {
      if (out.length >= max * 2) return;
      out.push(path.join(d, e.name));
    }
    if (depth >= 2) return;
    for (const e of entries) if (e.isDirectory()) walk(path.join(d, e.name), depth + 1, assets || ASSET_DIR_RE.test(e.name));
  };
  walk(dir, 0, false);
  const list = cover ? [cover, ...out.filter((p) => p !== cover)] : out;
  return list.length > 1 ? list.slice(0, max) : undefined;
}

/** 單次遍歷 MOD 資料夾同時取得封面、多張預覽圖、ini 數與是否有 .modhub.json，避免掃描重複走三次目錄樹 */
function inspectModDir(dir, max = 8) {
  let preview = null;
  let iniCount = 0;
  let hasOrigin = false;
  const out = [];
  const walk = (d, depth, assets) => {
    const raw = safeReaddir(d);
    if (depth === 0) hasOrigin = raw.some((e) => e.isFile() && e.name.toLowerCase() === '.modhub.json');
    const entries = depth <= 2 ? raw.sort((a, b) => nameOrder.compare(a.name, b.name)) : raw;
    if (!preview && depth <= 3) preview = findCover(d, entries, assets);
    if (depth <= 2 && out.length < max * 2) {
      for (const e of previewImages(entries, assets)) {
        if (out.length >= max * 2) break;
        out.push(path.join(d, e.name));
      }
    }
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase().endsWith('.ini')) iniCount++;
      else if (e.isDirectory() && depth < 6) walk(path.join(d, e.name), depth + 1, assets || ASSET_DIR_RE.test(e.name));
    }
  };
  walk(dir, 0, false);
  const list = preview ? [preview, ...out.filter((p) => p !== preview)] : out;
  return { preview, previews: list.length > 1 ? list.slice(0, max) : undefined, iniCount, hasOrigin };
}

const originCache = new Map(); // filePath → { sig, value }
const MAX_ORIGIN_CACHE = 4000;

/** 線上來源（.modhub.json）；沒有回 null。linked：使用者自己連結的，unsure：不確定裝的是哪個檔案 */
function readOrigin(dir) {
  const file = path.join(dir, '.modhub.json');
  try {
    const st = dirCache.stat(file);
    const sig = `${st.mtimeMs}:${st.size}`;
    const hit = originCache.get(file);
    if (hit && hit.sig === sig) return hit.value ? { ...hit.value } : null;
    const o = JSON.parse(fs.readFileSync(file, 'utf8'));
    // fileId、fileName、md5：更新時用來判斷裝的那個檔案有沒有新版（electron/mod-updates.cjs compareFiles）
    const value = {
      source: o.source, modId: String(o.modId), fileId: o.fileId ? String(o.fileId) : null, fileName: o.fileName || '', name: o.name || '', version: o.version || '', url: o.url || '', updatedAt: o.updatedAt || 0, installedAt: o.installedAt,
      ...(o.md5 && { md5: String(o.md5) }), ...(o.linked && { linked: true }), ...(o.unsure && { unsure: true }),
    };
    if (originCache.size >= MAX_ORIGIN_CACHE) originCache.clear();
    originCache.set(file, { sig, value });
    return { ...value };
  } catch {
    originCache.delete(file);
    return null;
  }
}

// light：只要名稱 / 啟用 / 分類 / 來源（總覽、組合、衝突、隨機換裝等），
// 略過找預覽圖與數 ini 這兩個會往子資料夾遞迴的步驟，MOD 多的時候快很多
function makeMod(fullPath, category, light = false) {
  const name = path.basename(fullPath);
  let mtime = 0;
  try { mtime = dirCache.stat(fullPath).mtimeMs; } catch {}
  if (light) {
    const hasOrigin = safeReaddir(fullPath).some((e) => e.isFile() && e.name.toLowerCase() === '.modhub.json');
    return {
      id: fullPath,
      path: fullPath,
      folderName: name,
      name: cleanName(name),
      enabled: !isDisabledName(name),
      category,
      preview: null,
      previews: undefined,
      iniCount: undefined,
      mtime,
      origin: hasOrigin ? readOrigin(fullPath) : null,
    };
  }
  const info = inspectModDir(fullPath);
  return {
    id: fullPath,
    path: fullPath,
    folderName: name,
    name: cleanName(name),
    enabled: !isDisabledName(name),
    category,
    preview: info.preview,
    previews: info.previews,
    iniCount: info.iniCount,
    mtime,
    origin: info.hasOrigin ? readOrigin(fullPath) : null,
  };
}

/**
 * 判斷第一層資料夾是「分類」還是「MOD」
 *  - 直接含 .ini → MOD
 *  - 有封面圖 / 在已知角色名單 → 分類
 *  - 其他（例如下載解壓多出來的外層資料夾）→ MOD
 */
function isCategoryFolder(dir, entries, knownCategories, character) {
  const hasCover = entries.some((e) => e.isFile() && path.parse(e.name).name.toLowerCase() === '_cover');
  const hasSubdirs = entries.some((e) => e.isDirectory());
  // 直接含 .ini 通常是 MOD；但「角色名 + _cover + 有子資料夾」是 QAQ 的角色資料夾，
  // 只是裡面多放了零散的 ini（例如版本修正檔）
  if (hasIniDirect(entries) && !(character && hasCover && hasSubdirs)) return false;
  // 從 ModHub 裝好的 MOD 剛好叫角色的簡稱（Topaz）：有來源紀錄就還是 MOD
  if (!hasCover && entries.some((e) => e.isFile() && e.name.toLowerCase() === '.modhub.json')) return false;
  if (character) return true;
  const name = cleanName(path.basename(dir));
  if (knownCategories && knownCategories.has(name.toLowerCase())) return true;
  return hasCover;
}

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
/** 直接放在 Mods 底下（未分類）：這一層的資料夾是 MOD 還是分類，要看名稱、ini 和 _cover 圖才知道 */
const isLoose = (modsRoot, modPath) => samePath(path.dirname(path.resolve(modPath)), modsRoot);
const isCoverFile = (e) => e.isFile() && path.parse(e.name).name.toLowerCase() === '_cover';

/**
 * 放在 Mods 第一層時，掃描會不會把這個資料夾當成分類
 * @param opts 掃描選項 { knownCategories, matchCharacter }
 * @param o { name：改成這個名稱的話, ignoreCover：不看 _cover 圖 }
 */
function isCategoryAt(dir, opts = {}, { name = path.basename(dir), ignoreCover = false } = {}) {
  const entries = safeReaddir(dir).filter((e) => !ignoreCover || !isCoverFile(e));
  return isCategoryFolder(path.join(path.dirname(dir), name), entries, opts?.knownCategories, opts?.matchCharacter?.(name) || null);
}

/**
 * 這個角色的 MOD 要放進哪個資料夾：已經有分類就用它，沒有就用角色名（呼叫端建立）
 * 使用者可能有個散裝 MOD 剛好叫這個名字：絕對不能放進別人的 MOD 裡，改用另一個認得出是同一個角色的名稱
 * @param moving 正要移進去的 MOD：它自己占著的名稱不算
 */
function characterFolder(modsRoot, ch, opts = {}, moving = null) {
  const at = (n) => path.join(modsRoot, n);
  const mine = (n) => moving && samePath(at(n), moving);
  const who = (n) => opts?.matchCharacter?.(n)?.id;
  const hits = fs.readdirSync(modsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !mine(d.name) && who(d.name) === ch.id && isCategoryAt(at(d.name), opts)).map((d) => d.name);
  if (hits.length) return hits.find((n) => !isDisabledName(n)) || hits[0];
  const free = (n) => [n, `DISABLED_${n}`].every((x) => mine(x) || !fs.existsSync(at(x)));
  const usable = (n) => free(n) || (!mine(n) && fs.existsSync(at(n)) && isCategoryAt(at(n), opts) && [undefined, ch.id].includes(who(n)));
  if (usable(ch.name)) return ch.name;
  const other = [ch.nameTw, ch.en, `「${ch.name}」`].map((n) => String(n || '').replace(BAD_CHARS, '').replace(/[. ]+$/, '').trim())
    .find((n) => n && who(n) === ch.id && usable(n));
  if (!other) throw new Error(`「${ch.name}」現在是一個 MOD 的資料夾，不能當成角色分類。請先把那個 MOD 改名，再試一次`);
  return other;
}

/** 選了既有分類，但那個名稱其實是一個 MOD（清單是舊的）：停下來，不要放進別人的 MOD 裡 */
function assertCategory(modsRoot, name, opts, moving = null) {
  const dir = path.join(modsRoot, String(name || ''));
  if (!fs.existsSync(dir) || (moving && samePath(dir, moving)) || isCategoryAt(dir, opts)) return;
  throw new Error(`「${name}」是一個 MOD 的資料夾，不能把別的 MOD 放進去。請按「重新掃描」再選一次`);
}

/** 未分類的 MOD 要裝成什麼名稱：剛好是角色或分類名稱時會被當成分類，後面補上 MOD */
function looseName(dir, name, opts) {
  const isCat = (n) => isCategoryAt(dir, opts, { name: n, ignoreCover: true });
  if (!isCat(name)) return name;
  if (isCat(`${name} MOD`)) throw new Error(`「${name}」會被當成分類資料夾，請換一個資料夾名稱`);
  return `${name} MOD`;
}

function charInfo(c) {
  return c ? { id: c.id, name: c.name, nameTw: c.nameTw || c.name, en: c.en, avatar: c.avatar || null, meta: c.meta || {} } : null;
}

/**
 * 掃描一個 Mods 目錄
 * @returns {{categories: Array, mods: Array}}
 */
function scanMods(modsDir, opts = {}) {
  return dirCache.batch(() => scanAll(modsDir, opts));
}

function scanAll(modsDir, { knownCategories, matchCharacter, guessCharacter, characters, light = false }) {
  const categories = [];
  const mods = [];
  const links = []; // 連到別處的資料夾（junction）：不管理，只告訴使用者有這些
  const addLinks = (list, dir, rel) => {
    if (light) return;
    for (const l of list) if (l.isSymbolicLink()) try { if (fs.statSync(path.join(dir, l.name)).isDirectory()) links.push(path.join(rel, l.name)); } catch { /* 連結已失效 */ }
  };
  const UNCATEGORIZED = '未分類';
  const matchedIds = new Set();

  const top = safeReaddir(modsDir).sort(byModName);
  addLinks(top, modsDir, '');
  for (const e of top) {
    if (!e.isDirectory()) continue;
    const full = path.join(modsDir, e.name);
    if (isCopying(full)) continue;
    const entries = safeReaddir(full);
    const character = matchCharacter ? matchCharacter(e.name) : null;
    if (isCategoryFolder(full, entries, knownCategories, character)) {
      // 整個分類資料夾叫 DISABLED_…：3DMigoto 連裡面一起略過。enabled 仍照 MOD 自己的名稱（切換、預設組合靠它），另外標出來
      const off = isDisabledName(e.name);
      const catMods = entries
        .filter((c) => c.isDirectory() && !isCopying(path.join(full, c.name)))
        .sort(byModName)
        .map((c) => ({ ...makeMod(path.join(full, c.name), e.name, light), ...(off && { parentDisabled: true }) }));
      addLinks(entries, full, e.name);
      if (character) matchedIds.add(character.id);
      const cover = findCover(full, entries);
      categories.push({
        name: e.name,
        path: full,
        cover: cover || character?.avatar || null,
        hasOwnCover: Boolean(cover),
        character: charInfo(character),
        total: catMods.length,
        enabled: catMods.filter(inGame).length,
        ...(off && { disabled: true }),
      });
      mods.push(...catMods);
    } else {
      const mod = makeMod(full, UNCATEGORIZED, light);
      // 未分類 MOD 名稱若能對應角色，標出建議分類
      const guess = (guessCharacter || matchCharacter)?.(mod.name) || null;
      if (guess) {
        mod.suggestedCategory = guess.name;
        mod.suggestedCharId = guess.id;
      }
      mods.push(mod);
    }
  }

  // 圖鑑裡有、但 Mods 裡還沒有資料夾的角色
  const missingCharacters = (characters || [])
    .filter((c) => !matchedIds.has(c.id))
    .map(charInfo);

  const uncategorized = mods.filter((m) => m.category === UNCATEGORIZED);
  if (uncategorized.length) {
    categories.push({
      name: UNCATEGORIZED,
      path: modsDir,
      cover: null,
      total: uncategorized.length,
      enabled: uncategorized.filter((m) => m.enabled).length,
      virtual: true,
    });
  }
  categories.sort((a, b) => (a.virtual ? 1 : 0) - (b.virtual ? 1 : 0) || a.name.localeCompare(b.name, 'zh-Hant'));
  return { categories, mods, missingCharacters, ...(links.length && { links }) };
}

/** 為角色建立分類資料夾，並放入頭像當 _cover */
function createCategory(modsRoot, name, avatar) {
  const target = path.join(modsRoot, name);
  assertInside(modsRoot, target);
  if (/[<>:"/\\|?*]/.test(name)) throw new Error(`資料夾名稱含非法字元：${name}`);
  fs.mkdirSync(target, { recursive: true });
  if (avatar && fs.existsSync(avatar) && !findCover(target)) {
    fs.copyFileSync(avatar, path.join(target, `_cover${path.extname(avatar)}`));
  }
  return target;
}

/** 把 MOD 移進某個分類資料夾（不存在就建立） */
function moveModToCategory(modsRoot, modPath, categoryName, avatar) {
  assertInside(modsRoot, modPath);
  const wanted = path.resolve(modsRoot, categoryName);
  const rel = path.relative(path.resolve(modPath), wanted);
  if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    // MOD 資料夾和目標分類同名（或分類在 MOD 裡面）：先改成暫時名稱，再建分類、移進去
    if (rel) throw new Error('目標分類位在這個 MOD 裡面，無法移動');
    const temp = path.join(path.dirname(modPath), `.modhub-move-${Date.now()}`);
    renameDir(modPath, temp);
    let createdCat = null;
    try {
      const catDir = createCategory(modsRoot, categoryName, avatar);
      createdCat = catDir;
      const target = path.join(catDir, path.basename(modPath));
      fs.renameSync(temp, target);
      return target;
    } catch (e) {
      if (createdCat && fs.existsSync(createdCat)) {
        try {
          const rest = fs.readdirSync(createdCat, { withFileTypes: true });
          if (rest.every((f) => f.isFile() && /^_cover\.[a-z0-9]+$/i.test(f.name))) {
            for (const f of rest) fs.rmSync(path.join(createdCat, f.name), { force: true });
            fs.rmdirSync(createdCat);
          }
        } catch {}
      }
      if (fs.existsSync(temp) && !fs.existsSync(modPath)) {
        try { fs.renameSync(temp, modPath); } catch {} // 失敗就還原
      }
      throw e;
    }
  }
  const catDir = createCategory(modsRoot, categoryName, avatar);
  if (samePath(path.dirname(modPath), catDir)) return modPath;
  const base = path.basename(modPath);
  const target = path.join(catDir, base);
  // 啟用版或停用版任一個在都不行：兩個並存會共用標籤與備註（後來的蓋掉原本的），而且都切換不了
  const clash = [base, cleanName(base), `DISABLED_${cleanName(base)}`].find((n) => fs.existsSync(path.join(catDir, n)));
  if (clash) throw new Error(`「${categoryName}」裡已有同名資料夾：${clash}`);
  renameDir(modPath, target);
  return target;
}

/** 把頭像複製成分類的 _cover（只在沒有封面時） */
function writeCover(modsRoot, categoryPath, avatar) {
  assertInside(modsRoot, categoryPath);
  if (findCover(categoryPath)) return false;
  fs.copyFileSync(avatar, path.join(categoryPath, `_cover${path.extname(avatar)}`));
  return true;
}

function assertInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`路徑不在 Mods 目錄內：${target}`);
  }
}

/** 啟用或停用一個 MOD（重新命名資料夾），回傳新路徑 */
function setModEnabled(modsRoot, modPath, enabled) {
  assertInside(modsRoot, modPath);
  const dir = path.dirname(modPath);
  const base = path.basename(modPath);
  const currentlyEnabled = !isDisabledName(base);
  if (currentlyEnabled === enabled) return modPath;
  const newBase = enabled ? cleanName(base) : `DISABLED_${base}`;
  const target = path.join(dir, newBase);
  if (fs.existsSync(target)) {
    throw new Error(`已有同名資料夾，無法切換：${newBase}`);
  }
  renameDir(modPath, target);
  return target;
}

// Windows 資料夾名稱不能用的字元與保留名稱
const BAD_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** 使用者輸入的 MOD 名稱 → 安全的資料夾名稱（不合法就丟錯） */
function sanitizeFolderName(name) {
  const n = String(name || '').replace(BAD_CHARS, '').replace(/[. ]+$/, '').trim().slice(0, 120).replace(/[. ]+$/, '');
  if (!n || n === '.' || n === '..') throw new Error('請輸入名稱（不能只有符號）');
  if (RESERVED.test(n)) throw new Error(`「${n}」是 Windows 保留的名稱`);
  if (DISABLED_RE.test(n)) throw new Error('名稱不能以 DISABLED 開頭（那是停用 MOD 用的前綴）');
  return n;
}

/**
 * 改 MOD 資料夾名稱：停用中的保留 DISABLED_ 前綴；只改大小寫也可以
 * @returns 新路徑
 */
function renameMod(modsRoot, modPath, newName) {
  assertInside(modsRoot, modPath);
  const clean = sanitizeFolderName(newName);
  const dir = path.dirname(modPath);
  const base = path.basename(modPath);
  const next = isDisabledName(base) ? `DISABLED_${clean}` : clean;
  if (next === base) return modPath;
  const target = path.join(dir, next);
  const caseOnly = next.toLowerCase() === base.toLowerCase();
  const clash = !caseOnly && (fs.existsSync(target) || fs.existsSync(path.join(dir, isDisabledName(next) ? clean : `DISABLED_${clean}`)));
  if (clash) throw new Error(`同一個分類裡已有「${clean}」`);
  if (caseOnly) {
    // Windows 不分大小寫：先改成暫時名稱再改回來
    const temp = path.join(dir, `.modhub-rename-${Date.now()}`);
    renameDir(modPath, temp);
    try {
      renameDir(temp, target);
    } catch (e) {
      try { if (fs.existsSync(temp) && !fs.existsSync(modPath)) fs.renameSync(temp, modPath); } catch {}
      throw e;
    }
  } else {
    renameDir(modPath, target);
  }
  return target;
}

/** MOD 資料夾第一層的 _cover.*（自訂預覽圖會取代它們）；loose：未分類的 MOD，preview.* 也算 */
function modCoverFiles(modPath, loose = false) {
  return safeReaddir(modPath)
    .filter((e) => e.isFile() && (loose ? /^(?:_cover|preview)$/i : /^_cover$/i).test(path.parse(e.name).name) && IMAGE_EXT.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(modPath, e.name));
}

// 記著哪一張 preview.* 是使用者自己換的，更新 MOD 時才知道要帶到新版
const COVER_MARK = '.modhub-cover';

/**
 * 自訂預覽圖：寫成 MOD 資料夾第一層的 _cover.<副檔名>（findCover 最優先），原本的 preview 等圖片不動
 * 未分類的 MOD 寫成 preview.<副檔名>：第一層有 _cover 的資料夾會被當成分類，裡面的零件變成一個一個的 MOD
 * 舊的要先由呼叫端移到資源回收筒（modCoverFiles）
 */
function writeModCover(modsRoot, modPath, buf, ext) {
  assertInside(modsRoot, modPath);
  const e = String(ext || '').toLowerCase();
  if (!IMAGE_EXT.has(e)) throw new Error('只支援 PNG / JPG / WebP / GIF 圖片');
  const loose = isLoose(modsRoot, modPath);
  const file = path.join(modPath, `${loose ? 'preview' : '_cover'}${e === '.jpeg' ? '.jpg' : e}`);
  try {
    fs.writeFileSync(file, buf);
    if (loose) fs.writeFileSync(path.join(modPath, COVER_MARK), path.basename(file));
  } catch (err) { throw fsError(err, file); }
  return file;
}

/** 使用者自己換的預覽圖檔名（第一層）；沒有回 '' */
function customCover(modPath) {
  const images = fs.readdirSync(modPath, { withFileTypes: true }).filter((e) => e.isFile() && IMAGE_EXT.has(path.extname(e.name).toLowerCase())).map((e) => e.name);
  const cover = images.find((n) => /^_cover$/i.test(path.parse(n).name));
  if (cover) return cover;
  let mark = '';
  try { mark = fs.readFileSync(path.join(modPath, COVER_MARK), 'utf8').trim(); } catch { /* 沒換過 */ }
  return images.includes(mark) ? mark : '';
}

/** 未分類的 MOD 裡有 _cover.*（壓縮檔附的、從分類搬出來的）：改名，不然整個 MOD 會被當成分類。只改名，不刪也不蓋掉別的圖 */
function demoteCover(modPath) {
  try {
    const files = fs.readdirSync(modPath, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
    const used = new Set(files.map((n) => path.parse(n).name.toLowerCase()));
    for (const n of files.filter((f) => path.parse(f).name.toLowerCase() === '_cover')) {
      let name = ['preview', 'cover'].find((x) => !used.has(x));
      for (let i = 2; !name; i++) if (!used.has(`cover-${i}`)) name = `cover-${i}`;
      used.add(name);
      fs.renameSync(path.join(modPath, n), path.join(modPath, `${name}${path.extname(n)}`));
    }
  } catch (e) { console.warn('改預覽圖名稱失敗：', e); }
}

/** 同分類只保留指定 MOD 啟用（一角一皮）；中途失敗時盡力還原已停用的 MOD */
function enableOnly(modsRoot, modPath) {
  assertInside(modsRoot, modPath);
  const parent = path.dirname(modPath);
  if (samePath(parent, modsRoot)) {
    throw new Error('未分類的 MOD 不支援「只啟用這個」');
  }
  const changed = [];
  try {
    for (const e of fs.readdirSync(parent, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const full = path.join(parent, e.name);
      if (samePath(full, modPath) || isDisabledName(e.name)) continue;
      changed.push(setModEnabled(modsRoot, full, false));
    }
    const newPath = setModEnabled(modsRoot, modPath, true);
    return { newPath, disabled: changed };
  } catch (e) {
    for (const p of changed) { try { setModEnabled(modsRoot, p, true); } catch {} }
    throw e;
  }
}

module.exports = {
  isLoose,
  isCategoryAt,
  characterFolder,
  assertCategory,
  looseName,
  customCover,
  demoteCover,
  COVER_MARK,
  readOrigin,
  fsError,
  renameDir,
  findPreviews,
  sanitizeFolderName,
  renameMod,
  modCoverFiles,
  writeModCover,
  IMAGE_EXT,
  scanMods,
  setModEnabled,
  enableOnly,
  createCategory,
  moveModToCategory,
  writeCover,
  isDisabledName,
  inGame,
  cleanName,
  findCover,
  findPreviewDeep,
  assertInside,
};
