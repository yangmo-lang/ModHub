// 終末地官方養成計算機：倉庫、進度、預覽幹員。資料都是自己編的
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const efcalc = require('../electron/planner/efcalc.cjs');
const { efSync, talentNodes, skillLevels } = require('../electron/planner/efsync.cjs');
const planner = require('../electron/planner/index.cjs');
const calc = require('../electron/planner/calc.cjs');

const levels = [{ level: 1, exp: 10, pool: 'efExp1', gold: 0 }];
const DATA = () => ({
  version: '1', builtAt: 1,
  pools: { efExp1: { label: '作戰紀錄', items: [{ id: 'card', exp: 100 }], currencyId: null } },
  items: { item_gold: { name: '折金票', rarity: 4 }, prism: { name: '協議稜柱', rarity: 3 }, plant: { name: '血菌', rarity: 5 }, card: { name: '高級作戰紀錄', rarity: 3 }, crown: { name: '官方清單沒有的', rarity: 5 } },
  characters: [{
    game: 'EFMI', kind: 'character', id: 'chr_0001_a', name: '陳千語', en: 'Chen', rarity: 5, currencyId: 'item_gold', maxLevel: 90, levels,
    stages: [{ stage: 1, level: 20, materials: [{ id: 'prism', count: 1 }] }],
    skills: [{ id: 'a_Combo', typeName: '連攜技', minLevel: 1, maxLevel: 12, costs: {} }, { id: 'a_Normal', typeName: '戰技', minLevel: 1, maxLevel: 12, costs: {} }],
    nodes: [['a_1', '屬性節點'], ['a_passive_skill_0_1', '天賦'], ['a_passive_skill_0_2', '天賦'], ['a_passive_skill_1_1', '天賦'], ['equipBreakT2', '裝備突破']].map(([id, group]) => ({ id, group, name: id, stage: 0, materials: [{ id: 'prism', count: 1 }] })),
  }],
  weapons: [{ game: 'EFMI', kind: 'weapon', id: 'wpn_1', name: '甲劍', en: '', rarity: 6, currencyId: 'item_gold', maxLevel: 90, levels, stages: [{ stage: 1, level: 20, materials: [{ id: 'prism', count: 1 }] }, { stage: 2, level: 40, materials: [{ id: 'prism', count: 2 }] }], skills: [], nodes: [] }],
});
const MATERIALS = {
  materials: { h1: { id: 'h1', name: '协议棱柱' }, plant: { id: 'plant', name: '血菌' }, g: { id: 'g', name: '折金票' }, box: { id: 'box', name: '高階培養自選箱' }, neo: { id: 'neo', name: '新材料', iconUrl: 'https://x/neo.png', rarity: { key: 'rarity_5' } } },
  charExpMaterials: { cc: { id: 'cc', name: '高级作战记录', exp: '100' } }, weaponExpMaterials: {},
  materialSpecials: [{ id: 'g', type: 'GOLD', materialIds: [] }, { id: 'box', type: 'SELFSELECT_SKILLS_1', materialIds: ['neo'] }],
};
const cost = (...a) => a.map(([resourceId, count]) => ({ resourceId, count: String(count) }));
const PREVIEW = {
  char: [{ id: 'new1', name: '華法琳', avatarSqUrl: 'https://x/w.png', rarity: { key: 'rarity_6' }, skills: [{ id: 's1', name: '血療', type: { value: '戰技' } }] }, { id: 'dup', name: '陳千語' }, { id: 'norule', name: '沒規則' }],
  weapon: [{ id: 'wnew', name: '新劍', iconUrl: 'https://x/s.png', rarity: { key: 'rarity_6' } }],
};
const RULES = {
  chars: [{ id: 'new1', breakthroughs: [{ nodeId: 'charBreak40', startLevel: 40, maxLevel: 60, gold: 500, materials: cost(['h1', 25]) }, { nodeId: 'charBreak20', startLevel: 20, maxLevel: 40, gold: 100, materials: cost(['h1', 8], ['neo', 2]) }], skills: [{ skillId: 's1', levels: [{ targetLevel: 2, gold: 10, materials: cost(['h1', 3]) }] }], talents: [{ talentId: 't1', activateRule: { gold: 5, materials: cost(['plant', 1]) } }] }],
  weapons: [{ id: 'wnew', breakthroughs: [{ levelStage: '1', gold: 7, materials: cost(['h1', 5]) }] }],
};
const USER = {
  userChars: { chr_0001_a: { charId: 'chr_0001_a', owned: true, level: '45', evolvePhase: 1, userSkills: { x1: { level: '7' }, x2: { level: '3' } }, talent: { attrNodes: ['a_1'], latestPassiveSkillNodes: ['a_passive_skill_0_2'], latestSpaceshipSkillNodes: [] }, weapon: { weaponId: 'wpn_1', level: '20', breakthroughLevel: '1' } }, chr_no: { charId: 'chr_no', owned: false, level: '1' } },
  userWeapons: { wpn_1: { weaponId: 'wpn_1', level: '50', breakthroughLevel: '2' } },
  itemCount: { h1: '30', g: '1234', box: '6', other: 9, cc: '500' },
};

function fakeSession(over = {}) {
  const calls = [];
  const data = { 'calculate/material-list': MATERIALS, 'calculate/preview-data': PREVIEW, 'calculate/rules': RULES, 'calculate/user-game-data': { userGameData: USER }, 'search-chars': { chars: [] }, 'search-weapons': { weapons: [] }, ...over };
  return {
    calls,
    pickRole: () => ({ roleId: '1', serverId: '2' }),
    roleHeader: () => ({ 'sk-game-role': '3_1_2' }),
    signed: async (p, query, header) => {
      calls.push([p, query, header['sk-game-role']]);
      const v = data[p.replace('/web/v1/game/endfield/', '')];
      if (v instanceof Error) throw v;
      return v;
    },
  };
}

test('預覽幹員：花費對到養成資料的材料、金錢併入、階段照等級排；已有的和沒規則的不列', async () => {
  const s = fakeSession();
  const r = await efcalc.fetchPreview(efcalc.client(s), DATA());
  assert.deepEqual(r.characters.map((c) => c.name), ['華法琳']);
  const c = r.characters[0];
  assert.deepEqual([c.preview, c.icon, c.rarity, c.maxLevel], [true, 'https://x/w.png', 6, 90]);
  assert.deepEqual(c.stages, [
    { stage: 1, level: 20, materials: [{ id: 'prism', count: 8 }, { id: 'neo', count: 2 }, { id: 'item_gold', count: 100 }] },
    { stage: 2, level: 40, materials: [{ id: 'prism', count: 25 }, { id: 'item_gold', count: 500 }] }]);
  assert.deepEqual([c.skills[0].name, c.skills[0].typeName, c.skills[0].maxLevel, c.skills[0].costs[2]], ['血療', '戰技', 2, [{ id: 'prism', count: 3 }, { id: 'item_gold', count: 10 }]]);
  assert.equal(c.nodes.length, 1);
  assert.deepEqual(r.items, { neo: { name: '新材料', icon: 'https://x/neo.png', rarity: 5 } });
  assert.deepEqual(r.weapons.map((w) => [w.name, w.stages.length, w.stages[0].materials]), [['新劍', 1, [{ id: 'prism', count: 5 }, { id: 'item_gold', count: 7 }]]]);
  assert.equal(s.calls.at(-1)[1], 'weaponIds=wnew&charIds=new1&charIds=dup&charIds=norule');
  calc.defaultConfig(c, 'k'); // 養成計算吃得下
  const none = await efcalc.fetchPreview(efcalc.client(fakeSession({ 'calculate/preview-data': { char: [], weapon: [] } })), DATA());
  assert.deepEqual(none, { characters: [], weapons: [], items: {} });
});

test('同步：進度、天賦、沒裝備的武器、倉庫；沒有的材料是 0，自選箱另外說', async () => {
  const data = DATA();
  // 幹員 id 一樣、技能 id 不一樣：要多查技能類型，不能照順序猜
  const skills = { chars: [{ id: 'chr_0001_a', name: '陳千語', skills: [{ id: 'x1', type: { value: '戰技' } }, { id: 'x2', type: { value: '連攜技' } }] }] };
  const official = await efcalc.fetchUser(efcalc.client(fakeSession({ 'search-chars': skills })), data);
  assert.deepEqual(official.inventory, { item_gold: 1234, prism: 30, plant: 0, card: 500 });
  assert.equal(official.boxes, 6);
  assert.equal(official.chars.length, 1);
  const modelOf = async (e) => (e.kind === 'character' ? data.characters : data.weapons)[0];
  const entries = [calc.defaultConfig(data.characters[0], 'c'), calc.defaultConfig(data.weapons[0], 'w')];
  entries[0].cur.nodes = ['equipBreakT2', 'a_passive_skill_1_1'];
  const r = await efSync({ chars: official.chars, official, entries, modelOf });
  assert.deepEqual(r.results[0].cfg.cur.nodes.toSorted(), ['a_1', 'a_passive_skill_0_1', 'a_passive_skill_0_2', 'equipBreakT2']);
  assert.deepEqual(r.results[0].cfg.cur.skills, { a_Combo: 3, a_Normal: 7 });
  assert.equal(r.results[0].cfg.cur.level, 45);
  assert.equal(r.results[1].cfg.cur.level, 50); // 倉庫裡等級最高的那支，不是身上的 20
  assert.equal(r.inventoryError, '');
  assert.match(r.note, /自選箱 6 個/);
  // 折金票沒回傳：不能當成 0
  assert.equal('item_gold' in efcalc.inventoryOf({ h1: 1 }, MATERIALS, data.items), false);
  assert.deepEqual(efcalc.inventoryOf({}, MATERIALS, data.items), {});
});

test('有沒有、現在幾級：同一把取最高等級、同名的一起算；對不上太多就不判斷', async () => {
  const data = DATA();
  data.weapons.push({ ...data.weapons[0], id: 'wpn_1_ink' }, { ...data.weapons[0], id: 'wpn_2', name: '乙劍' });
  const user = { ...USER, userWeapons: { a: { weaponId: 'wpn_1', level: '50', breakthroughLevel: '2' }, b: { weaponId: 'wpn_1', level: '10', breakthroughLevel: '0' } } };
  const u = await efcalc.fetchUser(efcalc.client(fakeSession({ 'calculate/user-game-data': { userGameData: user } })), data);
  const o = efcalc.ownedOf(u, data);
  assert.deepEqual(o, { characters: { chr_0001_a: { level: 45, stage: 1 } }, weapons: { wpn_1: { level: 50, stage: 2 }, wpn_1_ink: { level: 50, stage: 2 } } });
  const lost = { chars: [], weapons: ['x', 'y', 'z'].map((id) => ({ weaponData: { id, name: '' }, level: 1 })) };
  assert.deepEqual(efcalc.ownedOf(lost, data), { characters: null, weapons: null });
});

test('官方 id 和資料表不同：用名字對；技能用類型對；天賦對不上就不動', async () => {
  const data = DATA();
  const user = { ...USER, userChars: { zz: { ...USER.userChars.chr_0001_a, charId: 'zz' } }, userWeapons: {} };
  const s = fakeSession({ 'calculate/user-game-data': { userGameData: user }, 'search-chars': { chars: [{ id: 'zz', name: '陈千语', skills: [{ id: 'x1', type: { value: '战技' } }, { id: 'x2', type: { value: '连携技' } }] }] } });
  const u = await efcalc.fetchUser(efcalc.client(s), data);
  assert.equal(u.chars[0].charData.name, '陳千語');
  const m = data.characters[0];
  assert.deepEqual(skillLevels(m, u.chars[0].userSkills, u.chars[0].charData.skills), { a_Combo: 3, a_Normal: 7 });
  // 每一組各自看：屬性節點對得上、天賦對不上時，天賦保留自己勾的
  assert.deepEqual(talentNodes(m, { attrNodes: ['別的'] }, ['a_1']), ['a_1']);
  assert.deepEqual(talentNodes(m, { attrNodes: ['a_1'], latestPassiveSkillNodes: ['別的_1'] }, ['a_passive_skill_1_1']), ['a_1', 'a_passive_skill_1_1']);
  assert.equal(talentNodes(m, null, ['a_1']), null);
  assert.deepEqual(talentNodes(m, { attrNodes: [] }, ['a_1']), []);
});

function app(session) {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-efcalc-'));
  fs.mkdirSync(path.join(ud, 'planner'), { recursive: true });
  fs.writeFileSync(path.join(ud, 'planner', 'endfield-1.json'), JSON.stringify(DATA()));
  fs.writeFileSync(path.join(ud, 'planner', 'endfield-icons.json'), '{}');
  const h = {};
  planner.register({ handle: (c, f) => { h[c] = f; } }, { userData: () => ud, getCodex: async () => null, loadWiki: async () => ({ catalogs: [] }), emit: () => {}, openEndfield: async () => session && { session, uid: '' } });
  return { ud, call: (c, ...a) => h[c](null, ...a) };
}
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = async () => { throw new Error('offline'); }; });
test.after(() => { globalThis.fetch = realFetch; });

test('清單：登入後多出預覽幹員、可以算花費；實裝後同名的改用資料表；沒登入照舊', async () => {
  const s = fakeSession();
  const a = app(s);
  const list = await a.call('planner:entities', 'EFMI');
  assert.deepEqual(list.filter((e) => e.preview).map((e) => e.name), ['華法琳', '新劍']);
  // 資料表的帶著有沒有和等級；預覽的不標
  assert.deepEqual(list.map((e) => [e.name, e.owned, e.now?.level]), [['華法琳', undefined, undefined], ['新劍', undefined, undefined], ['陳千語', true, 45], ['甲劍', true, 50]]);
  const n = s.calls.length;
  await a.call('planner:entities', 'EFMI');
  assert.equal(s.calls.length, n); // 12 小時內不重問
  const cfg = await a.call('planner:default', 'EFMI', 'character', 'new1');
  const r = await a.call('planner:calc', 'EFMI', { entries: [cfg], inventory: {} });
  assert.deepEqual(r.failed, []);
  assert.equal(r.materials.find((m) => m.id === 'neo').name, '新材料');

  const later = DATA();
  later.weapons.push({ ...later.weapons[0], id: 'wpn_1_ink' });
  later.characters.push({ ...later.characters[0], id: 'chr_0099_w', name: '華法琳' });
  fs.writeFileSync(path.join(a.ud, 'planner', 'endfield-1.json'), JSON.stringify(later));
  const b = {};
  planner.register({ handle: (c, f) => { b[c] = f; } }, { userData: () => a.ud, getCodex: async () => null, loadWiki: async () => ({ catalogs: [] }), emit: () => {}, openEndfield: async () => ({ session: fakeSession({ 'calculate/preview-data': { char: [], weapon: [] } }), uid: '' }) });
  // 官方把預覽拿掉、快取也重抓了：舊目標還是接得到正式資料
  const pf = path.join(a.ud, 'planner', 'preview-endfield.json');
  fs.writeFileSync(pf, JSON.stringify({ ...JSON.parse(fs.readFileSync(pf, 'utf8')), at: 0 }));
  const names = (await b['planner:entities'](null, 'EFMI')).map((e) => e.name);
  assert.deepEqual(['華法琳', '甲劍'].map((n2) => names.filter((x) => x === n2).length), [1, 1]);
  assert.equal((await b['planner:model'](null, 'EFMI', 'character', 'new1')).id, 'chr_0099_w');

  assert.equal((await app(null).call('planner:entities', 'EFMI')).some((e) => e.preview), false);
});

test('打開養成頁時清單和兩個模型同時要：都等同一次下載，不能有的先說找不到', async () => {
  const s = fakeSession();
  const a = app(s);
  const [, m1, w1] = await Promise.all([a.call('planner:entities', 'EFMI'), a.call('planner:model', 'EFMI', 'character', 'new1'), a.call('planner:model', 'EFMI', 'character', 'new1')]);
  assert.deepEqual([m1.name, w1.name], ['華法琳', '華法琳']);
  assert.equal(s.calls.filter((c) => JSON.stringify(c).includes('preview-data')).length, 1);
});

test('養成清單已經有預覽幹員、預覽資料卻不見了（清過快取、換電腦）：先抓再說找不到', async () => {
  const a = app(fakeSession());
  assert.equal((await a.call('planner:model', 'EFMI', 'character', 'new1')).name, '華法琳');
  await assert.rejects(a.call('planner:model', 'EFMI', 'character', 'nope'), /找不到這個養成目標/);
});

test('同步的 IPC：帶回倉庫；官方計算機讀不到就用名片', async () => {
  const a = app(fakeSession());
  const cfg = await a.call('planner:default', 'EFMI', 'character', 'chr_0001_a');
  const r = await a.call('planner:hoyoSync', 'EFMI', { entries: [cfg] });
  assert.equal(r.inventory.prism, 30);
  const s = fakeSession({ 'calculate/user-game-data': new Error('SKPORT 10000'), 'calculate/preview-data': new Error('x') });
  const signed = s.signed;
  s.signed = async (p, ...x) => (p.includes('card/detail') ? { detail: { chars: [{ level: 33, evolvePhase: 1, charData: { id: 'q', name: '陳千語' } }] } } : signed(p, ...x));
  s.roles = [{ roleId: '1', name: '', server: '' }];
  const b = app(s);
  const w = console.warn; console.warn = () => {};
  const f = await b.call('planner:hoyoSync', 'EFMI', { entries: [cfg] }).finally(() => { console.warn = w; });
  assert.equal(f.results[0].cfg.cur.level, 33);
  assert.deepEqual(f.inventory, {});
  assert.match(f.inventoryError, /自己填/);
});
