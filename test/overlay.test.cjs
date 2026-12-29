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

test('第一次叫出：等介面掛好才送 overlay:show；叫出中再按不會重複送', async () => {
  const sent = [];
  let asked = 0;
  class Win {
    constructor() {
      this.webContents = {
        send: (ch, p) => sent.push([ch, p, asked]),
        executeJavaScript: async () => { asked += 1; return asked >= 3; },
      };
    }
    setAlwaysOnTop() {} on() {} setBounds() {} show() {} focus() {} moveTop() {}
    isDestroyed() { return false; }
    isVisible() { return false; }
  }
  const ov = createOverlay({
    BrowserWindow: Win, load: () => {}, currentGame: () => 'SRMI', sleep: async () => {},
    listProcesses: async () => new Set(['endfield.exe']),
    screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  });
  await Promise.all([ov.show(), ov.show()]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].slice(0, 2), ['overlay:show', { gameId: 'EFMI', detected: true }]);
  assert.equal(sent[0][2], 3, '第三次詢問才就緒，就緒後才送');
  await ov.show();
  assert.equal(asked, 3, '之後不再等');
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
