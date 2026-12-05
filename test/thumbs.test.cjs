const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const thumbs = require('../electron/thumbs.cjs');

test('pickWidth 往上取允許的寬度', () => {
  assert.strictEqual(thumbs.pickWidth(0), 0);
  assert.strictEqual(thumbs.pickWidth(100), 160);
  assert.strictEqual(thumbs.pickWidth(400), 400);
  assert.strictEqual(thumbs.pickWidth(9999), 640);
});

test('getThumb：小圖不縮、大圖產生並快取、做不了回傳 null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));
  const small = path.join(dir, 'small.png');
  fs.writeFileSync(small, Buffer.alloc(1000));
  let calls = 0;
  const make = () => { calls++; return Buffer.from('jpg'); };
  assert.strictEqual(thumbs.getThumb(path.join(dir, 'c'), small, 400, make), null);
  const big = path.join(dir, 'big.png');
  fs.writeFileSync(big, Buffer.alloc(200 * 1024));
  const out = thumbs.getThumb(path.join(dir, 'c'), big, 400, make);
  assert.ok(out && fs.existsSync(out));
  assert.strictEqual(thumbs.getThumb(path.join(dir, 'c'), big, 400, make), out);
  assert.strictEqual(calls, 1);
  assert.strictEqual(thumbs.getThumb(path.join(dir, 'c'), big, 240, () => null), null);
});

test('prune 刪掉最舊的', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));
  for (let i = 0; i < 5; i++) {
    const f = path.join(dir, `${i}.jpg`);
    fs.writeFileSync(f, 'x');
    fs.utimesSync(f, 1000 + i, 1000 + i);
  }
  assert.strictEqual(thumbs.prune(dir, 3), 2);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2.jpg', '3.jpg', '4.jpg']);
});
