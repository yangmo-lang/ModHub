// 自動每日的定時排隊：OneDragon、MaaEnd、三月七小助手都會模擬操作遊戲（滑鼠、鍵盤、前景視窗），
// 同時跑會互相搶畫面而一起失敗。定時到了若有其他工具還在執行（或 ModHub 正在替另一個工具開遊戲），
// 就先等它結束再開始；最多等 MAX_WAIT_MS，超過就放棄這次並通知（硬開會兩套互搶滑鼠、一起失敗；已跑完只是視窗還開著的不算在忙）。
// 手動執行不排隊：別的工具在跑就直接說明、不開（automation.cjs 的 assertFree），否則馬上做。
// 另外，遊戲開著而且使用者剛操作過（正在玩）時也先等，不搶滑鼠鍵盤；等太久就放棄這次。
const { execFile } = require('node:child_process');
const { parseTasklist, GAME_EXE, exesOf } = require('./overlay.cjs');

const TOOLS = [
  { id: 'od', label: 'OneDragon 一條龍', match: (n) => n.startsWith('onedragon') },
  { id: 'me', label: 'MaaEnd', match: (n) => n === 'maaend.exe' },
  { id: 'm7a', label: '三月七小助手', match: (n) => n === 'march7th assistant.exe' },
];
const label = (id) => (id === 'chain' ? '依序執行自動每日' : TOOLS.find((t) => t.id === id)?.label || id);

const INTERVAL_MS = 30000;
const MAX_WAIT_MS = 3 * 60 * 60 * 1000;

/** 目前執行中的程序名稱（小寫）；查不到時回傳 null */
function listProcesses() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(err ? null : parseTasklist(out)));
  });
}

const PLAYING_IDLE_S = 180; // 這麼久沒碰滑鼠鍵盤就當作沒在玩
const SLEPT_MS = 10 * 60000; // 兩次檢查隔這麼久：電腦睡著過
const LATE_MS = 30 * 60000; // 重開 ModHub 接著排時，離原本的時間超過這麼久就不算準時

let holder = null; // 正在由 ModHub 準備（開遊戲、等視窗、交棒）的定時工具 id
let handoffs = 0; // 已交棒的次數：查程序清單的期間有別的工具剛交棒，手上的清單就是舊的
// 一鍵依序執行（daily-chain.cjs）整串期間佔住：和 holder 分開存，定時自己的 run 結束時才不會把它清掉
let held = null;
function hold(id) { held = id; }
function release(id) { if (held === id) held = null; }
const finished = new Map(); // 工具 id → () => 這次的任務已經跑完（視窗還開著也不算在忙）
const gone = new Map(); // 工具 id → () => 程序不在清單裡時通知（清掉「跑完殘留視窗」標記）

function setFinishedCheck(id, fn) { finished.set(id, fn); }
function setGoneHandler(id, fn) { gone.set(id, fn); }
// 工具 id → () => 程序雖然不在（或快結束了），但 ModHub 還要用它（自動重跑，見 daily-retry.cjs）
const active = new Map();
function setActiveCheck(id, fn) { active.set(id, fn); }
function isActive(id) {
  try { return Boolean(active.get(id)?.()); } catch { return false; }
}
function isFinished(id) {
  try { return Boolean(finished.get(id)?.()); } catch { return false; }
}

/** 電腦的使用狀態；不在 Electron 裡（測試）回傳 null */
function systemState() {
  try {
    const { powerMonitor } = require('electron');
    return { idleSeconds: powerMonitor.getSystemIdleTime(), locked: powerMonitor.getSystemIdleState(PLAYING_IDLE_S) === 'locked' };
  } catch { return null; }
}

/** 有遊戲開著而且剛剛還在操作 */
function userPlaying(names, state) {
  if (!state || state.locked || state.idleSeconds >= PLAYING_IDLE_S) return false;
  const games = new Set(Object.keys(GAME_EXE).flatMap(exesOf));
  return [...(names || [])].some((n) => games.has(n));
}

/** 除了 selfId 以外，正在執行或正在準備的工具名稱 */
function othersBusy(selfId, names) {
  const busy = new Set();
  if (holder && holder !== selfId) busy.add(label(holder));
  if (held && held !== selfId) busy.add(label(held));
  for (const t of TOOLS) if (t.id !== selfId && isActive(t.id)) busy.add(t.label);
  for (const n of names || []) {
    for (const t of TOOLS) if (t.id !== selfId && t.match(n) && !isFinished(t.id)) busy.add(t.label);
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
 *   onError(err)、onWaiting({ tool, others, playing? })、onResume({ tool, waitedMs })、onLocked({ tool })
 *   restore(): 上次結束 ModHub 時還在排隊的話，回傳開始排隊的時間（ms），否則 0
 *   cancelled(): 排隊中使用者把定時關掉了；settle(): 這次定時處理完了（執行、放棄或取消）
 *   extraBusy?(): 另外算在忙的工具名稱
 *   ownActive?(): 這個工具正由 ModHub 執行（手動、重跑）：'preparing' 還沒交棒、'watching' 監看中、'other' 在跑的不是今天的每日（先佔住排隊，等它結束再跑）、'' 沒有
 *   missed?(): 沒到定時的時候呼叫，看有沒有錯過的
 *   run 會收到 { late }：排隊期間電腦睡過或 ModHub 關過，不能當成準時（跑完不關機）
 */
function createScheduler({ id, due, claim, run, onError, onWaiting, onResume, onLocked, restore, cancelled, settle, extraBusy, ownActive, missed, state = systemState, list = listProcesses, now = Date.now, intervalMs = INTERVAL_MS, maxWaitMs = MAX_WAIT_MS, autoStart = true }) {
  // 排隊只記在記憶體的話，排隊中重開 ModHub（例如安裝更新）這次定時就無聲消失了
  let pendingSince = restore?.() || 0;
  let pending = pendingSince > 0;
  let notified = false;
  let playingSince = null; // 開始等使用者玩完的時間（和等其他工具分開算）
  let othersAt = -Infinity; // 最後一次看到其他工具在跑的時間
  let ticking = false;
  let tickAt = now();
  let late = pending && tickAt - pendingSince > LATE_MS;

  async function tick() {
    if (ticking) return;
    ticking = true;
    const slept = now() - tickAt >= SLEPT_MS;
    tickAt = now();
    try {
      if (!pending) {
        if (!due()) { missed?.(); return; }
        const own = ownActive?.();
        if (own && own !== 'other') {
          // 手動的那次真的還在跑：今天就算那一次。還在準備、或還沒看到程序就下一輪再看，沒開成的話定時照跑
          if (own === 'watching' && [...(await list() || [])].some(TOOLS.find((t) => t.id === id).match)) { claim(); settle?.(); }
          return;
        }
        // 先記下：之後失敗或 ModHub 重開都不會再觸發這次定時（避免一直跳 UAC）
        claim();
        pending = true;
        pendingSince = now();
        notified = false;
        playingSince = null;
        othersAt = -Infinity;
        late = false;
      } else if (slept) late = true;
      if (cancelled?.()) {
        pending = false;
        settle?.();
        return;
      }
      if (ownActive?.()) return; // 排隊時使用者自己按了執行：開好後 cancelled 就會成立
      if (held === id) return; // 手動依序執行正在跑，等它自己結束再由 cancelled() 收掉這次排程
      const seen = handoffs;
      const names = await list();
      if (now() - tickAt >= SLEPT_MS) return; // 查到一半電腦睡著了：清單是舊的，下一輪重看
      const waited = now() - pendingSince;
      if (!names) {
        if (waited >= maxWaitMs && !held) {
          pending = false;
          settle?.();
          onError?.(new Error('連續查不到執行中的程式，為了不搶走操作，這次沒有執行；有空時請按一次執行'));
        }
        return;
      }
      for (const t of TOOLS) if (![...names].some(t.match)) { try { gone.get(t.id)?.(); } catch {} }
      const others = [...new Set([...othersBusy(id, names), ...(extraBusy?.() || [])])];
      const sys = state();
      if (others.length) othersAt = now();
      if (others.length) {
        // 依序執行一套接一套，本來就可能超過上限：繼續等
        if (waited >= maxWaitMs && !held) {
          pending = false;
          settle?.();
          onError?.(new Error(`等了 ${Math.round(maxWaitMs / 3600000)} 小時，${others.join('、')}還在執行；為了不互搶滑鼠，這次沒有執行。等它結束或關掉後，再按一次執行`));
          return;
        }
        if (!notified) {
          notified = true;
          onWaiting?.({ tool: label(id), others });
        }
        return;
      }
      // tasklist 查詢期間可能有別的工具搶先開始準備
      // 依序執行中就算等太久也不開：它自己會一套接一套，硬插會互搶滑鼠
      if (held || (holder && holder !== id) || handoffs !== seen) return;
      // 先看是不是等太久：不然睡醒後會先說「停下來 3 分鐘就開始」，之後又說不跑
      if (late && waited >= maxWaitMs) {
        pending = false;
        settle?.();
        onError?.(new Error('排隊等太久了（電腦睡著過，或 ModHub 關掉過），這次就不補跑了；需要的話請按一次執行'));
        return;
      }
      const playing = userPlaying(names, sys);
      // 說過「停止操作 3 分鐘後才開始」：關掉遊戲後還在用電腦也一樣要等
      if (playing || (playingSince !== null && sys && !sys.locked && sys.idleSeconds < PLAYING_IDLE_S)) {
        // 其他工具剛跑完、遊戲還開著：那些操作是工具做的，不是使用者，安靜等到閒置就好
        if (now() - othersAt < (PLAYING_IDLE_S + 60) * 1000) return;
        playingSince ??= now();
        if (now() - playingSince >= maxWaitMs) {
          pending = false;
          settle?.();
          onError?.(new Error(`定時到了之後你一直在${playing ? '玩遊戲' : '用電腦'}，為了不搶走操作，這次沒有執行；有空時請按一次執行`));
        } else if (notified !== 'playing') {
          notified = 'playing';
          onWaiting?.({ tool: label(id), others: [], playing: true });
        }
        return;
      }
      pending = false;
      // 鎖定畫面時模擬操作通常無效，但判斷不保證正確，照常執行、只提醒
      if (sys?.locked) onLocked?.({ tool: label(id) });
      if (notified) onResume?.({ tool: label(id), waitedMs: waited });
      holder = id;
      try {
        await run({ late });
      } catch (err) {
        onError?.(err);
      } finally {
        holder = null;
        handoffs += 1;
        settle?.();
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
function _reset() { holder = null; held = null; finished.clear(); gone.clear(); active.clear(); }

module.exports = { TOOLS, MAX_WAIT_MS, PLAYING_IDLE_S, othersBusy, hold, release, userPlaying, systemState, setFinishedCheck, setGoneHandler, setActiveCheck, listProcesses, createScheduler, _reset };
