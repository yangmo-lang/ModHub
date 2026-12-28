// findConflicts 改寫成快的版本：結果要和原本的寫法（下面照抄）完全一樣
const test = require('node:test');
const assert = require('node:assert/strict');
const { findConflicts } = require('../electron/conflicts.cjs');

const MAJOR_RATIO = 0.25;
function overlaps(a, b) {
  const [, fa = '', ca = ''] = a.split('|');
  const [, fb = '', cb = ''] = b.split('|');
  return (!fa || !fb || fa === fb) && (!ca || !cb || ca === cb);
}
function original(mods, hashesOf) {
  const enabled = mods.filter((m) => m.enabled);
  const owners = new Map();
  const sizes = [];
  enabled.forEach((m, i) => {
    const hashes = hashesOf(m.path);
    sizes[i] = hashes.size ?? hashes.length;
    for (const key of hashes) {
      const hash = key.split('|')[0];
      if (!owners.has(hash)) owners.set(hash, new Map());
      const keys = owners.get(hash);
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key).push(i);
    }
  });
  const hits = new Map();
  const hit = (i, ki, j, kj) => {
    if (i === j) return;
    const [a, ka, b, kb] = i < j ? [i, ki, j, kj] : [j, kj, i, ki];
    const id = `${a}:${b}`;
    if (!hits.has(id)) hits.set(id, [new Set(), new Set()]);
    hits.get(id)[0].add(ka);
    hits.get(id)[1].add(kb);
  };
  for (const keys of owners.values()) {
    const list = [...keys];
    for (let x = 0; x < list.length; x++) {
      for (let y = x; y < list.length; y++) {
        const [kx, ix] = list[x];
        const [ky, iy] = list[y];
        if (new Set([...ix, ...iy]).size > 30 || !overlaps(kx, ky)) continue;
        for (const i of ix) for (const j of iy) if (x !== y || i < j) hit(i, kx, j, ky);
      }
    }
  }
  const brief = (m) => ({ path: m.path, name: m.name, category: m.category });
  const pairs = [];
  const byMod = {};
  for (const [k, [ha, hb]] of hits) {
    const n = Math.min(ha.size, hb.size);
    const [i, j] = k.split(':').map(Number);
    const a = enabled[i];
    const b = enabled[j];
    const major = n >= MAJOR_RATIO * Math.min(sizes[i], sizes[j]);
    pairs.push({ a: brief(a), b: brief(b), shared: n, major });
    (byMod[a.path] ||= []).push({ ...brief(b), shared: n, major });
    (byMod[b.path] ||= []).push({ ...brief(a), shared: n, major });
  }
  pairs.sort((p, q) => q.major - p.major || q.shared - p.shared || p.a.name.localeCompare(q.a.name));
  return { pairs, byMod };
}

let seed = 7;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const PARTS = ['', '0', '123', '999'];

function world(mods, hashes, perMod, shared) {
  const table = {};
  const list = Array.from({ length: mods }, (_, i) => {
    const keys = Array.from({ length: rnd(perMod) }, () => {
      const h = `h${rnd(hashes)}`;
      const r = rnd(10);
      return r === 0 ? h : `${h}|${PARTS[rnd(r < 6 ? 1 : 4)]}|${PARTS[rnd(r < 6 ? 1 : 4)]}`;
    });
    if (shared && rnd(10) < 8) keys.push(`common||`, `split|${PARTS[rnd(2) + 1]}|`, `split||`);
    table[`p${i}`] = i % 2 ? new Set(keys) : keys; // 陣列可能有重複的 key
    return { path: `p${i}`, name: `n${rnd(20)}`, category: 'c', enabled: rnd(8) > 0 };
  });
  return [list, (p) => table[p]];
}

test('findConflicts 和原本的寫法結果相同（含部位變化、超過 30 個共用）', () => {
  let found = 0;
  for (let round = 0; round < 150; round++) {
    const big = round % 10 === 0;
    const [mods, of] = world(big ? 90 : 2 + rnd(20), big ? 400 : 3 + rnd(60), 2 + rnd(30), round % 3 === 0);
    const want = original(mods, of);
    assert.deepStrictEqual(findConflicts(mods, of), want, `round ${round}`);
    found += want.pairs.length;
  }
  assert.ok(found > 1000);
  // 剛好 30 個要算、31 個不算
  for (const n of [30, 31]) {
    const mods = Array.from({ length: n }, (_, i) => ({ path: `p${i}`, name: `n${i}`, enabled: true }));
    const of = (p) => [Number(p.slice(1)) % 2 ? 'x|1|' : 'x||'];
    assert.deepStrictEqual(findConflicts(mods, of), original(mods, of));
  }
});
