// 下載的檔案對應到本機的哪個 MOD：同一個網頁可以裝好幾個檔案（不同造型、前置 MOD），不能只看網頁
const path = require('node:path');
const { compareFiles, fileStem, isNewer } = require('./mod-updates.cjs');

const baseName = (m) => path.basename(m.path).replace(/^DISABLED_?/i, '');
const samePath = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();
const loaderOf = (m) => m.loader || 'xxmi';
/** 裝自這個網頁的 MOD */
const ofPage = (mods, source, modId) => mods.filter((m) => m.origin?.source === source && String(m.origin.modId) === String(modId));

/**
 * 名稱去掉符號、版本號、GameBanana 補的尾碼與「(2)」後的樣子：
 * packages_-_poploong_599fd 和 packages - poploong 是同一個。太短的不算（容易撞名）
 */
function nameKey(name) {
  const k = fileStem(String(name || '').replace(/^DISABLED_?/i, '').replace(/\s*\(\d+\)\s*$/, '')).replace(/[^\p{L}\p{N}]+/gu, '');
  return k.length >= (/[^\x00-\x7f]/.test(k) ? 2 : 4) ? k : '';
}

/**
 * 從網頁下載檔案時，安裝視窗預設要不要取代哪一個。只有兩種情況確定是同一個 MOD，其他都預設另外裝一份：
 * - 裝過的就是這個檔案（重新安裝）
 * - 這個檔案是裝著的那個的新版（compareFiles）
 */
function defaultReplace(mods, files, { source, modId, fileId }) {
  const page = ofPage(mods, source, modId);
  const again = page.filter((m) => m.origin.fileId === String(fileId));
  if (again.length) return again.length === 1 ? again[0] : null;
  const older = page.filter((m) => { const r = compareFiles(files, m.origin); return r.state === 'new' && r.file.id === String(fileId); });
  return older.length === 1 ? older[0] : null;
}

/** 工作要取代的 MOD 記成什麼：路徑會變（停用、改名、搬移），另外記檔案編號與名稱才找得回來 */
const replaceFields = (m, mods = []) => (m
  ? {
    replacePath: m.path,
    replaceLoader: m.loader === 'eff' ? 'eff' : null,
    // twins：當時還有哪些裝自同一個檔案的。要取代的那個後來被刪掉時，不能拿它們頂替
    replaceOf: { fileId: m.origin?.fileId || null, name: baseName(m), twins: ofPage(mods, m.origin?.source, m.origin?.modId).filter((x) => x.path !== m.path && x.origin.fileId === m.origin.fileId).map(baseName) },
  }
  : { replacePath: null, replaceLoader: null, replaceOf: null });

/** 找回工作要取代的那一個；找不到、或分不出是哪一個就回 null（呼叫端要停下來，不能換掉別的） */
function findReplaced(mods, job) {
  if (!job.replacePath || !job.replaceOf) return null;
  const same = ofPage(mods, job.source, job.modId)
    .filter((m) => (m.origin.fileId || null) === (job.replaceOf.fileId || null) && loaderOf(m) === (job.replaceLoader || 'xxmi'));
  const at = same.find((m) => samePath(m.path, job.replacePath));
  if (at) return at;
  if (same.length === 1) return (job.replaceOf.twins || []).includes(baseName(same[0])) ? null : same[0];
  const named = same.filter((m) => baseName(m).toLowerCase() === String(job.replaceOf.name || '').toLowerCase());
  return named.length === 1 ? named[0] : null;
}

/**
 * 安裝視窗可以選的「要取代哪一個」：同一個網頁裝過的，加上沒有來源紀錄、但名稱對得上的（可能是自己放進去的舊版）。
 * 自己拖進來的檔案不知道從哪個網頁來：名稱對得上的都列，包含有來源紀錄的（Nexus 免費會員就是這樣更新）
 * @param names 這次下載的檔名、壓縮檔裡的資料夾名、頁面名稱
 */
function replaceChoices(mods, job, names) {
  const page = job.source === 'local' ? [] : ofPage(mods, job.source, job.modId);
  const keys = new Set(names.map(nameKey).filter(Boolean));
  const alike = mods.filter((m) => (job.source === 'local' || !m.origin?.source) && keys.has(nameKey(baseName(m))));
  const brief = (m, why) => ({
    path: m.path, name: m.name, category: m.category, categoryTw: m.categoryTw || m.category, charId: m.charId || null, loader: loaderOf(m), enabled: m.enabled,
    fileName: m.origin?.fileName || '', version: m.origin?.version || '', why,
  });
  return [...page.map((m) => brief(m, 'page')), ...alike.map((m) => brief(m, 'name'))];
}

/**
 * 線上列表與詳細資料：這一頁裝了哪些、有沒有更新
 * @param results 上次檢查更新的結果（路徑 → { state, remoteUpdatedAt }）：查過「檔案沒變」的不要又標成有更新
 */
function pageInstalls(mods, item, results = {}) {
  return ofPage(mods, item.source, item.id).map((m) => {
    let hasUpdate = isNewer(item.updatedAt, m.origin.updatedAt);
    if (hasUpdate) {
      const v = results[m.path];
      const state = item.files ? compareFiles(item.files, m.origin).state : v?.state && v.remoteUpdatedAt >= item.updatedAt ? v.state : '';
      if (state) hasUpdate = state === 'new' || state === 'choose';
    }
    return { path: m.path, name: m.name, category: m.category, loader: m.loader, updatedAt: m.origin.updatedAt, fileId: m.origin.fileId, version: m.origin.version, hasUpdate };
  });
}

module.exports = { ofPage, nameKey, defaultReplace, replaceFields, findReplaced, replaceChoices, pageInstalls, samePath };
