// 主視窗看不到（隱藏、最小化、已釋放）時的通知：跳系統匣氣球，並留著讓介面下次打開時補看
// 看得到時介面自己會依事件跳提示；沒有對應事件的由這裡排進去，馬上請介面來拿。同一件事只講一次

/** 介面收到會自己跳提示的事件；人沒在看時標上 away，介面就不跳，改由這裡的氣球與補看來講 */
const TOASTED = new Set(['od:error', 'me:error', 'm7a:error', 'chain:error', 'daily:waiting', 'daily:result', 'daily:chain', 'hoyo:signed', 'hoyo:autoRedeemed']);
/** 有些失敗（例如「重跑沒完成的」）只送事件、不另外通知：人沒在看時要補一則 */
const NOT_STARTED = {
  'od:error': { title: '絕區零一條龍：沒有啟動', gameId: 'ZZMI' },
  'me:error': { title: '終末地 MaaEnd：沒有啟動', gameId: 'EFMI' },
  'm7a:error': { title: '三月七小助手：沒有啟動', gameId: 'SRMI' },
};
const POKE_MS = 2000;

/** 隔天以後才補看的要寫日期，不然會以為是今天的 */
function dayText(at, now) {
  const d = new Date(at);
  return d.toDateString() === new Date(now).toDateString() ? '' : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} `;
}

/**
 * 人是不是真的在看：沒鎖定、最近有人操作，而且「視窗得到焦點之後」還有人動過。
 * 每日工具的模擬點擊也會把閒置時間歸零；它把遊戲關掉後，Windows 會自己把焦點還給 ModHub，這時其實沒有人在
 * @param state { locked, idleSeconds }；讀不到是 null，當成有人在
 */
function someoneWatching(state, { focusedAt = 0, idleLimit, now = Date.now() }) {
  if (!state) return true;
  return !state.locked && state.idleSeconds < idleLimit && now - focusedAt > state.idleSeconds * 1000 + 1000;
}

/**
 * @param o { isVisible() → 視窗有沒有顯示, isSeen?() → 人是不是真的看得到（有焦點、有人在用）, balloon(title, body, level),
 *            poke?()：請介面來拿排隊中的通知, max?, now?, setIntervalImpl?, clearIntervalImpl? }
 */
function createNotices({ isVisible, isSeen = isVisible, balloon, poke = () => {}, max = 20, now = Date.now, setIntervalImpl = setInterval, clearIntervalImpl = clearInterval }) {
  let queue = [];
  let toasted = false; // 這一刻剛送出介面會提示的事件：緊接著的 notify 講的是同一件事
  let calls = 0;
  let timer = null;

  /** 人回來時不一定有 focus 事件（視窗一直在最前面、焦點在內嵌網頁裡）：有東西排隊時每 2 秒看一次 */
  function watch() {
    if (timer) return;
    timer = setIntervalImpl(() => {
      if (!queue.length) { clearIntervalImpl(timer); timer = null; } else if (isSeen()) poke();
    }, POKE_MS);
    timer?.unref?.();
  }

  /** 事件送給介面前先過這裡（事件都比對應的 notify 早一步、在同一段同步程式裡送出） */
  function mark(channel, payload) {
    if (!TOASTED.has(channel) || !payload || (channel === 'daily:chain' && payload.running)) return payload;
    toasted = true;
    const was = calls;
    const away = !isSeen();
    queueMicrotask(() => {
      toasted = false;
      if (away && calls === was && payload.reason === 'manual' && NOT_STARTED[channel]) notify({ ...NOT_STARTED[channel], body: payload.message, level: 'error' });
    });
    return away ? { ...payload, away: true } : payload;
  }

  /** replay: false = 只跳氣球，打開視窗後畫面本來就看得到，不用再補看一次 */
  /** gameId：和哪個遊戲的自動每日有關，補看時可以直接點過去 */
  /** hiddenOnly：視窗開著就不用氣球（下載清單一直看得到），只有縮起來才講；at：事情發生的時間 */
  function notify({ title, body, level, gameId, replay = true, hiddenOnly = false, at = now() } = {}) {
    calls++;
    if (hiddenOnly && isVisible()) return;
    const seen = !hiddenOnly && isSeen();
    if (seen && toasted) return;
    if (!seen) { try { balloon(title, `${dayText(at, now())}${body}`, level); } catch { /* 氣球跳不出來也要留著紀錄 */ } }
    if (!replay) return;
    queue = [...queue, { title, body, level, ...(gameId ? { gameId } : {}), at }].slice(-max);
    watch();
    if (seen) poke();
  }

  /** 取出並清空還沒看過的通知 */
  function take() {
    const list = queue;
    queue = [];
    return list;
  }

  return { notify, take, mark, isSeen };
}

module.exports = { createNotices, someoneWatching };
