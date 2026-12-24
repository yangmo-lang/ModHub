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
    checkMod: (p) => (p === 'b' ? { iniCount: 1, issues: [{ kind: 'missing', level: 'warn', text: '缺少檔案：x.dds' }, { kind: 'syntax', level: 'info', text: 'x' }] } : { iniCount: 1, issues: [] }),
  });
  assert.strictEqual(r.conflicts.length, 1);
  assert.deepStrictEqual(r.issues.map((m) => [m.name, m.issues.map((i) => i.kind)]), [['B', ['missing']]]);
  assert.deepStrictEqual(r.updates.map((m) => [m.name, m.remoteVersion]), [['A', '2.0']]);
  assert.strictEqual(r.total, 3);
});

test('只重疊一小部分的衝突不打斷啟動；停用中的 MOD 提供的函式庫要講出來', () => {
  const mods = [{ path: 'a', name: 'A', enabled: true }, { path: 'b', name: 'B', enabled: true }, { path: 'fx', name: 'Fx', enabled: false }];
  const many = (p) => new Set(['x', ...Array.from({ length: 20 }, (_, i) => `${p}${i}`)]);
  const none = { iniCount: 1, issues: [], namespaces: new Set(), needs: new Map() };
  const r = check(mods, {
    hashesOf: many, core: new Set(['efmiv1']),
    checkMod: (p) => ({ ...none, issues: [], ...(p === 'a' && { needs: new Map([['rabbitfx', 'RabbitFX'], ['efmiv1', 'EFMIv1']]) }), ...(p === 'fx' && { namespaces: new Set(['rabbitfx']) }) }),
  });
  assert.strictEqual(r.conflicts.length, 0);
  assert.deepStrictEqual(r.issues.map((m) => m.name), ['A']);
  assert.match(r.issues[0].issues[0].text, /「Fx」裡，但那個 MOD 停用中/);
});

test('沒有問題時 total = 0', () => {
  const r = check([{ path: 'a', name: 'A', enabled: true }], { hashesOf: () => new Set(), checkMod: () => ({ iniCount: 1, issues: [] }) });
  assert.strictEqual(r.total, 0);
});

test('已經放好的著色器修正不警告，和「檢查」說法一致', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pre-'));
  const put = (f) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x'); };
  put('d3dx.ini'); put('ShaderFixes/aaaa-ps_replace.txt'); put('Mods/Done/ShaderFixes/aaaa-ps_replace.txt'); put('Mods/Not/ShaderFixes/bbbb-ps_replace.txt');
  const r = check(['Done', 'Not'].map((n) => ({ path: path.join(root, 'Mods', n), name: n, enabled: true })), { hashesOf: () => new Set(), importerDir: root });
  assert.deepStrictEqual(r.issues.map((m) => m.name), ['Not']);
});
