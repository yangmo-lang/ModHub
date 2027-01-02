// 武器基質詞條：解析與快取（essence.cjs）、MaaEnd 自動基質的刷取目標（maaend-essence.cjs）。資料都是自己編的
const { state, fakeApp } = require('./support/fake-proc.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const essence = require('../electron/essence.cjs');
const me = require('../electron/maaend-essence.cjs');
const meTasks = require('../electron/maaend-tasks.cjs');
const meMain = require('../electron/maaend-main.cjs');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `modhub-essence-${name}-`));
const writer = (root) => (rel, data) => {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data));
};

const term = (id, tc, cn, en = tc) => ({ id, tc, cn, en });
const POOLS = {
  slot1: [term(1, '力量', '力量'), term(2, '敏捷', '敏捷')],
  slot2: [term(1, '攻擊', '攻击'), term(2, '法術', '法术')],
  slot3: [term(1, '壓制', '压制'), term(2, '強攻', '强攻')],
};
const weapon = (rarity, tc, cn, name = '測試劍 ') => ({ rarity, weapon_type: 'Sword', names: { CN: ` ${name}`, TC: name, EN: ' Test ' }, skills: { TC: tc, CN: cn } });
const WEAPONS = {
  wpn_sword_1: weapon(6, ['力量提升·小', '攻擊提升·小', '壓制·緊急強化'], []),
  wpn_sword_2: weapon(5, ['敏捷提高·大', '法術傷害提升·大', '強攻：武裝'], []),
  wpn_sword_3: weapon(4, ['亂碼', '亂碼', '亂碼'], ['力量提升·中', '攻击提升·中', '强攻·中']), // TC 對不到就用 CN
  wpn_sword_9: weapon(3, ['力量提升·小', '強攻·武裝整備'], ['力量提升·小', '强攻·武装整备']),
};
const PLACES = [
  { name: '重度能量淤积点·测试区 ', level_id: 'm1', slot2_ids: [1], slot3_ids: [1] },
  { name: '重度能量淤积点·里站', level_id: 'modhub_off_m2', slot2_ids: [1, 2], slot3_ids: [1, 2] },
];
const RAW = { 'weapons_output.json': WEAPONS, 'skill_pools.json': POOLS, 'locations.json': PLACES, 'matcher_config.json': { data_version: 'v1' } };

function installed(over = {}) {
  const root = tmp('data');
  for (const [f, d] of Object.entries({ ...RAW, ...over })) if (d !== null) writer(root)(`data/EssenceFilter/${f}`, d);
  return root;
}
const fetcher = (over = {}) => {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const d = { ...RAW, ...over }[url.split('/').pop()];
    if (d == null) throw new Error('HTTP 404');
    return typeof d === 'string' ? d : JSON.stringify(d);
  };
  return Object.assign(fn, { calls });
};
const offline = async () => { throw new Error('fetch failed'); };
const DAY = 24 * 3600 * 1000;

test('解析：詞條後綴、名稱空白、3★ 兩個詞條、地點對應', async () => {
  const d = await essence.load({ root: installed(), userDataDir: tmp('ud'), fetchText: offline });
  assert.equal(d.source, 'maaend');
  assert.equal(d.version, 'v1');
  assert.deepEqual(d.places, [{ id: 'm1', tc: '測試區', cn: '测试区' }, { id: 'm2', tc: '里站', cn: '里站' }]);
  const by = Object.fromEntries(d.weapons.map((w) => [w.id, w]));
  assert.deepEqual(by.wpn_sword_1, { id: 'wpn_sword_1', cn: '測試劍', tc: '測試劍', en: 'Test', rarity: 6, type: 'Sword', terms: ['1-1', '2-1', '3-1'], places: [0, 1] });
  // 原始編號三欄重號，整理後不能重複，不然查名字會互相蓋掉
  assert.equal(new Set(d.slots.flat().map((t) => t.id)).size, 6);
  const names = new Map(d.slots.flat().map((t) => [t.id, t.tc]));
  assert.deepEqual(by.wpn_sword_1.terms.map((t) => names.get(t)), ['力量', '攻擊', '壓制']);
  assert.deepEqual([by.wpn_sword_2.terms, by.wpn_sword_2.places], [['1-2', '2-2', '3-2'], [1]]);
  assert.deepEqual([by.wpn_sword_3.terms, by.wpn_sword_3.places], [['1-1', '2-1', '3-2'], [1]]);
  assert.deepEqual([by.wpn_sword_9.terms, by.wpn_sword_9.places], [['1-1', '3-2'], []]);
});

test('安裝的資料壞掉就下載並存快取；7 天內用快取，過期重抓，抓不到用舊的', async () => {
  const userDataDir = tmp('ud');
  const root = installed({ 'skill_pools.json': '{ 壞掉' });
  const fetchText = fetcher();
  const first = await essence.load({ root, userDataDir, fetchText, now: DAY });
  assert.equal(first.source, 'github');
  assert.match(fetchText.calls[0], /^https:\/\/raw\.githubusercontent\.com\/MaaEnd\/MaaEnd\/v2\/assets\/data\/EssenceFilter\//);
  assert.equal((await essence.load({ root, userDataDir, fetchText: offline, now: 1.9 * DAY })).source, 'cache');
  const again = fetcher({ 'matcher_config.json': null });
  const fresh = await essence.load({ root: '', userDataDir, fetchText: again, now: 9 * DAY });
  assert.deepEqual([fresh.source, fresh.version], ['github', '']);
  const stale = await essence.load({ root: '', userDataDir, fetchText: offline, now: 30 * DAY });
  assert.equal(stale.source, 'cache');
  assert.equal(stale.weapons.length, 4);
});

test('安裝的和 GitHub 用比較新的：前瞻武器、還沒公布的詞條；連不上不拖慢', async () => {
  const more = { 'skill_pools.json': { ...POOLS, slot3: [...POOLS.slot3, term(99, '未知', '未知', 'Unknown')] }, 'weapons_output.json': { ...WEAPONS, wpn_new: { ...weapon(6, ['敏捷提升·大', '法術傷害提升·大', '未知'], ['敏捷提升·大', '法术伤害提升·大', '未知'], '燭光') } } };
  const root = installed();
  const userDataDir = tmp('ud');
  const d = await essence.load({ root, userDataDir, fetchText: fetcher(more), now: DAY });
  assert.equal(d.source, 'github'); // 版本號一樣，但多了武器
  const w = d.weapons.find((x) => x.id === 'wpn_new');
  assert.deepEqual([w.terms, w.places], [['1-2', '2-2', null], []]);
  assert.equal(d.slots[2].some((t) => t.tc === '未知'), false);
  assert.equal((await essence.load({ root, userDataDir, fetchText: offline, now: DAY + 5 })).source, 'cache');
  // 安裝的比較新、或一樣：用安裝的
  const fresh = installed({ 'matcher_config.json': { data_version: 'v2' } });
  assert.equal((await essence.load({ root: fresh, userDataDir, fetchText: offline, now: DAY + 5 })).source, 'maaend');
  assert.equal((await essence.load({ root, userDataDir: tmp('ud'), fetchText: fetcher(), now: DAY })).source, 'maaend');
  // GitHub 一直不回應：等一下就用安裝的；連不上的十分鐘內不再試
  assert.equal((await essence.load({ root, userDataDir: tmp('ud'), fetchText: () => new Promise(() => {}), now: DAY, waitMs: 20 })).source, 'maaend');
  const hang = tmp('ud');
  await essence.load({ root, userDataDir: hang, fetchText: () => new Promise(() => {}), now: DAY, waitMs: 20 });
  const t0 = Date.now();
  await essence.load({ root, userDataDir: hang, fetchText: () => new Promise(() => {}), now: DAY + 1000, waitMs: 3000 });
  assert.ok(Date.now() - t0 < 1000); // 沒回應過就不再每次都等
  const ud = tmp('ud');
  await essence.load({ root, userDataDir: ud, fetchText: offline, now: DAY });
  const later = fetcher(more);
  assert.equal((await essence.load({ root, userDataDir: ud, fetchText: later, now: DAY + 60000 })).source, 'maaend');
  assert.equal(later.calls.length, 0);
});

test('空的或讀不完整的資料不存快取，也不蓋掉舊的', async () => {
  const userDataDir = tmp('ud');
  const file = path.join(userDataDir, 'codex', 'essence.json');
  for (const over of [{ 'weapons_output.json': {} }, { 'locations.json': [] }, { 'skill_pools.json': { slot1: [] } }, { 'weapons_output.json': 'null' }]) {
    await assert.rejects(essence.load({ root: installed(over), userDataDir, fetchText: fetcher(over), now: DAY }), /讀不到基質詞條資料/);
  }
  assert.equal(fs.existsSync(file), false);
  const partial = { 'weapons_output.json': { ...WEAPONS, wpn_new: weapon(6, ['新詞條', '攻擊', '壓制'], []) } };
  const got = await essence.load({ root: '', userDataDir, fetchText: fetcher(partial), now: DAY });
  assert.deepEqual([got.source, got.weapons.length], ['github', 4]);
  assert.equal(fs.existsSync(file), false);
  await essence.load({ root: '', userDataDir, fetchText: fetcher(), now: DAY });
  const saved = fs.readFileSync(file, 'utf8');
  assert.equal((await essence.load({ root: '', userDataDir, fetchText: fetcher(partial), now: 20 * DAY })).source, 'cache');
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
});

const sw = (box, def = 'Yes') => ({ type: 'switch', default_case: def, cases: [{ name: 'Yes', option: box ? [box] : [] }, { name: 'No' }] });
const box = (names, def) => ({ type: 'checkbox', default_case: def, cases: names.map((name) => ({ name })) });

function fixture({ tasks = [{ id: 't1', taskName: 'Stamina', enabled: true, optionValues: {}, extra: 'x' }] } = {}) {
  const root = tmp('root');
  const w = writer(root);
  w('MaaEnd.exe', '');
  w('interface.json', {
    task: [
      { name: 'Stamina', label: '刷體力', group: ['sanity_sink'] },
      { name: 'Visit', label: '拜訪', group: ['other'] },
      { name: 'AutoEssence', label: '自動基質', group: ['sanity_sink'], option: ['AutoEssenceMenu'] },
    ],
    option: {
      AutoEssenceMenu: { type: 'select', default_case: 'Random', cases: [{ name: 'Random' }, { name: 'Target', option: ['SwordSwitch', 'BowSwitch', 'AutoEssenceDiscardOthers', 'Other'] }] },
      SwordSwitch: sw('Swords'),
      Swords: box(['wpn_sword_1', 'wpn_sword_2'], ['wpn_sword_1']),
      BowSwitch: sw('Bows'),
      Bows: box(['wpn_bow_1'], ['wpn_bow_1']),
      AutoEssenceDiscardOthers: sw(),
      Other: sw(),
      AutoEssenceObtainMode: { type: 'select', default_case: 'Two', cases: [{ name: 'One' }, { name: 'Two' }] },
      AutoEssenceObtainModeClaimOnlyForcedFilter: { type: 'select', default_case: 'Two', cases: [{ name: 'One' }, { name: 'Two' }] },
    },
  });
  w('config/mxu-MaaEnd.json', { settings: { secret: 'keep' }, instances: [{ id: 'i1', name: '日常', controllerName: 'Win32', tasks }] });
  const file = path.join(root, 'config', 'mxu-MaaEnd.json');
  const text = () => fs.readFileSync(file, 'utf8');
  return { root, w, text, config: () => JSON.parse(text()) };
}
const essenceTask = (values, extra = {}) => ({ id: 'e1', taskName: 'AutoEssence', enabled: true, optionValues: values, ...extra });
const target = { type: 'select', caseName: 'Target' };

test('讀取：沒有任務、非指定模式、指定模式的預設值、前面的體力任務', () => {
  const none = me.readEssence(fixture().root, 'i1');
  assert.deepEqual(none, { supported: true, taskId: null, enabled: false, mode: 'Random', selected: [], available: ['wpn_sword_1', 'wpn_sword_2', 'wpn_bow_1'], discardOthers: false, before: ['刷體力'] });
  assert.deepEqual(me.readEssence(fixture({ tasks: [essenceTask({})] }).root, 'i1').selected, []);
  const d = me.readEssence(fixture({ tasks: [essenceTask({ AutoEssenceMenu: target }), { id: 't1', taskName: 'Stamina', enabled: true }] }).root, 'i1');
  assert.deepEqual([d.selected, d.discardOthers, d.before], [['wpn_sword_1', 'wpn_bow_1'], true, []]);
});

test('設定：新增任務、沒有武器的類型關掉、第一次關閉廢棄、其他資料不動', () => {
  const fx = fixture();
  const before = fx.config();
  const out = me.setEssence(fx.root, 'i1', ['wpn_sword_2']);
  assert.deepEqual([out.enabled, out.mode, out.selected, out.discardOthers, out.before], [true, 'Target', ['wpn_sword_2'], false, ['刷體力']]);
  const cfg = fx.config();
  assert.deepEqual(cfg.settings, before.settings);
  assert.deepEqual(cfg.instances[0].tasks[0], before.instances[0].tasks[0]);
  const t = cfg.instances[0].tasks[1];
  assert.equal(t.enabledByController.Win32, true);
  assert.deepEqual(t.optionValues.SwordSwitch, { type: 'switch', value: true });
  assert.deepEqual(t.optionValues.BowSwitch, { type: 'switch', value: false });
  assert.deepEqual(t.optionValues.Bows, { type: 'checkbox', caseNames: [] });
  assert.deepEqual(t.optionValues.AutoEssenceDiscardOthers, { type: 'switch', value: false });
  const def = meTasks.loadInterface(fx.root);
  for (const [k, v] of Object.entries(t.optionValues)) assert.deepEqual(meTasks.cleanValue(def.options[k], v), v, k);
  assert.ok(fs.existsSync(path.join(fx.root, 'config', 'mxu-MaaEnd.json.modhub-bak')));
});

test('設定：已經是指定模式時不改廢棄開關；從別的模式切過來才關', () => {
  const on = { type: 'switch', value: true };
  const kept = fixture({ tasks: [essenceTask({ AutoEssenceMenu: target, AutoEssenceDiscardOthers: on, Other: on }, { enabled: false })] });
  assert.equal(me.setEssence(kept.root, 'i1', ['wpn_bow_1']).discardOthers, true);
  assert.deepEqual(kept.config().instances[0].tasks[0].optionValues.Other, on);
  assert.equal(kept.config().instances[0].tasks[0].enabled, true);
  const switched = fixture({ tasks: [essenceTask({ AutoEssenceDiscardOthers: on })] });
  assert.equal(me.setEssence(switched.root, 'i1', ['wpn_bow_1']).discardOthers, false);
});

test('加減武器：以設定檔為準，不會把關掉的每日刷取又打開', () => {
  const swords = { type: 'checkbox', caseNames: ['wpn_sword_1', 'wpn_sword_2'] };
  const off = { type: 'switch', value: false };
  const fx = fixture({ tasks: [essenceTask({ AutoEssenceMenu: target, Swords: swords, BowSwitch: off }, { enabled: true, enabledByController: { Win32: false } })] });
  assert.equal(me.readEssence(fx.root, 'i1').enabled, false); // 以目前控制器的勾選為準
  const less = me.changeEssence(fx.root, 'i1', { remove: ['wpn_sword_1'] });
  assert.deepEqual([less.enabled, less.selected], [false, ['wpn_sword_2']]);
  const more = me.changeEssence(fx.root, 'i1', { add: ['wpn_bow_1', 'wpn_sword_2'] });
  assert.deepEqual([more.enabled, more.selected], [false, ['wpn_sword_2', 'wpn_bow_1']]);
  const text = fx.text();
  me.changeEssence(fx.root, 'i1', { remove: ['wpn_sword_1'] });
  assert.equal(fx.text(), text);
  assert.deepEqual(me.changeEssence(fx.root, 'i1', { remove: ['wpn_sword_2', 'wpn_bow_1'] }).selected, []);
  assert.equal(me.changeEssence(fx.root, 'i1', { add: ['wpn_bow_1'] }).enabled, true); // 第一把才順便勾選
  // 隨機刷：畫面是舊的、按了移除，不能把它取消勾選
  const random = fixture({ tasks: [essenceTask({})] });
  const before = random.text();
  me.changeEssence(random.root, 'i1', { remove: ['wpn_bow_1'] });
  assert.equal(random.text(), before);
});

test('好幾個基質任務：一直管指定武器的那一個', () => {
  const list = [essenceTask({}, { id: 'r', enabled: false }), essenceTask({ AutoEssenceMenu: target }, { id: 't' })];
  const fx = fixture({ tasks: list });
  assert.equal(me.readEssence(fx.root, 'i1').taskId, 't');
  const off = me.setEssenceEnabled(fx.root, 'i1', false);
  assert.deepEqual([off.taskId, off.enabled, off.selected.length], ['t', false, 2]);
  me.changeEssence(fx.root, 'i1', { add: ['wpn_sword_2'] });
  assert.deepEqual(fx.config().instances[0].tasks[0], list[0]);
});

test('切到指定武器：沿用單倍 / 雙倍；沒設過棄置就關掉', () => {
  const one = { type: 'select', caseName: 'One' };
  const claim = 'AutoEssenceObtainModeClaimOnlyForcedFilter';
  const fx = fixture({ tasks: [essenceTask({ AutoEssenceObtainMode: one })] });
  me.changeEssence(fx.root, 'i1', { add: ['wpn_bow_1'] });
  assert.deepEqual(fx.config().instances[0].tasks[0].optionValues[claim], one);
  const by = fixture({ tasks: [essenceTask({ AutoEssenceMenu: target })] });
  assert.equal(me.readEssence(by.root, 'i1').discardOthers, true);
  const out = me.changeEssence(by.root, 'i1', { add: ['wpn_sword_2'] });
  assert.equal(out.discardOthers, false);
  assert.equal(by.config().instances[0].tasks[0].optionValues[claim], undefined);
});

test('設定：新任務排在領日常獎勵之前', () => {
  const fx = fixture({ tasks: [{ id: 't1', taskName: 'Stamina', enabled: true, optionValues: {} }, { id: 't2', taskName: 'DailyRewards', enabled: true, optionValues: {} }, { id: 't3', taskName: 'Stamina', enabled: false, optionValues: {} }] });
  me.setEssence(fx.root, 'i1', ['wpn_sword_1']);
  assert.deepEqual(fx.config().instances[0].tasks.map((t) => t.taskName), ['Stamina', 'AutoEssence', 'DailyRewards', 'Stamina']);
});

test('設定：不認得的武器拒絕；空清單清掉目標並取消勾選', () => {
  const fx = fixture({ tasks: [essenceTask({ AutoEssenceMenu: target, Swords: { type: 'checkbox', caseNames: ['wpn_sword_2'] } })] });
  const before = fx.text();
  assert.throws(() => me.setEssence(fx.root, 'i1', ['wpn_sword_1', 'wpn_nope']), /wpn_nope/);
  assert.equal(fx.text(), before);
  const off = me.setEssence(fx.root, 'i1', []);
  assert.deepEqual([off.enabled, off.mode, off.selected], [false, 'Target', []]);
  const kept = fx.config().instances[0].tasks[0].optionValues;
  for (const [k, v] of Object.entries(JSON.parse(before).instances[0].tasks[0].optionValues)) if (k !== 'Swords') assert.deepEqual(kept[k], v);
  assert.throws(() => me.setEssenceEnabled(fx.root, 'i1', true), /先挑/);
  // 不是指定武器的刷法：只取消勾選，也可以直接勾回來
  const random = fixture({ tasks: [essenceTask({ AutoEssenceMenu: { type: 'select', caseName: 'Random' } })] });
  const values = random.config().instances[0].tasks[0].optionValues;
  assert.equal(me.setEssence(random.root, 'i1', []).enabled, false);
  assert.deepEqual(random.config().instances[0].tasks[0].optionValues, values);
  assert.equal(me.setEssenceEnabled(random.root, 'i1', true).enabled, true);
  const empty = fixture();
  const raw = empty.text();
  assert.equal(me.setEssence(empty.root, 'i1', []).taskId, null);
  assert.equal(empty.text(), raw);
  assert.throws(() => me.setEssenceEnabled(empty.root, 'i1', true), /先挑/);
});

test('IPC：沒有 MaaEnd 回 found false；MaaEnd 開著時不寫；essence:get', async (t) => {
  const run = (settings) => {
    const app = fakeApp(settings, { userDataDir: () => tmp('ud') });
    const api = meMain.register(app.ipcMain, app.ctx);
    t.after(() => api.stop());
    return app;
  };
  state.running = [];
  const none = run({ meRoot: path.join(os.tmpdir(), 'modhub-nope') });
  assert.deepEqual(await none.call('me:essence'), { found: false, instance: '' });
  await assert.rejects(none.call('me:changeEssence', { add: ['wpn_bow_1'] }), /找不到 MaaEnd/);

  const fx = fixture();
  for (const [f, d] of Object.entries(RAW)) fx.w(`data/EssenceFilter/${f}`, d);
  const h = run({ meRoot: fx.root });
  assert.equal((await h.call('essence:get')).source, 'maaend');
  state.running = ['MaaEnd.exe'];
  const before = fx.text();
  assert.equal((await h.call('me:essence')).running, true);
  await assert.rejects(h.call('me:changeEssence', { add: ['wpn_bow_1'] }), /MaaEnd 正在執行/);
  await assert.rejects(h.call('me:essenceEnabled', false), /MaaEnd 正在執行/);
  assert.equal(fx.text(), before);
  state.running = [];
  const set = await h.call('me:changeEssence', { add: ['wpn_bow_1'] });
  assert.deepEqual([set.found, set.instance, set.running, set.selected], [true, '日常', false, ['wpn_bow_1']]);
  assert.equal((await h.call('me:essenceEnabled', false)).enabled, false);
});

test('基質優先：把 AutoEssence 移到排在前面的理智任務之前', async (t) => {
  const fx = fixture({
    tasks: [
      { id: 's1', taskName: 'Stamina', enabled: false, optionValues: {} },
      { id: 's2', taskName: 'Stamina', enabled: true, optionValues: {} },
      { id: 'r1', taskName: 'DailyRewards', enabled: true, optionValues: {} },
      essenceTask({ AutoEssenceMenu: target, Swords: { type: 'checkbox', caseNames: ['wpn_sword_1'] } }),
    ],
  });
  assert.deepEqual(me.readEssence(fx.root, 'i1').before, ['刷體力']);
  const after = me.prioritizeEssence(fx.root, 'i1');
  assert.deepEqual(after.before, []);
  assert.deepEqual(fx.config().instances[0].tasks.map((x) => x.id), ['s1', 'e1', 's2', 'r1']);

  const app = fakeApp({ meRoot: fx.root }, { userDataDir: () => tmp('ud') });
  const api = meMain.register(app.ipcMain, app.ctx);
  t.after(() => api.stop());
  state.running = ['MaaEnd.exe'];
  await assert.rejects(app.call('me:essencePrioritize'), /MaaEnd 正在執行/);
  state.running = [];
  const res = await app.call('me:essencePrioritize');
  assert.deepEqual(res.before, []);
});

test('「帶到自動每日」復原：原本隨機刷的換回隨機刷並保持勾選；之後又改過就不整個蓋回去', async (t) => {
  const fx = fixture({ tasks: [essenceTask({ AutoEssenceMenu: { type: 'select', caseName: 'Random' } }, { note: 'x' })] });
  const app = fakeApp({ meRoot: fx.root, meInstance: fx.config().instances[0].name });
  app.ctx.userDataDir ||= () => tmp('ud');
  const api = meMain.register(app.ipcMain, app.ctx);
  t.after(() => api.stop());
  state.running = [];
  const before = fx.config().instances[0].tasks;
  await app.call('me:changeEssence', { add: ['wpn_sword_1'] });
  assert.equal(me.readEssence(fx.root, 'i1').mode, 'Target');
  assert.equal((await app.call('me:undoEssence', ['wpn_sword_1'])).undone, true);
  assert.deepEqual(fx.config().instances[0].tasks, before);
  await app.call('me:changeEssence', { add: ['wpn_sword_1'] });
  await app.call('me:changeEssence', { add: ['wpn_bow_1'] });
  assert.equal((await app.call('me:undoEssence', ['wpn_sword_1'])).undone, false);
  assert.equal(me.readEssence(fx.root, 'i1').mode, 'Target');
});
