// MOD 掃描與啟用/停用邏輯（純 Node，可單獨測試）
//
// 目錄慣例（與 QAQ Manager 相容）：
//   Mods/<分類(角色)>/<MOD>/...   分類資料夾可有 _cover.png/.webp/.jpg
//   Mods/<MOD>/...                未分類 MOD
// 3DMigoto 會略過名稱以 "DISABLED" 開頭的資料夾，因此停用 = 加上 DISABLED_ 前綴。

const fs = require('node:fs');
const path = require('node:path');
const dirCache = require('./dir-cache.cjs');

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
    const entries = safeReaddir(d).sort((a, b) => a.name.localeCompare(b.name));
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

function countIni(dir, depth = 0) {
  let n = 0;
  for (const e of safeReaddir(dir)) {
    if (e.isFile() && e.name.toLowerCase().endsWith('.ini')) n++;
    else if (e.isDirectory() && depth < 6) n += countIni(path.join(dir, e.name), depth + 1);
  }
  return n;
}

/** 線上來源（.modhub.json）；沒有回 null。linked：使用者自己連結的，unsure：不確定裝的是哪個檔案 */
function readOrigin(dir) {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, '.modhub.json'), 'utf8'));
    // fileId、fileName、md5：更新時用來判斷裝的那個檔案有沒有新版（electron/mod-updates.cjs compareFiles）
    return {
      source: o.source, modId: String(o.modId), fileId: o.fileId ? String(o.fileId) : null, fileName: o.fileName || '', name: o.name || '', version: o.version || '', url: o.url || '', updatedAt: o.updatedAt || 0, installedAt: o.installedAt,
      ...(o.md5 && { md5: String(o.md5) }), ...(o.linked && { linked: true }), ...(o.unsure && { unsure: true }),
    };
  } catch { return null; }
}

// light：只要名稱 / 啟用 / 分類 / 來源（總覽、組合、衝突、隨機換裝等），
// 略過找預覽圖與數 ini 這兩個會往子資料夾遞迴的步驟，MOD 多的時候快很多
function makeMod(fullPath, category, light = false) {
  const name = path.basename(fullPath);
  let mtime = 0;
  try { mtime = dirCache.stat(fullPath).mtimeMs; } catch {}
  const origin = readOrigin(fullPath);
  const preview = light ? null : findPreviewDeep(fullPath);
  return {
    id: fullPath,
    path: fullPath,
    folderName: name,
    name: cleanName(name),
    enabled: !isDisabledName(name),
    category,
    preview,
    previews: light ? undefined : findPreviews(fullPath, preview),
    iniCount: light ? undefined : countIni(fullPath),
    mtime,
    origin,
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
  if (character) return true;
  const name = cleanName(path.basename(dir));
  if (knownCategories && knownCategories.has(name.toLowerCase())) return true;
  return hasCover;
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
  const UNCATEGORIZED = '未分類';
  const matchedIds = new Set();

  for (const e of safeReaddir(modsDir).sort(byModName)) {
    if (!e.isDirectory()) continue;
    const full = path.join(modsDir, e.name);
    const entries = safeReaddir(full);
    const character = matchCharacter ? matchCharacter(e.name) : null;
    if (isCategoryFolder(full, entries, knownCategories, character)) {
      const catMods = entries
        .filter((c) => c.isDirectory())
        .sort(byModName)
        .map((c) => makeMod(path.join(full, c.name), e.name, light));
      if (character) matchedIds.add(character.id);
      const cover = findCover(full, entries);
      categories.push({
        name: e.name,
        path: full,
        cover: cover || character?.avatar || null,
        hasOwnCover: Boolean(cover),
        character: charInfo(character),
        total: catMods.length,
        enabled: catMods.filter((m) => m.enabled).length,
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
  return { categories, mods, missingCharacters };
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
    try {
      const catDir = createCategory(modsRoot, categoryName, avatar);
      const target = path.join(catDir, path.basename(modPath));
      fs.renameSync(temp, target);
      return target;
    } catch (e) {
      if (fs.existsSync(temp) && !fs.existsSync(modPath)) fs.renameSync(temp, modPath); // 失敗就還原
      throw e;
    }
  }
  const catDir = createCategory(modsRoot, categoryName, avatar);
  if (path.resolve(path.dirname(modPath)) === path.resolve(catDir)) return modPath;
  const target = path.join(catDir, path.basename(modPath));
  if (fs.existsSync(target)) throw new Error(`「${categoryName}」裡已有同名資料夾：${path.basename(modPath)}`);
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
  const n = String(name || '').replace(BAD_CHARS, '').replace(/[. ]+$/, '').trim().slice(0, 120);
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
    renameDir(temp, target);
  } else {
    renameDir(modPath, target);
  }
  return target;
}

/** MOD 資料夾第一層的 _cover.*（自訂預覽圖會取代它們） */
function modCoverFiles(modPath) {
  return safeReaddir(modPath)
    .filter((e) => e.isFile() && path.parse(e.name).name.toLowerCase() === '_cover' && IMAGE_EXT.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(modPath, e.name));
}

/**
 * 自訂預覽圖：寫成 MOD 資料夾第一層的 _cover.<副檔名>（findCover 最優先），原本的 preview 等圖片不動
 * 舊的 _cover.* 要先由呼叫端移到資源回收筒（modCoverFiles）
 */
function writeModCover(modsRoot, modPath, buf, ext) {
  assertInside(modsRoot, modPath);
  const e = String(ext || '').toLowerCase();
  if (!IMAGE_EXT.has(e)) throw new Error('只支援 PNG / JPG / WebP / GIF 圖片');
  const file = path.join(modPath, `_cover${e === '.jpeg' ? '.jpg' : e}`);
  try { fs.writeFileSync(file, buf); } catch (err) { throw fsError(err, file); }
  return file;
}

/** 同分類只保留指定 MOD 啟用（一角一皮） */
function enableOnly(modsRoot, modPath) {
  const parent = path.dirname(modPath);
  if (path.resolve(parent) === path.resolve(modsRoot)) {
    throw new Error('未分類的 MOD 不支援「只啟用這個」');
  }
  const changed = [];
  for (const e of safeReaddir(parent)) {
    if (!e.isDirectory()) continue;
    const full = path.join(parent, e.name);
    if (full === modPath || isDisabledName(e.name)) continue;
    changed.push(setModEnabled(modsRoot, full, false));
  }
  const newPath = setModEnabled(modsRoot, modPath, true);
  return { newPath, disabled: changed };
}

module.exports = {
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
  cleanName,
  findCover,
  findPreviewDeep,
  assertInside,
};
