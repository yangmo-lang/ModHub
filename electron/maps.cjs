// 內嵌互動地圖（終末地：zmdmap.com）
//
// - 網站設了 X-Frame-Options，iframe 載不進來，所以用 Electron 的 <webview>（獨立的頁面，不受限制）
// - <webview> 一律用獨立的 persist:zmdmap 分區、沙箱、無 preload，只能載入地圖網域
// - 地圖頁裡點到其他網站的連結 → 用系統瀏覽器開啟，不在 ModHub 裡瀏覽
const MAP_PARTITION = 'persist:zmdmap';
const MAPS = {
  EFMI: { url: 'https://www.zmdmap.com/', name: '終末地互動地圖', site: 'zmdmap.com' },
};
const MAP_HOST_RE = /^([a-z0-9-]+\.)*zmdmap\.com$/i;

// 終末地的社群藍圖網站：內容屬於各網站與作者，有的明文禁止別的程式轉載或自動讀取，
// 所以只在 ModHub 裡打開他們自己的網頁讓使用者瀏覽、複製，不抓資料、不改內容、不擋廣告
const BLUEPRINT_PARTITION = 'persist:modhub-blueprints';
const BLUEPRINT_SITES = [
  { id: 'talos', name: 'Talos Pioneers', url: 'https://talospioneers.com/{lang}/blueprints', host: 'talospioneers.com', note: '亞服、歐美服的社群藍圖，可以依產物、大小篩選，附截圖' },
  { id: 'eftools', name: 'EndfieldTools', url: 'https://endfieldtools.dev/community-factories/', host: 'endfieldtools.dev', note: '英文，數量最多，分亞服、歐美服、國服，可以依版本篩選' },
  { id: 'gamewith', name: 'GameWith', url: 'https://gamewith.net/akendfield/72615', host: 'gamewith.net', note: '英文攻略站整理的精選，每張都有亞服和歐美服兩組碼' },
  { id: 'gamerch', name: 'Gamerch', url: 'https://gamerch.com/endfield/959290', host: 'gamerch.com', note: '日文攻略 wiki，只有亞服的碼' },
  { id: 'hongshan', name: 'Hongshan Academy', url: 'https://hongshanacademy.com/?lang={lang}', host: 'hongshanacademy.com', langs: { 'zh-TW': 'zh', 'zh-CN': 'zh', en: 'en' }, note: '國服的圖文攻略：照基地順序排好的藍圖、產線地圖與排錯，簡體，可以切換英文、日文' },
];
const SITE_LANG = { 'zh-TW': 'zh-TW', 'zh-CN': 'zh-CN', en: 'en' };
const blueprintSites = (lang) => BLUEPRINT_SITES.map(({ host, langs = SITE_LANG, ...s }) => ({ ...s, site: host, url: s.url.replace('{lang}', langs[lang] || 'en') }));
/** 是不是藍圖網站的網址（https，網域完全相同或子網域） */
function isBlueprintUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && BLUEPRINT_SITES.some((s) => u.hostname === s.host || u.hostname.endsWith(`.${s.host}`));
  } catch { return false; }
}
/** 藍圖網站裡的外部連結：只放行影片、社群、文件這些常見的，廣告自己跳出來的視窗不理 */
const OUTSIDE_RE = /^([a-z0-9-]+\.)*(youtube\.com|youtu\.be|bilibili\.com|b23\.tv|discord\.(com|gg)|github\.com|reddit\.com|x\.com|twitter\.com|docs\.google\.com|docs\.qq\.com|enka\.network|skport\.com|gryphline\.com|yituliu\.cn|akedata\.wiki)$/i;
const allowOutside = (url) => { try { return OUTSIDE_RE.test(new URL(String(url)).hostname); } catch { return false; } };

// 攻略影片視窗（electron/video-window.cjs）：只能看 YouTube、Bilibili，廣告和登入照網站原本的樣子，不下載東西
const VIDEO_PARTITION = 'persist:modhub-video';
const VIDEO_HOSTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'bilibili.com', 'b23.tv'];
const VIDEO_SITES = [
  { id: 'youtube', name: 'YouTube', home: 'https://www.youtube.com/', search: 'https://www.youtube.com/results?search_query={q}' },
  { id: 'bilibili', name: 'Bilibili', home: 'https://www.bilibili.com/', search: 'https://search.bilibili.com/all?keyword={q}' },
];
function isVideoUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && VIDEO_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch { return false; }
}

/** 剪貼簿裡的藍圖碼；其他內容一律不回傳 */
const codeIn = (text) => /(?<![A-Za-z0-9])EFO?01[A-Za-z0-9]{8,60}(?![A-Za-z0-9])/.exec(String(text || '').slice(0, 5000))?.[0] || '';

/** 是否為允許在內嵌地圖裡開啟的網址（https + zmdmap.com 與其子網域） */
function isMapUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && MAP_HOST_RE.test(u.hostname);
  } catch { return false; }
}

/** 是否可以交給系統瀏覽器開啟（只接受 http / https） */
function isWebUrl(url) {
  try { return ['https:', 'http:'].includes(new URL(String(url)).protocol); } catch { return false; }
}

/**
 * 管理所有視窗裡的 <webview>：只放行地圖、強制安全設定
 * @param ctx { app, session, shell, isVideoHost?(contents)（是不是攻略影片視窗）, onVideoBlocked?()（影片網頁裡的連結不能在這裡開） }
 */
function setupMapWebviews({ app, session, shell, isVideoHost = () => false, onVideoBlocked = () => {} }) {
  const writeOnly = (perm) => perm === 'clipboard-sanitized-write';
  const videoAllows = (perm) => perm === 'fullscreen' || writeOnly(perm);
  const configured = new Map(); // partition → session（首次開啟該類 webview 時才建立分區，加快啟動並省記憶體）
  const ensureSession = (partition) => {
    if (configured.has(partition)) return configured.get(partition);
    const s = session.fromPartition(partition);
    const allow = partition === VIDEO_PARTITION ? videoAllows : partition === BLUEPRINT_PARTITION ? writeOnly : () => false;
    const allowUrl = partition === VIDEO_PARTITION ? isVideoUrl : partition === BLUEPRINT_PARTITION ? isBlueprintUrl : isMapUrl;
    s.setPermissionRequestHandler((_wc, perm, cb) => cb(allow(perm)));
    s.setPermissionCheckHandler((_wc, perm) => allow(perm));
    s.on?.('will-download', (ev) => ev.preventDefault());
    // 整頁導到別的網站（伺服器轉址、介面直接載入）也擋；頁面裡的資源與廣告不動
    s.webRequest?.onBeforeRequest({ urls: ['*://*/*'], types: ['mainFrame'] }, (d, cb) => cb({ cancel: d.resourceType === 'mainFrame' && !allowUrl(d.url) }));
    configured.set(partition, s);
    return s;
  };

  const openOutside = (url) => { if (isWebUrl(url)) shell.openExternal(url); };

  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (ev, webPreferences, params) => {
      // 攻略影片視窗只能放影片，其他視窗不能放影片
      const video = isVideoHost(contents);
      const blueprint = !video && isBlueprintUrl(params.src);
      if (video ? !isVideoUrl(params.src) : !blueprint && !isMapUrl(params.src)) { ev.preventDefault(); return; }
      const partition = video ? VIDEO_PARTITION : blueprint ? BLUEPRINT_PARTITION : MAP_PARTITION;
      ensureSession(partition);
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      webPreferences.webSecurity = true;
      if (video) webPreferences.disableHtmlFullscreenWindowResize = true; // 網頁的全螢幕只填滿小視窗
      params.partition = partition;
      // 開新分頁的連結交給下面的 setWindowOpenHandler（這時才改 params.allowpopups 沒有用）；地圖不需要
      webPreferences.disablePopups = !video && !blueprint;
    });
    contents.on('did-attach-webview', (_ev, guest) => {
      const blueprint = configured.has(BLUEPRINT_PARTITION) && guest.session === configured.get(BLUEPRINT_PARTITION);
      const video = configured.has(VIDEO_PARTITION) && guest.session === configured.get(VIDEO_PARTITION);
      const inside = video ? isVideoUrl : blueprint ? isBlueprintUrl : isMapUrl; // 各待在自己的範圍
      let leftAt = 0;
      const leave = (url) => {
        if ((blueprint || video) && !allowOutside(url)) { if (video) onVideoBlocked(); return; }
        // 網頁自己連續開視窗（計時器）最多兩秒一次，不洗版使用者的瀏覽器
        if (Date.now() - leftAt < 2000) return;
        leftAt = Date.now();
        openOutside(url);
      };
      guest.setWindowOpenHandler(({ url }) => {
        if (inside(url)) guest.loadURL(url);
        else leave(url);
        return { action: 'deny' };
      });
      guest.on('will-navigate', (ev, url) => {
        if (!inside(url)) { ev.preventDefault(); leave(url); }
      });
      guest.on('will-redirect', (ev, url, _inPlace, isMainFrame) => {
        if (isMainFrame === false) return; // 頁面裡嵌的廣告、登入框自己轉址，不是要離開這一頁
        if (!inside(url)) { ev.preventDefault(); leave(url); }
      });
    });
  });
}

module.exports = { VIDEO_PARTITION, VIDEO_SITES, isVideoUrl, BLUEPRINT_SITES, BLUEPRINT_PARTITION, blueprintSites, isBlueprintUrl, codeIn, MAPS, MAP_PARTITION, isMapUrl, isWebUrl, setupMapWebviews };
