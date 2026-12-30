const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createVideoWindow, guestControl, slowFrames, pageZoom, fitBounds, resizeAtCorner, DEFAULT_HOTKEYS, TOOLBAR_HEIGHT } = require('../electron/video-window.cjs');

const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

function fakeShortcut(taken = []) {
  const reg = new Map();
  return {
    reg, taken,
    register: (k, fn) => { if (taken.includes(k) || reg.has(k)) return false; reg.set(k, fn); return true; },
    unregister: (k) => { reg.delete(k); },
  };
}
const emitter = (o = {}) => {
  const on = {};
  return Object.assign(o, { on: (e, f) => { (on[e] ||= []).push(f); }, fire: (e, ...a) => { for (const f of on[e] || []) f(...a); } });
};

function setup(t, { taken = [], saved, overlayKey = 'Alt+N' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-video-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (saved) fs.writeFileSync(path.join(dir, 'video-window.json'), JSON.stringify(saved));
  const gs = fakeShortcut(taken);
  const env = { dir, gs, wins: [], states: [], cursor: { x: 0, y: 0 }, timers: new Set() };
  class Win {
    constructor(opts) {
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.shown = false;
      this.sent = [];
      this.calls = [];
      this.js = [];
      this.focused = false;
      this.webContents = emitter({ send: (c, p) => this.sent.push([c, p]), executeJavaScript: async (code, gesture) => { this.js.push([code, gesture]); return true; } });
      emitter(this);
      env.wins.push(this);
    }
    setAlwaysOnTop(...a) { this.top = a; }
    setOpacity(v) { this.opacity = v; }
    setIgnoreMouseEvents(v) { this.ignore = v; }
    blur() { this.focused = false; this.calls.push('blur'); }
    focus() { this.focused = true; this.calls.push('focus'); }
    isFocused() { return this.focused; }
    setFocusable(v) { this.focusable = v; this.focused = false; }
    setSkipTaskbar(v) { this.skipTaskbar = v; }
    moveTop() {}
    show() { this.shown = true; this.calls.push('show'); }
    showInactive() { this.shown = true; this.calls.push('showInactive'); }
    hide() { this.shown = false; }
    restore() {}
    isVisible() { return this.shown; }
    isMinimized() { return false; }
    isDestroyed() { return Boolean(this.gone); }
    destroy() { this.gone = true; this.fire('closed'); }
    getBounds() { return { ...this.bounds }; }
    setBounds(b) { this.bounds = { ...b }; }
  }
  env.video = createVideoWindow({
    BrowserWindow: Win,
    globalShortcut: gs,
    screen: {
      getAllDisplays: () => [{ workArea: AREA }],
      getDisplayNearestPoint: () => ({ workArea: AREA }),
      getDisplayMatching: () => ({ workArea: AREA }),
      getCursorScreenPoint: () => env.cursor,
    },
    userData: dir,
    preload: 'p',
    load: (w, hash) => { w.hash = hash; },
    overlayHotkey: () => overlayKey,
    emit: (s) => env.states.push(s),
    setInterval: (f) => { const h = { f }; env.timers.add(h); return h; },
    clearInterval: (h) => env.timers.delete(h),
  });
  env.tick = () => { for (const h of env.timers) h.f(); };
  env.attach = () => {
    const ran = [];
    const css = new Map();
    const guest = emitter({ css, insertCSS: async (c) => { const k = `k${css.size + ran.length + Math.random()}`; css.set(k, c); return k; }, removeInsertedCSS: async (k) => { css.delete(k); }, muted: false, setAudioMuted(v) { this.muted = v; }, zoom: 1, url: 'https://www.bilibili.com/', getURL() { return this.url; }, getZoomFactor() { return this.zoom; }, setZoomFactor(z) { this.zoom = z; }, isDestroyed: () => false, executeJavaScript: async (code, gesture) => { ran.push([code, gesture]); return { ok: true, message: '' }; } });
    env.wins.at(-1).webContents.fire('did-attach-webview', {}, guest);
    return { guest, ran };
  };
  return env;
}
const keys = (gs) => [...gs.reg.keys()].sort();
const ALL = Object.values(DEFAULT_HOTKEYS).sort();

test('存下來的位置：不在任何螢幕上就不用，超出的拉回工作區', () => {
  assert.equal(fitBounds({ x: 5000, y: 0, width: 640, height: 400 }, [AREA]), null);
  assert.equal(fitBounds({ x: 0, y: 0, width: 100, height: 50 }, [AREA]), null);
  assert.equal(fitBounds(null, [AREA]), null);
  assert.deepEqual(fitBounds({ x: 1600, y: 900, width: 640, height: 400 }, [AREA]), { x: 1280, y: 640, width: 640, height: 400 });
});

test('換大小固定最近的角，超大時縮進工作區', () => {
  assert.deepEqual(resizeAtCorner({ x: 1256, y: 616, width: 640, height: 400 }, 960, 580, AREA), { x: 936, y: 436, width: 960, height: 580 });
  assert.deepEqual(resizeAtCorner({ x: 24, y: 24, width: 640, height: 400 }, 426, 280, AREA), { x: 24, y: 24, width: 426, height: 280 });
  assert.deepEqual(resizeAtCorner({ x: 0, y: 0, width: 640, height: 400 }, 3000, 2000, AREA), AREA);
});

test('第一次打開：左下角、置頂、#video、送 video:show；快捷鍵從打開到關閉', async (t) => {
  const e = setup(t);
  assert.equal(e.gs.reg.size, 0, '沒打開前不註冊');
  await e.video.open({ gameId: 'ZZMI' });
  const w = e.wins[0];
  assert.deepEqual(w.bounds, { x: 24, y: 616, width: 640, height: 400 });
  assert.equal(w.hash, 'video');
  assert.deepEqual(w.top, [true, 'screen-saver']);
  assert.equal(w.opts.skipTaskbar, true);
  assert.equal(w.opts.webPreferences.webviewTag, true);
  assert.deepEqual(w.sent.filter(([c]) => c === 'video:show'), [['video:show', { gameId: 'ZZMI' }]]);
  assert.deepEqual(keys(e.gs), ALL);
  e.video.hide();
  assert.deepEqual(keys(e.gs), [DEFAULT_HOTKEYS.toggle], '收起後只留顯示／隱藏');
  e.gs.reg.get(DEFAULT_HOTKEYS.toggle)();
  assert.equal(w.shown, true);
  assert.equal(w.calls.at(-1), 'showInactive', '不搶遊戲的焦點');
  assert.deepEqual(keys(e.gs), ALL);
  e.video.close();
  assert.equal(w.gone, true);
  assert.equal(e.gs.reg.size, 0);
  assert.ok(fs.existsSync(path.join(e.dir, 'video-window.json')));
});

test('被佔用、和面板撞鍵：記在 hotkeyErrors，其他照常', async (t) => {
  const e = setup(t, { taken: ['Alt+['], overlayKey: 'Alt+]' });
  await e.video.open({});
  const s = e.video.state();
  assert.deepEqual(Object.keys(s.hotkeyErrors).sort(), ['back', 'forward']);
  assert.match(s.hotkeyErrors.back, /佔用/);
  assert.match(s.hotkeyErrors.forward, /遊戲內面板/);
  assert.deepEqual(keys(e.gs), ['Alt+;', 'Alt+V', 'Alt+\\'].sort());
});

test('換快捷鍵：撞鍵或被佔用就丟錯並保留原本的；空字串停用；恢復預設', async (t) => {
  const e = setup(t, { taken: ['Ctrl+Q'] });
  await e.video.open({});
  assert.throws(() => e.video.setHotkey('play', 'Alt+N'), /遊戲內面板/);
  assert.throws(() => e.video.setHotkey('play', 'Alt+V'), /顯示／隱藏/);
  assert.throws(() => e.video.setHotkey('play', 'Ctrl+Q'), /佔用/);
  assert.throws(() => e.video.setHotkey('nope', 'F8'), /不認得/);
  assert.equal(e.video.state().hotkeys.play, 'Alt+\\');
  e.video.setHotkey('play', 'F8');
  assert.ok(e.gs.reg.has('F8') && !e.gs.reg.has('Alt+\\'));
  e.video.setHotkey('play', '');
  assert.ok(!e.gs.reg.has('F8'));
  e.video.suspend(true);
  assert.equal(e.gs.reg.size, 0);
  e.video.suspend(false);
  e.video.resetHotkeys();
  assert.deepEqual(keys(e.gs), ALL);
});

test('鎖定：滑鼠穿透並把焦點還給遊戲；解除鍵沒註冊成功就拒絕；重新打開會解除', async (t) => {
  const bad = setup(t, { taken: ['Alt+;'] });
  await bad.video.open({});
  assert.throws(() => bad.video.lock(true), /快捷鍵/);
  assert.equal(bad.wins[0].ignore, false);

  const e = setup(t);
  await e.video.open({});
  const w = e.wins[0];
  e.video.lock(true);
  assert.equal(w.ignore, true);
  assert.equal(w.calls.at(-1), 'blur');
  assert.equal(e.states.at(-1).locked, true);
  e.gs.reg.get('Alt+;')();
  assert.equal(w.ignore, false);
  e.video.lock(true);
  e.video.setHotkey('lock', '');
  assert.equal(e.video.state().locked, false, '解除鍵拿掉就自動解除');
  e.video.setHotkey('lock', 'Alt+;');
  e.video.lock(true);
  await e.video.open({});
  assert.equal(w.ignore, false);
});

test('只看影片時才輪詢滑鼠：進上緣 56px 叫出、離開 72px 收回', async (t) => {
  const e = setup(t);
  await e.video.open({});
  const w = e.wins[0];
  const { guest } = e.attach();
  assert.equal(e.timers.size, 0);
  guest.fire('enter-html-full-screen');
  assert.equal(e.timers.size, 1);
  const hovers = () => w.sent.filter(([c]) => c === 'video:hover').map(([, p]) => p.top);
  const at = (dy) => { e.cursor = { x: w.bounds.x + 10, y: w.bounds.y + dy }; e.tick(); };
  at(60); at(55); at(70); at(72);
  assert.deepEqual(hovers(), [true, false]);
  at(10);
  e.video.lock(true);
  assert.equal(e.timers.size, 0, '鎖定中不輪詢');
  assert.deepEqual(hovers(), [true, false, true, false]);
  e.video.lock(false);
  e.video.hide();
  assert.equal(e.timers.size, 0);
  e.gs.reg.get('Alt+V')();
  assert.equal(e.timers.size, 1);
  guest.fire('leave-html-full-screen');
  assert.equal(e.timers.size, 0);
});

test('狀態事件、播放控制、收起時暫停', async (t) => {
  const e = setup(t);
  assert.deepEqual(await e.video.control('play'), { ok: false, message: '攻略影片視窗還沒打開' });
  await e.video.open({});
  assert.equal((await e.video.control('play')).message, '影片頁面還沒載入好');
  const { guest, ran } = e.attach();
  guest.fire('media-started-playing');
  assert.equal(e.states.at(-1).playing, true);
  guest.fire('media-paused');
  assert.equal(e.states.at(-1).playing, false);
  await e.video.control('forward');
  assert.ok(ran[0][0].endsWith('("forward")'));
  assert.equal(ran[0][1], true, '要當成使用者操作');
  assert.equal((await e.video.control('pause')).ok, false, '介面只能用列出的動作');
  e.video.hide();
  assert.ok(ran.at(-1)[0].endsWith('("pause")'));
  guest.fire('media-started-playing');
  assert.ok(ran.at(-1)[0].endsWith('("pause")'), '收起時才開始播的也暫停');
  assert.equal(e.video.state().playing, false);
  assert.equal(e.video.state().sites.length, 2);
  for (const s of e.video.state().sites) assert.ok(s.search.includes('{q}') && s.home.startsWith('https://'));
});

test('透明度限制在 0.3–1、大小含工具列、記住設定', async (t) => {
  const saved = { bounds: { x: 100, y: 100, width: 500, height: 300 }, opacity: 0.5, hotkeys: { play: 'F8', back: '', lock: 'N' } };
  const e = setup(t, { saved });
  assert.deepEqual(e.video.state().hotkeys, { ...DEFAULT_HOTKEYS, play: 'F8', back: '' });
  await e.video.open({});
  const w = e.wins[0];
  assert.deepEqual(w.bounds, saved.bounds);
  assert.equal(w.opacity, 0.5);
  e.video.set({ opacity: 0.01 });
  assert.equal(w.opacity, 0.3);
  e.video.set({ opacity: NaN });
  assert.equal(w.opacity, 0.3);
  e.video.size('m');
  assert.equal(w.bounds.height, 360 + TOOLBAR_HEIGHT);
  const { guest } = e.attach();
  guest.fire('enter-html-full-screen');
  e.video.size('s');
  assert.equal(w.bounds.height, 240);
  e.video.destroy();
  const disk = JSON.parse(fs.readFileSync(path.join(e.dir, 'video-window.json'), 'utf8'));
  assert.equal(disk.opacity, 0.3);
  assert.equal(disk.bounds.width, 426);
});

test('省效能：B 站預設藏彈幕、可以打開並記住；YouTube 藏光暈；網頁的畫面迴圈降到每秒 30 次', async (t) => {
  const e = setup(t);
  await e.video.open({ gameId: 'SRMI' });
  const { guest, ran } = e.attach();
  const tick = () => new Promise((r) => setTimeout(r, 5));
  guest.fire('dom-ready');
  await tick();
  assert.match([...guest.css.values()].join(), /dm-wrap/);
  assert.ok(ran.some(([code]) => /__modhubFrames/.test(code)));
  e.video.set({ danmaku: true });
  e.video.set({ danmaku: false });
  e.video.set({ danmaku: true });
  await tick();
  assert.equal(guest.css.size, 0);
  assert.equal(e.video.state().danmaku, true);
  assert.equal(e.video.state().visible, true);
  // 上一頁的操作卡住不影響下一頁
  const insert = guest.insertCSS;
  guest.insertCSS = () => new Promise(() => {});
  e.video.set({ danmaku: false });
  await tick();
  guest.insertCSS = insert;
  guest.fire('dom-ready');
  await tick();
  assert.match([...guest.css.values()].join(), /dm-wrap/);
  guest.css.clear();
  guest.url = 'https://www.youtube.com/watch?v=a';
  guest.fire('dom-ready');
  await tick();
  assert.match([...guest.css.values()].join(), /cinematics/);
  assert.doesNotMatch([...guest.css.values()].join(), /ad-|ads/, '不動廣告');
});

test('畫面迴圈：同一輪的一起做、可以取消、間隔至少 33 毫秒', async () => {
  let rafs = 0;
  const window = { requestAnimationFrame: (f) => { rafs += 1; setTimeout(() => f(1), 1); return rafs; }, cancelAnimationFrame() {} };
  new Function('window', 'performance', `(${slowFrames})()`)(window, performance);
  let n = 0;
  const loop = () => { n += 1; window.requestAnimationFrame(loop); };
  loop();
  let other = 0;
  window.requestAnimationFrame(() => { other += 1; });
  window.cancelAnimationFrame(window.requestAnimationFrame(() => { other += 100; }));
  await new Promise((r) => setTimeout(r, 300));
  window.requestAnimationFrame = () => 0;
  assert.equal(other, 1);
  assert.ok(n >= 3 && n <= 11, `跑了 ${n} 次`);
});

test('網頁依視窗寬度縮小：B 站的桌面版面放得進小視窗', async (t) => {
  assert.equal(pageZoom('https://search.bilibili.com/all', 640), 0.58);
  assert.equal(pageZoom('https://www.bilibili.com/', 1200), 1);
  assert.equal(pageZoom('https://www.bilibili.com/', 320), 0.5);
  assert.equal(pageZoom('https://www.youtube.com/', 640), 1);
  assert.equal(pageZoom('', 320), 1);
  const e = setup(t);
  await e.video.open({ gameId: 'SRMI' });
  const { guest } = e.attach();
  guest.fire('dom-ready');
  assert.equal(guest.zoom, 0.58);
});

test('收起時靜音；螢幕不見了移回來；介面重新載入後再送一次遊戲', async (t) => {
  const e = setup(t);
  await e.video.open({ gameId: 'ZZMI' });
  const { guest } = e.attach();
  const w = e.wins[0];
  e.video.hide();
  assert.equal(guest.muted, true);
  w.bounds = { x: 9000, y: 9000, width: 640, height: 400 };
  e.video.toggle();
  assert.equal(guest.muted, false);
  assert.ok(w.bounds.x < 9000);
  assert.equal(w.calls.at(-1), 'showInactive');
  w.sent.length = 0;
  w.webContents.fire('did-finish-load');
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(w.sent.filter(([c]) => c === 'video:show'), [['video:show', { gameId: 'ZZMI' }]]);
});

test('只看影片時點視窗不搶焦點；要打字或離開後再點才拿焦點；遊戲在前景時不亂動', async (t) => {
  const e = setup(t);
  await e.video.open({ gameId: 'SRMI' });
  const { guest } = e.attach();
  const w = e.wins[0];
  const click = () => guest.fire('before-mouse-event', {}, { type: 'mouseDown' });
  w.focused = false; // 焦點在遊戲
  guest.fire('enter-html-full-screen');
  assert.equal(w.focusable, undefined, '焦點不在影片視窗時不能呼叫 setFocusable');
  w.focused = true;
  click();
  assert.equal(w.focusable, false);
  e.video.type();
  assert.deepEqual([w.focusable, w.focused, w.skipTaskbar], [true, true, true]);
  click();
  assert.equal(w.focusable, false);
  guest.fire('leave-html-full-screen');
  assert.equal(w.focusable, false, '影片自己結束全螢幕時不搶焦點');
  click();
  assert.deepEqual([w.focusable, w.focused], [true, true]);
});

test('快捷鍵：鎖定不亂動焦點，操作失敗會說原因，只看影片時工具列跟著進全螢幕', async (t) => {
  const e = setup(t);
  await e.video.open({ gameId: 'SRMI' });
  const w = e.wins[0];
  w.focused = false;
  e.video.lock(true);
  assert.ok(!w.calls.includes('blur'), '焦點在遊戲時不呼叫 blur');
  e.video.lock(false);
  e.gs.reg.get('Alt+\\')();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(w.sent.find(([c]) => c === 'video:note')[1].message, '影片頁面還沒載入好');
  const { guest } = e.attach();
  guest.fire('enter-html-full-screen');
  assert.ok(w.js.some(([code, gesture]) => /requestFullscreen/.test(code) && gesture === true));
});

// 把送進網頁的函式放進假的 DOM 裡跑
function run(action, { media = [], box = null, fullscreen = null, ad = false, player, button = null } = {}) {
  const calls = [];
  const document = {
    fullscreenElement: fullscreen,
    exitFullscreen: async () => calls.push('exit'),
    querySelectorAll: () => media,
    querySelector: () => (ad ? {} : null),
  };
  if (box) {
    box.requestFullscreen = async () => calls.push('full');
    box.querySelector = () => button && { click() { calls.push('click'); if (button.works) document.fullscreenElement = {}; } };
  }
  for (const m of media) m.closest = () => box;
  return new Function('document', 'window', `return (${guestControl})(${JSON.stringify(action)})`)(document, { player }).then((r) => ({ r, calls }));
}
const video = (size, o = {}) => ({
  paused: true, ended: false, currentTime: 10, duration: 100,
  getBoundingClientRect: () => ({ width: size, height: size }),
  play() { this.paused = false; }, pause() { this.paused = true; },
  ...o,
});

test('網頁裡挑哪個影片：正在播的優先，不然最大的看得到的', async () => {
  const big = video(500);
  const small = video(100, { paused: false });
  await run('forward', { media: [big, small] });
  assert.deepEqual([big.currentTime, small.currentTime], [10, 15]);
  small.paused = true;
  await run('back', { media: [small, big, video(0)] });
  assert.equal(big.currentTime, 5);
  await run('back', { media: [big] });
  await run('back', { media: [big] });
  assert.equal(big.currentTime, 0);
});

test('網頁裡的播放、暫停、只看影片、廣告、找不到', async () => {
  const v = video(300);
  assert.equal((await run('play', { media: [v] })).r.paused, false);
  assert.equal(v.paused, false);
  await run('pause', { media: [v] });
  assert.equal(v.paused, true);
  assert.deepEqual((await run('only', { media: [v], box: {} })).calls, ['full']);
  assert.deepEqual((await run('only', { media: [v], box: {}, button: { works: true } })).calls, ['click'], 'YouTube 按它自己的全螢幕鈕');
  assert.deepEqual((await run('only', { media: [v], box: {}, button: {} })).calls, ['click', 'full'], '鈕沒反應時自己來');
  assert.deepEqual((await run('only', { media: [v], fullscreen: {} })).calls, ['exit']);
  assert.equal((await run('only', { media: [video(0)], box: {} })).r.ok, false, 'YouTube 首頁留著看不見的播放器');
  assert.equal((await run('forward', { media: [v], ad: true })).r.ok, false);
  assert.equal(v.currentTime, 10);
  assert.deepEqual((await run('play')).r, { ok: false, message: '找不到影片' });
  const seeks = [];
  await run('forward', { player: { play() {}, getCurrentTime: () => 7, seek: (x) => seeks.push(x) } });
  assert.deepEqual(seeks, [12]);
  assert.equal((await run('play', { media: [video(1, { play() { throw new Error('x'); } })] })).r.ok, false, '不把錯誤丟進網頁');
});

test('按播放後網站馬上又暫停：回報原因', async () => {
  const v = video(300, { play() {} });
  const r = (await run('play', { media: [v] })).r;
  assert.equal(r.ok, false);
  assert.match(r.message, /網站暫停了播放/);
});

test('影片網頁當掉：離開只看影片、不再算播放中', async (t) => {
  const e = setup(t);
  await e.video.open({});
  const { guest } = e.attach();
  guest.fire('media-started-playing');
  guest.fire('enter-html-full-screen');
  guest.fire('render-process-gone', {}, { reason: 'crashed' });
  assert.deepEqual([e.video.state().only, e.video.state().playing], [false, false]);
  assert.equal(e.timers.size, 0);
});
