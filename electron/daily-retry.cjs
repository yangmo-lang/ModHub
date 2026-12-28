// 自動每日的「自動重跑一次」：定時或依序執行時沒有人看著，原因明確（遊戲或工具剛更新）而且再跑一次通常就好的，自己重來一次。
// 限制：同一個遊戲日最多一次；手動執行不會自動重跑（給按鈕）；這次跑完會關機的不重跑；
// 遊戲只用正常關閉（等同按視窗的 ✕），關不掉就不重跑，絕不強制結束。
// 重跑期間這套工具一直算在忙（daily-queue 的 activeCheck），依序執行也要等重跑完才收到「結束」，所以不會同時跑兩個。
const cp = require('node:child_process');
const auto = require('./automation.cjs');
const queue = require('./daily-queue.cjs');

const TOOL_EXIT_MS = 2 * 60000;
const GAME_EXIT_MS = 60000;
const POLL_MS = 3000;
// 工具關掉後等這麼久，期間有人動過滑鼠鍵盤就當作使用者在用電腦
const IDLE_CHECK_MS = 20000;
const IDLE_S = 15;
const AUTO = new Set(['schedule', 'chain']);

/** 遊戲日（凌晨 4 點換日） */
const dayKey = (ms) => { const d = new Date(ms); d.setHours(d.getHours() - 4); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

const defaults = { sleep: auto.sleep, now: () => Date.now(), runningSet: () => auto.runningSet(), state: () => queue.systemState(), execFile: (...a) => cp.execFile(...a) };

/** 等到程序確定不在了；查不到程序清單不能當成已經結束 */
async function waitGone(match, ms, d) {
  const end = d.now() + ms;
  for (;;) {
    const set = await d.runningSet();
    if (set && ![...set].some(match)) return true;
    if (d.now() >= end) return false;
    await d.sleep(POLL_MS);
  }
}

/** 只等工具關掉（不管使用者在不在用電腦）；回傳是否真的關了 */
const waitToolGone = (match, deps = {}) => waitGone(match, TOOL_EXIT_MS, { ...defaults, ...deps });

/** 正常關閉遊戲並等它結束；關不掉（權限不足、遊戲沒反應）就丟錯，不加 /F */
async function closeGame(exe, deps = {}) {
  const d = { ...defaults, ...deps };
  const match = (n) => n === exe.toLowerCase();
  if (await waitGone(match, 0, d)) return;
  try { await new Promise((resolve) => { d.execFile('taskkill', ['/im', exe], { windowsHide: true, timeout: 10000 }, () => resolve()); }); } catch { /* 下面會看有沒有真的關掉 */ }
  if (!(await waitGone(match, GAME_EXIT_MS, d))) throw new Error('遊戲沒有正常關掉，請自己關掉遊戲再重跑');
}

/** 等工具關掉；之後有人在用電腦就不搶 */
async function waitToolExit(match, name, deps = {}) {
  const d = { ...defaults, ...deps };
  if (!(await waitGone(match, TOOL_EXIT_MS, d))) throw new Error(`${name}還開著`);
  await d.sleep(IDLE_CHECK_MS);
  const s = d.state();
  if (s && !s.locked && s.idleSeconds < IDLE_S) throw new Error('你正在使用電腦');
}

/**
 * @param p { id: 'od' | 'me', ctx, watching() → boolean,
 *            why(summary) → 重跑的原因（空字串 = 不用重跑）, guard() → 不能重跑的原因（空字串 = 可以）,
 *            prepare(summary) → Promise, rerun(job) → Promise（重新啟動並監看）, done(summary, reason), now? }
 * 狀態存在設定 `${id}Retry`：{ day, from（第一次的開始時間）, prev（更早幾次的）, why, at?（重跑的開始時間）, note?（沒重跑成的原因） }
 */
function createRetry({ id, ctx, watching, why, guard, prepare, rerun, done, now = () => Date.now() }) {
  let job = null; // 目前監看的這次執行 { reason, opts, retry }
  let preparing = false;
  const saved = () => ctx.getSettings()[`${id}Retry`] || {};
  const save = (patch) => ctx.saveSettings({ [`${id}Retry`]: { ...saved(), ...patch } });
  const lastRunAt = () => Number(ctx.getSettings()[`${id}LastRunAt`]) || 0;
  const mayRetry = () => Boolean(job && !job.retry && AUTO.has(job.reason) && saved().day !== dayKey(now()));

  // 定時的這一次還可能要重跑：在確定之前別的定時不能搶先開始
  queue.setActiveCheck(id, () => preparing || (job?.reason === 'schedule' && watching() && mayRetry()));

  function begin(reason, opts, retry = false) { job = { reason, opts, retry }; }

  async function end(summary, reason) {
    // 判斷原因要讀檔案，讀不到就當作不用重跑：這裡丟錯的話 done 不會執行，依序執行會永遠停在「執行中」
    let cause = '';
    let stop = '';
    try {
      cause = reason === 'complete' && mayRetry() ? why(summary) : '';
      stop = cause ? guard(job) : '';
    } catch (e) { console.warn('判斷要不要自動重跑失敗：', e); cause = ''; }
    if (!cause) { done(summary, reason); return; }
    const from = lastRunAt();
    if (stop) { save({ from, prev: [], why: cause, at: 0, note: stop }); done(summary, reason); return; }
    preparing = true;
    save({ day: dayKey(now()), from, prev: [], why: cause, at: 0, note: '' });
    ctx.emit(`${id}:stage`, { stage: 'retry' });
    ctx.emit('daily:changed');
    let failed = '';
    try {
      await prepare(summary);
      // 準備期間使用者可能改了設定、按了停止
      const late = guard(job);
      if (late) throw new Error(late);
      await rerun(job);
      save({ at: lastRunAt() });
    } catch (e) {
      failed = String(e?.message || e);
      save({ note: failed });
    } finally {
      preparing = false;
    }
    if (!failed) return; // 結果由重跑的監看回報
    ctx.emit(`${id}:stage`, null);
    done(summary, reason);
  }

  /** 結果加上重跑的狀態（給介面與通知） */
  function mark(summary, since) {
    const r = saved();
    if (!summary || !since) return summary;
    if (r.at && r.at === since) return { ...summary, retried: r.why };
    if (r.from === since && r.note && !r.at) return { ...summary, retryNote: r.note };
    return summary;
  }

  /** 手動只重跑沒完成的：記下要和哪幾次的結果合在一起（之前也是重跑的話，一路接回第一次） */
  function link(from) {
    const r = saved();
    save({ from, prev: r.at === from ? [...(r.prev || []), r.from] : [], why: '', at: lastRunAt(), note: '' });
  }

  return { begin, end, mark, link, saved, mayRetry, active: () => preparing };
}

module.exports = { AUTO, createRetry, closeGame, waitToolExit, waitToolGone, waitGone, dayKey };
