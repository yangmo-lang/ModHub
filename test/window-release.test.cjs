const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { createReleaser, DEFAULT_DELAY_MS } = require('../electron/window-release.cjs');

function setup({ can = () => true } = {}) {
  const timers = new Map();
  let id = 0;
  const released = [];
  const releaser = createReleaser({
    canRelease: can,
    release: (w) => released.push(w),
    setTimer: (fn, ms) => { timers.set(++id, { fn, ms }); return id; },
    clearTimer: (t) => timers.delete(t),
  });
  const win = Object.assign(new EventEmitter(), {
    visible: true,
    isVisible() { return this.visible; },
    isDestroyed: () => false,
    hide() { this.visible = false; this.emit('hide'); },
    show() { this.visible = true; this.emit('show'); },
  });
  releaser.attach(win);
  const fire = () => {
    const [key, t] = [...timers][0];
    timers.delete(key);
    t.fn();
  };
  return { timers, released, win, fire };
}

test('隱藏 10 分鐘後釋放', () => {
  const { timers, released, win, fire } = setup();
  assert.equal(timers.size, 0);
  win.hide();
  assert.deepEqual([...timers.values()].map((t) => t.ms), [DEFAULT_DELAY_MS]);
  assert.equal(DEFAULT_DELAY_MS, 600000);
  fire();
  assert.deepEqual(released, [win]);
  assert.equal(timers.size, 0);
});

test('重新顯示就取消；再隱藏重新計時', () => {
  const { timers, released, win } = setup();
  win.hide();
  win.show();
  assert.equal(timers.size, 0);
  win.hide();
  win.hide();
  assert.equal(timers.size, 1, '不會疊出好幾個計時器');
  win.emit('closed');
  assert.equal(timers.size, 0);
  assert.deepEqual(released, []);
});

test('現在不方便釋放（或判斷失敗）就晚點再試', () => {
  let n = 0;
  const { timers, released, win, fire } = setup({
    can: () => { n += 1; if (n === 1) return false; if (n === 2) throw new Error('x'); return true; },
  });
  win.hide();
  fire();
  fire();
  assert.deepEqual(released, []);
  assert.equal(timers.size, 1);
  fire();
  assert.deepEqual(released, [win]);
});

test('時間到時視窗看得到（例如只是最小化）就不釋放', () => {
  const { timers, released, win, fire } = setup();
  win.hide();
  win.visible = true; // 沒有送出 show 事件
  fire();
  assert.deepEqual(released, []);
  assert.equal(timers.size, 0);
});
