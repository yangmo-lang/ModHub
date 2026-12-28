// 設定 →「儲存空間」：算 %APPDATA%\ModHub 用了多少、清掉可以重新產生的快取
// 只清快取（網頁、程式碼、著色器、縮圖），登入（cookie、Local Storage、IndexedDB）、設定、紀錄、MOD 與備份都不動
const fs = require('node:fs');
const path = require('node:path');
const { folderSize, partitionNames } = require('./cache-trim.cjs');

// Chromium 放快取的資料夾（主畫面在 userData 底下，分區在 Partitions\<名稱>\ 底下）
const CHROMIUM_CACHES = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache'];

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

/** @returns { backups, cache, other }（bytes） */
async function usage(userDataDir) {
  const total = await folderSize(userDataDir);
  const backups = await folderSize(path.join(userDataDir, 'backups'));
  const cache = await cacheSize(userDataDir);
  return { backups, cache, other: Math.max(0, total - backups - cache) };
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

function register(ipcMain, { session, userData, isOnline, isBusy }) {
  ipcMain.handle('storage:usage', async () => ({ ...await usage(userData()), online: isOnline() }));
  ipcMain.handle('storage:clearCache', () => clearCache({ session, userDataDir: userData(), isOnline, isBusy }));
}

module.exports = { usage, clearCache, register };
