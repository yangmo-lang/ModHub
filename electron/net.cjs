// 共用網路工具：JSON 請求、帶進度的下載
const fs = require('node:fs');
const path = require('node:path');

const UA = 'ModHub/0.1 (+local mod manager)';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
  return /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|EPIPE|UND_ERR|socket hang up|network|TimeoutError|timed? ?out|逾時|terminated|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NETWORK|ERR_INTERNET_DISCONNECTED/i.test(text);
}

/** 暫時性錯誤自動重試：等 0.7 秒、1.4 秒…再試，最多 tries 次 */
async function withRetry(fn, { tries = 3, baseMs = 700, retryIf = isTransient, sleep = wait, onRetry } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try { return await fn(i); } catch (e) {
      lastErr = e;
      if (i === tries - 1 || !retryIf(e)) throw e;
      onRetry?.(e, i + 1);
      await sleep(baseMs * 2 ** i);
    }
  }
  throw lastErr;
}

/** 和 fetch 一樣，但遇到斷線或 HTTP 429/5xx 會自動重試（預設只重試 GET，POST 要明確 retryPost） */
async function retryFetch(url, init = {}, { tries = 3, retryPost = false, sleep, fetchImpl = (...a) => fetch(...a) } = {}) {
  const method = String(init.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !retryPost) return fetchImpl(url, init);
  return withRetry(async (i) => {
    const r = await fetchImpl(url, init);
    if ((r.status === 429 || r.status >= 500) && i < tries - 1) {
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return r;
  }, { tries, sleep });
}

async function fetchJson(url, { headers = {}, method = 'GET', body, retry } = {}) {
  const r = await retryFetch(url, { method, body, headers: { 'User-Agent': UA, Accept: 'application/json', ...headers } }, retry);
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).message || ''; } catch {}
    const err = new Error(`HTTP ${r.status}${msg ? `：${msg}` : ''}（${new URL(url).host}）`);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

/**
 * 下載檔案（先寫 .part，完成後改名），回傳最終路徑。
 * - 中途斷線會自動用 Range 從斷掉的地方接著下載（伺服器不支援就重頭來），最多 retries 次
 * - keepPartial：最後還是失敗或被中止時保留 .part，下次呼叫會從那裡續傳（線上下載的暫停／續傳用）
 */
async function download(url, dest, { onProgress, signal, headers = {}, retries = 3, keepPartial = false, sleep = wait, fetchImpl = (...a) => fetch(...a) } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let received = 0;
  let total = 0;
  for (let attempt = 0; ; attempt++) {
    const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    let out = null;
    try {
      const h = { 'User-Agent': UA, ...headers };
      if (have > 0) h.Range = `bytes=${have}-`;
      const r = await fetchImpl(url, { headers: h, redirect: 'follow', signal });
      if (r.status === 416 && have > 0) {
        // 已經下載完（伺服器說沒有更多內容）
        received = total = have;
        break;
      }
      if (!r.ok || !r.body) {
        const e = new Error(`下載失敗 HTTP ${r.status}`);
        e.status = r.status;
        throw e;
      }
      const len = Number(r.headers.get('content-length')) || 0;
      const resumed = r.status === 206 && have > 0;
      if (resumed) {
        const m = /\/(\d+)\s*$/.exec(r.headers.get('content-range') || '');
        total = m ? Number(m[1]) : have + len;
        received = have;
      } else {
        total = len;
        received = 0;
      }
      out = fs.createWriteStream(part, { flags: resumed ? 'a' : 'w' });
      let last = 0;
      for await (const chunk of r.body) {
        received += chunk.length;
        if (!out.write(chunk)) await new Promise((res) => out.once('drain', res));
        const now = Date.now();
        if (onProgress && now - last > 200) { last = now; onProgress({ received, total, resumed: resumed || undefined }); }
      }
      await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
      out = null;
      if (total && received < total) {
        const e = new Error('連線中斷，檔案沒有下載完整');
        e.code = 'ECONNRESET';
        throw e;
      }
      break;
    } catch (e) {
      if (out) await new Promise((res) => out.end(res));
      const canRetry = !signal?.aborted && attempt < retries && isTransient(e);
      if (canRetry) {
        onProgress?.({ received, total, retrying: attempt + 1 });
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (!keepPartial) fs.rmSync(part, { force: true });
      throw e;
    }
  }
  onProgress?.({ received, total: total || received });
  fs.renameSync(part, dest);
  return dest;
}

/** 從 Content-Disposition 或 URL 推檔名，並清掉不合法字元 */
function safeFileName(name, fallback = 'download.bin') {
  const n = String(name || '').split(/[\\/]/).pop().replace(/[<>:"|?*\x00-\x1f]/g, '_').trim();
  return n && n !== '.' && n !== '..' ? n.slice(0, 180) : fallback;
}

module.exports = { UA, fetchJson, retryFetch, withRetry, isTransient, download, safeFileName };
