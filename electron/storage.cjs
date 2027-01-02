// 設定 →「儲存空間」：算 %APPDATA%\ModHub 用了多少、清掉可以重新產生的快取
// 只清快取（網頁、程式碼、著色器、縮圖、圖鑑與養成資料快取），登入（cookie、Local Storage、IndexedDB）、設定、養成計畫、紀錄、MOD 與備份都不動
const fs = require('node:fs');
const path = require('node:path');
const { folderSize, partitionNames } = require('./cache-trim.cjs');

// Chromium 放快取的資料夾（主畫面在 userData 底下，分區在 Partitions\<名稱>\ 底下）
const CHROMIUM_CACHES = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache'];

async function fileSize(p) {
  try { return (await fs.promises.lstat(p)).size; } catch { return 0; }
}

// preview-endfield.json 不算：要登入才抓得到，官方下架後也靠它認得已經加進養成的預覽角色
const isPlannerCacheName = (name) => /^endfield-.*\.json$/i.test(name);

/** 養成資料夾裡的快取檔（只挑快取，不動使用者的 plans.json 與備份） */
async function plannerCacheFiles(userDataDir) {
  const dir = path.join(userDataDir, 'planner');
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => e.isFile() && isPlannerCacheName(e.name))
    .map((e) => path.join(dir, e.name));
}

async function cacheSize(userDataDir) {
  let parts = [];
  try { parts = await fs.promises.readdir(path.join(userDataDir, 'Partitions')); } catch { /* 還沒用過 */ }
  const dirs = [userDataDir, ...parts.map((n) => path.join(userDataDir, 'Partitions', n))]
    .flatMap((base) => CHROMIUM_CACHES.map((c) => path.join(base, c)));
  dirs.push(path.join(userDataDir, 'thumbs'), path.join(userDataDir, 'ShaderCache'), path.join(userDataDir, 'GrShaderCache'));
  let n = 0;
  for (const d of dirs) n += await folderSize(d);
  return n;
}

const DATA_CACHE_FILES = ['online-list-cache.json', 'hoyo-notes-cache.json', 'record-signatures.json', 'relic-sets.json'];

/** 終末地舊卡池的 UP 角色官方之後就查不到了，清掉的話「歪 / UP」會算錯：不算快取、不清 */
const KEEP_META = path.join('EFMI', '_meta', 'pools.json');

/** 各遊戲抽卡目錄下的 _meta 裡可以清的東西（卡池歷史與圖示快取，不動帳號抽卡紀錄） */
async function gachaMetaItems(userDataDir) {
  const root = path.join(userDataDir, 'gacha');
  let entries;
  try { entries = await fs.promises.readdir(root, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries.filter((x) => x.isDirectory())) {
    const meta = path.join(root, e.name, '_meta');
    let items;
    try { items = await fs.promises.readdir(meta, { withFileTypes: true }); } catch { continue; }
    for (const x of items) if (path.join(e.name, '_meta', x.name) !== KEEP_META) out.push({ path: path.join(meta, x.name), dir: x.isDirectory() });
  }
  return out;
}

/** 圖鑑、養成資料表、展示櫃對照表、原版模型零件、抽卡卡池中繼資料與線上列表等可重建的資料快取 */
async function dataCacheSize(userDataDir) {
  let n = await folderSize(path.join(userDataDir, 'codex'));
  n += await folderSize(path.join(userDataDir, 'planner', 'model-cache'));
  n += await folderSize(path.join(userDataDir, 'showcase'));
  n += await folderSize(path.join(userDataDir, 'game-parts'));
  for (const x of await gachaMetaItems(userDataDir)) n += await (x.dir ? folderSize(x.path) : fileSize(x.path));
  for (const f of DATA_CACHE_FILES) n += await fileSize(path.join(userDataDir, f));
  for (const f of await plannerCacheFiles(userDataDir)) n += await fileSize(f);
  return n;
}

const DATA_CACHE_SET = new Set(DATA_CACHE_FILES);
const CHROMIUM_CACHE_SET = new Set(CHROMIUM_CACHES);
const ROOT_CACHE_DIRS = new Set([...CHROMIUM_CACHES, 'thumbs', 'ShaderCache', 'GrShaderCache']);

/**
 * 單次分類遍歷 userDataDir，避免先算總量再重複掃描各子資料夾造成雙倍磁碟 I/O
 * @returns { backups, archives, cache, dataCache, temp, other }（bytes）
 */
async function usage(userDataDir) {
  const out = { backups: 0, archives: 0, cache: 0, dataCache: 0, temp: 0, other: 0 };
  let top;
  try { top = await fs.promises.readdir(userDataDir, { withFileTypes: true }); } catch { return out; }

  const jobs = [];
  const addDir = (bucket, dir) => jobs.push(folderSize(dir).then((n) => { out[bucket] += n; }));
  const addFile = (bucket, file) => jobs.push(fileSize(file).then((n) => { out[bucket] += n; }));

  for (const e of top) {
    const full = path.join(userDataDir, e.name);
    if (e.isFile()) {
      addFile(DATA_CACHE_SET.has(e.name) ? 'dataCache' : 'other', full);
      continue;
    }
    if (!e.isDirectory()) continue;
    if (e.name === 'backups') addDir('backups', full);
    else if (e.name === 'archive') addDir('archives', full);
    else if (e.name === 'downloads' || e.name === 'staging') addDir('temp', full);
    else if (ROOT_CACHE_DIRS.has(e.name)) addDir('cache', full);
    else if (e.name === 'codex' || e.name === 'showcase' || e.name === 'game-parts') addDir('dataCache', full);
    else if (e.name === 'planner') {
      jobs.push((async () => {
        let sub;
        try { sub = await fs.promises.readdir(full, { withFileTypes: true }); } catch { return; }
        await Promise.all(sub.map((x) => {
          const p = path.join(full, x.name);
          if (x.isFile()) return fileSize(p).then((n) => { out[isPlannerCacheName(x.name) ? 'dataCache' : 'other'] += n; });
          if (x.isDirectory()) return folderSize(p).then((n) => { out[x.name === 'model-cache' ? 'dataCache' : 'other'] += n; });
          return Promise.resolve();
        }));
      })());
    } else if (e.name === 'gacha') {
      jobs.push((async () => {
        let games;
        try { games = await fs.promises.readdir(full, { withFileTypes: true }); } catch { return; }
        await Promise.all(games.map(async (g) => {
          const gp = path.join(full, g.name);
          if (g.isFile()) { out.other += await fileSize(gp); return; }
          if (!g.isDirectory()) return;
          let items;
          try { items = await fs.promises.readdir(gp, { withFileTypes: true }); } catch { return; }
          await Promise.all(items.map((x) => {
            const xp = path.join(gp, x.name);
            if (x.isFile()) return fileSize(xp).then((n) => { out.other += n; });
            if (x.isDirectory()) {
              return folderSize(xp).then(async (n) => {
                const kept = x.name === '_meta' ? await fileSize(path.join(full, KEEP_META)) : 0;
                const keep = path.join(g.name, '_meta') === path.dirname(KEEP_META) ? kept : 0;
                out[x.name === '_meta' ? 'dataCache' : 'other'] += n - keep;
                out.other += keep;
              });
            }
            return Promise.resolve();
          }));
        }));
      })());
    } else if (e.name === 'Partitions') {
      jobs.push((async () => {
        let parts;
        try { parts = await fs.promises.readdir(full, { withFileTypes: true }); } catch { return; }
        await Promise.all(parts.map(async (pt) => {
          const pp = path.join(full, pt.name);
          if (pt.isFile()) { out.other += await fileSize(pp); return; }
          if (!pt.isDirectory()) return;
          let items;
          try { items = await fs.promises.readdir(pp, { withFileTypes: true }); } catch { return; }
          await Promise.all(items.map((x) => {
            const xp = path.join(pp, x.name);
            if (x.isFile()) return fileSize(xp).then((n) => { out.other += n; });
            if (x.isDirectory()) return folderSize(xp).then((n) => { out[CHROMIUM_CACHE_SET.has(x.name) ? 'cache' : 'other'] += n; });
            return Promise.resolve();
          }));
        }));
      })());
    } else {
      addDir('other', full);
    }
  }
  await Promise.all(jobs);
  return out;
}

/** 縮圖都能從原圖重新產生；只刪 thumbs\ 裡自己產生的檔案 */
async function clearThumbs(userDataDir) {
  const dir = path.join(userDataDir, 'thumbs');
  let entries;
  try {
    if (!(await fs.promises.lstat(dir)).isDirectory()) return;
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch { return; }
  for (const e of entries) {
    if (e.isFile() && /\.(jpg|tmp)$/i.test(e.name)) await fs.promises.rm(path.join(dir, e.name), { force: true }).catch(() => {});
  }
}

/**
 * @param o { session（electron 的）, userDataDir, isOnline?, isBusy? }
 * @returns { freed（bytes）, skipped（有視窗開著而沒清的分區數） }
 */
async function clearCache({ session, userDataDir, isOnline = () => true, isBusy = () => false }) {
  if (!isOnline()) throw new Error('目前沒有網路，清掉快取後圖片會看不到，連上網路後再清');
  const before = await cacheSize(userDataDir);
  let skipped = 0;
  const names = await partitionNames(userDataDir);
  for (const get of [() => session.defaultSession, ...names.map((n) => () => session.fromPartition(`persist:${n}`))]) {
    try {
      const ses = get();
      if (ses !== session.defaultSession && isBusy(ses)) { skipped++; continue; }
      await ses.clearCache();
      await ses.clearCodeCaches({ urls: [] });
      await ses.clearStorageData({ storages: ['shadercache'] }); // 只有著色器快取
    } catch (e) { console.warn('清除快取失敗：', e); }
  }
  await clearThumbs(userDataDir);
  try { require('./thumbs.cjs').clearCache?.(); } catch {}
  return { freed: Math.max(0, before - await cacheSize(userDataDir)), skipped };
}

/** 清除圖鑑、養成資料表、展示櫃對照表、原版模型零件與線上列表快取（不動使用者的養成計畫、抽卡紀錄與登入） */
async function clearDataCache({ userDataDir, isOnline = () => true }) {
  if (!isOnline()) throw new Error('目前沒有網路，清掉資料快取後圖鑑與養成會讀不到，連上網路後再清');
  const before = await dataCacheSize(userDataDir);
  const rm = (p) => fs.promises.rm(p, { recursive: true, force: true }).catch(() => {});
  await rm(path.join(userDataDir, 'codex'));
  await rm(path.join(userDataDir, 'planner', 'model-cache'));
  await rm(path.join(userDataDir, 'showcase'));
  await rm(path.join(userDataDir, 'game-parts'));
  for (const x of await gachaMetaItems(userDataDir)) await rm(x.path);
  for (const f of DATA_CACHE_FILES) await rm(path.join(userDataDir, f));
  for (const f of await plannerCacheFiles(userDataDir)) await rm(f);
  return { freed: Math.max(0, before - await dataCacheSize(userDataDir)) };
}

/**
 * 清除沒有工作在用的下載／解壓暫存（有活躍下載或安裝工作時不刪）；下載清單上待安裝、暫停、可以重試的留著
 * @param tempInUse () => { downloads, staging }（資料夾名稱的 Set），清單還沒讀回來時是 null
 * @returns { freed, kept }：kept = 有沒有留下還要用的
 */
async function clearTemp({ userDataDir, hasActiveJobs = () => false, tempInUse }) {
  if (hasActiveJobs()) throw new Error('目前有正在進行的下載或安裝工作，請等完成或暫停移除後再清除暫存');
  if (!tempInUse()) throw new Error('下載清單還沒讀好，請稍後再清除暫存');
  const dl = path.join(userDataDir, 'downloads');
  const stg = path.join(userDataDir, 'staging');
  const before = (await folderSize(dl)) + (await folderSize(stg));
  let kept = false;
  const emptyDir = async (dir, kind) => {
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    if (hasActiveJobs()) return; // 算大小的時候剛好開始下載或安裝：這次先不刪
    const keep = tempInUse()[kind];
    if (entries.some((e) => keep.has(e.name))) kept = true;
    await Promise.all(entries.filter((e) => !keep.has(e.name)).map((e) => fs.promises.rm(path.join(dir, e.name), { recursive: true, force: true }).catch(() => {})));
  };
  await Promise.all([emptyDir(dl, 'downloads'), emptyDir(stg, 'staging')]);
  const after = (await folderSize(dl)) + (await folderSize(stg));
  return { freed: Math.max(0, before - after), kept };
}

function register(ipcMain, { session, userData, isOnline, isBusy, hasActiveJobs, tempInUse, shell, onDataCacheCleared }) {
  ipcMain.handle('storage:usage', async () => ({ ...await usage(userData()), online: isOnline() }));
  ipcMain.handle('storage:clearCache', () => clearCache({ session, userDataDir: userData(), isOnline, isBusy }));
  ipcMain.handle('storage:clearDataCache', async () => {
    const r = await clearDataCache({ userDataDir: userData(), isOnline });
    try { onDataCacheCleared?.(); } catch {}
    return r;
  });
  ipcMain.handle('storage:clearTemp', () => clearTemp({ userDataDir: userData(), hasActiveJobs, tempInUse }));
  ipcMain.handle('storage:openDir', () => shell?.openPath(userData()));
}

module.exports = { usage, clearCache, clearDataCache, clearTemp, register };
