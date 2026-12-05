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
