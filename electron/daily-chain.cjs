// 一鍵依序執行自動每日：三月七小助手 → OneDragon → MaaEnd 一套跑完才開下一套。
// 這些工具都模擬滑鼠鍵盤，絕對不能同時跑兩個：整串期間佔住 daily-queue（定時插不進來），
// 換下一套前要確認上一套真的不忙了，確認不了就停下來，不硬開。
// 進度只放在記憶體：ModHub 途中關掉就不會繼續（各工具的 resumeWatch 只會接回當下那一套的監看）。
const queueMod = require('./daily-queue.cjs');

const HOLDER = 'chain';
const ORDER = ['m7a', 'od', 'me'];
const SHORT = { m7a: '星鐵', od: '絕區零', me: '終末地' };
// 跑完後會讓電腦不能接著用（或像 Loop 一樣自己一直跑下去）的動作：只能排最後
const AFTER_TEXT = {
  od: { shutdown: '關機', sleep: '睡眠', hibernate: '休眠' },
  m7a: { Shutdown: '關機', Sleep: '睡眠', Hibernate: '休眠', Restart: '重新啟動', Logoff: '登出', Loop: '循環執行' },
  me: { shutdown: '關機', sleep: '睡眠', hibernate: '休眠', restart: '重新啟動' },
};
// 關機類動作存在工具自己的設定裡、沒辦法只改這一次的（一條龍可以用參數改成只關遊戲）
const FIXED = new Set(['m7a', 'me']);
// 今天已經做完的再跑一次時，一條龍的紀錄一開始就算完成，但它還要開遊戲逐項跳過：給久一點，等的時候不會開別的
const WAIT_BUSY_MS = 20 * 60000;
const SETTLE_MS = 15000;
const POLL_MS = 3000;

const UNKNOWN = '？'; // 查不到程序清單：不知道有沒有工具在跑，當作在忙

const sleepFor = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

/** 一套跑完的結果 → { state, ok, fail, notrun, message } */
function outcome(summary, reason) {
  const notrun = (summary?.tasks || []).filter((t) => t.status === 'notrun' || t.status === 'running').length;
  const base = { ok: summary?.ok || 0, fail: summary?.fail || 0, notrun };
  const late = reason === 'timeout' ? '超過時間上限還沒結束' : '';
  if (!summary || summary.none) return { ...base, state: 'norecord', message: late || '沒有執行紀錄' };
  return { ...base, state: base.fail || notrun ? 'fail' : 'ok', message: late || summary.error || '' };
}

function itemText(d) {
  const name = SHORT[d.id];
  if (d.state === 'error') return `${name}沒有啟動（${d.message}）`;
  if (d.state === 'skip') return `${name}這次沒有執行（${d.message}）`;
  if (d.state === 'norecord') return `${name}沒有執行紀錄`;
  if (d.state === 'ok') return d.ok ? `${name}成功 ${d.ok} 項` : `${name}的項目先前都已完成`;
  return `${name}${[d.ok && `成功 ${d.ok} 項`, d.fail && `失敗 ${d.fail} 項`, d.notrun && `沒執行 ${d.notrun} 項`].filter(Boolean).join('、')}`;
}

/**
 * @param p { tools: { m7a, od, me }（各自的 { id, label, gameId, ready(), preparing(), run(reason, opts), powerAfter() }）,
 *            emit(channel, payload), notify({ title, body, level }), remember?(還沒跑的 id[]), queue?, list?, sleep?, now? }
 */
function createChain({ tools, emit, notify, queue = queueMod, list = queueMod.listProcesses, sleep = sleepFor, now = Date.now, waitBusyMs = WAIT_BUSY_MS, settleMs = SETTLE_MS, pollMs = POLL_MS, remember = () => {} }) {
  const idle = () => ({ running: false, stopping: false, current: null, queue: [], done: [], summary: '' });
  let state = idle();
  let starting = false;
  let waiter = null; // { id, resolve }：正在等哪一套的監看結束
  let wake = () => {}; // 按停止時叫醒兩套之間的等待
  let stopped = Promise.resolve();

  const status = () => ({ ...state, queue: [...state.queue], done: state.done.map((d) => ({ ...d })) });
  const push = () => {
    // 還沒跑的記下來：途中關掉 ModHub 的話，下次開啟時才能說哪些沒跑
    remember(state.running ? [...state.queue] : []);
    emit?.('daily:chain', status());
  };

  /** 這一套跑完會不會讓電腦不能接著用（顯示文字）；讀不到就當沒有 */
  function powerOf(id) {
    try { return AFTER_TEXT[id]?.[tools[id].powerAfter?.() || ''] || ''; } catch { return ''; }
  }

  /** 這次會照什麼順序跑、誰的關機類動作會執行 */
  function plan(ids) {
    const picked = ORDER.filter((id) => tools[id] && (ids || []).includes(id));
    const after = {};
    for (const id of picked) {
      let v = '';
      try { v = tools[id].powerAfter?.() || ''; } catch { /* 讀不到就當沒有 */ }
      if (AFTER_TEXT[id]?.[v]) after[id] = v;
    }
    // 三月七和 MaaEnd 都會關機、又都沒辦法只改這一次：排前面的那個會害後面的跑不了，所以這次不排 MaaEnd
    const skipped = after.m7a && after.me ? [{ id: 'me', message: skipText(AFTER_TEXT.me[after.me], AFTER_TEXT.m7a[after.m7a]) }] : [];
    const kept = picked.filter((id) => !skipped.some((s) => s.id === id));
    // 兩個都會關機：只能有一個在最後，一條龍這次改成只關遊戲
    const odClose = Boolean(after.od && (after.m7a || after.me));
    if (odClose) delete after.od;
    const order = [...kept.filter((id) => !after[id]), ...kept.filter((id) => after[id])];
    const lastId = order[order.length - 1];
    return { order, odClose, skipped, power: after[lastId] ? { id: lastId, after: after[lastId], text: AFTER_TEXT[lastId][after[lastId]] } : null };
  }

  const skipText = (meText, m7aText) => `MaaEnd 清單裡啟用了「電腦操作：${meText}」，和三月七的「${m7aText}」只能留一個；要執行請先關掉其中一個`;
  const skipDone = (message) => {
    const done = { id: 'me', state: 'skip', ok: 0, fail: 0, notrun: 0, message };
    return { ...done, text: itemText(done) };
  };

  /** 給介面的版本（含顯示名稱） */
  function describe(ids) {
    const p = plan(ids);
    const skipped = p.skipped.map((s) => ({ ...s, label: SHORT[s.id] }));
    const power = p.power && { ...p.power, label: SHORT[p.power.id] };
    // 確認視窗的最後一行就是 power.text：不排入的接在後面講，開始前一定看得到
    if (power && skipped.length) power.text += `。${skipped.map((s) => `${s.label}這次不執行：${s.message}`).join('；')}`;
    return { order: p.order.map((id) => ({ id, label: SHORT[id] })), odClose: p.odClose, skipped, power };
  }

  /** 目前還在跑或正在準備的工具；查不到程序清單也當作在忙 */
  async function busyTools() {
    const names = await list();
    if (!names) return [UNKNOWN];
    const preparing = Object.values(tools).filter((t) => t.preparing?.()).map((t) => t.label);
    return [...new Set([...queue.othersBusy(HOLDER, names), ...preparing])];
  }

  const pause = (ms) => Promise.race([sleep(ms), stopped]);

  /** 等到上一套真的不忙，再緩 settleMs；回傳還在忙的工具（空陣列 = 可以繼續） */
  async function waitIdle() {
    const deadline = now() + waitBusyMs;
    for (;;) {
      if (state.stopping) return [];
      let busy = await busyTools();
      if (!busy.length) {
        await pause(settleMs);
        if (state.stopping) return [];
        busy = await busyTools(); // 緩衝期間又動起來（例如工具自己重開）
        if (!busy.length) return [];
      }
      if (now() >= deadline) return busy;
      await pause(pollMs);
    }
  }

  function finish(note) {
    const left = state.queue.map((id) => SHORT[id]);
    const parts = [...state.done.map(itemText), left.length && `${left.join('、')}沒有執行`, note].filter(Boolean);
    const title = note ? '自動每日停下來了' : state.stopping && left.length ? '自動每日已停止' : '自動每日都跑完了';
    // 三月七沒有紀錄不一定是失敗（見 daily-result.cjs），其他兩套沒有紀錄就是有問題
    const bad = note || state.done.some((d) => d.state === 'fail' || d.state === 'error' || d.state === 'skip' || (d.state === 'norecord' && d.id !== 'm7a'));
    state = { ...state, running: false, stopping: false, current: null, queue: [], summary: `${title}：${parts.join('；') || '沒有執行任何項目'}` };
    push();
    notify?.({ title, body: parts.join('；') || '沒有執行任何項目', level: bad ? 'error' : 'info' });
  }

  async function loop(p) {
    let note = '';
    try {
      let first = true;
      while (state.queue.length && !state.stopping) {
        if (!first) {
          const busy = await waitIdle();
          if (busy.length) { note = busy.includes(UNKNOWN) ? '一直查不到電腦上有哪些程式在執行，不確定上一套結束了沒，後面的不執行' : `等了 ${Math.round(waitBusyMs / 60000)} 分鐘，${busy.join('、')}還沒結束，為了不互搶滑鼠，後面的不執行`; break; }
          if (state.stopping) break;
        }
        first = false;
        const id = state.queue.shift();
        // 設定可能在執行途中改過：後面還有別套時，絕對不能讓這一套關機
        const power = powerOf(id);
        if (power && FIXED.has(id) && state.queue.length) {
          const blocked = (x) => FIXED.has(x) && powerOf(x);
          if (!state.queue.every(blocked)) { state.queue.push(id); first = true; continue; } // 沒辦法只改這一次，移到最後
          // 剩下的（三月七和 MaaEnd）都會關機：只留三月七
          state.done.push(skipDone(skipText(powerOf('me'), powerOf('m7a'))));
          if (id === 'me') { first = true; continue; }
          state.queue = [];
        }
        const close = id === 'od' && power && (p.odClose || state.queue.length > 0);
        state.current = id;
        push();
        let result;
        try {
          await tools[id].run('chain', close ? { after: 'close' } : {});
          // 監看的結束一定在之後的計時器裡，run 一回來就掛上不會漏掉；也不會收到上一輪監看的
          const end = await new Promise((resolve) => { waiter = { id, resolve }; });
          waiter = null;
          result = outcome(end.summary, end.reason);
          if (end.reason === 'timeout') note = `${tools[id].label}超過時間上限還沒結束，可能還在操作遊戲，後面的不執行`;
        } catch (err) {
          result = { state: 'error', ok: 0, fail: 0, notrun: 0, message: String(err?.message || err) };
        }
        const done = { id, ...result };
        state.done.push({ ...done, text: itemText(done) });
        state.current = null;
        push();
        if (note) break;
      }
    } catch (err) {
      note = `依序執行發生錯誤：${err?.message || err}`;
    } finally {
      waiter = null;
      queue.release(HOLDER);
      finish(note);
    }
  }

  async function start(ids) {
    if (state.running || starting) throw new Error('已經在依序執行自動每日');
    const p = plan(ids);
    if (!p.order.length) throw new Error('沒有可以執行的自動每日');
    starting = true;
    try {
      const busy = await busyTools();
      if (busy.includes(UNKNOWN)) throw new Error('查不到電腦上有哪些程式在執行，不確定有沒有別的工具在跑，先不開始；請再按一次');
      if (busy.length) throw new Error(`${busy.join('、')}還在跑或正在準備，同時執行會互搶滑鼠；等它結束或關掉後再按`);
      queue.hold(HOLDER);
    } finally {
      starting = false;
    }
    state = { ...idle(), running: true, queue: [...p.order], done: p.skipped.map((s) => skipDone(s.message)) };
    remember([...p.order]);
    stopped = new Promise((r) => { wake = r; });
    loop(p).catch((e) => console.warn('依序執行自動每日失敗：', e));
    return status();
  }

  /** 目前這套跑完就停（不強制關工具） */
  function stop() {
    if (state.running && !state.stopping) {
      state.stopping = true;
      wake();
      push();
    }
    return status();
  }

  /** 各工具的監看結束時呼叫 */
  function onRunEnd({ tool, summary, reason }) {
    if (waiter?.id === tool) waiter.resolve({ summary, reason });
  }

  return { start, stop, status, describe, onRunEnd, active: () => state.running || starting };
}

function register(ipcMain, chain) {
  ipcMain.handle('daily:chainPlan', (_e, ids) => chain.describe(Array.isArray(ids) ? ids.map(String) : []));
  ipcMain.handle('daily:chainStart', (_e, ids) => chain.start(Array.isArray(ids) ? ids.map(String) : []));
  ipcMain.handle('daily:chainStop', () => chain.stop());
  ipcMain.handle('daily:chainStatus', () => chain.status());
}

module.exports = { SHORT, createChain, register, ORDER, WAIT_BUSY_MS, SETTLE_MS };
