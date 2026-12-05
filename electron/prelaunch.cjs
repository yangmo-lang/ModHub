// 開遊戲前先檢查：啟用中的 MOD 有沒有衝突、缺檔 / ini 格式錯誤、有沒有新版（只讀快取，不連網）
// 只看啟用中的 MOD；設定 prelaunchCheck = false 時介面不會呼叫
const health = require('./mod-health.cjs');
const conflicts = require('./conflicts.cjs');

const SERIOUS = new Set(['missing', 'noini', 'syntax']);

/**
 * @param mods 掃描結果（path, name, category, enabled）
 * @param hashesOf (path) => Set（衝突偵測，有快取）
 * @param updates { [path]: { hasUpdate, remoteVersion } }（mod-updates 的快取結果）
 */
function check(mods, { hashesOf, updates = {}, checkMod = health.checkMod } = {}) {
  const enabled = mods.filter((m) => m.enabled);
  const brief = (m) => ({ path: m.path, name: m.name, category: m.category });
  const issues = [];
  for (const m of enabled) {
    let r;
    try { r = checkMod(m.path); } catch { continue; }
    const list = r.issues.filter((i) => SERIOUS.has(i.kind));
    if (!r.iniCount) list.unshift({ kind: 'noini', text: '找不到 .ini，3DMigoto 不會載入' });
    if (list.length) issues.push({ ...brief(m), issues: list.slice(0, 3), more: Math.max(0, list.length - 3) });
  }
  const pairs = hashesOf ? conflicts.findConflicts(mods, hashesOf).pairs : [];
  const ups = enabled.filter((m) => updates[m.path]?.hasUpdate).map((m) => ({ ...brief(m), remoteVersion: updates[m.path].remoteVersion || '' }));
  return { conflicts: pairs, issues, updates: ups, total: pairs.length + issues.length + ups.length };
}

module.exports = { check };
