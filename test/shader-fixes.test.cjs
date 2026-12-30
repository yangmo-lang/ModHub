// 著色器修正複製到 ShaderFixes：只新增自己放的，不覆蓋也不亂刪；搬過去之後不再誤報
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sf = require('../electron/shader-fixes.cjs');
const health = require('../electron/mod-health.cjs');

const NAME = '7464afc22fbdd73e-vs_replace.txt';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-sf-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
function setup({ readme = '' } = {}) {
  const base = path.join(root, String(++n));
  const imp = path.join(base, 'EFMI');
  const mod = path.join(imp, 'Mods', '功能', 'HideUid');
  fs.mkdirSync(path.join(mod, 'ShaderFixes'), { recursive: true });
  fs.writeFileSync(path.join(mod, 'ShaderFixes', NAME), '修正');
  fs.writeFileSync(path.join(mod, 'preview.jpg'), 'x');
  if (readme) fs.writeFileSync(path.join(mod, 'README.txt'), readme);
  const trash = async (f) => { fs.renameSync(f, path.join(base, 'trash.txt')); };
  const o = { userDataDir: path.join(base, 'ud'), gameId: 'EFMI', importerDir: imp, modDir: mod, modKey: '功能/HideUid', modName: 'HideUid', trash };
  return { o, imp, mod, trash, base, to: path.join(imp, 'ShaderFixes', NAME), why: () => health.explainNoIni(mod, health.fileIndex(mod), imp) };
}

test('照說明把檔案搬過去後不再說「會出問題」（實際遇過）', () => {
  for (const readme of ['', `Copy EFMI\\ShaderFixes\\${NAME}`]) {
    const s = setup({ readme });
    assert.equal(s.why().level, 'bad');
    assert.equal(s.why().canApply, true);
    fs.mkdirSync(path.dirname(s.to), { recursive: true });
    fs.renameSync(path.join(s.mod, 'ShaderFixes', NAME), s.to);
    assert.equal(s.why().level, 'info', readme || '只剩空資料夾');
  }
});

test('檔案不見、ShaderFixes 裡也沒有：照樣要說', () => {
  const s = setup({ readme: `${NAME}` });
  fs.rmSync(path.join(s.mod, 'ShaderFixes', NAME));
  assert.equal(s.why().level, 'bad');
});

test('複製、列出、移除；MOD 裡的正本不動', async () => {
  const s = setup();
  assert.deepEqual(await sf.apply(s.o), { copied: 1, already: 0 });
  assert.equal(fs.readFileSync(s.to, 'utf8'), '修正');
  assert.equal(s.why().level, 'info');
  assert.deepEqual(await sf.apply(s.o), { copied: 0, already: 1 });
  assert.deepEqual(sf.placed(s.o.userDataDir, 'EFMI', s.imp), [{ name: NAME, modKey: '功能/HideUid', modName: 'HideUid', changed: false }]);
  assert.deepEqual(await sf.remove({ ...s.o, names: [NAME], trash: s.trash }), { removed: 1, kept: [] });
  assert.equal(fs.existsSync(s.to), false);
  assert.equal(fs.existsSync(path.join(s.mod, 'ShaderFixes', NAME)), true);
  assert.deepEqual(sf.placed(s.o.userDataDir, 'EFMI', s.imp), []);
});

test('已經有內容不同的同名檔案：一個都不寫，也不記成自己放的', async () => {
  const s = setup();
  fs.writeFileSync(path.join(s.mod, 'ShaderFixes', '0000000000000000-ps_replace.txt'), '另一個');
  fs.mkdirSync(path.dirname(s.to), { recursive: true });
  fs.writeFileSync(s.to, '別的 MOD 的');
  await assert.rejects(sf.apply(s.o), /內容不同/);
  assert.deepEqual(fs.readdirSync(path.dirname(s.to)), [NAME]);
  assert.equal(fs.readFileSync(s.to, 'utf8'), '別的 MOD 的');
  assert.deepEqual(await sf.remove({ ...s.o, names: [NAME], trash: s.trash }), { removed: 0, kept: [] }, '不是 ModHub 放的不能移除');
  assert.equal(fs.existsSync(s.to), true);
});

test('放好之後被改過：不移除', async () => {
  const s = setup();
  await sf.apply(s.o);
  fs.writeFileSync(s.to, '使用者改過');
  assert.deepEqual(await sf.remove({ ...s.o, names: [NAME], trash: s.trash }), { removed: 0, kept: [NAME] });
  assert.equal(fs.readFileSync(s.to, 'utf8'), '使用者改過');
  assert.equal(s.why().level, 'warn');
});

test('只收著色器檔：還有別種檔案時請使用者自己處理；ShaderFixes 連到別處時不寫', async () => {
  const s = setup();
  fs.writeFileSync(path.join(s.mod, 'ShaderFixes', 'common.hlsl'), 'x');
  assert.equal(s.why().canApply, undefined);
  await assert.rejects(sf.apply(s.o), /自己複製/);
  const t = setup();
  const outside = path.join(root, `外面${n}`);
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(t.imp, 'ShaderFixes'), 'junction');
  await assert.rejects(sf.apply(t.o), /連到別處/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('同一個 MOD 的新版：換掉自己放的舊版（進資源回收筒）；被改過、別的 MOD 放的都不換', async () => {
  const s = setup();
  const src = path.join(s.mod, 'ShaderFixes', NAME);
  await sf.apply(s.o);
  fs.writeFileSync(src, '修正 v2');
  const own = () => sf.ownedBy(s.o.userDataDir, 'EFMI', s.o.modKey);
  const why = health.explainNoIni(s.mod, health.fileIndex(s.mod), s.imp, own());
  assert.equal(why.canApply, true);
  assert.match(why.text, /舊版/);
  await assert.rejects(sf.apply({ ...s.o, modKey: '功能/別的' }), /內容不同/, '別的 MOD 不能換');
  await assert.rejects(sf.apply({ ...s.o, trash: async () => { throw new Error('丟不進回收筒'); } }), /回收筒/);
  assert.equal(fs.readFileSync(s.to, 'utf8'), '修正');
  assert.deepEqual(await sf.apply(s.o), { copied: 1, already: 0 });
  assert.equal(fs.readFileSync(s.to, 'utf8'), '修正 v2');
  assert.equal(fs.readFileSync(path.join(s.base, 'trash.txt'), 'utf8'), '修正');
  assert.equal(sf.placed(s.o.userDataDir, 'EFMI', s.imp)[0].changed, false);

  fs.writeFileSync(s.to, '使用者改過');
  fs.writeFileSync(src, '修正 v3');
  await assert.rejects(sf.apply(s.o), /內容不同/);
  assert.equal(fs.readFileSync(s.to, 'utf8'), '使用者改過');
});

test('換新版時複製失敗：舊版放回去，紀錄也是舊的', async (t) => {
  const s = setup();
  await sf.apply(s.o);
  fs.writeFileSync(path.join(s.mod, 'ShaderFixes', NAME), '修正 v2');
  const m = t.mock.method(fs, 'copyFileSync', () => { throw Object.assign(new Error('滿了'), { code: 'ENOSPC' }); });
  await assert.rejects(sf.apply(s.o), /失敗/);
  m.mock.restore();
  assert.equal(fs.readFileSync(s.to, 'utf8'), '修正');
  assert.equal(sf.placed(s.o.userDataDir, 'EFMI', s.imp)[0].changed, false);
});

test('MOD 改名後紀錄跟著換；停用、刪掉後列為還在生效', async () => {
  const s = setup();
  const root = path.join(s.imp, 'Mods');
  const left = () => sf.leftover(s.o.userDataDir, 'EFMI', s.imp, root);
  await sf.apply(s.o);
  assert.deepEqual(left(), []);
  const now = path.join(root, '介面', 'UID 遮罩');
  fs.mkdirSync(path.dirname(now));
  fs.renameSync(s.mod, now);
  assert.equal(left()[0].mod, 'gone');
  assert.equal(sf.renameKey(s.o.userDataDir, 'EFMI', '功能/HideUid', '介面/UID 遮罩'), 1);
  assert.deepEqual(left(), []);
  fs.renameSync(now, path.join(root, '介面', 'DISABLED_UID 遮罩'));
  assert.deepEqual(left(), [{ name: NAME, modName: 'UID 遮罩', mod: 'off' }]);
  assert.deepEqual([...await sf.sharedWith([NAME], s.imp, [path.join(root, '介面', 'DISABLED_UID 遮罩')])], [NAME]);
  assert.equal((await sf.sharedWith([NAME], s.imp, [path.join(root, '功能')])).size, 0);
});

test('有 ini 又附 ShaderFixes：ini 自己有作用的只是提醒；ini 自己會載入的不提', async () => {
  const s = setup();
  const issues = async (ini, own = []) => {
    fs.writeFileSync(path.join(s.mod, 'mod.ini'), ini);
    const r = await health.checkAll([{ path: s.mod, name: 'HideUid', category: '功能', enabled: true }], { importerDir: s.imp, ownFixes: () => own });
    return r.mods[0].issues;
  };
  const works = '[TextureOverrideA]\nhash = 12345678\nhandling = skip\n';
  let [i] = await issues(works);
  assert.deepEqual([i.kind, i.level, i.canApply], ['fixextra', 'info', true]);
  [i] = await issues('[Constants]\nglobal $a = 1\n');
  assert.deepEqual([i.kind, i.level, i.canApply], ['shaderfix', 'warn', true]);
  assert.deepEqual(await issues(`${works}[CustomShaderA]\nvs = ShaderFixes\\${NAME}\n`), []);
  await sf.apply(s.o);
  assert.deepEqual(await issues(works), []);
  fs.writeFileSync(path.join(s.mod, 'ShaderFixes', NAME), 'v2');
  [i] = await issues(works);
  assert.equal(i.canApply, undefined, '不知道是誰放的：不給換');
  [i] = await issues(works, sf.ownedBy(s.o.userDataDir, 'EFMI', s.o.modKey));
  assert.deepEqual([i.level, i.canApply], ['info', true]);
});
