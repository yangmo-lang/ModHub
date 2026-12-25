// 替自己放進 Mods 的 MOD 補上線上來源（「連結線上來源…」）：寫 .modhub.json，之後就能檢查更新、開線上頁面
const fs = require('node:fs');
const path = require('node:path');
const { writeJson } = require('./json-store.cjs');

const FILE = '.modhub.json';

/** 貼上的網址 → { source, modId, domain? }；認不得回 null */
function parseUrl(text) {
  const s = String(text || '').trim();
  const g = /^(?:https?:\/\/)?(?:www\.)?gamebanana\.com\/mods\/(?:download\/)?(\d+)(?:[/?#]|$)/i.exec(s);
  if (g) return { source: 'gamebanana', modId: g[1] };
  const n = /^(?:https?:\/\/)?(?:www\.|next\.)?nexusmods\.com\/(?:games\/)?([a-z0-9]+)\/mods\/(\d+)(?:[/?#]|$)/i.exec(s);
  return n ? { source: 'nexus', modId: n[2], domain: n[1].toLowerCase() } : null;
}

/**
 * 要寫進 .modhub.json 的內容
 * @param d 頁面資料（files 是目前的檔案、archived 是作者下架但還列著的舊檔案）
 * @param fileId 使用者選的檔案；空的 = 不確定裝的是哪一個
 */
function originFor(d, fileId, now = Date.now()) {
  const base = { source: d.source, modId: String(d.id), name: d.name, url: d.url, linked: true, installedAt: new Date(now).toISOString() };
  // 不確定的從現在開始算：之後頁面再有更新才提示
  if (!fileId) return { ...base, fileId: null, fileName: '', version: '', updatedAt: Math.max(d.updatedAt || 0, 1), unsure: true };
  const f = [...(d.files || []), ...(d.archived || [])].find((x) => x.id === String(fileId));
  if (!f) throw new Error('這一頁找不到你選的檔案，請重新讀取網址');
  // 用檔案上傳的時間：頁面上已經有更新的檔案時，檢查更新才查得出來
  return { ...base, fileId: f.id, fileName: f.name, version: f.version || '', updatedAt: f.date || d.updatedAt || 0, ...(f.md5 && { md5: f.md5 }) };
}

/** 只動 .modhub.json。ModHub 安裝時記的來源不能改掉：那是確定的，改錯了更新會換成別的 MOD */
function link(modDir, current, origin) {
  if (current?.source && !current.linked) throw new Error('這個 MOD 是從 ModHub 下載的，已經有來源');
  writeJson(path.join(modDir, FILE), origin, { space: 2 });
}
function unlink(modDir, current) {
  if (!current?.linked) throw new Error('只有自己連結的來源可以解除');
  fs.unlinkSync(path.join(modDir, FILE));
}

module.exports = { parseUrl, originFor, link, unlink };
