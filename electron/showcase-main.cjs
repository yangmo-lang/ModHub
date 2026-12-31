// 展示櫃：用 UID 向 Enka.Network 查任何玩家公開展示的角色（不用登入）
// Enka 的規定：自訂 User-Agent、不大量查詢、回應的 ttl 秒數內不重查
const path = require('node:path');
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const { UA, retryFetch, fetchJson: netJson } = require('./net.cjs');
const { take } = require('./showcase.cjs');
const charArt = require('./char-art.cjs');
const { createTables } = require('./showcase-tables.cjs');

const URLS = {
  GIMI: 'https://enka.network/api/uid/',
  SRMI: 'https://enka.network/api/hsr/uid/',
  ZZMI: 'https://enka.network/api/zzz/uid/',
  EFMI: 'https://enka.network/api/ef/uid/',
};
const MAX_RECENT = 6;
const MAX_KEPT = 30; // 每個遊戲保存的玩家
const MAX_KEPT_CHARS = 120; // 保存的玩家換下展示櫃的角色也留著
const RECENT = 'showcase.json';
const KEPT = 'showcase-saved.json';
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

/** 保存過的玩家再查一次：已經換下的角色接在後面 */
function merge(old, next) {
  const ids = new Set(next.characters.map((c) => c.id));
  const gone = (old.characters || []).filter((c) => !ids.has(c.id)).map((c) => ({ ...c, seenAt: c.seenAt ?? old.fetchedAt }));
  return { ...next, characters: [...next.characters, ...gone].slice(0, MAX_KEPT_CHARS) };
}

/**
 * ctx: { userData(), getCodex(gameId), ownUid(gameId)?, lang()?, fetchImpl?, fetchJson?, now? }（lang 之後是給測試換掉的）
 */
function createShowcase(ctx) {
  const now = ctx.now || Date.now;
  // 專武對照、對照表：重試次數少、逾時短，不讓查詢一直等
  const tableJson = ctx.fetchJson || ((url) => netJson(url, { retry: { tries: 2, timeoutMs: 20000 } }));
  const sigJson = ctx.fetchJson || ((url) => netJson(url, { retry: { tries: 1, timeoutMs: 5000 } }));
  const tables = createTables({ userData: ctx.userData, fetchJson: tableJson, now });
  const running = new Map();
  /** 給畫面的樣子（不寫回檔案）：自訂角色圖；1.1.8 存的沒有 seenAt，當成那次查詢看到的 */
  const view = (r, kept) => ({ ...r, kept, characters: charArt.apply(ctx.userData(), r.gameId, (r.characters || []).map((c) => ({ ...c, seenAt: c.seenAt ?? r.fetchedAt }))) });
  // Enka 的原始回應留到 ttl 結束：對照表下載失敗、換語言或移除紀錄後再查，都不用再問一次
  const raws = new Map(); // key → { json, fetchedAt, nextAt }
  const dropped = new Set(); // 查詢途中被移除的，查完不要再存回去
  const file = (name) => path.join(ctx.userData(), name);
  const entries = (all, gameId) => (Array.isArray(all?.[gameId]) ? all[gameId].filter((x) => x?.uid) : []);
  const readSoft = (name) => readJson(file(name), () => ({}), { validate: isObject, soft: true });
  // 要寫回去的：暫時讀不到就丟錯，不能拿空的蓋掉
  const read = (name) => readJson(file(name), () => ({}), { validate: isObject });
  const write = (name, all, gameId, list) => writeJson(file(name), { ...all, [gameId]: list }, { backup: name === KEPT });
  /** 先找保存的，再找最近查過的 */
  const lookup = (gameId, uid) => {
    for (const name of [KEPT, RECENT]) {
      const entry = entries(readSoft(name), gameId).find((x) => x.uid === uid);
      if (entry) return { entry, kept: name === KEPT };
    }
    return null;
  };
  const isOwn = (gameId, uid) => {
    try { return String(ctx.ownUid?.(gameId) || '') === uid; } catch { return false; }
  };

  /** 存查到的結果，回傳給畫面的樣子。兩個檔案都讀得到才寫，一位玩家只放在其中一個 */
  function store(gameId, result) {
    const { uid } = result;
    const keptAll = read(KEPT);
    const kept = entries(keptAll, gameId);
    const old = kept.find((x) => x.uid === uid);
    if (old) {
      const next = merge(old, result);
      write(KEPT, keptAll, gameId, [next, ...kept.filter((x) => x.uid !== uid)]);
      return view(next, true);
    }
    const recentAll = read(RECENT);
    const list = entries(recentAll, gameId);
    // 自己的 UID 第一次查就保存
    if (kept.length < MAX_KEPT && isOwn(gameId, uid)) {
      const seen = list.find((x) => x.uid === uid);
      // 1.1.8 查過的沒有 seenAt，也算第一次；有的話是使用者自己取消保存的
      if (!seen || (seen.characters || []).every((c) => c.seenAt == null)) {
        write(KEPT, keptAll, gameId, [result, ...kept]);
        if (seen) write(RECENT, recentAll, gameId, list.filter((x) => x.uid !== uid));
        return view(result, true);
      }
    }
    write(RECENT, recentAll, gameId, [result, ...list.filter((x) => x.uid !== uid)].slice(0, MAX_RECENT));
    return view(result, false);
  }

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
      if (raws.size >= 20) raws.delete(raws.keys().next().value);
      raws.set(key, { json, fetchedAt, nextAt: fetchedAt + Math.max(MIN_TTL, Number(json.ttl) || 0) * 1000 });
    }
    return raws.get(key);
  }

  async function fetchShowcase(gameId, uid) {
    dropped.delete(`${gameId}:${uid}`);
    // 並行啟動對照表與圖鑑載入，和 Enka 查詢重疊 I/O，同時不遮蔽 Enka 本身的錯誤
    const metaP = Promise.all([tables.load(gameId), codexOf(gameId)]).then((v) => ({ ok: true, v }), (err) => ({ ok: false, err }));
    const { json, fetchedAt, nextAt } = await rawOf(gameId, uid);
    const lang = langOf();
    const meta = await metaP;
    if (!meta.ok) throw meta.err;
    let [table, codex] = meta.v;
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
    const characters = shown.characters.map((c) => ({ ...c, seenAt: fetchedAt }));
    const result = { gameId, uid, lang, ...shown, characters, fetchedAt, nextAt };
    if (dropped.delete(`${gameId}:${uid}`)) return view(result, false);
    try { return store(gameId, result); } catch (e) { console.warn('展示櫃結果沒有存到：', e); }
    return view(result, !!lookup(gameId, uid)?.kept);
  }

  async function query(gameId, uid) {
    checkGame(gameId);
    const id = checkUid(uid);
    const key = `${gameId}:${id}`;
    if (running.has(key)) { dropped.delete(key); return running.get(key); } // 移除後又查同一位：這次要存
    const hit = lookup(gameId, id);
    if (hit && hit.entry.lang === langOf() && now() < hit.entry.nextAt) return view(hit.entry, hit.kept);
    const p = fetchShowcase(gameId, id).finally(() => running.delete(key));
    running.set(key, p);
    return p;
  }

  const saved = (gameId, uid) => {
    checkGame(gameId);
    const hit = lookup(gameId, String(uid ?? '').trim());
    return hit ? view(hit.entry, hit.kept) : null;
  };
  /** 保存的排前面 */
  const recent = (gameId) => {
    checkGame(gameId);
    const sorted = (list) => [...list].sort((a, b) => b.fetchedAt - a.fetchedAt);
    const row = (kept) => ({ uid, name, fetchedAt }) => ({ uid, name, fetchedAt, kept });
    const kept = sorted(entries(readSoft(KEPT), gameId));
    const ids = new Set(kept.map((x) => x.uid));
    const rest = sorted(entries(readSoft(RECENT), gameId).filter((x) => !ids.has(x.uid))).slice(0, MAX_RECENT);
    return [...kept.map(row(true)), ...rest.map(row(false))];
  };
  const keep = (gameId, uid, on) => {
    checkGame(gameId);
    const id = String(uid ?? '').trim();
    const keptAll = read(KEPT);
    const recentAll = read(RECENT);
    const kept = entries(keptAll, gameId);
    const list = entries(recentAll, gameId);
    const rest = (l) => l.filter((x) => x.uid !== id);
    // 先寫目的地再從原本的地方拿掉：中途失敗最多兩邊都有，不會兩邊都沒有
    if (on) {
      if (!kept.some((x) => x.uid === id)) {
        const hit = list.find((x) => x.uid === id);
        if (!hit) throw new Error('找不到這位玩家的資料，請重新查詢');
        if (kept.length >= MAX_KEPT) throw new Error(`最多保存 ${MAX_KEPT} 位，先移除不需要的`);
        write(KEPT, keptAll, gameId, [hit, ...kept]);
      }
      if (list.some((x) => x.uid === id)) write(RECENT, recentAll, gameId, rest(list));
    } else {
      const hit = kept.find((x) => x.uid === id);
      if (hit) {
        write(RECENT, recentAll, gameId, [hit, ...rest(list)].slice(0, MAX_RECENT));
        write(KEPT, keptAll, gameId, rest(kept));
      }
    }
    return recent(gameId);
  };
  const forget = (gameId, uid) => {
    checkGame(gameId);
    const id = String(uid ?? '').trim();
    if (running.has(`${gameId}:${id}`)) dropped.add(`${gameId}:${id}`);
    const files = [KEPT, RECENT].map((name) => [name, read(name)]); // 兩個都讀得到才動
    for (const [name, all] of files) {
      const list = entries(all, gameId);
      if (list.some((x) => x.uid === id)) write(name, all, gameId, list.filter((x) => x.uid !== id));
    }
    return recent(gameId);
  };

  const trimMemory = () => {
    tables.clearMemory();
    for (const [k, v] of raws) if (now() >= v.nextAt) raws.delete(k);
  };

  return { query, saved, recent, keep, forget, trimMemory };
}

function register(ipcMain, ctx) {
  const s = createShowcase(ctx);
  ipcMain.handle('showcase:query', (_e, gameId, uid) => s.query(gameId, uid));
  ipcMain.handle('showcase:saved', (_e, gameId, uid) => s.saved(gameId, uid));
  ipcMain.handle('showcase:recent', (_e, gameId) => s.recent(gameId));
  ipcMain.handle('showcase:keep', (_e, gameId, uid, on) => s.keep(gameId, uid, on === true));
  ipcMain.handle('showcase:forget', (_e, gameId, uid) => s.forget(gameId, uid));
  return s;
}

module.exports = { register, createShowcase, errorText, merge };
