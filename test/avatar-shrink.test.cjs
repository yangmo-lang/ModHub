const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { shrinkAvatar, shrinkStoredAvatars } = require('../electron/characters.cjs');

/** 只有檔頭是真的 PNG（寬高），後面補到指定大小 */
function png(width, height, size) {
  const b = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-avatar-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'characters', 'EFMI', 'avatars');
  fs.mkdirSync(dir, { recursive: true });
  const put = (name, buf) => { const f = path.join(dir, name); fs.writeFileSync(f, buf); return f; };
  return { root, dir, put };
}

test('大的 PNG 頭像縮到最長邊 256；小的、尺寸本來就小的、不是 PNG 的不動', async (t) => {
  const s = setup(t);
  const sizes = [];
  const resize = (_b, w, h) => { sizes.push([w, h]); return Buffer.alloc(1000); };
  const big = s.put('a.png', png(600, 300, 500 * 1024));
  assert.equal(await shrinkAvatar(big, resize), true);
  assert.equal(fs.statSync(big).size, 1000);
  assert.deepEqual(sizes, [[256, 128]]);
  for (const f of [s.put('b.png', png(600, 600, 100 * 1024)), s.put('c.png', png(256, 256, 500 * 1024)), s.put('d.png', Buffer.alloc(500 * 1024))]) {
    assert.equal(await shrinkAvatar(f, resize), false);
  }
  assert.equal(sizes.length, 1);
});

test('縮圖失敗或沒有比較小：原檔保留、不留暫存檔', async (t) => {
  const s = setup(t);
  const f = s.put('a.png', png(600, 600, 500 * 1024));
  for (const resize of [() => null, () => Buffer.alloc(0), () => Buffer.alloc(600 * 1024), () => { throw new Error('壞了'); }]) {
    assert.equal(await shrinkAvatar(f, resize), false);
  }
  assert.equal(fs.statSync(f).size, 500 * 1024);
  assert.deepEqual(fs.readdirSync(s.dir), ['a.png']);
  assert.equal(await shrinkAvatar(path.join(s.dir, 'none.png')), false);
});

test('背景轉換已經存下來的頭像；跑第二次沒事做', async (t) => {
  const s = setup(t);
  s.put('a.png', png(512, 512, 500 * 1024));
  s.put('b.webp', Buffer.alloc(500 * 1024));
  const resize = () => Buffer.alloc(1000);
  assert.equal(await shrinkStoredAvatars(s.root, { resize, pauseMs: 0 }), 1);
  assert.equal(await shrinkStoredAvatars(s.root, { resize, pauseMs: 0 }), 0);
});
