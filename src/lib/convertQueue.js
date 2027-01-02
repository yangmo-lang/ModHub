// 跨服轉換的排隊：放在模組裡，切到別的分頁也照樣跑；不存檔
// 轉換服務是作者自付費用的免費服務：一次只送一個、做完停一下再送下一個、每按一次最多 BATCH 個
import { errText } from './errText.js';
import { replaceCode } from './importList.js';

export const BATCH = 10;
const POLL_MS = 3000;
const PAUSE_MS = 2000;
const TOO_FAST_MS = 60000;
const TOO_FAST_RETRIES = 3;
const MAX_POLL_ERRORS = 5;
const MAX_JOB_MS = 15 * 60000;

const prefixOk = (source, code) => code.startsWith(source === 'cn' ? 'EF01' : 'EFO01');
const isDone = (j) => j.status !== 'queued' && j.status !== 'running';
/** 這一輪可以處理的：還沒做的，和失敗了但可以再試的 */
export const pending = (items) => items.filter((x) => x.status === 'waiting' || (x.status === 'failed' && x.retry));

export function createQueue({ api = () => window.modhub, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), now = Date.now } = {}) {
  let state = { route: { source: 'cn', target: 'asia' }, items: [], running: false, message: '' };
  const listeners = new Set();
  let stopping = false;
  let wake = null; // 停止時叫醒正在等的那一段
  // 主視窗收到系統匣太久會被釋放（main.cjs），轉換還在跑時要先留著
  const set = (patch) => { state = { ...state, ...patch }; if (typeof window !== 'undefined') window.__modhubBusy = state.running; for (const fn of listeners) fn(); };
  const patchItem = (code, patch) => set({ items: state.items.map((x) => (x.code === code ? { ...x, ...patch } : x)) });
  const item = (code) => state.items.find((x) => x.code === code);
  /** 可以被「停止」打斷的等待；回傳 false = 被打斷了 */
  const rest = async (ms) => {
    if (stopping) return false;
    await Promise.race([wait(ms), new Promise((ok) => { wake = ok; })]);
    wake = null;
    return !stopping;
  };

  const fail = (code, error, retry = false) => patchItem(code, { status: 'failed', error, progress: '', retry });

  /** 送出一個；回傳 { job } 或 { halt: 要停下整輪的原因 } 或 { error } */
  async function submit(code) {
    for (let tries = 0; ; tries++) {
      let r;
      try { r = await api().bpConvSubmit({ ...state.route, code, queued: true }); } catch (e) { return { error: errText(e) }; }
      if (!r?.tooFast) return { job: r };
      if (tries >= TOO_FAST_RETRIES) return { halt: '轉換服務一直回應送出太頻繁，先停下來；請過一陣子再按「繼續轉換」' };
      patchItem(code, { progress: '送出太頻繁，1 分鐘後再試' });
      if (!(await rest(TOO_FAST_MS))) return { halt: '' };
    }
  }

  /** 追到做完；回傳要停下整輪的原因（沒有就是空字串） */
  async function follow(code, first) {
    let job = first;
    const from = now();
    let errors = 0;
    for (;;) {
      if (isDone(job)) break;
      if (now() - from >= MAX_JOB_MS) {
        const why = '還在審查，稍後可以在紀錄裡按「更新」查看';
        fail(code, why);
        return why;
      }
      await wait(POLL_MS);
      try {
        const next = await api().bpConvJob({ id: first.id, queued: true });
        if (next?.gone) {
          // 服務端已經沒有這個任務（重啟、清掉了）：再查也不會有，忘掉編號，下次重新送出
          patchItem(code, { jobId: '' });
          fail(code, '轉換服務上已經沒有這個任務；按「繼續轉換」會重新送出', true);
          return '';
        }
        job = next;
        errors = 0;
        patchItem(code, { progress: job.progress || '' });
      } catch (e) {
        errors += 1;
        // 任務已經送出：之後再試只接著查，不重新送
        if (errors >= MAX_POLL_ERRORS) { fail(code, errText(e), true); return ''; }
      }
    }
    if (job.status === 'succeeded' && job.outputCode) {
      const name = job.name || '';
      replaceCode(code, job.outputCode, item(code)?.label || name);
      patchItem(code, { status: 'succeeded', output: job.outputCode, name, error: '', progress: '', retry: false });
    } else fail(code, job.error || '轉換失敗');
    return '';
  }

  async function run() {
    if (state.running) return;
    const batch = pending(state.items).slice(0, BATCH).map((x) => x.code);
    if (!batch.length) return;
    stopping = false;
    set({ running: true, message: '' });
    let halt = '';
    let submitErrors = 0;
    try {
      for (let i = 0; i < batch.length && !stopping && !halt; i++) {
        const code = batch[i];
        if (!item(code)) continue;
        if (i > 0 && !(await rest(PAUSE_MS))) break;
        const cur = item(code);
        if (!cur) continue;
        const { jobId } = cur;
        patchItem(code, { status: 'running', error: '', progress: '' });
        let job;
        if (jobId) job = { id: jobId, status: 'running' };
        else {
          const r = await submit(code);
          if (r.halt !== undefined) { patchItem(code, { status: 'waiting', progress: '' }); halt = r.halt; break; }
          if (r.error) {
            fail(code, r.error, true);
            submitErrors += 1;
            if (submitErrors >= 2) halt = '連續兩次送不出去，轉換服務可能暫時無法使用；先停下來';
            continue;
          }
          job = r.job;
          patchItem(code, { jobId: job.id, progress: job.progress || '' });
        }
        submitErrors = 0;
        halt = await follow(code, job);
      }
    } finally {
      const left = pending(state.items).length;
      set({ running: false, message: halt || (stopping ? '已停止' : left ? `這一輪做完了，還有 ${left} 個：再按一次「繼續轉換」` : '排隊轉換做完了') });
    }
  }

  return {
    get: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    load(items, route) {
      if (state.running) return false;
      set({ route: { ...route }, message: '', items: items.map((x) => ({ code: x.code, label: x.label || '', status: 'waiting', output: '', name: '', error: '', progress: '', jobId: '', retry: false })) });
      return true;
    },
    /** 接在還沒轉的後面；換了伺服器的話原本的排不進去。回傳 { dropped } 或 false（正在跑） */
    add(items, route) {
      if (state.running) return false;
      const same = state.route.source === route.source && state.route.target === route.target;
      const left = pending(state.items).filter((x) => !items.some((y) => y.code === x.code));
      this.load(items, route);
      if (same && left.length) set({ items: [...left, ...state.items] }); // 送出過、只是還沒查到結果的保留編號，不重送
      return { dropped: same ? 0 : left.length };
    },
    /** 頁面上改了伺服器：還沒有轉出任何一個時才跟著改（轉出來的不能標錯伺服器） */
    setRoute(route) {
      const { items, running } = state;
      if (running || !items.length || route.source === route.target) return;
      if (items.some((x) => x.status === 'succeeded') || !items.every((x) => prefixOk(route.source, x.code))) return;
      if (route.source === state.route.source && route.target === state.route.target) return;
      set({ route: { ...route }, message: '', items: items.map((x) => ({ ...x, status: 'waiting', error: '', progress: '', jobId: '', retry: false })) });
    },
    run,
    stop() {
      if (!state.running) return;
      stopping = true;
      set({ message: '停止中：目前這個轉換完就停，不再送下一個' });
      wake?.();
    },
    clear() { if (!state.running) set({ items: [], message: '' }); },
    remove(code) { if (item(code) && item(code).status !== 'running') set({ items: state.items.filter((x) => x.code !== code) }); },
  };
}

export const convertQueue = createQueue();
