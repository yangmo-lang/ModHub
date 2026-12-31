const test = require('node:test');
const assert = require('node:assert');
const { createOverlay, giveBack, normalizeHotkey, parseTasklist, detectGame, DEFAULT_HOTKEY, isGameRunning } = require('../electron/overlay.cjs');

test('快捷鍵格式：正規化、需要修飾鍵（F 鍵除外）、拒絕不認得的按鍵', () => {
  assert.equal(DEFAULT_HOTKEY, 'Alt+N');
  assert.equal(normalizeHotkey('alt+n'.replace('alt', 'Alt')), 'Alt+N');
  assert.equal(normalizeHotkey('Shift+Control+f'), 'Ctrl+Shift+F');
  assert.equal(normalizeHotkey('F9'), 'F9');
  assert.equal(normalizeHotkey('Alt+`'), 'Alt+`');
  assert.throws(() => normalizeHotkey('N'), /需要搭配/);
  assert.throws(() => normalizeHotkey('Alt+'), /請輸入|不支援/);
  assert.throws(() => normalizeHotkey('Hyper+N'), /修飾鍵/);
  assert.throws(() => normalizeHotkey('Alt+Ä'), /不支援的按鍵/);
});

test('tasklist 解析與遊戲判斷：同時開多個時以目前的遊戲優先', () => {
  const csv = '"System Idle Process","0","Services","0","8 K"\r\n"StarRail.exe","1234","Console","1","2,000,000 K"\r\n"ZenlessZoneZero.exe","5678","Console","1","1 K"\r\n';
  const names = parseTasklist(csv);
  assert.ok(names.has('starrail.exe'));
  assert.equal(detectGame(names, 'ZZMI'), 'ZZMI');
  assert.equal(detectGame(names, 'WWMI'), 'SRMI');
  assert.equal(detectGame(parseTasklist(''), 'SRMI'), null);
});

function fakeShortcut(taken = []) {
  const reg = new Map();
  return {
    reg,
    register: (k, fn) => { if (taken.includes(k) || reg.has(k)) return false; reg.set(k, fn); return true; },
    unregister: (k) => { reg.delete(k); },
    isRegistered: (k) => reg.has(k),
  };
}

test('換快捷鍵：成功才換；被佔用時保留原本的；空字串 = 停用；錄製時可暫停', () => {
  const gs = fakeShortcut(['Ctrl+Q']);
  const ov = createOverlay({ globalShortcut: gs });
  assert.equal(ov.setHotkey('Alt+N'), 'Alt+N');
  assert.deepEqual([...gs.reg.keys()], ['Alt+N']);

  assert.throws(() => ov.setHotkey('Ctrl+Q'), /佔用/);
  assert.equal(ov.hotkey, 'Alt+N');
  assert.deepEqual([...gs.reg.keys()], ['Alt+N'], '失敗時恢復原本的快捷鍵');

  assert.equal(ov.setHotkey('Alt+M'), 'Alt+M');
  assert.deepEqual([...gs.reg.keys()], ['Alt+M']);

  ov.suspend(true);
  assert.equal(gs.reg.size, 0);
  ov.suspend(false);
  assert.deepEqual([...gs.reg.keys()], ['Alt+M']);

  ov.suspend(true);
  assert.equal(ov.setHotkey('Alt+M'), 'Alt+M', '錄製到同一組合時恢復註冊');
  assert.deepEqual([...gs.reg.keys()], ['Alt+M']);

  assert.equal(ov.setHotkey(''), '');
  assert.equal(gs.reg.size, 0);
  ov.destroy();
});

test('還焦點給遊戲：有焦點時先取消置頂再放，做完恢復；沒有焦點時不動置頂', () => {
  const calls = [];
  const win = (focused) => ({ isFocused: () => focused, isDestroyed: () => false, setAlwaysOnTop: (v) => calls.push(v) });
  giveBack(win(true), () => calls.push('hide'));
  assert.deepEqual(calls.splice(0), [false, 'hide', true]);
  giveBack(win(false), () => calls.push('hide'));
  assert.deepEqual(calls, ['hide']);
});

test('第一次叫出：等介面掛好才送；不等程序清單就出來，偵測到別款才更正，下次直接用偵測到的', async () => {
  const sent = [];
  let asked = 0;
  class Win {
    constructor() {
      this.webContents = {
        send: (ch, p) => sent.push([ch, p, asked]),
        executeJavaScript: async () => { asked += 1; return asked >= 3; },
        on() {},
      };
    }
    setAlwaysOnTop() {} on() {} setBounds() {} show() {} focus() {} moveTop() {}
    isDestroyed() { return false; }
    isVisible() { return visible; }
  }
  let visible = false;
  let answer;
  const ov = createOverlay({
    BrowserWindow: Win, load: () => {}, currentGame: () => 'SRMI', sleep: async () => {},
    listProcesses: () => new Promise((r) => { answer = (...n) => r(new Set(n)); }),
    screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  });
  await Promise.all([ov.show(), ov.show()]);
  const flush = () => new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.map((s) => s[1]), [{ gameId: 'SRMI', detected: false }], '叫出中再按不會重複送');
  assert.equal(sent[0][2], 3, '第三次詢問才就緒，就緒後才送');
  visible = true;
  answer('endfield.exe');
  await flush();
  assert.deepEqual(sent.at(-1)[1], { gameId: 'EFMI', detected: true, correction: true });
  visible = false;
  await ov.show();
  assert.equal(asked, 3, '之後不再等');
  assert.deepEqual(sent.at(-1)[1], { gameId: 'EFMI', detected: true }, '上次偵測到的先顯示');
  visible = true;
  answer('endfield.exe');
  await flush();
  assert.equal(sent.length, 3, '一樣就不再送');
  visible = false;
  await ov.show();
  answer();
  await flush();
  assert.equal(sent.length, 4, '已經收起來就不送');
  await ov.show();
  assert.deepEqual(sent.at(-1)[1], { gameId: 'SRMI', detected: false }, '遊戲關了：回到 ModHub 選的那款');
});

test('判斷單一遊戲是否在執行', async () => {
  const list = async () => new Set(['starrail.exe']);
  assert.equal(await isGameRunning('SRMI', list), true);
  assert.equal(await isGameRunning('ZZMI', list), false);
  assert.equal(await isGameRunning('NOPE', list), false);
  assert.equal(await isGameRunning('GIMI', async () => new Set(['yuanshen.exe'])), true, '國服原神');
  assert.equal(detectGame(new Set(['yuanshen.exe']), 'SRMI'), 'GIMI');
  assert.equal(require('../electron/daily-queue.cjs').userPlaying(new Set(['yuanshen.exe']), { idleSeconds: 1, locked: false }), true);
});

test('面板重新載入（當掉、換語言）：還開著就再告訴它是哪個遊戲；收著的等下次叫出', async () => {
  const sent = [];
  let win;
  class Win {
    constructor() {
      win = this;
      this.visible = false;
      this.webContents = { send: (ch, p) => sent.push([ch, p]), executeJavaScript: async () => true, on: (e, f) => { this[e] = f; } };
    }
    setAlwaysOnTop() {} on() {} setBounds() {} focus() {} moveTop() {} blur() {}
    show() { this.visible = true; }
    hide() { this.visible = false; }
    isFocused() { return false; }
    isDestroyed() { return false; }
    isVisible() { return this.visible; }
  }
  const ov = createOverlay({
    BrowserWindow: Win, load: () => {}, currentGame: () => 'SRMI', sleep: async () => {}, listProcesses: async () => new Set(['endfield.exe']),
    screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  });
  await ov.show();
  await new Promise((r) => setImmediate(r));
  sent.length = 0;
  await win['did-finish-load']();
  assert.deepEqual(sent, [['overlay:show', { gameId: 'EFMI', detected: true }]]);
  ov.hide();
  await win['did-finish-load']();
  assert.equal(sent.length, 1);
});

test('holdBlur：送按鍵給遊戲期間失去焦點不收起面板，結束後帶回焦點', async () => {
  const events = [];
  let win;
  class Win {
    constructor() {
      win = this;
      this.visible = false;
      this.focused = false;
      this.listeners = {};
      this.webContents = { send() {}, executeJavaScript: async () => true, on() {} };
    }
    setAlwaysOnTop(v) { events.push(`top:${v}`); }
    on(e, f) { this.listeners[e] = f; }
    setBounds() {}
    show() { this.visible = true; }
    hide() { this.visible = false; events.push('hide'); }
    focus() { this.focused = true; events.push('focus'); }
    blur() { this.focused = false; events.push('blur'); this.listeners.blur?.(); }
    moveTop() { events.push('moveTop'); }
    isFocused() { return this.focused; }
    isDestroyed() { return false; }
    isVisible() { return this.visible; }
  }
  const ov = createOverlay({
    BrowserWindow: Win, load: () => {}, currentGame: () => 'SRMI', sleep: async () => {}, listProcesses: async () => new Set(),
    screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  });
  await ov.show();
  events.length = 0;
  const res = await ov.holdBlur(async () => {
    events.push('send');
    return { ok: true };
  });
  assert.deepEqual(res, { ok: true });
  assert.equal(win.visible, true, '送鍵期間 blur 不能收起面板');
  assert.equal(events.includes('hide'), false);
  assert.deepEqual(events, ['top:false', 'blur', 'top:true', 'send', 'focus', 'moveTop']);
  // holdBlur 結束後，一般 blur 照常收起面板
  win.blur();
  assert.equal(win.visible, false);
});
