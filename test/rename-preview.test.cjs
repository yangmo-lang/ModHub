const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const scanner = require('../electron/scanner.cjs');
const presets = require('../electron/presets.cjs');
const thumbs = require('../electron/thumbs.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-rn-'));

test('sanitizeFolderName：去掉不能用的字元，擋掉保留名稱與 DISABLED 開頭', () => {
  assert.equal(scanner.sanitizeFolderName('  流螢:泳裝?  '), '流螢泳裝');
  assert.equal(scanner.sanitizeFolderName('Skin v2. '), 'Skin v2');
  assert.throws(() => scanner.sanitizeFolderName('  / '), /請輸入名稱/);
  assert.throws(() => scanner.sanitizeFolderName('con'), /保留/);
  assert.throws(() => scanner.sanitizeFolderName('disabled_x'), /DISABLED/);
});

test('renameMod：停用中保留前綴，撞名時拒絕，只改大小寫可以', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, '流萤', 'DISABLED_SkinA'), { recursive: true });
  fs.mkdirSync(path.join(root, '流萤', 'SkinB'), { recursive: true });
  const a = scanner.renameMod(root, path.join(root, '流萤', 'DISABLED_SkinA'), 'Swimsuit');
  assert.equal(path.basename(a), 'DISABLED_Swimsuit');
  assert.throws(() => scanner.renameMod(root, a, 'SkinB'), /已有/);
  const b = scanner.renameMod(root, path.join(root, '流萤', 'SkinB'), 'skinb');
  assert.equal(path.basename(b), 'skinb');
  assert.ok(fs.existsSync(b));
  assert.throws(() => scanner.renameMod(root, path.join(os.tmpdir(), 'x'), 'y'), /不在 Mods/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('writeModCover：寫成 _cover 並成為預覽圖，原本的 preview 不動', () => {
  const root = tmp();
  const mod = path.join(root, 'Kafka', 'SkinA');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(root, 'Kafka', '_cover.png'), 'x');
  fs.writeFileSync(path.join(mod, 'mod.ini'), '[TextureOverrideA]\n');
  fs.writeFileSync(path.join(mod, 'preview.png'), 'old');
  fs.writeFileSync(path.join(mod, '_cover.webp'), 'older');
  assert.deepEqual(scanner.modCoverFiles(mod), [path.join(mod, '_cover.webp')]);
  fs.rmSync(path.join(mod, '_cover.webp')); // 實際上由主程序移到資源回收筒
  const f = scanner.writeModCover(root, mod, Buffer.from('new'), '.JPEG');
  assert.equal(path.basename(f), '_cover.jpg');
  assert.equal(scanner.scanMods(root).mods[0].preview, f);
  assert.ok(fs.existsSync(path.join(mod, 'preview.png')));
  assert.throws(() => scanner.writeModCover(root, mod, Buffer.from('x'), '.exe'), /只支援/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('presets renameKey：改名後組合跟著換', () => {
  const dir = tmp();
  const store = presets.createStore(path.join(dir, 'presets.json'));
  store.create('SRMI', '日常', ['流萤/SkinA', 'UI/Hud']);
  store.create('SRMI', '拍照', ['UI/Hud']);
  assert.equal(store.renameKey('SRMI', '流萤/SkinA', '流萤/Swimsuit'), 1);
  assert.deepEqual(store.list('SRMI')[0].enabled, ['UI/Hud', '流萤/Swimsuit']);
  assert.equal(store.renameKey('SRMI', 'nope', 'x'), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('thumbs：只允許固定寬度、小圖不縮、做過的直接用快取', () => {
  assert.equal(thumbs.pickWidth(0), 0);
  assert.equal(thumbs.pickWidth(300), 400);
  assert.equal(thumbs.pickWidth(5000), 640);
  const dir = tmp();
  const small = path.join(dir, 'small.png');
  fs.writeFileSync(small, Buffer.alloc(1000));
  let calls = 0;
  const make = () => { calls++; return Buffer.from('jpg'); };
  assert.equal(thumbs.getThumb(path.join(dir, 't'), small, 400, make), null);
  const big = path.join(dir, 'big.png');
  fs.writeFileSync(big, Buffer.alloc(300 * 1024));
  const t1 = thumbs.getThumb(path.join(dir, 't'), big, 400, make);
  const t2 = thumbs.getThumb(path.join(dir, 't'), big, 380, make);
  assert.equal(t1, t2);
  assert.equal(calls, 1);
  assert.equal(thumbs.getThumb(path.join(dir, 't'), big, 640, () => null), null, '讀不了就用原圖');
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(dir, 't', `${i}.jpg`), 'x');
  assert.equal(thumbs.prune(path.join(dir, 't'), 3), 3);
  fs.rmSync(dir, { recursive: true, force: true });
});
