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

/** 養成資料夾裡的快取檔（只挑快取，不動使用者的 plans.json 與備份） */
async function plannerCacheFiles(userDataDir) {
  const dir = path.join(userDataDir, 'planner');
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => e.isFile() && (/^endfield-.*\.json$/i.test(e.name) || e.name === 'preview-endfield.json'))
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

/** 各遊戲抽卡目錄下的 _meta 資料夾（卡池歷史與圖示快取，不動帳號抽卡紀錄） */
async function gachaMetaDirs(userDataDir) {
  const root = path.join(userDataDir, 'gacha');
  let entries;
  try { entries = await fs.promises.readdir(root, { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => e.isDirectory()).map((e) => path.join(root, e.name, '_meta'));
}

/** 圖鑑、養成資料表、展示櫃對照表、抽卡卡池中繼資料與線上列表等可重建的資料快取 */
async function dataCacheSize(userDataDir) {
  let n = await folderSize(path.join(userDataDir, 'codex'));
  n += await folderSize(path.join(userDataDir, 'planner', 'model-cache'));
  n += await folderSize(path.join(userDataDir, 'showcase'));
  for (const d of await gachaMetaDirs(userDataDir)) n += await folderSize(d);
  for (const f of DATA_CACHE_FILES) n += await fileSize(path.join(userDataDir, f));
  for (const f of await plannerCacheFiles(userDataDir)) n += await fileSize(f);
  return n;
}

/** @returns { backups, archives, cache, dataCache, temp, other }（bytes） */
async function usage(userDataDir) {
  const [total, backups, archives, cache, dataCache, dl, stg] = await Promise.all([
    folderSize(userDataDir),
    folderSize(path.join(userDataDir, 'backups')),
    folderSize(path.join(userDataDir, 'archive')),
    cacheSize(userDataDir),
    dataCacheSize(userDataDir),
    folderSize(path.join(userDataDir, 'downloads')),
    folderSize(path.join(userDataDir, 'staging')),
  ]);
  const temp = dl + stg;
  return { backups, archives, cache, dataCache, temp, other: Math.max(0, total - backups - archives - cache - dataCache - temp) };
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
  return { freed: Math.max(0, before - await cacheSize(userDataDir)), skipped };
}

/** 清除圖鑑、養成資料表、展示櫃對照表與線上列表快取（不動使用者的養成計畫、抽卡紀錄與登入） */
async function clearDataCache({ userDataDir, isOnline = () => true }) {
  if (!isOnline()) throw new Error('目前沒有網路，清掉資料快取後圖鑑與養成會讀不到，連上網路後再清');
  const before = await dataCacheSize(userDataDir);
  const rm = (p) => fs.promises.rm(p, { recursive: true, force: true }).catch(() => {});
  await rm(path.join(userDataDir, 'codex'));
  await rm(path.join(userDataDir, 'planner', 'model-cache'));
  await rm(path.join(userDataDir, 'showcase'));
  for (const d of await gachaMetaDirs(userDataDir)) await rm(d);
  for (const f of DATA_CACHE_FILES) await rm(path.join(userDataDir, f));
  for (const f of await plannerCacheFiles(userDataDir)) await rm(f);
  return { freed: Math.max(0, before - await dataCacheSize(userDataDir)) };
}

function register(ipcMain, { session, userData, isOnline, isBusy, shell, onDataCacheCleared }) {
  ipcMain.handle('storage:usage', async () => ({ ...await usage(userData()), online: isOnline() }));
  ipcMain.handle('storage:clearCache', () => clearCache({ session, userDataDir: userData(), isOnline, isBusy }));
  ipcMain.handle('storage:clearDataCache', async () => {
    const r = await clearDataCache({ userDataDir: userData(), isOnline });
    try { onDataCacheCleared?.(); } catch {}
    return r;
  });
  ipcMain.handle('storage:openDir', () => shell?.openPath(userData()));
}

module.exports = { usage, clearCache, clearDataCache, register };
