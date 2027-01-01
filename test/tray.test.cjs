const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { createTray, menuTemplate, trayOptions } = require('../electron/tray.cjs');

function fakes() {
  const trays = [];
  class Tray extends EventEmitter {
    constructor(icon) { super(); this.icon = icon; trays.push(this); this.balloons = []; }
    setToolTip(t) { this.tip = t; }
    setContextMenu(m) { this.menu = m; }
    displayBalloon(b) { this.balloons.push(b); }
    destroy() { this.destroyed = true; }
  }
  const Menu = { buildFromTemplate: (t) => t };
  class Win extends EventEmitter {
    constructor() { super(); this.visible = true; this.min = false; }
    hide() { this.visible = false; }
    show() { this.visible = true; }
    focus() {}
    restore() { this.min = false; }
    isMinimized() { return this.min; }
    isDestroyed() { return false; }
    close() { const e = { prevented: false, preventDefault() { this.prevented = true; } }; this.emit('close', e); return e.prevented; }
  }
  return { trays, Tray, Menu, Win };
}

test('預設：最小化與關閉都縮到系統匣', () => {
  assert.deepEqual(trayOptions({}), { trayOnMinimize: true, trayOnClose: true });
  assert.deepEqual(trayOptions({ trayOnClose: false }), { trayOnMinimize: true, trayOnClose: false });
});

test('選單顯示目前的快捷鍵', () => {
  const labels = menuTemplate({ hotkey: 'Alt+N' }).map((x) => x.label || x.type);
  assert.deepEqual(labels, ['開啟 ModHub', '遊戲內面板（Alt+N）', 'separator', '結束 ModHub']);
  assert.equal(menuTemplate({ hotkey: '' })[1].label, '遊戲內面板');
});

test('關閉 / 最小化依設定縮到系統匣；結束時照常關閉；點圖示叫回視窗', () => {
  const { trays, Tray, Menu, Win } = fakes();
  let settings = {};
  let quitting = false;
  const win = new Win();
  const t = createTray({ Tray, Menu, icon: 'x.png', getWindow: () => win, getSettings: () => settings, getHotkey: () => 'Alt+N', onOverlay() {}, onQuit() {} });
  t.attach(win, () => quitting);

  assert.equal(win.close(), true, '預設按 ✕ 不關閉');
  assert.equal(win.visible, false);
  assert.equal(trays[0].balloons.length, 1, '第一次縮到系統匣有提示');

  trays[0].emit('click');
  assert.equal(win.visible, true);

  win.emit('minimize');
  assert.equal(win.visible, false);
  assert.equal(trays[0].balloons.length, 1, '提示只出現一次');
  trays[0].emit('double-click');

  settings = { trayOnClose: false, trayOnMinimize: false };
  assert.equal(win.close(), false, '關掉設定後照常關閉');
  win.emit('minimize');
  assert.equal(win.visible, true);

  settings = {};
  quitting = true;
  assert.equal(win.close(), false, '結束程式時不攔截');
  assert.match(trays[0].menu[1].label, /Alt\+N/);
});

test('啟動遊戲子選單：每個遊戲各有直接啟動與開啟 XXMI 兩項', () => {
  const calls = [];
  const games = [{ id: 'SRMI', name: '崩壞：星穹鐵道', short: '星鐵' }, { id: 'EFMI', name: '明日方舟：終末地', short: '終末地' }];
  const menu = menuTemplate({ hotkey: 'Alt+N', games, onLaunch: (id, o) => calls.push([id, o.gui]) });
  assert.deepEqual(menu.map((x) => x.label || x.type), ['開啟 ModHub', '啟動遊戲', '遊戲內面板（Alt+N）', 'separator', '結束 ModHub']);
  const sub = menu[1].submenu;
  assert.deepEqual(sub.map((x) => x.label || x.type), ['崩壞：星穹鐵道', '明日方舟：終末地', 'separator', '在 XXMI Launcher 開啟：星鐵', '在 XXMI Launcher 開啟：終末地']);
  sub[1].click();
  sub[3].click();
  assert.deepEqual(calls, [['EFMI', false], ['SRMI', true]]);
});

test('從系統匣啟動失敗時用氣球提示', async () => {
  const { trays, Tray, Menu, Win } = fakes();
  const win = new Win();
  const t = createTray({
    Tray, Menu, icon: 'x.png', getWindow: () => win, getSettings: () => ({}), getHotkey: () => '',
    games: [{ id: 'ZZMI', name: '絕區零' }],
    onLaunch: () => Promise.reject(new Error('找不到 XXMI Launcher')), isRunning: () => false,
    onOverlay() {}, onQuit() {},
  });
  assert.equal(trays[0].menu[1].label, '啟動遊戲');
  await t.launch('ZZMI', { gui: false });
  assert.equal(trays[0].balloons.at(-1).title, '無法啟動遊戲');
  assert.match(trays[0].balloons.at(-1).content, /找不到 XXMI/);
});

test('套用預設組合子選單：只列有組合的遊戲，點了呼叫 onApplyPreset', () => {
  const calls = [];
  const t = menuTemplate({
    hotkey: '',
    presets: [
      { gameId: 'SRMI', name: '星鐵', items: [{ id: 'p1', name: '日常', count: 12 }, { id: '__backup', name: '套用前的狀態', count: 9, auto: true }] },
      { gameId: 'ZZMI', name: '絕區零', items: [] },
    ],
    onApplyPreset: (g, id, name) => calls.push([g, id, name]),
  });
  const sub = t.find((x) => x.label === '套用預設組合').submenu;
  assert.deepEqual(sub.map((x) => x.label), ['星鐵']);
  assert.deepEqual(sub[0].submenu.map((x) => x.label), ['日常　12 個', '套用前的狀態（自動）　9 個']);
  sub[0].submenu[0].click();
  assert.deepEqual(calls, [['SRMI', 'p1', '日常']]);
  assert.ok(!menuTemplate({ presets: [{ gameId: 'ZZMI', name: 'x', items: [] }], onApplyPreset() {} }).some((x) => x.label === '套用預設組合'));
});

test('從系統匣套用：成功與失敗都用氣球提示', async () => {
  const { trays, Tray, Menu, Win } = fakes();
  const win = new Win();
  let fail = false;
  const t = createTray({
    Tray, Menu, icon: 'x', getWindow: () => win, getSettings: () => ({}), getHotkey: () => '', onOverlay() {}, onQuit() {},
    getPresets: () => [{ gameId: 'SRMI', name: '星鐵', items: [{ id: 'p', name: '日常', count: 1 }] }],
    onApplyPreset: async () => { if (fail) throw new Error('找不到 Mods 資料夾'); return { enabled: 2, disabled: 3, missing: [] }; },
  });
  assert.ok(trays[0].menu.some((x) => x.label === '套用預設組合'));
  await t.applyPreset('SRMI', 'p', '日常');
  assert.match(trays[0].balloons.at(-1).content, /啟用 2 個、停用 3 個/);
  fail = true;
  await t.applyPreset('SRMI', 'p', '日常');
  assert.equal(trays[0].balloons.at(-1).iconType, 'error');
});

test('主視窗已釋放：點圖示、選單、氣球提示都交給 showWindow 重新建立', () => {
  const { trays, Tray, Menu } = fakes();
  let shown = 0;
  const t = createTray({
    Tray, Menu, icon: 'x', getWindow: () => null, showWindow: () => { shown += 1; },
    getSettings: () => ({}), getHotkey: () => '', onOverlay() {}, onQuit() {},
  });
  trays[0].emit('click');
  trays[0].emit('double-click');
  trays[0].emit('balloon-click');
  trays[0].menu[0].click();
  assert.equal(shown, 4);
  t.balloon('標題', '內容', 'error');
  assert.deepEqual(trays[0].balloons.at(-1), { iconType: 'error', title: '標題', content: '內容' });
});

test('從系統匣啟動：成功有回饋；遊戲已在執行先講，30 秒內再點才照樣啟動', async () => {
  const { trays, Tray, Menu, Win } = fakes();
  let running = false;
  let clock = 1000000;
  const calls = [];
  const win = new Win();
  const t = createTray({
    Tray, Menu, icon: 'x.png', getWindow: () => win, getSettings: () => ({}), getHotkey: () => '',
    games: [{ id: 'ZZMI', name: '絕區零' }],
    onLaunch: async (id, o) => calls.push([id, o.gui]),
    isRunning: async () => running, now: () => clock,
    onOverlay() {}, onQuit() {},
  });
  await t.launch('ZZMI', { gui: false });
  assert.match(trays[0].balloons.at(-1).title, /啟動絕區零/);
  running = true;
  await t.launch('ZZMI', { gui: false });
  assert.equal(calls.length, 1);
  assert.match(trays[0].balloons.at(-1).title, /已經在執行/);
  clock += 5000;
  await t.launch('ZZMI', { gui: false });
  assert.equal(calls.length, 2);
  clock += 60000;
  await t.launch('ZZMI', { gui: false });
  assert.equal(calls.length, 2, '過了時間要重新提醒');
  await t.launch('ZZMI', { gui: true });
  assert.equal(calls.length, 3, '只開 XXMI 視窗不用檢查');
});

test('套用組合有失敗：氣球講失敗數與原因，不說已套用', async () => {
  const { trays, Tray, Menu } = fakes();
  const t = createTray({
    Tray, Menu, icon: 'x', getWindow: () => null, getSettings: () => ({}), getHotkey: () => '', onOverlay() {}, onQuit() {},
    onApplyPreset: async () => ({ enabled: 0, disabled: 0, missing: [], errors: ['A：被占用'] }),
  });
  await t.applyPreset('SRMI', 'p1', '日常');
  const b = trays[0].balloons.at(-1);
  assert.equal(b.iconType, 'error');
  assert.match(b.title, /沒有完全套用/);
  assert.match(b.content, /1 個失敗：A：被占用/);
});
