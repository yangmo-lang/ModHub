const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h = require('../electron/mod-health.cjs');

const w = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

test('checkIniText：if / endif 對不起來、收集 filename 與用到的資源', () => {
  const r = h.checkIniText([
    '[TextureOverrideA]', 'hash = 1234abcd', 'if $x == 1', '  ib = ResourceIB', 'else if $x == 2', 'endif',
    '[ResourceIB]', 'filename = Body.ib', '[CommandListB]', 'if $y', '[KeyC]', 'endif', '; filename = nope.dds',
    'ResourceOut = copy ResourceIn', '; ps-t0 = ResourceCommented',
  ].join('\n'));
  assert.deepStrictEqual(r.issues.map((x) => [x.level, x.text]), [
    ['warn', '[CommandListB] 有 1 個 if 沒有 endif，這段後面的內容可能沒作用'],
    ['info', '[KeyC] 多出來的 endif'],
  ]);
  assert.deepStrictEqual(r.refs.map((x) => [x.file, x.section]), [['Body.ib', 'resourceib']]);
  assert.deepStrictEqual([...r.uses].sort(), ['resourcein', 'resourceib'].sort(), '被指定值的那一邊與註解不算用到');
});

test('不報 3DMigoto 其實能接受的寫法：標題沒有「]」、ShaderRegex 裡的組語', () => {
  const r = h.checkIniText([
    '[ResourceFrame000', 'filename = 000.jpg', '[TextureOverrideCard]', 'ps-t0 = ResourceFrame000',
    '[ShaderRegexGlow.Pattern]', 'mul r0.xyz', '[ShaderRegexGlow.Pattern.Replace]', 'else\\n', 'endif\\n', 'endif\\n',
  ].join('\n'));
  assert.deepStrictEqual(r.issues, []);
  assert.ok(r.uses.has(r.refs[0].section), '沒有「]」的標題整行就是名稱');
});

test('checkAll：缺檔、空資料夾、沒有 ini、重複、大小', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-'));
  const a = path.join(root, 'A'); const b = path.join(root, 'B'); const c = path.join(root, 'C'); const d = path.join(root, 'D');
  w(path.join(a, 'mod.ini'), '[TextureOverrideA]\nhash = 1234abcd\nps-t0 = ResourceX\nvb0 = ResourceY\n[ResourceX]\nfilename = tex\\Body.dds\n[ResourceY]\nfilename = ok.buf\n');
  w(path.join(a, 'ok.buf'), '12345');
  w(path.join(b, 'mod.ini'), '[TextureOverrideA]\nhash = 1234abcd\nps-t0 = ResourceX\nvb0 = ResourceY\n[ResourceX]\nfilename = tex\\Body.dds\n[ResourceY]\nfilename = ok.buf\n');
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

test('findDuplicates：完全相同才說留一份；不同配色、同網頁的不同造型分開看', () => {
  const o = { source: 'gamebanana', modId: '42' };
  const m = (p, fingerprint, content, keys = [], origin = null) => ({ path: p, fingerprint, content, keys: new Set(keys), origin });
  const r = h.findDuplicates([
    m('a', 'f', 'same', ['1', '2'], o), m('b', 'f', 'same', ['1', '2'], o), // 一模一樣
    m('red', 'g', 'r', ['9']), m('blue', 'g', 'b', ['9']), // ini 相同、貼圖不同
    m('v1', 'x1', 'x1', ['5', '6'], { source: 'nexus', modId: '7' }), m('v2', 'x2', 'x2', ['5', '6', '7'], { source: 'nexus', modId: '7' }), // 同一個 MOD 的新舊版
    m('Lindverne', 'l', 'l', ['100'], { source: 'gamebanana', modId: '749610' }), m('Dracaene', 'd', 'd', ['200'], { source: 'gamebanana', modId: '749610' }), // 同網頁、不同造型
  ]);
  assert.deepStrictEqual(r.map((g) => [g.kind, g.paths]), [['same', ['a', 'b']], ['variant', ['red', 'blue']], ['variant', ['v1', 'v2']]]);
  assert.match(r[2].reason, /nexus #7/);
});

test('checkMod：用資料夾索引查引用的檔案（子資料夾、大小寫不同、資料夾外的共用檔都正確）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-health-idx-'));
  try {
    const mod = path.join(root, 'Mods', 'A', 'Skin');
    w(path.join(mod, 'Skin.ini'), [
      '[TextureOverrideBody]', 'hash = 1234abcd', 'ps-t0 = ResourceA', 'ps-t1 = ResourceB', 'ps-t2 = ResourceC', 'ps-t3 = ResourceD', 'ps-t4 = ResourceE',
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

const ini = (...l) => l.join('\n');
function folder(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-hc-'));
  for (const [f, c] of Object.entries(files)) w(path.join(root, f), c);
  return root;
}
const modOf = (root, name, enabled = true) => ({ path: path.join(root, 'Mods', name), name, category: 'c', enabled, origin: null });

test('缺檔分輕重：模型缺了會破圖、貼圖缺了看起來不對、沒用到的不影響', () => {
  const root = folder({
    'main.ini': ini('[TextureOverrideBody]', 'hash = 1234abcd', 'ib = ResourceIB', 'ps-t0 = ResourceTex', 'ps-t1 = ResourceShared'),
    'res.ini': ini('[ResourceIB]', 'filename = Body.ib', '[ResourceTex]', 'filename = Body.dds', '[ResourceShared]', 'filename = common\\x.dds', '[ResourceUnused]', 'filename = Old.buf'),
  });
  const importer = folder({ 'common/x.dds': 'x' });
  const lv = (o) => Object.fromEntries(h.checkMod(root, o).issues.map((x) => [x.text, x.level]));
  assert.deepStrictEqual(lv({ importerDir: importer }), { '缺少模型檔案：Body.ib': 'bad', '缺少檔案：Body.dds': 'warn', '缺少模型檔案：Old.buf（沒有用到）': 'info' }, 'ini 旁邊找不到時，3DMigoto 會再從匯入器資料夾找');
  assert.equal(lv({})['缺少檔案：common\\x.dds'], 'warn');
});

test('0 位元組的檔案不報：作者常用空檔隱藏部位', () => {
  const root = folder({ 'mod.ini': ini('[TextureOverrideHair]', 'hash = 1234abcd', 'vb0 = ResourceEmpty', '[ResourceEmpty]', 'filename = empty.buf'), 'empty.buf': '' });
  assert.deepStrictEqual(h.checkMod(root).issues, []);
});

test('缺少前置函式庫：沒裝、裝了但停用、匯入器內建；影響同一批 MOD 時集中列出', async () => {
  const use = (ns) => ini('[TextureOverrideA]', 'hash = 1234abcd', `run = CommandList\\${ns}\\SetTextures`, `; run = CommandList\\Commented\\X`);
  const root = folder({
    'd3dx.ini': '', 'Core/EFMI/API.ini': ini('namespace = EFMIv1', '[CommandListDraw]'),
    'Mods/Fx/RabbitFX.ini': ini('namespace = RabbitFX', '[CommandListSetTextures]'),
    'Mods/A/a.ini': use('RabbitFx'), 'Mods/B/b.ini': use('RabbitFX'), 'Mods/C/c.ini': use('EFMITTL'), 'Mods/D/d.ini': use('EFMIv1'), 'Mods/Off/o.ini': use('EFMITTL'),
  });
  const run = async (fxOn) => h.checkAll([modOf(root, 'Fx', fxOn), modOf(root, 'A'), modOf(root, 'B'), modOf(root, 'C'), modOf(root, 'D'), modOf(root, 'Off', false)], { importerDir: root });
  const off = await run(false);
  assert.deepStrictEqual(off.libraries.map((l) => [l.name, l.provider?.name || null, l.users.map((p) => path.basename(p))]), [['RabbitFx', 'Fx', ['A', 'B']], ['EFMITTL', null, ['C']]]);
  assert.match(off.mods.find((m) => m.name === 'A').issues[0].text, /在「Fx」裡，但那個 MOD 停用中/);
  assert.deepStrictEqual(off.mods.find((m) => m.name === 'D').issues, [], '匯入器內建的不算缺');
  assert.deepStrictEqual((await run(true)).libraries.map((l) => l.name), ['EFMITTL']);
  // 找不到匯入器資料夾時不能判斷，就不要亂報
  assert.deepStrictEqual((await h.checkAll([modOf(root, 'C')], { importerDir: path.join(root, 'nope') })).libraries, []);
});

test('沒有 ini：說清楚是著色器修正、還沒解壓、全部停用，還是真的沒有', async () => {
  const root = folder({
    'd3dx.ini': '', 'ShaderFixes/aaaa-ps_replace.txt': 'x',
    'Mods/Fix/ShaderFixes/7464-vs_replace.txt': 'x', 'Mods/Done/ShaderFixes/aaaa-ps_replace.txt': 'x',
    'Mods/Zip/skin.zip': 'x', 'Mods/Off/DISABLED_mod.ini': 'x', 'Mods/Pic/a.png': 'x',
  });
  const r = await h.checkAll(['Fix', 'Done', 'Zip', 'Off', 'Pic'].map((n) => modOf(root, n)), { importerDir: root });
  const by = Object.fromEntries(r.mods.map((m) => [m.name, m]));
  assert.match(by.Fix.issues[0].text, /放在 Mods 裡不會生效.*ShaderFixes/);
  assert.deepStrictEqual([by.Fix.level, by.Done.level], ['bad', 'info']);
  assert.match(by.Zip.issues[0].text, /還沒解開：skin\.zip/);
  assert.match(by.Off.issues[0].text, /都被停用/);
  assert.match(by.Pic.issues[0].text, /找不到 \.ini/);
});

test('modLibraries：和完整檢查得到相同的 namespace 與引用；ini 改了就重讀', () => {
  const root = folder({
    'lib.ini': ini('; 說明', 'namespace = My Lib', '[CommandListX]', 'namespace = nope'),
    'use.ini': ini('[TextureOverrideA]', 'run = CommandList\\RabbitFx\\SetTextures', '; run = CommandList\\Commented\\X', '[ShaderRegexQ.Pattern]', 'CommandList\\InAsm\\X'),
  });
  const cache = new Map();
  const r = h.modLibraries(root, cache);
  const full = h.checkMod(root);
  assert.deepStrictEqual([...r.namespaces], ['my lib']);
  assert.deepStrictEqual([...r.namespaces], [...full.namespaces]);
  assert.deepStrictEqual([...r.needs], [['rabbitfx', 'RabbitFx']]);
  assert.deepStrictEqual([...r.needs], [...full.needs]);
  fs.writeFileSync(path.join(root, 'use.ini'), ini('[TextureOverrideA]', 'run = CommandList\\Other\\Draw'));
  assert.deepStrictEqual([...h.modLibraries(root, cache).needs.keys()], ['other']);
});

test('namespace 可以含空白：run 取整個值、資源取到行尾；引用檔案路徑的不算函式庫', async () => {
  const r = h.checkIniText(ini('[TextureOverrideA]', 'run = CommandList\\Author\\Cool Mod\\Draw', 'ps-t0 = ref Resource\\My Lib\\Body', 'Resource\\Rabbit Fx\\Diffuse = copy ResourceTex', 'if CommandList\\Skip\\X'));
  assert.deepStrictEqual([...r.needs.values()], ['Author\\Cool Mod', 'My Lib', 'Rabbit Fx']);
  assert.ok(r.uses.has('resourcebody') && r.uses.has('resourcetex'));
  const root = folder({ 'd3dx.ini': '', 'Mods/A/a.ini': ini('[TextureOverrideA]', 'run = CommandList\\Mods\\My Mod\\a.ini\\Draw') });
  assert.deepStrictEqual((await h.checkAll([modOf(root, 'A')], { importerDir: root })).libraries, []);
});

test('函式庫直接放在 Mods 或分類資料夾裡也算有裝；停用的不算', async () => {
  const use = ini('[TextureOverrideA]', 'run = CommandList\\RabbitFX\\SetTextures');
  const libs = async (files) => {
    const root = folder({ 'd3dx.ini': '', 'Mods/A/a.ini': use, ...files });
    return (await h.checkAll([modOf(root, 'A')], { importerDir: root })).libraries.map((l) => l.name);
  };
  const fx = 'namespace = RabbitFX';
  assert.deepStrictEqual(await libs({ 'Mods/RabbitFX.ini': fx }), []);
  assert.deepStrictEqual(await libs({ 'Mods/分類/RabbitFX.ini': fx }), []);
  assert.deepStrictEqual(await libs({ 'Mods/DISABLED_RabbitFX.ini': fx }), ['RabbitFX']);
});

test('ini 很多、很深也全部檢查', () => {
  const files = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`p${String(i).padStart(2, '0')}.ini`, '[KeyA]']));
  files['p99.ini'] = 'namespace = Late';
  files['1/2/3/4/5/6/7/8/deep.ini'] = 'namespace = Deep';
  assert.deepStrictEqual([...h.checkMod(folder(files)).namespaces].sort(), ['deep', 'late']);
});

test('同一個檔案被兩個資源引用：有一個用到就要報', () => {
  const root = folder({ 'mod.ini': ini('[TextureOverrideA]', 'ib = ResourceB', '[ResourceA]', 'filename = Body.ib', '[ResourceB]', 'filename = Body.ib') });
  assert.deepStrictEqual(h.checkMod(root).issues.map((i) => i.level), ['bad']);
});

test('UTF-16 的 ini 遊戲讀不到；讀不到內容的不拿來比重複', () => {
  const root = folder({ 'x.txt': '' });
  fs.writeFileSync(path.join(root, 'mod.ini'), Buffer.from('\ufeff[KeyA]', 'utf16le'));
  assert.match(h.checkMod(root).issues[0].text, /UTF-16.*UTF-8/);
  assert.equal(h.checkMod(folder({ 'readme.txt': '' })).fingerprint, null);
});

test('取用資源的一段範圍（->Region）不是另一個函式庫的名稱', () => {
  const r = h.checkIniText('[CommandListDraw]\nvs-cb2 = ref Resource\\EFMIv1\\Original_VS_CB->Region($\\EFMIv1\\offset, 65536)\nvb0 = ResourceBody->Region(0, 16)');
  assert.deepStrictEqual([...r.needs.values()], ['EFMIv1']);
  assert.ok(r.uses.has('resourcebody'));
});

test('少了也不影響外觀的貼圖：RabbitFX 用原本的、選單圖示、作者已改用別張；證明不了的照常提醒', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harmless-'));
  const own = 'Resource\\RabbitFX\\Diffuse = ref ResourceMine\nrun = CommandList\\RabbitFX\\SetTextures\n';
  const dump = (n, comps, hash) => `[Resource_Texture${n}]\nfilename = Textures/Components-${comps} t=${hash} BC7-sRGB.dds\n[TextureOverride_Texture${n}]\nhash = ${hash}\nif $object_detected\nthis = Resource_Texture${n}\nendif\n`;
  w(path.join(dir, 'mine.dds'), 'x');
  w(path.join(dir, 'mod.ini'), [
    '[ResourceMine]\nfilename = mine.dds', '[ResourceFx]\nfilename = fx.dds', '[ResourceMenuPage1]\nfilename = page1.dds', '[ResourceBoth]\nfilename = both.dds', '[ResourceSkin]\nfilename = skin.dds', '[ResourceIconic_Body]\nfilename = iconic.dds',
    '[CommandListPageButtonImage]\nps-t100 = ResourceMenuPage1',
    '[TextureOverrideBody]\nhash = 11112222\nps-t0 = ResourceSkin\nps-t1 = ResourceBoth\nps-t2 = ResourceIconic_Body',
    `[CommandList_Draw_Component0]\nResource\\RabbitFX\\LightMap = ref ResourceFx\nResource\\RabbitFX\\NormalMap = ref ResourceBoth\n${own}drawindexed = 3,0,0`,
    '[CommandList_Draw_Component1]\nrun = CommandListOwn\ndrawindexed = 3,0,0', '[CommandListOwn]\nps-t0 = ResourceMine',
    '[CommandList_Draw_Component2]\ndrawindexed = 3,0,0', '[CommandList_Draw_Component3]\nhandling = skip',
    dump(0, '0-1-3', 'aaaa0000'), dump(1, '0-2', 'aaaa0001'), dump(2, '9', 'aaaa0002'),
  ].join('\n'));
  const got = Object.fromEntries(h.checkMod(dir).issues.map((x) => [/：([^（]+)/.exec(x.text)[1].replace(/^.*[\\/]/, ''), [x.level, /（(.+)）/.exec(x.text)?.[1] || '']]));
  assert.deepStrictEqual(got, {
    'fx.dds': ['info', '會用遊戲原本的貼圖'],
    'page1.dds': ['info', '只影響 MOD 自己的選單圖示'],
    'both.dds': ['warn', ''], // 有一處直接貼到身上
    'skin.dds': ['warn', ''],
    'iconic.dds': ['warn', ''], // 名稱像圖示，但用在身體上
    'Components-0-1-3 t=aaaa0000 BC7-sRGB.dds': ['info', '匯出時留下的舊設定，作者已改用自己的貼圖'],
    'Components-0-2 t=aaaa0001 BC7-sRGB.dds': ['warn', ''], // 部位 2 沒有別的貼圖
    'Components-9 t=aaaa0002 BC7-sRGB.dds': ['warn', ''], // 找不到這個部位，不敢斷定
  });
});

test('checkAll 帶出修改時間（重複時挑最新版用）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-mtime-'));
  w(path.join(root, 'A', 'mod.ini'), '[Constants]\n');
  const r = await h.checkAll([{ path: path.join(root, 'A'), name: 'A', category: 'Y', enabled: true, mtime: 1234 }]);
  assert.strictEqual(r.mods[0].mtime, 1234);
});

test('checkAll：貼圖大小相同但內容不同是不同配色，不能說留一份就好', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-'));
  const mods = ['Red', 'Blue', 'Red2'].map((n) => path.join(root, n));
  for (const p of mods) {
    w(path.join(p, 'mod.ini'), '[TextureOverrideA]\nhash = 1234abcd\nps-t0 = ResourceX\n[ResourceX]\nfilename = Body.dds\n');
    w(path.join(p, 'Body.dds'), p.endsWith('Blue') ? 'bbbb' : 'rrrr');
  }
  const r = await h.checkAll(mods.map((p) => ({ path: p, name: path.basename(p), category: 'Y', enabled: true, origin: null })));
  assert.deepStrictEqual(r.duplicates.map((d) => [d.kind, d.paths]), [['same', [mods[0], mods[2]]]]);
  const two = await h.checkAll(mods.slice(0, 2).map((p) => ({ path: p, name: path.basename(p), category: 'Y', enabled: true, origin: null })));
  assert.deepStrictEqual(two.duplicates.map((d) => d.kind), ['variant']);
  assert.ok(!('fileList' in r.mods[0]));
});
