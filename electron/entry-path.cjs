// 壓縮檔裡的路徑 → 安全的相對路徑（純 Node）
const path = require('node:path');

/**
 * 把壓縮檔內的路徑整理成安全的相對路徑（去掉磁碟代號、開頭斜線、.. 與非法字元）
 * 結尾的句點與空白也去掉：Node 建得出「Skin.」這種資料夾，但檔案總管和遊戲都打不開、也刪不掉；
 * Windows 讀路徑時本來就會略過它們，所以 ini 裡寫「Skin.\a.dds」的照樣找得到
 */
function sanitizeEntryPath(name) {
  const parts = String(name).replace(/\\/g, '/').split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..' && !/^[a-z]:$/i.test(p))
    .map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || '_');
  return parts.join(path.sep) || '_';
}

module.exports = { sanitizeEntryPath };
