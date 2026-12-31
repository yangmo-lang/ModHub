// 攻略影片視窗：蓋在無邊框遊戲上的置頂小視窗，播 YouTube / Bilibili 的攻略影片（介面是 #video，影片在 <webview> 裡）
//
// - 不注入遊戲、不錄音；獨占全螢幕的遊戲看不到
// - 點回遊戲不收起；可以鎖定（滑鼠穿透），只能用快捷鍵或再從面板打開來解除
// - 快捷鍵從第一次打開到關閉視窗才註冊；播放控制與鎖定只在視窗看得到時註冊
/* global document, window */ // guestControl 是在影片網頁裡執行的
const path = require('node:path');
const store = require('./json-store.cjs');
const { giveBack, normalizeHotkey } = require('./overlay.cjs');
const { VIDEO_SITES } = require('./maps.cjs');

const DEFAULT_HOTKEYS = { toggle: 'Alt+V', play: 'Alt+\\', back: 'Alt+[', forward: 'Alt+]', lock: 'Alt+;' };
const LABEL = { toggle: '顯示／隱藏', play: '播放／暫停', back: '退 5 秒', forward: '進 5 秒', lock: '鎖定／解除' };
const NAMES = Object.keys(DEFAULT_HOTKEYS);
const PRESETS = { s: [426, 240], m: [640, 360], l: [960, 540] };
const TOOLBAR_HEIGHT = 40;
const MIN = { width: 320, height: 200 };
const FIRST = { width: 640, height: 400 };
const MARGIN = 24;
const HOVER_MS = 150;
const HOVER_ENTER = 56;
const HOVER_LEAVE = 72;
const SAVE_DELAY = 500;

// 網站版面需要的寬度：視窗比這窄就把網頁縮小，免得 B 站的影片、登入框（含關閉鈕）跑到畫面外
const PAGE_WIDTH = { 'youtube.com': 500, 'bilibili.com': 1100 };
function pageZoom(url, width) {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* 還沒有網址 */ }
  const need = Object.entries(PAGE_WIDTH).find(([h]) => host === h || host.endsWith(`.${h}`))?.[1];
  return need ? Math.min(1, Math.max(0.5, Math.round((width / need) * 100) / 100)) : 1;
}

// 省效能：只動看不見或跟影片無關的東西，廣告照舊
const siteIn = (url) => { try { const h = new URL(url).hostname; return /(^|\.)youtube\.com$/.test(h) ? 'youtube' : /(^|\.)bilibili\.com$/.test(h) ? 'bilibili' : ''; } catch { return ''; } };
const PAGE_CSS = {
  // 影片後面的光暈（一直在重畫）、已經收起來的控制列（透明但還疊在影片上，影片就不能直接交給顯示卡）
  youtube: '#cinematics-container, #cinematics, .ytp-fullscreen.ytp-autohide .ytp-chrome-bottom, .ytp-fullscreen.ytp-autohide .ytp-chrome-top, .ytp-fullscreen.ytp-autohide .ytp-gradient-bottom, .ytp-fullscreen.ytp-autohide .ytp-gradient-top { display: none !important; }',
};
// 彈幕跟著螢幕更新率（165Hz 就是每秒 165 次）移動，是 B 站最吃效能的部分
const NO_DANMAKU_CSS = '.bpx-player-row-dm-wrap { display: none !important; }';

/**
 * 在 B 站網頁裡執行：它的播放器每次螢幕更新都跑一輪，影片本身只有 30 或 60 幀；改成每秒最多 30 輪。
 * 影片由瀏覽器自己播，不受影響
 */
function slowFrames() {
  if (window.__modhubFrames) return;
  window.__modhubFrames = true;
  const GAP = 33;
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const jobs = new Map();
  let last = 0;
  let seq = 1e9; // 和瀏覽器自己的編號分開
  let timer = 0;
  const flush = () => {
    timer = 0;
    raf((t) => {
      last = performance.now();
      const now = [...jobs.values()];
      jobs.clear();
      for (const f of now) { try { f(t); } catch (e) { setTimeout(() => { throw e; }); } }
    });
  };
  window.requestAnimationFrame = (f) => {
    seq += 1;
    jobs.set(seq, f);
    if (!timer) timer = setTimeout(flush, Math.max(0, GAP - (performance.now() - last)));
    return seq;
  };
  window.cancelAnimationFrame = (id) => { if (!jobs.delete(id)) caf(id); };
}

const clampOpacity = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0.3, v)) : 1);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
/** 整個放進工作區 */
function inside(b, a) {
  const width = Math.min(Math.round(b.width), a.width);
  const height = Math.min(Math.round(b.height), a.height);
  return { x: clamp(Math.round(b.x), a.x, a.x + a.width - width), y: clamp(Math.round(b.y), a.y, a.y + a.height - height), width, height };
}

/** 存下來的位置還在某個螢幕上才沿用（螢幕拔掉、解析度變小時回 null） */
function fitBounds(b, workAreas) {
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width < MIN.width || b.height < MIN.height) return null;
  const area = workAreas.find((a) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= 100
    && Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y) >= 60);
  return area ? inside(b, area) : null;
}

/** 換大小時靠近哪個角就固定哪個角 */
function resizeAtCorner(b, width, height, a) {
  const right = b.x + b.width / 2 > a.x + a.width / 2;
  const bottom = b.y + b.height / 2 > a.y + a.height / 2;
  return inside({ x: right ? b.x + b.width - width : b.x, y: bottom ? b.y + b.height - height : b.y, width, height }, a);
}

/**
 * 在影片網頁裡執行（整個函式轉成字串送進去，不能引用外面的東西）
 * action：play（切換）、pause、back、forward、only（切換「只看影片」）
 */
async function guestControl(action) {
  const fail = (message) => ({ ok: false, message });
  try {
    const d = document;
    const area = (el) => { const r = el.getBoundingClientRect(); return Math.max(0, r.width) * Math.max(0, r.height); };
    // B 站有時用 <bwp-video>，也可能不只一個 <video>
    const media = [...d.querySelectorAll('video, bwp-video')];
    if (action === 'pause') {
      for (const m of media) if (!m.paused && typeof m.pause === 'function') m.pause();
      return { ok: true, message: '' };
    }
    const biggest = (list) => list.map((el) => [el, area(el)]).filter(([, a]) => a > 0).sort((x, y) => y[1] - x[1])[0]?.[0];
    const v = biggest(media.filter((m) => !m.paused && !m.ended)) || biggest(media);
    if (action === 'only') {
      if (d.fullscreenElement) { await d.exitFullscreen(); return { ok: true, message: '', only: false }; }
      if (!v) return fail('找不到影片'); // YouTube 首頁也留著看不見的播放器
      const box = v.closest('#movie_player, .bpx-player-container') || v;
      // YouTube 要按它自己的鈕：直接要求全螢幕的話，它會一直掛著「無法進入全螢幕模式」、控制列也不收
      const own = box.querySelector('.ytp-fullscreen-button');
      if (own) {
        own.click();
        for (let i = 0; i < 10 && !d.fullscreenElement; i++) await new Promise((r) => setTimeout(r, 50));
      }
      if (!d.fullscreenElement) await box.requestFullscreen();
      return { ok: true, message: '', only: true };
    }
    const player = !v || typeof v.play !== 'function' ? window.player : null;
    const target = player && typeof player.play === 'function' ? player : v;
    if (!target) return fail('找不到影片');
    if (action === 'play') {
      const paused = typeof target.isPaused === 'function' ? target.isPaused() : target.paused;
      if (paused) {
        await target.play();
        // 網站可能馬上又暫停（B 站沒登入時跳登入視窗），要講出來，不然快捷鍵看起來沒反應
        await new Promise((r) => setTimeout(r, 500));
        if (typeof target.isPaused === 'function' ? target.isPaused() : target.paused) return fail('網站暫停了播放，請看影片視窗裡是不是跳出了登入之類的提示，關掉再試');
      } else await target.pause();
      return { ok: true, message: '', paused: !paused };
    }
    // 廣告照原樣播，不幫忙快轉掉
    if (d.querySelector('#movie_player.ad-showing')) return fail('廣告播放中不能快轉');
    const step = action === 'back' ? -5 : 5;
    const now = typeof target.getCurrentTime === 'function' ? target.getCurrentTime() : target.currentTime;
    let next = Math.max(0, now + step);
    if (target.duration > 0) next = Math.min(next, target.duration);
    if (typeof target.seek === 'function') target.seek(next);
    else target.currentTime = next;
    return { ok: true, message: '' };
  } catch {
    return fail('影片沒辦法操作');
  }
}

/**
 * @param ctx { BrowserWindow, globalShortcut, screen, preload, userData, load(win, hash), overlayHotkey?(), emit?(state),
 *              sleep?, setInterval?, clearInterval? }
 */
function createVideoWindow(ctx) {
  const file = () => path.join(ctx.userData, 'video-window.json');
  const sleep = ctx.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const every = ctx.setInterval || setInterval;
  const stopEvery = ctx.clearInterval || clearInterval;

  let win = null;
  let guest = null;
  let saved = null;
  let locked = false;
  let only = false;
  let playing = false;
  let quiet = false; // 點了也不搶鍵盤焦點（只看影片時）
  let suspended = false;
  let hoverTimer = null;
  let hoverTop = false;
  let userMuted = false; // 使用者手動開的靜音：隱藏再叫出時要維持靜音
  let saveTimer = null;
  let readyWin = null;
  let gameId = null; // 最後一次打開時的遊戲（介面重新載入後要再告訴它一次）
  const registered = {}; // name → 目前註冊到的按鍵
  const errors = {};

  function prefs() {
    if (saved) return saved;
    const d = store.readJson(file(), null, { validate: store.isObject, soft: true }) || {};
    const hotkeys = { ...DEFAULT_HOTKEYS };
    for (const n of NAMES) {
      const k = d.hotkeys?.[n];
      if (k === '') hotkeys[n] = '';
      else if (typeof k === 'string') { try { hotkeys[n] = normalizeHotkey(k); } catch { /* 存檔被改壞：用預設 */ } }
    }
    saved = { bounds: d.bounds || null, opacity: clampOpacity(d.opacity), danmaku: d.danmaku === true, hotkeys };
    return saved;
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const p = prefs();
    if (alive() && !win.isMinimized()) p.bounds = win.getBounds();
    store.writeJsonQuiet(file(), p);
  }
  const saveLater = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, SAVE_DELAY); };

  const alive = () => Boolean(win && !win.isDestroyed());
  const visible = () => alive() && win.isVisible() && !win.isMinimized();
  const send = (channel, payload) => { if (alive()) win.webContents.send(channel, payload); };

  function state() {
    const p = prefs();
    return { visible: visible(), opacity: p.opacity, danmaku: p.danmaku, muted: userMuted, locked, only, playing, hotkeys: { ...p.hotkeys }, hotkeyErrors: { ...errors }, sites: VIDEO_SITES };
  }

  // ---------- 快捷鍵 ----------
  const actions = {
    toggle: () => toggle(),
    play: () => byKey('play'),
    back: () => byKey('back'),
    forward: () => byKey('forward'),
    lock: () => { try { lock(!locked); } catch { /* 視窗剛好收起 */ } },
  };

  const note = (message) => send('video:note', { message });
  /** 快捷鍵沒作用時（廣告中、網站跳登入框）在小視窗裡說原因 */
  const byKey = async (action) => { const r = await control(action); if (!r.ok) note(r.message); };

  const takenMessage = (key) => `無法使用 ${key}：可能已被其他程式佔用`;

  /** 和面板或其他影片快捷鍵撞在一起的原因；沒有就空字串 */
  function clash(name, key) {
    if (key === ctx.overlayHotkey?.()) return `${key} 已經是遊戲內面板的快捷鍵`;
    const other = NAMES.find((n) => n !== name && prefs().hotkeys[n] === key);
    return other && NAMES.indexOf(other) < NAMES.indexOf(name) ? `${key} 已經用在「${LABEL[other]}」` : '';
  }

  function tryRegister(key, fn) {
    try { return ctx.globalShortcut.register(key, fn); } catch { return false; }
  }

  function syncHotkeys() {
    const { hotkeys } = prefs();
    const shown = visible();
    const want = (n) => (!suspended && alive() && (n === 'toggle' || shown) ? hotkeys[n] : '');
    // 先全部放掉不要的，兩組互換時才註冊得進去
    for (const n of NAMES) {
      if (registered[n] && registered[n] !== want(n)) { ctx.globalShortcut.unregister(registered[n]); delete registered[n]; }
    }
    for (const n of NAMES) {
      const key = want(n);
      if (!hotkeys[n]) delete errors[n];
      if (!key || registered[n]) continue;
      const why = clash(n, key) || (tryRegister(key, actions[n]) ? '' : takenMessage(key));
      if (why) errors[n] = why;
      else { registered[n] = key; delete errors[n]; }
    }
  }

  // ---------- 只看影片時，滑鼠移到上緣才叫出工具列 ----------
  function setHover(top) {
    if (top === hoverTop) return;
    hoverTop = top;
    send('video:hover', { top });
  }
  function pollHover() {
    if (!visible()) return;
    const { x, y } = ctx.screen.getCursorScreenPoint();
    const b = win.getBounds();
    setHover(x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + (hoverTop ? HOVER_LEAVE : HOVER_ENTER));
  }
  function syncHover() {
    const on = only && !locked && visible();
    if (on && !hoverTimer) hoverTimer = every(pollHover, HOVER_MS);
    else if (!on && hoverTimer) {
      stopEvery(hoverTimer);
      hoverTimer = null;
      setHover(false);
    }
  }

  /** 任何狀態改變後：快捷鍵、輪詢跟上，通知介面 */
  function changed() {
    // 鎖定中但解除鎖定的快捷鍵沒了（被別的程式搶走、被停用）：直接解除，免得點不到視窗
    syncHotkeys();
    if (locked && visible() && !suspended && !registered.lock) applyLock(false);
    syncHover();
    ctx.emit?.(state());
  }

  function applyLock(on) {
    locked = on;
    if (!alive()) return;
    win.setIgnoreMouseEvents(on);
    if (on) giveBack(win, () => { if (win.isFocused()) win.blur(); }); // 焦點本來就在遊戲時不要動
  }

  /**
   * 只看影片時點影片、點工具列都不搶焦點，角色照樣能走。
   * setFocusable 會順便放掉焦點，遊戲在前景時呼叫會害遊戲失焦：進入前要先確認焦點在影片視窗
   */
  function setQuiet(on) {
    if (!alive() || quiet === on || (on && !win.isFocused())) return;
    quiet = on;
    if (on) { giveBack(win, () => win.setFocusable(false)); return; }
    win.setFocusable(true);
    win.setSkipTaskbar(true); // setFocusable(true) 會讓它出現在工作列
    win.focus();
  }
  const pressed = (ev, mouse) => mouse?.type === 'mouseDown';

  // ---------- 視窗 ----------
  function workAreas() { return ctx.screen.getAllDisplays().map((d) => d.workArea); }

  function firstBounds() {
    const { workArea } = ctx.screen.getDisplayNearestPoint(ctx.screen.getCursorScreenPoint());
    return inside({ x: workArea.x + MARGIN, y: workArea.y + workArea.height - FIRST.height - MARGIN, ...FIRST }, workArea);
  }

  function fitPage() {
    if (!alive() || !guest || guest.isDestroyed()) return;
    const z = pageZoom(guest.getURL(), win.getBounds().width);
    if (Math.abs(guest.getZoomFactor() - z) > 0.005) guest.setZoomFactor(z);
  }

  // 目前這一頁：藏彈幕用的樣式編號，和排隊（連按開關時編號才不會弄丟）。每頁各一份，上一頁卡住也不影響
  let page = { css: null, queue: Promise.resolve() };
  const tuneDanmaku = () => { const cur = page; cur.queue = cur.queue.then(() => applyDanmaku(cur)); };
  async function applyDanmaku(cur) {
    const g = guest;
    if (cur !== page || !g || g.isDestroyed()) return;
    try {
      if (cur.css) { const key = cur.css; cur.css = null; await g.removeInsertedCSS(key); }
      if (!prefs().danmaku && siteIn(g.getURL()) === 'bilibili') cur.css = await g.insertCSS(NO_DANMAKU_CSS);
    } catch { /* 剛好在換頁：下一頁載入時會再來一次 */ }
  }
  /** 每一頁載入時套用省效能的調整 */
  function tunePage(g) {
    const site = siteIn(g.getURL());
    if (PAGE_CSS[site]) g.insertCSS(PAGE_CSS[site]).catch(() => {});
    if (site === 'bilibili') g.executeJavaScript(`(${slowFrames})()`).catch(() => {});
    page = { css: null, queue: Promise.resolve() };
    tuneDanmaku();
  }

  /** 收起時連網頁一起靜音：還在載入的網頁要等載完才暫停得了；使用者自己開的靜音不因重新顯示而被解除 */
  const mute = (on) => { if (guest && !guest.isDestroyed()) guest.setAudioMuted(Boolean(on || userMuted)); };

  /** 介面整個跟著進全螢幕：只有影片全螢幕的話，工具列看得到但點不到（Chromium 會讓全螢幕以外的東西失效）。要帶使用者手勢，所以從這裡叫 */
  const liftToolbar = () => { if (alive()) win.webContents.executeJavaScript("void document.querySelector('.vw')?.requestFullscreen?.().catch(() => {})", true).catch(() => {}); };

  function watchGuest(g) {
    guest = g;
    mute(!visible());
    const set = (patch) => {
      if (g !== guest) return;
      if ('only' in patch) only = patch.only;
      if ('playing' in patch) playing = patch.playing;
      changed();
    };
    g.on('media-started-playing', () => {
      if (!visible()) { run('pause'); return; } // 收起時才載完的影片也不出聲
      set({ playing: true });
    });
    g.on('media-paused', () => set({ playing: false }));
    g.on('enter-html-full-screen', () => { set({ only: true }); if (g === guest) { liftToolbar(); setQuiet(true); } });
    g.on('before-mouse-event', (ev, mouse) => { if (g === guest && pressed(ev, mouse)) setQuiet(only); });
    g.on('leave-html-full-screen', () => set({ only: false }));
    g.on('render-process-gone', () => set({ only: false, playing: false }));
    g.on('did-navigate', () => { set({ only: false, playing: false }); if (g === guest) fitPage(); });
    g.on('dom-ready', () => { if (g === guest) { fitPage(); tunePage(g); } });
    g.on('destroyed', () => { if (g === guest) { set({ only: false, playing: false }); guest = null; } });
  }

  function cleanup() {
    clearTimeout(saveTimer);
    win = null;
    guest = null;
    readyWin = null;
    locked = only = playing = quiet = userMuted = false;
    if (hoverTimer) stopEvery(hoverTimer);
    hoverTimer = null;
    hoverTop = false;
    syncHotkeys();
    for (const n of NAMES) delete errors[n];
    ctx.emit?.(state());
  }

  function ensureWindow() {
    if (alive()) return win;
    const bounds = fitBounds(prefs().bounds, workAreas()) || firstBounds();
    const w = new ctx.BrowserWindow({
      ...bounds,
      minWidth: MIN.width,
      minHeight: MIN.height,
      show: false,
      frame: false,
      resizable: true,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      fullscreenable: false,
      backgroundColor: '#000000',
      title: 'ModHub 攻略影片',
      webPreferences: { preload: ctx.preload, contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, disableHtmlFullscreenWindowResize: true },
    });
    win = w;
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setOpacity(prefs().opacity);
    w.on('page-title-updated', (ev) => ev.preventDefault());
    w.on('move', saveLater);
    w.on('resize', () => { saveLater(); fitPage(); });
    w.on('close', save);
    w.on('closed', () => { if (win === w) cleanup(); });
    w.on('minimize', () => { mute(true); run('pause'); changed(); });
    w.on('restore', () => { mute(false); changed(); });
    // 換語言、介面當掉後重新載入：再告訴它一次是哪個遊戲，不然會停在「讀取中…」
    w.webContents.on('did-finish-load', async () => {
      if (readyWin !== w) return;
      readyWin = null;
      await waitReady(w);
      if (!w.isDestroyed()) w.webContents.send('video:show', { gameId });
    });
    w.webContents.on('before-mouse-event', (ev, mouse) => { if (!only && pressed(ev, mouse)) setQuiet(false); });
    w.webContents.on('did-attach-webview', (_e, g) => watchGuest(g));
    ctx.load(w, 'video');
    return w;
  }

  /** 剛建立的視窗要等介面掛好（window.__vwReady）才收得到事件；最多等 3 秒 */
  async function waitReady(w) {
    if (readyWin === w) return;
    for (let i = 0; i < 100 && !w.isDestroyed(); i++) {
      if (await w.webContents.executeJavaScript('window.__vwReady === true').catch(() => false)) break;
      await sleep(30);
    }
    readyWin = w;
  }

  /** 收著的時候螢幕被拔掉或變小：移回看得到的地方 */
  function bringBack() {
    if (!fitBounds(win.getBounds(), workAreas())) win.setBounds(firstBounds());
    mute(false);
  }

  async function open(opts = {}) {
    if (opts.gameId) gameId = opts.gameId;
    const w = ensureWindow();
    applyLock(false);
    bringBack();
    if (w.isMinimized()) w.restore();
    if (only) w.showInactive();
    else {
      w.show();
      if (quiet) setQuiet(false);
      else w.focus();
    }
    w.moveTop();
    changed();
    await waitReady(w);
    if (!w.isDestroyed()) w.webContents.send('video:show', { gameId });
  }

  async function run(action) {
    if (!alive()) return { ok: false, message: '攻略影片視窗還沒打開' };
    const g = guest;
    if (!g || g.isDestroyed()) return { ok: false, message: '影片頁面還沒載入好' };
    try {
      return await g.executeJavaScript(`(${guestControl})(${JSON.stringify(action)})`, true);
    } catch {
      return { ok: false, message: '影片沒辦法操作' };
    }
  }

  async function control(action) {
    if (!['play', 'back', 'forward', 'only'].includes(action)) return { ok: false, message: '影片沒辦法操作' };
    const r = await run(action);
    if (r.ok) {
      if ('only' in r) only = r.only;
      changed();
    }
    return r;
  }

  function hide() {
    if (!alive()) return;
    mute(true);
    run('pause');
    playing = false;
    giveBack(win, () => { if (win.isFocused()) win.blur(); win.hide(); });
    changed();
  }

  function toggle() {
    if (!alive()) return undefined;
    if (visible()) return hide();
    if (win.isMinimized()) win.restore();
    bringBack();
    win.showInactive(); // 焦點留在遊戲
    win.moveTop();
    changed();
    return undefined;
  }

  function lock(on) {
    if (on) {
      if (!visible()) throw new Error('攻略影片視窗沒有顯示');
      if (!registered.lock) throw new Error('鎖定後只能用快捷鍵解除，但「鎖定／解除」的快捷鍵沒有註冊成功，請先換一組');
    }
    applyLock(Boolean(on));
    changed();
    return locked;
  }

  function set({ opacity, danmaku, muted } = {}) {
    if (typeof muted === 'boolean' && muted !== userMuted) {
      userMuted = muted;
      mute(!visible());
      changed();
    }
    if (typeof danmaku === 'boolean' && danmaku !== prefs().danmaku) {
      prefs().danmaku = danmaku;
      tuneDanmaku();
      saveLater();
      changed();
    }
    if (Number.isFinite(opacity)) {
      prefs().opacity = clampOpacity(opacity);
      if (alive()) win.setOpacity(prefs().opacity);
      saveLater();
      changed();
    }
    return state();
  }

  function size(name) {
    const preset = PRESETS[name];
    if (!preset || !alive()) return;
    const b = win.getBounds();
    const { workArea } = ctx.screen.getDisplayMatching(b);
    win.setBounds(resizeAtCorner(b, preset[0], preset[1] + (only ? 0 : TOOLBAR_HEIGHT), workArea));
    saveLater();
  }

  function setHotkey(name, key) {
    if (!NAMES.includes(name)) throw new Error(`不認得的快捷鍵：${name}`);
    const next = key ? normalizeHotkey(key) : '';
    const { hotkeys } = prefs();
    if (next && next !== hotkeys[name]) {
      if (next === ctx.overlayHotkey?.()) throw new Error(`${next} 已經是遊戲內面板的快捷鍵`);
      const other = NAMES.find((n) => n !== name && hotkeys[n] === next);
      if (other) throw new Error(`${next} 已經用在「${LABEL[other]}」`);
      // 先試註冊看看有沒有被佔用，沒成功就保留原本的
      if (!tryRegister(next, () => {})) throw new Error(takenMessage(next));
      ctx.globalShortcut.unregister(next);
    }
    hotkeys[name] = next;
    delete errors[name];
    save();
    suspended = false; // 可能剛錄製完、還在暫停中
    changed();
    return state();
  }

  function resetHotkeys() {
    prefs().hotkeys = { ...DEFAULT_HOTKEYS };
    for (const n of NAMES) delete errors[n];
    save();
    suspended = false;
    changed();
    return state();
  }

  /** 設定裡錄製新快捷鍵時先放掉，不然按下去會被攔截 */
  function suspend(on) {
    suspended = Boolean(on);
    if (alive()) changed();
  }

  function destroy() {
    if (!alive()) return;
    save();
    const w = win;
    cleanup();
    w.destroy();
  }

  return { open, note, type: () => setQuiet(false), hide, close: destroy, destroy, toggle, state, set, size, lock, control, setHotkey, resetHotkeys, suspend, get window() { return win; } };
}

module.exports = { createVideoWindow, guestControl, slowFrames, pageZoom, fitBounds, resizeAtCorner, DEFAULT_HOTKEYS, PRESETS, TOOLBAR_HEIGHT };
