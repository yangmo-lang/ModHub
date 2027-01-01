// 終末地藍圖跨服轉換（服務：AKEBluePrint https://blueprint.akedata.wiki/）
//
// 國服、亞服、歐美服的藍圖碼不通用。AKEBluePrint 用自己在各服的遊戲帳號讀取來源藍圖、
// 在目標服重新分享，產生新的藍圖碼。ModHub 只呼叫它公開的 API（網頁本身用的同一組），
// 不內建、不複製它的程式；畫面上標示服務來源與原網頁連結。
// 本機只記錄「這台電腦送出的任務」id，方便之後再查（服務端的任務清單是所有人共用的）。
const path = require('node:path');
const { readJson, writeJson } = require('./json-store.cjs');
const { UA, fetchWithTimeout } = require('./net.cjs');
const { toTw } = require('./characters.cjs');

const PAGE_URL = 'https://blueprint.akedata.wiki/';
const API_BASE = 'https://blueprint-api.akedata.wiki';
const REGIONS = { cn: '國服', asia: '亞服', eu: '歐美服' };
const MAX_HISTORY = 50;

/** 各服的藍圖碼開頭：國服 EF01，亞服／歐美服 EFO01 */
const codePrefix = (region) => (region === 'cn' ? 'EF01' : 'EFO01');

/** 依藍圖碼開頭猜來源伺服器：EF01 → 國服；EFO01 分不出亞服或歐美服，回傳 null */
function guessSource(code) {
  const c = String(code || '').trim();
  if (/^EF01/.test(c)) return 'cn';
  return null;
}

/** 送出前檢查（與網頁相同的規則）；有問題回傳錯誤訊息，沒問題回傳 '' */
function validate({ source, target, code } = {}) {
  if (!REGIONS[source] || !REGIONS[target]) return '請選擇來源與目標伺服器。';
  if (source === target) return '來源與目標要選不同的伺服器。';
  const c = String(code || '').trim();
  const prefix = codePrefix(source);
  if (!/^[A-Za-z0-9]{1,64}$/.test(c) || c === prefix) return '藍圖碼格式不對：只能有英文字母與數字。';
  if (!c.startsWith(prefix)) {
    return `${REGIONS[source]}的藍圖碼應該以 ${prefix} 開頭。${c.startsWith('EFO01') ? '這個碼看起來是亞服或歐美服的。' : c.startsWith('EF01') ? '這個碼看起來是國服的。' : ''}`;
  }
  return '';
}

// 簡轉繁後再換成台灣用語（服務訊息常見的詞）
const TW_WORDS = [[/服務器/g, '伺服器'], [/區服/g, '伺服器'], [/賬號/g, '帳號'], [/分享碼/g, '藍圖碼']];
const tw = (s) => (s == null ? s : TW_WORDS.reduce((t, [re, w]) => t.replace(re, w), toTw(s)));

/** 服務回傳的任務 → 前端用的形狀（訊息轉繁體，藍圖碼不動） */
function toJob(j) {
  if (!j || typeof j !== 'object') return null;
  return {
    id: String(j.id || ''),
    source: j.source,
    target: j.target,
    inputCode: j.input_code || '',
    status: j.status || 'queued',
    progress: tw(j.progress || ''),
    outputCode: j.output_code || '',
    error: j.error ? tw(j.error) : '',
    errorCode: j.error_code || '',
    name: tw(j.blueprint_name || ''),
    hasPreview: !!j.has_preview,
    createdAt: (Number(j.created_at) || 0) * 1000,
    updatedAt: (Number(j.updated_at) || 0) * 1000,
  };
}

const isDone = (job) => job.status !== 'queued' && job.status !== 'running';

/** 預覽藍圖 → 摘要（名稱、說明、大小、設施數量） */
function toPreview(bp) {
  if (!bp || typeof bp !== 'object') return null;
  return {
    name: tw(bp.name || ''),
    desc: tw(bp.desc || ''),
    width: Number(bp.bp_size?.x_len) || 0,
    depth: Number(bp.bp_size?.z_len) || 0,
    nodes: Array.isArray(bp.nodes) ? bp.nodes.length : 0,
  };
}

/** API 呼叫；fetchFn 可換成假的方便測試 */
function makeClient(fetchFn = (u, init) => fetchWithTimeout(u, init)) { // 預設 30 秒逾時，服務沒回應時不要一直轉
  const call = async (p, { method = 'GET', data } = {}) => {
    const headers = { Accept: 'application/json', 'User-Agent': UA };
    if (data) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetchFn(API_BASE + p, { method, headers, body: data ? JSON.stringify(data) : undefined });
    } catch {
      throw new Error('連不上轉換服務，請稍後再試。');
    }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = r.status === 429 ? '送出太頻繁，請稍後再試。' : tw(body.error) || `轉換服務暫時無法處理（HTTP ${r.status}）`;
      const err = new Error(body.error_code && !/^HTTP_/.test(body.error_code) ? `${msg}（${body.error_code}）` : msg);
      err.status = r.status;
      throw err;
    }
    return body;
  };
  const id = (x) => {
    const s = String(x || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(s)) throw new Error('任務 ID 格式不對');
    return encodeURIComponent(s);
  };
  return {
    status: async () => {
      const { accounts } = await call('/v1/accounts/status');
      return Object.fromEntries(Object.entries(accounts || {}).map(([k, v]) => [k, { total: v.total | 0, available: v.available | 0, frozen: v.frozen | 0 }]));
    },
    submit: async (req) => toJob(await call('/v1/conversions', { method: 'POST', data: req })),
    job: async (jobId) => toJob(await call(`/v1/conversions/${id(jobId)}`)),
    jobPreview: async (jobId) => toPreview((await call(`/v1/conversions/${id(jobId)}/preview`)).blueprint),
    startPreview: async (req) => String((await call('/v1/previews', { method: 'POST', data: req })).id || ''),
    preview: async (previewId) => {
      const j = await call(`/v1/previews/${id(previewId)}`);
      if (j.status === 'preview_ready') return { status: 'ready', blueprint: toPreview(j.blueprint) };
      if (j.status === 'preview_failed') return { status: 'failed', error: tw(j.error || '讀取來源藍圖失敗') + (j.error_code ? `（${j.error_code}）` : '') };
      return { status: 'loading', progress: tw(j.progress || '') };
    },
    recent: async () => {
      const { codes } = await call('/v1/conversions/recent');
      return (codes || []).map((c) => ({ target: c.target, code: c.code, name: tw(c.blueprint_name || ''), at: (Number(c.generated_at) || 0) * 1000 }));
    },
  };
}

/** 本機紀錄：新的放前面、同 id 覆蓋、最多 MAX_HISTORY 筆 */
function mergeHistory(list, job) {
  if (!job?.id) return list;
  const prev = list.find((x) => x.id === job.id);
  return [{ ...prev, ...job }, ...list.filter((x) => x.id !== job.id)].slice(0, MAX_HISTORY);
}

function register(ipcMain, ctx) {
  const client = makeClient();
  const file = () => path.join(ctx.userData(), 'blueprints', 'conversions.json');
  const load = () => readJson(file(), () => [], { validate: Array.isArray });
  const save = (list) => writeJson(file(), list, { backup: true });
  // 移除時可能剛好有一次查進度還沒回來，回來後不能又把它寫回紀錄
  const forgotten = new Set();
  const remember = (job) => { if (job?.id && !forgotten.has(job.id)) save(mergeHistory(load(), job)); return job; };
  const checked = (req) => {
    const r = { source: req?.source, target: req?.target, code: String(req?.code || '').trim() };
    const err = validate(r);
    if (err) throw new Error(err);
    return r;
  };

  ipcMain.handle('bpconv:status', () => client.status());
  ipcMain.handle('bpconv:recent', () => client.recent());
  ipcMain.handle('bpconv:history', () => load());
  ipcMain.handle('bpconv:submit', async (_e, req) => {
    try { return remember(await client.submit(checked(req))); } catch (e) {
      // 排隊轉換要分得出「送太快」好等一下再試；錯誤的狀態碼過不了 IPC，改用回傳值
      if (req?.queued && e.status === 429) return { tooFast: true };
      throw e;
    }
  });
  // 排隊轉換傳 { id, queued: true }：要分得出「服務端已經沒有這個任務」好重新送出，狀態碼過不了 IPC，改用回傳值
  ipcMain.handle('bpconv:job', async (_e, arg) => {
    const { id, queued } = arg && typeof arg === 'object' ? arg : { id: arg };
    try { return remember(await client.job(id)); } catch (e) {
      if (e.status === 404) {
        save(load().filter((x) => x.id !== id)); // 服務端已經沒有這筆
        if (queued) return { gone: true };
      }
      throw e;
    }
  });
  ipcMain.handle('bpconv:jobPreview', (_e, id) => client.jobPreview(id));
  ipcMain.handle('bpconv:startPreview', (_e, req) => client.startPreview(checked(req)));
  ipcMain.handle('bpconv:preview', (_e, id) => client.preview(id));
  ipcMain.handle('bpconv:forget', (_e, id) => { forgotten.add(id); save(load().filter((x) => x.id !== id)); return true; });
}

module.exports = { register, makeClient, validate, guessSource, codePrefix, toJob, toPreview, mergeHistory, isDone, PAGE_URL, API_BASE, REGIONS };
