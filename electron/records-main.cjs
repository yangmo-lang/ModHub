// 戰績分頁的 IPC：查詢（星鐵、絕區零走 HoYoLAB，終末地走 SKPORT／森空島）並把最後一次結果存在本機
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson, writeJsonQuiet, isObject } = require('./json-store.cjs');
const records = require('./records.cjs');
const { retryFetch } = require('./net.cjs');
const history = require('./records-history.cjs');
const miyoushe = require('./gacha/miyoushe.cjs');
const charArt = require('./char-art.cjs');
const { toTw, toCn, normalizeName } = require('./characters.cjs');
const { byRarityLevel } = require('./records/shared.cjs');

const HOYO_BIZ = { SRMI: 'hkrpg_global', ZZMI: 'nap_global', GIMI: 'hk4e_global' };
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
const TIMEOUT_MS = 30000;
const CODEX_WAIT_MS = 8000;

/** SKPORT 用一般 fetch（不需要瀏覽器 cookie，憑證都在 header） */
async function httpJson(url, { once = false, ...init } = {}) {
  // 斷線、逾時、伺服器忙（5xx）自動重試；SKPORT 的 POST 大多只是換憑證，重送也安全；once（例如簽到）就不重送
  const r = await retryFetch(url, { ...init, headers: { 'User-Agent': BROWSER_UA, ...(init.headers || {}) } }, {
    retryPost: !once,
    fetchImpl: (u, i) => fetch(u, { ...i, signal: AbortSignal.timeout(TIMEOUT_MS) }), // 每次重試各自計時
  });
  const text = await r.text();
  try { return JSON.parse(text); } catch { throw new Error(`${new URL(url).hostname} 回應不是 JSON（HTTP ${r.status}）`); }
}

/** 國服資料是簡體：換成繁體顯示（暱稱、伺服器、網址不動） */
function toTwDeep(v, key = '') {
  if (typeof v === 'string') return /^(uid|id|key|begin|end|server|icon|art|image)$/i.test(key) || /^https?:/.test(v) ? v : toTw(v);
  if (Array.isArray(v)) return v.map((x) => toTwDeep(x, key));
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'role' || k === 'roles' ? x : toTwDeep(x, k)]));
}

/** 查到一半斷線時，底層丟的是「TypeError: fetch failed」「net::ERR_…」：換成看得懂的話 */
function networkText(e) {
  return !e.timeout && !e.message.startsWith('連不上') && /fetch failed|net::ERR_|ECONNRESET|ENOTFOUND|EAI_AGAIN/.test(`${e.message} ${e.cause?.message || ''}`)
    ? new Error(`連不上伺服器，請檢查網路後再試（${e.message}）`) : e;
}

/** 分清楚「沒登入」和「連不上」：離線時不要叫使用者重新登入 */
async function throwIfOffline(login, providers, label) {
  for (const p of providers) {
    const s = p ? await login.status?.(p, { fresh: true }) : null; // 剛讀失敗，不能拿快取的結果
    if (s?.error) throw new Error(s.rejected ? s.error : `連不上${label}，請檢查網路後再試（${s.error}）`);
  }
}

const EF_PROVIDERS = ['gryphline', 'hypergryph']; // 終末地：國際服、國服
/**
 * 終末地：兩服都可能登入，找出要查的角色在哪一服
 * @param p { login, uid（指定的角色，沒指定就用上次看的）, prev（上次的戰績） }
 * @returns { provider, session, uid, roles（兩服合在一起） }；都沒登入回傳 null。指定的那一服連不上就丟錯，不拿另一服頂替
 */
async function openEndfield({ login, uid, prev, onProgress, http = httpJson }) {
  const want = String(uid || prev?.role?.uid || '');
  const list = await Promise.all(EF_PROVIDERS.map(async (provider) => {
    const accountToken = await login.hgAccountToken(provider);
    if (!accountToken) return null;
    try { return { provider, session: await records.skSession({ provider, accountToken, http, onProgress }) }; } catch (error) { return { provider, error }; }
  }));
  const got = list.filter((x) => x?.session);
  let warning = '';
  const hit = want && got.find((x) => x.session.roles.some((r) => r.roleId === want));
  if (want && !hit) {
    const home = prev?.roles?.find((r) => String(r.uid) === want)?.provider || (String(prev?.role?.uid) === want ? prev?.provider : '');
    if (home) {
      const failed = list.find((x) => x?.provider === home && x.error);
      if (failed?.error.rejected && got.length) warning = `${home === 'hypergryph' ? '國服' : '國際服'}的登入已失效，這次查的是另一服的角色；要看原本的請重新登入`;
      else if (failed) throw failed.error;
      if (!list.some((x) => x?.provider === home)) {
        await throwIfOffline(login, [home], '鷹角通行證');
        // 剛才讀不到、現在又讀得到：網路剛好恢復
        if ((await login.status?.(home))?.loggedIn) throw new Error('剛才連不上鷹角通行證，請再試一次');
      }
    }
  }
  const pick = hit || got[0];
  if (!pick) {
    const failed = list.find((x) => x?.error);
    if (failed) throw failed.error;
    await throwIfOffline(login, EF_PROVIDERS, '鷹角通行證');
    return null;
  }
  return { ...pick, warning, uid: hit ? want : '', roles: got.flatMap((x) => x.session.roles.map((r) => ({ uid: r.roleId, name: r.name, server: r.server, provider: x.provider }))) };
}

const BAD_NAME = /[\\/:*?"<>|]/g; // 檔名不能用的字
const MAX_TEAMS = 20;
const TEAM_SIZE = 4;
/** 照字元切，不能把表情符號切一半（產圖時網址編碼會丟錯） */
const cutText = (s) => Array.from(String(s ?? '').toWellFormed().trim()).slice(0, 20).join('');
/** 畫面傳來的配隊（成員是角色 id）→ 角色物件；查不到的成員略過、整隊都沒有的不畫 */
function resolveTeams(characters, teams) {
  const byId = new Map(characters.map((c) => [String(c.id || c.name), c]));
  return (teams || []).map((x) => {
    const b = x?.buddy;
    const icon = /^https:\/\//i.test(b?.icon || '') ? String(b.icon) : '';
    return {
      name: cutText(x?.name),
      members: (Array.isArray(x?.members) ? x.members : []).map((id) => byId.get(String(id))).filter(Boolean).slice(0, TEAM_SIZE),
      buddy: b && (b.name || icon) ? { name: cutText(b.name), icon } : null,
    };
  }).filter((x) => x.members.length).slice(0, MAX_TEAMS);
}

const consOf = (c) => Number(/\d+/.exec(c.rank || '')?.[0]) || 0;
/** 裝備沒讀到的角色：等級、命座用新的（只會變高），武器、套裝、立繪沿用上次的 */
function withGear(old, c) {
  const out = { ...old };
  for (const [k, v] of Object.entries(c)) if (v && !['level', 'rank', 'badge', 'weapon', 'sets'].includes(k)) out[k] = v;
  out.level = Math.max(Number(old.level) || 0, Number(c.level) || 0);
  if (consOf(c) > consOf(old)) {
    out.rank = c.rank;
    out.badge = [consOf(c), ...String(old.badge || '').split('+').slice(1)].join('+');
  }
  return out;
}

const idOf = (c) => String(c.id || c.name);
const CHALLENGE_ORDER = ['moc', 'pf', 'as', 'peak', 'shiyu', 'assault', 'abyss', 'theater', 'stygian'];
/** 沒讀到的那幾種挑戰用上次的；期間換過期的話，上次的「本期」就是現在的「上期」 */
function keepChallenges(prev, next, lost) {
  const now = [...(next.challenges || [])];
  const at = (list, key, period) => list.find((c) => c.key === key && c.period === period);
  let kept = false;
  for (const id of lost) {
    const [key, when] = id.split(':');
    const period = when === 'last' ? '上期' : '本期';
    const cur = at(now, key, '本期');
    const last = at(prev.challenges || [], key, '本期');
    const old = period === '上期' && cur?.begin && last?.begin && last.begin !== cur.begin ? last : at(prev.challenges || [], key, period);
    if (!old || at(now, key, period) || now.some((c) => c.key === key && c.begin && c.begin === old.begin)) continue;
    now.push({ ...old, period });
    kept = true;
  }
  if (!kept) return false;
  const rank = (c) => CHALLENGE_ORDER.indexOf(c.key) * 2 + (c.period === '上期' ? 1 : 0);
  next.challenges = now.sort((a, b) => rank(a) - rank(b));
  return true;
}

/** 某一部分讀取失敗（例如角色清單要求驗證）時，沿用上次同一個角色的資料，不要用空白或不完整的蓋掉 */
function keepPrevious(prev, next) {
  const { partial } = next;
  delete next.partial;
  const same = prev?.role?.uid && prev.role.uid === next.role?.uid;
  // 角色清單不完整、也沒有完整的舊資料可補：不能拿來判斷「未擁有」
  if (partial?.roster && !(same && prev.characters?.length && !prev.rosterPartial)) next.rosterPartial = true;
  if (!(next.warnings?.length || partial) || !same) return;
  const note = (label) => { next.warnings = [...(next.warnings || []), `${label}沿用上次查到的資料`]; };
  if (partial && prev.characters?.length) {
    const old = new Map(prev.characters.map((c) => [idOf(c), c]));
    const unread = new Set(partial.unread.map(String));
    const list = next.characters.map((c) => (old.has(idOf(c)) && (partial.roster || unread.has(idOf(c))) ? withGear(old.get(idOf(c)), c) : c));
    if (partial.roster) {
      const have = new Set(list.map(idOf));
      list.push(...prev.characters.filter((c) => !have.has(idOf(c))));
      note('角色清單');
    }
    next.characters = list.sort(byRarityLevel);
  }
  if (partial?.lost.length && next.challenges?.length && keepChallenges(prev, next, partial.lost)) note('挑戰紀錄');
  for (const [key, label] of [['characters', '角色清單'], ['challenges', '挑戰紀錄']]) {
    if (next[key]?.length || !prev[key]?.length) continue;
    next[key] = prev[key];
    note(label);
  }
}

/** 套裝這次沒讀到的角色沿用上次的（同一個帳號才行） */
function keepSets(prev, next) {
  if (!prev?.role?.uid || prev.role.uid !== next.role?.uid) return;
  const old = new Map((prev.characters || []).filter((c) => c.sets).map((c) => [String(c.id || c.name), c.sets]));
  for (const c of next.characters || []) if (!c.sets && old.has(String(c.id || c.name))) c.sets = old.get(String(c.id || c.name));
}

const recordsFile = (userData) => path.join(userData, 'records.json');
const readRecords = (userData) => readJson(recordsFile(userData), () => ({}), { validate: isObject, soft: true }); // 只給顯示用，要寫回去的不能用這個
/** 使用者自己在這個遊戲的 UID（展示櫃自動保存用） */
const ownUid = (userData, gameId) => String(readRecords(userData)[gameId]?.role?.uid || '');

/** 戰績的角色和展示櫃的角色是不是同一位：比 id；終末地兩邊的 id 不同，比名字 */
function sameCharacter(gameId, mine, shown) {
  if (gameId !== 'EFMI') return String(mine.id) === String(shown.id);
  const key = (s) => toCn(normalizeName(s));
  return !!mine.name && (shown.names?.length ? shown.names : [shown.name]).some((n) => key(n || '') === key(mine.name));
}

/** 用自己展示櫃的資料補上戰績沒有的套裝，有詳細裝備的標 hasRelics。只在讀出來時補，不寫回 records.json */
function linkShowcase(gameId, data, stored) {
  if (!data?.characters || !stored?.characters?.length) return data;
  return {
    ...data,
    characters: data.characters.map((c) => {
      const hit = stored.characters.find((x) => sameCharacter(gameId, c, x));
      if (!hit) return c;
      return { ...c, ...(!c.sets && hit.sets && { sets: hit.sets }), ...(hit.relics?.length && { hasRelics: true }) };
    }),
  };
}

function register(ipcMain, ctx) {
  // ctx: { userData(), emit(channel, payload), getCodex(gameId)?, getShowcase(gameId, uid)? }
  const file = () => recordsFile(ctx.userData());
  const readAll = () => readRecords(ctx.userData());
  /** 展示櫃存下來的資料（不連網） */
  const showcaseOf = (gameId, uid) => {
    try { return (uid && ctx.getShowcase?.(gameId, String(uid))) || null; } catch { return null; }
  };
  /** 給畫面和產圖的戰績：補上展示櫃的資料和自訂角色圖（都不寫回 records.json） */
  const linked = (gameId, data) => {
    const d = linkShowcase(gameId, data, showcaseOf(gameId, data?.role?.uid));
    return d?.characters ? { ...d, characters: charArt.apply(ctx.userData(), gameId, d.characters) } : d;
  };
  // 封面的完整立繪、原神的立繪都來自圖鑑；讀不到或太慢就用原本的圖，不擋著產圖
  async function withArt(gameId, chars) {
    if (!ctx.getCodex || gameId === 'EFMI') return chars; // 終末地戰績附的就是完整立繪
    let timer;
    const late = new Promise((r) => { timer = setTimeout(r, CODEX_WAIT_MS); });
    const codex = await Promise.race([Promise.resolve().then(() => ctx.getCodex(gameId)).catch(() => null), late]);
    clearTimeout(timer);
    return require('./records-banner.cjs').withCodexArt(chars, codex);
  }
  /** 存這個遊戲的結果；檔案被占用就不存：拿空的存回去會把其他遊戲的戰績洗掉。查到的結果照樣給畫面 */
  const saveResult = (gameId, result) => {
    try {
      const all = readJson(file(), () => ({}), { validate: isObject });
      keepPrevious(all[gameId], result);
      keepSets(all[gameId], result);
      all[gameId] = result;
      writeJson(file(), all);
    } catch (e) {
      console.warn('戰績沒有存到：', e);
      result.warnings = [...(result.warnings || []), `這次的結果沒有存到，關掉 ModHub 後要重新查詢（${e.message}）`];
    }
  };
  const running = new Map();
  const histFile = () => path.join(ctx.userData(), 'records-history.json');
  const readHist = () => readJson(histFile(), () => ({}), { validate: isObject });
  const readHistSoft = () => readJson(histFile(), () => ({}), { validate: isObject, soft: true });
  const saveHist = (gameId, result) => {
    const uid = String(result?.role?.uid || '');
    if (!uid || !result.challenges?.length) return null;
    // 歷史暫時讀不到就先不存：蓋掉的話，官方已經查不到的舊期數就沒了
    let prev;
    try { prev = readHist(); } catch (e) { console.warn('戰績歷史沒有存到：', e); return null; }
    const next = history.merge(prev, gameId, uid, result.challenges, result.fetchedAt);
    writeJsonQuiet(histFile(), next, { backup: true });
    return next;
  };

  async function refresh(gameId, opts = {}) {
    if (!records.RECORD_GAMES.includes(gameId)) throw new Error('這個遊戲沒有戰績查詢');
    const login = require('./gacha/login.cjs');
    const onProgress = (stage) => ctx.emit('records:progress', { gameId, stage });
    let result;
    if (HOYO_BIZ[gameId]) {
      const biz = HOYO_BIZ[gameId];
      const roles = await login.hoyoRoles(biz);
      if (!roles) await throwIfOffline(login, login.hoyoProvidersFor?.(biz) || [login.hoyoProviderFor?.(biz)], '官方伺服器');
      if (!roles) throw new Error('還沒登入官方帳號：請先按上方「登入」（國際服 HoYoLAB 或國服米游社）');
      if (!roles.length) throw new Error('這個官方帳號沒有綁定遊戲角色');
      const wanted = roles.find((r) => opts.uid && r.uid === String(opts.uid));
      // 指定的角色所在的伺服器剛好連不上：不能改查另一服的角色，還把上次的結果蓋掉
      if (opts.uid && !wanted && roles.offline?.length) throw new Error('連不上官方伺服器，請檢查網路後再試');
      const role = wanted || roles[0];
      const fetchJson = (url, init) => login.hoyoFetchJson(url, init, role.cn ? role : biz);
      const fetcher = { SRMI: records.fetchHsr, ZZMI: records.fetchZzz, GIMI: records.fetchGi }[gameId];
      // 星鐵的專武對照：向 nanoka 查一次後存在 record-signatures.json
      // nanoka 只是用來對照名稱，連不上時不能讓查好的戰績一直等
      const nanoka = (url) => require('./net.cjs').fetchJson(url, { retry: { tries: 2, timeoutMs: 8000 } });
      const sigFile = path.join(ctx.userData(), 'record-signatures.json');
      const signatures = (ids) => require('./signature.cjs').hsrSignatures(ids, { file: sigFile, fetchJson: nanoka });
      // 星鐵遺器的套裝名稱：同樣向 nanoka 查，存在 relic-sets.json
      const relicFile = path.join(ctx.userData(), 'relic-sets.json');
      const relicSets = (ids) => require('./relic-sets.cjs').relicSets(ids, { file: relicFile, fetchJson: nanoka });
      result = await miyoushe.asCn(role, () => fetcher({ role, fetchJson, onProgress, signatures, relicSets }));
      if (role.cn) result = toTwDeep({ ...result, warnings: (result.warnings || []).map(miyoushe.text), cn: true });
      result.roles = roles.map((r) => ({ uid: r.uid, name: r.name, server: r.server }));
    } else {
      const ef = await openEndfield({ login, uid: opts.uid, prev: readAll()[gameId], onProgress });
      if (!ef) throw new Error('還沒登入鷹角通行證：請先按上方「登入」');
      result = await records.fetchEndfield({ session: ef.session, onProgress, roleId: ef.uid });
      result.provider = ef.provider;
      result.roles = ef.roles;
      if (ef.warning) result.warnings = [...(result.warnings || []), ef.warning];
    }
    result.fetchedAt = Date.now();
    saveHist(gameId, result); // 先存：只有這次真的查到的才算新的一筆，沿用上次的不算
    saveResult(gameId, result);
    return linked(gameId, result);
  }

  ipcMain.handle('records:get', (_e, gameId) => linked(gameId, readAll()[gameId] || null));
  // 挑戰紀錄歷史（以前查過的每一期）；第一次打開時把現有的最後一次結果也補進去
  ipcMain.handle('records:history', (_e, gameId, uid) => {
    const last = readAll()[gameId];
    const id = String(uid || last?.role?.uid || '');
    if (!id) return [];
    let hist = readHistSoft();
    if (last && String(last.role?.uid) === id && !hist[gameId]?.[id]) {
      const merged = saveHist(gameId, last);
      if (merged) hist = merged;
    }
    return history.list(hist, gameId, id);
  });
  // 角色匯出成橫幅圖：先產生預覽（PNG 留在記憶體），再由使用者決定存檔或複製
  // ids 是畫面上目前顯示的角色（有搜尋時只匯出搜尋結果），沒給就全部；opts.group 依稀有度分段
  // opts.teams 有給就改畫配隊圖：[{ name, members: [角色 id], buddy: { name, icon } | null }]
  // opts.build 有給就改畫展示櫃裡一位角色的配裝圖：{ uid, id }（任何查過的玩家，不用有戰績）
  let lastBanner = null; // { png, name, title, seq }；預覽關掉就放掉
  let bannerSeq = 0; // 關掉預覽再開一張時，較慢的舊圖不能蓋掉新的，不然會存到別張
  let activeBannerWin = null; // 連續切選項時立刻取消前一個還在載圖的離屏視窗，避免同時跑多個 Chromium 視窗
  const cancelActiveBanner = () => {
    if (activeBannerWin && !activeBannerWin.isDestroyed?.()) activeBannerWin.destroy();
    activeBannerWin = null;
  };
  /** 配裝圖：資料來自展示櫃 */
  async function buildPage(gameId, opts) {
    const { uid, id } = opts.build;
    const stored = showcaseOf(gameId, uid);
    const mine = readAll()[gameId]?.characters || [];
    let c = stored?.characters?.find((x) => String(x.id) === String(id));
    if (!c && gameId === 'EFMI') { // 從戰績點過來的是戰績的 id
      const own = mine.find((x) => String(x.id || x.name) === String(id));
      if (own) c = stored?.characters?.find((x) => sameCharacter(gameId, own, x));
    }
    if (!c) throw new Error('找不到這位角色的資料，請重新查詢');
    if (gameId === 'EFMI' && !c.image) {
      const own = mine.find((x) => x.image && sameCharacter(gameId, x, c));
      if (own) c = { ...c, image: own.image };
    }
    const [shown] = charArt.embed(ctx.userData(), gameId, await withArt(gameId, [c]));
    const html = require('./records-banner.cjs').buildHtml(gameId, shown, { name: stored.name, uid: String(uid), showName: opts.showName, showUid: opts.showUid, title: cutText(opts.title) });
    return { html, count: 1, file: `${c.name}-配裝`.replace(BAD_NAME, '_'), title: '儲存配裝圖' };
  }
  /** 角色圖、配隊圖：資料來自戰績 */
  async function recordsPage(gameId, ids, opts) {
    const data = linked(gameId, readAll()[gameId]);
    if (!data?.characters?.length) throw new Error('還沒有角色資料，請先查詢戰績');
    const teamed = Array.isArray(opts.teams) && opts.teams.length > 0;
    const pick = !teamed && Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
    const chars = pick ? data.characters.filter((c) => pick.has(String(c.id || c.name))) : data.characters;
    const shown = charArt.embed(ctx.userData(), gameId, await withArt(gameId, chars));
    const teams = teamed ? resolveTeams(shown, opts.teams) : null;
    if (teams && !teams.length) throw new Error('這些配隊裡沒有這個帳號的角色');
    const view = teams ? { showName: opts.showName, showUid: opts.showUid, title: cutText(opts.title), teams } : { ...opts, title: cutText(opts.title), teams: undefined };
    const who = opts.showName !== false && data.role?.name ? data.role.name : gameId;
    return {
      html: require('./records-banner.cjs').bannerHtml(data, shown, view),
      count: teams ? new Set(teams.flatMap((x) => x.members)).size : chars.length,
      file: `${who}${teams ? '-配隊' : ''}`.replace(BAD_NAME, '_'), title: teams ? '儲存配隊圖' : '儲存角色圖', ...(teams && { teams: teams.length }),
    };
  }
  ipcMain.handle('records:renderBanner', async (e, gameId, ids, opts = {}) => {
    const seq = ++bannerSeq;
    cancelActiveBanner();
    const page = opts.build ? await buildPage(gameId, opts) : await recordsPage(gameId, ids, opts);
    if (seq !== bannerSeq) return null;
    const { BrowserWindow } = require('electron');
    const banner = require('./records-banner.cjs');
    const { pngSize } = require('./png-stream.cjs');
    // 主視窗關了就不用產了；隱藏的產圖視窗留著會讓程式關不掉
    let hidden = null;
    const stop = () => { if (hidden && !hidden.isDestroyed()) hidden.destroy(); };
    e?.sender?.once?.('destroyed', stop);
    let out;
    try {
      out = await banner.renderBanner(page.html, { BrowserWindow, onWindow: (w) => { hidden = w; activeBannerWin = w; } });
    } catch (err) {
      if (seq !== bannerSeq) return null;
      throw err;
    } finally {
      e?.sender?.off?.('destroyed', stop);
      if (activeBannerWin === hidden) activeBannerWin = null;
    }
    const { png, missing } = out;
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    if (seq === bannerSeq) lastBanner = { png, name: `${page.file}-${stamp}.png`, title: page.title, seq };
    const size = pngSize(png);
    // 圖走 modimg 協定給畫面，不轉成 base64 傳過去
    return { url: `modimg://banner/?v=${seq}`, width: size.width, height: size.height, count: page.count, missing, ...(page.teams && { teams: page.teams }) };
  });
  ipcMain.handle('records:releaseBanner', () => {
    bannerSeq++; // 還在產的圖也不用留
    cancelActiveBanner();
    lastBanner = null;
    return true;
  });
  ipcMain.handle('records:saveBanner', async (e) => {
    const shot = lastBanner; // 選位置的時候預覽可能關掉了
    if (!shot) throw new Error('請先產生角色圖');
    const { BrowserWindow, dialog, nativeImage } = require('electron');
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      title: shot.title, defaultPath: shot.name, filters: [{ name: 'PNG 圖片（最清楚）', extensions: ['png'] }, { name: 'JPG 圖片（檔案小，適合傳送）', extensions: ['jpg', 'jpeg'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, /\.jpe?g$/i.test(r.filePath) ? nativeImage.createFromBuffer(shot.png).toJPEG(90) : shot.png);
    return r.filePath;
  });
  ipcMain.handle('records:copyBanner', async () => {
    if (!lastBanner) throw new Error('請先產生角色圖');
    // Electron 45 起剪貼簿改成非同步的 ClipboardItem API（沒有 writeImage 了）；舊版 Electron 才用 writeImage
    const { clipboard, ClipboardItem, nativeImage } = require('electron');
    if (typeof ClipboardItem === 'function') await clipboard.write([new ClipboardItem({ 'image/png': new Blob([lastBanner.png], { type: 'image/png' }) })]);
    else if (typeof clipboard?.writeImage === 'function') clipboard.writeImage(nativeImage.createFromBuffer(lastBanner.png));
    else throw new Error('這個環境不能把圖片放進剪貼簿，請改用「儲存圖片」');
    return true;
  });
  ipcMain.handle('records:refresh', (_e, gameId, opts) => {
    // 同一款遊戲＋同一個 UID 同時只查一次；切換不同 UID 時不共用舊查詢
    const key = `${gameId}:${opts?.uid || ''}`;
    if (!running.has(key)) running.set(key, refresh(gameId, opts).catch((e) => { throw networkText(e); }).finally(() => running.delete(key)));
    return running.get(key);
  });
  const trimMemory = () => { lastBanner = null; };
  return { bannerPng: (v) => (lastBanner && String(lastBanner.seq) === v ? lastBanner.png : null), trimMemory };
}

module.exports = { register, httpJson, openEndfield, keepPrevious, keepSets, toTwDeep, resolveTeams, ownUid, linkShowcase };
