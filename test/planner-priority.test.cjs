const test = require('node:test');
const assert = require('node:assert');
const { summarize } = require('../electron/planner/calc.cjs');

// 升 1 → 3 級共 300 EXP、突破要寶石 5 個
const model = (name) => ({
  game: 'T', kind: 'character', id: name, name, currencyId: 'gold', maxLevel: 3,
  levels: [{ level: 1, exp: 150, pool: 'exp', gold: 0 }, { level: 2, exp: 150, pool: 'exp', gold: 0 }],
  stages: [{ stage: 1, level: 2, materials: [{ id: 'gem', count: 5 }] }], skills: [], nodes: [],
});
const entry = (key, off) => ({ model: model(key), cfg: { key, off, cur: { level: 1, stage: 0 }, tgt: { level: 3, stage: 1 } } });
// 每本 100 經驗、花 30；等於每點經驗 0.3
const pools = { exp: { label: '經驗', items: [{ id: 'book', exp: 100, cost: 30 }], currencyId: 'gold' } };
const inv = { gem: 7, book: 4, gold: 100 };
const by = (r) => Object.fromEntries(r.perEntry.map((e) => [e.key, e]));
const mat = (r, id) => r.materials.find((m) => m.id === id);

test('背包照清單順序分配：第一個先拿，缺口算在後面', () => {
  const r = summarize([entry('a'), entry('b')], pools, inv);
  // 寶石有 7：a 拿 5、b 缺 3。經驗書 400：a 拿 300、b 缺 200。金幣需各 90、有 100：b 缺 80
  assert.deepEqual(by(r).a.short, {});
  assert.deepEqual(by(r).a.shortExp, {});
  assert.deepEqual(by(r).b.short, { gem: 3, gold: 80 });
  assert.deepEqual(by(r).b.shortExp, { exp: 200 });
  assert.equal(mat(r, 'gem').short, 3);
  assert.equal(mat(r, 'gold').short, 80);
  assert.equal(r.exp[0].shortExp, 200);
});

test('調換順序後缺的是另一個', () => {
  const r = summarize([entry('b'), entry('a')], pools, inv);
  assert.deepEqual(by(r).b.short, {});
  assert.deepEqual(by(r).a.short, { gem: 3, gold: 80 });
});

test('暫不計入的目標不佔背包、不算進彙總，但仍回傳自己的需求', () => {
  const r = summarize([entry('a', true), entry('b')], pools, inv);
  assert.equal(mat(r, 'gem').need, 5);
  assert.equal(mat(r, 'gem').short, 0);
  assert.equal(r.exp[0].need, 300);
  assert.equal(by(r).a.off, true);
  assert.equal(by(r).a.materials.gem, 5);
  assert.deepEqual(by(r).b.short, {});
});

test('使用經驗道具的貨幣拆到各目標，加總等於總額', () => {
  // 每點經驗 1/3 元：各自進位會是 100+100+100，按累計拆也必須剛好等於總額
  const p = { exp: { label: '經驗', items: [{ id: 'book', exp: 3000, cost: 1000 }], currencyId: 'gold' } };
  const one = (key) => ({ model: { ...model(key), levels: [{ level: 1, exp: 100, pool: 'exp', gold: 0 }, { level: 2, exp: 0, pool: 'exp', gold: 0 }] }, cfg: entry(key).cfg });
  const r = summarize([one('a'), one('b')], p, {});
  assert.equal(mat(r, 'gold').need, Math.ceil(200 / 3));
  assert.equal(r.perEntry.reduce((s, e) => s + e.short.gold, 0), mat(r, 'gold').short);
});
