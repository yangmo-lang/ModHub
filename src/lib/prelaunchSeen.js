// 開遊戲前檢查「這些問題先不提醒」：記住看過的問題，有新的才再跳。不碰 React，方便單元測試
import { stableKey } from './localMods.js';

export const SEEN_KEY = 'modhub.prelaunchSeen'; // { [gameId]: [問題識別] }

// 啟用 / 停用只是改 DISABLED_ 前綴，仍是同一個 MOD；Windows 路徑不分大小寫
const modKey = (p) => stableKey(p).toLowerCase();

/** 檢查結果裡每一個問題的識別 */
export function problemKeys({ conflicts = [], issues = [], updates = [] }) {
  const keys = [];
  for (const p of conflicts) keys.push(['c', ...[modKey(p.a.path), modKey(p.b.path)].sort()]);
  for (const m of issues) {
    for (const i of m.issues) keys.push(['i', modKey(m.path), i.text]);
    // 只回傳前 3 個問題：沒列出來的用數量記，變多變少才看得出有變
    if (m.more) keys.push(['m', modKey(m.path), m.more]);
  }
  // 結果裡沒有更新時間：沒有版本號就只能認 MOD
  for (const m of updates) keys.push(['u', modKey(m.path), m.remoteVersion || '']);
  return keys.map((k) => JSON.stringify(k));
}

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function saveSeen(gameId, keys) {
  const all = readAll();
  if (keys.length) all[gameId] = keys;
  else delete all[gameId];
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(all)); } catch { /* 存不了就下次照常提醒 */ }
}

/**
 * 檢查完呼叫：回傳這次是不是全部都選過不提醒。
 * 同時把已經不存在的問題從記住的清單拿掉，修好後又出現要重新提醒。
 */
export function allSeen(gameId, result) {
  const stored = readAll()[gameId];
  if (!Array.isArray(stored)) return false;
  const keys = problemKeys(result);
  const seen = new Set(stored);
  const still = keys.filter((k) => seen.has(k));
  saveSeen(gameId, still);
  return keys.length > 0 && still.length === keys.length;
}
