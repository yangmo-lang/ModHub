// 攻略影片視窗：網址判斷、搜尋字、記住上次看的網頁（只認 YouTube 與 Bilibili）
export const VIDEO_KEY = 'modhub.video';
export const VIDEO_RECENT_KEY = 'modhub.videoRecent';
export const VIDEO_RATE_KEY = 'modhub.videoRate';
export const VIDEO_HOTKEYS = [['toggle', '顯示／隱藏'], ['play', '播放／暫停'], ['back', '退 5 秒'], ['forward', '進 5 秒'], ['lock', '鎖定／解除']];
const HOSTS = { youtube: ['youtube.com', 'youtu.be'], bilibili: ['bilibili.com', 'b23.tv'] };
const SITE_IDS = Object.keys(HOSTS);

const parse = (url) => { try { return new URL(url); } catch { return null; } };

/** 網址屬於哪個網站；不是允許的網站回 null */
export function siteOf(url) {
  const u = parse(url);
  if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
  return SITE_IDS.find((id) => HOSTS[id].some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) || null;
}

/** 是不是影片頁（只有影片頁才記起來，搜尋結果不記） */
export function isVideoPage(url) {
  const site = siteOf(url);
  if (!site) return false;
  const u = parse(url);
  if (u.hostname === 'youtu.be' || u.hostname === 'b23.tv') return u.pathname.length > 1;
  if (site === 'youtube') return (u.pathname === '/watch' && u.searchParams.has('v')) || /^\/(shorts|live)\/[^/]+/.test(u.pathname);
  return /^\/([a-z]{2}(-[a-z]+)?\/)?(video|bangumi\/play)\/[^/]+/i.test(u.pathname); // 前面可能有語言：/zh-Hans/video/…
}

/** 同一支影片（網址上的時間、來源參數不同也算） */
export function sameVideo(a, b) {
  const id = (url) => { const u = isVideoPage(url) && parse(url); return u && (u.searchParams.get('v') || `${u.pathname.replace(/\/$/, '')}?${u.searchParams.get('p') || ''}`); };
  return Boolean(id(a)) && id(a) === id(b);
}

/** 記住看到哪裡：把秒數放進網址的 t（兩個網站都認得），下次從那裡開始；快看完了就拿掉。不用記的回 null */
export function withTime(url, time, duration) {
  if (!isVideoPage(url) || !Number.isFinite(duration) || !(time >= 30)) return null; // 直播沒有長度
  const u = parse(url);
  if (time > duration - 10) u.searchParams.delete('t');
  else u.searchParams.set('t', String(Math.floor(time)));
  return u.href;
}

const toHttps = (url) => url.replace(/^http:\/\//i, 'https://');

export const searchUrl = (site, q) => site.search.replace('{q}', () => encodeURIComponent(q));

/** 輸入框的字 → { url } 或 { error }；空字串回 null。site 是目前的網站（一般文字用它搜尋） */
export function parseVideoInput(text, site) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^BV[0-9A-Za-z]{10}$/.test(s)) return { url: `https://www.bilibili.com/video/${s}` };
  // 分享出來的「【標題】 https://b23.tv/…」：拿裡面的網址
  const inside = s.match(/https?:\/\/[^\s]+/i)?.[0];
  if (inside && siteOf(inside)) return { url: toHttps(inside) };
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
  if (hasScheme || /^([a-z0-9-]+\.)+[a-z]{2,}([/?#]\S*)?$/i.test(s)) {
    const url = hasScheme ? s : `https://${s}`;
    return siteOf(url) ? { url: toHttps(url) } : { error: '只能看 YouTube 和 Bilibili' };
  }
  return site ? { url: searchUrl(site, s) } : null;
}

// Bilibili 用簡中名稱、YouTube 依介面語言用繁中或英文
const NAMES = {
  SRMI: ['崩壞：星穹鐵道', '崩坏星穹铁道', 'Honkai: Star Rail'],
  ZZMI: ['絕區零', '绝区零', 'Zenless Zone Zero'],
  WWMI: ['鳴潮', '鸣潮', 'Wuthering Waves'],
  EFMI: ['明日方舟：終末地', '明日方舟终末地', 'Arknights: Endfield'],
  GIMI: ['原神', '原神', 'Genshin Impact'],
};

export function guideQuery(gameId, siteId, lang) {
  const [tw, cn, en] = NAMES[gameId] || [gameId, gameId, gameId];
  if (siteId === 'bilibili') return `${cn} 攻略`;
  return lang === 'en' ? `${en} guide` : `${tw} 攻略`;
}

/** { [gameId]: { url?, site? } }；讀的時候檢查，不認得的丟掉 */
export function readVideoMemory() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(VIDEO_KEY)); } catch { return {}; }
  const out = {};
  for (const [game, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    const url = typeof v?.url === 'string' && siteOf(v.url) ? toHttps(v.url) : undefined;
    const site = SITE_IDS.includes(v?.site) ? v.site : undefined;
    if (url || site) out[game] = { url, site };
  }
  return out;
}

export function saveVideoMemory(gameId, patch) {
  if (!gameId) return;
  const all = readVideoMemory();
  all[gameId] = { ...all[gameId], ...patch };
  try { localStorage.setItem(VIDEO_KEY, JSON.stringify(all)); } catch { /* 存不進去就算了 */ }
}

/** 讀取最近看過的攻略影片（每個遊戲最多保留 5 支） */
export function readRecentVideos(gameId) {
  if (!gameId) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(VIDEO_RECENT_KEY));
    const list = raw?.[gameId];
    if (!Array.isArray(list)) return [];
    return list.filter((x) => typeof x?.url === 'string' && siteOf(x.url)).slice(0, 5)
      .map((x) => ({ url: toHttps(x.url), title: String(x.title || '').slice(0, 80) }));
  } catch { return []; }
}

/** 記錄最近看過的攻略影片（每個遊戲最多保留 5 支，同一支影片更新標題與順序，並保留已記下的觀看秒數；exact：網址就是現在看到的位置，看完了沒有秒數也照記） */
export function pushRecentVideo(gameId, url, title = '', { exact = false } = {}) {
  if (!gameId || !isVideoPage(url)) return [];
  const cleanUrl = toHttps(url);
  const cleanTitle = String(title || '').replace(/\s*[-–_—]\s*(YouTube|哔哩哔哩.*|bilibili.*)$/i, '').trim().slice(0, 80);
  let all = {};
  try { const raw = JSON.parse(localStorage.getItem(VIDEO_RECENT_KEY)); if (raw && typeof raw === 'object') all = raw; } catch {}
  const prev = readRecentVideos(gameId);
  const existing = prev.find((x) => sameVideo(x.url, cleanUrl));
  const incomingHasT = Boolean(parse(cleanUrl)?.searchParams.get('t'));
  const existingHasT = Boolean(existing && parse(existing.url)?.searchParams.get('t'));
  const keepUrl = !exact && !incomingHasT && existingHasT ? existing.url : cleanUrl;
  const next = [{ url: keepUrl, title: cleanTitle || existing?.title || keepUrl }, ...prev.filter((x) => !sameVideo(x.url, cleanUrl))].slice(0, 5);
  all[gameId] = next;
  try { localStorage.setItem(VIDEO_RECENT_KEY, JSON.stringify(all)); } catch { /* 存不進去就算了 */ }
  return next;
}
