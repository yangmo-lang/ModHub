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
  const o = { userDataDir: path.join(base, 'ud'), gameId: 'EFMI', importerDir: imp, modDir: mod, modKey: '功能/HideUid', modName: 'HideUid' };
  const trash = async (f) => { fs.renameSync(f, path.join(base, 'trash.txt')); };
  return { o, imp, mod, trash, to: path.join(imp, 'ShaderFixes', NAME), why: () => health.explainNoIni(mod, health.fileIndex(mod), imp) };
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
  assert.deepEqual(sf.apply(s.o), { copied: 1, already: 0 });
  assert.equal(fs.readFileSync(s.to, 'utf8'), '修正');
  assert.equal(s.why().level, 'info');
  assert.deepEqual(sf.apply(s.o), { copied: 0, already: 1 });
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
  assert.throws(() => sf.apply(s.o), /內容不同/);
  assert.deepEqual(fs.readdirSync(path.dirname(s.to)), [NAME]);
  assert.equal(fs.readFileSync(s.to, 'utf8'), '別的 MOD 的');
  assert.deepEqual(await sf.remove({ ...s.o, names: [NAME], trash: s.trash }), { removed: 0, kept: [] }, '不是 ModHub 放的不能移除');
  assert.equal(fs.existsSync(s.to), true);
});

test('放好之後被改過：不移除', async () => {
  const s = setup();
  sf.apply(s.o);
  fs.writeFileSync(s.to, '使用者改過');
  assert.deepEqual(await sf.remove({ ...s.o, names: [NAME], trash: s.trash }), { removed: 0, kept: [NAME] });
  assert.equal(fs.readFileSync(s.to, 'utf8'), '使用者改過');
  assert.equal(s.why().level, 'warn');
});

test('只收著色器檔：還有別種檔案時請使用者自己處理；ShaderFixes 連到別處時不寫', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.mod, 'ShaderFixes', 'common.hlsl'), 'x');
  assert.equal(s.why().canApply, undefined);
  assert.throws(() => sf.apply(s.o), /自己複製/);
  const t = setup();
  const outside = path.join(root, `外面${n}`);
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(t.imp, 'ShaderFixes'), 'junction');
  assert.throws(() => sf.apply(t.o), /連到別處/);
  assert.deepEqual(fs.readdirSync(outside), []);
});
