// 共用網路工具：JSON 請求、帶進度的下載
const fs = require('node:fs');
const path = require('node:path');

const UA = 'ModHub/0.1 (+local mod manager)';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** 可被 AbortSignal 中止的等待，避免取消下載或請求時卡在退避計時 */
function waitAbortable(ms, signal) {
  if (!signal) return wait(ms);
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(t); reject(signal.reason); };
    const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function retryAfterMs(r, cap = 15000) {
  const v = r?.headers?.get?.('retry-after');
  if (!v) return 0;
  const sec = Number(v);
  if (Number.isFinite(sec) && sec > 0) return Math.min(sec * 1000, cap);
  const at = Date.parse(v);
  if (Number.isFinite(at)) {
    const diff = at - Date.now();
    if (diff > 0) return Math.min(diff, cap);
  }
  return 0;
}

/**
 * 暫時性的網路錯誤（值得自動重試）：斷線、逾時、DNS 暫時失敗、HTTP 408/429/5xx。
 * 使用者取消（AbortError）、4xx、API 回的錯誤碼都不算。
 */
function isTransient(e) {
  if (!e) return false;
  if (e.name === 'AbortError' && !e.timeout) return false;
  const status = e.status ?? (/^HTTP (\d{3})/.exec(String(e.message || ''))?.[1] | 0);
  if (status) return status === 408 || status === 429 || status >= 500;
  const text = `${e.message || ''} ${e.code || ''} ${e.cause?.code || ''} ${e.cause?.message || ''}`;
  return /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|EPIPE|UND_ERR|socket hang up|network|TimeoutError|timed? ?out|逾時|terminated|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NETWORK|ERR_INTERNET_DISCONNECTED|ENOTFOUND|ERR_NAME_NOT_RESOLVED|ERR_ADDRESS_UNREACHABLE/i.test(text);
}

/** 暫時性錯誤自動重試：等 0.7 秒、1.4 秒…再試（優先遵循 Retry-After），最多 tries 次 */
async function withRetry(fn, { tries = 3, baseMs = 700, retryIf = isTransient, sleep = wait, signal, onRetry } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try { return await fn(i); } catch (e) {
      lastErr = e;
      if (i === tries - 1 || !retryIf(e) || signal?.aborted) throw e;
      onRetry?.(e, i + 1);
      const ms = e.retryAfterMs > 0 ? e.retryAfterMs : baseMs * 2 ** i;
      await (sleep === wait && signal ? waitAbortable(ms, signal) : sleep(ms));
    }
  }
  throw lastErr;
}

/** 預設逾時：伺服器一直不回應時，不讓畫面轉圈好幾分鐘（Node 的 fetch 預設要 300 秒才放棄） */
const DEFAULT_TIMEOUT_MS = 30000;

/** 有人在畫面前等的讀取（清單）：10 秒沒回應就放棄、不再重試逾時；馬上失敗的連線錯誤照常重試 */
const INTERACTIVE = { timeoutMs: 10000, retryTimeouts: false };

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return String(url); } };
function timeoutError(url, ms) {
  const e = new Error(`連線逾時（${hostOf(url)} 超過 ${Math.round(ms / 1000)} 秒沒有回應）`);
  e.code = 'ETIMEDOUT';
  e.timeout = true;
  return e;
}

/**
 * fetch 加上逾時（從送出到讀完內容都算在內）。使用者自己的 signal 取消時照常丟 AbortError；
 * 逾時則丟「連線逾時（主機 超過 N 秒沒有回應）」，isTransient 會把它當成可以重試的錯誤
 */
async function fetchWithTimeout(url, init = {}, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = (...a) => fetch(...a) } = {}) {
  if (!timeoutMs) return fetchImpl(url, init);
  const t = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, t]) : t;
  try {
    return await fetchImpl(url, { ...init, signal });
  } catch (e) {
    if (t.aborted && !init.signal?.aborted) throw timeoutError(url, timeoutMs);
    throw e;
  }
}

/** 讀回應內容時也可能逾時（body 還沒傳完）：轉成同樣的逾時訊息 */
async function readBody(url, r, how, timeoutMs = DEFAULT_TIMEOUT_MS) {
  try { return await r[how](); } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw timeoutError(url, timeoutMs);
    // 拿到網頁而不是 JSON：原文是「Unexpected token '<'」，看不懂。保留 name，呼叫端可以另外處理
    if (e?.name === 'SyntaxError') throw Object.assign(new Error(`${hostOf(url)} 回傳的不是資料（可能在維護或要求人機驗證），請稍後再試`), { name: 'SyntaxError', cause: e });
    throw e;
  }
}

/**
 * 和 fetch 一樣，但遇到斷線、逾時或 HTTP 429/5xx 會自動重試（預設只重試 GET，POST 要明確 retryPost）。
 * 每次嘗試各自有 timeoutMs 的逾時（預設 30 秒，0 = 不限）；retryTimeouts = false：逾時就不再試
 */
async function retryFetch(url, init = {}, { tries = 3, retryPost = false, retryTimeouts = true, sleep, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = (...a) => fetch(...a) } = {}) {
  const method = String(init.method || 'GET').toUpperCase();
  const once = () => fetchWithTimeout(url, init, { timeoutMs, fetchImpl });
  if (method !== 'GET' && method !== 'HEAD' && !retryPost) return once();
  return withRetry(async (i) => {
    const r = await once();
    if ((r.status === 429 || r.status >= 500) && i < tries - 1) {
      r.body?.cancel?.().catch?.(() => {});
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status;
      const ra = retryAfterMs(r);
      if (ra) e.retryAfterMs = ra;
      throw e;
    }
    return r;
  }, { tries, sleep, signal: init.signal, retryIf: (e) => isTransient(e) && (retryTimeouts || !e.timeout) });
}

async function fetchJson(url, { headers = {}, method = 'GET', body, retry } = {}) {
  const r = await retryFetch(url, { method, body, headers: { 'User-Agent': UA, Accept: 'application/json', ...headers } }, retry);
  const timeoutMs = retry?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).message || ''; } catch {}
    const err = new Error(`HTTP ${r.status}${msg ? `：${msg}` : ''}（${new URL(url).host}）`);
    err.status = r.status;
    throw err;
  }
  return readBody(url, r, 'json', timeoutMs);
}

/** GET 一個網址拿文字或 JSON（會重試、有逾時）；HTTP 錯誤丟 `HTTP 狀態碼（主機）` */
async function getText(url, { headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS, as = 'text', fetchImpl } = {}) {
  const r = await retryFetch(url, { headers: { 'User-Agent': UA, ...headers } }, { timeoutMs, fetchImpl });
  if (!r.ok) {
    const e = new Error(`HTTP ${r.status}（${hostOf(url)}）`);
    e.status = r.status;
    throw e;
  }
  return readBody(url, r, as, timeoutMs);
}

/** 等回應標頭最多 DEFAULT_TIMEOUT_MS；拿到之後就不再計時（內容讓呼叫端慢慢讀） */
async function fetchHeaders(url, init, fetchImpl) {
  const tc = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; tc.abort(); }, DEFAULT_TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, tc.signal]) : tc.signal;
  try {
    return await fetchImpl(url, { ...init, signal });
  } catch (e) {
    if (timedOut) throw timeoutError(url, DEFAULT_TIMEOUT_MS);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 下載檔案（先寫 .part，完成後改名），回傳最終路徑。
 * - 中途斷線會自動用 Range 從斷掉的地方接著下載（伺服器不支援就重頭來），最多 retries 次
 * - keepPartial：最後還是失敗或被中止時保留 .part，下次呼叫會從那裡續傳（線上下載的暫停／續傳用）
 * - idleMs：連線沒斷、但這麼久都沒收到任何資料就當成斷線（不然畫面停在某個百分比好幾分鐘，看起來像當掉）
 */
async function download(url, dest, { onProgress, signal, headers = {}, retries = 3, keepPartial = false, idleMs = DEFAULT_TIMEOUT_MS * 2, sleep = wait, fetchImpl = (...a) => fetch(...a) } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let received = 0;
  let total = 0;
  let best = fs.existsSync(part) ? fs.statSync(part).size : 0; // 目前下載到最遠的位置
  for (let attempt = 0; ; attempt++) {
    const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    const stall = new AbortController();
    let stalled = false;
    let idle = null;
    const arm = () => { clearTimeout(idle); if (idleMs) idle = setTimeout(() => { stalled = true; stall.abort(); }, idleMs); };
    let out = null;
    let tooBig = false;
    let writeError = null; // 磁碟滿、被防毒鎖住時寫入串流會發 error；沒有接住主程序會出錯、下載永遠卡住
    try {
      const h = { 'User-Agent': UA, ...headers };
      if (have > 0) h.Range = `bytes=${have}-`;
      // 只限制「多久沒拿到回應標頭」：大檔案下載本身可能要好幾分鐘
      const r = await fetchHeaders(url, { headers: h, redirect: 'follow', signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal }, fetchImpl);
      if (r.status === 416 && have > 0) {
        // 確認伺服器檔案總大小真的等於已下載大小，才算完成；否則刪掉殘檔重頭下載
        const m = /bytes\s+\*\/(\d+)/i.exec(r.headers.get('content-range') || '');
        if (m && Number(m[1]) === have) {
          received = total = have;
          break;
        }
        r.body?.cancel?.().catch?.(() => {});
        fs.rmSync(part, { force: true });
        throw Object.assign(new Error('續傳範圍失效，重新下載'), { code: 'ECONNRESET' });
      }
      if (!r.ok || !r.body) {
        const e = new Error(`下載失敗 HTTP ${r.status}`);
        e.status = r.status;
        throw e;
      }
      const len = Number(r.headers.get('content-length')) || 0;
      const range = r.headers.get('content-range') || '';
      // 有的伺服器回 206 卻從頭送：接在後面會壞檔、而且越抓越大
      const from = /bytes\s+(\d+)-/i.exec(range)?.[1];
      if (r.status === 206 && have > 0 && from != null && Number(from) !== have && Number(from) !== 0) {
        r.body.cancel?.().catch?.(() => {});
        fs.rmSync(part, { force: true });
        throw Object.assign(new Error('伺服器續傳的位置不對，重新下載'), { code: 'ECONNRESET' });
      }
      const resumed = r.status === 206 && have > 0 && Number(from ?? have) === have;
      if (resumed) {
        const m = /\/(\d+)\s*$/.exec(range);
        total = m ? Number(m[1]) : have + len;
        received = have;
      } else {
        total = len;
        received = 0;
      }
      out = fs.createWriteStream(part, { flags: resumed ? 'a' : 'w' });
      out.on('error', (e) => { writeError = e; });
      let last = 0;
      arm();
      for await (const chunk of r.body) {
        clearTimeout(idle); // 寫磁碟的時間不算
        received += chunk.length;
        if (writeError) throw writeError;
        if (total && received > total && !r.headers.get('content-encoding')) {
          tooBig = true;
          throw new Error('伺服器送來的資料比檔案還大，下載停止；請稍後再試');
        }
        if (!out.write(chunk)) {
          await new Promise((res) => {
            const done = () => { out.off('drain', done); out.off('error', done); res(); };
            out.on('drain', done);
            out.on('error', done);
          });
        }
        const now = Date.now();
        if (onProgress && now - last > 200) { last = now; onProgress({ received, total, resumed: resumed || undefined }); }
        arm();
      }
      clearTimeout(idle);
      await new Promise((res, rej) => out.end((e) => (e || writeError ? rej(writeError || e) : res())));
      out = null;
      if (total && received < total) {
        const e = new Error('連線中斷，檔案沒有下載完整');
        e.code = 'ECONNRESET';
        throw e;
      }
      break;
    } catch (err) {
      clearTimeout(idle);
      const e = writeError || (stalled && !signal?.aborted ? timeoutError(url, idleMs) : err);
      if (out && !out.destroyed) {
        if (writeError) {
          out.destroy();
          await new Promise((res) => (out.closed ? res() : out.once('close', res)));
        } else {
          await new Promise((res) => out.end(res));
        }
      }
      // 大檔案在不穩的網路上會斷很多次：只要這次有往前推進，重試次數就重新算
      if (received > best + 1024 * 1024) attempt = 0;
      best = Math.max(best, received);
      const canRetry = !signal?.aborted && attempt < retries && isTransient(e);
      if (canRetry) {
        onProgress?.({ received, total, retrying: attempt + 1 });
        await (sleep === wait && signal ? waitAbortable(1000 * 2 ** attempt, signal) : sleep(1000 * 2 ** attempt));
        continue;
      }
      if (!keepPartial || tooBig) fs.rmSync(part, { force: true });
      throw e;
    }
  }
  onProgress?.({ received, total: total || received });
  // Windows 下大檔剛寫完可能被防毒掃描暫鎖（EPERM/EBUSY），短重試改名避免下載功虧一簣
  for (let i = 0; ; i++) {
    try { fs.renameSync(part, dest); break; } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e?.code)) throw e;
      await wait(150 * (i + 1));
    }
  }
  return dest;
}

/** 從 Content-Disposition 或 URL 推檔名，並清掉不合法字元 */
function safeFileName(name, fallback = 'download.bin') {
  const n = String(name || '').split(/[\\/]/).pop().replace(/[<>:"|?*\x00-\x1f]/g, '_').trim();
  return n && n !== '.' && n !== '..' ? n.slice(0, 180) : fallback;
}

module.exports = { UA, DEFAULT_TIMEOUT_MS, INTERACTIVE, fetchJson, getText, retryFetch, fetchWithTimeout, withRetry, isTransient, download, safeFileName };
