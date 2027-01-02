// 開遊戲前先檢查：啟用中的 MOD 有沒有衝突、缺檔、少了前置函式庫、有沒有新版（只讀快取，不連網）
// 只提會讓遊戲裡看起來不對的；不影響使用的小問題、只重疊一兩個部位的衝突不打斷人
// 只看啟用中的 MOD；設定 prelaunchCheck = false 時介面不會呼叫
const fs = require('node:fs');
const path = require('node:path');
const health = require('./mod-health.cjs');
const conflicts = require('./conflicts.cjs');
const dirCache = require('./dir-cache.cjs');

const SLICE_MS = 12; // MOD 多時要一兩秒：做一小段就讓出主程序，不要整個視窗凍住

/**
 * @param mods 掃描結果（path, name, category, enabled）
 * @param hashesOf (path) => Set（衝突偵測，有快取）
 * @param updates { [path]: { hasUpdate, remoteVersion } }（mod-updates 的快取結果）
 * @param cache Map（跨次共用，見 health.checkMod）
 * @param primed dirCache.prime 的結果：每個 ini 有沒有變不用再同步問一次硬碟
 * @param librariesOf (path) => { namespaces, needs }（有快取）；給了的話停用中的 MOD 只查這個，不整份解析
 */
async function check(mods, { hashesOf, updates = {}, checkMod = health.checkMod, importerDir = '', cache = null, librariesOf = null, primed = null, core = health.coreNamespaces(importerDir) } = {}) {
  const brief = (m) => ({ path: m.path, name: m.name, category: m.category });
  const issues = [];
  let checked = [];
  const hashes = new Map();
  let since = Date.now();
  const breathe = async () => { if (Date.now() - since >= SLICE_MS) { await new Promise((r) => setImmediate(r)); since = Date.now(); } };
  const seen = new Set();
  const used = cache && { get: (k) => { seen.add(k); return cache.get(k); }, set: (k, v) => { seen.add(k); cache.set(k, v); } };
  for (const m of mods) {
    // 停用中的也要讀 ini（缺的函式庫可能在停用的 MOD 裡），但不需要掃描整個檔案樹比對缺檔
    dirCache.batch(() => {
      try {
        checked.push({ ...m, ...(librariesOf && !m.enabled ? { issues: [], iniCount: 0, ...librariesOf(m.path) } : checkMod(m.path, { importerDir, cache: used, checkFiles: m.enabled })) });
      } catch { /* 讀不到的略過 */ }
      if (hashesOf && m.enabled) hashes.set(m.path, hashesOf(m.path));
    }, { primed });
    await breathe();
  }
  // 切換啟用會換路徑，這次沒用到的舊路徑不留
  if (cache) for (const k of [...cache.keys()]) if (!seen.has(k)) cache.delete(k);
  // 檢查途中被改名或停用的：舊路徑讀不到東西，不要說成「找不到 .ini」
  const gone = new Set(checked.filter((m) => (!m.iniCount || (primed && m.issues.length)) && !fs.existsSync(m.path)).map((m) => m.path));
  if (gone.size) { checked = checked.filter((m) => !gone.has(m.path)); mods = mods.filter((m) => !gone.has(m.path)); }
  const enabled = mods.filter((m) => m.enabled);
  const loose = core && importerDir ? health.looseNamespaces(path.join(importerDir, 'Mods'), mods.map((m) => m.path)) : [];
  health.checkLibraries(checked.map((m) => Object.assign(m, { namespaces: m.namespaces || new Set(), needs: m.needs || new Map() })), core && new Set([...core, ...loose]));
  for (const m of checked) {
    if (!m.enabled) continue;
    const list = m.issues.filter((i) => i.level !== 'info');
    if (!m.iniCount) {
      // 和「檢查」用同一套說明：已經放好的著色器修正不用警告
      const why = health.explainNoIni(m.path, health.fileIndex(m.path), importerDir);
      if (why.level !== 'info') list.unshift(why);
    }
    await breathe();
    if (list.length) issues.push({ ...brief(m), issues: list.slice(0, 3), more: Math.max(0, list.length - 3) });
  }
  const pairs = hashesOf ? conflicts.findConflicts(mods, (p) => hashes.get(p)).pairs.filter((p) => p.major) : [];
  const ups = enabled.filter((m) => updates[m.path]?.hasUpdate).map((m) => ({ ...brief(m), remoteVersion: updates[m.path].remoteVersion || '' }));
  return { conflicts: pairs, issues, updates: ups, total: pairs.length + issues.length + ups.length };
}

module.exports = { check };
