// 戰績分頁的 IPC：查詢（星鐵、絕區零走 HoYoLAB，終末地走 SKPORT／森空島）並把最後一次結果存在本機
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson, writeJsonQuiet, isObject } = require('./json-store.cjs');
const records = require('./records.cjs');
const { retryFetch } = require('./net.cjs');
const history = require('./records-history.cjs');
const miyoushe = require('./gacha/miyoushe.cjs');
const { toTw } = require('./characters.cjs');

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
    const s = p ? await login.status?.(p) : null;
    if (s?.error) throw new Error(`連不上${label}，請檢查網路後再試（${s.error}）`);
  }
}

/** 某一部分讀取失敗（例如角色清單要求驗證）時，沿用上次同一個角色的資料，不要用空白蓋掉 */
function keepPrevious(prev, next) {
  if (!next.warnings?.length || !prev?.role?.uid || prev.role.uid !== next.role?.uid) return;
  for (const [key, label] of [['characters', '角色清單'], ['challenges', '挑戰紀錄']]) {
    if (next[key]?.length || !prev[key]?.length) continue;
    next[key] = prev[key];
    next.warnings.push(`${label}沿用上次查到的資料`);
  }
}

function register(ipcMain, ctx) {
  // ctx: { userData(), emit(channel, payload) }
  const file = () => path.join(ctx.userData(), 'records.json');
  const readAll = () => readJson(file(), () => ({}), { validate: isObject, soft: true }); // 只給顯示用，要寫回去的不能用這個
  /** 存這個遊戲的結果；檔案被占用就不存：拿空的存回去會把其他遊戲的戰績洗掉。查到的結果照樣給畫面 */
  const saveResult = (gameId, result) => {
    try {
      const all = readJson(file(), () => ({}), { validate: isObject });
      keepPrevious(all[gameId], result);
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
  const saveHist = (gameId, result) => {
    const uid = String(result?.role?.uid || '');
    if (!uid || !result.challenges?.length) return;
    // 歷史暫時讀不到就先不存：蓋掉的話，官方已經查不到的舊期數就沒了
    try { readHist(); } catch (e) { console.warn('戰績歷史沒有存到：', e); return; }
    writeJsonQuiet(histFile(), history.merge(readHist(), gameId, uid, result.challenges, result.fetchedAt), { backup: true });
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
      const sigFile = path.join(ctx.userData(), 'record-signatures.json');
      const signatures = (ids) => require('./signature.cjs').hsrSignatures(ids, { file: sigFile, fetchJson: require('./net.cjs').fetchJson });
      result = await miyoushe.asCn(role, () => fetcher({ role, fetchJson, onProgress, signatures }));
      if (role.cn) result = toTwDeep({ ...result, warnings: (result.warnings || []).map(miyoushe.text), cn: true });
      result.roles = roles.map((r) => ({ uid: r.uid, name: r.name, server: r.server }));
    } else {
      let lastErr = null;
      for (const provider of ['gryphline', 'hypergryph']) {
        const accountToken = await login.hgAccountToken(provider);
        if (!accountToken) continue;
        try {
          result = await records.fetchEndfield({ provider, accountToken, http: httpJson, onProgress, roleId: opts.uid });
          result.provider = provider;
          break;
        } catch (e) { lastErr = e; }
      }
      if (!result && !lastErr) await throwIfOffline(login, ['gryphline', 'hypergryph'], '鷹角通行證');
      if (!result) throw lastErr || new Error('還沒登入鷹角通行證：請先按上方「登入」');
    }
    result.fetchedAt = Date.now();
    saveResult(gameId, result);
    saveHist(gameId, result);
    return result;
  }

  ipcMain.handle('records:get', (_e, gameId) => readAll()[gameId] || null);
  // 挑戰紀錄歷史（以前查過的每一期）；第一次打開時把現有的最後一次結果也補進去
  ipcMain.handle('records:history', (_e, gameId, uid) => {
    const last = readAll()[gameId];
    const id = String(uid || last?.role?.uid || '');
    if (!id) return [];
    if (last && String(last.role?.uid) === id && !readHist()[gameId]?.[id]) saveHist(gameId, last);
    return history.list(readHist(), gameId, id);
  });
  // 角色匯出成橫幅圖：先產生預覽（PNG 留在記憶體），再由使用者決定存檔或複製
  // ids 是畫面上目前顯示的角色（有搜尋時只匯出搜尋結果），沒給就全部；opts.group 依稀有度分段
  let lastBanner = null; // { png, name }
  let bannerSeq = 0; // 關掉預覽再開一張時，較慢的舊圖不能蓋掉新的，不然會存到別張
  ipcMain.handle('records:renderBanner', async (e, gameId, ids, opts = {}) => {
    const seq = ++bannerSeq;
    const data = readAll()[gameId];
    if (!data?.characters?.length) throw new Error('還沒有角色資料，請先查詢戰績');
    const pick = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
    const chars = pick ? data.characters.filter((c) => pick.has(String(c.id || c.name))) : data.characters;
    const { BrowserWindow } = require('electron');
    const banner = require('./records-banner.cjs');
    const { pngSize } = require('./png-stream.cjs');
    // 封面的完整立繪、原神的立繪都來自圖鑑；讀不到或太慢就用戰績自己的圖，不擋著產圖
    let shown = chars;
    if (ctx.getCodex && gameId !== 'EFMI') { // 終末地戰績附的就是完整立繪
      let timer;
      const late = new Promise((r) => { timer = setTimeout(r, CODEX_WAIT_MS); });
      const codex = await Promise.race([Promise.resolve().then(() => ctx.getCodex(gameId)).catch(() => null), late]);
      clearTimeout(timer);
      shown = banner.withCodexArt(chars, codex);
    }
    // 主視窗關了就不用產了；隱藏的產圖視窗留著會讓程式關不掉
    let hidden = null;
    const stop = () => { if (hidden && !hidden.isDestroyed()) hidden.destroy(); };
    e?.sender?.once?.('destroyed', stop);
    let out;
    try { out = await banner.renderBanner(banner.bannerHtml(data, shown, opts), { BrowserWindow, onWindow: (w) => { hidden = w; } }); } finally { e?.sender?.off?.('destroyed', stop); }
    const { png, missing } = out;
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    if (seq === bannerSeq) lastBanner = { png, name: `${opts.showName !== false && data.role?.name ? data.role.name : gameId}-${stamp}.png`.replace(/[\\/:*?"<>|]/g, '_') };
    const size = pngSize(png);
    return { dataUrl: `data:image/png;base64,${png.toString('base64')}`, width: size.width, height: size.height, count: chars.length, missing };
  });
  ipcMain.handle('records:saveBanner', async (e) => {
    if (!lastBanner) throw new Error('請先產生角色圖');
    const { BrowserWindow, dialog, nativeImage } = require('electron');
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      title: '儲存角色圖', defaultPath: lastBanner.name, filters: [{ name: 'PNG 圖片（最清楚）', extensions: ['png'] }, { name: 'JPG 圖片（檔案小，適合傳送）', extensions: ['jpg', 'jpeg'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, /\.jpe?g$/i.test(r.filePath) ? nativeImage.createFromBuffer(lastBanner.png).toJPEG(90) : lastBanner.png);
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
    // 同一個遊戲同時只查一次
    if (!running.has(gameId)) running.set(gameId, refresh(gameId, opts).catch((e) => { throw networkText(e); }).finally(() => running.delete(gameId)));
    return running.get(gameId);
  });
}

module.exports = { register, httpJson, keepPrevious, toTwDeep };
