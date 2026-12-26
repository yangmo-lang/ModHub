// png-stream.cjs：分段寫出來的 PNG 解開後和原本的像素一模一樣
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createPng, pngSize } = require('../electron/png-stream.cjs');

/** 只解這裡寫得出來的格式：RGB、濾波 Up；順便檢查每個區塊的 CRC */
function decode(png) {
  const { width, height } = pngSize(png);
  const types = [];
  let idat = null;
  for (let p = 8; p < png.length;) {
    const n = png.readUInt32BE(p);
    const type = png.toString('latin1', p + 4, p + 8);
    assert.equal(zlib.crc32(png.subarray(p + 4, p + 8 + n)), png.readUInt32BE(p + 8 + n), type);
    if (type === 'IDAT') idat = png.subarray(p + 8, p + 8 + n);
    types.push(type);
    p += 12 + n;
  }
  assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
  const raw = zlib.inflateSync(idat);
  const stride = width * 3 + 1;
  assert.equal(raw.length, stride * height);
  const out = [];
  let above = new Array(width * 3).fill(0);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * stride], 2);
    above = above.map((v, x) => (v + raw[y * stride + 1 + x]) & 255);
    out.push(...above);
  }
  return { width, height, out };
}

test('分成幾段寫，解開後像素順序與顏色都對', async () => {
  const width = 7;
  const make = (rows, seed) => Buffer.from(Array.from({ length: width * rows * 4 }, (_, i) => (i * 37 + seed * 91) & 255));
  const parts = [[make(3, 1), 3], [make(1, 2), 1], [make(5, 3), 5]];
  const png = createPng(width);
  for (const [b, rows] of parts) await png.add(b, rows);
  const r = decode(await png.end());
  assert.deepEqual([r.width, r.height], [width, 9]);
  const all = Buffer.concat(parts.map(([b]) => b));
  const rgb = [];
  for (let i = 0; i < all.length; i += 4) rgb.push(all[i + 2], all[i + 1], all[i]);
  assert.deepEqual(r.out, rgb);
});

test('截圖大小和說好的不一樣：丟錯，不要產生歪掉的圖', async () => {
  await assert.rejects(createPng(4).add(Buffer.alloc(10), 1), /大小不對/);
});
