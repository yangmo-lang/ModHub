const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseOverrideHashes, modHashes, findConflicts } = require('../electron/conflicts.cjs');

test('parseOverrideHashes：只取 TextureOverride 的 hash', () => {
  const ini = [
    '; 註解 hash = deadbeef',
    '[TextureOverrideBody]',
    'hash = 1A2B3C4D',
    'match_first_index = 0',
    '[ShaderOverrideFix]',
    'hash = 99998888aaaa0000',
    '[TextureOverrideFace]',
    'hash=abcdef12 ; 臉',
    '[KeySwap]',
    'hash = 11112222',
  ].join('\r\n');
  assert.deepEqual(parseOverrideHashes(ini).map((h) => [h.section, h.hash, h.key]), [
    ['TextureOverrideBody', '1a2b3c4d', '1a2b3c4d|0|'],
    ['TextureOverrideFace', 'abcdef12', 'abcdef12||'],
  ]);
});

test('modHashes：略過 DISABLED 開頭的 ini，依修改時間快取', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-cf-'));
  fs.writeFileSync(path.join(dir, 'a.ini'), '[TextureOverrideA]\nhash = 11111111\nthis = ResourceA\n');
  fs.writeFileSync(path.join(dir, 'DISABLED_b.ini'), '[TextureOverrideB]\nhash = 22222222\nthis = ResourceB\n');
  const cache = new Map();
  assert.deepEqual([...modHashes(dir, cache)], ['11111111||']);
  assert.equal(cache.size, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('findConflicts：只比啟用中的 MOD，列出共用 hash 數', () => {
  const H = { a: ['1', '2', '3'], b: ['2', '3'], c: ['3'], d: ['1'], e: ['9'] };
  const mods = [
    { path: 'a', name: 'A', category: '流萤', enabled: true },
    { path: 'b', name: 'B', category: '流萤', enabled: true },
    { path: 'c', name: 'C', category: '其他', enabled: true },
    { path: 'd', name: 'D', category: '流萤', enabled: false },
    { path: 'e', name: 'E', category: '其他', enabled: true },
  ];
  const r = findConflicts(mods, (p) => new Set(H[p]));
  assert.deepEqual(r.pairs.map((p) => [p.a.path, p.b.path, p.shared]), [['a', 'b', 2], ['a', 'c', 1], ['b', 'c', 1]]);
  assert.deepEqual(r.byMod.a.map((x) => x.path), ['b', 'c']);
  assert.equal(r.byMod.d, undefined);
  assert.equal(r.byMod.e, undefined);
});

test('parseOverrideHashes：作者安排好可以並存的區段不算會搶（實際 MOD 的寫法）', () => {
  const ini = [
    // 終末地 EFMI 的共用貼圖：match_priority + 只在偵測到自己的模型時替換
    '[TextureOverride_Texture5]', 'hash = 7d330dbd', 'match_priority = 0', 'if $object_detected', '  this = Resource_Texture5', 'endif',
    // 終末地 EFMI 的模型：沒有 priority、真的會畫 → 算
    '[TextureOverride_Component0]', 'hash = 638e0992', 'match_index_count = 27615', '$object_detected = 1',
    'if $mod_enabled && DRAW_TYPE == 4', '  handling = skip', '  run = CommandList_Draw_Component0', 'endif',
    // 光錐動畫的偵測區段：只設變數
    '[TextureOverrideAGAFG]', 'hash = 959dbe78', 'match_priority = 999', '$seen = 1',
    '[TextureOverrideSeen]', 'hash = 12345678', '$seen = 1 ; 只是記錄看到了',
    // 一般角色 MOD：直接替換 → 算
    '[TextureOverrideHairBlend]', 'hash = 341e4698', 'handling = skip', 'vb2 = ResourceHairBlend',
  ].join('\n');
  assert.deepEqual(parseOverrideHashes(ini).map((h) => [h.hash, h.exclusive]), [
    ['7d330dbd', false], ['638e0992', true], ['959dbe78', false], ['12345678', false], ['341e4698', true],
  ]);
});

test('modHashes：同一個 hash 的不同部位（match_first_index 不同）不算同一個', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-cf-'));
  const a = path.join(dir, 'A');
  const b = path.join(dir, 'B');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  fs.writeFileSync(path.join(a, 'a.ini'), '[TextureOverrideBody]\nhash = 11111111\nmatch_first_index = 0\nib = ResourceA\n');
  fs.writeFileSync(path.join(b, 'b.ini'), '[TextureOverrideDress]\nhash = 11111111\nmatch_first_index = 4512\nib = ResourceB\n');
  const r = findConflicts([{ path: a, name: 'A', enabled: true }, { path: b, name: 'B', enabled: true }], (p) => modHashes(p));
  assert.deepEqual(r.pairs, []);
  fs.writeFileSync(path.join(b, 'b.ini'), '[TextureOverrideBody]\nhash = 11111111\nmatch_first_index = 0\nib = ResourceB\n');
  assert.equal(findConflicts([{ path: a, name: 'A', enabled: true }, { path: b, name: 'B', enabled: true }], (p) => modHashes(p)).pairs.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('findConflicts：分輕重，同角色兩套是嚴重、只共用一個小零件是輕微', () => {
  const { findConflicts } = require('../electron/conflicts.cjs');
  const set = (p, n, extra = []) => new Set([...Array.from({ length: n }, (_, i) => `${p}${i}`), ...extra]);
  const h = { a: set('s', 23), b: set('s', 23), c: set('c', 25, ['z']), d: set('d', 32, ['z']) };
  const r = findConflicts(Object.keys(h).map((p) => ({ path: p, name: p, category: 'x', enabled: true })), (p) => h[p]);
  assert.deepStrictEqual(r.pairs.map((p) => [p.a.path + p.b.path, p.shared, p.major]), [['ab', 23, true], ['cd', 1, false]]);
  assert.strictEqual(r.byMod.c[0].major, false);
});

test('標題沒有「]」時不會把 hash 算到前一段', () => {
  const { parseOverrideHashes } = require('../electron/conflicts.cjs');
  const r = parseOverrideHashes('[TextureOverrideA]\nhash = aaaaaaaa\nib = ResourceA\n[TextureOverrideB\nhash = bbbbbbbb\nib = ResourceB\n');
  assert.deepStrictEqual(r.map((x) => [x.section, x.hash]), [['TextureOverrideA', 'aaaaaaaa'], ['TextureOverrideB', 'bbbbbbbb']]);
});

test('findConflicts：一邊沒寫 match_index_count / match_first_index 時和有寫的也算會搶', () => {
  const run = (h) => findConflicts(Object.keys(h).map((p) => ({ path: p, name: p, category: 'C', enabled: true })), (p) => new Set(h[p])).pairs.map((p) => [p.a.name + p.b.name, p.shared, p.major]);
  assert.deepStrictEqual(run({ A: ['aaaaaaaa||'], B: ['aaaaaaaa||120'] }), [['AB', 1, true]]);
  assert.deepStrictEqual(run({ A: ['aaaaaaaa|0|120'], B: ['aaaaaaaa||120'] }), [['AB', 1, true]]);
  assert.deepStrictEqual(run({ A: ['aaaaaaaa|0|120'], B: ['aaaaaaaa||240'] }), [], '兩邊都寫而且不同：不同部位');
  // 只寫 hash 的一段對上拆成 5 個部位的：只算重疊 1 個，比例小就仍是小重疊
  const other = (p) => Array.from({ length: 9 }, (_, i) => `${p}000000${i}||`);
  const parts = Array.from({ length: 5 }, (_, i) => `aaaaaaaa|${i * 10}|10`);
  assert.deepStrictEqual(run({ A: ['aaaaaaaa||', ...other('b')], B: [...parts, ...other('c')] }), [['AB', 1, false]]);
});

test('findConflicts：超過 30 個 MOD 都用到的 hash 是共用資源，不算衝突', () => {
  const pairs = (n) => findConflicts(Array.from({ length: n }, (_, i) => ({ path: `m${i}`, name: `m${i}`, category: 'C', enabled: true })), () => new Set(['aaaaaaaa||'])).pairs.length;
  assert.strictEqual(pairs(30), 435);
  assert.strictEqual(pairs(31), 0);
});
