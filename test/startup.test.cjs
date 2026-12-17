const test = require('node:test');
const assert = require('node:assert');
const startup = require('../electron/startup.cjs');

test('開機啟動：打包版才登記，帶 --hidden', () => {
  const calls = [];
  const app = (isPackaged) => ({ isPackaged, setLoginItemSettings: (o) => calls.push(o) });
  assert.equal(startup.applyLoginItem(app(false), true), false);
  assert.equal(calls.length, 0);
  assert.equal(startup.applyLoginItem(app(true), true), true);
  assert.deepEqual(calls[0], { openAtLogin: true, args: ['--hidden'] });
  startup.applyLoginItem(app(true), undefined);
  assert.equal(calls[1].openAtLogin, false);
});

test('開機啟動時先不顯示主視窗', () => {
  assert.equal(startup.startHidden(['ModHub.exe', '--hidden'], null), true);
  assert.equal(startup.startHidden(['ModHub.exe'], { wasOpenedAtLogin: true }), true);
  assert.equal(startup.startHidden(['ModHub.exe'], { wasOpenedAtLogin: false }), false);
  assert.equal(startup.startHidden(undefined, undefined), false);
});
