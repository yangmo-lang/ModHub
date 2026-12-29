// 原神 祈願紀錄
// 取得 authkey 的方式和星鐵相同：玩家在遊戲內開啟「祈願 → 歷史紀錄」後，
//   GenshinImpact_Data（國服 YuanShen_Data）/webCaches/<版本>/Cache/Cache_Data/data_2 會留下含 authkey 的網址，
//   或由使用者貼上網址；也可以用 HoYoLAB 登入產生 authkey（官方拒絕時改用遊戲內連結）。
// API：/gacha_info/api/getGachaLog。角色活動祈願用 gacha_type=301 查詢時會一併回傳「角色活動祈願-2」（400）的紀錄，共用保底。
// 原神的紀錄沒有卡池 id（gacha_id），卡池分期在圖像化總覽依時間對照 BannerHistory。authkey 只在記憶體中使用。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { UA, retryFetch } = require('../net.cjs');
const { humanize } = require('../err-text.cjs');
const { toTw } = require('../characters.cjs');

const POOLS = [
  { gacha: 301, key: 'gi:301', label: '角色活動祈願', order: 1, pityMax: 90, limited: true, also: ['400'] },
  { gacha: 302, key: 'gi:302', label: '武器活動祈願', order: 2, pityMax: 80, limited: true },
  { gacha: 500, key: 'gi:500', label: '集錄祈願', order: 3, pityMax: 90, optional: true },
  { gacha: 200, key: 'gi:200', label: '常駐祈願', order: 4, pityMax: 90 },
  { gacha: 100, key: 'gi:100', label: '新手祈願', order: 5, pityMax: 90 },
];
/** 紀錄的 gacha_type（含 400）→ 卡池 */
const poolOfType = (t) => POOLS.find((p) => String(p.gacha) === String(t) || (p.also || []).includes(String(t))) || null;
const API_HOST = { hk4e_global: 'public-operation-hk4e-sg.hoyoverse.com', hk4e_cn: 'public-operation-hk4e.mihoyo.com' };
const OFFICIAL_PAGE = null; // 原神沒有網頁版的祈願紀錄

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** 遊戲資料夾：XXMI 設定 → 玩家日誌 → （找不到就沒有） */
function findGameDataDirs(xxmiRoot) {
  const dirs = new Set();
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(xxmiRoot, 'XXMI Launcher Config.json'), 'utf8'));
    const folder = cfg?.Importers?.GIMI?.Importer?.game_folder;
    if (folder) for (const d of ['GenshinImpact_Data', 'YuanShen_Data']) dirs.add(path.join(folder, d));
  } catch {}
  for (const sub of ['miHoYo/Genshin Impact', 'miHoYo/原神']) {
    for (const log of ['output_log.txt', 'output_log.txt.last']) {
      try {
        const text = fs.readFileSync(path.join(os.homedir(), 'AppData', 'LocalLow', ...sub.split('/'), log), 'utf8');
        const m = /([A-Z]:[\\/][^\r\n]*?(?:GenshinImpact|YuanShen)_Data)/i.exec(text);
        if (m) dirs.add(path.normalize(m[1]));
      } catch {}
    }
  }
  return [...dirs].filter((d) => fs.existsSync(d));
}

/** 判斷是不是原神祈願紀錄的 authkey 網址 */
function parseAuthUrl(url) {
  let u;
  try { u = new URL(String(url).trim()); } catch { return null; }
  const p = u.searchParams;
  if (!p.get('authkey')) return null;
  const biz = p.get('game_biz') || (/mihoyo\.com$/.test(u.host) ? 'hk4e_cn' : /hk4e|hoyoverse|hoyolab/.test(u.host) ? 'hk4e_global' : '');
  if (!/^hk4e_/.test(biz)) return null;
  const isGacha = p.get('auth_appid') === 'webview_gacha' || /gacha/i.test(u.pathname + u.hash);
  if (!isGacha) return null;
  return {
    authkey: p.get('authkey'),
    authkey_ver: p.get('authkey_ver') || '1',
    sign_type: p.get('sign_type') || '2',
    game_biz: biz,
    region: p.get('region') || '',
    lang: /_cn$/.test(biz) ? 'zh-cn' : 'zh-tw', // 國服只有簡體；存的時候會轉繁體
    host: API_HOST[biz] || API_HOST.hk4e_global,
  };
}

/** 從網頁快取找最新的祈願紀錄網址（新版本資料夾、檔案後段優先），去掉重複的 authkey */
function findFromCache(dataDirs) {
  const cands = [];
  for (const d of dataDirs) {
    const wc = path.join(d, 'webCaches');
    if (!fs.existsSync(wc)) continue;
    for (const v of fs.readdirSync(wc)) {
      const f = path.join(wc, v, 'Cache', 'Cache_Data', 'data_2');
      if (!fs.existsSync(f)) continue;
      const text = fs.readFileSync(f).toString('latin1');
      const urls = text.match(/https:\/\/[a-z0-9.-]+\/[^\0\s"'<>]*authkey=[^\0\s"'<>]*/g) || [];
      urls.forEach((url, i) => {
        const a = parseAuthUrl(url);
        if (a) cands.push({ ...a, mtime: fs.statSync(f).mtimeMs, pos: i });
      });
    }
  }
  cands.sort((a, b) => b.mtime - a.mtime || b.pos - a.pos);
  const seen = new Set();
  return cands.filter((c) => (seen.has(c.authkey) ? false : (seen.add(c.authkey), true)));
}

// 官方 API 會限速（retcode -110 visit too frequently）：每個請求至少間隔 RATE.gap，
// 被限速時依序等 backoff、2×backoff… 再重試
const RATE = { gap: 900, backoff: 2000, retries: 4 };
let lastAt = 0;
async function throttle() {
  const wait = lastAt + RATE.gap + Math.random() * RATE.gap * 0.3 - Date.now();
  if (wait > 0) await delay(wait);
  lastAt = Date.now();
}

async function call(auth, pool, endId, size = 20) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await callOnce(auth, pool, endId, size);
    } catch (e) {
      if (!e.rateLimited || attempt >= RATE.retries) throw e;
      await delay(RATE.backoff * 2 ** attempt);
    }
  }
}

async function callOnce(auth, pool, endId, size) {
  await throttle();
  const q = new URLSearchParams({
    authkey_ver: auth.authkey_ver, sign_type: auth.sign_type, auth_appid: 'webview_gacha',
    authkey: auth.authkey, lang: auth.lang || 'zh-tw', game_biz: auth.game_biz,
    init_type: String(pool.gacha), gacha_type: String(pool.gacha), page: '1', size: String(size), end_id: String(endId || 0),
  });
  if (auth.region) q.set('region', auth.region);
  const ep = 'getGachaLog';
  const r = await retryFetch(`https://${auth.host}/gacha_info/api/${ep}?${q}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (j.retcode !== 0) {
    const expired = j.retcode === -101 || j.retcode === -100 || /authkey/i.test(j.message || '');
    const rateLimited = j.retcode === -110 || /too frequently/i.test(j.message || '');
    const detail = `（${ep} gacha_type=${pool.gacha}：${j.retcode} ${j.message || ''}）`;
    const e = new Error(rateLimited
      ? `請求太頻繁，被官方暫時限制，請等 1～2 分鐘後再更新${detail}`
      : expired
        ? (auth.via === 'account' ? `HoYoLAB 產生的祈願紀錄憑證被拒絕，請改用「從遊戲更新」：在遊戲內開啟「祈願 → 歷史紀錄」後回來按${detail}` : `祈願紀錄連結已過期，請在遊戲內開啟「祈願 → 歷史紀錄」後，馬上回來按「從遊戲更新」${detail}`)
        : `原神 API 錯誤${detail}`);
    e.expired = expired && !rateLimited;
    e.rateLimited = rateLimited;
    e.api = true; // 官方有回應，不是連線問題
    throw e;
  }
  return j.data || {};
}

/** 試每一個候選 authkey，回傳第一個有效的 */
async function pickValid(cands) {
  let lastErr = null;
  for (const c of cands.slice(0, 6)) {
    try {
      await call(c, POOLS[3], 0, 1);
      return c;
    } catch (e) {
      if (e.rateLimited) throw e; // 限速時換下一個連結也一樣，直接回報
      lastErr = e;
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

const tierOf = (rank) => (Number(rank) >= 5 ? 'top' : Number(rank) === 4 ? 'mid' : 'low');

/** 時間是伺服器當地時間（亞服 / 港澳台服 / 國服 UTC+8、美服 UTC-5、歐服 UTC+1） */
const TZ = { os_usa: '-05:00', os_euro: '+01:00' };

function norm(x, pool, region) {
  const type = String(x.gacha_type || pool.gacha);
  return {
    id: String(x.id),
    pool: pool.key,
    poolName: type === '400' ? '角色活動祈願-2' : pool.label,
    gachaType: type,
    bannerId: String(x.gacha_id || ''),
    bannerName: '',
    name: toTw(x.name || ''),
    itemId: String(x.item_id || ''),
    kind: x.item_type || '',
    rarity: Number(x.rank_type) || 0,
    rarityLabel: x.rank_type ? `${x.rank_type}★` : '',
    tier: tierOf(x.rank_type),
    time: Date.parse(String(x.time || '').replace(' ', 'T') + (TZ[region] || '+08:00')) || 0,
    timeText: x.time || '',
    uid: String(x.uid || ''),
  };
}

/** @param opts.knownPools Set<池 key>：本機已經有紀錄的池 */
async function fetchRecords(auth, known = new Set(), onProgress, { knownPools } = {}) {
  const out = [];
  const warnings = [];
  let uid = '';
  for (const pool of POOLS) {
    const got = [];
    let failed = false;
    let endId = 0;
    for (let guard = 0; guard < 1000; guard++) {
      onProgress?.({ stage: pool.label, count: out.length + got.length });
      let data;
      try {
        data = await call(auth, pool, endId);
      } catch (e) {
        // 集錄祈願在舊版本可能不存在：只有它失敗時略過（過期、限速照樣回報）
        if (!pool.optional || e.expired || e.rateLimited) throw e;
        failed = true;
        // 官方一開始就不認得、本機也沒有這一池的紀錄：多半是這個帳號沒有這一池，不用提醒
        if (!e.api || got.length || knownPools?.has(pool.key)) warnings.push(`${pool.label}讀取失敗，這次沒有更新這一池，其他卡池已更新（${humanize(e)}）`);
        break;
      }
      const list = data.list || [];
      if (!list.length) break;
      const fresh = list.filter((x) => !known.has(String(x.id)));
      got.push(...fresh.map((x) => norm(x, poolOfType(x.gacha_type) || pool, auth.region)));
      uid = uid || String(list[0].uid || '');
      if (fresh.length < list.length) break;
      endId = list[list.length - 1].id;
    }
    // 抓到一半的不留：下次遇到已有的紀錄就會停，更早的那幾頁會永遠漏掉
    if (!failed) out.push(...got);
  }
  return { records: out, uid, region: auth.region, ...(warnings.length ? { warning: warnings.join('；') } : {}) };
}

/** 用每個池 1 筆的請求找出 uid（沒有任何紀錄就回傳空字串） */
async function probeUid(auth) {
  for (const pool of POOLS) {
    const data = await call(auth, pool, 0, 1).catch((e) => { if (pool.optional && !e.expired && !e.rateLimited) return {}; throw e; });
    if (data.list?.length) return String(data.list[0].uid || '');
  }
  return '';
}

function rulesFor() {
  return Object.fromEntries(POOLS.map((p) => [p.key, { label: p.label, order: p.order, pityMax: p.pityMax }]));
}

module.exports = { POOLS, poolOfType, OFFICIAL_PAGE, RATE, findGameDataDirs, parseAuthUrl, findFromCache, pickValid, probeUid, fetchRecords, rulesFor, norm };
