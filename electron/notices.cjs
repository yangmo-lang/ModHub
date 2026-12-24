// 主視窗看不到（隱藏、最小化、已釋放）時的通知：跳系統匣氣球，並留著讓介面下次打開時補看
// 看得到時什麼都不做，介面自己會依事件跳提示

/**
 * @param o { isVisible() → boolean, balloon(title, body, level), max?, now? }
 */
function createNotices({ isVisible, balloon, max = 20, now = Date.now }) {
  let queue = [];

  /** replay: false = 只跳氣球，打開視窗後畫面本來就看得到，不用再補看一次 */
  /** gameId：和哪個遊戲的自動每日有關，補看時可以直接點過去 */
  function notify({ title, body, level, gameId, replay = true } = {}) {
    if (isVisible()) return;
    try { balloon(title, body, level); } catch { /* 氣球跳不出來也要留著紀錄 */ }
    if (!replay) return;
    queue = [...queue, { title, body, level, ...(gameId ? { gameId } : {}), at: now() }].slice(-max);
  }

  /** 取出並清空還沒看過的通知 */
  function take() {
    const list = queue;
    queue = [];
    return list;
  }

  return { notify, take };
}

module.exports = { createNotices };
