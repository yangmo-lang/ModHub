// mods-main.cjs 的 IPC 層：用假的 electron 模組與 ipcMain 直接呼叫處理函式
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const userData = tmp('modhub-ud-');
const opened = [];
const quitHandlers = [];
const fakeElectron = {
  app: { getPath: () => userData, on: (ev, fn) => { if (ev === 'will-quit') quitHandlers.push(fn); } },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: async () => ({ response: 1 }) },
  shell: { openPath: async (p) => { opened.push(p); return ''; }, trashItem: async (p) => fs.rmSync(p, { recursive: true, force: true }), showItemInFolder: () => {} },
};
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fakeElectron : origLoad.call(this, req, ...rest); };
const modsMain = require('../electron/mods-main.cjs');
const config = require('../electron/config.cjs');
Module._load = origLoad;

// 關掉 Mods 資料夾監看，測試才結束得了
test.after(() => { for (const fn of quitHandlers) fn(); });

function mk(root, rel, content = '') {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

function setup() {
  const xxmi = tmp('modhub-xxmi-');
  const mods = path.join(xxmi, 'SRMI', 'Mods');
  mk(mods, 'Kafka/_cover.png');
  mk(mods, 'Kafka/SkinA/mod.ini');
  mk(mods, 'Kafka/SkinA/preview.png');
  mk(mods, 'Kafka/DISABLED_SkinB/mod.ini');
  mk(mods, 'Loose/x.ini');
  let settings = { ...config.DEFAULT_SETTINGS, xxmiRoot: xxmi, qaqRoot: path.join(xxmi, 'noqaq') };
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  modsMain.register(ipcMain, {
    getSettings: () => settings,
    setSettings: (next) => { settings = next; },
    gameById: (id) => { const g = config.GAMES.find((x) => x.id === id); if (!g) throw new Error(`不明遊戲 ${id}`); return g; },
    gameLogo: () => null,
    effGameDir: () => '',
    effRoots: () => [],
    matcherFor: () => ({ c: null, byId: new Map(), matchCharacter: () => null, guessCharacter: () => null }),
    getChars: () => null,
    clearChars: () => {},
    launchXxmi: async () => ({ args: [] }),
  });
  const call = (ch, ...args) => handlers.get(ch)({ sender: { send() {}, isDestroyed: () => false } }, ...args);
  return { mods, xxmi, call, handlers };
}

test('mods:scan：分類、啟用狀態、預覽圖與 ini 數', async () => {
  const { call, mods } = setup();
  const r = await call('mods:scan', 'SRMI');
  assert.equal(r.modsDir, mods);
  const byName = Object.fromEntries(r.mods.map((m) => [m.name, m]));
  assert.equal(byName.SkinA.category, 'Kafka');
  assert.equal(byName.SkinA.enabled, true);
  assert.equal(byName.SkinB.enabled, false);
  assert.ok(byName.SkinA.preview);
  assert.equal(byName.SkinA.iniCount, 1);
  assert.equal(byName.Loose.category, '未分類');
});

test('剛掃描完接著算衝突：沿用同一份清單，不重新查硬碟；沒說是剛掃描完的一律重新看', async (t) => {
  const { call, mods } = setup();
  for (const n of ['SkinA', 'SkinC']) mk(mods, `Kafka/${n}/mod.ini`, '[TextureOverrideBody]\nhash = aabbccdd\nib = x\n');
  const scan = await call('mods:scan', 'SRMI');
  const stat = t.mock.method(fs, 'statSync').mock;
  assert.equal((await call('mods:conflicts', 'SRMI', true)).pairs.length, 1);
  const kafka = path.join(mods, 'Kafka');
  assert.equal(stat.calls.filter((c) => c.arguments[0] === kafka).length, 0, '分類資料夾不用再看一次');
  const inis = stat.calls.map((c) => String(c.arguments[0])).filter((p) => p.endsWith('.ini'));
  assert.equal(new Set(inis).size, inis.length, '同一個 ini 只問一次');
  // 之後在外面改了：沒帶 afterScan 就看得到
  fs.renameSync(path.join(kafka, 'SkinC'), path.join(kafka, 'DISABLED_SkinC'));
  assert.equal((await call('mods:conflicts', 'SRMI')).pairs.length, 0);
  // 太久以前的掃描不算剛掃描完
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + 10000);
  assert.equal((await call('mods:conflicts', 'SRMI', true)).pairs.length, 0);
  assert.ok(scan.mods.length);
});

test('mods:scan：Mods 資料夾不存在 → missing', async () => {
  const { call, xxmi } = setup();
  fs.rmSync(path.join(xxmi, 'SRMI'), { recursive: true });
  const r = await call('mods:scan', 'SRMI');
  assert.equal(r.missing, true);
  assert.deepEqual(r.mods, []);
});

test('mods:setEnabled → mods:undo 還原，並記下停用時間', async () => {
  const { call, mods } = setup();
  const a = path.join(mods, 'Kafka', 'SkinA');
  const to = await call('mods:setEnabled', 'SRMI', a, false);
  assert.equal(path.basename(to), 'DISABLED_SkinA');
  assert.ok(fs.existsSync(to));
  const usage = JSON.parse(fs.readFileSync(path.join(userData, 'mod-usage.json'), 'utf8'));
  assert.ok(usage.SRMI['Kafka/SkinA']);
  assert.ok(await call('mods:undoPeek', 'SRMI'));
  await call('mods:undo', 'SRMI');
  assert.ok(fs.existsSync(a));
});

test('mods:rename 會把標籤跟著搬到新名稱', async () => {
  const { call, mods } = setup();
  const a = path.join(mods, 'Kafka', 'SkinA');
  await call('tags:update', 'SRMI', [a], { add: ['泳裝'] });
  const r = await call('mods:rename', 'SRMI', a, 'SkinRenamed');
  assert.equal(path.basename(r.path), 'SkinRenamed');
  const scan = await call('mods:scan', 'SRMI');
  assert.deepEqual(scan.mods.find((m) => m.name === 'SkinRenamed').tags, ['泳裝']);
});

test('著色器修正：改名後還認得；停用、刪除時才列為留著，別的啟用中 MOD 也在用的不列', async () => {
  const { call, mods, xxmi } = setup();
  const NAME = '7464afc22fbdd73e-vs_replace.txt';
  mk(mods, `Kafka/SkinA/ShaderFixes/${NAME}`, '修正');
  const before = await call('shaderfix:leftover', 'SRMI');
  assert.deepEqual(before, []);
  assert.equal((await call('shaderfix:apply', 'SRMI', path.join(mods, 'Kafka', 'SkinA'))).copied, 1);
  assert.equal(fs.readFileSync(path.join(xxmi, 'SRMI', 'ShaderFixes', NAME), 'utf8'), '修正');
  const { path: now } = await call('mods:rename', 'SRMI', path.join(mods, 'Kafka', 'SkinA'), 'SkinC');
  assert.deepEqual(await call('shaderfix:leftover', 'SRMI', before), []);
  assert.deepEqual((await call('mods:health', 'SRMI')).shaderFixes.map((f) => [f.modName, f.mod]), [['SkinC', 'on']]);

  const off = await call('mods:setEnabled', 'SRMI', now, false);
  const left = await call('shaderfix:leftover', 'SRMI', before);
  assert.deepEqual(left, [{ name: NAME, modName: 'SkinC', mod: 'off' }]);
  assert.deepEqual(await call('shaderfix:leftover', 'SRMI', left), [], '本來就留著的不再提');
  assert.deepEqual(await call('shaderfix:leftover', 'EFF', []), []);
  mk(mods, `Loose/ShaderFixes/${NAME}`, '修正');
  assert.deepEqual(await call('shaderfix:leftover', 'SRMI', before), [], '另一個啟用中的 MOD 也附了同一份');
  fs.rmSync(path.join(mods, 'Loose', 'ShaderFixes'), { recursive: true });
  fs.rmSync(off, { recursive: true });
  assert.equal((await call('shaderfix:leftover', 'SRMI', left))[0].mod, 'gone', '停用後又刪掉：再說一次');
  assert.equal((await call('shaderfix:remove', 'SRMI', [NAME])).removed, 1);
  assert.deepEqual(await call('shaderfix:leftover', 'SRMI'), []);
});

test('shell:open 只開 Mods 裡面的路徑', async () => {
  const { call, mods } = setup();
  opened.length = 0;
  await call('shell:open', 'SRMI', mods);
  await call('shell:open', 'SRMI', path.join(mods, 'Kafka'));
  assert.equal(opened.length, 2);
  await assert.rejects(async () => call('shell:open', 'SRMI', os.homedir()));
  await assert.rejects(async () => call('shell:open', 'SRMI', path.join(mods, '..', '..')));
  assert.equal(opened.length, 2);
});

test('backups:open 拒絕不是備份的路徑', async () => {
  const { call } = setup();
  opened.length = 0;
  await call('backups:open', null);
  assert.equal(opened.length, 1);
  await assert.rejects(async () => call('backups:open', '../../Windows'), /找不到這份備份/);
});

test('不明遊戲 id 一律拒絕', async () => {
  const { call } = setup();
  await assert.rejects(async () => call('mods:scan', '../../etc'));
  await assert.rejects(async () => call('mods:setEnabled', 'NOPE', '/x', true));
});

test('overview:get：每個遊戲的數量（輕量掃描）', async () => {
  const { call } = setup();
  const list = await call('overview:get');
  const sr = list.find((g) => g.id === 'SRMI');
  assert.equal(sr.available, true);
  assert.equal(sr.mods, 3);
  assert.equal(sr.enabled, 2);
  assert.equal(sr.uncategorized, 1);
  assert.equal(list.find((g) => g.id === 'ZZMI').available, false);
});

test('overview:get：帶上戰績快取的本期挑戰，不帶 UID；records.json 壞掉也不影響總覽', async () => {
  const { call } = setup();
  const file = path.join(userData, 'records.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ SRMI: { role: { uid: '800000001', name: '開拓者' }, fetchedAt: 5, challenges: [{ key: 'moc', title: '忘卻之庭', period: '本期', end: '2999/01/01 04:00', hasData: false }] } }));
    const list = await call('overview:get');
    const sr = list.find((g) => g.id === 'SRMI').challenges;
    assert.equal(sr.items[0].state, 'todo');
    assert.doesNotMatch(JSON.stringify(sr), /800000001|開拓者/);
    assert.equal(list.find((g) => g.id === 'ZZMI').challenges, null);
    for (const bad of ['{壞掉', 'null', '[1]']) {
      fs.writeFileSync(file, bad);
      assert.equal((await call('overview:get')).find((g) => g.id === 'SRMI').challenges, null);
    }
  } finally { fs.rmSync(file, { force: true }); }
});

test('組合：建立 → 改狀態 → 套用回原本', async () => {
  const { call, mods } = setup();
  const p = await call('presets:create', 'SRMI', '日常');
  await call('mods:setEnabled', 'SRMI', path.join(mods, 'Kafka', 'SkinA'), false);
  const r = await call('presets:apply', 'SRMI', p.id);
  assert.equal(r.enabled, 1);
  assert.ok(fs.existsSync(path.join(mods, 'Kafka', 'SkinA')));
});

test('衝突偵測：同一個 hash 的兩個啟用 MOD', async () => {
  const { call, mods } = setup();
  const ini = '[TextureOverrideBody]\nhash = abcd1234\nthis = ResourceBody\n';
  mk(mods, 'Kafka/SkinA/mod.ini', ini);
  mk(mods, 'Loose/x.ini', ini);
  const r = await call('mods:conflicts', 'SRMI');
  assert.equal(r.pairs.length, 1);
});

test('mods:scan：搜尋文字含繁簡兩種寫法；停用後排序位置不變', async () => {
  const { call, mods } = setup();
  mk(mods, '流萤/_cover.png');
  mk(mods, '流萤/A泳装/mod.ini');
  mk(mods, '流萤/Z裙/mod.ini');
  const names = async () => (await call('mods:scan', 'SRMI')).mods.filter((m) => m.category === '流萤');
  const before = await names();
  assert.match(before[0].searchText, /泳裝/);
  assert.match(before[0].searchText, /泳装/);
  await call('mods:setEnabled', 'SRMI', before[1].path, false);
  assert.deepEqual((await names()).map((m) => m.name), before.map((m) => m.name));
});

test('資料夾被占用時的錯誤訊息是看得懂的中文', (t) => {
  const scanner = require('../electron/scanner.cjs');
  const { mods } = setup();
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); });
  assert.throws(() => scanner.setModEnabled(mods, path.join(mods, 'Kafka', 'SkinA'), false), /「SkinA」.*正被其他程式使用/);
});

test('套用組合可以復原，套用與復原都會更新停用時間', async () => {
  const { call, mods } = setup();
  const a = path.join(mods, 'Kafka', 'SkinA');
  const usage = () => JSON.parse(fs.readFileSync(path.join(userData, 'mod-usage.json'), 'utf8')).SRMI;
  const p = await call('presets:create', 'SRMI', '有 A');
  const off = await call('mods:setEnabled', 'SRMI', a, false);
  assert.ok(usage()['Kafka/SkinA']);
  const r = await call('presets:apply', 'SRMI', p.id);
  assert.equal(r.steps, undefined);
  assert.equal(usage()['Kafka/SkinA'], undefined); // 啟用後舊的停用時間要清掉
  assert.equal((await call('mods:undoPeek', 'SRMI')).label, '套用組合「有 A」');
  assert.deepEqual((await call('mods:undo', 'SRMI')).errors, []);
  assert.ok(fs.existsSync(off) && usage()['Kafka/SkinA']);
  assert.deepEqual((await call('mods:undo', 'SRMI')).errors, []);
  assert.ok(fs.existsSync(a) && !usage()['Kafka/SkinA']);
});

test('停用很久的 MOD 被套用組合啟用後復原，停用時間還是原本的', async () => {
  const { call } = setup();
  const file = path.join(userData, 'mod-usage.json');
  fs.writeFileSync(file, JSON.stringify({ SRMI: { 'Kafka/SkinB': 1000 } }));
  const p = await call('presets:create', 'SRMI', '空的');
  const all = (await call('mods:scan', 'SRMI')).mods;
  await call('mods:setEnabled', 'SRMI', all.find((m) => m.name === 'SkinB').path, true);
  await call('presets:update', 'SRMI', p.id, { capture: true });
  await call('mods:undo', 'SRMI');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).SRMI['Kafka/SkinB'], 1000);
  await call('presets:apply', 'SRMI', p.id);
  await call('mods:undo', 'SRMI');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).SRMI['Kafka/SkinB'], 1000);
});

test('依建議分批移入只算一筆復原；背景讀按鍵和直接讀的結果一樣', async () => {
  const { call, mods } = setup();
  mk(mods, 'Loose2/y.ini');
  const opts = { group: 'g', label: '依建議移入 2 個 MOD' };
  for (const n of ['Loose', 'Loose2']) await call('mods:moveMany', 'SRMI', [path.join(mods, n)], { categoryName: 'Kafka' }, opts);
  assert.deepEqual([(await call('mods:undoPeek', 'SRMI')).label, (await call('mods:undoPeek', 'SRMI')).count], ['依建議移入 2 個 MOD', 2]);
  await call('mods:undo', 'SRMI');
  assert.ok(fs.existsSync(path.join(mods, 'Loose2')));

  const kb = require('../electron/keybinds.cjs');
  mk(mods, 'Loose/x.ini', '[KeyA]\nkey = VK_F1\ntype = cycle\n$a = 0,1\n');
  const cache = new Map();
  await kb.warmKeyBinds(path.join(mods, 'Loose'), cache);
  const spy = cache.size;
  assert.deepEqual(kb.modKeyBinds(path.join(mods, 'Loose'), cache), kb.modKeyBinds(path.join(mods, 'Loose')));
  assert.equal(spy, 1);
});

test('套錯組合兩次：「套用前的狀態」仍是原本沒存過的那份', async () => {
  const { call, mods } = setup();
  const a = await call('presets:create', 'SRMI', '甲');
  await call('mods:setEnabled', 'SRMI', path.join(mods, 'Kafka', 'SkinA'), false);
  const b = await call('presets:create', 'SRMI', '乙');
  await call('mods:setEnabled', 'SRMI', path.join(mods, 'Loose'), false); // 沒存過的狀態
  await call('presets:apply', 'SRMI', a.id);
  await call('presets:apply', 'SRMI', b.id);
  const auto = (await call('presets:list', 'SRMI')).find((p) => p.auto);
  assert.deepEqual(auto.keys, []);
});

test('組合裡有已刪掉的 MOD：套用後畫面算「目前」，再套別組也不會蓋掉更早的那份', async () => {
  const { call, mods } = setup();
  mk(mods, 'Kafka/Gone/mod.ini');
  mk(mods, 'Kafka/Only/mod.ini'); // 前面測試留下的組合都沒有它，才不會剛好相同
  const a = await call('presets:create', 'SRMI', '有刪掉的甲');
  await call('mods:setEnabled', 'SRMI', path.join(mods, 'Kafka', 'SkinA'), false);
  const b = await call('presets:create', 'SRMI', '有刪掉的乙');
  mk(mods, 'Kafka/Extra/mod.ini'); // 沒存過的狀態：多一個啟用的
  fs.rmSync(path.join(mods, 'Kafka', 'Gone'), { recursive: true });
  await call('presets:apply', 'SRMI', a.id);
  await call('presets:apply', 'SRMI', b.id);
  assert.ok((await call('presets:list', 'SRMI')).find((p) => p.auto).keys.includes('Kafka/Extra'));
});

test('停用紀錄被占用：批次停用、套用組合、復原都照做，整批只試一次，紀錄不會被洗掉', async (t) => {
  const { call, mods } = setup();
  for (let i = 0; i < 12; i++) mk(mods, `Kafka/Many${i}/mod.ini`);
  const file = path.join(userData, 'mod-usage.json');
  const kept = { ZZMI: { z: 1 }, SRMI: { other: 2 } };
  fs.writeFileSync(file, JSON.stringify(kept));
  const p = await call('presets:create', 'SRMI', '占用測試');
  const paths = (await call('mods:scan', 'SRMI')).mods.filter((m) => m.enabled).map((m) => m.path);
  const real = fs.readFileSync;
  let reads = 0;
  t.mock.method(fs, 'readFileSync', (f, ...r) => { if (f === file) { reads++; throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } return real(f, ...r); });
  const off = await call('mods:setEnabledMany', 'SRMI', paths, false);
  assert.deepEqual([off.done, off.errors.length], [paths.length, 0]);
  assert.equal(reads, 1, '批次停用');
  reads = 0;
  assert.equal((await call('presets:apply', 'SRMI', p.id)).enabled, paths.length);
  assert.equal(reads, 2, '套用組合：看原本的停用時間一次、存一次');
  reads = 0;
  assert.deepEqual((await call('mods:undo', 'SRMI')).errors, []);
  assert.equal(reads, 1, '復原');
  reads = 0;
  await call('mods:random', 'SRMI', {});
  assert.ok(reads <= 2, '隨機換裝');
  assert.deepEqual(JSON.parse(real(file, 'utf8')), kept);
});

test('衝突：掃描後立刻問可沿用檔案資訊，ModHub 改過 MOD 之後不沿用舊的', async () => {
  const { mods, call } = setup();
  const ini = '[TextureOverrideA]\nhash = 1234abcd\nhandling = skip\n';
  mk(mods, 'Kafka/SkinA/mod.ini', ini);
  mk(mods, 'Kafka/DISABLED_SkinB/mod.ini', ini);
  await call('mods:scan', 'SRMI');
  assert.equal((await call('mods:conflicts', 'SRMI', true)).pairs.length, 0);
  await call('mods:setEnabled', 'SRMI', path.join(mods, 'Kafka', 'DISABLED_SkinB'), true);
  await call('mods:scan', 'SRMI');
  assert.equal((await call('mods:conflicts', 'SRMI', true)).pairs.length, 1);
});

test('刪掉的 MOD：標籤不算進清單但留著；停用時間一起清掉', async () => {
  const { call, mods } = setup();
  const skinA = path.join(mods, 'Kafka', 'SkinA');
  await call('tags:update', 'SRMI', [skinA], { add: ['泳裝'] });
  const off = await call('mods:setEnabled', 'SRMI', skinA, false);
  const usage = () => JSON.parse(fs.readFileSync(path.join(userData, 'mod-usage.json'), 'utf8')).SRMI || {};
  assert.ok(usage()['Kafka/SkinA']);
  assert.deepEqual((await call('mods:scan', 'SRMI')).allTags, [{ tag: '泳裝', count: 1 }]);
  fakeElectron.dialog.showMessageBox = async () => ({ response: 0 });
  try { await call('mods:trash', 'SRMI', off); } finally { fakeElectron.dialog.showMessageBox = async () => ({ response: 1 }); }
  assert.equal(usage()['Kafka/SkinA'], undefined);
  assert.deepEqual((await call('mods:scan', 'SRMI')).allTags, []);
  mk(mods, 'Kafka/SkinA/mod.ini'); // 從資源回收筒還原
  assert.deepEqual((await call('mods:scan', 'SRMI')).allTags, [{ tag: '泳裝', count: 1 }]);
});

test('ini 快取超過上限：只丟用不到的，目前這款的一個都不丟', () => {
  const dir = (n) => path.resolve('lib', n);
  const ini = (n) => path.join(dir(n), 'sub', 'mod.ini');
  const fill = () => new Map(['a', 'b', 'other', 'gone'].map((n) => [ini(n), 1]));
  const keys = (c) => [...c.keys()];
  let c = fill();
  modsMain.evictCache(c, 3, new Set([dir('a'), dir('b')]), new Set([dir('other')]));
  assert.deepEqual(keys(c), [ini('a'), ini('b'), ini('other')]);
  c = fill();
  modsMain.evictCache(c, 1, new Set([dir('a'), dir('b')]), new Set([dir('other')]));
  assert.deepEqual(keys(c), [ini('a'), ini('b')], '使用中的超過上限也留著');
});
