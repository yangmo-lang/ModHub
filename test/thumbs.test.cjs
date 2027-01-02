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

test('prune 刪掉最舊的（支援張數上限、大小上限與非同步清殘留 .tmp）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));
  for (let i = 0; i < 5; i++) {
    const f = path.join(dir, `${i}.jpg`);
    fs.writeFileSync(f, Buffer.alloc(100));
    fs.utimesSync(f, 1000 + i, 1000 + i);
  }
  assert.strictEqual(thumbs.prune(dir, 3), 2);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2.jpg', '3.jpg', '4.jpg']);
  // 大小上限 250 bytes：應刪掉最舊的 2.jpg，剩 200 bytes
  const staleTmp = path.join(dir, 'old.tmp');
  const freshTmp = path.join(dir, 'new.tmp');
  fs.writeFileSync(staleTmp, 'x');
  fs.utimesSync(staleTmp, 1000, 1000);
  fs.writeFileSync(freshTmp, 'x');
  const removed = await thumbs.pruneAsync(dir, 10, 250, Date.now());
  assert.strictEqual(removed, 2); // old.tmp + 2.jpg
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['3.jpg', '4.jpg', 'new.tmp']);
});

function png(w, h, pad = 0) {
  const b = Buffer.alloc(33 + pad);
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

test('imageSize 讀得出 PNG / JPEG / GIF / BMP / WebP 的寬高', () => {
  assert.deepStrictEqual(thumbs.imageSize(png(1920, 1080)), { width: 1920, height: 1080 });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xd0, 0x05, 0x00, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepStrictEqual(thumbs.imageSize(jpg), { width: 1280, height: 720 });
  const gif = Buffer.alloc(24); gif.write('GIF89a', 0, 'ascii'); gif.writeUInt16LE(300, 6); gif.writeUInt16LE(200, 8);
  assert.deepStrictEqual(thumbs.imageSize(gif), { width: 300, height: 200 });
  const bmp = Buffer.alloc(30); bmp.write('BM', 0, 'ascii'); bmp.writeInt32LE(640, 18); bmp.writeInt32LE(-480, 22);
  assert.deepStrictEqual(thumbs.imageSize(bmp), { width: 640, height: 480 });
  const webp = Buffer.alloc(30); webp.write('RIFF', 0, 'ascii'); webp.write('WEBP', 8, 'ascii'); webp.write('VP8X', 12, 'ascii');
  webp.writeUIntLE(1999, 24, 3); webp.writeUIntLE(999, 27, 3);
  assert.deepStrictEqual(thumbs.imageSize(webp), { width: 2000, height: 1000 });
  assert.strictEqual(thumbs.imageSize(Buffer.from('not an image at all, really')), null);
});

test('getThumbAsync：窄圖不縮、同一張同時要只做一次、限制同時數量', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));
  const narrow = path.join(dir, 'narrow.png');
  fs.writeFileSync(narrow, png(300, 300, 200 * 1024));
  let calls = 0;
  const make = async (_f, _w, size) => { calls++; assert.ok(size); await new Promise((r) => setTimeout(r, 20)); return Buffer.from('jpg'); };
  assert.strictEqual(await thumbs.getThumbAsync(path.join(dir, 'c'), narrow, 400, make), null);
  assert.strictEqual(calls, 0);
  const big = path.join(dir, 'big.png');
  fs.writeFileSync(big, png(4000, 2000, 200 * 1024));
  const [a, b] = await Promise.all([
    thumbs.getThumbAsync(path.join(dir, 'c'), big, 400, make),
    thumbs.getThumbAsync(path.join(dir, 'c'), big, 400, make),
  ]);
  assert.ok(a && fs.existsSync(a));
  assert.strictEqual(a, b);
  assert.strictEqual(calls, 1);
  assert.strictEqual(await thumbs.getThumbAsync(path.join(dir, 'c'), big, 400, make), a);
  assert.strictEqual(calls, 1);

  const limit = thumbs.limiter(2);
  let active = 0; let peak = 0;
  await Promise.all(Array.from({ length: 6 }, () => limit(async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; })));
  assert.strictEqual(peak, 2);
});

test('nativeMakerAsync：自己讀得懂就自己縮；讀不懂才用系統的，比例不對就不用', async () => {
  const img = (w, h) => ({ isEmpty: () => false, getSize: () => ({ width: w, height: h }), toJPEG: () => Buffer.from(`sys${w}x${h}`) });
  const fake = (thumbSize) => ({ createThumbnailFromPath: async () => img(...thumbSize) });
  const big = { width: 4000, height: 2000 };
  assert.strictEqual(String(await thumbs.nativeMakerAsync(fake([400, 200]), () => Buffer.from('own'))('x', 400, big)), 'own');
  const own = () => Buffer.from('own');
  const jpg = { width: 8000, height: 4000 };
  assert.strictEqual(String(await thumbs.nativeMakerAsync(fake([400, 200]), own)('x.JPG', 400, jpg)), 'sys400x200'); // 很大的 JPG 先用系統的
  assert.strictEqual(String(await thumbs.nativeMakerAsync(fake([400, 400]), own)('x.jpg', 400, jpg)), 'own');
  const fallback = () => null;
  assert.strictEqual(String(await thumbs.nativeMakerAsync(fake([400, 200]), fallback)('x', 400, { width: 4000, height: 2000 })), 'sys400x200');
  assert.strictEqual(String(await thumbs.nativeMakerAsync(fake([400, 400]), fallback)('x', 400, big)), 'null');
  assert.strictEqual(String(await thumbs.nativeMakerAsync(fake([96, 48]), fallback)('x', 400, big)), 'null');
  assert.strictEqual(String(await thumbs.nativeMakerAsync({ createThumbnailFromPath: async () => { throw new Error('no'); } }, fallback)('x', 400, big)), 'null');
  assert.strictEqual(await thumbs.nativeMakerAsync(fake([400, 200]), fallback)('x', 400, { width: 420, height: 210 }), null); // 本來就小：不用縮
});

test('getThumbAsync：make 明確回 null 時記憶負快取，拋錯則不快取並支援預讀 stat', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-neg-'));
  const f1 = path.join(dir, 'a.png');
  fs.writeFileSync(f1, png(2000, 1000, 200 * 1024));
  const st1 = fs.statSync(f1);
  let nullCalls = 0;
  const makeNull = async () => { nullCalls++; return null; };
  assert.strictEqual(await thumbs.getThumbAsync(path.join(dir, 'c'), f1, 400, makeNull, { stat: st1 }), null);
  assert.strictEqual(await thumbs.getThumbAsync(path.join(dir, 'c'), f1, 400, makeNull, { stat: st1 }), null);
  assert.strictEqual(nullCalls, 1);

  const f2 = path.join(dir, 'b.png');
  fs.writeFileSync(f2, png(2000, 1000, 200 * 1024));
  let errCalls = 0;
  const makeFlaky = async () => { errCalls++; if (errCalls === 1) throw new Error('transient'); return Buffer.from('ok'); };
  assert.strictEqual(await thumbs.getThumbAsync(path.join(dir, 'c'), f2, 400, makeFlaky), null);
  const out = await thumbs.getThumbAsync(path.join(dir, 'c'), f2, 400, makeFlaky);
  assert.ok(out && fs.existsSync(out));
  assert.strictEqual(errCalls, 2);
});
