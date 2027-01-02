// HoYoLAB 每日的 IPC：即時便籤、每日簽到（手動＋每天固定時間自動；終末地走 SKPORT / 森空島）、兌換碼
const path = require('node:path');
const { humanize } = require('./err-text.cjs');
const { readJson, writeJsonQuiet, isObject } = require('./json-store.cjs');
const hd = require('./hoyo-daily.cjs');
const hoyoCodes = require('./hoyo-codes.cjs');
const { createCache, withFallback } = require('./offline-cache.cjs');
const { isTransient } = require('./net.cjs');
const miyoushe = require('./gacha/miyoushe.cjs');

const CHECK_MS = 60000;
const AUTO_REDEEM_MS = 6 * 60 * 60 * 1000; // 自動尋碼巡檢間隔：每 6 小時一次
const REDEEM_RETRY_MS = 15 * 60000; // 連不上時多久後再試
const EXPIRED_RETCODES = new Set([-2001, -2004, -2006, -2008]); // 過期 / 無效 / 達上限 / 伺服器不符：自動尋碼不再重複嘗試
const SIGN_GAMES = [...hd.GAME_IDS, 'EFMI']; // 每日簽到：HoYoLAB 三款加上終末地（SKPORT）
const EF_SIDES = [{ key: 'EFMI', provider: 'gryphline', cn: false }, { key: 'EFMI|cn', provider: 'hypergryph', cn: true }]; // 終末地：國際服、國服
const NO_ROLE = /沒有綁定終末地角色/;
const CODE_GAP_MS = 5500; // 官方限制兌換間隔約 5 秒（genshin.py 也是這樣等）
// 定時簽到連不上時的重試間隔（分鐘）：開機時網路常還沒好；試完這幾次就放棄並回報
const RETRY_MIN = [2, 5, 15, 30, 60];
/** 只有連線類的失敗值得重試；登入過期、要求驗證、官方回的錯誤碼都不算 */
const isOffline = (message) => isTransient({ message }) || /net::ERR_|ENOTFOUND|EAI_AGAIN/.test(String(message || ''));
/** 畫面上要顯示的錯誤：斷線的英文原文換成看得懂的話 */
const readable = (message) => (isOffline(message) ? `連不上伺服器，請檢查網路（${message}）` : message);

function register(ipcMain, ctx) {
  // ctx: { userData(), getSettings(), saveSettings(patch), emit(channel, payload), shell }
  const login = () => require('./gacha/login.cjs');
  const stateFile = () => path.join(ctx.userData(), 'hoyo-daily.json');
  const readState = () => readJson(stateFile(), () => ({}), { validate: isObject, soft: true });
  /** patch 可以是函式（拿到確定讀得到的內容再改）；暫時讀不到就不寫，免得把兌換過的碼蓋掉 */
  const writeState = (patch) => {
    try {
      const cur = readJson(stateFile(), () => ({}), { validate: isObject });
      writeJsonQuiet(stateFile(), { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) }, { backup: true });
    } catch (e) { console.warn('簽到狀態沒有存到：', e); }
  };
  let noteCache = null;

  // 登入過期時官方只回「沒登入」，和從來沒登入分不出來，定時簽到會默默停掉：
  // 記下登入過的遊戲（ok = 上次讀得到、lapsed = 已經提醒過讀不到）
  const LAPSED = '讀不到帳號：登入可能已過期（或網路連不上），請到抽卡紀錄或戰績分頁重新登入';
  const loginState = (g) => readState().login?.[g];
  const setLogin = (g, v) => { if (loginState(g) !== v) writeState({ login: { ...(readState().login || {}), [g]: v } }); };

  // 使用者自己登出：不是登入過期，忘掉登入過的紀錄，之後就不報失敗
  login().onLogout?.((provider) => {
    const keys = SIGN_GAMES.flatMap((g) => sidesOf(g).filter((s) => s.provider === provider).map((s) => s.key));
    const left = { ...(readState().login || {}) };
    if (keys.includes('EFMI|cn') && !('EFMI|cn' in left)) keys.push('EFMI'); // 舊版兩服記在一起
    for (const k of keys) delete left[k];
    writeState({ login: left });
  });

  /**
   * 這個遊戲可以用的登入：國際服（HoYoLAB；終末地是 SKPORT）、國服（米游社；終末地是森空島）。兩邊都登入時各自簽到、各自記登入狀態
   * key：記登入狀態用；國際服沿用原本的遊戲代碼
   */
  const sidesOf = (gameId) => {
    if (gameId === 'EFMI') return EF_SIDES;
    const l = login();
    const { biz } = hd.GAMES[gameId];
    const list = l.rolesOf ? l.hoyoProvidersFor(biz) : [l.hoyoProviderFor?.(biz)];
    return list.map((provider, i) => ({ key: i ? `${gameId}|cn` : gameId, provider, cn: i > 0 }));
  };
  /** 以前終末地兩服共用一個登入狀態：只登入國服的人改記到國服那邊，不然會被說成國際服登入過期 */
  async function splitEfLogin() {
    const cur = readState().login || {};
    if (!cur.EFMI || 'EFMI|cn' in cur) return;
    if (await login().hgAccountToken('gryphline')) { setLogin('EFMI|cn', ''); return; }
    if (!(await login().hgAccountToken('hypergryph'))) return;
    if ((await login().status?.('gryphline', { fresh: true }))?.error) return; // 國際服這次剛好連不上：下次再分
    const { EFMI, ...rest } = cur;
    writeState({ login: { ...rest, 'EFMI|cn': EFMI } });
  }
  /** 某一邊登入的角色（uid 指定就用那個，否則第一個）；沒登入、連不上都回傳 null */
  async function roleOn(gameId, side, uid) {
    const l = login();
    const roles = await (l.rolesOf ? l.rolesOf(side.provider).catch(() => null) : l.hoyoRoles(hd.GAMES[gameId].biz));
    if (!roles?.length) return null;
    return roles.find((r) => uid && r.uid === String(uid)) || roles[0];
  }
  const fetchJson = (gameId, role) => (url, init) => login().hoyoFetchJson(url, init, role?.cn ? role : hd.GAMES[gameId].biz);
  const pageOf = (gameId, cn) => (cn ? miyoushe.SIGN_PAGES : hd.SIGN_PAGES)[gameId];

  /**
   * 讀不到角色時分辨是不是網路問題（roleOn / hgAccountToken 把連不上和沒登入都回成空值）；
   * 是的話回傳要給使用者看的訊息
   */
  async function offlineMessage(gameId, side) {
    const l = login();
    const name = gameId === 'EFMI' ? '鷹角' : side.cn ? '米游社' : ' HoYoLAB';
    const s = await l.status?.(side.provider, { fresh: true });
    if (s?.error) return isOffline(s.error) ? `連不上${name}，請檢查網路（${s.error}）` : s.error; // 官方暫時出錯也不是登入過期
    // 剛才讀不到、現在又讀得到角色：是網路剛好恢復（開機時常見），不是登入過期
    if (s?.loggedIn && s.roles?.length) return `剛才連不上${name}（網路不穩）`;
    return '';
  }
  /** 便籤要顯示哪個帳號：戰績目前看的那個（總覽同一張卡片要是同一個帳號），沒看過就國際服優先；登入過但這次連不上的，不能默默換成另一服的 */
  async function accountOf(gameId) {
    const last = require('./overview.cjs').readRecords(ctx.userData())[gameId];
    const sides = sidesOf(gameId);
    for (const side of last?.cn ? [...sides].reverse() : sides) {
      const role = await roleOn(gameId, side, last?.role?.uid);
      if (role) return { role, side };
      const off = loginState(side.key) ? await offlineMessage(gameId, side) : '';
      if (off) return { role: null, side, off };
    }
    return { role: null };
  }

  // ---- 即時便籤 ----
  async function note(gameId) {
    const { role, off } = await accountOf(gameId);
    if (!role) return off ? { gameId, loggedIn: true, error: off } : { gameId, loggedIn: false };
    noteCache = noteCache || createCache(path.join(ctx.userData(), 'hoyo-notes-cache.json'), { max: 10 });
    const r = await withFallback(noteCache, `${gameId}|${role.uid}`, () => miyoushe.asCn(role, () => hd.fetchNote({ gameId, role, fetchJson: fetchJson(gameId, role) })));
    // 兩服都登入才標是哪一服的
    const both = sidesOf(gameId).every((s) => loginState(s.key) === 'ok');
    return { ...r, loggedIn: true, ...(both && { server: role.cn ? '國服' : '國際服' }) };
  }
  /** 終末地：看戰績目前那一服、那個角色；沒看過就國際服優先 */
  async function efNote() {
    const last = require('./overview.cjs').readRecords(ctx.userData()).EFMI;
    let noRole = null; // 這一服登入了但沒有角色：看另一服
    for (const side of last?.cn ? [...EF_SIDES].reverse() : EF_SIDES) {
      const accountToken = await login().hgAccountToken(side.provider);
      if (!accountToken) {
        const off = loginState(side.key) ? await offlineMessage('EFMI', side) : '';
        if (off) return { gameId: 'EFMI', loggedIn: true, error: off };
        continue;
      }
      const roleId = Boolean(last?.cn) === side.cn ? String(last?.role?.uid || '') : '';
      noteCache = noteCache || createCache(path.join(ctx.userData(), 'hoyo-notes-cache.json'), { max: 10 });
      let r;
      try { r = await withFallback(noteCache, `EFMI|${side.provider}|${roleId}`, async () => (await require('./records.cjs').fetchEndfield({ provider: side.provider, accountToken, http: require('./records-main.cjs').httpJson, roleId, keepNote: true })).liveNote); } catch (e) {
        if (!NO_ROLE.test(e.message)) throw e;
        noRole = e;
        continue;
      }
      return { ...r, loggedIn: true };
    }
    if (noRole) throw noRole;
    return { gameId: 'EFMI', loggedIn: false };
  }
  async function readNotes() {
    const out = {};
    await Promise.all([...hd.GAME_IDS, 'EFMI'].map(async (g) => {
      try { out[g] = await (g === 'EFMI' ? efNote() : note(g)); } catch (e) { out[g] = { gameId: g, loggedIn: true, error: readable(e.message) }; }
    }));
    return out;
  }
  ipcMain.handle('hoyo:notes', readNotes);

  // ---- 終末地（國際服 SKPORT、國服森空島）：和戰績共用鷹角通行證登入；沒登入回傳 null ----
  async function efAttendance(provider, claim) {
    const accountToken = await login().hgAccountToken(provider);
    if (!accountToken) return null;
    return require('./records.cjs').endfieldAttendance({ provider, accountToken, http: require('./records-main.cjs').httpJson, claim });
  }

  // ---- 每日簽到 ----
  /** 沒讀到帳號：以前登入過就當成失敗講清楚（定時只提醒一次，手動每次都說） */
  async function missing(gameId, side, reason, never) {
    const was = loginState(side.key);
    // 網路問題不是登入過期：不要改登入狀態，定時簽到之後重試
    const off = await offlineMessage(gameId, side);
    if (off) return { gameId, loggedIn: !!was, ok: false, network: true, message: off };
    if (!was || (reason === 'schedule' && was === 'lapsed')) return { gameId, loggedIn: false, ok: false, message: never };
    // 記成「提醒過了」要等確定會回報（signOne）：這一輪若因為另一邊連不上而排重試，使用者根本沒看到
    return { gameId, loggedIn: true, ok: false, lapsed: side.key, message: LAPSED };
  }
  /** 簽其中一邊；失敗也回傳結果，另一邊照樣要簽 */
  async function signSide(gameId, side, reason) {
    const tag = { gameId, ...(side.cn && { cn: true }) };
    const page = pageOf(gameId, side.cn);
    try {
      if (gameId === 'EFMI') {
        const r = await efAttendance(side.provider, true);
        if (!r) return { ...await missing(gameId, side, reason, '還沒登入鷹角通行證'), ...tag };
        setLogin(side.key, 'ok');
        const { ok, already, message, ...info } = r;
        return { loggedIn: true, ok, already, message, info, ...tag };
      }
      const role = await roleOn(gameId, side);
      if (!role) return { ...await missing(gameId, side, reason, '還沒登入官方帳號'), ...tag };
      setLogin(side.key, 'ok');
      const fj = fetchJson(gameId, role);
      const r = await miyoushe.asCn(role, () => hd.signIn({ gameId, fetchJson: fj }));
      if (role.cn) r.message = miyoushe.text(r.message);
      let info = null;
      try { info = await hd.signInfo({ gameId, fetchJson: fj }); } catch (e) { console.warn(`HoYoLAB ${gameId} 簽到狀態讀取失敗：`, e); }
      return { loggedIn: true, ...r, info, page, ...tag };
    } catch (e) {
      // 登入已失效：和過期一樣只提醒一次，另一服照常
      if (e.rejected) {
        const was = loginState(side.key);
        return { ...tag, ok: false, message: e.message, loggedIn: Boolean(was) && !(reason === 'schedule' && was === 'lapsed'), ...(was && { lapsed: side.key }) };
      }
      return { loggedIn: true, ok: false, network: isOffline(e.message), message: humanize(e), page, ...tag, ...(NO_ROLE.test(e.message) && { noRole: true }) };
    }
  }
  /** 登入過期已經回報給使用者：定時簽到之後不再每天提醒 */
  const told = ({ lapsed, ...r }) => { if (lapsed) setLogin(lapsed, 'lapsed'); return r; };
  const sideName = (r) => (r.cn ? '國服' : '國際服');
  async function signOne(gameId, reason) {
    if (gameId === 'EFMI') await splitEfLogin();
    const all = [];
    for (const side of sidesOf(gameId)) all.push(await signSide(gameId, side, reason));
    let mine = all.filter((r) => r.loggedIn);
    // 其中一服的帳號沒有角色：沒有東西要簽，看另一服就好
    if (mine.some((r) => !r.noRole)) mine = mine.filter((r) => !r.noRole);
    if (!mine.length) return all.find((r) => r.network) || all[0];
    if (mine.length === 1) return told(mine[0]);
    // 一邊過期、另一邊照常（例如從國際服換成用國服）：以還在用的那邊為準，過期的只在第一次附帶說一聲
    const old = mine.find((r) => r.lapsed);
    if (old && mine.some((r) => !r.lapsed)) {
      const now = mine.find((r) => !r.lapsed);
      if (now.network) return now;
      const first = loginState(old.lapsed) !== 'lapsed';
      told(old);
      return first ? { ...now, message: `${now.message}（${sideName(old)}的登入可能已過期，還要用的話請重新登入）` } : now;
    }
    mine = mine.map(told);
    // 兩邊都登入：都簽到才算成功，訊息分開寫；有一邊連不上就整個重試（已經簽過的那邊官方會回「簽過了」）
    const trouble = mine.find((r) => r.captcha) || mine.find((r) => !r.ok) || mine[0];
    return {
      ...trouble, ok: mine.every((r) => r.ok), already: mine.every((r) => r.already), network: mine.some((r) => r.network),
      info: mine[0].info, message: mine.map((r) => `${sideName(r)}：${r.message}`).join('；'),
    };
  }
  /** 簽一輪：games 沒給就簽所有已登入的遊戲；結果存起來給畫面看 */
  async function signAll(games = SIGN_GAMES, reason = 'manual') {
    const results = {};
    for (const g of games) {
      try { results[g] = await signOne(g, reason); } catch (e) { results[g] = { gameId: g, loggedIn: true, ok: false, network: isOffline(e.message), message: humanize(e), page: hd.SIGN_PAGES[g] }; }
    }
    return results;
  }
  function publish(results, reason) {
    writeState({ lastSign: { at: Date.now(), reason, results } });
    ctx.emit('hoyo:signed', { reason, results });
  }
  let signChain = Promise.resolve();
  const withSignLock = (fn) => {
    const next = signChain.then(fn, fn);
    signChain = next.catch(() => {});
    return next;
  };
  function signNow(games, reason = 'manual') {
    return withSignLock(async () => {
      const results = await signAll(games, reason);
      // 手動簽好的就不用再重試了
      const retry = readState().retry;
      if (retry) writeState({ retry: { ...retry, games: retry.games.filter((g) => !results[g]?.ok) } });
      publish(results, reason);
      return results;
    });
  }

  /**
   * 定時的一輪（attempt = 第幾次重試）。連不上的遊戲先排重試、不回報，
   * 每款遊戲只在有定論（簽到了、其他錯誤、或重試用完）時回報一次，通知才不會重複
   */
  async function scheduled(games, attempt, now) {
    const results = await signAll(games, 'schedule');
    const waiting = attempt < RETRY_MIN.length ? games.filter((g) => results[g].network) : [];
    writeState({ retry: waiting.length ? { date: hd.dateKey(now), games: waiting, attempt: attempt + 1, nextAt: now.getTime() + RETRY_MIN[attempt] * 60000 } : null });
    const last = readState().lastSign;
    const kept = attempt && last && hd.dateKey(new Date(last.at)) === hd.dateKey(now) ? last.results : {};
    const all = { ...kept, ...results };
    for (const g of waiting) all[g] = { ...all[g], message: `${results[g].message}，稍後自動再試` };
    const settled = games.filter((g) => !waiting.includes(g));
    writeState({ lastSign: { at: Date.now(), reason: 'schedule', results: all } });
    // reason 'retry' 只讓畫面更新，不跳提示
    ctx.emit('hoyo:signed', settled.length ? { reason: 'schedule', results: Object.fromEntries(settled.map((g) => [g, all[g]])) } : { reason: 'retry', results: all });
  }
  /** 排好的重試跨過午夜：昨天的已經補不到了，要講一聲，不能一直寫「稍後自動再試」 */
  function dropStaleRetry(now, s) {
    const { retry, lastSign } = readState();
    if (!retry?.games?.length || retry.date === hd.dateKey(now)) return;
    writeState({ retry: null });
    if (!s.signScheduleEnabled) return;
    const results = Object.fromEntries(retry.games.map((g) => {
      const old = lastSign?.results?.[g] || { gameId: g, loggedIn: true };
      return [g, { ...old, ok: false, message: `昨天沒有簽到成功：${String(old.message || '連不上伺服器').replace(/，稍後自動再試$/, '')}` }];
    }));
    writeState({ lastSign: { at: lastSign?.at || now.getTime(), reason: 'schedule', results: { ...lastSign?.results, ...results } } });
    ctx.emit('hoyo:signed', { reason: 'schedule', results });
  }
  ipcMain.handle('hoyo:signStatus', async () => {
    const out = {};
    await Promise.all(SIGN_GAMES.map(async (g) => {
      try {
        if (g === 'EFMI') await splitEfLogin();
        const all = [];
        for (const side of sidesOf(g)) {
          const tag = side.cn ? { cn: true } : {};
          try {
            const ef = g === 'EFMI' ? await efAttendance(side.provider, false) : null;
            const role = ef ? ef.role : g === 'EFMI' ? null : await roleOn(g, side);
            if (!role) {
              if (!loginState(side.key)) continue;
              // 斷線時不要說「登入可能過期」：便籤那邊講的是連不上，兩邊要一致
              const off = await offlineMessage(g, side);
              all.push({ ...tag, error: off || LAPSED, lapsed: !off });
              continue;
            }
            setLogin(side.key, 'ok');
            if (ef) { all.push({ ...tag, ...ef }); continue; }
            all.push({ ...tag, ...(await miyoushe.asCn(role, () => hd.signInfo({ gameId: g, fetchJson: fetchJson(g, role) }))) });
          } catch (e) { all.push({ ...tag, error: readable(e.message), ...((e.rejected || NO_ROLE.test(e.message)) && { lapsed: true }) }); }
        }
        if (!all.length) { out[g] = { loggedIn: false }; return; }
        // 兩邊都登入：都簽了才算簽了；其中一邊有問題就講那一邊。過期的那邊不算，除非兩邊都不能用
        const live = all.filter((x) => !x.lapsed);
        const list = live.length ? live : all;
        const bad = list.find((x) => x.error);
        const { lapsed: _l, ...one } = bad || list.find((x) => !x.signed) || list[0];
        out[g] = { loggedIn: true, ...one, ...(!bad && { signed: list.every((x) => x.signed) }) };
      } catch (e) { out[g] = { loggedIn: true, error: readable(e.message) }; }
    }));
    const s = ctx.getSettings();
    const st = readState();
    return {
      games: out,
      last: st.lastSign || null,
      schedule: { enabled: !!s.signScheduleEnabled, time: s.signScheduleTime || '09:00', lastDate: s.signLastDate || '' },
      autoRedeem: { enabled: !!s.autoRedeemCodes, last: st.lastAutoRedeem || null },
    };
  });
  ipcMain.handle('hoyo:sign', (_e, gameId) => signNow(gameId && SIGN_GAMES.includes(gameId) ? [gameId] : SIGN_GAMES));
  ipcMain.handle('hoyo:openSignPage', async (_e, gameId) => { const page = pageOf(gameId, readState().lastSign?.results?.[gameId]?.cn); if (page) ctx.shell.openExternal(page); });

  // 定時：每分鐘檢查一次；今天的時間到了而且今天還沒自動簽過就簽（晚開 ModHub 也會補簽）；同時若開啟自動兌換則每 6 小時巡檢新碼
  let signing = false;
  async function tick(now = new Date()) {
    const s = ctx.getSettings();
    if (!signing) {
      const due = hd.signDue(now, s);
      dropStaleRetry(now, s);
      const retry = due || !s.signScheduleEnabled ? null : readState().retry;
      const retrying = retry?.games?.length && retry.date === hd.dateKey(now) && now.getTime() >= retry.nextAt;
      if (due || retrying) {
        signing = true;
        // 先記下，其他失敗不在今天一直重試；只有連不上的才另外排重試
        try {
          await withSignLock(async () => {
            if (due) ctx.saveSettings({ signLastDate: hd.dateKey(now) });
            await scheduled(due ? SIGN_GAMES : retry.games, due ? 0 : retry.attempt, now);
          });
        } catch (e) { console.warn('定時簽到失敗：', e); } finally { signing = false; }
      }
    }
    if (s.autoRedeemCodes && !redeeming.busy) {
      const last = readState().lastAutoRedeem;
      const passed = now.getTime() - (last?.at || 0);
      const full = passed >= AUTO_REDEEM_MS || passed < -60000; // 上次的時間在未來：系統時間曾經調快，不重來會一直停到那一天
      if (full || (last?.retry?.games?.length && now.getTime() >= last.retry.at)) {
        runAutoRedeem({ reason: 'auto', now: now.getTime(), ...(!full && { games: last.retry.games, isRetry: true }) }).catch((e) => console.warn('自動尋找兌換碼失敗：', e));
      }
    }
  }
  const first = setTimeout(() => tick(), 15000); // 開程式 15 秒後先看一次
  const timer = setInterval(() => tick(), CHECK_MS);

  // ---- 兌換碼 ----
  ipcMain.handle('hoyo:codesFetch', (_e, gameId, force) => hoyoCodes.fetchActiveCodes(gameId, { force: Boolean(force) }));
  ipcMain.handle('hoyo:roles', async (_e, gameId) => {
    if (!hd.GAMES[gameId]) return null;
    const roles = await login().hoyoRoles(hd.GAMES[gameId].biz);
    // 國服沒有網頁兌換，只能在遊戲裡輸入：只有國服角色時講明，不要說成沒登入
    if (roles?.length && roles.every((r) => r.cn)) return 'cn';
    // 連不上和沒登入要分開講，不然會叫人白白重新登入
    if (!roles?.some((r) => !r.cn)) {
      const off = await offlineMessage(gameId, sidesOf(gameId).find((s) => !s.cn));
      if (off) throw new Error(off);
    }
    return roles ? roles.filter((r) => !r.cn).map((r) => ({ uid: r.uid, name: r.name, server: r.server, region: r.region })) : null;
  });
  ipcMain.handle('hoyo:codesUsed', (_e, gameId, uid) => readState().codes?.[`${gameId}|${uid}`] || {});
  // lastAt：上一次真的送出兌換的時間。間隔限制是跨批次的：一次貼一個、接著貼下一個也要等
  const redeeming = { busy: false, lastAt: 0 };
  const recordCode = (key, code, entry) => {
    writeState((st) => ({ codes: { ...st.codes, [key]: { ...st.codes?.[key], [code]: { ...entry, at: Date.now() } } } }));
  };
  ipcMain.handle('hoyo:redeem', async (_e, gameId, uid, text) => {
    if (!hd.GAMES[gameId]) throw new Error('這個遊戲不支援兌換碼');
    if (redeeming.busy) throw new Error('正在兌換中，請等上一批完成');
    const codes = hd.parseCodes(text);
    if (!codes.length) throw new Error('沒有找到兌換碼（英數字 5～20 碼）');
    redeeming.busy = true;
    const results = [];
    let loggedOut = false;
    let role;
    try {
      const [os, cn] = sidesOf(gameId);
      role = await roleOn(gameId, os, uid);
      if (!role && cn && await roleOn(gameId, cn)) throw new Error('國服的兌換碼只能在遊戲裡輸入');
      if (!role) throw new Error(await offlineMessage(gameId, os) || '還沒登入 HoYoLAB：請先到抽卡紀錄或戰績登入');
      // roleOn 找不到會改給第一個角色：兌換碼用掉就沒了，不能送到別的帳號
      if (role.uid !== String(uid)) throw new Error('選的角色不在目前登入的帳號裡，兌換碼沒有送出。請關掉這個視窗再打開，重新選角色');
      const key = `${gameId}|${role.uid}`;
      const fj = (url, init) => login().hoyoCookieFetchJson(url, init, hd.GAMES[gameId].biz);
      for (const code of codes) {
        const used = readState().codes?.[key] || {};
        if (used[code]?.ok || used[code]?.used) {
          results.push({ code, ok: false, skipped: true, message: '之前已經兌換過，略過' });
        } else if (loggedOut) {
          results.push({ code, ok: false, skipped: true, message: '登入失效，沒有送出' });
        } else {
          const wait = redeeming.lastAt + CODE_GAP_MS - Date.now();
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          let r;
          try { r = await hd.redeem({ gameId, role, code, fetchJson: fj }); } catch (e) { r = { code, ok: false, message: humanize(e) }; }
          redeeming.lastAt = Date.now();
          results.push(r);
          // 登入失效後面的碼一定也失敗，不要每個再等 5 秒
          loggedOut = [-100, 10001, -1071].includes(r.retcode);
          if (r.ok || r.used) recordCode(key, code, { ok: r.ok, used: !!r.used });
          else if (EXPIRED_RETCODES.has(r.retcode)) recordCode(key, code, { ok: false, expired: true });
        }
        ctx.emit('hoyo:redeemProgress', { gameId, done: results.length, total: codes.length, last: results[results.length - 1] });
      }
    } finally { redeeming.busy = false; }
    return { uid: role.uid, results };
  });

  const REDEEM_TELL_AFTER = 8; // 15 分鐘重試一次，約 2 小時
  /** 自動搜尋網路上有效兌換碼並替所有已登入的國際服角色自動兌換新碼 */
  async function runAutoRedeem({ games = hd.GAME_IDS, reason = 'auto', force = false, isRetry = false, now = Date.now() } = {}) {
    if (redeeming.busy) return { busy: true, games: {}, succeeded: 0, attempted: 0 };
    redeeming.busy = true;
    const summary = {};
    let totalOk = 0;
    let totalAttempted = 0;
    try {
      for (const gameId of games) {
        if (!hd.GAMES[gameId]) continue;
        const allRoles = await login().hoyoRoles(hd.GAMES[gameId].biz).catch(() => null);
        const roles = Array.isArray(allRoles) ? allRoles.filter((r) => !r.cn) : [];
        if (!roles.length) {
          // 連不上和沒登入都是空的：連不上要記下來，等一下再試，不能等 6 小時
          const side = sidesOf(gameId).find((x) => !x.cn) || sidesOf(gameId)[0];
          const off = await offlineMessage(gameId, side).catch((e) => humanize(e));
          if (off) summary[gameId] = { ok: [], failed: 0, error: off };
          // 以前登入過、現在讀不到角色：登入過期了，不說的話碼會一直漏掉
          else if (!Array.isArray(allRoles) && loginState(side.key)) summary[gameId] = { ok: [], failed: 0, expired: LAPSED };
          continue;
        }
        let fetched;
        try {
          fetched = await hoyoCodes.fetchActiveCodes(gameId, { force });
        } catch (e) {
          summary[gameId] = { ok: [], failed: 0, error: humanize(e) };
          continue;
        }
        const okCodes = [];
        let failed = 0;
        let expired = '';
        const fj = (url, init) => login().hoyoCookieFetchJson(url, init, hd.GAMES[gameId].biz);
        for (const role of roles) {
          const key = `${gameId}|${role.uid}`;
          const used = readState().codes?.[key] || {};
          const fresh = fetched.codes.filter((c) => !used[c.code]?.ok && !used[c.code]?.used && !used[c.code]?.expired);
          if (!fresh.length) continue;
          let loggedOut = false;
          for (let i = 0; i < fresh.length; i++) {
            const { code } = fresh[i];
            if (loggedOut) break;
            const wait = redeeming.lastAt + CODE_GAP_MS - Date.now();
            if (wait > 0) await new Promise((r) => setTimeout(r, wait));
            let r;
            try { r = await hd.redeem({ gameId, role, code, fetchJson: fj }); } catch (e) { r = { code, ok: false, message: humanize(e) }; }
            redeeming.lastAt = Date.now();
            totalAttempted++;
            loggedOut = [-100, 10001, -1071].includes(r.retcode);
            if (loggedOut) expired = '登入過期了，請重新登入';
            if (r.ok) {
              totalOk++;
              if (!okCodes.includes(code)) okCodes.push(code);
              recordCode(key, code, { ok: true, used: false });
            } else if (r.used) {
              recordCode(key, code, { ok: false, used: true });
            } else if (EXPIRED_RETCODES.has(r.retcode)) {
              recordCode(key, code, { ok: false, expired: true });
            } else {
              failed++;
            }
            ctx.emit('hoyo:redeemProgress', { gameId, done: i + 1, total: fresh.length, last: r, auto: true });
          }
        }
        summary[gameId] = { ok: okCodes, failed, checked: fetched.codes.length, ...(expired && { expired }) };
      }
      // 連不上的遊戲（讀不到角色或抓不到碼，都還沒送出任何碼）15 分鐘後只重試那幾款；其他的照常 6 小時
      const prev = readState().lastAutoRedeem;
      const failedGames = [...new Set([...(prev?.retry?.games || []).filter((g) => !games.includes(g)), ...Object.keys(summary).filter((g) => summary[g].error)])];
      const retry = failedGames.length ? { games: failedGames, at: now + REDEEM_RETRY_MS } : null;
      // 一直兌換不了要說一次，不然碼過期了都不知道：登入過期馬上說；連不上的連續幾次都不行才說。好了就重新算
      const fails = { ...prev?.fails };
      const problems = {};
      for (const [g, s] of Object.entries(summary)) {
        if (!s.error && !s.expired) { delete fails[g]; continue; }
        if (reason !== 'auto') continue; // 手動按的當場就看得到，不能用掉自動巡檢「只說一次」的那一次
        const was = fails[g] || 0;
        fails[g] = s.expired ? REDEEM_TELL_AFTER : was + 1;
        if (was < REDEEM_TELL_AFTER && fails[g] >= REDEEM_TELL_AFTER) problems[g] = s.expired || s.error;
      }
      const record = { fails, problems, at: isRetry ? prev?.at || now : now, retry, reason, succeeded: totalOk, attempted: totalAttempted, games: summary };
      writeState({ lastAutoRedeem: record });
      ctx.emit('hoyo:autoRedeemed', record);
      return record;
    } finally {
      redeeming.busy = false;
    }
  }
  ipcMain.handle('hoyo:autoRedeem', (_e, gameId) => runAutoRedeem({
    games: gameId && hd.GAMES[gameId] ? [gameId] : hd.GAME_IDS,
    reason: 'manual',
    force: true,
  }));

  return { stop: () => { clearTimeout(first); clearInterval(timer); }, tick, signAll: signNow, runAutoRedeem, readNotes };
}

module.exports = { register };
