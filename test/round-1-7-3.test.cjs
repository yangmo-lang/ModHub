// 1.7.3：安裝失敗不弄丟檔案、收藏上限
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const installer = require('../electron/installer.cjs');
const favs = require('../electron/online-favs.cjs');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-173-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (f, s = '') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

test('不安裝可執行檔：裝好後沒有它；安裝失敗時放回暫存，改成要裝還找得到', async (t) => {
  const d = tmp(t);
  const mods = path.join(d, 'Mods');
  fs.mkdirSync(mods);
  const stage = () => { put(path.join(d, 'st', 'A', 'mod.ini'), '1'); put(path.join(d, 'st', 'A', 'sub', 'tool.py'), 'x'); return installer.analyze(path.join(d, 'st')); };
  let analysis = stage();
  assert.equal(analysis.executables.length, 1);
  const bad = { modsRoot: mods, categoryDir: mods, analysis, folderName: 'A', replacePath: d, backupDir: path.join(d, 'bak') }; // 要取代的不在 Mods 裡：會失敗
  await assert.rejects(installer.installAsync({ ...bad, excludeExecutables: true }));
  assert.equal(fs.readFileSync(path.join(d, 'st', 'A', 'sub', 'tool.py'), 'utf8'), 'x');
  assert.deepEqual(fs.readdirSync(path.join(d, 'st')), ['A']);
  const a = await installer.installAsync({ modsRoot: mods, categoryDir: mods, analysis, folderName: 'A', excludeExecutables: true });
  assert.ok(fs.existsSync(path.join(a, 'mod.ini')));
  assert.equal(fs.existsSync(path.join(a, 'sub', 'tool.py')), false);
  assert.equal(fs.readdirSync(d).some((n) => n.startsWith('.modhub-skip')) || fs.existsSync(path.join(d, 'st')) && fs.readdirSync(path.join(d, 'st')).some((n) => n.startsWith('.modhub-skip')), false);
  analysis = stage();
  const b = await installer.installAsync({ modsRoot: mods, categoryDir: mods, analysis, folderName: 'B', excludeExecutables: false });
  assert.ok(fs.existsSync(path.join(b, 'sub', 'tool.py')));
});

test('收藏滿了就說明，不會默默丟掉舊的；匯入超過上限的也留著', (t) => {
  const file = path.join(tmp(t), 'f.json');
  const s = favs.createStore(file);
  const mods = Array.from({ length: 600 }, (_, i) => ({ gameId: 'SRMI', source: 'gamebanana', id: String(i) }));
  fs.writeFileSync(file, JSON.stringify({ mods, authors: Array.from({ length: 240 }, (_, i) => ({ source: 'gamebanana', id: String(i) })) }));
  assert.throws(() => s.toggleMod('SRMI', { source: 'gamebanana', id: 'x' }), /收藏已滿/);
  assert.throws(() => s.toggleAuthor({ id: 'x' }), /已滿/);
  assert.equal(s.toggleMod('SRMI', { source: 'gamebanana', id: '5' }), false);
  assert.deepEqual([s.read().mods.length, s.read().authors.length], [599, 240]);
});

test('測試用的資料夾開 ModHub：不自動找真的 MaaEnd、OneDragon、三月七；有指定的照用', (t) => {
  const d = tmp(t);
  const had = process.env.MODHUB_USER_DATA;
  t.after(() => { if (had === undefined) delete process.env.MODHUB_USER_DATA; else process.env.MODHUB_USER_DATA = had; });
  put(path.join(d, 'MaaEnd', 'MaaEnd.exe'));
  const me = require('../electron/maaend.cjs');
  const o = { home: d, drives: [] };
  delete process.env.MODHUB_USER_DATA;
  assert.equal(me.detect('', o), path.join(d, 'MaaEnd'));
  process.env.MODHUB_USER_DATA = d;
  assert.equal(me.detect('', o), '');
  assert.equal(me.detect(path.join(d, 'MaaEnd'), o), path.join(d, 'MaaEnd'));
  for (const m of ['onedragon', 'm7a']) assert.equal(require(`../electron/${m}.cjs`).detect(''), '');
});

test('MaaEnd 任務名稱：沒變就用記住的，檔案換了會重讀；有註解的照樣讀得懂', async (t) => {
  const d = tmp(t);
  const me = require('../electron/maaend.cjs');
  put(path.join(d, 'interface.json'), '{ "languages": { "zh_tw": "l.json" }, "import": ["tasks/a.json"] }');
  put(path.join(d, 'l.json'), '{ "a": "甲", }');
  put(path.join(d, 'tasks', 'a.json'), '// 註解\n{ "task": [{ "name": "A", "label": "$a" }] }');
  assert.deepEqual(me.taskLabels(d), { A: '甲' });
  put(path.join(d, 'l.json'), '{ "a": "乙乙" }');
  const real = Date.now;
  t.after(() => { Date.now = real; });
  Date.now = () => real() + 3000;
  assert.deepEqual(me.taskLabels(d), { A: '乙乙' });
});

test('MaaEnd 任務名稱：檔案剛好被占用時不記住空的結果；背景先讀也一樣', async (t) => {
  const d = tmp(t);
  const me = require('../electron/maaend.cjs');
  put(path.join(d, 'interface.json'), '{ "task": [{ "name": "A", "label": "甲" }] }');
  const real = fs.readFileSync;
  t.after(() => { fs.readFileSync = real; });
  fs.readFileSync = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  assert.deepEqual(me.taskLabels(d), {});
  fs.readFileSync = real;
  assert.deepEqual(me.taskLabels(d), { A: '甲' });
  const e = tmp(t);
  put(path.join(e, 'interface.json'), '{ "task": [{ "name": "B", "label": "乙" }] }');
  await me.warm(e);
  fs.readFileSync = () => { throw new Error('不該再讀'); };
  assert.deepEqual(me.taskLabels(e), { B: '乙' });
});

test('不安裝的檔案放在指定的暫存位置，不放在這個工作的資料夾裡', async (t) => {
  const d = tmp(t);
  const mods = path.join(d, 'Mods');
  put(path.join(d, 'staging', 'job', 'A', 'mod.ini'), '1');
  put(path.join(d, 'staging', 'job', 'A', 'tool.py'), 'x');
  let seen = null;
  fs.mkdirSync(mods);
  await installer.installAsync({ holdRoot: path.join(d, 'staging'), modsRoot: mods, categoryDir: mods, analysis: installer.analyze(path.join(d, 'staging', 'job')), folderName: 'A', excludeExecutables: true, onPlan: () => { seen = [fs.readdirSync(path.join(d, 'staging')).filter((n) => n.startsWith('.modhub-skip')).length, fs.readdirSync(path.join(d, 'staging', 'job'))]; } });
  assert.deepEqual(seen, [1, ['A']]);
  assert.deepEqual(fs.readdirSync(path.join(d, 'staging')).filter((n) => n.startsWith('.modhub-skip')), []);
});
