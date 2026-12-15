const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const guard = require('../electron/crash-guard.cjs');

function fakeWin() {
  const wc = new EventEmitter();
  return { webContents: wc, destroyed: false, isDestroyed() { return this.destroyed; } };
}
const setup = (over = {}) => {
  const win = fakeWin();
  const calls = { reload: 0, ask: [], logs: [], timers: [] };
  guard.attach(win, {
    name: '主視窗',
    reload: () => { calls.reload++; },
    log: (...a) => calls.logs.push(a),
    ask: async (o) => { calls.ask.push(o); return over.answer ?? 0; },
    setTimer: (fn, ms) => { calls.timers.push({ fn, ms }); return calls.timers.length; },
    clearTimer: (id) => { calls.timers[id - 1].cleared = true; },
    ...over,
  });
  return { win, calls };
};
const tick = () => new Promise((r) => setImmediate(r));

test('政策：一分鐘內第三次崩潰就不再自動重載，過了時間重新計算', () => {
  const p = guard.createPolicy({ max: 3, windowMs: 60000 });
  assert.equal(p.record(0), 'reload');
  assert.equal(p.record(1000), 'reload');
  assert.equal(p.record(2000), 'giveup');
  assert.equal(p.record(100000), 'reload', '舊的次數過期');
});

test('崩潰時自動重新載入；正常結束不處理', async () => {
  const { win, calls } = setup();
  win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit' });
  assert.equal(calls.reload, 0);
  win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  assert.equal(calls.reload, 1);
  assert.equal(calls.logs[0][0], 'ERROR');
});

test('連續崩潰改成詢問，使用者選重新載入才載入', async () => {
  const { win, calls } = setup({ policy: { record: () => 'giveup', reset() {} } });
  win.webContents.emit('render-process-gone', {}, { reason: 'oom' });
  await tick();
  assert.equal(calls.ask.length, 1);
  assert.match(calls.ask[0].detail, /oom/);
  assert.equal(calls.reload, 1);
});

test('沒有回應超過時間才詢問；恢復回應就取消', async () => {
  const { win, calls } = setup({ answer: 1 });
  win.webContents.emit('unresponsive');
  win.webContents.emit('unresponsive');
  assert.equal(calls.timers.length, 1, '同一次卡住只排一個計時器');
  win.webContents.emit('responsive');
  assert.ok(calls.timers[0].cleared);
  win.webContents.emit('unresponsive');
  calls.timers[1].fn();
  await tick();
  assert.equal(calls.ask.length, 1);
  assert.equal(calls.reload, 0, '選「先不要」不重載');
});

test('視窗已關閉就不做事', () => {
  const { win, calls } = setup();
  win.destroyed = true;
  win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(calls.reload, 0);
});
