const test = require('node:test');
const assert = require('node:assert');
const { planRandom } = require('../electron/random-outfit.cjs');

const mods = [
  { path: 'F/a', category: 'F', enabled: true, tags: ['泳裝'] },
  { path: 'F/b', category: 'F', enabled: false, tags: [] },
  { path: 'F/c', category: 'F', enabled: false, tags: ['泳裝'] },
  { path: 'A/x', category: 'A', enabled: false, tags: [] },
  { path: 'U/u', category: '未分類', enabled: true },
];

test('每個分類挑一個，盡量不挑目前啟用的；未分類不動', () => {
  const r = planRandom(mods, { rng: () => 0 });
  assert.deepStrictEqual(r.categories, [{ category: 'F', picked: 'F/b' }, { category: 'A', picked: 'A/x' }]);
  assert.deepStrictEqual(r.enable, ['F/b', 'A/x']);
  assert.deepStrictEqual(r.disable, ['F/a']);
});

test('指定標籤：只從有標籤的挑，沒有的分類不動；其他 MOD 停用', () => {
  const r = planRandom(mods, { tag: '#泳裝', rng: () => 0.99 });
  assert.deepStrictEqual(r.categories, [{ category: 'F', picked: 'F/c' }]);
  assert.deepStrictEqual(r.enable, ['F/c']);
  assert.deepStrictEqual(r.disable, ['F/a']);
});

test('只有一個候選而且已啟用：不變動', () => {
  const r = planRandom([{ path: 'Z/z', category: 'Z', enabled: true }], { rng: () => 0.5 });
  assert.deepStrictEqual([r.enable, r.disable], [[], []]);
});

test('指定 category 時只換那個分類（未分類也可以）', () => {
  const mods = [
    { path: 'a1', category: 'A', enabled: true }, { path: 'a2', category: 'A', enabled: false },
    { path: 'b1', category: 'B', enabled: true }, { path: 'b2', category: 'B', enabled: false },
    { path: 'u1', category: '未分類', enabled: false }, { path: 'u2', category: '未分類', enabled: true },
  ];
  const r = planRandom(mods, { category: 'B', rng: () => 0 });
  assert.deepEqual(r.categories, [{ category: 'B', picked: 'b2' }]);
  assert.deepEqual(r.enable, ['b2']);
  assert.deepEqual(r.disable, ['b1']);
  assert.deepEqual(planRandom(mods, { category: '未分類', rng: () => 0 }).enable, ['u1']);
});

test('給了角色分類名稱時，UI、NPC 這類分類不動；單獨指定仍可以換', () => {
  const list = [{ path: 'F/a', category: 'F', enabled: true }, { path: 'F/b', category: 'F', enabled: false }, { path: 'UI/1', category: 'UI', enabled: true }, { path: 'UI/2', category: 'UI', enabled: true }];
  const r = planRandom(list, { characters: ['F'], rng: () => 0 });
  assert.deepStrictEqual([r.enable, r.disable, r.categories.length], [['F/b'], ['F/a'], 1]);
  assert.strictEqual(planRandom(list, { characters: ['F'], category: 'UI', rng: () => 0 }).categories.length, 1);
});

test('excludeTag 與 onlyActive：排除標籤並可只換已有啟用 MOD 的角色', () => {
  const r1 = planRandom(mods, { excludeTag: '#泳裝', rng: () => 0 });
  assert.deepStrictEqual(r1.categories, [{ category: 'F', picked: 'F/b' }, { category: 'A', picked: 'A/x' }]);
  const r2 = planRandom(mods, { onlyActive: true, rng: () => 0 });
  assert.deepStrictEqual(r2.categories, [{ category: 'F', picked: 'F/b' }]);
  assert.deepStrictEqual(r2.enable, ['F/b']);
  assert.deepStrictEqual(r2.disable, ['F/a']);
});
