// 展示櫃：用 UID 向 Enka.Network 查任何玩家公開展示的角色（不用登入）
// Enka 的規定：自訂 User-Agent、不大量查詢、回應的 ttl 秒數內不重查
const path = require('node:path');
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const { UA, retryFetch, fetchJson: netJson } = require('./net.cjs');
const { take } = require('./showcase.cjs');
const { createTables } = require('./showcase-tables.cjs');

const URLS = {
  GIMI: 'https://enka.network/api/uid/',
  SRMI: 'https://enka.network/api/hsr/uid/',
  ZZMI: 'https://enka.network/api/zzz/uid/',
  EFMI: 'https://enka.network/api/ef/uid/',
};
const MAX_RECENT = 6;
const MIN_TTL = 60;
const TIMEOUT_MS = 30000;
const CODEX_WAIT_MS = 8000;

const EMPTY_HINT = '請對方在遊戲裡把角色放上展示櫃並公開';
function errorText(status, code) {
  if (status === 400) return 'UID 格式不對，請確認遊戲和號碼有沒有選錯';
  if (status === 404 && code === 'profile_unavailable') return `有這個玩家，但遊戲沒有回傳資料；${EMPTY_HINT}，再查一次`;
  if (status === 404) return '查不到這個 UID，請確認遊戲和號碼';
  if (status === 424) return '遊戲維護中或剛改版，暫時查不到，請晚點再試';
  if (status === 429) return '查詢太頻繁，請稍等一下再試';
  if (status === 504) return '遊戲伺服器沒有回應，請晚點再試';
  if (status >= 500) return 'Enka.Network 暫時查不到資料，請晚點再試';
  return `展示櫃查詢失敗（HTTP ${status}）`;
}

function checkUid(uid) {
  const s = String(uid ?? '').trim();
  if (!/^\d{6,12}$/.test(s)) throw new Error('UID 是 6～12 位數字');
  return s;
}
function checkGame(gameId) {
  if (!Object.hasOwn(URLS, gameId)) throw new Error('這個遊戲沒有展示櫃查詢');
}

/**
 * ctx: { userData(), getCodex(gameId), lang()?, fetchImpl?, fetchJson?, now? }（後面幾個是給測試換掉的）
 */
function createShowcase(ctx) {
  const now = ctx.now || Date.now;
  // 專武對照、對照表：重試次數少、逾時短，不讓查詢一直等
  const tableJson = ctx.fetchJson || ((url) => netJson(url, { retry: { tries: 2, timeoutMs: 20000 } }));
  const sigJson = ctx.fetchJson || ((url) => netJson(url, { retry: { tries: 1, timeoutMs: 5000 } }));
  const tables = createTables({ userData: ctx.userData, fetchJson: tableJson, now });
  const running = new Map();
  // Enka 的原始回應留到 ttl 結束：對照表下載失敗、換語言或移除紀錄後再查，都不用再問一次
  const raws = new Map(); // key → { json, fetchedAt, nextAt }
  const dropped = new Set(); // 查詢途中被移除的，查完不要再存回去
  const file = () => path.join(ctx.userData(), 'showcase.json');
  const entries = (all, gameId) => (Array.isArray(all?.[gameId]) ? all[gameId].filter((x) => x?.uid) : []);
  const readSoft = () => readJson(file(), () => ({}), { validate: isObject, soft: true });
  const update = (gameId, fn) => {
    // 要寫回去的：暫時讀不到就丟錯，不能拿空的蓋掉
    const all = readJson(file(), () => ({}), { validate: isObject });
    all[gameId] = fn(entries(all, gameId));
    writeJson(file(), all);
  };

  async function request(gameId, uid) {
    let r;
    let body;
    try {
      r = await retryFetch(`${URLS[gameId]}${uid}/`, { headers: { 'User-Agent': UA, Accept: 'application/json' } },
        { tries: 1, timeoutMs: TIMEOUT_MS, ...(ctx.fetchImpl && { fetchImpl: ctx.fetchImpl }) });
      body = await r.text();
    } catch (e) {
      if (e.timeout || e.name === 'TimeoutError') throw new Error('Enka.Network 太久沒有回應，請晚點再試');
      throw new Error(`連不上 Enka.Network，請檢查網路後再試（${e.cause?.code || e.message}）`);
    }
    let json = null;
    try { json = JSON.parse(body); } catch {}
    if (!r.ok) throw new Error(errorText(r.status, json?.code));
    if (!isObject(json)) throw new Error('Enka.Network 回傳的不是資料，請晚點再試');
    return json;
  }

  async function codexOf(gameId) {
    if (!ctx.getCodex) return null;
    let timer;
    const late = new Promise((r) => { timer = setTimeout(r, CODEX_WAIT_MS, null); });
    try { return await Promise.race([Promise.resolve().then(() => ctx.getCodex(gameId)).catch(() => null), late]); } finally { clearTimeout(timer); }
  }

  const langOf = () => String((ctx.lang || require('./i18n/main.cjs').lang)()).toLowerCase();
  async function rawOf(gameId, uid) {
    for (const [k, v] of raws) if (now() >= v.nextAt) raws.delete(k);
    const key = `${gameId}:${uid}`;
    if (!raws.has(key)) {
      const json = await request(gameId, uid);
      const fetchedAt = now();
      raws.set(key, { json, fetchedAt, nextAt: fetchedAt + Math.max(MIN_TTL, Number(json.ttl) || 0) * 1000 });
    }
    return raws.get(key);
  }

  async function fetchShowcase(gameId, uid) {
    dropped.delete(`${gameId}:${uid}`);
    const { json, fetchedAt, nextAt } = await rawOf(gameId, uid);
    const lang = langOf();
    let [table, codex] = await Promise.all([tables.load(gameId), codexOf(gameId)]);
    const extras = { lang, codex };
    let data = take[gameId](json, table, extras);
    if (data.missing.length) {
      table = await tables.load(gameId, { missing: true });
      data = take[gameId](json, table, extras);
    }
    if (gameId === 'SRMI') {
      const fives = data.characters.filter((c) => c.rarity === 5).map((c) => c.id);
      if (fives.length) {
        const sigFile = path.join(ctx.userData(), 'record-signatures.json');
        const hsrSig = await require('./signature.cjs').hsrSignatures(fives, { file: sigFile, fetchJson: sigJson }).catch(() => ({}));
        data = take[gameId](json, table, { ...extras, hsrSig });
      }
    }
    const { missing, ...shown } = data;
    const result = { gameId, uid, lang, ...shown, fetchedAt, nextAt };
    if (dropped.delete(`${gameId}:${uid}`)) return result;
    try { update(gameId, (l) => [result, ...l.filter((x) => x.uid !== uid)].slice(0, MAX_RECENT)); } catch (e) { console.warn('展示櫃結果沒有存到：', e); }
    return result;
  }

  async function query(gameId, uid) {
    checkGame(gameId);
    const id = checkUid(uid);
    const key = `${gameId}:${id}`;
    if (running.has(key)) return running.get(key);
    const cached = entries(readSoft(), gameId).find((x) => x.uid === id);
    if (cached && cached.lang === langOf() && now() < cached.nextAt) return cached;
    const p = fetchShowcase(gameId, id).finally(() => running.delete(key));
    running.set(key, p);
    return p;
  }

  const recent = (gameId) => {
    checkGame(gameId);
    return entries(readSoft(), gameId).map(({ uid, name, fetchedAt }) => ({ uid, name, fetchedAt }))
      .sort((a, b) => b.fetchedAt - a.fetchedAt).slice(0, MAX_RECENT);
  };
  const forget = (gameId, uid) => {
    checkGame(gameId);
    const id = String(uid ?? '').trim();
    if (running.has(`${gameId}:${id}`)) dropped.add(`${gameId}:${id}`);
    update(gameId, (l) => l.filter((x) => x.uid !== id));
    return recent(gameId);
  };

  return { query, recent, forget };
}

function register(ipcMain, ctx) {
  const s = createShowcase(ctx);
  ipcMain.handle('showcase:query', (_e, gameId, uid) => s.query(gameId, uid));
  ipcMain.handle('showcase:recent', (_e, gameId) => s.recent(gameId));
  ipcMain.handle('showcase:forget', (_e, gameId, uid) => s.forget(gameId, uid));
}

module.exports = { register, createShowcase, errorText };
