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
  assert.deepEqual(parseOverrideHashes(ini), [
    { section: 'TextureOverrideBody', hash: '1a2b3c4d' },
    { section: 'TextureOverrideFace', hash: 'abcdef12' },
  ]);
});

test('modHashes：略過 DISABLED 開頭的 ini，依修改時間快取', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-cf-'));
  fs.writeFileSync(path.join(dir, 'a.ini'), '[TextureOverrideA]\nhash = 11111111\n');
  fs.writeFileSync(path.join(dir, 'DISABLED_b.ini'), '[TextureOverrideB]\nhash = 22222222\n');
  const cache = new Map();
  assert.deepEqual([...modHashes(dir, cache)], ['11111111']);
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
