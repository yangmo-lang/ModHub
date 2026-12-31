// HTTP 快取的上限：Chromium 自己的上限大到等於沒有（實測灌 1.7 GB 都還留著），
// 圖鑑、線上 MOD 的圖會一直累積。超過上限就整個清掉，之後看到時再下載；登入（cookie）不受影響
// 登入、地圖分區連程式碼快取（Code Cache）一起算；Local Storage、IndexedDB、Service Worker 不碰
const fs = require('node:fs');
const path = require('node:path');

const MB = 1024 * 1024;
const MAIN_LIMIT = 300 * MB;
const LOGIN_LIMIT = 25 * MB; // 登入視窗一年開不了幾次，留著快取沒什麼用
const PARTITION_LIMIT = 50 * MB; // 地圖、藍圖、影片網站各自一份
const BROWSE_PARTITIONS = new Set(['zmdmap', 'modhub-blueprints', 'modhub-video']);

const STAT_BATCH = 64;

/** 資料夾裡所有檔案的總大小；不跟著捷徑 / junction 走，讀不到的當 0（批次併發 lstat） */
async function folderSize(dir, depth = 0) {
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  const files = [];
  const subdirs = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile()) files.push(full);
    else if (e.isDirectory() && depth < 12) subdirs.push(full);
  }
  let n = 0;
  for (let i = 0; i < files.length; i += STAT_BATCH) {
    const sizes = await Promise.all(files.slice(i, i + STAT_BATCH).map((f) => fs.promises.lstat(f).then((s) => s.size, () => 0)));
    for (const s of sizes) n += s;
  }
  for (const sub of subdirs) n += await folderSize(sub, depth + 1);
  return n;
}

/** ModHub 自己的分區中已經有資料夾的：fromPartition 會替沒用過的建一份空的 */
async function partitionNames(userDataDir) {
  try { return (await fs.promises.readdir(path.join(userDataDir, 'Partitions'))).filter((n) => /^(modhub-|zmdmap$)/.test(n)); } catch { return []; }
}

/**
 * @param o { session（electron 的）, userDataDir, isOnline?, isBusy?（這個 session 有沒有視窗開著） }
 * @returns 清掉的總大小（bytes）
 */
async function trimCaches({ session, userDataDir, isOnline = () => true, isBusy = () => false }) {
  if (!isOnline()) return 0; // 沒網路時清掉，圖就看不到了
  const targets = [{ get: () => session.defaultSession, limit: MAIN_LIMIT }];
  for (const n of await partitionNames(userDataDir)) {
    targets.push({
      get: () => session.fromPartition(`persist:${n}`),
      limit: BROWSE_PARTITIONS.has(n) ? PARTITION_LIMIT : LOGIN_LIMIT,
      codeDir: path.join(userDataDir, 'Partitions', n, 'Code Cache'),
    });
  }
  let freed = 0;
  for (const { get, limit, codeDir } of targets) {
    try {
      const ses = get();
      const http = await ses.getCacheSize();
      const code = codeDir ? await folderSize(codeDir) : 0;
      if (http + code <= limit || (codeDir && isBusy(ses))) continue;
      await ses.clearCache();
      freed += http;
      if (codeDir) {
        await ses.clearCodeCaches({ urls: [] });
        freed += Math.max(0, code - await folderSize(codeDir));
      }
    } catch (e) { console.warn('清理快取失敗：', e); }
  }
  return freed;
}

module.exports = { trimCaches, folderSize, partitionNames, MAIN_LIMIT, LOGIN_LIMIT, PARTITION_LIMIT };
