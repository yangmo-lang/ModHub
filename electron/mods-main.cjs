// 本機 MOD 相關的 IPC：掃描、啟用 / 停用、分類與角色對應、按鍵、預設組合、刪除、
// 多選批次操作、衝突偵測、備份管理、首頁總覽、開啟資料夾
// 從 main.cjs 拆出來；main.cjs 只負責視窗、協定、其他功能的註冊與共用狀態（ctx）
const path = require('node:path');
const { humanize } = require('./err-text.cjs');
const fs = require('node:fs');
const { app, BrowserWindow, dialog, shell } = require('electron');
const scanner = require('./scanner.cjs');
const dirCache = require('./dir-cache.cjs');
const config = require('./config.cjs');
const chars = require('./characters.cjs');
const skland = require('./skland.cjs');
const conflicts = require('./conflicts.cjs');
const backups = require('./backups.cjs');
const overviewLib = require('./overview.cjs');
const modUpdates = require('./mod-updates.cjs');
const presets = require('./presets.cjs');
const launcher = require('./launcher.cjs');
const { createModsWatcher } = require('./watcher.cjs');
const eff = require('./eff.cjs');
const keybinds = require('./keybinds.cjs');
const { createUndo } = require('./undo.cjs');
const health = require('./mod-health.cjs');
const shaderFixes = require('./shader-fixes.cjs');
const modOptions = require('./mod-options.cjs');
const modTags = require('./mod-tags.cjs');
const presetShare = require('./preset-share.cjs');
const prelaunch = require('./prelaunch.cjs');
const randomOutfit = require('./random-outfit.cjs');
const fileOps = require('./file-ops.cjs');
const screenshots = require('./screenshots.cjs');
const archive = require('./archive.cjs');
const installer = require('./installer.cjs');
const epic = require('./epic.cjs');

const LIGHT = { light: true };
const MAX_INI_CACHE = 5000;
const keyCache = new Map(); // ini 路徑 → 解析過的按鍵（依大小 + 修改時間失效）
const libCache = new Map(); // ini 路徑 → namespace 與引用的函式庫（缺少前置 MOD 用，同樣依大小 + 修改時間失效）
const coreCache = new Map(); // 匯入器資料夾 → { at, names }：內建函式庫只在 XXMI 更新時會變
function coreOf(importerDir) {
  const hit = coreCache.get(importerDir);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.names;
  const names = health.coreNamespaces(importerDir);
  coreCache.set(importerDir, { at: Date.now(), names });
  return names;
}
const healthCaches = new Map(); // 遊戲 → Map(ini 路徑 → 開遊戲前檢查解析過的內容（同樣依大小 + 時間失效）)
const hashCache = new Map(); // ini 路徑 → TextureOverride hash（衝突偵測用，同樣依大小 + 修改時間失效）
/**
 * 快取超過上限時只丟用不到的；整個清掉的話，大型收藏每次掃描後都要全部重讀
 * current：目前這款的 MOD 資料夾（一定保留）；others：其他掃過的遊戲（還是太多時先丟）
 */
function evictCache(cache, max, current, others) {
  if (cache.size <= max) return;
  const inside = (file, dirs) => {
    for (let d = path.dirname(file); d !== path.dirname(d); d = path.dirname(d)) if (dirs.has(d)) return true;
    return false;
  };
  for (const k of cache.keys()) if (!inside(k, current) && !inside(k, others)) cache.delete(k);
  for (const k of cache.keys()) {
    if (cache.size <= max) break;
    if (!inside(k, current)) cache.delete(k);
  }
}
const scanned = new Map(); // gameId → 最近一次掃描到的 MOD 資料夾；最後一個就是目前這款
function noteScan(gameId, mods) {
  scanned.delete(gameId);
  scanned.set(gameId, new Set(mods.map((m) => path.normalize(m.path))));
}
function capCaches() {
  const all = [...scanned.values()];
  const current = all.pop() || new Set();
  const others = new Set(all.flatMap((s) => [...s]));
  for (const c of [keyCache, libCache, hashCache]) evictCache(c, MAX_INI_CACHE, current, others);
}
const { toCn } = chars;

// 介面每次掃描完會接著要更新結果與衝突：說的是剛剛那份清單，不用把整個 Mods 再查兩遍
const RECENT_MS = 3000;
const lastScan = new Map(); // gameId → { at, root, mods }
function recentScan(gameId, root) {
  const r = lastScan.get(gameId);
  return r && r.root === root && Date.now() - r.at < RECENT_MS ? r.mods : null;
}

const searchTextCache = new Map();
const MAX_SEARCH_CACHE = 2000;

/**
 * 介面搜尋用的額外文字：角色的中英文名，加上名稱 / 標籤 / 備註的繁簡兩種寫法
 * （資料夾常是簡體或英文，介面沒有 OpenCC，只能在這裡先轉好）
 */
function searchText(m, ch) {
  const base = [m.name, m.category, ch?.name, ch?.nameTw, ch?.en, ...(m.tags || []).map((t) => `#${t}`), m.note].filter(Boolean).join(' ');
  const hit = searchTextCache.get(base);
  if (hit !== undefined) return hit;
  const val = [...new Set([base, chars.toTw(base), toCn(base)])].join(' ').toLowerCase();
  if (searchTextCache.size >= MAX_SEARCH_CACHE) searchTextCache.clear();
  searchTextCache.set(base, val);
  return val;
}

/** 移到資源回收筒；失敗時的系統訊息是英文且看不出原因，換成可以照著處理的說明 */
async function trashDir(p) {
  try {
    await shell.trashItem(p);
  } catch (e) {
    throw new Error(`無法把「${path.basename(p).replace(/^DISABLED_/i, '')}」移到資源回收筒：可能正被其他程式使用（遊戲、檔案總管等），關掉後再試一次（系統訊息：${e.message}）`);
  }
}

// 這些只讀不改；其他通道可能動到 MOD 檔案，先丟掉「剛查過的檔案資訊」（dir-cache 的沿用）
const READ_ONLY = new Set(['mods:scan', 'mods:conflicts', 'mods:keys', 'mods:options', 'mods:undoPeek', 'overview:get', 'presets:list', 'shots:list', 'xxmi:available', 'archive:list', 'backups:list', 'backups:previous', 'mods:model', 'mods:modelImage', 'mods:hasModel', 'mods:originals', 'mods:originalsGet', 'shaderfix:leftover']);

/**
 * @param ctx {
 *   getSettings(), setSettings(next)（存檔）, gameById, gameLogo, effGameDir, effRoots,
 *   matcherFor, getChars, clearChars(gameId), launchXxmi
 * }
 * @returns { scanOptions }
 */
function register(rawIpc, ctx) {
  const ipcMain = { handle: (ch, fn) => rawIpc.handle(ch, READ_ONLY.has(ch) ? fn : (...args) => { dirCache.forget(); lastScan.clear(); return fn(...args); }) };
  const { gameById, gameLogo, effGameDir, effRoots, matcherFor, getChars, launchXxmi } = ctx;
  // settings 會被其他地方換掉（儲存設定），每次都重新取
  const S = () => ctx.getSettings();
  const undo = createUndo();
  const nameOf = (p) => path.basename(p).replace(/^DISABLED_/i, '');

  // 掃描選項：介面掃描與預設組合共用，兩邊對「哪些是分類、哪些是 MOD」的判斷才會一致
  // light：不找預覽圖、不數 ini（除了「本機 MOD」畫面本身，其他用途都用不到）
  const scanOptions = (gameId, { light = false } = {}) => {
    const game = gameById(gameId);
    const { c, matchCharacter, guessCharacter } = matcherFor(gameId);
    return {
      light,
      // 手動對應過的資料夾一定是分類：標成「不是角色」後認不出角色，不記著的話整個分類會變成一個 MOD，也沒有地方改回來
      knownCategories: new Set([...config.loadKnownCategories(S(), game), ...Object.keys(S().manualMap?.[gameId] || {}).map((n) => scanner.cleanName(n).toLowerCase())]),
      characters: c?.data.characters,
      matchCharacter: c ? matchCharacter : null,
      guessCharacter: c ? guessCharacter : null,
    };
  };

  // 外部（檔案總管等）改動 Mods 資料夾時通知介面；監看的是最近一次掃描的遊戲
  // 每款各自監看：主視窗在星鐵、面板叫出原神時，兩邊都要能自動更新
  const notifyChanged = (gameId, skip = null) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && (skip == null || w.webContents.id !== skip)) w.webContents.send('mods:changed', { gameId });
  };
  const watchers = new Map();
  const watcherOf = (gameId) => {
    if (!watchers.has(gameId)) watchers.set(gameId, createModsWatcher({ onChange: notifyChanged }));
    return watchers.get(gameId);
  };
  app.on('will-quit', () => { for (const w of watchers.values()) w.stop(); });

  // 按鍵說明要讀每個 ini；剛開機檔案還沒進快取時（防毒也會掃），幾百個 MOD 要好幾秒，全程凍住畫面。
  // 掃描時只花 KEY_BUDGET_MS，剩下的在背景慢慢讀，讀完再通知介面更新
  const KEY_BUDGET_MS = 30;
  const warmed = new Set(); // 背景讀過的 MOD：不再延後，免得一直重掃
  const warming = new Map(); // gameId → Promise
  const warmNext = new Map(); // gameId → 下一批
  function warmLater(gameId, paths) {
    if (!paths.length) return;
    if (warming.has(gameId)) { warmNext.set(gameId, paths); return; } // 讀到一半又重掃（剛停用的換了路徑）：這批讀完再補
    const counts = {};
    const run = (async () => {
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (paths.length) {
          const p = paths.shift();
          try {
            const keyCount = await keybinds.warmKeyBinds(p, keyCache);
            if (keyCount > 0) counts[p] = { keyCount };
          } catch { /* 讀不到的當作沒有按鍵 */ }
          warmed.add(p);
        }
      }));
    })().finally(() => {
      warming.delete(gameId);
      const next = (warmNext.get(gameId) || []).filter((p) => !warmed.has(p));
      warmNext.delete(gameId);
      warmLater(gameId, next);
      if (Object.keys(counts).length) {
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('mods:keysWarmed', { gameId, counts });
      }
    });
    warming.set(gameId, run);
  }

  // 終末地 EFF 的 MOD（gameId = 'EFF'）：角色資料沿用終末地
  function scanEffMods() {
    const dir = effGameDir();
    const st = eff.status(dir);
    const { c, guessCharacter } = matcherFor('EFMI');
    const base = {
      loader: 'eff',
      eff: st,
      modsDir: st.modsDir || '',
      allCharacters: c ? c.data.characters.map((x) => ({ id: x.id, name: x.name, nameTw: x.nameTw, en: x.en, avatar: x.avatar || null, meta: x.meta || {} })) : [],
      charDb: c ? { version: c.data.version, source: c.data.source, roleLabel: c.data.roleLabel, syncedAt: c.data.syncedAt, count: c.data.characters.length } : null,
      charDbSupported: false, // 同步圖鑑在 XXMI 那邊做
    };
    if (!st.gameFound || !fs.existsSync(eff.effPaths(dir).plugin)) {
      watcherOf(eff.EFF_ID).stop();
      return { ...base, missing: true, categories: [], mods: [] };
    }
    watcherOf(eff.EFF_ID).set(eff.EFF_ID, eff.effPaths(dir).plugin); // 一次監看 mods 與 mods_disabled
    const result = eff.scanEff(dir, { characters: c?.data.characters, guessCharacter: c ? guessCharacter : null });
    for (const cat of result.categories) cat.displayName = cat.character ? cat.character.nameTw : chars.toTw(cat.name);
    for (const m of result.mods) {
      m.categoryTw = m.character ? m.character.nameTw : chars.toTw(m.category);
      // EFF 也支援舊式 [Key…]；另外有 Ins 面板的滑桿 [ControlN]
      m.keyCount = keybinds.modKeyBinds(m.path, keyCache).length;
      m.controlCount = eff.modControls(m.path).length;
      m.searchText = searchText(m, m.character);
    }
    noteScan(eff.EFF_ID, result.mods);
    capCaches();
    return { ...base, ...result };
  }

  // 先在背景查過資料夾，真正掃描那一段是同步的：掃描與讀按鍵共用同一次資料夾確認
  ipcMain.handle('mods:scan', async (_e, gameId) => {
    if (gameId === eff.EFF_ID) return dirCache.batch(scanEffMods);
    gameById(gameId);
    const modsDir = config.modsDirFor(S(), gameId);
    if (!fs.existsSync(modsDir)) { watcherOf(gameId).stop(); return { modsDir, missing: true, categories: [], mods: [] }; }
    watcherOf(gameId).set(gameId, modsDir); // 要在查之前就監看：查的途中外部有變動才會再掃一次
    const primed = await dirCache.prime(modsDir);
    return dirCache.batch(() => scanGame(gameId, modsDir), { primed });
  });
  function scanGame(gameId, modsDir) {
    const { c } = matcherFor(gameId);
    const result = scanner.scanMods(modsDir, scanOptions(gameId));
    const manual = S().manualMap?.[gameId] || {};
    for (const cat of result.categories) {
      cat.displayName = cat.character ? cat.character.nameTw : chars.toTw(cat.name);
      cat.manual = Object.prototype.hasOwnProperty.call(manual, cat.name);
    }
    const tagMap = tagStore().get(gameId);
    const byName = new Map(result.categories.map((cat) => [cat.name, cat]));
    const deadline = Date.now() + KEY_BUDGET_MS;
    const cold = [];
    for (const m of result.mods) {
      m.key = presets.modKey(modsDir, m.path); // 和預設組合存的識別鍵相同，畫面用來比對目前是哪一組
      const t = tagMap[m.key];
      m.tags = t?.tags || [];
      m.note = t?.note || '';
      // 卡片上的分類名稱要和左側一致（英文資料夾對應到角色時顯示中文名）
      const cat = byName.get(m.category);
      m.categoryTw = cat?.displayName || chars.toTw(m.category);
      m.searchText = searchText(m, cat?.character);
      // ini 裡的 [Key…] 按鍵數（有快取）
      if (Date.now() > deadline && !warmed.has(m.path)) { cold.push(m.path); m.keyCount = 0; } else m.keyCount = keybinds.modKeyBinds(m.path, keyCache).length;
    }
    noteScan(gameId, result.mods);
    capCaches();
    if (warmed.size > MAX_INI_CACHE) warmed.clear();
    warmLater(gameId, cold);
    lastScan.set(gameId, { at: Date.now(), root: modsDir, mods: result.mods });
    return {
      modsDir,
      ...result,
      // 只數這次掃到的 MOD：刪掉的標籤留著（從資源回收筒還原時還在），但不算進清單
      allTags: tagStore().allTagsFrom(Object.fromEntries(result.mods.filter((m) => tagMap[m.key]).map((m) => [m.key, tagMap[m.key]]))),
      allCharacters: c ? c.data.characters.map((x) => ({ id: x.id, name: x.name, nameTw: x.nameTw, en: x.en, avatar: x.avatar || null, meta: x.meta || {} })) : [],
      charDb: c ? { version: c.data.version, source: c.data.source, roleLabel: c.data.roleLabel, syncedAt: c.data.syncedAt, count: c.data.characters.length } : null,
      charDbSupported: Boolean(chars.SOURCES[gameId]),
    };
  }

  ipcMain.handle('chars:sync', async (e, gameId) => {
    gameById(gameId);
    const data = await chars.syncCharacters(app.getPath('userData'), gameId, {
      onProgress: (p) => { if (!e.sender.isDestroyed()) e.sender.send('chars:progress', { gameId, ...p }); },
      loadEndfield: () => skland.loadEndfield(),
    });
    ctx.clearChars(gameId);
    return { version: data.version, count: data.characters.length, failed: data.failed };
  });

  ipcMain.handle('chars:setMapping', (_e, gameId, folderName, charId) => {
    gameById(gameId);
    const all = { ...(S().manualMap || {}) };
    const map = { ...(all[gameId] || {}) };
    if (charId === null || charId === undefined) delete map[folderName];
    else map[folderName] = String(charId);
    all[gameId] = map;
    ctx.setSettings({ ...S(), manualMap: all });
    return true;
  });

  ipcMain.handle('mods:moveToCategory', (e, gameId, modPath, target) => {
    const to = moveOne(gameId, modPath, target, e.sender?.id);
    undo.record(gameId, `移動「${nameOf(modPath)}」`, [{ from: modPath, to }]);
    return to;
  });
  // 搬移或改名後，預設組合裡記的是舊路徑：換成新的，組合才不會把它列成「找不到」（支援批次一次寫盤避免多次 fsync）
  const importerOf = (gameId) => (gameId !== eff.EFF_ID && S().xxmiRoot ? path.join(S().xxmiRoot, gameById(gameId).id) : '');
  /**
   * 搬到的位置以前屬於另一個現在不在的 MOD（封存了、在資源回收筒）：它的標籤、造型、所在的組合先記著，
   * 復原時放回去，不然之後把它還原回來就什麼都沒了
   */
  const displaced = new Map(); // 遊戲|鍵 → { tag, offAt, ini, had: [{ id, both }] }
  function noteDisplaced(gameId, pairs) {
    const froms = new Set(pairs.map((p) => p.from));
    const tags = tagStore().get(gameId);
    const usage = usageStore().get(gameId);
    const list = presetStore().list(gameId);
    const imp = importerOf(gameId);
    const iniOf = imp ? modOptions.userValuesReader(imp) : () => [];
    for (const p of pairs) {
      if (p.merge || froms.has(p.to)) continue;
      const d = { tag: tags[p.to], offAt: usage[p.to], ini: iniOf(p.newPath), had: list.filter((x) => x.enabled.includes(p.to)).map((x) => ({ id: x.id, at: x.updatedAt, both: x.enabled.includes(p.from) })) };
      const k = `${gameId}|${p.to}`;
      if (d.tag || d.offAt || d.ini.length || d.had.length) displaced.set(k, d); else displaced.delete(k);
      if (d.tag && !tags[p.from]) tagStore().update(gameId, [p.to], { tags: [], note: '' }); // 搬過來的沒有標籤：不要變成有別人的
    }
  }
  function putDisplaced(gameId, pairs) {
    const asOf = new Map(presetStore().list(gameId).map((x) => [x.id, x.updatedAt]));
    for (const p of pairs) {
      if (p.from === p.to) continue; // 只是啟用、停用的復原，位置沒變
      const k = `${gameId}|${p.from}`;
      const d = displaced.get(k);
      if (!d) continue;
      displaced.delete(k);
      if (d.tag) tagStore().putBack(gameId, p.from, d.tag);
      if (d.offAt) usageStore().mark(gameId, p.from, false, d.offAt);
      if (importerOf(gameId)) modOptions.putUserValues(importerOf(gameId), p.oldPath, d.ini);
      for (const h of d.had) {
        const x = asOf.get(h.id) === h.at && presetStore().get(gameId, h.id); // 之後重新存過的組合不動
        if (x) presetStore().update(gameId, h.id, { enabled: [...new Set([...x.enabled.filter((e) => h.both || e !== p.to), p.from])].sort(), wants: x.wants || [] });
      }
    }
  }
  function followPresetsMany(gameId, root, moves, { undoing = false } = {}) {
    const pairs = [];
    for (const { from: oldPath, to: newPath } of moves || []) {
      if (!newPath || newPath === oldPath) continue;
      const from = presets.modKey(root, oldPath);
      const to = presets.modKey(root, newPath);
      const base = path.basename(newPath).replace(/^DISABLED_?/i, '');
      const twin = [base, `DISABLED_${base}`].map((n) => path.join(path.dirname(newPath), n)).filter((p) => fs.existsSync(p)).length > 1;
      pairs.push({ from, to, merge: twin, oldPath, newPath });
    }
    if (!pairs.length) return 0;
    if (!undoing) try { noteDisplaced(gameId, pairs); } catch (e) { console.warn('記下被取代的標籤失敗：', e); }
    try { tagStore().renameKeys(gameId, pairs); } catch (e) { console.warn('改名後搬移標籤失敗：', e); }
    try { usageStore().renameKeys(gameId, pairs); } catch (e) { console.warn('改名後搬移停用紀錄失敗：', e); }
    try { shaderFixes.renameKeys(app.getPath('userData'), gameId, pairs); } catch (e) { console.warn('改名後更新著色器修正的紀錄失敗：', e); }
    try { if (gameId !== eff.EFF_ID && S().xxmiRoot) modOptions.followUserIni(path.join(S().xxmiRoot, gameById(gameId).id), pairs.filter((p) => !p.merge)); } catch (e) { console.warn('改名後搬移遊戲記住的造型失敗：', e); }
    backups.followMoves(backupRoot(), gameId, root, pairs.map((p) => ({ from: p.oldPath, to: p.newPath })));
    let n = 0;
    try { n = presetStore().renameKeys(gameId, pairs); } catch { /* 組合讀不到：下次開啟時列成找不到 */ }
    if (undoing) try { putDisplaced(gameId, pairs); } catch (e) { console.warn('放回原本的標籤失敗：', e); }
    return n;
  }
  function followPresets(gameId, root, oldPath, newPath) {
    return followPresetsMany(gameId, root, [{ from: oldPath, to: newPath }]);
  }
  const tagStore = () => modTags.createStore(path.join(app.getPath('userData'), 'mod-tags.json'));
  const usageStore = () => archive.createUsage(path.join(app.getPath('userData'), 'mod-usage.json')); // 停用時間（封存用）
  // 標籤與備註：paths 可以一次很多個（多選加標籤）
  ipcMain.handle('tags:update', (_e, gameId, paths, patch) => {
    if (gameId === eff.EFF_ID) throw new Error('EFF 的 MOD 不支援標籤');
    const root = config.modsDirFor(S(), gameById(gameId).id);
    const keys = (Array.isArray(paths) ? paths : []).map((p) => { scanner.assertInside(root, p); return presets.modKey(root, p); });
    return tagStore().update(gameId, keys, patch || {});
  });

  function moveOne(gameId, modPath, target, who) {
    const root = config.modsDirFor(S(), gameById(gameId).id);
    const to = moveRaw(gameId, root, modPath, target, who);
    followPresets(gameId, root, modPath, to);
    return to;
  }
  function moveRaw(gameId, root, modPath, target, who) {
    dirCache.forget();
    lastScan.delete(gameId);
    // target: { charId } 移到角色資料夾；或 { categoryName } 移到既有分類
    let to;
    if (target.charId) {
      const { c, byId } = matcherFor(gameId);
      const ch = c && byId.get(String(target.charId));
      if (!ch) throw new Error('找不到角色資料，請先同步圖鑑');
      // 若已有對應這個角色的資料夾（例如英文名），就用那個
      to = scanner.moveModToCategory(root, modPath, scanner.characterFolder(root, ch, scanOptions(gameId, LIGHT), modPath), ch.avatar);
    } else {
      scanner.assertCategory(root, target.categoryName, scanOptions(gameId, LIGHT), modPath);
      to = scanner.moveModToCategory(root, modPath, target.categoryName, null);
    }
    watcherOf(gameId).own([modPath, to], who);
    return to;
  }

  ipcMain.handle('chars:createCategory', (_e, gameId, charId) => {
    const root = config.modsDirFor(S(), gameById(gameId).id);
    const c = getChars(gameId)?.data.characters.find((x) => x.id === charId);
    if (!c) throw new Error('找不到角色資料，請先同步圖鑑');
    return scanner.createCategory(root, scanner.characterFolder(root, c, scanOptions(gameId, LIGHT)), c.avatar);
  });

  ipcMain.handle('chars:fillCovers', (_e, gameId) => {
    const root = config.modsDirFor(S(), gameById(gameId).id);
    const c = getChars(gameId);
    if (!c) throw new Error('請先同步圖鑑');
    const { categories } = scanner.scanMods(root, { matchCharacter: matcherFor(gameId).matchCharacter, light: true });
    let written = 0;
    for (const cat of categories) {
      if (!cat.hasOwnCover && cat.character?.avatar && scanner.writeCover(root, cat.path, cat.character.avatar)) written++;
    }
    return written;
  });

  // MOD 的按鍵設定明細（ini 的 [Key…] 區段）
  ipcMain.handle('mods:keys', (_e, gameId, modPath) => {
    if (gameId === eff.EFF_ID) {
      eff.locate(effGameDir(), modPath);
      return [...keybinds.modKeyBinds(modPath, keyCache), ...eff.modControls(modPath).map((c) => ({ file: 'mod.ini', ...c }))];
    }
    scanner.assertInside(config.modsDirFor(S(), gameById(gameId).id), modPath);
    return keybinds.modKeyBinds(modPath, keyCache);
  });

  /** @param who 做這件事的視窗（webContents id）：它自己會重新掃描，監看不用再通知它；系統匣做的不給 */
  const setEnabledRaw = (gameId, modPath, enabled, who, usage) => {
    dirCache.forget(); // 系統匣、啟動遊戲前也走這裡
    lastScan.delete(gameId);
    if (gameId === eff.EFF_ID) {
      const to = eff.setEnabled(effGameDir(), modPath, Boolean(enabled));
      watcherOf(gameId).own([modPath, to], who);
      return to;
    }
    const root = config.modsDirFor(S(), gameById(gameId).id);
    const to = scanner.setModEnabled(root, modPath, enabled);
    watcherOf(gameId).own([modPath, to], who);
    usage.mark(presets.modKey(root, to || modPath), Boolean(enabled), undefined, !enabled && Boolean(to) && to !== modPath);
    return to;
  };
  /**
   * 停用時間先收著，全部做完再 save() 一次：一次動很多個時不要每個都讀寫檔案，
   * 檔案剛好被占用時會一個一個卡住畫面。save 失敗只是少記時間，不影響已經做完的啟用 / 停用
   */
  const usageBatch = (gameId) => {
    const marks = [];
    let before = null;
    return {
      offAt: (key) => { before = before || usageStore().get(gameId); return before[key]; },
      mark: (key, enabled, at, fresh) => marks.push({ key, enabled, at, fresh }),
      save: () => {
        if (!marks.length) return;
        try { usageStore().markMany(gameId, marks); } catch (e) { console.warn('記錄停用時間失敗：', e); }
      },
    };
  };
  /** 刪掉的 MOD 不留停用時間：之後同名的新 MOD 才不會一裝好就被當成停用很久 */
  function forgetUsage(gameId, paths) {
    if (gameId === eff.EFF_ID || !paths.length) return;
    const root = config.modsDirFor(S(), gameById(gameId).id);
    const usage = usageBatch(gameId);
    for (const p of paths) usage.mark(presets.modKey(root, p), true);
    usage.save();
  }
  /** 啟用 / 停用並做成復原用的一步；啟用時記下原本的停用時間，復原後才不會變成「剛剛停用」。usage 由呼叫端 save() */
  const enableStep = (gameId, modPath, enabled, who, usage) => {
    let offAt;
    if (enabled && gameId !== eff.EFF_ID) offAt = usage.offAt(presets.modKey(config.modsDirFor(S(), gameById(gameId).id), modPath));
    return { from: modPath, to: setEnabledRaw(gameId, modPath, enabled, who, usage), offAt };
  };
  ipcMain.handle('mods:setEnabled', (e, gameId, modPath, enabled) => {
    const usage = usageBatch(gameId);
    const step = enableStep(gameId, modPath, enabled, e.sender?.id, usage);
    usage.save();
    undo.record(gameId, `${enabled ? '啟用' : '停用'}「${nameOf(modPath)}」`, [step]);
    return step.to;
  });

  // 透過 XXMI Launcher 啟動遊戲（opts.gui = 只開 XXMI 視窗）
  ipcMain.handle('xxmi:launch', async (_e, gameId, opts) => {
    const r = await launchXxmi(gameId, { gui: Boolean(opts?.gui), randomDone: Boolean(opts?.randomDone) });
    return { args: r.args };
  });
  ipcMain.handle('xxmi:available', () => fs.existsSync(launcher.launcherExe(S().xxmiRoot)));


  // ---------- 預設組合 ----------
  const presetStore = () => presets.createStore(path.join(app.getPath('userData'), 'presets.json'));
  const presetRoot = (gameId) => {
    const root = config.modsDirFor(S(), gameById(gameId).id);
    if (!fs.existsSync(root)) throw new Error(`找不到 Mods 資料夾：${root}`);
    return root;
  };
  const presetSummary = (p) => ({ id: p.id, name: p.name, count: p.enabled.length, keys: p.enabled, createdAt: p.createdAt, updatedAt: p.updatedAt, auto: Boolean(p.auto) });
  const planSummary = (plan) => ({
    toEnable: plan.toEnable.map((m) => m.key),
    toDisable: plan.toDisable.map((m) => m.key),
    missing: plan.missing,
    unchanged: plan.unchanged,
  });

  // ---- 分享組合：匯出 / 匯入 ----
  const sharedMods = (gameId) => {
    const root = presetRoot(gameId);
    return scanner.scanMods(root, scanOptions(gameId, LIGHT)).mods.map((m) => ({ key: presets.modKey(root, m.path), name: m.name, category: m.category, origin: m.origin }));
  };
  let pendingShare = null;
  ipcMain.handle('presets:export', async (e, gameId, id) => {
    const p = resolveWants(gameId, presetStore().get(gameId, id));
    if (!p) throw new Error('找不到這個組合');
    const data = presetShare.buildShare(gameId, p, sharedMods(gameId));
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      title: '分享預設組合',
      defaultPath: path.join(app.getPath('documents'), `ModHub-${gameId}-${presetShare.safeFileName(p.name)}.json`),
      filters: [{ name: 'ModHub 組合', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 1), 'utf8');
    return { file: r.filePath, count: data.mods.length, withSource: data.mods.filter((m) => m.origin).length };
  });
  ipcMain.handle('presets:importPick', async (e, gameId) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: '匯入別人分享的預設組合',
      properties: ['openFile'],
      filters: [{ name: 'ModHub 組合', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    let data;
    try { data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch { throw new Error('讀不到檔案或不是 JSON'); }
    presetShare.validateShare(data, gameById(gameId).id);
    const items = presetShare.matchShare(data, sharedMods(gameId), (name) => matcherFor(gameId).matchCharacter?.(name)?.id);
    pendingShare = { gameId, name: String(data.name || '匯入的組合'), items };
    return { name: pendingShare.name, items };
  });
  ipcMain.handle('presets:importCreate', (_e, gameId, name) => {
    if (!pendingShare || pendingShare.gameId !== gameId) throw new Error('請先選擇要匯入的組合檔');
    const store = presetStore();
    const base = String(name || pendingShare.name).trim().slice(0, 50) || '匯入的組合';
    const taken = new Set(store.list(gameId).map((p) => p.name));
    let title = base;
    for (let i = 2; taken.has(title); i++) title = `${base} (${i})`;
    // 這段時間可能已經裝了幾個：建立時再對一次
    const items = presetShare.matchShare({ mods: pendingShare.items }, sharedMods(gameId), (n) => matcherFor(gameId).matchCharacter?.(n)?.id);
    const p = store.create(gameId, title, presetShare.presetKeys(items), presetShare.wantsOf(items));
    changed();
    pendingShare = null;
    return presetSummary(p);
  });

  ipcMain.handle('presets:list', (_e, gameId) => presetStore().list(gameById(gameId).id).map(presetSummary));
  ipcMain.handle('presets:create', (_e, gameId, name) => {
    const root = presetRoot(gameId);
    const created = presetSummary(presetStore().create(gameId, name, presets.snapshot(root, scanOptions(gameId))));
    changed();
    return created;
  });
  // patch: { name } 改名；{ capture: true } 用目前狀態覆蓋
  ipcMain.handle('presets:update', (_e, gameId, id, patch = {}) => {
    gameById(gameId);
    const p = {};
    if (patch.name !== undefined) p.name = patch.name;
    if (patch.capture) p.enabled = presets.snapshot(presetRoot(gameId), scanOptions(gameId));
    const updated = presetSummary(presetStore().update(gameId, id, p));
    changed();
    return updated;
  });
  ipcMain.handle('presets:remove', (_e, gameId, id) => { const r = presetStore().remove(gameById(gameId).id, id); changed(); return r; });
  /** 匯入的組合裡當時還沒裝的：現在裝了（資料夾名稱多半不一樣）就換成本機的位置 */
  function resolveWants(gameId, p) {
    const want = (p?.wants || []).filter((w) => p.enabled.includes(w.key));
    if (!want.length) return p;
    // 組合裡已經有的本機 MOD 不能再拿來配（同一頁的另一個檔案會被認成它）
    const wantKeys = new Set(want.map((w) => w.key));
    const local = sharedMods(gameId).filter((m) => wantKeys.has(m.key) || !p.enabled.includes(m.key));
    const r = presetShare.matchShare({ mods: want }, local, (n) => matcherFor(gameId).matchCharacter?.(n)?.id);
    const got = new Map();
    for (const m of r) if (m.status === 'have' && ![...got.values()].includes(m.localKey)) got.set(m.key, m.localKey); // 一個 MOD 只配一項
    if (!got.size) return p;
    return presetStore().update(gameId, p.id, { enabled: [...new Set(p.enabled.map((k) => got.get(k) || k))].sort(), wants: want.filter((w) => !got.has(w.key)) });
  }
  ipcMain.handle('presets:preview', (_e, gameId, id) => {
    const root = presetRoot(gameId);
    const p = resolveWants(gameId, presetStore().get(gameId, id));
    if (!p) throw new Error('找不到這個組合');
    return planSummary(presets.planApply(root, p.enabled, scanOptions(gameId)));
  });
  ipcMain.handle('presets:apply', (e, gameId, id) => applyPreset(gameId, id, e.sender?.id));
  function applyPreset(gameId, id, who) {
    const root = presetRoot(gameId);
    const store = presetStore();
    const p = resolveWants(gameId, store.get(gameId, id));
    if (!p) throw new Error('找不到這個組合');
    fileOps.assertIdle(root);
    const opts = scanOptions(gameId);
    const plan = presets.planApply(root, p.enabled, opts);
    if (!plan.toEnable.length && !plan.toDisable.length) return { enabled: 0, disabled: 0, missing: plan.missing, errors: [] };
    // 套用前先記下目前狀態，套錯了可以用「套用前的狀態」切回來
    // 目前就是某個存過的組合時不用記：本來就切得回去，記了反而蓋掉更早、沒存過的那份
    const nowKeys = presets.snapshot(root, opts);
    // 組合裡已經刪掉的 MOD 不算（畫面標「✓ 目前」也是這樣比）
    const saved = store.list(gameId).filter((x) => !x.auto);
    const gone = new Set(presets.planApply(root, saved.flatMap((x) => x.enabled), opts).missing);
    const same = (x) => { const keys = x.enabled.filter((k) => !gone.has(k)); return keys.length === nowKeys.length && keys.every((k) => nowKeys.includes(k)); };
    if (id !== presets.BACKUP_ID && !saved.some(same)) store.backup(gameId, nowKeys);
    const steps = [];
    const usage = usageBatch(gameId);
    const { steps: _paths, ...r } = presets.applyPlan(root, plan, (from, on) => { const s = enableStep(gameId, from, on, who, usage); steps.push(s); return s.to; });
    usage.save();
    undo.record(gameId, `套用組合「${p.name}」`, steps);
    changed();
    return r;
  }
  // 系統匣選單用：每個遊戲的組合（沒有 Mods 資料夾的遊戲略過；單次讀取 presets.json）
  function presetMenu() {
    const listOf = presetStore().listAll();
    return config.GAMES.filter((g) => fs.existsSync(config.modsDirFor(S(), g.id)))
      .map((g) => ({ gameId: g.id, name: g.name, items: listOf(g.id).map(presetSummary) }));
  }
  const changed = () => { try { ctx.onPresetsChanged?.(); } catch (e) { console.warn('更新系統匣組合選單失敗：', e); } };

  // 刪除 MOD：確認後移到資源回收筒（不做永久刪除）
  ipcMain.handle('mods:trash', async (e, gameId, modPath) => {
    if (gameId === eff.EFF_ID) eff.locate(effGameDir(), modPath);
    else scanner.assertInside(config.modsDirFor(S(), gameById(gameId).id), modPath);
    if (!fs.statSync(modPath).isDirectory()) throw new Error('這不是 MOD 資料夾');
    const name = path.basename(modPath).replace(/^DISABLED_/i, '');
    const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender), {
      type: 'warning',
      title: '刪除 MOD',
      message: `要刪除「${name}」嗎？`,
      detail: `資料夾會移到資源回收筒，需要時可以從資源回收筒還原。

${modPath}`,
      buttons: ['移到資源回收筒', '取消'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (r.response !== 0) return false;
    watcherOf(gameId).own([modPath], e.sender?.id);
    await trashDir(modPath);
    undo.gone(gameId, `刪除「${name}」`, 'trash');
    forgetUsage(gameId, [modPath]);
    return true;
  });

  // ---------- 改名與自訂預覽圖 ----------
  ipcMain.handle('mods:rename', (e, gameId, modPath, newName) => {
    if (gameId === eff.EFF_ID) {
      const loc = eff.locate(effGameDir(), modPath);
      const clean = scanner.sanitizeFolderName(newName);
      const target = path.join(path.dirname(modPath), clean);
      if (target === modPath) return { path: modPath, presets: 0 };
      if (fs.existsSync(target) && target.toLowerCase() !== modPath.toLowerCase()) throw new Error(`已有同名資料夾：${clean}`);
      if (fs.existsSync(path.join(loc.other, path.relative(loc.root, target)))) throw new Error(`${loc.enabled ? 'mods_disabled' : 'mods'} 裡已有同名資料夾：${clean}`);
      scanner.renameDir(modPath, target);
      watcherOf(gameId).own([modPath, target], e.sender?.id);
      undo.record(gameId, `改名「${nameOf(modPath)}」`, [{ from: modPath, to: target }]);
      return { path: target, presets: 0 };
    }
    const root = config.modsDirFor(S(), gameById(gameId).id);
    if (scanner.isLoose(root, modPath) && scanner.isCategoryAt(modPath, scanOptions(gameId, LIGHT), { name: scanner.sanitizeFolderName(newName) })) {
      throw new Error(`「${String(newName).trim()}」是角色或分類的名稱，未分類的 MOD 叫這個名字會被當成分類資料夾。請換一個名稱，或先把它移到角色分類裡`);
    }
    const target = scanner.renameMod(root, modPath, newName);
    watcherOf(gameId).own([modPath, target], e.sender?.id);
    undo.record(gameId, `改名「${nameOf(modPath)}」`, [{ from: modPath, to: target }]);
    return { path: target, presets: followPresets(gameId, root, modPath, target) };
  });

  // src：{ path } 圖片檔（拖進來的）、{ dataUrl } 貼上的圖片，或不給 → 跳出選檔視窗
  // 3D 預覽（model3d.cjs）讀得懂的格式
  const MODEL_GAMES = new Set(['GIMI', 'SRMI', 'ZZMI', 'EFMI', 'WWMI', eff.EFF_ID]);
  const modelDir = (gameId, modPath) => {
    if (!MODEL_GAMES.has(gameId)) return '';
    if (gameId === eff.EFF_ID) { eff.locate(effGameDir(), modPath); return modPath; } // 不在 EFF 的資料夾裡會丟錯
    scanner.assertInside(config.modsDirFor(S(), gameId), modPath);
    return modPath;
  };
  /** 'model' 有 3D 模型、'pictures' 只換圖片、'' 都沒有 */
  ipcMain.handle('mods:hasModel', (_e, gameId, modPath) => {
    const d = modelDir(gameId, modPath);
    if (gameId === eff.EFF_ID) return d && require('./model-eff.cjs').hasModel(d) ? 'model' : '';
    const m3 = require('./model3d.cjs');
    return !d ? '' : m3.hasModel(d) ? 'model' : m3.hasPictures(d) ? 'pictures' : '';
  });
  // picked：3D 預覽裡切換的選項 { $變數: 值 }，只影響這次畫的，不改檔案
  ipcMain.handle('mods:model', (_e, gameId, modPath, picked, fill) => {
    const d = modelDir(gameId, modPath);
    if (!d) throw new Error('這個遊戲的 MOD 還不能看 3D 預覽');
    const dressed = (model) => (model.parts.some((p) => p.tint === 'hair') ? { ...model, portrait: portraitOf(gameId, d) } : model); // 頭髮沒有貼圖：畫面用角色頭像的髮色
    const note = ({ bare = [], faceless, noIris, ...model }) => { if (looks.size > 200) looks.clear(); looks.set(`${gameId}|${d}`, { bare, faceless, noIris: noIris || looks.get(`${gameId}|${d}`)?.noIris }); return dressed(model); };
    if (gameId === eff.EFF_ID) return note(require('./model-eff.cjs').readModel(d, { picked: picked || {}, lazy: true, original: fill ? originalOf(gameId, d) : null }));
    // 照遊戲裡現在切換到的樣子畫
    const saved = S().xxmiRoot ? modOptions.userValuesReader(path.join(S().xxmiRoot, gameId))(d).map((v) => [`$${v.rest.split('\\').pop()}`, Number(v.value)]).filter(([, v]) => Number.isFinite(v)) : [];
    for (const [k, v] of Object.entries(picked || {})) if (Number.isFinite(Number(v))) saved.push([k.toLowerCase(), Number(v)]);
    const m3 = require('./model3d.cjs');
    const options = S().xxmiRoot ? modOptions.modOptions(d, path.join(S().xxmiRoot, gameId)) : [];
    return { ...note(m3.readModel(d, { saved, lazy: true, game: gameId, original: fill ? originalOf(gameId, d) : null })), switches: m3.modelSwitches(d, options, saved) };
  });

  const portraitOf = (gameId, modPath) => {
    try {
      const { matchCharacter, guessCharacter } = scanOptions(gameId === eff.EFF_ID ? 'EFMI' : gameId, LIGHT);
      // 角色資料夾的名稱最準，其次是 MOD 自己的名稱
      const names = [path.basename(path.dirname(modPath)), path.basename(modPath)].map(scanner.cleanName);
      const who = matchCharacter?.(names[0]) || matchCharacter?.(names[1]) || guessCharacter?.(names[1]) || guessCharacter?.(names[0]);
      const file = who?.avatar;
      return file && fs.statSync(file).size < 8e6 ? fs.readFileSync(file) : null;
    } catch { return null; }
  };
  ipcMain.handle('mods:modelImage', (_e, gameId, modPath, id) => {
    const d = modelDir(gameId, modPath);
    if (!d) throw new Error('這個遊戲的 MOD 還不能看 3D 預覽');
    // * 開頭的是下載的原版部位
    return String(id).startsWith('*') ? require('./model3d.cjs').readImage(partsDir(), String(id).slice(1)) : require('./model3d.cjs').readImage(d, id);
  });

  // MOD 沒改的部位遊戲裡就是原版：從社群整理的資料庫下載（game-parts.cjs）
  const partsDir = () => path.join(app.getPath('userData'), 'game-parts');
  const looks = new Map(); // 遊戲|MOD → { bare: 換了模型、沒換貼圖的那幾塊, faceless: 沒附臉 }
  const DONOR = { gameId: 'SRMI', who: 'Firefly', part: 'Head' }; // 沒有原版臉部模型可以補的遊戲：借一張星鐵的臉，換上角色自己的瞳孔
  const wanted = new Map(); // 遊戲|MOD → { who, want }，預覽視窗開著的時候會問好幾次
  const wantOf = async (gameId, d) => {
    const gp = require('./game-parts.cjs');
    const load = (g) => gp.loadIndex({ gameId: g, dir: partsDir(), fetchJson: require('./net.cjs').fetchJson });
    const look = looks.get(`${gameId}|${d}`) || (gameId === eff.EFF_ID ? require('./model-eff.cjs') : require('./model3d.cjs')).readModel(d, { lazy: true });
    const lent = look.faceless ? await load(DONOR.gameId).catch(() => null) : null; // 借不到臉也要補自己的部位
    const donor = lent ? { face: null, parts: lent[DONOR.who]?.parts.filter((p) => p.name === DONOR.part) || [] } : null;
    if (wanted.size > 200) wanted.clear();
    if (!gp.supported(gameId)) { const only = donor && { who: '', want: { face: null, parts: [] }, donor }; wanted.set(`${gameId}|${d}`, only); return only; }
    const chars = await load(gameId);
    const traits = require('./model3d.cjs').traits(d);
    const who = gp.whoIs(chars, traits.hashes) || byName(chars, gameId, d);
    const found = who || donor ? { who, want: gp.missing(chars, who, { hashes: traits.gone, names: traits.names }), donor } : null;
    if (who) {
      if (look.faceless && look.noIris) found.want.face = chars[who].face; // 瞳孔從原版的臉部貼圖拿
      found.want.parts.push(...chars[who].parts.filter((p) => look.bare.includes(p.ib) && !found.want.parts.includes(p)).map((p) => ({ ...p, textureOnly: true })));
    }
    if (found && gameId === DONOR.gameId && found.want.parts.some((p) => p.name === DONOR.part)) found.donor = null; // 有本人的臉就不用借
    wanted.set(`${gameId}|${d}`, found);
    return found;
  };
  /** 雜湊值對不上（遊戲改版、MOD 太舊）：用角色資料夾或 MOD 的名稱找 */
  const byName = (chars, gameId, d) => {
    const flat = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    const all = new Map(Object.keys(chars).map((k) => [flat(k), k]));
    const { matchCharacter, guessCharacter } = scanOptions(gameId, LIGHT);
    for (const name of [path.basename(path.dirname(d)), path.basename(d)].map(scanner.cleanName)) {
      const c = matchCharacter?.(name) || guessCharacter?.(name);
      for (const n of [...(c?.names || []), c?.en, c?.name]) if (n && all.has(flat(n))) return all.get(flat(n));
    }
    return '';
  };
  const originalOf = (gameId, d) => {
    const found = wanted.get(`${gameId}|${d}`);
    if (!found) return null;
    try {
      const gp = require('./game-parts.cjs');
      const have = gp.supported(gameId) ? gp.cached({ gameId, want: found.want, dir: partsDir() }) : { face: null, parts: [], textures: new Map() };
      const lent = found.donor && gp.cached({ gameId: DONOR.gameId, want: found.donor, dir: partsDir() }).parts.find((p) => p.image);
      const donor = lent && gp.readPart(lent.file);
      return { donor: donor ? { ...donor, image: lent.image } : null, face: have.face, textures: have.textures, parts: have.parts.map((p) => ({ name: p.name, image: p.image, light: p.light, normalMap: p.normal, maps: require('./model3d.cjs').MAPS[gameId], face: gameId === 'SRMI', ...gp.readPart(p.file) })).filter((p) => p.index) };
    } catch (e) { console.warn('原版部位讀不到，只畫 MOD 的：', e); return null; }
  };
  /** @returns null 認不出角色；否則 { who, bytes: 還要下載多少, count: 缺幾個部位 } */
  ipcMain.handle('mods:originals', async (_e, gameId, modPath) => {
    const d = modelDir(gameId, modPath);
    const sign = (w) => (w ? JSON.stringify([w.want.parts.map((p) => `${p.vb}${p.name}${p.textureOnly || ''}`), w.want.face?.path, Boolean(w.donor)]) : '');
    const before = d && sign(wanted.get(`${gameId}|${d}`));
    const found = d && await wantOf(gameId, d);
    if (!found) return null;
    const gp = require('./game-parts.cjs');
    const left = (g, want) => (!want || !gp.supported(g) || gp.cached({ gameId: g, want, dir: partsDir() }).complete ? 0 : gp.sizeOf(want));
    return { who: found.who, changed: sign(found) !== before, count: found.want.parts.length + (found.want.face ? 1 : 0) + (found.donor ? 1 : 0), bytes: left(gameId, found.want) + left(DONOR.gameId, found.donor) };
  });
  ipcMain.handle('mods:originalsGet', async (_e, gameId, modPath) => {
    const d = modelDir(gameId, modPath);
    const found = d && (wanted.get(`${gameId}|${d}`) || await wantOf(gameId, d));
    if (!found) return false;
    const gp = require('./game-parts.cjs');
    const { getText } = require('./net.cjs');
    const fetchBuffer = async (url) => Buffer.from(await getText(url, { as: 'arrayBuffer', timeoutMs: 120000 }));
    for (const [g, want] of [[gameId, found.want], [DONOR.gameId, found.donor]]) if (want?.face || want?.parts.length) await gp.ensure({ gameId: g, want, dir: partsDir(), fetchBuffer });
    gp.trim(partsDir());
    return true;
  });

  ipcMain.handle('mods:setPreview', async (e, gameId, modPath, src) => {
    let root;
    if (gameId === eff.EFF_ID) { root = eff.locate(effGameDir(), modPath).root; } else {
      root = config.modsDirFor(S(), gameById(gameId).id);
      scanner.assertInside(root, modPath);
    }
    let buf;
    let ext;
    if (src?.dataUrl) {
      const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(src.dataUrl));
      if (!m) throw new Error('只支援 PNG / JPG / WebP / GIF 圖片');
      buf = Buffer.from(m[2], 'base64');
      ext = `.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    } else {
      let file = src?.path;
      if (!file) {
        const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
          title: '選擇預覽圖', properties: ['openFile'], filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
        });
        if (r.canceled || !r.filePaths[0]) return null;
        file = r.filePaths[0];
      }
      ext = path.extname(file).toLowerCase();
      if (!scanner.IMAGE_EXT.has(ext)) throw new Error('只支援 PNG / JPG / WebP / GIF 圖片');
      if (fs.statSync(file).size > 30 * 1024 * 1024) throw new Error('圖片太大（上限 30 MB）');
      buf = fs.readFileSync(file);
    }
    if (buf.length > 30 * 1024 * 1024) throw new Error('圖片太大（上限 30 MB）');
    // 舊的預覽圖移到資源回收筒，再寫新的；這個磁碟沒有回收筒的話就改名留著
    watcherOf(gameId).own([modPath], e.sender?.id);
    const loose = gameId !== eff.EFF_ID && scanner.isLoose(root, modPath);
    for (const old of scanner.modCoverFiles(modPath, loose)) await shell.trashItem(old).catch(() => fs.renameSync(old, `${old}.modhub-old-${Date.now()}`));
    return scanner.writeModCover(gameId === eff.EFF_ID ? path.dirname(root) : root, modPath, buf, ext);
  });

  // 換預覽圖時列出最近的遊戲截圖（遊戲的 ScreenShot 資料夾、Windows 截圖、Xbox Game Bar、設定 screenshotDir）
  ipcMain.handle('shots:list', (_e, gameId) => {
    const id = gameId === eff.EFF_ID ? 'EFMI' : gameById(gameId).id;
    const dirs = screenshots.candidateDirs({
      gameId: id,
      gameFolder: epic.xxmiGameFolder(S().xxmiRoot, id) || (id === 'EFMI' ? effGameDir() : ''),
      home: app.getPath('home'),
      custom: S().screenshotDir || '',
    });
    screenshots.remember(dirs);
    return { dirs, files: screenshots.listRecent(dirs) };
  });

  // ---------- 多選批次操作 ----------
  // 一個失敗不影響其他的；回傳 { done, errors: ['名稱：原因'] }
  const eachMod = async (paths, fn) => {
    const errors = [];
    let done = 0;
    for (const p of Array.isArray(paths) ? paths : []) {
      // 每幾個讓一次，不然一次動很多個時整個視窗都沒反應
      if (done % 8 === 7) await new Promise((r) => setImmediate(r));
      try { await fn(p); done++; } catch (e) { errors.push(`${path.basename(p).replace(/^DISABLED_/i, '')}：${humanize(e)}`); }
    }
    return { done, errors };
  };
  /** 整批改名、搬移時先不監看資料夾（electron/watcher.cjs 的 pause） */
  const eachQuiet = async (gameId, who, paths, fn) => {
    const resume = watcherOf(gameId).pause(who ?? null);
    try { return await eachMod(paths, fn); } finally { resume(); }
  };
  // opts.group：同一個 group 的多次呼叫復原時算一筆（例如「只啟用這個」先停用再啟用）
  ipcMain.handle('mods:setEnabledMany', async (e, gameId, paths, enabled, opts = {}) => {
    const who = e.sender?.id;
    const steps = [];
    const usage = usageBatch(gameId);
    const r = await eachQuiet(gameId, who, paths, (p) => steps.push(enableStep(gameId, p, enabled, who, usage)));
    usage.save();
    undo.record(gameId, opts.label || `${enabled ? '啟用' : '停用'} ${steps.length} 個 MOD`, steps, opts.group);
    return r;
  });
  /** 安裝 MOD 時停用同分類的其他 MOD（electron/online.cjs）：記停用時間、做成一筆復原 */
  const disableMods = async (gameId, paths, label) => {
    const steps = [];
    const usage = usageBatch(gameId);
    const r = await eachQuiet(gameId, null, paths, (p) => steps.push(enableStep(gameId, p, false, null, usage)));
    usage.save();
    undo.record(gameId, label, steps);
    return r;
  };
  ipcMain.handle('mods:moveMany', async (e, gameId, paths, target, opts = {}) => {
    const root = config.modsDirFor(S(), gameById(gameId).id);
    const steps = [];
    const r = await eachQuiet(gameId, e.sender?.id, paths, (p) => steps.push({ from: p, to: moveRaw(gameId, root, p, target, e.sender?.id) }));
    followPresetsMany(gameId, root, steps);
    undo.record(gameId, opts.label || `移動 ${steps.length} 個 MOD`, steps, opts.group);
    return r;
  });

  // ---------- 復原 ----------
  ipcMain.handle('mods:undoPeek', (_e, gameId) => undo.peek(gameId));
  ipcMain.handle('mods:undo', (e, gameId) => {
    const usage = usageBatch(gameId);
    const moved = [];
    const root = gameId === eff.EFF_ID ? null : config.modsDirFor(S(), gameById(gameId).id);
    const r = undo.undo(gameId, (from, to, step) => {
      watcherOf(gameId).own([from, to], e.sender?.id);
      if (gameId === eff.EFF_ID) return;
      moved.push({ from, to });
      if (scanner.isLoose(root, to) && !scanner.isLoose(root, from)) scanner.demoteCover(to); // 在分類裡換過預覽圖，搬回最外層會被當成分類
      const on = !scanner.isDisabledName(path.basename(to));
      // 停用時間也要跟著改，不然復原後再停用會被當成很久以前就停用了
      if (on === scanner.isDisabledName(path.basename(from))) usage.mark(presets.modKey(root, to), on, step.offAt || Date.now());
    });
    if (root && moved.length) followPresetsMany(gameId, root, moved, { undoing: true });
    usage.save();
    return r;
  });
  ipcMain.handle('mods:trashMany', async (e, gameId, paths) => {
    const list = Array.isArray(paths) ? paths : [];
    for (const p of list) {
      if (gameId === eff.EFF_ID) eff.locate(effGameDir(), p);
      else scanner.assertInside(config.modsDirFor(S(), gameById(gameId).id), p);
    }
    if (!list.length) return { done: 0, errors: [], cancelled: true };
    const names = list.map((p) => path.basename(p).replace(/^DISABLED_/i, ''));
    const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender), {
      type: 'warning',
      title: '刪除 MOD',
      message: `要刪除選取的 ${list.length} 個 MOD 嗎？`,
      detail: `資料夾會移到資源回收筒，需要時可以從資源回收筒還原。\n\n${names.slice(0, 12).join('\n')}${names.length > 12 ? `\n…另外 ${names.length - 12} 個` : ''}`,
      buttons: ['移到資源回收筒', '取消'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (r.response !== 0) return { done: 0, errors: [], cancelled: true };
    const gone = [];
    const r2 = await eachMod(list, async (p) => { watcherOf(gameId).own([p], e.sender?.id); await trashDir(p); gone.push(p); });
    forgetUsage(gameId, gone);
    if (gone.length) undo.gone(gameId, gone.length === 1 ? `刪除「${nameOf(gone[0])}」` : `刪除 ${gone.length} 個 MOD`, 'trash');
    return r2;
  });

  // ---------- MOD 衝突偵測（ini 的 TextureOverride hash） ----------
  // afterScan：介面剛掃描完接著問的，直接用那份清單
  ipcMain.handle('mods:conflicts', async (_e, gameId, afterScan) => {
    await warming.get(gameId); // 同一批 ini 還在背景讀：等它讀完，不要搶著同步讀而凍住畫面
    if (gameId === eff.EFF_ID) return { pairs: [], byMod: {} }; // EFF 的 MOD 格式不同，不檢查
    const root = config.modsDirFor(S(), gameById(gameId).id);
    if (!fs.existsSync(root)) return { pairs: [], byMod: {} };
    // 要帶 scanOptions：沒有 _cover 的角色資料夾才會被當成分類，不然整個資料夾被當成一個 MOD、漏掉裡面的衝突
    const coreAnd = (modsRoot, mods) => {
      const core = coreOf(path.join(S().xxmiRoot, gameById(gameId).id));
      return core && new Set([...core, ...health.looseNamespaces(modsRoot, mods.map((m) => m.path))]);
    };
    const recent = afterScan ? recentScan(gameId, root) : null;
    // 第一次要讀完每個 MOD 的 ini：分段讀進快取、中間讓出主程序，下面那一整段就只剩比對
    const queue = [...(recent || dirCache.batch(() => scanner.scanMods(root, scanOptions(gameId, LIGHT)).mods))];
    while (queue.length) {
      const since = Date.now();
      dirCache.batch(() => {
        while (queue.length && Date.now() - since < 30) {
          const m = queue.shift();
          try { health.modLibraries(m.path, libCache); conflicts.modHashes(m.path, hashCache); } catch { /* 下面會再讀一次並回報 */ }
        }
      }, { reuse: true });
      if (queue.length) await new Promise((r) => setImmediate(r));
    }
    return dirCache.batch(() => {
      const mods = recent || scanner.scanMods(root, scanOptions(gameId, LIGHT)).mods;
      // 缺少前置 MOD 也在這裡算：停用了 RabbitFX 這類函式庫時，不用等人按「檢查」才知道
      const libs = mods.map((m) => ({ path: m.path, name: m.name, enabled: scanner.inGame(m), parentDisabled: m.parentDisabled, issues: [], ...health.modLibraries(m.path, libCache) }));
      return {
        ...conflicts.findConflicts(mods, (p) => conflicts.modHashes(p, hashCache)),
        libraries: health.checkLibraries(libs, coreAnd(root, mods)),
      };
    }, { reuse: true }); // 剛看過的檔案不用再問一次硬碟
  });

  // ---------- MOD 選項的預設值（ini [Constants]，persist 的話連 d3dx_user.ini 一起改） ----------
  const optionTarget = (gameId, modPath) => {
    if (gameId === eff.EFF_ID) throw new Error('EFF 的 MOD 請在遊戲內按 Insert 調整');
    const id = gameById(gameId).id;
    scanner.assertInside(config.modsDirFor(S(), id), modPath);
    return { importerDir: path.join(S().xxmiRoot, id) };
  };
  ipcMain.handle('mods:options', (_e, gameId, modPath) => {
    if (gameId === eff.EFF_ID) return { options: [], edited: false };
    const { importerDir } = optionTarget(gameId, modPath);
    return { options: modOptions.modOptions(modPath, importerDir), edited: modOptions.hasEdits(modPath) };
  });
  ipcMain.handle('mods:setOption', (_e, gameId, modPath, file, name, value) => {
    const { importerDir } = optionTarget(gameId, modPath);
    return modOptions.setOption(modPath, importerDir, file, name, value);
  });
  ipcMain.handle('mods:resetOptions', (_e, gameId, modPath) => {
    const { importerDir } = optionTarget(gameId, modPath);
    return modOptions.resetOptions(modPath, importerDir);
  });

  // ---------- 隨機換裝 ----------
  async function randomize(gameId, { tag = '', excludeTag = '', onlyActive = false, category = '' } = {}, who) {
    const id = gameById(gameId).id;
    const root = config.modsDirFor(S(), id);
    if (!fs.existsSync(root)) throw new Error(`找不到 Mods 資料夾：${root}`);
    fileOps.assertIdle(root);
    const tagMap = tagStore().get(id);
    const scan = scanner.scanMods(root, scanOptions(id, LIGHT));
    const mods = scan.mods.map((m) => ({ ...m, tags: tagMap[presets.modKey(root, m.path)]?.tags || [] }));
    // UI、NPC 這類不是角色的分類本來就會同時開好幾個，不能每類只留一個；沒有圖鑑、分不出角色時才全部都換
    const characters = scan.categories.filter((c) => c.character).map((c) => c.name);
    const plan = randomOutfit.planRandom(mods, { tag, excludeTag, onlyActive: Boolean(onlyActive), category, characters: characters.length ? characters : null });
    // 新角色或自己取名的資料夾對不到圖鑑：講出來，不然只會覺得「怎麼沒換到」。標成「非角色」的與常見的 UI 類不算
    const manual = S().manualMap?.[id] || {};
    const count = (name) => mods.filter((m) => m.category === name).length;
    const skipped = category || !characters.length ? [] : scan.categories
      .filter((c) => !c.character && !c.virtual && manual[c.name] !== '__none__' && !/^(?:ui|hud|npc|other|misc|shader|effect|tool|lib|其他|其它|介面|界面|工具|特效)/i.test(c.name) && count(c.name) > 1)
      .map((c) => c.name);
    const steps = [];
    const errors = [];
    const usage = usageBatch(id);
    for (const [list, on] of [[plan.disable, false], [plan.enable, true]]) {
      for (const p of list) {
        try { steps.push(enableStep(id, p, on, who, usage)); } catch (e) { errors.push(`${nameOf(p)}：${humanize(e)}`); }
      }
    }
    usage.save();
    undo.record(id, `${category ? `隨機換裝「${chars.toTw(category)}」` : '隨機換裝'}${tag ? `（#${tag.replace(/^#/, '')}）` : ''}`, steps);
    const picked = plan.categories.map((c) => nameOf(c.picked));
    return { categories: plan.categories.length, enabled: plan.enable.length, disabled: plan.disable.length, errors, picked, skipped };
  }
  ipcMain.handle('mods:random', (e, gameId, opts) => randomize(gameId, opts || {}, e.sender?.id));

  // ---------- 開遊戲前先檢查 ----------
  ipcMain.handle('prelaunch:check', async (_e, gameId) => {
    const id = gameById(gameId).id;
    const root = config.modsDirFor(S(), id);
    if (!fs.existsSync(root)) return { conflicts: [], issues: [], updates: [], total: 0 };
    const primed = await dirCache.prime(root);
    const mods = dirCache.batch(() => scanner.scanMods(root, scanOptions(id, LIGHT)).mods, { primed }).map((m) => ({ ...m, enabled: scanner.inGame(m) }));
    const updates = modUpdates.currentResult(app.getPath('userData'), id, mods).results;
    const importerDir = path.join(S().xxmiRoot, id);
    if (!healthCaches.has(id)) healthCaches.set(id, new Map());
    return prelaunch.check(mods, { hashesOf: (p) => conflicts.modHashes(p, hashCache), updates, importerDir, cache: healthCaches.get(id), core: coreOf(importerDir), librariesOf: (p) => health.modLibraries(p, libCache), primed });
  });

  // ---------- 健康檢查與占用空間 ----------
  ipcMain.handle('mods:health', async (e, gameId) => {
    let mods;
    if (gameId === eff.EFF_ID) mods = scanEffMods().mods || [];
    else {
      const root = config.modsDirFor(S(), gameById(gameId).id);
      if (!fs.existsSync(root)) return { mods: [], duplicates: [], totalSize: 0, categories: [] };
      mods = scanner.scanMods(root, scanOptions(gameId, LIGHT)).mods;
    }
    const importerDir = gameId === eff.EFF_ID ? '' : path.join(S().xxmiRoot, gameById(gameId).id);
    const modsRoot = importerDir ? config.modsDirFor(S(), gameId) : '';
    const ownFixes = (p) => (importerDir ? shaderFixes.ownedBy(app.getPath('userData'), gameId, presets.modKey(modsRoot, p)) : []);
    const r = await health.checkAll(mods, { importerDir, modsRoot, ownFixes, onProgress: (p) => { if (!e.sender.isDestroyed()) e.sender.send('mods:healthProgress', p); } });
    for (const m of r.mods) m.categoryTw = chars.toTw(m.category);
    for (const c of r.categories) c.categoryTw = chars.toTw(c.category);
    // ModHub 放進 ShaderFixes 的：MOD 停用或刪掉後它們還在生效，在檢查裡列出來讓使用者決定
    if (importerDir) {
      const id = gameById(gameId).id;
      const root = config.modsDirFor(S(), id);
      const byKey = new Map(mods.map((m) => [presets.modKey(root, m.path), m]));
      r.shaderFixes = shaderFixes.placed(app.getPath('userData'), id, importerDir).map((f) => {
        const m = byKey.get(f.modKey);
        return { name: f.name, modName: m?.name || f.modName, changed: f.changed, mod: m ? (scanner.inGame(m) ? 'on' : 'off') : 'gone' };
      });
    }
    return r;
  });
  const fixesFor = (gameId) => {
    if (gameId === eff.EFF_ID) throw new Error('EFF 的 MOD 不用 ShaderFixes');
    const id = gameById(gameId).id;
    return { userDataDir: app.getPath('userData'), gameId: id, importerDir: path.join(S().xxmiRoot, id), root: config.modsDirFor(S(), id) };
  };
  ipcMain.handle('shaderfix:apply', (_e, gameId, modPath) => {
    const { root, ...at } = fixesFor(gameId);
    scanner.assertInside(root, modPath);
    return shaderFixes.apply({ ...at, modDir: modPath, modKey: presets.modKey(root, modPath), modName: nameOf(modPath), trash: trashDir });
  });
  /**
   * MOD 停用或刪掉了、修正還在生效的。known = 動作之前問到的：只回這次新出現的，而且沒有別的啟用中 MOD 也在用
   */
  ipcMain.handle('shaderfix:leftover', (_e, gameId, known) => {
    if (gameId === eff.EFF_ID) return [];
    const { root, userDataDir, gameId: id, importerDir } = fixesFor(gameId);
    const list = shaderFixes.leftover(userDataDir, id, importerDir, root);
    if (!Array.isArray(known)) return list;
    const fresh = list.filter((f) => !known.some((k) => k?.name === f.name && k.mod === f.mod));
    if (!fresh.length) return [];
    const on = scanner.scanMods(root, scanOptions(id, LIGHT)).mods.filter(scanner.inGame).map((m) => m.path);
    return shaderFixes.sharedWith(fresh.map((f) => f.name), importerDir, on).then((used) => fresh.filter((f) => !used.has(f.name)));
  });
  ipcMain.handle('shaderfix:remove', (_e, gameId, names) => {
    const { root: _root, ...at } = fixesFor(gameId);
    return shaderFixes.remove({ ...at, names: Array.isArray(names) ? names : [], trash: trashDir });
  });

  // ---------- 封存久沒用的 MOD（壓成 7z 省空間，可還原） ----------
  const archiveRoot = () => path.join(app.getPath('userData'), 'archive');
  const archiveGame = (gameId) => {
    if (gameId === eff.EFF_ID) throw new Error('EFF 的 MOD 不支援封存');
    const id = gameById(gameId).id;
    return { id, root: config.modsDirFor(S(), id) };
  };
  ipcMain.handle('archive:candidates', async (_e, gameId, days) => {
    const { id, root } = archiveGame(gameId);
    if (!fs.existsSync(root)) return [];
    const off = scanner.scanMods(root, scanOptions(id, LIGHT)).mods.filter((m) => !m.enabled);
    const usage = usageStore().get(id);
    const minDays = Math.max(0, Number(days) || 0);
    const cutoff = Date.now() - minDays * archive.DAY;
    // 先依停用天數過濾出符合門檻的候選，再併發計算目錄大小（避免對未達天數的數百個資料夾逐一掃描）
    const eligible = [];
    for (const m of off) {
      const key = presets.modKey(root, m.path);
      const since = usage[key] || m.mtime || 0;
      if (since && since <= cutoff) eligible.push({ m, key });
    }
    const list = new Array(eligible.length);
    let idx = 0;
    const workers = Math.min(8, eligible.length);
    await Promise.all(Array.from({ length: workers }, async () => {
      while (idx < eligible.length) {
        const i = idx++;
        const { m, key } = eligible[i];
        const st = await health.dirStats(m.path);
        list[i] = { path: m.path, name: m.name, category: m.category, categoryTw: chars.toTw(m.category), enabled: false, size: st.size, mtime: m.mtime, key };
      }
    }));
    return archive.candidates(list, usage, { days: minDays });
  });
  ipcMain.handle('archive:list', (_e, gameId) => archive.list(archiveRoot(), gameId === eff.EFF_ID ? 'EFF' : gameById(gameId).id));
  ipcMain.handle('archive:archive', async (_e, gameId, paths) => {
    const { id, root } = archiveGame(gameId);
    let saved = 0;
    const archived = []; // { name, id }
    const keptOf = (g, modsRoot, p) => {
      try { return { tag: tagStore().get(g)[presets.modKey(modsRoot, p)] || null, ini: importerOf(g) ? modOptions.userValuesReader(importerOf(g))(p) : [] }; } catch { return null; }
    };
    const r = await fileOps.track('正在封存 MOD', '', () => eachMod(paths, async (p) => {
      scanner.assertInside(root, p);
      const size = (await health.dirStats(p)).size;
      const a = await archive.archiveMod({ gameId: id, modsRoot: root, modPath: p, archiveRoot: archiveRoot(), run7z: installer.run7z, size, kept: keptOf(id, root, p) });
      saved += Math.max(0, size - a.archiveSize);
      archived.push({ name: nameOf(p), id: a.id });
    }));
    if (archived.length) undo.gone(gameId, archived.length === 1 ? `封存「${archived[0].name}」` : `封存 ${archived.length} 個 MOD`, 'archive', archived.map((x) => x.id));
    return { ...r, saved };
  });
  ipcMain.handle('archive:restore', async (_e, gameId, archiveId) => {
    const { id, root } = archiveGame(gameId);
    const r = await fileOps.track('正在還原封存的 MOD', root, () => archive.restore({ archiveRoot: archiveRoot(), id: archiveId, modsRoot: root, run7z: installer.run7z, moveDir: installer.moveDirAsync, uniqueTarget: installer.uniqueTarget, scanOpts: scanOptions(id, LIGHT) }));
    undo.restored(archiveId);
    if (r.movedFrom) followPresets(id, root, r.movedFrom, r.path); // 換了位置：標籤、備註、預設組合跟過去
    // 封存期間原本的位置放過別的 MOD，標籤、造型已經是別人的了：用封存時記下的補回來
    try {
      if (r.kept) {
        // 封存時沒記到的（本來就沒有、或那時讀不到）不清現有的
        if (r.kept.tag) tagStore().putBack(id, presets.modKey(root, r.path), r.kept.tag, { replace: true });
        if (r.kept.ini?.length && importerOf(id)) modOptions.putUserValues(importerOf(id), r.path, r.kept.ini, { replace: true });
      }
    } catch (e) { console.warn('還原封存的標籤失敗：', e); }
    return r;
  });
  ipcMain.handle('archive:remove', (_e, archiveId) => archive.remove(archiveRoot(), archiveId, (p) => shell.trashItem(p)));

  // ---------- 備份管理（更新 MOD 時被取代的舊版） ----------
  const backupRoot = () => path.join(app.getPath('userData'), 'backups');
  ipcMain.handle('backups:list', () => backups.listAsync(backupRoot()));
  ipcMain.handle('backups:remove', (_e, ids) => backups.remove(backupRoot(), Array.isArray(ids) ? ids : [], (p) => shell.trashItem(p)));
  ipcMain.handle('backups:prune', (_e, keep) => backups.prune(backupRoot(), Math.max(1, Number(keep) || 1), (p) => shell.trashItem(p)));
  ipcMain.handle('backups:open', (_e, id) => {
    const root = backupRoot();
    fs.mkdirSync(root, { recursive: true });
    const target = id ? path.resolve(root, String(id)) : root;
    if (target !== root && (!backups.list(root, { withSize: false }).some((b) => b.path === target))) throw new Error('找不到這份備份');
    return shell.openPath(target);
  });
  // 這個 MOD 最近一份可以互換的備份（右鍵「換成備份的版本」）；沒有就是 null
  ipcMain.handle('backups:previous', (_e, gameId, modPath) => {
    if (gameId === eff.EFF_ID) return null;
    const entries = backups.list(backupRoot(), { withSize: false }).filter((b) => b.gameId === gameId && b.restorable);
    if (!entries.length) return null;
    const modsRoot = config.modsDirFor(S(), gameById(gameId).id);
    const mods = recentScan(gameId, modsRoot) || scanner.scanMods(modsRoot, scanOptions(gameId, LIGHT)).mods;
    const hit = entries.find( // 新到舊
      (b) => backups.currentOf(b, mods, modsRoot)?.path === modPath);
    return hit ? { id: hit.id, at: hit.createdAt, version: hit.version || '' } : null;
  });
  ipcMain.handle('backups:restore', async (_e, id) => {
    const entry = backups.list(backupRoot(), { withSize: false }).find((b) => b.id === id);
    if (!entry) throw new Error('找不到這份備份（可能已經刪除）');
    const gameId = gameById(entry.gameId).id;
    const modsRoot = config.modsDirFor(S(), gameId);
    // 目前裝著同一個線上 MOD → 互換（等於退回上一版）
    const mods = fs.existsSync(modsRoot) ? scanner.scanMods(modsRoot, scanOptions(gameId, LIGHT)).mods : [];
    const current = backups.currentOf(entry, mods, modsRoot);
    // 分不出是不是同一個，而且同一頁的 MOD 還開著：另外放、先停用，免得兩份在遊戲裡打架
    const asDisabled = !current && Boolean(entry.source && entry.modId) && mods.some((m) => m.enabled && m.origin?.source === entry.source && String(m.origin.modId) === String(entry.modId));
    const dest = await backups.restoreAsync(backupRoot(), id, { modsRoot, current, asDisabled, scanOpts: scanOptions(gameId, LIGHT), onMoved: (from, to) => followPresets(gameId, modsRoot, from, to) });
    return { path: dest, gameId, swapped: Boolean(current), asDisabled };
  });

  // ---------- 首頁總覽 ----------
  // 一次看 5 個遊戲：用 light 掃描，且每個遊戲之間讓出主程序，其他 IPC / 視窗事件不會被卡住
  const yieldToLoop = () => new Promise((r) => setImmediate(r));
  ipcMain.handle('overview:get', async () => {
    const ud = app.getPath('userData');
    const out = [];
    const records = overviewLib.readRecords(ud);
    await ctx.dailyWarm?.();
    for (const g of config.GAMES) {
      await yieldToLoop();
      const modsDir = config.modsDirFor(S(), g.id);
      let mods = [];
      const available = fs.existsSync(modsDir);
      if (available) {
        try { mods = scanner.scanMods(modsDir, scanOptions(g.id, LIGHT)).mods; } catch (e) { console.warn(`總覽掃描 ${g.id} 失敗：`, e); }
      }
      const installed = mods.filter((m) => m.origin).map((m) => ({ path: m.path, origin: m.origin }));
      const upd = modUpdates.currentResult(ud, g.id, installed);
      const cx = overviewLib.readCodexCache(ud, g.id);
      out.push({
        id: g.id,
        name: g.name,
        short: g.short,
        logo: gameLogo(g.id),
        features: g.features || null,
        available,
        mods: mods.length,
        enabled: mods.filter(scanner.inGame).length,
        uncategorized: mods.filter((m) => m.category === '未分類').length,
        tracked: installed.length,
        updates: Object.values(upd.results).filter((r) => r.hasUpdate).length,
        updatesCheckedAt: upd.checkedAt || null,
        pools: cx ? overviewLib.currentPools(cx.preview) : [],
        poolsFetchedAt: cx?.fetchedAt || null,
        challenges: overviewLib.challengeBrief(records[g.id]),
        daily: config.hasFeature(g.id, 'daily') ? overviewLib.dailyBrief(g.id, S(), ctx.dailyResult?.(g.id), Boolean(ctx.dailyReady?.(g.id)), ctx.dailyTakeover?.(g.id)) : null,
      });
    }
    return out;
  });

  ipcMain.handle('shell:open', (_e, gameId, p) => {
    if (gameId === eff.EFF_ID) {
      // EFF：plugin/mods、plugin/mods_disabled 本身或裡面的 MOD
      const roots = effRoots();
      if (roots.some((r) => path.resolve(r) === path.resolve(p))) fs.mkdirSync(p, { recursive: true });
      else eff.locate(effGameDir(), p);
      return shell.openPath(p);
    }
    const root = config.modsDirFor(S(), gameById(gameId).id);
    if (path.resolve(p) !== path.resolve(root)) scanner.assertInside(root, p);
    return shell.openPath(p);
  });


  const trimMemory = () => {
    healthCaches.clear();
    lastScan.clear();
    coreCache.clear();
    searchTextCache.clear();
    capCaches();
    if (warmed.size > MAX_INI_CACHE) warmed.clear();
  };

  // 系統匣、啟動遊戲時用：沒有「做這件事的視窗」，所有視窗都要更新
  return { scanOptions, recentScan, disableMods, applyPreset: (gameId, id) => applyPreset(gameId, id), presetMenu, randomize: (gameId, opts) => randomize(gameId, opts), trimMemory };
}

module.exports = { register, evictCache };
