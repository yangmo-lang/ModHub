const test = require('node:test');
const assert = require('node:assert');
const { check } = require('../electron/prelaunch.cjs');

test('只看啟用中的 MOD：衝突、缺檔、有新版', () => {
  const mods = [
    { path: 'a', name: 'A', category: 'c', enabled: true },
    { path: 'b', name: 'B', category: 'c', enabled: true },
    { path: 'off', name: 'Off', category: 'c', enabled: false },
  ];
  const r = check(mods, {
    hashesOf: (p) => new Set(p === 'off' ? ['h'] : ['h']),
    updates: { a: { hasUpdate: true, remoteVersion: '2.0' }, off: { hasUpdate: true } },
    checkMod: (p) => (p === 'b' ? { iniCount: 1, issues: [{ kind: 'missing', text: '缺少檔案：x.dds' }, { kind: 'empty', text: 'x' }] } : { iniCount: 1, issues: [] }),
  });
  assert.strictEqual(r.conflicts.length, 1);
  assert.deepStrictEqual(r.issues.map((m) => [m.name, m.issues.map((i) => i.kind)]), [['B', ['missing']]]);
  assert.deepStrictEqual(r.updates.map((m) => [m.name, m.remoteVersion]), [['A', '2.0']]);
  assert.strictEqual(r.total, 3);
});

test('沒有問題時 total = 0', () => {
  const r = check([{ path: 'a', name: 'A', enabled: true }], { hashesOf: () => new Set(), checkMod: () => ({ iniCount: 1, issues: [] }) });
  assert.strictEqual(r.total, 0);
});
