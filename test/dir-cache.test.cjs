const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dirCache = require('../electron/dir-cache.cjs');
const scanner = require('../electron/scanner.cjs');
const keybinds = require('../electron/keybinds.cjs');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-dircache-'));
}
const write = (f, text = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const names = (dir) => dirCache.list(dir).map((e) => e.name).sort();
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** 把時鐘往後撥，讓剛建立的資料夾算「已經穩定」、可以被快取信任；回傳列舉次數的計數器 */
function settled(t) {
  dirCache.clear();
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + 60000);
  return t.mock.method(fs, 'readdirSync').mock;
}

test('沒變動的資料夾不重新列舉，只回傳掃描用得到的項目', (t) => {
  const root = tmp();
  write(path.join(root, 'a.ini'));
  write(path.join(root, 'preview.png'));
  write(path.join(root, '_cover.bmp'));
  write(path.join(root, 'mesh.buf'));
  write(path.join(root, 'sub', 'b.dds'));
  const readdir = settled(t);
  assert.deepStrictEqual(names(root), ['_cover.bmp', 'a.ini', 'preview.png', 'sub']);
  assert.deepStrictEqual(names(root), ['_cover.bmp', 'a.ini', 'preview.png', 'sub']);
  assert.strictEqual(readdir.callCount(), 1);
});

test('快取後新增、刪除、改名都看得到', (t) => {
  const root = tmp();
  write(path.join(root, 'a.ini'));
  settled(t);
  assert.deepStrictEqual(names(root), ['a.ini']);
  sleep(30);
  write(path.join(root, 'b.ini'));
  assert.deepStrictEqual(names(root), ['a.ini', 'b.ini']);
  sleep(30);
  fs.renameSync(path.join(root, 'a.ini'), path.join(root, 'DISABLED_a.ini'));
  assert.deepStrictEqual(names(root), ['b.ini', 'DISABLED_a.ini'].sort());
  sleep(30);
  fs.rmSync(path.join(root, 'b.ini'));
  assert.deepStrictEqual(names(root), ['DISABLED_a.ini']);
});

test('資料夾的修改時間被工具設回舊值，仍然看得到新內容', (t) => {
  const root = tmp();
  write(path.join(root, 'a.ini'));
  const old = new Date(2020, 0, 1);
  fs.utimesSync(root, old, old);
  settled(t);
  assert.deepStrictEqual(names(root), ['a.ini']);
  sleep(30);
  write(path.join(root, 'preview.png'));
  fs.utimesSync(root, old, old);
  assert.deepStrictEqual(names(root), ['a.ini', 'preview.png']);
});

test('整個資料夾被換成同名、同修改時間的另一個，看得到新的', (t) => {
  const base = tmp();
  const dir = path.join(base, 'Mod');
  const next = path.join(base, 'Next');
  write(path.join(dir, 'old.ini'));
  write(path.join(next, 'new.ini'));
  const old = new Date(2020, 0, 1);
  fs.utimesSync(dir, old, old);
  fs.utimesSync(next, old, old);
  settled(t);
  assert.deepStrictEqual(names(dir), ['old.ini']);
  fs.rmSync(dir, { recursive: true });
  fs.renameSync(next, dir);
  assert.deepStrictEqual(names(dir), ['new.ini']);
  fs.rmSync(dir, { recursive: true });
  assert.deepStrictEqual(names(dir), []);
});

test('剛變動過的資料夾不信任快取（同一瞬間的第二次變動時間可能相同）', (t) => {
  const root = tmp();
  write(path.join(root, 'a.ini'));
  dirCache.clear();
  const readdir = t.mock.method(fs, 'readdirSync').mock;
  names(root);
  names(root);
  assert.strictEqual(readdir.callCount(), 2);
  dirCache.batch(() => { names(root); names(root); }); // 同一次操作裡只確認一次
  assert.strictEqual(readdir.callCount(), 3);
});

test('回傳的是複本：呼叫端排序不會改到快取', (t) => {
  const root = tmp();
  write(path.join(root, 'a.ini'));
  write(path.join(root, 'b.ini'));
  settled(t);
  dirCache.list(root).reverse().pop();
  assert.strictEqual(dirCache.list(root).length, 2);
});

test('掃描快取後，在檔案總管換預覽圖、加 ini、改子資料夾名稱都反映出來', (t) => {
  const root = tmp();
  const mod = path.join(root, 'Kafka', 'Dress');
  write(path.join(root, 'Kafka', '_cover.png'));
  write(path.join(mod, 'mod.ini'), '[KeyA]\nkey = 1\n');
  write(path.join(mod, 'Textures', 'cover.png')); // Textures 裡只有明確取名的才算預覽圖
  settled(t);
  const scan = () => scanner.scanMods(root).mods[0];
  assert.strictEqual(scan().preview, path.join(mod, 'Textures', 'cover.png'));
  assert.strictEqual(scan().iniCount, 1);
  assert.strictEqual(keybinds.modKeyBinds(mod).length, 1);

  sleep(30);
  write(path.join(mod, 'preview.jpg'));
  write(path.join(mod, 'Textures', 'extra.ini'), '[KeyB]\nkey = 2\n');
  assert.strictEqual(scan().preview, path.join(mod, 'preview.jpg'));
  assert.strictEqual(scan().iniCount, 2);
  assert.strictEqual(keybinds.modKeyBinds(mod).length, 2);

  sleep(30);
  fs.renameSync(path.join(mod, 'Textures'), path.join(mod, 'DISABLED_Textures'));
  assert.strictEqual(keybinds.modKeyBinds(mod).length, 1);

  // 只改 ini 內容（資料夾時間不變）：按鍵快取自己依大小與時間失效
  write(path.join(mod, 'mod.ini'), '[KeyA]\nkey = 1\n[KeyC]\nkey = 3\n');
  assert.strictEqual(keybinds.modKeyBinds(mod).length, 2);

  sleep(30);
  fs.renameSync(mod, path.join(root, 'Kafka', 'DISABLED_Dress'));
  assert.strictEqual(scan().enabled, false);
  assert.strictEqual(scan().preview, path.join(root, 'Kafka', 'DISABLED_Dress', 'preview.jpg'));
});

test('batch reuse：接著上一批做時不再問硬碟；過期、clear、forget 之後重問', (t) => {
  const f = path.join(tmp(), 'a.ini');
  write(f, 'x');
  const size = (opts) => dirCache.batch(() => dirCache.stat(f).size, opts);
  const scan = () => { write(f, 'x'); assert.equal(size(), 1); write(f, 'xx'); };
  scan();
  assert.equal(size({ reuse: true }), 1, '沿用剛查到的');
  scan();
  assert.equal(size(), 2, '沒要求沿用就重問');
  scan();
  dirCache.forget();
  assert.equal(size({ reuse: true }), 2);
  scan();
  dirCache.clear();
  assert.equal(size({ reuse: true }), 2);
  scan();
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + 1600);
  assert.equal(size({ reuse: true }), 2, '超過 1.5 秒');
});
