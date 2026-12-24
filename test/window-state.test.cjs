const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { fit, load, track } = require('../electron/window-state.cjs');

const screen = [{ x: 0, y: 0, width: 1920, height: 1040 }];

test('沒存過或壞掉：用預設大小，不指定位置', () => {
  assert.deepEqual(fit(null, screen), { width: 1400, height: 900, maximized: false });
  assert.deepEqual(fit({ width: 'x' }, screen), { width: 1400, height: 900, maximized: false });
});

test('位置與大小照舊；太小的拉到下限、比螢幕大的縮到螢幕', () => {
  assert.deepEqual(fit({ x: 100, y: 50, width: 1200, height: 800, maximized: true }, screen), { x: 100, y: 50, width: 1200, height: 800, maximized: true });
  assert.deepEqual(fit({ x: 0, y: 0, width: 300, height: 4000 }, screen), { x: 0, y: 0, width: 960, height: 1040, maximized: false });
});

test('原本的螢幕拔掉了：不帶位置，免得開在看不到的地方', () => {
  const r = fit({ x: 2500, y: 100, width: 1200, height: 800 }, screen);
  assert.equal(r.x, undefined);
  assert.equal(r.width, 1200);
  assert.equal(fit({ x: 100, y: -500, width: 1200, height: 800 }, screen).y, undefined);
});

test('隱藏時存檔；最小化後仍記得原本是最大化', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mh-win-')), 'window-state.json');
  const win = new EventEmitter();
  win.isDestroyed = () => false;
  win.getNormalBounds = () => ({ x: 10, y: 20, width: 1100, height: 700 });
  track(win, file, { delayMs: 1 });
  win.emit('maximize');
  win.emit('hide');
  assert.deepEqual(load(file, screen), { x: 10, y: 20, width: 1100, height: 700, maximized: true });
  win.emit('closed');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
