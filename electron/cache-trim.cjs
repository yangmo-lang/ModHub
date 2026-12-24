// HTTP 快取的上限：Chromium 自己的上限大到等於沒有（實測灌 1.7 GB 都還留著），
// 圖鑑、線上 MOD 的圖會一直累積。超過上限就整個清掉，之後看到時再下載；登入（cookie）不受影響
const fs = require('node:fs');
const path = require('node:path');

const MB = 1024 * 1024;
const MAIN_LIMIT = 300 * MB;
const PARTITION_LIMIT = 50 * MB; // 登入視窗、地圖各自一份

/**
 * @param o { session（electron 的）, userDataDir, isOnline? }
 * @returns 清掉的總大小（bytes）
 */
async function trimCaches({ session, userDataDir, isOnline = () => true }) {
  if (!isOnline()) return 0; // 沒網路時清掉，圖就看不到了
  // 只看已經有資料夾的分區：fromPartition 會替沒用過的建一份空的
  let names = [];
  try { names = fs.readdirSync(path.join(userDataDir, 'Partitions')).filter((n) => /^(modhub-|zmdmap$)/.test(n)); } catch { /* 還沒用過 */ }
  const targets = [[() => session.defaultSession, MAIN_LIMIT], ...names.map((n) => [() => session.fromPartition(`persist:${n}`), PARTITION_LIMIT])];
  let freed = 0;
  for (const [get, limit] of targets) {
    try {
      const ses = get();
      const size = await ses.getCacheSize();
      if (size <= limit) continue;
      await ses.clearCache();
      freed += size;
    } catch (e) { console.warn('清理快取失敗：', e); }
  }
  return freed;
}

module.exports = { trimCaches, MAIN_LIMIT, PARTITION_LIMIT };
