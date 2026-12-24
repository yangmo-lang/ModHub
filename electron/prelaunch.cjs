// 開遊戲前先檢查：啟用中的 MOD 有沒有衝突、缺檔、少了前置函式庫、有沒有新版（只讀快取，不連網）
// 只提會讓遊戲裡看起來不對的；不影響使用的小問題、只重疊一兩個部位的衝突不打斷人
// 只看啟用中的 MOD；設定 prelaunchCheck = false 時介面不會呼叫
const path = require('node:path');
const health = require('./mod-health.cjs');
const conflicts = require('./conflicts.cjs');

/**
 * @param mods 掃描結果（path, name, category, enabled）
 * @param hashesOf (path) => Set（衝突偵測，有快取）
 * @param updates { [path]: { hasUpdate, remoteVersion } }（mod-updates 的快取結果）
 */
function check(mods, { hashesOf, updates = {}, checkMod = health.checkMod, importerDir = '', core = health.coreNamespaces(importerDir) } = {}) {
  const enabled = mods.filter((m) => m.enabled);
  const brief = (m) => ({ path: m.path, name: m.name, category: m.category });
  const issues = [];
  const checked = [];
  for (const m of mods) {
    // 停用中的也要讀：缺的函式庫可能就在某個停用的 MOD 裡
    try { checked.push({ ...m, ...checkMod(m.path, { importerDir }) }); } catch { /* 讀不到的略過 */ }
  }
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
    if (list.length) issues.push({ ...brief(m), issues: list.slice(0, 3), more: Math.max(0, list.length - 3) });
  }
  const pairs = hashesOf ? conflicts.findConflicts(mods, hashesOf).pairs.filter((p) => p.major) : [];
  const ups = enabled.filter((m) => updates[m.path]?.hasUpdate).map((m) => ({ ...brief(m), remoteVersion: updates[m.path].remoteVersion || '' }));
  return { conflicts: pairs, issues, updates: ups, total: pairs.length + issues.length + ups.length };
}

module.exports = { check };
