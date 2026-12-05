const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h = require('../electron/mod-health.cjs');

const w = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

test('checkIniText：區段缺右括號、if/endif 對不起來、收集 filename', () => {
  const r = h.checkIniText([
    '[TextureOverrideA]', 'hash = 1234abcd', 'if $x == 1', '  ib = ResourceIB', 'else if $x == 2', 'endif',
    '[ResourceIB]', 'filename = Body.ib', '[CommandListB', 'if $y', '[KeyC]', 'endif', '; filename = nope.dds',
  ].join('\n'));
  const texts = r.issues.map((i) => i.text);
  assert.ok(texts.some((t) => /缺少「]」/.test(t)));
  assert.ok(texts.some((t) => /1 個 if 沒有 endif/.test(t)));
  assert.ok(texts.some((t) => /多出來的 endif/.test(t)));
  assert.deepStrictEqual(r.refs.map((x) => x.file), ['Body.ib']);
});

test('checkAll：缺檔、空資料夾、沒有 ini、重複、大小', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-'));
  const a = path.join(root, 'A'); const b = path.join(root, 'B'); const c = path.join(root, 'C'); const d = path.join(root, 'D');
  w(path.join(a, 'mod.ini'), '[ResourceX]\nfilename = tex\\Body.dds\n[ResourceY]\nfilename = ok.buf\n');
  w(path.join(a, 'ok.buf'), '12345');
  w(path.join(b, 'mod.ini'), '[ResourceX]\nfilename = tex\\Body.dds\n[ResourceY]\nfilename = ok.buf\n');
  w(path.join(b, 'ok.buf'), '12345');
  w(path.join(b, 'tex', 'Body.dds'), 'x');
  fs.mkdirSync(c);
  w(path.join(d, 'readme.txt'), 'hello');
  const mods = [a, b, c, d].map((p) => ({ path: p, name: path.basename(p), category: p === d ? 'X' : 'Y', enabled: true, origin: null }));
  const r = await h.checkAll(mods);
  const get = (p) => r.mods.find((m) => m.path === p);
  assert.deepStrictEqual(get(a).issues.map((i) => i.kind), ['missing']);
  assert.match(get(a).issues[0].text, /tex\\Body\.dds/);
  assert.deepStrictEqual(get(b).issues, []);
  assert.deepStrictEqual(get(c).issues.map((i) => i.kind), ['empty']);
  assert.deepStrictEqual(get(d).issues.map((i) => i.kind), ['noini']);
  assert.strictEqual(r.duplicates.length, 1);
  assert.deepStrictEqual(r.duplicates[0].paths.sort(), [a, b].sort());
  assert.strictEqual(get(b).size, 5 + 1 + fs.statSync(path.join(b, 'mod.ini')).size);
  assert.strictEqual(r.categories[0].category, 'Y');
});

test('findDuplicates：同一個線上來源；兩種理由都成立只列一次', () => {
  const o = { source: 'gamebanana', modId: '42' };
  const r = h.findDuplicates([
    { path: 'a', origin: o, fingerprint: 'f' },
    { path: 'b', origin: o, fingerprint: 'f' },
    { path: 'c', origin: null, fingerprint: 'g' },
  ]);
  assert.strictEqual(r.length, 1);
  assert.match(r[0].reason, /gamebanana #42/);
});

test('checkMod：用資料夾索引查引用的檔案（子資料夾、大小寫不同、資料夾外的共用檔都正確）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-health-idx-'));
  try {
    const mod = path.join(root, 'Mods', 'A', 'Skin');
    w(path.join(mod, 'Skin.ini'), [
      '[ResourceA]', String.raw`filename = Tex\Body.dds`,
      '[ResourceB]', String.raw`filename = tex\FACE.DDS`,
      '[ResourceC]', String.raw`filename = ..\Shared\common.dds`,
      '[ResourceD]', String.raw`filename = Tex\Missing.dds`,
      '[ResourceE]', String.raw`filename = ..\Shared\gone.dds`,
    ].join('\n'));
    w(path.join(mod, 'Tex', 'Body.dds'), 'x');
    w(path.join(mod, 'Tex', 'face.dds'), 'x');
    w(path.join(root, 'Mods', 'A', 'Shared', 'common.dds'), 'x');
    const r = h.checkMod(mod);
    const missing = r.issues.filter((i) => i.kind === 'missing').map((i) => i.text).sort();
    // 只回報真的不存在的；大小寫不同照 Windows（3DMigoto）的規則算存在
    assert.deepStrictEqual(missing, [String.raw`缺少檔案：..\Shared\gone.dds`, String.raw`缺少檔案：Tex\Missing.dds`].sort());
    assert.ok(h.fileIndex(mod).has(path.join(path.resolve(mod), 'Tex', 'Body.dds').toLowerCase()));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
