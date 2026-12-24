// 主視窗看不到（隱藏、最小化、已釋放）時的通知：跳系統匣氣球，並留著讓介面下次打開時補看
// 看得到時什麼都不做，介面自己會依事件跳提示

/**
 * @param o { isVisible() → boolean, balloon(title, body, level), max?, now? }
 */
function createNotices({ isVisible, balloon, max = 20, now = Date.now }) {
  let queue = [];

  function notify({ title, body, level } = {}) {
    if (isVisible()) return;
    try { balloon(title, body, level); } catch { /* 氣球跳不出來也要留著紀錄 */ }
    queue = [...queue, { title, body, level, at: now() }].slice(-max);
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
