// 終末地圖鑑：用隱藏視窗打開官方 wiki，讀取頁面已載入的資料
// （wiki 的 API 需要網頁簽名，直接讀頁面資料最穩定）
// 兩個站是同一套程式：SKPORT（國際服，官方繁中，新幹員較早出現）、森空島（國服，簡體，另有裝扮與情報）
const { BrowserWindow } = require('electron');

const URL = 'https://wiki.skland.com/endfield?header=0';
const SKPORT_URL = 'https://wiki.skport.com/endfield?header=0';
const DETAIL = (main, sub, id, skport = false) => (skport
  ? `https://wiki.skport.com/endfield/detail?mainTypeId=${main}&subTypeId=${sub}&gameEntryId=${id}`
  : `https://wiki.skland.com/endfield/detail?mainTypeId=${main}&subTypeId=${sub}&gameEntryId=${id}`);

// 在頁面內執行：從 __CHIMERA_STORE__ 找出目錄、篩選標籤、卡池、活動（目錄 1:1 是幹員，每種語言都一樣）
const EXTRACT = `(() => {
  const store = window.__CHIMERA_STORE__;
  if (!store || !store.dataMap) return null;
  const out = { lang: document.documentElement.lang, catalogs: [], tagTrees: {}, charPools: null, weaponPools: null, activities: null, banners: null };
  const seen = new Set();
  const captionText = (cap) => (Array.isArray(cap) ? cap.map((c) => (c && c.text && c.text.text) || '').join('').trim() : '');
  const walk = (o, d) => {
    if (!o || typeof o !== 'object' || d > 9 || seen.has(o)) return;
    seen.add(o);
    if (Array.isArray(o.catalogList)) {
      for (const main of o.catalogList) {
        for (const sub of main.typeSub || []) {
          if (!Array.isArray(sub.items) || !sub.items.length) continue;
          if (out.catalogs.some((c) => c.mainId === main.id && c.subId === sub.id)) continue;
          out.catalogs.push({
            mainId: main.id, main: main.name, subId: sub.id, sub: sub.name,
            items: sub.items.map((it) => ({
              id: it.itemId, name: it.name, tagIds: it.tagIds || [], publishedAt: Number(it.publishedAtTs || 0) * 1000,
              cover: it.brief && it.brief.cover, dotType: it.brief && it.brief.dotType,
              caption: captionText(it.caption).slice(0, 1200),
            })),
          });
        }
      }
    }
    if (Array.isArray(o.sidebar)) {
      for (const main of o.sidebar) for (const sub of main.typeSub || []) {
        if (Array.isArray(sub.filterTagTree) && sub.filterTagTree.length) out.tagTrees[main.id + ':' + sub.id] = sub.filterTagTree;
      }
    }
    if (!out.charPools && Array.isArray(o.charPoolList)) out.charPools = o.charPoolList;
    if (!out.weaponPools && Array.isArray(o.weaponPoolList)) out.weaponPools = o.weaponPoolList;
    if (!out.activities && Array.isArray(o.activityList)) out.activities = o.activityList;
    if (!out.banners && Array.isArray(o.bannerList)) out.banners = o.bannerList;
    for (const k of Object.keys(o)) { const v = o[k]; if (v && typeof v === 'object') walk(v, d + 1); }
  };
  walk(store.dataMap, 0);
  if (!out.catalogs.some((c) => c.mainId === '1' && c.subId === '1')) return null;
  return JSON.parse(JSON.stringify(out));
})()`;

let cache = null; // { at, data, ttl }；只讀到一站的只留一下子
let loading = null; // 正在讀的那一次：同時要的共用，不要開好幾個隱藏視窗

const GRACE_MS = 4000;
const ASK_MS = 3000; // 剛好在換頁時送出的執行不會有回應：等一下就再問
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 每一步都可能沒有回應：不管卡在哪裡，到時限就丟錯 */
async function within(job, ms, name) {
  job.catch(() => {}); // 時限先到的話，之後的錯誤沒有人接
  let timer;
  try {
    return await Promise.race([job, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`讀取 ${name} 逾時`)), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** timeoutMs 是全部加起來的上限：頁面有一張圖一直載不完，loadURL 就不會結束，所以不等它，資料出現就好 */
async function loadSite(url, { timeoutMs, ...opts }) {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: opts.partition },
  });
  try {
    return await within(readSite(win, url, { timeoutMs, ...opts }), timeoutMs + 1000, opts.name);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

async function readSite(win, url, { timeoutMs, langs, name }) {
  if (!langs) return await readPage(win, url, { timeoutMs, name });
  // 網頁照瀏覽器語言決定顯示哪種文字：不跟著 Windows 的語言走。第一種是要用的，其他的只拿名字
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  await win.loadURL('about:blank'); // 還沒開過頁面的視窗，下面的指令不會有回應
  const speak = (lang) => dbg.sendCommand('Emulation.setUserAgentOverride', { userAgent: win.webContents.getUserAgent(), acceptLanguage: lang });
  const t0 = Date.now();
  await speak(langs[0]);
  const data = await readPage(win, url, { timeoutMs, name, lang: 'zh-Hant', events: false });
  data.names = {};
  for (const lang of langs.slice(1)) {
    try {
      const ms = Math.max(0, Math.min(15000, timeoutMs - (Date.now() - t0)));
      const other = await within(speak(lang).then(() => readPage(win, url, { timeoutMs: ms, name, lang: lang.slice(0, 2), quick: true })), ms, name);
      data.names[lang] = Object.fromEntries(other.catalogs.filter((c) => /^(幹員|武器)$/.test(data.catalogs.find((x) => x.mainId === c.mainId && x.subId === c.subId)?.sub || '')).flatMap((c) => c.items.map((it) => [`${c.subId}:${it.id}`, it.name])));
    } catch { /* 沒有英文名不影響圖鑑 */ }
  }
  return data;
}

/** 打開網頁，等資料出現；quick：有目錄就好，不等卡池和活動 */
async function readPage(win, url, { timeoutMs, name, lang = '', quick = false, events = true }) {
  const t0 = Date.now();
  const left = () => Math.max(0, timeoutMs - (Date.now() - t0));
  let failed = null;
  win.loadURL(url).catch((e) => { if (e.code !== 'ERR_ABORTED') failed = e; }); // 網頁自己轉址不算失敗
  let last = null;
  let since = 0; // 目錄出現的時間
  while (left()) {
    if (failed) throw failed;
    // webContents.executeJavaScript 會等整頁載完才執行，mainFrame 的不會
    const r = await Promise.race([Promise.resolve().then(() => win.webContents.mainFrame.executeJavaScript(EXTRACT, true)).catch(() => null), wait(Math.min(ASK_MS, left()))]);
    // 卡池 / 活動是另外載入的，等它們也出現（最多再等幾秒）
    // 換語言重新打開時，舊頁面可能還在：網頁標的語言對了才算
    if (r && (!lang || String(r.lang || '').startsWith(lang))) {
      last = r;
      since ||= Date.now();
      // 三個清單一開始都是空的，資料晚幾秒才進來：有內容才算到齊，真的是空的等 GRACE_MS 就好（events：這一站的活動要不要等）
      const full = r.charPools?.length && r.weaponPools?.length && (!events || r.activities?.length);
      const settled = r.charPools && r.weaponPools && r.activities && Date.now() - since > GRACE_MS;
      // 情報資訊要在頁面上互動才會載入，不等它；有抓到就顯示
      if (quick || full || settled || Date.now() - t0 > timeoutMs / 2) break;
    }
    await wait(Math.min(800, left()));
  }
  if (!last) throw new Error(`讀取 ${name} 逾時`);
  return last;
}

const PART_MS = 2 * 60 * 1000;
const cached = (maxAgeMs) => cache && Date.now() - cache.at < Math.min(maxAgeMs, cache.ttl);
let cnLoading = null;
/** 只讀森空島；正在讀就共用 */
const loadCn = (timeoutMs = 45000) => (cnLoading ??= loadSite(URL, { timeoutMs, partition: 'skland-wiki', name: '森空島 wiki' }).finally(() => { cnLoading = null; }));

/**
 * 兩個站一起讀 → 森空島的資料，另外帶 skport（讀不到就沒有）。
 * 只有森空島讀不到時，目錄是空的、missing 記原因；兩邊都讀不到才丟錯
 */
async function loadWiki({ timeoutMs = 45000, maxAgeMs = 10 * 60 * 1000 } = {}) {
  if (cached(maxAgeMs)) return cache.data;
  // SKPORT 只是補充：連不上的地方（例如中國）不要跟著等到底
  loading ??= (async () => {
    const [cn, intl] = await Promise.allSettled([
      loadCn(timeoutMs),
      loadSite(SKPORT_URL, { timeoutMs: Math.min(timeoutMs, 25000), partition: 'skport-wiki', langs: ['zh-TW', 'en-US'], name: 'SKPORT wiki' }),
    ]);
    if (cn.status === 'rejected' && intl.status === 'rejected') throw cn.reason;
    const base = cn.value || { catalogs: [], tagTrees: {}, charPools: null, weaponPools: null, activities: null, banners: null, missing: cn.reason.message };
    const data = { ...base, skport: intl.value || null };
    cache = { at: Date.now(), data, ttl: cn.value && intl.value ? Infinity : PART_MS };
    return data;
  })().finally(() => { loading = null; });
  return loading;
}

/** 給角色圖鑑用（相容舊介面）：干員清單 + 篩選標籤 */
async function loadEndfield() {
  // 本機 MOD 的角色分類要簡中名，只用森空島的：不必等 SKPORT
  const w = cached(10 * 60 * 1000) && !cache.data.missing ? cache.data : await loadCn();
  const ops = w.catalogs.find((c) => c.sub === '干员');
  const tagTree = w.tagTrees[`${ops.mainId}:${ops.subId}`] || Object.values(w.tagTrees).find((t) => t.some((g) => g.name === '星级'));
  return {
    items: ops.items.map((it) => ({ itemId: it.id, name: it.name, tagIds: it.tagIds, brief: { name: it.name, cover: it.cover, dotType: it.dotType } })),
    tagTree,
  };
}

module.exports = { loadWiki, loadEndfield, DETAIL };
