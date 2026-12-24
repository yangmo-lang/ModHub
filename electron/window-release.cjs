// 縮在系統匣一段時間後把主視窗整個釋放掉（畫面程序很吃記憶體，和遊戲一起開著時容易用光）
// 需要時（點系統匣、再開一次 ModHub、nxm 連結…）由 main.cjs 重新建立
const DEFAULT_DELAY_MS = 10 * 60 * 1000;

/**
 * @param o { canRelease(win) → boolean, release(win), delayMs?, setTimer?, clearTimer? }
 */
function createReleaser({ canRelease, release, delayMs = DEFAULT_DELAY_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;

  function cancel() {
    if (timer === null) return;
    clearTimer(timer);
    timer = null;
  }

  function schedule(win) {
    cancel();
    timer = setTimer(() => check(win), delayMs);
  }

  function check(win) {
    timer = null;
    // 最小化但沒有縮到系統匣的視窗 isVisible() 仍是 true，不釋放
    if (win.isDestroyed() || win.isVisible()) return;
    let ok = false;
    try { ok = canRelease(win); } catch { ok = false; }
    if (!ok) { schedule(win); return; } // 現在不方便（開著登入視窗、對話框…），晚點再試
    release(win);
  }

  /** 接上主視窗：隱藏時開始計時，重新顯示或關閉就取消 */
  function attach(win) {
    win.on('hide', () => schedule(win));
    win.on('show', cancel);
    win.on('closed', cancel);
  }

  return { attach, cancel, schedule };
}

module.exports = { createReleaser, DEFAULT_DELAY_MS };
