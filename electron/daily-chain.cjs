// 一鍵依序執行自動每日：三月七小助手 → OneDragon → MaaEnd 一套跑完才開下一套。
// 這些工具都模擬滑鼠鍵盤，絕對不能同時跑兩個：整串期間佔住 daily-queue（定時插不進來），
// 換下一套前要確認上一套真的不忙了，確認不了就停下來，不硬開。
// 進度只放在記憶體：ModHub 途中關掉就不會繼續（各工具的 resumeWatch 只會接回當下那一套的監看）。
// 順序、要跑哪幾套、定時都是使用者設定；定時本身和各工具共用 automation.cjs startSchedule（排隊、錯過補跑、鎖定畫面同一套規則）。
const queueMod = require('./daily-queue.cjs');
const od = require('./onedragon.cjs'); // dueNow / nextRun / scheduleKey / parseTime
const { detailOf } = require('./daily-result.cjs');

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
const UNKNOWN_TRIES = 40; // 約 2 分鐘

const UNKNOWN = '？'; // 查不到程序清單：不知道有沒有工具在跑，當作在忙

const sleepFor = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

// ---------- 使用者的設定（settings.json 的 chain* 欄位） ----------
const DEFAULTS = { chainOrder: ORDER.join(','), chainSkip: '', chainScheduleEnabled: false, chainScheduleTime: '04:30' };

const idList = (s) => String(s || '').split(',').map((x) => x.trim()).filter((x) => ORDER.includes(x));
/** 順序：重複、不認得、缺少的 id 都整理成完整的三個 */
const orderOf = (settings) => [...new Set([...idList(settings?.chainOrder), ...ORDER])];
const skipOf = (settings) => [...new Set(idList(settings?.chainSkip))];
/** 這一套的定時是不是被依序定時接手（它自己的定時設定原封不動，關掉依序定時就恢復） */
const takes = (settings, id) => Boolean(settings?.chainScheduleEnabled) && ORDER.includes(id) && !skipOf(settings).includes(id);

const toolOptions = (settings) => ({ od: od.options(settings), me: require('./maaend.cjs').options(settings), m7a: require('./m7a.cjs').options(settings) });

/** 依序定時的時間：沒設定過就用目前開著的各工具定時裡最早的那個 */
function timeOf(settings) {
  if (od.parseTime(settings?.chainScheduleTime)) return String(settings.chainScheduleTime).trim();
  const opts = toolOptions(settings);
  const on = ORDER.filter((id) => settings?.[`${id}ScheduleEnabled`] && od.parseTime(opts[id][`${id}ScheduleTime`])).map((id) => String(opts[id][`${id}ScheduleTime`]).trim().padStart(5, '0'));
  return on.sort()[0] || DEFAULTS.chainScheduleTime;
}

/** automation.cjs startSchedule 用的欄位 */
const scheduleSettings = (settings) => ({ chainScheduleEnabled: Boolean(settings?.chainScheduleEnabled), chainScheduleTime: timeOf(settings), chainLastScheduleKey: settings?.chainLastScheduleKey });

const nextOf = (settings, now) => od.nextRun(now, { odScheduleEnabled: Boolean(settings?.chainScheduleEnabled), odScheduleTime: timeOf(settings), odLastScheduleKey: settings?.chainLastScheduleKey }, od.windowFor(settings));

/**
 * 介面改了定時的設定：今天已經過了的時間當作跑過，不能一按下去就開遊戲、搶滑鼠。
 * 包含：任何一個定時剛打開或改了時間；某一套交還給它自己的定時（關掉依序定時或把它移出）；剛勾「錯過補跑」（從下一次開始算）
 * @returns 要併進設定的欄位
 */
function holdPast(before, after, now = new Date()) {
  const patch = {};
  // 今天已經過的，或剛過午夜、昨天深夜的那一次
  const passed = (time) => od.occurrence(now, time, od.CATCH_UP_MIN)?.key;
  const time = timeOf(after);
  const catchUp = Boolean(after.dailyCatchUp) && !before.dailyCatchUp;
  if (after.chainScheduleEnabled && (catchUp || !before.chainScheduleEnabled || timeOf(before) !== time) && passed(time)) patch.chainLastScheduleKey = passed(time);
  const opts = toolOptions(after);
  const was = toolOptions(before);
  for (const id of ORDER) {
    const own = opts[id][`${id}ScheduleTime`];
    const changed = catchUp || takes(before, id) || !before[`${id}ScheduleEnabled`] || was[id][`${id}ScheduleTime`] !== own;
    if (changed && !takes(after, id) && after[`${id}ScheduleEnabled`] && passed(own)) patch[`${id}LastScheduleKey`] = passed(own);
  }
  return patch;
}

/** 這次定時是不是補跑（比設定的時間晚了 30 分鐘以上才開始；排隊等待的時間不算）：使用者多半正在用電腦，不能跑完就關機 */
function isLate(settings, id, now = new Date()) {
  const t = od.parseTime(id === 'chain' ? timeOf(settings) : toolOptions(settings)[id][`${id}ScheduleTime`]);
  const at = new Date(Number(settings?.[`${id}PendingAt`]) || now);
  return Boolean(t) && at.getHours() * 60 + at.getMinutes() - (t.h * 60 + t.m) > 30;
}

const minutesOf = (time) => { const t = od.parseTime(time); return t ? t.h * 60 + t.m : 0; };
const NEAR_MIN = 180; // 關機後這段時間內還有別的定時，就算會互相影響
/**
 * 這一套跑完如果關機，會害哪些定時跑不了 → 顯示名稱
 * @param from 從幾點算（分鐘）；live = 正要開始：排隊中、已經到點還沒跑的也算
 */
function timersAfter(settings, id, from, { live = false, now = new Date() } = {}) {
  const opts = toolOptions(settings);
  const all = [...ORDER.filter((x) => !takes(settings, x)).map((x) => [x, opts[x][`${x}ScheduleTime`], SHORT[x]]), ['chain', timeOf(settings), '依序執行']];
  return all.filter(([x, time]) => {
    const t = od.parseTime(time);
    if (x === id || !settings?.[`${x}ScheduleEnabled`] || !t) return false;
    if (live && (Number(settings[`${x}PendingAt`]) > 0 || od.dueNow(now, { odScheduleEnabled: true, odScheduleTime: time, odLastScheduleKey: settings[`${x}LastScheduleKey`] }, od.windowFor(settings)))) return true;
    return (t.h * 60 + t.m - from + 1440) % 1440 < NEAR_MIN;
  }).map(([, , name]) => name);
}

/** 跑完改成只關遊戲的原因；空字串 = 照設定關機 */
const stayText = (next, late) => (next.length ? `後面還有${next.join('、')}的定時，這次只關閉遊戲` : late ? '這次是補跑，你可能正在用電腦，所以只關閉遊戲' : '');

// 遊戲在凌晨 4 點換日，規則和介面的 src/lib/gameDay.js 一樣
const { MAX_MS, awakeClock } = require('./daily-result.cjs');
const GUARD_MS = 2 * MAX_MS + 3600000;
const GUARD_POLL_MS = 60000;
const gameDay = (t) => new Date(Number(t) - 4 * 3600000).toDateString();
/** 這一套今天已經全部成功：定時不用再跑 */
function succeededToday(r, now = Date.now()) {
  if (!r?.startedAt || gameDay(r.startedAt) !== gameDay(now) || r.watching || r.none || r.fail) return false;
  return !(r.tasks || []).some((t) => t.status === 'notrun' || t.status === 'running');
}

/** 一套跑完的結果 → { state, ok, fail, notrun, message } */
function outcome(summary, reason) {
  const notrun = (summary?.tasks || []).filter((t) => t.status === 'notrun' || t.status === 'running').length;
  const base = { ok: summary?.ok || 0, fail: summary?.fail || 0, notrun };
  const late = reason === 'timeout' ? '超過時間上限還沒結束' : '';
  if (reason === 'nostart') return { ...base, state: 'error', message: '沒有看到它啟動' };
  if (!summary || summary.none) return { ...base, state: 'norecord', message: late || '沒有執行紀錄' };
  return { ...base, state: base.fail || notrun ? 'fail' : 'ok', message: late || summary.error || '', detail: detailOf(summary) };
}

function itemText(d) {
  const name = SHORT[d.id];
  if (d.state === 'error') return `${name}沒有啟動（${d.message}）`;
  if (d.state === 'skip') return `${name}這次沒有執行（${d.message}）`;
  if (d.state === 'norecord') return `${name}沒有執行紀錄`;
  const more = d.detail ? `（${d.detail.replaceAll('；', '，')}）` : ''; // 各套之間用分號隔開，裡面就不用
  if (d.state === 'ok') return `${d.ok ? `${name}成功 ${d.ok} 項` : `${name}的項目先前都已完成`}${more}`;
  if (d.fail > 1 && !d.ok && !d.notrun) return `${name} ${d.fail} 項全部失敗${more}`;
  return `${name}${[d.ok && `成功 ${d.ok} 項`, d.fail && `失敗 ${d.fail} 項`, d.notrun && `沒執行 ${d.notrun} 項`].filter(Boolean).join('、')}${more}`;
}

/**
 * @param p { tools: { m7a, od, me }（各自的 { id, label, gameId, ready(), preparing(), run(reason, opts), powerAfter(), result() }）,
 *            emit(channel, payload), notify({ title, body, level }), remember?(還沒跑的 id[]), getSettings?(), onStart?(開始時間), last?（上次存的結果）, saveLast?({ at, attention, bad, summary } | null), queue?, list?, sleep?, now? }
 */
function createChain({ tools, emit, notify, queue = queueMod, list = queueMod.listProcesses, sleep = sleepFor, now = Date.now, waitBusyMs = WAIT_BUSY_MS, settleMs = SETTLE_MS, pollMs = POLL_MS, remember = () => {}, getSettings = () => ({}), onStart = () => {}, last = null, saveLast = () => {} }) {
  const idle = () => ({ running: false, stopping: false, current: null, queue: [], done: [], summary: '' });
  // 跑完常常接著關機：上次的結果要存起來，不然重開後看不出哪一套沒啟動、為什麼
  let state = { ...idle(), ...(last?.summary && { at: Number(last.at) || 0, attention: Boolean(last.attention), bad: Boolean(last.bad), summary: String(last.summary) }) };
  let starting = false;
  let handing = ''; // 正在開遊戲、還沒交棒給工具的那一套：這時關掉 ModHub，它也不會跑
  let waiter = null; // { id, resolve }：正在等哪一套的監看結束
  let wake = () => {}; // 按停止時叫醒兩套之間的等待
  let stopped = Promise.resolve();
  let startedAt = 0; // 這一輪開始的時間

  const status = () => ({ ...state, queue: [...state.queue], done: state.done.map((d) => ({ ...d })) });
  const left = () => (state.running ? [...(handing ? [handing] : []), ...state.queue] : []);
  const push = () => {
    // 還沒跑的記下來：途中關掉 ModHub 的話，下次開啟時才能說哪些沒跑
    remember(left());
    emit?.('daily:chain', status());
  };

  /** 這一套跑完會不會讓電腦不能接著用（顯示文字）；讀不到就當沒有 */
  function powerOf(id) {
    try { return AFTER_TEXT[id]?.[tools[id].powerAfter?.() || ''] || ''; } catch { return ''; }
  }

  /** 這次會照什麼順序跑、誰的關機類動作會執行 */
  function plan(ids) {
    const picked = orderOf(getSettings()).filter((id) => tools[id] && (ids || []).includes(id));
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

  /** 定時的這一輪，最後的一條龍不該關機的原因（真的要開之前才看，前面幾套可能跑很久）；手動按的照設定 */
  function stayOn(p) {
    if (!p.scheduled) return '';
    const d = new Date(now());
    const next = timersAfter(getSettings(), 'chain', d.getHours() * 60 + d.getMinutes(), { live: true, now: d });
    return stayText(next, p.late);
  }

  const skipText = (meText, m7aText) => `MaaEnd 清單裡啟用了「電腦操作：${meText}」，和三月七的「${m7aText}」只能留一個；要執行請先關掉其中一個`;
  const skipDone = (message, id = 'me') => {
    const done = { id, state: 'skip', ok: 0, fail: 0, notrun: 0, message };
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
    // 執行期間到點、還在排隊的依序定時：這一輪就算數，不要結束或按停止後又自己開一輪
    // 換日（凌晨 4 點）前開始的算昨天的，只蓋掉 4 點前到點的：今天的定時照跑，已經完成的工具它自己會略過
    onStart(state.stopping || gameDay(startedAt) === gameDay(now()) ? now() : new Date(now()).setHours(4, 0, 0, 0) - 1);
    const left = state.queue.map((id) => SHORT[id]);
    const parts = [...state.done.map(itemText), left.length && `${left.join('、')}沒有執行`, note].filter(Boolean);
    // 三月七沒有紀錄不一定是失敗（見 daily-result.cjs），其他兩套沒有紀錄就是有問題
    const bad = note || state.done.some((d) => d.state === 'fail' || d.state === 'error' || d.state === 'skip' || (d.state === 'norecord' && d.id !== 'm7a'));
    const skipOnly = bad && state.done.every((d) => d.state === 'ok' || d.state === 'skip' || (d.state === 'norecord' && d.id === 'm7a'));
    const title = note ? '自動每日停下來了' : state.stopping && left.length ? '自動每日已停止' : skipOnly ? '自動每日跑完，有的沒有執行' : bad ? '自動每日跑完，有項目失敗' : '自動每日都跑完了';
    // 有工具沒啟動或中途停下來：這種卡片上看不出來，要在總覽講；項目失敗各張卡片已經有寫
    const attention = Boolean(note || left.length || state.done.some((d) => d.state === 'error' || d.state === 'skip'));
    state = { ...state, at: now(), attention, running: false, bad: Boolean(bad), stopping: false, current: null, queue: [], summary: `${title}：${parts.join('；') || '沒有執行任何項目'}` };
    push();
    notify?.({ title, body: parts.join('；') || '沒有執行任何項目', level: bad ? 'error' : 'info' });
    saveLast({ at: state.at, attention, bad: Boolean(bad), summary: state.summary });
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
        let close = id === 'od' && power && (p.odClose || state.queue.length > 0);
        const stay = id === 'od' && power && !close ? stayOn(p) : '';
        if (stay) { close = true; notify?.({ title: `絕區零一條龍：這次跑完不${power}`, body: stay, gameId: 'ZZMI' }); }
        state.current = id;
        handing = id;
        push();
        let result;
        try {
          await tools[id].run('chain', close ? { after: 'close' } : {});
          handing = '';
          remember(left());
          // 監看的結束一定在之後的計時器裡，run 一回來就掛上不會漏掉；監看自己最多 4 小時、還可能自動重跑一次，這裡的保底要比那更久，只防監看壞掉時永久卡住
          const end = await new Promise((resolve) => {
            const awake = awakeClock();
            const guard = setInterval(() => { if (awake() >= GUARD_MS) { clearInterval(guard); waiter = null; resolve({ summary: null, reason: 'timeout' }); } }, GUARD_POLL_MS);
            guard.unref?.();
            waiter = { id, resolve: (v) => { clearInterval(guard); resolve(v); } };
          });
          waiter = null;
          result = outcome(end.summary, end.reason);
          if (end.reason === 'timeout') note = `${tools[id].label}超過時間上限還沒結束，可能還在操作遊戲，後面的不執行`;
        } catch (err) {
          result = { state: 'error', ok: 0, fail: 0, notrun: 0, message: String(err?.message || err) };
        }
        handing = '';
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

  /** @param missing 定時挑不進來的工具 [{ id, message }]：結束時的通知要講明 */
  async function start(ids, missing = [], { patient = false, scheduled = false, late = false } = {}) {
    if (state.running || starting) throw new Error('已經在依序執行自動每日');
    const p = plan(ids);
    if (!p.order.length) throw new Error('沒有可以執行的自動每日');
    if (scheduled) { p.scheduled = true; p.late = late || isLate(getSettings(), 'chain', new Date(now())); }
    starting = true;
    try {
      let busy = await busyTools();
      // 定時沒有人可以再按一次：查不到程序清單多半是電腦剛開機很忙，多試一會兒
      for (let i = 0; patient && busy.includes(UNKNOWN) && i < UNKNOWN_TRIES; i++) { await sleep(pollMs); busy = await busyTools(); }
      if (busy.includes(UNKNOWN)) throw new Error('查不到電腦上有哪些程式在執行，不確定有沒有別的工具在跑，先不開始；請再按一次');
      if (busy.length) throw new Error(`${busy.join('、')}還在跑或正在準備，同時執行會互搶滑鼠；等它結束或關掉後再按`);
      queue.hold(HOLDER);
    } finally {
      starting = false;
    }
    // 排隊中的依序定時看到這個就知道已經跑過了
    startedAt = now();
    onStart(startedAt);
    state = { ...idle(), running: true, queue: [...p.order], done: [...p.skipped, ...missing].map((s) => skipDone(s.message, s.id)) };
    remember([...p.order]);
    saveLast(null);
    stopped = new Promise((r) => { wake = r; });
    loop(p).catch((e) => console.warn('依序執行自動每日失敗：', e));
    return status();
  }

  const isReady = (id) => { try { return Boolean(tools[id]?.ready()); } catch { return false; } };
  /** 依使用者順序、有勾選的 id */
  const participating = (s = getSettings()) => orderOf(s).filter((id) => tools[id] && !skipOf(s).includes(id));

  /** 今天成功的那次是不是就是每日要跑的內容（有的只是跑了其中一項）；分不出來就照跑，工具自己會跳過做完的 */
  const covers = (id, result) => { try { return tools[id].covers ? Boolean(tools[id].covers(result)) : true; } catch { return false; } };

  /** 定時到了：今天已經全部成功的跳過，找不到的跳過並講明；全部都成功就安靜結束。late：排隊時電腦睡過，不算準時 */
  async function startScheduled({ late = false } = {}) {
    const ids = participating();
    if (!ids.length) throw new Error('沒有勾選任何一套自動每日');
    const todo = [];
    const missing = [];
    for (const id of ids) {
      if (!isReady(id)) { missing.push({ id, message: '找不到工具或還沒設定好' }); continue; }
      let result = null;
      try { result = tools[id].result?.(); } catch { /* 讀不到紀錄就當還沒跑 */ }
      if (!succeededToday(result, now()) || !covers(id, result)) todo.push(id);
    }
    if (todo.length) await start(todo, missing, { patient: true, scheduled: true, late });
    else if (missing.length) throw new Error(`${missing.map((m) => SHORT[m.id]).join('、')}沒有執行：${missing[0].message}`);
  }

  /** 工具分頁、總覽卡片用：這一套被依序定時接手時回傳 { time, position（0 = 這次排不進去）, next } */
  function takeover(id) {
    const s = getSettings();
    if (!takes(s, id)) return null;
    const ids = participating(s).filter((x) => x === id || isReady(x));
    return { time: timeOf(s), position: plan(ids).order.indexOf(id) + 1, next: nextOf(s, new Date(now())) };
  }

  /** 工具分頁的定時說明用：自己的定時開著、跑完會關機時回傳 { power, next（之後 3 小時內會被影響的定時） } */
  function powerNote(id) {
    const s = getSettings();
    const power = s[`${id}ScheduleEnabled`] && !takes(s, id) ? powerOf(id) : '';
    const t = od.parseTime(toolOptions(s)[id][`${id}ScheduleTime`]);
    return power && t ? { power, next: timersAfter(s, id, t.h * 60 + t.m) } : null;
  }

  /** 總覽「排序與定時」用 */
  function config() {
    const s = getSettings();
    const skip = skipOf(s);
    const list3 = orderOf(s).filter((id) => tools[id]).map((id) => ({ id, label: SHORT[id], ready: isReady(id), skip: skip.includes(id), power: powerOf(id) }));
    const p = plan(list3.filter((t) => t.ready && !t.skip).map((t) => t.id));
    return {
      tools: list3,
      run: p.order,
      skipped: p.skipped,
      odClose: p.odClose,
      // 三月七、MaaEnd 沒辦法只改一次：會影響別的定時、補跑也會關機，介面要講
      ...(s.chainScheduleEnabled && p.power && FIXED.has(p.power.id) && { powerNote: { power: p.power.text, next: timersAfter(s, 'chain', minutesOf(timeOf(s))), catchUp: Boolean(s.dailyCatchUp) } }),
      enabled: Boolean(s.chainScheduleEnabled),
      time: timeOf(s),
      next: nextOf(s, new Date(now())),
      openAtLogin: Boolean(s.openAtLogin),
    };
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

  /** 正在開遊戲、等視窗的工具（定時要等它，不能當沒事直接放棄這次） */
  const preparing = (except) => Object.values(tools).filter((t) => t.id !== except && t.preparing?.()).map((t) => t.label);

  return { start, startScheduled, stop, status, describe, config, takeover, powerNote, left, preparing, onRunEnd, active: () => state.running || starting };
}

function register(ipcMain, chain, { warm = () => {} } = {}) {
  ipcMain.handle('daily:chainPlan', (_e, ids) => chain.describe(Array.isArray(ids) ? ids.map(String) : []));
  ipcMain.handle('daily:chainStart', (_e, ids) => chain.start(Array.isArray(ids) ? ids.map(String) : []));
  ipcMain.handle('daily:chainStop', () => chain.stop());
  ipcMain.handle('daily:chainStatus', () => chain.status());
  ipcMain.handle('daily:chainConfig', async () => {
    await warm(); // 第一次讀任務檔比較久，先在背景讀好
    return chain.config();
  });
}

module.exports = { SHORT, createChain, register, ORDER, WAIT_BUSY_MS, SETTLE_MS, DEFAULTS, orderOf, skipOf, takes, timeOf, scheduleSettings, holdPast, isLate, timersAfter, stayText, succeededToday, gameDay };
