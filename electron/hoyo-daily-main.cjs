// HoYoLAB 每日的 IPC：即時便籤、每日簽到（手動＋每天固定時間自動；終末地走 SKPORT / 森空島）、兌換碼
const path = require('node:path');
const { humanize } = require('./err-text.cjs');
const { readJson, writeJsonQuiet, isObject } = require('./json-store.cjs');
const hd = require('./hoyo-daily.cjs');
const { createCache, withFallback } = require('./offline-cache.cjs');
const { isTransient } = require('./net.cjs');

const CHECK_MS = 60000;
const SIGN_GAMES = [...hd.GAME_IDS, 'EFMI']; // 每日簽到：HoYoLAB 三款加上終末地（SKPORT）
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
    const games = ['gryphline', 'hypergryph'].includes(provider) ? ['EFMI'] : hd.GAME_IDS.filter((g) => login().hoyoProviderFor?.(hd.GAMES[g].biz) === provider);
    const left = { ...(readState().login || {}) };
    for (const g of games) delete left[g];
    writeState({ login: left });
  });

  /** 這個遊戲登入的 HoYoLAB 角色（uid 指定就用那個，否則第一個）；沒登入回傳 null */
  async function roleFor(gameId, uid) {
    const roles = await login().hoyoRoles(hd.GAMES[gameId].biz);
    if (!roles?.length) return null;
    return roles.find((r) => uid && r.uid === String(uid)) || roles[0];
  }
  const fetchJson = (gameId) => (url, init) => login().hoyoFetchJson(url, init, hd.GAMES[gameId].biz);

  /**
   * 讀不到角色時分辨是不是網路問題（hoyoRoles / hgAccountToken 把連不上和沒登入都回成空值）；
   * 是的話回傳要給使用者看的訊息
   */
  async function offlineMessage(gameId) {
    const l = login();
    const providers = gameId === 'EFMI' ? ['gryphline', 'hypergryph'] : [l.hoyoProviderFor?.(hd.GAMES[gameId].biz)];
    for (const p of providers) {
      const s = await l.status?.(p);
      if (s?.error && isOffline(s.error)) return `連不上${gameId === 'EFMI' ? '鷹角' : ' HoYoLAB'}，請檢查網路（${s.error}）`;
      // 剛才讀不到、現在又讀得到角色：是網路剛好恢復（開機時常見），不是登入過期
      if (s?.loggedIn && s.roles?.length) return `剛才連不上${gameId === 'EFMI' ? '鷹角' : ' HoYoLAB'}（網路不穩）`;
    }
    return '';
  }

  // ---- 即時便籤 ----
  async function note(gameId) {
    const role = await roleFor(gameId);
    if (!role) {
      const off = loginState(gameId) ? await offlineMessage(gameId) : '';
      return off ? { gameId, loggedIn: true, error: off } : { gameId, loggedIn: false };
    }
    noteCache = noteCache || createCache(path.join(ctx.userData(), 'hoyo-notes-cache.json'), { max: 10 });
    const r = await withFallback(noteCache, `${gameId}|${role.uid}`, () => hd.fetchNote({ gameId, role, fetchJson: fetchJson(gameId) }));
    return { ...r, loggedIn: true };
  }
  ipcMain.handle('hoyo:notes', async () => {
    const out = {};
    await Promise.all(hd.GAME_IDS.map(async (g) => {
      try { out[g] = await note(g); } catch (e) { out[g] = { gameId: g, loggedIn: true, error: readable(e.message) }; }
    }));
    return out;
  });

  // ---- 終末地（SKPORT / 森空島）：和戰績共用鷹角通行證登入；國際服、國服哪個登入就用哪個 ----
  async function efAttendance(claim) {
    const records = require('./records.cjs');
    const { httpJson } = require('./records-main.cjs');
    let lastErr = null;
    for (const provider of ['gryphline', 'hypergryph']) {
      const accountToken = await login().hgAccountToken(provider);
      if (!accountToken) continue;
      try { return await records.endfieldAttendance({ provider, accountToken, http: httpJson, claim }); } catch (e) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
    return null;
  }

  // ---- 每日簽到 ----
  /** 沒讀到帳號：以前登入過就當成失敗講清楚（定時只提醒一次，手動每次都說） */
  async function missing(gameId, reason, never) {
    const was = loginState(gameId);
    // 網路問題不是登入過期：不要改登入狀態，定時簽到之後重試
    const off = await offlineMessage(gameId);
    if (off) return { gameId, loggedIn: !!was, ok: false, network: true, message: off };
    if (!was || (reason === 'schedule' && was === 'lapsed')) return { gameId, loggedIn: false, ok: false, message: never };
    setLogin(gameId, 'lapsed');
    return { gameId, loggedIn: true, ok: false, message: LAPSED };
  }
  async function signOne(gameId, reason) {
    if (gameId === 'EFMI') {
      const r = await efAttendance(true);
      if (!r) return missing(gameId, reason, '還沒登入鷹角通行證');
      setLogin(gameId, 'ok');
      const { ok, already, message, ...info } = r;
      return { gameId, loggedIn: true, ok, already, message, info };
    }
    const role = await roleFor(gameId);
    if (!role) return missing(gameId, reason, '還沒登入 HoYoLAB');
    setLogin(gameId, 'ok');
    const fj = fetchJson(gameId);
    const r = await hd.signIn({ gameId, fetchJson: fj });
    let info = null;
    try { info = await hd.signInfo({ gameId, fetchJson: fj }); } catch (e) { console.warn(`HoYoLAB ${gameId} 簽到狀態讀取失敗：`, e); }
    return { gameId, loggedIn: true, ...r, info, page: hd.SIGN_PAGES[gameId] };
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
  async function signNow(games, reason = 'manual') {
    const results = await signAll(games, reason);
    // 手動簽好的就不用再重試了
    const retry = readState().retry;
    if (retry) writeState({ retry: { ...retry, games: retry.games.filter((g) => !results[g]?.ok) } });
    publish(results, reason);
    return results;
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
  ipcMain.handle('hoyo:signStatus', async () => {
    const out = {};
    await Promise.all(SIGN_GAMES.map(async (g) => {
      try {
        if (g === 'EFMI') {
          const r = await efAttendance(false);
          // 斷線時不要說「登入可能過期」：便籤那邊講的是連不上，兩邊要一致
          out[g] = r ? { loggedIn: true, ...r } : loginState(g) ? { loggedIn: true, error: await offlineMessage(g) || LAPSED } : { loggedIn: false };
          return;
        }
        const role = await roleFor(g);
        if (!role) { out[g] = loginState(g) ? { loggedIn: true, error: await offlineMessage(g) || LAPSED } : { loggedIn: false }; return; }
        setLogin(g, 'ok');
        out[g] = { loggedIn: true, ...(await hd.signInfo({ gameId: g, fetchJson: fetchJson(g) })) };
      } catch (e) { out[g] = { loggedIn: true, error: readable(e.message) }; }
    }));
    const s = ctx.getSettings();
    return { games: out, last: readState().lastSign || null, schedule: { enabled: !!s.signScheduleEnabled, time: s.signScheduleTime || '09:00', lastDate: s.signLastDate || '' } };
  });
  ipcMain.handle('hoyo:sign', (_e, gameId) => signNow(gameId && SIGN_GAMES.includes(gameId) ? [gameId] : SIGN_GAMES));
  ipcMain.handle('hoyo:openSignPage', (_e, gameId) => { if (hd.SIGN_PAGES[gameId]) ctx.shell.openExternal(hd.SIGN_PAGES[gameId]); });

  // 定時：每分鐘檢查一次；今天的時間到了而且今天還沒自動簽過就簽（晚開 ModHub 也會補簽）
  let signing = false;
  async function tick(now = new Date()) {
    if (signing) return;
    const s = ctx.getSettings();
    const due = hd.signDue(now, s);
    const retry = due || !s.signScheduleEnabled ? null : readState().retry;
    const retrying = retry?.games?.length && retry.date === hd.dateKey(now) && now.getTime() >= retry.nextAt;
    if (!due && !retrying) return;
    signing = true;
    // 先記下，其他失敗不在今天一直重試；只有連不上的才另外排重試
    try {
      if (due) ctx.saveSettings({ signLastDate: hd.dateKey(now) });
      await scheduled(due ? SIGN_GAMES : retry.games, due ? 0 : retry.attempt, now);
    } catch (e) { console.warn('定時簽到失敗：', e); } finally { signing = false; }
  }
  const first = setTimeout(() => tick(), 15000); // 開程式 15 秒後先看一次
  const timer = setInterval(() => tick(), CHECK_MS);

  // ---- 兌換碼 ----
  ipcMain.handle('hoyo:roles', async (_e, gameId) => {
    if (!hd.GAMES[gameId]) return null;
    const roles = await login().hoyoRoles(hd.GAMES[gameId].biz);
    return roles ? roles.map((r) => ({ uid: r.uid, name: r.name, server: r.server, region: r.region })) : null;
  });
  ipcMain.handle('hoyo:codesUsed', (_e, gameId, uid) => readState().codes?.[`${gameId}|${uid}`] || {});
  // lastAt：上一次真的送出兌換的時間。間隔限制是跨批次的：一次貼一個、接著貼下一個也要等
  const redeeming = { busy: false, lastAt: 0 };
  ipcMain.handle('hoyo:redeem', async (_e, gameId, uid, text) => {
    if (!hd.GAMES[gameId]) throw new Error('這個遊戲不支援兌換碼');
    if (redeeming.busy) throw new Error('正在兌換中，請等上一批完成');
    const codes = hd.parseCodes(text);
    if (!codes.length) throw new Error('沒有找到兌換碼（英數字 5～20 碼）');
    const role = await roleFor(gameId, uid);
    if (!role) throw new Error(await offlineMessage(gameId) || '還沒登入 HoYoLAB：請先到抽卡紀錄或戰績登入');
    const key = `${gameId}|${role.uid}`;
    const fj = (url, init) => login().hoyoCookieFetchJson(url, init, hd.GAMES[gameId].biz);
    redeeming.busy = true;
    const results = [];
    let loggedOut = false;
    try {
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
          if (r.ok || r.used) {
            writeState((st) => ({ codes: { ...st.codes, [key]: { ...st.codes?.[key], [code]: { ok: r.ok, used: !!r.used, at: Date.now() } } } }));
          }
        }
        ctx.emit('hoyo:redeemProgress', { gameId, done: results.length, total: codes.length, last: results[results.length - 1] });
      }
    } finally { redeeming.busy = false; }
    return { uid: role.uid, results };
  });

  return { stop: () => { clearTimeout(first); clearInterval(timer); }, tick, signAll: signNow };
}

module.exports = { register };
