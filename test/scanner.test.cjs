const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanMods, setModEnabled, enableOnly } = require('../electron/scanner.cjs');

function mk(root, rel, content) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content ?? '');
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-'));
  mk(root, '流萤/_cover.png', 'x');
  mk(root, '流萤/SkinA/mod.ini');
  mk(root, '流萤/SkinA/preview.jpg', 'x');
  mk(root, '流萤/DISABLED_SkinB/mod.ini');
  mk(root, '流萤/SkinC/sub/mod.ini');
  mk(root, 'wrapper_123/Inner/mod.ini'); // 外層包裝資料夾 → 當成 MOD
  mk(root, 'LooseMod/a.ini'); // 直接含 ini → MOD
  mk(root, 'DISABLED_Old/a.ini');
  return root;
}

test('scan 分類與 MOD', () => {
  const root = fixture();
  const { categories, mods } = scanMods(root);
  const cat = categories.find((c) => c.name === '流萤');
  assert.ok(cat, '應辨識出分類');
  assert.equal(cat.total, 3);
  assert.equal(cat.enabled, 2);
  assert.ok(cat.cover.endsWith('_cover.png'));
  const unc = mods.filter((m) => m.category === '未分類').map((m) => m.name).sort();
  assert.deepEqual(unc, ['LooseMod', 'Old', 'wrapper_123']);
  const a = mods.find((m) => m.name === 'SkinA');
  assert.ok(a.preview.endsWith('preview.jpg'));
  assert.equal(mods.find((m) => m.name === 'Old').enabled, false);
});

test('啟用/停用 重新命名', () => {
  const root = fixture();
  const p = path.join(root, 'LooseMod');
  const off = setModEnabled(root, p, false);
  assert.equal(path.basename(off), 'DISABLED_LooseMod');
  assert.ok(fs.existsSync(off));
  const on = setModEnabled(root, off, true);
  assert.equal(path.basename(on), 'LooseMod');
});

test('只啟用這個', () => {
  const root = fixture();
  const r = enableOnly(root, path.join(root, '流萤', 'DISABLED_SkinB'));
  assert.equal(path.basename(r.newPath), 'SkinB');
  const names = fs.readdirSync(path.join(root, '流萤')).sort();
  assert.deepEqual(names, ['DISABLED_SkinA', 'DISABLED_SkinC', 'SkinB', '_cover.png']);
});

test('拒絕 Mods 外的路徑與名稱衝突', () => {
  const root = fixture();
  assert.throws(() => setModEnabled(root, path.join(root, '..'), false));
  mk(root, 'Dup/a.ini');
  mk(root, 'DISABLED_Dup/a.ini');
  assert.throws(() => setModEnabled(root, path.join(root, 'Dup'), false), /同名/);
});

test('findPreviews：封面排第一、往下 2 層、只有一張時不回傳', () => {
  const { findPreviews } = require('../electron/scanner.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pv-'));
  mk(root, 'A/mod.ini');
  mk(root, 'A/preview.png', 'x');
  mk(root, 'A/alt/2.jpg', 'x');
  mk(root, 'A/alt/deep/3.webp', 'x');
  mk(root, 'A/alt/deep/too/4.png', 'x');
  mk(root, 'A/tex.dds', 'x');
  const cover = path.join(root, 'A/preview.png');
  const list = findPreviews(path.join(root, 'A'), cover);
  assert.deepEqual(list, [cover, path.join(root, 'A/alt/2.jpg'), path.join(root, 'A/alt/deep/3.webp')]);
  mk(root, 'B/only.png', 'x');
  assert.equal(findPreviews(path.join(root, 'B'), path.join(root, 'B/only.png')), undefined);
});

test('light 掃描：結果的名稱 / 啟用 / 分類一樣，但不找預覽圖、不數 ini', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-light-'));
  const cat = path.join(root, 'Kafka');
  fs.mkdirSync(path.join(cat, 'DISABLED_A', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(cat, '_cover.png'), '');
  fs.writeFileSync(path.join(cat, 'DISABLED_A', 'mod.ini'), '');
  fs.writeFileSync(path.join(cat, 'DISABLED_A', 'sub', 'preview.png'), '');
  fs.mkdirSync(path.join(root, 'Loose'));
  fs.writeFileSync(path.join(root, 'Loose', 'x.ini'), '');
  const full = scanMods(root);
  const light = scanMods(root, { light: true });
  const pick = (r) => r.mods.map((m) => [m.name, m.enabled, m.category]).sort();
  assert.deepEqual(pick(light), pick(full));
  assert.deepEqual(light.categories.map((c) => c.name), full.categories.map((c) => c.name));
  const a = full.mods.find((m) => m.name === 'A');
  assert.equal(a.iniCount, 1);
  assert.ok(a.preview);
  const al = light.mods.find((m) => m.name === 'A');
  assert.equal(al.iniCount, undefined);
  assert.equal(al.preview, null);
});

test('預覽圖：貼圖與選單素材不當封面，一張都沒有就當沒有；明確取名的預覽圖照用', () => {
  const s = require('../electron/scanner.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-'));
  const mod = (name, files) => {
    for (const f of files) { fs.mkdirSync(path.dirname(path.join(root, name, f)), { recursive: true }); fs.writeFileSync(path.join(root, name, f), 'x'); }
    const dir = path.join(root, name);
    const cover = s.findPreviewDeep(dir);
    const rel = (p) => path.relative(dir, p).split(path.sep).join('/');
    return [cover && rel(cover), s.findPreviews(dir, cover)?.map(rel)];
  };
  assert.deepStrictEqual(mod('A', ['ABodyDiffuse.png', 'ABodyNormalMap.jpg', 'ABodyLightMap.png', 'ABodyMaterialMap.png', 'res/Arrow.png', 'res/icons/Icon1.png', 'x/Menu/Slot.png']), [null, undefined]);
  assert.deepStrictEqual(mod('B', ['ABodyDiffuse.png', 'photo.png', 'show/2.jpg', 'res/1.png']), ['photo.png', ['photo.png', 'show/2.jpg']]);
  assert.deepStrictEqual(mod('C', ['res/1.png', 'res/preview.png']), ['res/preview.png', undefined]);
  assert.deepStrictEqual(mod('D', ['preview_normalmap_fix.png']), ['preview_normalmap_fix.png', undefined]);
  assert.deepStrictEqual(mod('Menu', ['1.png']), ['1.png', undefined], 'MOD 自己叫 Menu 不算素材資料夾');
});
