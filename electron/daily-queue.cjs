// 自動每日的定時排隊：OneDragon、MaaEnd、三月七小助手都會模擬操作遊戲（滑鼠、鍵盤、前景視窗），
// 同時跑會互相搶畫面而一起失敗。定時到了若有其他工具還在執行（或 ModHub 正在替另一個工具開遊戲），
// 就先等它結束再開始；最多等 MAX_WAIT_MS，超過就照常執行（工具可能已跑完、只是視窗還開著）。
// 手動執行不排隊：使用者自己按的就馬上做。
const { execFile } = require('node:child_process');
const { parseTasklist } = require('./overlay.cjs');

const TOOLS = [
  { id: 'od', label: 'OneDragon 一條龍', match: (n) => n.startsWith('onedragon') },
  { id: 'me', label: 'MaaEnd', match: (n) => n === 'maaend.exe' },
  { id: 'm7a', label: '三月七小助手', match: (n) => n === 'march7th assistant.exe' },
];
const label = (id) => TOOLS.find((t) => t.id === id)?.label || id;

const INTERVAL_MS = 30000;
const MAX_WAIT_MS = 3 * 60 * 60 * 1000;

/** 目前執行中的程序名稱（小寫）；查不到時回傳 null */
function listProcesses() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(err ? null : parseTasklist(out)));
  });
}

let holder = null; // 正在由 ModHub 準備（開遊戲、等視窗、交棒）的定時工具 id

/** 除了 selfId 以外，正在執行或正在準備的工具名稱 */
function othersBusy(selfId, names) {
  const busy = new Set();
  if (holder && holder !== selfId) busy.add(label(holder));
  for (const n of names || []) {
    for (const t of TOOLS) if (t.id !== selfId && t.match(n)) busy.add(t.label);
  }
  return [...busy];
}

/**
 * 建立定時迴圈
 * @param {object} p
 *   id: 'od' | 'me' | 'm7a'
 *   due(): 現在是否到了定時（且這次還沒觸發過）
 *   claim(): 記下這次定時已觸發（寫入 *LastScheduleKey，之後 due() 不再為 true）
 *   run(): 實際執行（開遊戲、交棒），回傳 Promise
 *   onError(err)、onWaiting({ tool, others })、onResume({ tool, waitedMs, timedOut })
 */
function createScheduler({ id, due, claim, run, onError, onWaiting, onResume, list = listProcesses, now = Date.now, intervalMs = INTERVAL_MS, maxWaitMs = MAX_WAIT_MS, autoStart = true }) {
  let pending = false;
  let pendingSince = 0;
  let notified = false;
  let ticking = false;

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      if (!pending) {
        if (!due()) return;
        // 先記下：之後失敗或 ModHub 重開都不會再觸發這次定時（避免一直跳 UAC）
        claim();
        pending = true;
        pendingSince = now();
        notified = false;
      }
      const others = othersBusy(id, await list());
      const waited = now() - pendingSince;
      const timedOut = others.length > 0 && waited >= maxWaitMs;
      if (others.length && !timedOut) {
        if (!notified) {
          notified = true;
          onWaiting?.({ tool: label(id), others });
        }
        return;
      }
      // tasklist 查詢期間可能有別的工具搶先開始準備
      if (holder && holder !== id) return;
      pending = false;
      if (notified || timedOut) onResume?.({ tool: label(id), waitedMs: waited, timedOut, others });
      holder = id;
      try {
        await run();
      } catch (err) {
        onError?.(err);
      } finally {
        holder = null;
      }
    } finally {
      ticking = false;
    }
  }

  const timer = autoStart ? setInterval(tick, intervalMs) : null;
  timer?.unref?.();
  return { tick, pending: () => pending, stop: () => timer && clearInterval(timer) };
}

/** 測試用：清除共用狀態 */
function _reset() { holder = null; }

module.exports = { TOOLS, MAX_WAIT_MS, othersBusy, listProcesses, createScheduler, _reset };
