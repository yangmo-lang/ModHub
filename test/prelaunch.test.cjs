const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { check } = require('../electron/prelaunch.cjs');
const { checkMod } = require('../electron/mod-health.cjs');

test('只看啟用中的 MOD：衝突、缺檔、有新版', async () => {
  const mods = [
    { path: 'a', name: 'A', category: 'c', enabled: true },
    { path: 'b', name: 'B', category: 'c', enabled: true },
    { path: 'off', name: 'Off', category: 'c', enabled: false },
  ];
  const r = await check(mods, {
    hashesOf: (p) => new Set(p === 'off' ? ['h'] : ['h']),
    updates: { a: { hasUpdate: true, remoteVersion: '2.0' }, off: { hasUpdate: true } },
    checkMod: (p) => (p === 'b' ? { iniCount: 1, issues: [{ kind: 'missing', level: 'warn', text: '缺少檔案：x.dds' }, { kind: 'syntax', level: 'info', text: 'x' }] } : { iniCount: 1, issues: [] }),
  });
  assert.strictEqual(r.conflicts.length, 1);
  assert.deepStrictEqual(r.issues.map((m) => [m.name, m.issues.map((i) => i.kind)]), [['B', ['missing']]]);
  assert.deepStrictEqual(r.updates.map((m) => [m.name, m.remoteVersion]), [['A', '2.0']]);
  assert.strictEqual(r.total, 3);
});

test('只重疊一小部分的衝突不打斷啟動；停用中的 MOD 提供的函式庫要講出來', async () => {
  const mods = [{ path: 'a', name: 'A', enabled: true }, { path: 'b', name: 'B', enabled: true }, { path: 'fx', name: 'Fx', enabled: false }];
  const many = (p) => new Set(['x', ...Array.from({ length: 20 }, (_, i) => `${p}${i}`)]);
  const none = { iniCount: 1, issues: [], namespaces: new Set(), needs: new Map() };
  const r = await check(mods, {
    hashesOf: many, core: new Set(['efmiv1']),
    checkMod: (p) => ({ ...none, issues: [], ...(p === 'a' && { needs: new Map([['rabbitfx', 'RabbitFX'], ['efmiv1', 'EFMIv1']]) }), ...(p === 'fx' && { namespaces: new Set(['rabbitfx']) }) }),
  });
  assert.strictEqual(r.conflicts.length, 0);
  assert.deepStrictEqual(r.issues.map((m) => m.name), ['A']);
  assert.match(r.issues[0].issues[0].text, /「Fx」裡，但那個 MOD 停用中/);
});

test('用快取的結果和重新讀的一樣；ini 改過、檔案補上或刪掉都看得到；檢查途中讓得出主程序', async () => {
  const { modHashes } = require('../electron/conflicts.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pre-'));
  const put = (f, t = 'x') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  put('d3dx.ini');
  const ini = '[TextureOverrideA]\nhash = 1234abcd\nthis = ref ResourceBody\nif $a\n[ResourceBody]\nfilename = a.dds\n[ResourceMenuIcon]\nfilename = icon.dds\n[CommandListMenu]\nps-t0 = ResourceMenuIcon\n[ResourceUnused]\nfilename = none.ib\n';
  const mods = Array.from({ length: 30 }, (_, i) => ({ path: path.join(root, 'Mods', `M${i}`), name: `M${i}`, category: 'c', enabled: i % 3 > 0 }));
  for (const m of mods) put(`Mods/${m.name}/mod.ini`, m.name === 'M1' ? Buffer.from('\ufeff[A]', 'utf16le') : ini);
  const cache = new Map();
  const both = async () => {
    const o = { hashesOf: (p) => modHashes(p), importerDir: root };
    const [fresh, cached] = [await check(mods, o), await check(mods, { ...o, cache })];
    assert.deepStrictEqual(cached, fresh);
    for (const m of mods) assert.deepStrictEqual(checkMod(m.path, { importerDir: root, cache }).issues, checkMod(m.path, { importerDir: root }).issues);
    return cached;
  };
  const first = await both();
  assert.deepStrictEqual(await both(), first);
  put('Mods/M2/a.dds');
  put('Mods/M4/mod.ini', '[A]\n');
  fs.rmSync(path.join(root, 'Mods', 'M5'), { recursive: true }); // 檢查時剛好被移走
  const next = await both();
  const kinds = (r, n) => r.issues.find((m) => m.name === n)?.issues.map((i) => i.kind);
  assert.deepStrictEqual([kinds(first, 'M2'), kinds(next, 'M2'), kinds(next, 'M4'), kinds(next, 'M5')], [['syntax', 'missing'], ['syntax'], undefined, undefined]);

  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 1);
  const slow = () => { const end = Date.now() + 15; while (Date.now() < end); return { iniCount: 1, issues: [] }; };
  await check(mods.slice(0, 6), { hashesOf: () => new Set(), checkMod: slow, core: null });
  clearInterval(timer);
  assert.ok(ticks >= 3);
});

test('沒有問題時 total = 0', async () => {
  const r = await check([{ path: 'a', name: 'A', enabled: true }], { hashesOf: () => new Set(), checkMod: () => ({ iniCount: 1, issues: [] }) });
  assert.strictEqual(r.total, 0);
});

test('已經放好的著色器修正不警告，和「檢查」說法一致', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pre-'));
  const put = (f) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x'); };
  put('d3dx.ini'); put('ShaderFixes/aaaa-ps_replace.txt'); put('Mods/Done/ShaderFixes/aaaa-ps_replace.txt'); put('Mods/Not/ShaderFixes/bbbb-ps_replace.txt');
  const r = await check(['Done', 'Not'].map((n) => ({ path: path.join(root, 'Mods', n), name: n, enabled: true })), { hashesOf: () => new Set(), importerDir: root });
  assert.deepStrictEqual(r.issues.map((m) => m.name), ['Not']);
});

test('快取只留這次用到的：切換啟用換了路徑，舊的不留；不夾帶 ini 內文', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pre-cache-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mod = (n) => ({ path: path.join(root, n), name: 'A', category: 'c', enabled: !n.startsWith('DISABLED_') });
  fs.mkdirSync(path.join(root, 'A'));
  fs.writeFileSync(path.join(root, 'A', 'mod.ini'), '[TextureOverrideA]\nhash = 12345678\n');
  const cache = new Map();
  await check([mod('A')], { importerDir: root, cache });
  fs.renameSync(path.join(root, 'A'), path.join(root, 'DISABLED_A'));
  await check([mod('DISABLED_A')], { importerDir: root, cache });
  assert.deepStrictEqual([...cache.keys()], [path.join(root, 'DISABLED_A', 'mod.ini')]);
});

test('ini 寫的資料夾結尾有句點：Windows 會忽略，不算缺檔', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pre-dot-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'Skin'));
  fs.writeFileSync(path.join(root, 'Skin', 'a.buf'), 'x');
  const ini = (f) => `[TextureOverrideA]\nhash = 12345678\nvb0 = ResourceA\n[ResourceA]\ntype = Buffer\nstride = 40\nfilename = ${f}\n`;
  const missing = (f) => { fs.writeFileSync(path.join(root, 'mod.ini'), ini(f)); return checkMod(root, {}).issues.filter((i) => i.kind === 'missing').length; };
  assert.deepStrictEqual([missing('Skin.\\a.buf'), missing('Skin.\\b.buf')], [0, 1]);
});

test('prelaunch 對停用中 MOD 傳 checkFiles: false，只讀 namespace 不掃描檔案樹', async () => {
  const seen = [];
  await check(
    [{ path: 'on', name: 'On', enabled: true }, { path: 'off', name: 'Off', enabled: false }],
    {
      hashesOf: () => new Set(),
      checkMod: (p, opts) => { seen.push([p, opts.checkFiles]); return { iniCount: 1, issues: [] }; },
    },
  );
  assert.deepStrictEqual(seen, [['on', true], ['off', false]]);
});

test('停用中的 MOD 只查函式庫、不整份解析，結果和整份解析一樣（含 UTF-16 的 ini）', async () => {
  const { modLibraries } = require('../electron/mod-health.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pre-'));
  const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  put('d3dx.ini', 'x');
  put('Mods/A/mod.ini', '[TextureOverrideA]\nhash = 1234abcd\nrun = CommandList\\RabbitFX\\Run\n');
  put('Mods/DISABLED_Fx/fx.ini', 'namespace = RabbitFX\r\n[CommandListRun]\r\nx = 1\r\n');
  put('Mods/DISABLED_U/u.ini', Buffer.from('\ufeffnamespace = Other\r\n', 'utf16le'));
  const mods = [{ path: path.join(root, 'Mods/A'), name: 'A', category: 'c', enabled: true }, { path: path.join(root, 'Mods/DISABLED_Fx'), name: 'Fx', category: 'c', enabled: false }, { path: path.join(root, 'Mods/DISABLED_U'), name: 'U', category: 'c', enabled: false }, { path: path.join(root, 'Mods/DISABLED_Gone'), name: 'Gone', category: 'c', enabled: false }];
  const parsed = [];
  const spy = (p, o) => { parsed.push(path.basename(p)); return checkMod(p, o); };
  const full = await check(mods, { importerDir: root });
  const quick = await check(mods, { importerDir: root, checkMod: spy, librariesOf: (p) => modLibraries(p) });
  assert.deepStrictEqual(quick, full);
  assert.deepStrictEqual(parsed, ['A']);
  assert.match(quick.issues[0].issues[0].text, /「Fx」裡，但那個 MOD 停用中/);
});

test('先查過的結果（primed）和自己查的一樣；之後才補上、刪掉的檔案照樣看得到；查完被搬走的不說缺檔', async () => {
  const dirCache = require('../electron/dir-cache.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pre-'));
  const put = (f, t = 'x') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  const ini = '[TextureOverrideA]\nhash = 1234abcd\nps-t0 = ResourceA\n[ResourceA]\nfilename = a.dds\n';
  const mods = ['A', 'B'].map((n) => ({ path: path.join(root, 'Mods', n), name: n, category: 'c', enabled: true }));
  put('Mods/A/mod.ini', ini); put('Mods/A/a.dds'); put('Mods/B/mod.ini', ini);
  const cache = new Map();
  const run = async (primed) => (await check(mods, { importerDir: root, cache, primed })).issues.map((m) => m.name);
  assert.deepStrictEqual(await run(null), ['B']);
  const primed = await dirCache.prime(path.join(root, 'Mods'));
  assert.deepStrictEqual(await run(primed), ['B']);
  put('Mods/B/a.dds'); fs.rmSync(path.join(root, 'Mods/A/a.dds'));
  assert.deepStrictEqual(await run(primed), ['A']);
  fs.renameSync(path.join(root, 'Mods/A'), path.join(root, 'Mods/A2'));
  assert.deepStrictEqual(await run(primed), []);
});
