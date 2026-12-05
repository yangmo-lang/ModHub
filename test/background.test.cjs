const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bg = require('../electron/background.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-bg-'));

test('isImage 只認圖片副檔名', () => {
  assert.ok(bg.isImage('C:\\a\\b.PNG'));
  assert.ok(bg.isImage('x.webp'));
  assert.ok(!bg.isImage('x.exe'));
  assert.ok(!bg.isImage(''));
});

test('importBackground 複製圖片並清掉舊的背景', () => {
  const ud = tmp();
  const src = path.join(ud, 'pic.JPG');
  fs.writeFileSync(src, 'a');
  const first = bg.importBackground(ud, src, 1);
  assert.strictEqual(path.dirname(first), bg.bgDir(ud));
  assert.strictEqual(path.basename(first), 'bg-1.jpg');
  const second = bg.importBackground(ud, src, 2);
  assert.deepStrictEqual(fs.readdirSync(bg.bgDir(ud)), ['bg-2.jpg']);
  assert.strictEqual(fs.readFileSync(second, 'utf8'), 'a');
  assert.ok(fs.existsSync(src), '原圖不能被動到');
});

test('importBackground 拒絕非圖片', () => {
  const ud = tmp();
  const src = path.join(ud, 'evil.exe');
  fs.writeFileSync(src, 'a');
  assert.throws(() => bg.importBackground(ud, src), /只支援/);
});

test('clearBackground 刪光背景資料夾', () => {
  const ud = tmp();
  const src = path.join(ud, 'p.png');
  fs.writeFileSync(src, 'a');
  bg.importBackground(ud, src, 3);
  bg.clearBackground(ud);
  assert.deepStrictEqual(fs.readdirSync(bg.bgDir(ud)), []);
  bg.clearBackground(path.join(ud, 'nope')); // 資料夾不存在也不會出錯
});

test('clampStyle 限制數值範圍', () => {
  assert.deepStrictEqual(bg.clampStyle({ bgDim: 200, bgBlur: -3 }), { bgDim: 95, bgBlur: 0 });
  assert.deepStrictEqual(bg.clampStyle({ bgDim: '40.4' }), { bgDim: 40 });
  assert.deepStrictEqual(bg.clampStyle({}), {});
});
