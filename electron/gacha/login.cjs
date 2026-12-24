// 官方帳號登入（抽卡紀錄用）
//
// 做法：開一個獨立的瀏覽器視窗載入「官方登入頁」，由使用者自己輸入帳密 / 驗證碼。
// ModHub 不碰帳號密碼，也不把 token 寫進自己的檔案：登入狀態留在獨立、持久的瀏覽器分區（Chromium 會加密保存 cookie），
// 需要時再用該分區的 cookie 呼叫官方 API 換取臨時憑證。「登出」= 清除該分區。
const https = require('node:https');
const { BrowserWindow, session } = require('electron');
const { UA, retryFetch, withRetry, fetchWithTimeout } = require('../net.cjs');

const PROVIDERS = {
  // 終末地（鷹角通行證）
  gryphline: {
    label: '鷹角通行證（國際服）',
    partition: 'persist:modhub-gryphline',
    loginUrl: 'https://user.gryphline.com/',
    tokenUrl: 'https://web-api.gryphline.com/cookie_store/account_token',
    appCode: '3dacefa138426cfe',
  },
  hypergryph: {
    label: '鷹角網路通行證（國服）',
    partition: 'persist:modhub-hypergryph',
    loginUrl: 'https://user.hypergryph.com/',
    tokenUrl: 'https://web-api.hypergryph.com/account/info/hg',
    appCode: 'be36d44aa36bfb5b',
  },
  // 絕區零（HoYoLAB）
  hoyolab: {
    label: 'HoYoLAB',
    partition: 'persist:modhub-hoyolab',
    loginUrl: 'https://www.hoyolab.com/home',
    bindingBases: ['https://api-account-os.hoyolab.com', 'https://api-account-os.hoyoverse.com'],
    gameBiz: 'nap_global',
  },
  // 星鐵（HoYoLAB，獨立登入：星鐵和絕區零可以是不同的 HoYoLAB 帳號）
  'hoyolab-sr': {
    label: 'HoYoLAB',
    partition: 'persist:modhub-hoyolab-sr',
    loginUrl: 'https://www.hoyolab.com/home',
    bindingBases: ['https://api-account-os.hoyolab.com', 'https://api-account-os.hoyoverse.com'],
    gameBiz: 'hkrpg_global',
  },
  // 原神（HoYoLAB，獨立登入；只用在養成計算同步）
  'hoyolab-gi': {
    label: 'HoYoLAB',
    partition: 'persist:modhub-hoyolab-gi',
    loginUrl: 'https://www.hoyolab.com/home',
    bindingBases: ['https://api-account-os.hoyolab.com', 'https://api-account-os.hoyoverse.com'],
    gameBiz: 'hk4e_global',
  },
};

const isHoyo = (provider) => provider === 'hoyolab' || provider === 'hoyolab-sr' || provider === 'hoyolab-gi';
/** 遊戲（game_biz）→ 用哪個 HoYoLAB 登入分區 */
const hoyoProviderFor = (gameBiz) => (gameBiz === 'hkrpg_global' ? 'hoyolab-sr' : gameBiz === 'hk4e_global' ? 'hoyolab-gi' : 'hoyolab');

const ses = (provider) => session.fromPartition(PROVIDERS[provider].partition);

// 官方 API 單次請求的逾時；網路卡住時不讓同步 / 更新一直轉圈
const REQUEST_TIMEOUT_MS = 30000;
// 隱藏官方頁面載入的逾時
const PAGE_TIMEOUT_MS = 45000;

/** promise 超過 ms 還沒結束就以 message 失敗（onTimeout 可順便中止請求） */
function withTimeout(promise, ms, message, onTimeout) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { onTimeout?.(); } catch {}
      reject(new Error(message));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
const timeoutMsg = (url) => `連線逾時（${new URL(url).hostname} 超過 ${REQUEST_TIMEOUT_MS / 1000} 秒沒有回應）`;

/** 用 node:https 送出請求並明確帶上分區 cookie（Chromium fetch / net.request 會忽略 Origin/Referer 或擋 SameSite=Lax cookie） */
async function netRequestJson(provider, url, method, headers, body) {
  const u = new URL(url);
  let cookies = await ses(provider).cookies.get({ url });
  if (!cookies.some((c) => /ltoken|cookie_token/i.test(c.name))) {
    const all = await ses(provider).cookies.get({});
    cookies = all.filter((c) => {
      const d = String(c.domain || '').replace(/^\./, '');
      return d && (u.hostname === d || u.hostname.endsWith(`.${d}`));
    });
  }
  const byName = new Map();
  for (const c of cookies) byName.set(c.name, c.value);
  const cookieHeader = [...byName.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const finalHeaders = { ...headers };
  if (cookieHeader && !Object.keys(finalHeaders).some((k) => /^cookie$/i.test(k))) {
    finalHeaders.Cookie = cookieHeader;
  }
  const payload = body == null ? null : (typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body));
  if (payload && !Object.keys(finalHeaders).some((k) => /^content-length$/i.test(k))) {
    finalHeaders['Content-Length'] = String(payload.length);
  }
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers: finalHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        try {
          scheduleFlush(provider);
          resolve(JSON.parse(text));
        } catch (e) {
          reject(e);
        }
      });
      res.on('error', reject);
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error(timeoutMsg(url))));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function sfetchJson(provider, url, init = {}) {
  const method = String(init.method || 'GET').toUpperCase();
  const headers = { 'User-Agent': UA, Accept: 'application/json', ...(init.headers || {}) };
  if (method !== 'GET' || Object.keys(headers).some((k) => /^(origin|referer)$/i.test(k))) {
    return netRequestJson(provider, url, method, headers, init.body);
  }
  // GET 遇到斷線、逾時、HTTP 429/5xx 自動重試
  return withRetry(() => {
    const ac = new AbortController();
    return withTimeout((async () => {
      const r = await ses(provider).fetch(url, { ...init, credentials: 'include', headers, signal: ac.signal });
      if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
      scheduleFlush(provider); // 官方 API 可能換發 cookie
      return r.json();
    })(), REQUEST_TIMEOUT_MS, timeoutMsg(url), () => ac.abort());
  });
}

const flushTimers = {};
function scheduleFlush(provider) {
  clearTimeout(flushTimers[provider]);
  flushTimers[provider] = setTimeout(() => ses(provider).cookies.flushStore().catch(() => {}), 1500);
}

async function postJson(url, body) {
  const r = await fetchWithTimeout(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) }, { timeoutMs: REQUEST_TIMEOUT_MS });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// ---------------- 鷹角：帳號 token → OAuth → 綁定角色 → u8_token ----------------

/** 從登入分區讀帳號 token（沒登入回傳 null） */
async function hgAccountToken(provider) {
  try { return await readHgToken(provider); } catch { return null; }
}

/** 同上，但連不上時丟錯：讓「離線」和「沒登入」分得開 */
async function readHgToken(provider) {
  let j;
  try {
    j = await sfetchJson(provider, PROVIDERS[provider].tokenUrl);
  } catch (e) {
    if (e.status) return null; // 官方有回應（401 等）＝沒登入
    throw e;
  }
  const t = j?.data?.content || j?.data?.token;
  return (j.code === 0 || j.status === 0) && t ? t : null;
}

async function hgOAuth(provider, accountToken) {
  const j = await postJson(`https://as.${provider}.com/user/oauth2/v2/grant`, { token: accountToken, appCode: PROVIDERS[provider].appCode, type: 1 });
  if (j.status !== 0 || !j.data?.token) throw new Error('鷹角帳號授權失敗，請重新登入');
  return j.data.token;
}

/** 登入帳號底下的終末地角色 */
async function hgRoles(provider) {
  const acc = await readHgToken(provider);
  if (!acc) return null;
  const oauth = await hgOAuth(provider, acc);
  const q = new URLSearchParams({ token: oauth, appCode: 'endfield' });
  const r = await retryFetch(`https://binding-api-account-prod.${provider}.com/account/binding/v1/binding_list?${q}`, { headers: { 'User-Agent': UA } });
  const j = await r.json();
  if (j.status !== 0) throw new Error('讀取終末地角色失敗');
  const app = (j.data?.list || []).find((x) => x.appCode === 'endfield') || j.data?.list?.[0];
  const roles = [];
  for (const b of app?.bindingList || []) {
    for (const role of b.roles || []) {
      roles.push({ uid: String(b.uid), roleId: String(role.roleId), name: role.nickName || '', serverId: String(role.serverId), server: role.serverName || '', level: role.level });
    }
  }
  return { oauth, roles };
}

/** 換取某個角色的 u8_token（給 ef-webview 紀錄 API 用） */
async function hgU8Token(provider, uid, oauth) {
  const j = await postJson(`https://binding-api-account-prod.${provider}.com/account/binding/v1/u8_token_by_uid`, { uid, token: oauth });
  if (!j?.data?.token) throw new Error('換取遊戲憑證失敗，請重新登入');
  return j.data.token;
}

// ---------------- HoYoLAB：登入 cookie → 角色 → 產生調頻紀錄 authkey ----------------

/** HoYoLAB 帳號底下某個遊戲的角色（gameBiz：nap_global 絕區零、hkrpg_global 星鐵） */
async function hoyoRoles(gameBiz = 'nap_global') {
  try { return await queryHoyoRoles(gameBiz); } catch { return null; }
}

/** 同上，但每個網址都連不上時丟錯（回 null 只代表沒登入） */
async function queryHoyoRoles(gameBiz) {
  const provider = hoyoProviderFor(gameBiz);
  let offline = null;
  for (const base of PROVIDERS[provider].bindingBases) {
    try {
      const j = await sfetchJson(provider, `${base}/account/binding/api/getUserGameRolesByCookieToken?game_biz=${gameBiz}`);
      if (j.retcode === 0) {
        return (j.data?.list || []).map((r) => ({ uid: String(r.game_uid), name: r.nickname || '', region: r.region, server: r.region_name || r.region, level: r.level, base, gameBiz, provider }));
      }
      if (j.retcode === -100 || /login|登入|登录/i.test(j.message || '')) return null;
    } catch (e) {
      if (!e.status) offline = e;
    }
  }
  if (offline) throw offline;
  return null;
}

async function hoyoAuthKey(role) {
  const j = await sfetchJson(role.provider || hoyoProviderFor(role.gameBiz), `${role.base}/account/binding/api/genAuthKeyByCookieToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ game_biz: role.gameBiz || 'nap_global', region: role.region, game_uid: role.uid, auth_appid: 'webview_gacha' }),
  });
  if (j.retcode !== 0 || !j.data?.authkey) throw new Error(`產生抽卡紀錄憑證失敗（${j.retcode}：${j.message || ''}）`);
  return { authkey: j.data.authkey, authkey_ver: String(j.data.authkey_ver || 1), sign_type: String(j.data.sign_type || 2) };
}

/**
 * HoYoLAB 官方「調頻查詢工具」的統計資料（所有版本，不受 6 個月紀錄限制）
 *   index          → 各類型總抽數、S 數、目前保底、有資料的版本
 *   hist_pool_stat → 每個版本每期卡池的 S 紀錄（含 is_up、出貨抽數、圖示）
 *   cur_pool_stat  → 目前開放的卡池（UP 項目、起訖時間）
 */
async function hoyoOfficial(role) {
  const base = 'https://sg-act-public-api.hoyolab.com/event/nap_gacha_record/api/zzz';
  const key = await hoyoAuthKey(role);
  const q0 = { authkey: key.authkey, authkey_ver: key.authkey_ver, sign_type: key.sign_type, lang: 'zh-tw', region: role.region, game_biz: 'nap_global', uid: role.uid };
  const get = async (ep, extra = {}) => {
    const j = await sfetchJson('hoyolab', `${base}/${ep}?${new URLSearchParams({ ...q0, ...extra })}`);
    if (j.retcode !== 0) throw new Error(`HoYoLAB ${ep}：${j.retcode} ${j.message || ''}`);
    return j.data || {};
  };
  const index = await get('index');
  const types = {};
  for (const t of index.type_stats || []) {
    const hist = [];
    const vers = t.has_data_vers || [];
    for (let i = 0; i < vers.length; i += 8) {
      const d = await get('hist_pool_stat', { gacha_type: t.gacha_type, vers: vers.slice(i, i + 8).join(',') });
      hist.push(...(d.list || []));
    }
    const cur = (await get('cur_pool_stat', { gacha_type: t.gacha_type }).catch(() => ({}))).list || [];
    types[t.gacha_type] = { stat: t, hist, cur };
  }
  return { fetchedAt: Date.now(), index: { total: Number(index.total_gacha_count) || 0, s: Number(index.total_s_count) || 0, curVer: index.cur_ver, tickets: index.cur_tickets || [] }, types };
}

// ---------------- 登入視窗 / 狀態 ----------------

/** gameBiz：HoYoLAB 要查哪個遊戲的角色（同一個帳號底下星鐵、絕區零的 UID 不同） */
async function status(provider) {
  try {
    if (isHoyo(provider)) {
      const roles = await queryHoyoRoles(PROVIDERS[provider].gameBiz);
      return roles ? { loggedIn: true, roles } : { loggedIn: false };
    }
    const r = await hgRoles(provider);
    return r ? { loggedIn: true, roles: r.roles } : { loggedIn: false };
  } catch (e) {
    return { loggedIn: false, error: e.message };
  }
}

/** 開官方登入頁，登入成功（或使用者關閉視窗）後結束 */
/**
 * 鷹角：帳號 token 要能換到授權才算登入（改密碼後 cookie 裡的舊 token 還在，但已失效）
 * 回傳 'none' 沒有 token、'ok'、'invalid' 官方拒絕、'unknown' 連不上
 */
async function hgTokenState(provider) {
  const acc = await hgAccountToken(provider);
  if (!acc) return 'none';
  try {
    const j = await postJson(`https://as.${provider}.com/user/oauth2/v2/grant`, { token: acc, appCode: PROVIDERS[provider].appCode, type: 1 });
    return j.status === 0 && j.data?.token ? 'ok' : 'invalid';
  } catch { return 'unknown'; }
}

async function openLogin(provider, parent) {
  const p = PROVIDERS[provider];
  if (!p) throw new Error('不支援的帳號類型');
  // 舊登入已失效（例如改了密碼）：先清掉，否則官方頁一直顯示「登入狀態已失效」，而且舊 token 會讓視窗誤判已登入自己關掉
  if (!isHoyo(provider) && (await hgTokenState(provider)) === 'invalid') {
    await ses(provider).clearStorageData().catch(() => {});
  }
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 520, height: 760, parent, modal: false, autoHideMenuBar: true,
      title: `登入 ${p.label}（官方頁面）`,
      webPreferences: { partition: p.partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      // Chromium 預設約 30 秒才把 cookie 寫回磁碟：登入後馬上關掉 ModHub 會遺失登入，所以立刻寫入
      ses(provider).cookies.flushStore().catch(() => {});
      if (!win.isDestroyed()) win.close();
      resolve(ok);
    };
    // 只允許官方網域與第三方登入（Google / Apple / Facebook / X）的彈出視窗，同樣留在這個獨立分區
    const ALLOWED = /^https:\/\/([a-z0-9-]+\.)*(gryphline|hypergryph|hoyolab|hoyoverse|mihoyo|google|apple|facebook|twitter|x)\.com\//i;
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (!ALLOWED.test(url)) return { action: 'deny' };
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: win, width: 520, height: 700, autoHideMenuBar: true,
          webPreferences: { partition: p.partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      };
    });
    win.loadURL(p.loginUrl);
    // 輪詢是否已登入：鷹角查帳號 token 並確認能換到授權，HoYoLAB 查角色列表
    const timer = setInterval(async () => {
      if (win.isDestroyed()) return finish(false);
      const ok = isHoyo(provider) ? Boolean(await hoyoRoles(p.gameBiz)) : (await hgTokenState(provider)) === 'ok';
      if (ok) finish(true);
    }, 2000);
    win.on('closed', () => finish(false));
  });
}

const logoutListeners = [];
/** 使用者自己登出時通知其他模組（簽到要分得出「登出」和「登入過期」） */
const onLogout = (fn) => logoutListeners.push(fn);

async function logout(provider) {
  await ses(provider).clearStorageData();
  await ses(provider).cookies.flushStore().catch(() => {});
  for (const fn of logoutListeners) { try { fn(provider); } catch (e) { console.warn('登出後的處理失敗：', e); } }
  return true;
}

/** 關閉程式前把所有登入分區的 cookie 寫回磁碟 */
function flushAll() {
  return Promise.all(Object.keys(PROVIDERS).map((p) => ses(p).cookies.flushStore().catch(() => {})));
}

/** 用某個遊戲的 HoYoLAB 登入分區送出請求（給其他模組用，例如養成同步） */
function hoyoFetchJson(url, init, gameBiz = 'nap_global') {
  return sfetchJson(hoyoProviderFor(gameBiz), url, { ...init, headers: { 'x-rpc-language': 'zh-tw', ...(init?.headers || {}) } });
}

/**
 * 送到 *.hoyoverse.com 的請求（例如兌換碼）：HoYoLAB 登入的 cookie 都在 .hoyolab.com 底下，
 * 瀏覽器不會自動帶過去，所以把登入分區裡的 HoYoLAB cookie 明確放進 Cookie 標頭
 */
async function hoyoCookieFetchJson(url, init = {}, gameBiz = 'nap_global') {
  const provider = hoyoProviderFor(gameBiz);
  const all = await ses(provider).cookies.get({});
  const byName = new Map();
  for (const c of all) if (/hoyolab\.com$|hoyoverse\.com$/i.test(String(c.domain || ''))) byName.set(c.name, c.value);
  if (![...byName.keys()].some((k) => /ltoken|cookie_token/i.test(k))) throw new Error('還沒登入 HoYoLAB');
  const headers = { 'User-Agent': UA, Accept: 'application/json', ...(init.headers || {}), Cookie: [...byName].map(([k, v]) => `${k}=${v}`).join('; ') };
  return netRequestJson(provider, url, String(init.method || 'GET').toUpperCase(), headers, init.body);
}

/** 在隱藏的官方頁面（如 act.hoyolab.com）執行需要完整瀏覽器環境與同站 Cookie 的請求 */
async function withHoyoPage(gameBiz, pageUrl, fn) {
  const provider = hoyoProviderFor(gameBiz);
  const win = new BrowserWindow({
    show: false,
    webPreferences: { partition: PROVIDERS[provider].partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  try {
    await withTimeout(win.loadURL(pageUrl), PAGE_TIMEOUT_MS, `官方頁面載入逾時（${new URL(pageUrl).hostname} 超過 ${PAGE_TIMEOUT_MS / 1000} 秒）`);
    await new Promise((r) => setTimeout(r, 1200));
    const pageFetchJson = async (url, init = {}) => {
      const method = String(init.method || 'GET').toUpperCase();
      const headers = { Accept: 'application/json', 'x-rpc-lang': 'zh-tw', 'x-rpc-language': 'zh-tw', ...(init.headers || {}) };
      delete headers.Origin;
      delete headers.origin;
      delete headers.Referer;
      delete headers.referer;
      // 頁面裡的 fetch 卡住時 executeJavaScript 不會自己結束；逾時後 finally 會關掉隱藏視窗
      const res = await withTimeout(win.webContents.executeJavaScript(
        `(async () => {
          const r = await fetch(${JSON.stringify(url)}, {
            method: ${JSON.stringify(method)},
            credentials: 'include',
            headers: ${JSON.stringify(headers)},
            body: ${init.body != null ? JSON.stringify(String(init.body)) : 'undefined'},
            signal: AbortSignal.timeout(${REQUEST_TIMEOUT_MS})
          });
          const text = await r.text();
          return { ok: r.ok, status: r.status, text };
        })()`,
      ), REQUEST_TIMEOUT_MS + 2000, timeoutMsg(url));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      scheduleFlush(provider);
      return JSON.parse(res.text);
    };
    return await fn(pageFetchJson);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

module.exports = { PROVIDERS, isHoyo, hoyoProviderFor, flushAll, status, openLogin, logout, onLogout, hgAccountToken, hgRoles, hgU8Token, hoyoRoles, hoyoAuthKey, hoyoOfficial, hoyoFetchJson, hoyoCookieFetchJson, withHoyoPage };
