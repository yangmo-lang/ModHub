// 清單以外的武器（四星、還沒收錄的前瞻）也能當基質目標。資料都是自己編的
const { state, fakeApp } = require('./support/fake-proc.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const extra = require('../electron/maaend-extra.cjs');
const essence = require('../electron/essence.cjs');
const meMain = require('../electron/maaend-main.cjs');

const put = (root, rel, text) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof text === 'string' ? text : JSON.stringify(text)); return f; };
const weapon = (id, rarity, { n = 3, last = '壓制' } = {}) => ({ internal_id: id, rarity, weapon_type: 'Sword', names: { CN: id, TC: `「${id}」{x}`, EN: id }, skills: { CN: ['力量提升·小', '攻击提升·小', '压制·x'].slice(0, n), TC: ['力量提升·小', '攻擊提升·小', `${last}·x`].slice(0, n) } });
const [S1, S2, S3, NEW, HID] = ['wpn_sword_0001', 'wpn_sword_0002', 'wpn_sword_0003', 'wpn_sword_0008', 'wpn_sword_0009'];
const WEAPONS = { [S1]: weapon(S1, 6), [S2]: weapon(S2, 4), [S3]: weapon(S3, 4), wpn_sword_0004: weapon('wpn_sword_0004', 3, { n: 2 }) };
const POOLS = { slot1: [{ id: 1, tc: '力量', cn: '力量' }], slot2: [{ id: 1, tc: '攻擊', cn: '攻击' }], slot3: [{ id: 1, tc: '壓制', cn: '压制' }] };
const PLACES = [{ name: 'a', slot2_ids: [1], slot3_ids: [1] }];
const hidden = { ...weapon(HID, 6), skills: { CN: ['力量提升·小', '攻击提升·小', '未知'], TC: ['力量提升·小', '攻擊提升·小', '未知'] } };
const kase = (id) => ({ name: id, label: id, pipeline_override: { AutoEssenceTargetPlan: { attach: { [id]: true } } } });
const task = (cases) => ({
  task: [{ name: 'AutoEssence', option: ['AutoEssenceMenu'] }, { name: 'DailyRewards' }],
  option: {
    AutoEssenceMenu: { type: 'select', default_case: 'Random', cases: [
      { name: 'Random', pipeline_override: { A: { next: ['x'] } } },
      { name: 'Target', option: ['SwordSwitch'], pipeline_override: { AutoEssenceMain: { max_hit: 9 } } },
      { name: 'Later', pipeline_override: { B: { next: [] } } },
    ] },
    SwordSwitch: { type: 'switch', default_case: 'Yes', cases: [{ name: 'Yes', option: ['Swords'] }, { name: 'No' }] },
    Swords: { type: 'checkbox', default_case: [S1], cases: cases.map(kase) },
  },
});

function maaend({ nl = '\n' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-extra-'));
  const pretty = (o) => `${JSON.stringify(o, null, 4)}\n`.replace(/\n/g, nl);
  /** 像 MaaEnd 更新一樣把檔案換新 */
  const ship = ({ weapons = WEAPONS, cases = [S1] } = {}) => {
    put(root, 'data/EssenceFilter/weapons_output.json', pretty(weapons));
    put(root, 'tasks/AutoEssence/AutoEssence.json', pretty(task(cases)).replace('"max_hit"', `// 註解${nl}"max_hit"`));
    put(root, 'interface.json', { version: Math.random(), import: ['tasks/AutoEssence/AutoEssence.json'] });
  };
  put(root, 'MaaEnd.exe', '');
  put(root, 'data/EssenceFilter/skill_pools.json', POOLS);
  put(root, 'data/EssenceFilter/locations.json', PLACES);
  put(root, 'codex/essence.json', { fetchedAt: Date.now(), data: { slots: [[], [], []], places: [{}], weapons: [{ terms: [] }] }, raw: { [S1]: weapon(S1, 6), [NEW]: weapon(NEW, 6), [HID]: hidden } });
  ship();
  const config = put(root, 'config/mxu-MaaEnd.json', { instances: [{ id: 'i1', name: '日常', controllerName: 'Win32-Front', tasks: [] }] });
  const files = () => [extra.dataFile(root), extra.taskFile(root)].map((f) => fs.readFileSync(f, 'utf8'));
  const stars = () => Object.fromEntries(Object.entries(JSON.parse(files()[0])).map(([k, w]) => [k, w.rarity]));
  return { root, ship, files, stars, config: () => JSON.parse(fs.readFileSync(config, 'utf8')) };
}
const mod = (id) => id.replace('wpn_', 'wpn_modhub_');
const some = (c, ...ids) => Object.fromEntries(ids.map((id) => [id, c.four[id] || c.early[id]]));
const choicesOf = (m) => extra.candidates(m.root, { listed: [S1], online: essence.onlineWeapons(m.root), usable: essence.usableIn(m.root) });

test('可以選的：四星與沒收錄的前瞻；三星、詞條沒公布的不行。套用、重複套用、還原一字不差', () => {
  for (const nl of ['\n', '\r\n']) {
    const m = maaend({ nl });
    const before = m.files();
    const choices = choicesOf(m);
    assert.deepEqual([Object.keys(choices.four), Object.keys(choices.early)], [[S2, S3], [NEW]]);
    extra.apply(m.root, some(choices, S2, NEW));
    // 原本的不動，加的是副本
    assert.deepEqual(m.stars(), { [mod(S2)]: 5, [mod(NEW)]: 6, [S1]: 6, [S2]: 4, [S3]: 4, wpn_sword_0004: 3 });
    const copy = JSON.parse(m.files()[0])[mod(S2)];
    assert.deepEqual([copy.internal_id, copy.names.CN], [mod(S2), `${S2} (ModHub)`]);
    assert.deepEqual(extra.applied(m.root), [S2, NEW]);
    assert.match(m.files()[1], /註解/);
    assert.equal(m.files()[1].match(/AutoEssenceTargetPlan": \{ "attach": \{ "wpn_modhub_sword_0002": true, "wpn_modhub_sword_0008": true \}/g).length, 1);
    const again = choicesOf(m);
    assert.deepEqual([Object.keys(again.four), Object.keys(again.early)], [[S2, S3], [NEW]]); // 加過之後不會把副本也列進來
    const once = m.files();
    extra.apply(m.root, some(again, S2, NEW));
    assert.deepEqual(m.files(), once);
    extra.apply(m.root, {});
    assert.deepEqual(m.files(), before);
  }
});

test('第二個檔案寫不進去、或格式不同：兩個檔案都不動', (t) => {
  const m = maaend();
  const before = m.files();
  const choices = choicesOf(m);
  const rename = fs.renameSync;
  t.after(() => { fs.renameSync = rename; });
  fs.renameSync = (a, b) => { if (b.endsWith('AutoEssence.json')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return rename(a, b); };
  assert.throws(() => extra.apply(m.root, some(choices, S2)), /EPERM/);
  fs.renameSync = rename;
  assert.deepEqual(m.files(), before);
  fs.writeFileSync(extra.taskFile(m.root), JSON.stringify(task([S1])));
  assert.throws(() => extra.apply(m.root, some(choices, S2)), /格式/);
  assert.equal(m.files()[0], before[0]);
  fs.writeFileSync(extra.dataFile(m.root), '{ 壞掉');
  assert.deepEqual(extra.candidates(m.root), { four: {}, early: {} });
  assert.deepEqual(extra.applied(m.root), []);
});

function app(t, m, settings = {}) {
  const a = fakeApp({ meRoot: m.root, ...settings }, { userDataDir: () => m.root });
  const api = meMain.register(a.ipcMain, a.ctx);
  t.after(() => api.stop());
  state.running = [];
  return { call: (...x) => a.call(...x), ids: () => Object.keys(a.settings().meExtraWeapons || {}), settings: () => a.settings() };
}
const swords = (m) => m.config().instances[0].tasks[0]?.optionValues;

test('IPC：編號不寫進 MaaEnd 的設定；移除就還原；失敗不留下改到一半的', async (t) => {
  const m = maaend();
  const a = app(t, m);
  const before = m.files();
  const s0 = await a.call('me:essence');
  assert.deepEqual([s0.available, s0.extra], [[S1, S2, S3, NEW], { four: [S2, S3], early: [NEW] }]);
  await assert.rejects(a.call('me:changeEssence', { add: [S2, 'wpn_nope_0001'] }), /wpn_nope/);
  assert.deepEqual([m.files(), a.ids()], [before, []]);

  // 只選清單以外的：任務勾起來、清單是空的（MaaEnd 不會因為不認得就改回預設）
  const s = await a.call('me:changeEssence', { add: [S2] });
  assert.deepEqual([s.selected, s.enabled, s.mode, a.ids()], [[S2], true, 'Target', [S2]]);
  assert.deepEqual([swords(m).SwordSwitch.value, swords(m).Swords.caseNames], [false, []]);
  assert.doesNotMatch(JSON.stringify(m.config()), /wpn_sword_0002/);

  assert.deepEqual((await a.call('me:changeEssence', { add: [S1, NEW] })).selected, [S1, S2, NEW]);
  assert.deepEqual(swords(m).Swords.caseNames, [S1]);
  assert.equal((await a.call('me:essenceEnabled', false)).enabled, false);
  assert.equal((await a.call('me:changeEssence', { remove: [S2] })).enabled, false); // 關掉的不會又打開
  assert.deepEqual([extra.applied(m.root), a.ids()], [[NEW], [NEW]]);
  const none = await a.call('me:changeEssence', { remove: [S1, NEW] });
  assert.deepEqual([none.selected, a.ids()], [[], []]);
  assert.deepEqual(m.files(), before);
  await assert.rejects(a.call('me:essenceEnabled', true), /先挑/);
});

test('MaaEnd 更新後補回去；開著時不動；收錄了的前瞻改用它自己的清單', async (t) => {
  const m = maaend();
  const a = app(t, m);
  await a.call('me:changeEssence', { add: [S1, S2, NEW] });
  m.ship();
  state.running = ['MaaEnd.exe'];
  assert.deepEqual((await a.call('me:essence')).selected, [S1, S2, NEW]);
  assert.deepEqual(extra.applied(m.root), []);
  state.running = [];
  assert.deepEqual((await a.call('me:essence')).selected, [S1, S2, NEW]);
  assert.deepEqual(extra.applied(m.root), [S2, NEW]);
  fs.rmSync(path.join(m.root, 'codex/essence.json')); // 沒有 GitHub 的快取也補得回去
  m.ship();
  assert.deepEqual((await a.call('me:changeEssence', { add: [S3] })).selected, [S1, S2, NEW, S3]); // 沒先讀也不會弄丟
  // 新版收錄了 NEW
  m.ship({ weapons: { ...WEAPONS, [NEW]: weapon(NEW, 6) }, cases: [S1, NEW] });
  const s = await a.call('me:essence');
  assert.deepEqual([s.selected.toSorted(), a.ids()], [[S1, S2, S3, NEW].toSorted(), [S2, S3]]);
  assert.deepEqual(swords(m).Swords.caseNames, [S1, NEW]);
  assert.equal(m.files()[0].includes(mod(NEW)), false);
});

test('自選地點：沒選的 MaaEnd 會跳過；改回自動一字不差；不認得的當自動；更新後補回去', async (t) => {
  const m = maaend();
  const two = `${JSON.stringify([{ name: '重度能量淤积点·甲', level_id: 'map01_lv001', slot2_ids: [1], slot3_ids: [1] }, { name: '重度能量淤积点·乙', level_id: 'map02_lv002', slot2_ids: [1], slot3_ids: [1] }], null, 4)}\n`;
  const file = put(m.root, 'data/EssenceFilter/locations.json', two);
  const a = app(t, m);
  const ids = () => JSON.parse(fs.readFileSync(file, 'utf8')).map((x) => x.level_id);
  await a.call('me:changeEssence', { add: [S2] });
  assert.deepEqual((await a.call('me:essencePlaces', ['map02_lv002'])).places, ['map02_lv002']);
  assert.deepEqual(ids(), ['modhub_off_map01_lv001', 'map02_lv002']);
  assert.deepEqual((await essence.load({ root: m.root, userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-extra-')), fetchText: async () => { throw new Error('x'); } })).places.map((p) => p.id), ['map01_lv001', 'map02_lv002']);
  await a.call('me:essencePlaces', ['map01_lv001']); // 換一個：之前關掉的要打開
  assert.deepEqual(ids(), ['map01_lv001', 'modhub_off_map02_lv002']);
  fs.writeFileSync(file, two);
  await a.call('me:essence');
  assert.deepEqual(ids(), ['map01_lv001', 'modhub_off_map02_lv002']);
  await a.call('me:essencePlaces', []);
  assert.equal(fs.readFileSync(file, 'utf8'), two);
  await assert.rejects(a.call('me:essencePlaces', ['沒有這個地方']), /還沒有這個地點/);
  assert.equal(fs.readFileSync(file, 'utf8'), two);
  assert.deepEqual((await a.call('me:essence')).places, []); // 沒選成就不記
  // 地點認不出來（沒有 level_id）：不能說選好了，也不能擋到四星武器補回去
  await a.call('me:essencePlaces', ['map01_lv001']);
  extra.apply(m.root, {});
  fs.writeFileSync(file, two.replaceAll('level_id', 'other_id'));
  await assert.rejects(a.call('me:essencePlaces', ['map02_lv002']), /讀不到/);
  await a.call('me:essence');
  assert.deepEqual(extra.applied(m.root), [S2]);
  fs.writeFileSync(file, two);
  state.running = ['MaaEnd.exe'];
  await assert.rejects(a.call('me:essencePlaces', ['map01_lv001']), /正在執行/);
  state.running = [];
});

test('只換掉其中一個檔案：少了副本或少了編號，都只是不刷', async (t) => {
  const m = maaend();
  await app(t, m).call('me:changeEssence', { add: [S2] });
  const [data, taskText] = m.files();
  m.ship();
  const [cleanData] = m.files();
  fs.writeFileSync(extra.taskFile(m.root), taskText);
  assert.equal(cleanData.includes(mod(S2)), false); // 編號還在、副本不在：MaaEnd 查無此武器，不會一直刷四星
  assert.deepEqual(extra.applied(m.root), []);
  assert.equal(data.includes(mod(S2)), true);
});

test('收錄了的前瞻：關掉的每日刷取不會被打開；沒打開過武器頁也照樣刷得到', async (t) => {
  const m = maaend();
  const a = app(t, m);
  await a.call('me:changeEssence', { add: [NEW] });
  await a.call('me:essenceEnabled', false);
  m.ship({ weapons: { ...WEAPONS, [NEW]: weapon(NEW, 6) }, cases: [S1, NEW] });
  const s = await a.call('me:essence');
  assert.deepEqual([s.selected, s.enabled, a.ids()], [[NEW], false, []]);

  const m2 = maaend();
  put(m2.root, 'resource/pipeline/nodes.json', '{}');
  t.mock.timers.enable({ apis: ['setInterval'] });
  const b = app(t, m2);
  await b.call('me:changeEssence', { add: [NEW] });
  m2.ship({ weapons: { ...WEAPONS, [NEW]: weapon(NEW, 6) }, cases: [S1, NEW] });
  t.mock.timers.tick(4000);
  assert.deepEqual(extra.applied(m2.root), [NEW]);
});

test('補不回去的時候不能順便把選的弄丟；別的實例、改成別的刷法', async (t) => {
  const m = maaend();
  const cfg = m.config();
  cfg.instances.push({ id: 'i2', name: '第二個', controllerName: 'Win32-Front', tasks: [] });
  put(m.root, 'config/mxu-MaaEnd.json', cfg);
  const a = app(t, m, { meInstance: '日常' });
  await a.call('me:changeEssence', { add: [S2, NEW] });
  m.ship();
  const rename = fs.renameSync;
  t.after(() => { fs.renameSync = rename; });
  fs.renameSync = (x, y) => { if (y.endsWith('weapons_output.json')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return rename(x, y); };
  await assert.rejects(a.call('me:changeEssence', { add: [S1] }), /EBUSY/);
  fs.renameSync = rename;
  assert.deepEqual(a.ids(), [S2, NEW]);

  // 詞條資料暫時讀不到：不能把已經加的拿掉
  await a.call('me:essence');
  assert.deepEqual(extra.applied(m.root), [S2, NEW]);
  const pools = path.join(m.root, 'data/EssenceFilter/skill_pools.json');
  fs.renameSync(pools, `${pools}.x`);
  const quiet = console.warn; console.warn = () => {};
  await a.call('me:essence').finally(() => { console.warn = quiet; });
  assert.deepEqual([extra.applied(m.root), a.ids()], [[S2, NEW], [S2, NEW]]);
  fs.renameSync(`${pools}.x`, pools);

  // 換到另一個實例加清單裡的武器：第一個實例的目標還在
  a.settings().meInstance = '第二個';
  const b = app(t, m, { meInstance: '第二個', meExtraWeapons: a.settings().meExtraWeapons });
  assert.deepEqual((await b.call('me:changeEssence', { add: [S1] })).selected, [S1, S2, NEW]);
  assert.deepEqual(b.ids(), [S2, NEW]);

  // 都改成隨機刷：副本拿掉（不然會一直鎖它們的基質），之後重新選也不會冒出舊的
  const c2 = m.config();
  for (const i of c2.instances) for (const x of i.tasks) if (x.optionValues.AutoEssenceMenu) x.optionValues.AutoEssenceMenu.caseName = 'Random';
  put(m.root, 'config/mxu-MaaEnd.json', c2);
  assert.deepEqual((await b.call('me:essence')).selected, []);
  assert.deepEqual(extra.applied(m.root), []);
  assert.deepEqual((await b.call('me:changeEssence', { add: [S3] })).selected.filter((x) => x !== S1), [S3]);
});

test('沒用 ModHub 跑過 MaaEnd 也會在更新後補回去；補不進去會再試', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const m = maaend();
  put(m.root, 'resource/pipeline/nodes.json', '{}');
  const a = app(t, m, { meExtraWeapons: { [S2]: WEAPONS[S2] } });
  put(m.root, 'config/mxu-MaaEnd.json', { instances: [{ id: 'i1', name: '日常', controllerName: 'Win32-Front', tasks: [{ id: 'e', taskName: 'AutoEssence', enabled: true, optionValues: { AutoEssenceMenu: { type: 'select', caseName: 'Target' } } }] }] });
  const rename = fs.renameSync;
  t.after(() => { fs.renameSync = rename; });
  const warn = console.warn;
  t.after(() => { console.warn = warn; });
  console.warn = () => {};
  let block = true;
  fs.renameSync = (x, y) => { if (block && y.endsWith('weapons_output.json')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return rename(x, y); };
  t.mock.timers.tick(4000);
  assert.deepEqual(extra.applied(m.root), []);
  block = false;
  t.mock.timers.tick(3000);
  assert.deepEqual(extra.applied(m.root), [S2]);
  assert.deepEqual(a.ids(), [S2]);
});
