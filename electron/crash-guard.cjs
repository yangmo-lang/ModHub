// 畫面程序崩潰 / 沒有回應時自動恢復：不然使用者只會看到一片白，只能自己關掉重開
// - 崩潰（render-process-gone）：自動重新載入；一分鐘內連續崩潰 3 次就停下來，跳對話框讓使用者選
// - 沒有回應（unresponsive）超過 15 秒：問要不要重新載入（可能只是在忙，不自動重載）

const NORMAL_EXIT = new Set(['clean-exit']);

/** 崩潰次數政策：windowMs 內第 max 次以上就放棄自動重載 */
function createPolicy({ max = 3, windowMs = 60000 } = {}) {
  let times = [];
  return {
    record(now = Date.now()) {
      times = [...times.filter((t) => now - t < windowMs), now];
      return times.length >= max ? 'giveup' : 'reload';
    },
    reset() { times = []; },
  };
}

/**
 * @param win BrowserWindow
 * @param o { name, reload(), log(level, msg, detail), ask({ title, message, detail, buttons }) → Promise<index>,
 *            policy?, hangMs?, setTimer?, clearTimer? }
 */
function attach(win, o) {
  const policy = o.policy || createPolicy();
  const hangMs = o.hangMs ?? 15000;
  const setTimer = o.setTimer || setTimeout;
  const clearTimer = o.clearTimer || clearTimeout;
  const wc = win.webContents;
  let hangTimer = null;
  let resetTimer = null;
  let asking = false;
  const alive = () => !win.isDestroyed();
  const clearHang = () => { if (hangTimer) { clearTimer(hangTimer); hangTimer = null; } };
  const clearReset = () => { if (resetTimer) { clearTimer(resetTimer); resetTimer = null; } };

  async function askReload(message, detail) {
    if (asking || !alive()) return;
    asking = true;
    try {
      const i = await o.ask({ title: 'ModHub', message, detail, buttons: ['重新載入', '先不要'] });
      if (i === 0 && alive()) o.reload();
    } finally { asking = false; }
  }

  wc.on('render-process-gone', (_e, d) => {
    clearHang();
    clearReset();
    if (NORMAL_EXIT.has(d?.reason)) return;
    const what = policy.record();
    o.log('ERROR', `${o.name} 畫面程序結束（${d?.reason}），${what === 'reload' ? '自動重新載入' : '連續崩潰，停止自動重載'}`, d);
    if (!alive()) return;
    if (what === 'reload') o.reload();
    else askReload('ModHub 的畫面一直崩潰', `原因：${d?.reason || '不明'}（exit code ${d?.exitCode ?? '?'}）。可以先到「設定 → 錯誤紀錄」看紀錄，或重新載入再試一次。`);
  });
  wc.on('unresponsive', () => {
    o.log('WARN', `${o.name} 畫面沒有回應`);
    if (hangTimer) return;
    hangTimer = setTimer(() => {
      hangTimer = null;
      askReload('ModHub 的畫面沒有回應', '可能正在處理大量資料。要重新載入畫面嗎？（不會影響正在進行的下載或自動每日）');
    }, hangMs);
  });
  wc.on('responsive', () => {
    if (hangTimer) { clearHang(); o.log('INFO', `${o.name} 畫面恢復回應`); }
  });
  // 正常載入完一段時間沒再崩潰，就重新計算次數
  wc.on('did-finish-load', () => {
    clearReset();
    resetTimer = setTimer(() => { resetTimer = null; policy.reset(); }, 60000);
  });
  win.on?.('closed', () => { clearHang(); clearReset(); });
  return { policy };
}

module.exports = { createPolicy, attach };
