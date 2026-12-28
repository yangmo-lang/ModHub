const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { take } = require('../electron/showcase.cjs');
const { createTables, GAMES, VERSION } = require('../electron/showcase-tables.cjs');
const { createShowcase } = require('../electron/showcase-main.cjs');

// 全部是編出來的小資料（不放任何真實玩家的名稱、UID、簽名）
const loc = (o) => ({ 'zh-tw': o, 'zh-cn': o, en: o });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-'));

const GI_TABLES = {
  avatars: { 10000022: { Element: 'Wind', QualityType: 'QUALITY_ORANGE', NameTextMapHash: 1, SideIconName: '/ui/UI_AvatarIcon_Side_Test.png' } },
  affixes: { 11: 20, 12: 6 },
  sets: { 15000: { Name: '2' } },
  locs: loc({ 1: '測試角色', 2: '測試套', 3: '測試弓', FIGHT_PROP_HP: '生命值', FIGHT_PROP_CRITICAL: '暴擊率', FIGHT_PROP_ATTACK_PERCENT: '攻擊力' }),
};
const artifact = (equipType) => ({
  reliquary: { level: 21, appendPropIdList: [11, 11, 12] },
  flat: {
    itemType: 'ITEM_RELIQUARY', equipType, setId: 15000, rankLevel: 5, icon: 'UI_RelicIcon_15000_1',
    reliquaryMainstat: { mainPropId: 'FIGHT_PROP_HP', statValue: 4780 },
    reliquarySubstats: [{ appendPropId: 'FIGHT_PROP_CRITICAL', statValue: 7 }, { appendPropId: 'FIGHT_PROP_ATTACK_PERCENT', statValue: 5.83 }, { appendPropId: 'FIGHT_PROP_UNKNOWN', statValue: 1 }],
  },
});
const GI_JSON = {
  playerInfo: { nickname: '旅人甲', level: 60 }, region: 'TW', ttl: 120,
  avatarInfoList: [{
    avatarId: 10000022, propMap: { 4001: { val: '90' } }, talentIdList: [1, 2],
    equipList: [
      artifact('EQUIP_DRESS'), artifact('EQUIP_BRACER'),
      { itemId: 15503, weapon: { level: 90, affixMap: { 1: 0 } }, flat: { itemType: 'ITEM_WEAPON', rankLevel: 5, nameTextMapHash: '3', icon: 'UI_EquipIcon_Test' } },
    ],
  }],
};

test('原神：詞條、次數、百分比、套裝、角標、欄位順序', () => {
  const r = take.GIMI(GI_JSON, GI_TABLES, {});
  assert.strictEqual(r.name, '旅人甲');
  const [c] = r.characters;
  assert.deepStrictEqual([c.id, c.name, c.level, c.rarity, c.element], ['10000022', '測試角色', 90, 5, '風']);
  assert.strictEqual(c.badge, '2+1'); // 溫迪的專武精煉 1
  assert.deepStrictEqual([c.weapon.refine, c.weapon.refineNum, c.weapon.name], ['精煉 1', 1, '測試弓']);
  assert.deepStrictEqual(c.sets.map((s) => [s.name, s.n]), [['測試套', 2]]);
  assert.deepStrictEqual(c.relics.map((x) => x.slot), ['生之花', '理之冠']);
  assert.strictEqual(c.relics[0].level, 20);
  assert.deepStrictEqual(c.relics[0].main, { label: '生命值', value: '4780' });
  assert.deepStrictEqual(c.relics[0].subs, [{ label: '暴擊率', value: '7.0%', rolls: 2 }, { label: '攻擊力', value: '5.8%', rolls: 1 }]);
});

test('原神：不給個人資料時不顯示假名字', () => {
  const r = take.GIMI({ profileUnavailable: true, playerInfo: { nickname: '???', level: 1 } }, GI_TABLES, {});
  assert.deepStrictEqual([r.name, r.level, r.characters], ['', 0, []]);
});

test('星鐵：無條件捨去、速度一位小數、次數、套裝', () => {
  const tables = {
    avatars: { 1001: { AvatarName: { Hash: 'n' }, Rarity: 5, Element: 'Thunder' } },
    weapons: { 23000: { EquipmentName: { Hash: 'w' }, Rarity: 5, ImagePath: '/ui/x.png' } },
    relics: { 61001: { Rarity: 5, SetID: 101 }, 61002: { Rarity: 5, SetID: 101 } },
    locs: loc({ n: '星角', w: '光錐甲', s: '套甲', HPDelta: '生命值', SpeedDelta: '速度', CriticalChance: '暴擊率' }),
  };
  const piece = (tid, type) => ({
    tid, type, level: 15, subAffixList: [{ cnt: 3 }, { cnt: 2 }],
    _flat: { setID: 101, setName: 's', props: [{ type: 'HPDelta', value: 705.5999 }, { type: 'SpeedDelta', value: 2.3000000001 }, { type: 'CriticalChance', value: 0.29159999999999997 }] },
  });
  const r = take.SRMI({ detailInfo: { nickname: '甲', level: 70, avatarDetailList: [{ avatarId: 1001, level: 80, rank: 1, equipment: { tid: 23000, level: 80, rank: 5 }, relicList: [piece(61002, 2), piece(61001, 1)] }] } }, tables, { hsrSig: { 1001: '23000' } });
  const [c] = r.characters;
  assert.strictEqual(c.badge, '1+5');
  assert.strictEqual(c.element, '雷');
  assert.strictEqual(c.weapon.refine, '疊影 5');
  assert.deepStrictEqual(c.relics.map((x) => x.slot), ['頭部', '手部']);
  assert.strictEqual(c.relics[0].main.value, '705');
  assert.deepStrictEqual(c.relics[0].subs, [{ label: '速度', value: '2.3', rolls: 3 }, { label: '暴擊率', value: '29.1%', rolls: 2 }]);
  assert.match(c.relics[0].icon, /relicfigures\/IconRelic_101_1\.webp$/);
  assert.deepStrictEqual(c.sets.map((s) => s.n), [2]);
});

test('絕區零：主屬性成長、副屬性次數、拿掉「百分比」', () => {
  const tables = {
    avatars: { 1191: { Name: 'a', Rarity: 4, ElementTypes: ['FireFrost', 'Ice'] } },
    weapons: { 14119: { ItemName: 'w', Rarity: 4 } },
    items: { 31041: { Rarity: 4, SuitId: 31000 }, 31031: { Rarity: 3, SuitId: 31000 } },
    suits: { 31000: { Name: 's', Icon: '/ui/zzz/SuitTest.png' } },
    property: { 1: { Name: 'Hp', Format: '{0:0}' }, 2: { Name: 'Atk_Ratio', Format: '{0:0.#%}' } },
    locs: loc({ a: '代理人', w: '音擎', s: '驅動套', Hp: '生命值', Atk_Ratio: '攻擊力百分比' }),
  };
  const disc = (Slot, Id) => ({ Slot, Equipment: { Id, Level: 15, MainPropertyList: [{ PropertyId: 1, PropertyValue: 550 }], RandomPropertyList: [{ PropertyId: 2, PropertyValue: 300, PropertyLevel: 3 }] } });
  const json = { PlayerInfo: { ShowcaseDetail: { AvatarList: [{ Id: 1191, Level: 60, TalentLevel: 0, Weapon: { Id: 14119, Level: 60, UpgradeLevel: 1 }, EquippedList: [disc(2, 31031), disc(1, 31041)] }] } } };
  const [c] = take.ZZMI(json, tables, {}).characters;
  assert.deepStrictEqual([c.rarity, c.element, c.badge, c.weapon.rarity], ['S', '冰', '0+1', 'S']);
  assert.deepStrictEqual(c.relics.map((x) => [x.slot, x.rarity, x.main.value]), [['1 號位', 'S', '2200'], ['2 號位', 'A', '2612']]);
  assert.deepStrictEqual(c.relics[0].subs, [{ label: '攻擊力', value: '9.0%', rolls: 3 }]);
  assert.deepStrictEqual(c.sets.map((s) => [s.name, s.n]), [['驅動套', 2]]);
});

test('終末地：強化值、合併傷害減免、三件套、角標', () => {
  const up = (AttrType, Values, Formula = 'BaseAddition') => ({ AttrType, Formula, Values });
  const scalars = [4, 5, 6, 7, 48, 60].map((t) => up(t, [0.9, 0.9, 0.9, 0.9], 'BaseFinalMultiplier'));
  const tables = {
    avatars: { 1: { NameHash: 'n', Rarity: 6, Element: 'Pulse' } },
    weapons: { 2: { NameHash: 'w', Rarity: 6, Icon: '/ui/ef/wpn_sword_0001.png' } },
    equips: {
      10: { Rarity: 5, SuitId: 'suit_a', Icon: '/ui/a.png', AttrModifiers: [up(3, [36, 36, 36, 36]), up(10000, [55, 60, 66, 71]), up(9, [0.1, 0.11, 0.12, 0.13]), ...scalars] },
      11: { Rarity: 5, SuitId: 'suit_generaltype', AttrModifiers: [up(3, [8.4, 8.4, 8.4, 8.4]), up(51, [0.2, 0.22, 0.24, 0.26]), up(54, [0.2, 0.22, 0.24, 0.26]), up(9, [0.05, 0.06, 0.07, 0.08]), up(999, [1, 1, 1, 1])] },
    },
    suits: { suit_a: { NameHash: 's' } },
    locs: loc({ n: '莊方宜', w: '孤舟', s: '套', Def: '防禦力', CriticalRate: '暴擊率', FireDamageIncrease: '灼熱傷害加成', NaturalDamageIncrease: '自然傷害加成' }),
  };
  const wear = (key, templateid, enhance = []) => ({ key, value: { templateid, enhance } });
  const json = {
    playerInfo: {
      businessCard: { name: '甲', adventureLevel: 60 },
      charData: [{ templateId: 1, level: 90, potentialLevel: 5, weapon: { templateId: 2, weaponLv: 90, refineLv: 5 }, equip: [wear(2, 10), wear(0, 10, [{ key: 1, value: 3 }]), wear(3, 10), wear(1, 11, [{ key: 1, value: 3 }, { key: 2, value: 1 }])] }],
    },
  };
  const [c] = take.EFMI(json, tables, {}).characters;
  assert.strictEqual(c.badge, '5+6');
  assert.deepStrictEqual([c.weapon.refine, c.weapon.refineNum, c.element], ['潛能 5', 5, '電磁']);
  assert.match(c.weapon.icon, /\/ui\/ef\/itemicon\/wpn_sword_0001\.png$/);
  assert.deepStrictEqual(c.relics.map((x) => x.slot), ['護甲', '護手', '配件', '配件']);
  const [armor, glove] = c.relics;
  assert.deepStrictEqual(glove.main, { label: '防禦力', value: '36' });
  assert.deepStrictEqual(glove.subs, [{ label: '主能力', value: '71' }, { label: '暴擊率', value: '10.0%' }, { label: '全傷害減免', value: '10.0%' }]);
  // 兩種屬性是同一條詞條：強化一起算，後面詞條的編號也照詞條數；不能說成「法術傷害加成」；不認得的屬性略過
  assert.deepStrictEqual(armor.subs, [{ label: '灼熱、自然傷害加成', value: '26.0%' }, { label: '暴擊率', value: '6.0%' }]);
  assert.strictEqual(armor.setName, '');
  assert.deepStrictEqual(c.sets.map((s) => [s.name, s.n]), [['套', 3]]);
});

test('空的展示櫃、缺欄位、不認得的 id 都不會丟錯', () => {
  for (const [game, f] of Object.entries(take)) {
    for (const json of [{}, null, { avatarInfoList: null, detailInfo: {}, PlayerInfo: {}, playerInfo: {} }]) {
      assert.deepStrictEqual(f(json, {}, {}).characters, [], game);
    }
  }
  const gi = take.GIMI({ avatarInfoList: [{ avatarId: 999, equipList: [artifact('?'), { itemId: 1, flat: { itemType: 'ITEM_WEAPON' } }] }] }, {}, {});
  assert.strictEqual(gi.characters[0].name, '999');
  assert.ok(gi.missing.includes('avatars:999'));
  const sr = take.SRMI({ detailInfo: { avatarDetailList: [{ avatarId: 9, equipment: { tid: 8 }, relicList: [{ tid: 7 }] }] } }, {}, {});
  assert.strictEqual(sr.characters[0].weapon.name, '8');
  const zz = take.ZZMI({ PlayerInfo: { ShowcaseDetail: { AvatarList: [{ Id: 9, EquippedList: [{ Slot: 1, Equipment: { Id: 1 } }] }] } } }, {}, {});
  assert.strictEqual(zz.characters[0].relics[0].main, null);
  const ef = take.EFMI({ playerInfo: { charData: [{ templateId: 9, weapon: { templateId: 1 }, equip: [{ key: 0, value: { templateid: 1 } }] }] } }, {}, {});
  assert.strictEqual(ef.characters[0].name, '9');
});

const giFiles = (url) => {
  const name = /(\w+)\.json$/.exec(url)[1];
  return Promise.resolve({ avatars: GI_TABLES.avatars, affixes: { 11: { PropType: 20 } }, relics: { Sets: GI_TABLES.sets }, locs: GI_TABLES.locs }[name]);
};

test('對照表：七天內用本機的、過期重抓、缺 id 一小時一次、抓不到用舊的', async () => {
  const dir = tmp();
  let t = 1e12;
  let calls = 0;
  let down = false;
  const make = () => createTables({ userData: () => dir, now: () => t, fetchJson: (u) => { calls++; return down ? Promise.reject(new Error('x')) : giFiles(u); } });
  const n = GAMES.GIMI.files.length;
  const tables = make();
  await tables.load('GIMI');
  assert.strictEqual(calls, n);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'showcase', 'gi.json'), 'utf8')).version, VERSION);
  await make().load('GIMI');
  await tables.load('GIMI', { missing: true }); // 剛抓的不用再抓
  assert.strictEqual(calls, n);
  t += 3600 * 1000;
  await tables.load('GIMI', { missing: true });
  assert.strictEqual(calls, 2 * n);
  t += 60 * 1000;
  await tables.load('GIMI', { missing: true });
  assert.strictEqual(calls, 2 * n);
  t += 8 * 24 * 3600 * 1000;
  down = true;
  assert.ok((await tables.load('GIMI')).avatars[10000022]);
  assert.strictEqual(calls, 3 * n);
  await tables.load('GIMI', { missing: true });
  assert.strictEqual(calls, 3 * n, '剛失敗過，一小時內直接用舊的');
  await assert.rejects(createTables({ userData: () => tmp(), fetchJson: () => Promise.reject(new Error('x')) }).load('GIMI'), /對照表失敗/);
});

const reply = (status, body) => async () => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
function service(fetchImpl, clock = { t: 1e12 }) {
  const dir = tmp();
  return { dir, clock, ...createShowcase({ userData: () => dir, fetchImpl, fetchJson: giFiles, now: () => clock.t, lang: () => 'zh-TW' }) };
}

test('ttl 內不重查、同時查詢共用、最近查過最多 6 筆', async () => {
  let n = 0;
  const s = service(async (url, init) => { n++; assert.match(init.headers['User-Agent'], /^ModHub/); return reply(200, GI_JSON)(); });
  const [a, b] = await Promise.all([s.query('GIMI', ' 100000001 '), s.query('GIMI', '100000001')]);
  assert.strictEqual(n, 1);
  assert.strictEqual(a, b);
  assert.strictEqual(a.uid, '100000001');
  assert.strictEqual(a.nextAt, s.clock.t + 120000);
  assert.ok(!('missing' in a));
  s.clock.t += 119000;
  await s.query('GIMI', '100000001');
  assert.strictEqual(n, 1);
  s.clock.t += 2000;
  await s.query('GIMI', '100000001');
  assert.strictEqual(n, 2);
  for (let i = 2; i <= 8; i++) { s.clock.t += 1; await s.query('GIMI', `10000000${i}`); }
  assert.deepStrictEqual(s.recent('GIMI').map((x) => x.uid), [8, 7, 6, 5, 4, 3].map((i) => `10000000${i}`));
  assert.deepStrictEqual(Object.keys(s.recent('GIMI')[0]), ['uid', 'name', 'fetchedAt', 'kept']);
  assert.deepStrictEqual(s.forget('GIMI', '100000008').map((x) => x.uid)[0], '100000007');
});

test('ttl 太短至少快取 60 秒；失敗時丟錯、舊結果留著', async () => {
  let status = 200;
  const s = service(async () => reply(status, status === 200 ? { ...GI_JSON, ttl: 5 } : {})());
  const a = await s.query('GIMI', '100000001');
  assert.strictEqual(a.nextAt, s.clock.t + 60000);
  s.clock.t += 61000;
  status = 503;
  await assert.rejects(s.query('GIMI', '100000001'), /暫時查不到/);
  assert.strictEqual(s.recent('GIMI').length, 1);
});

test('ttl 內只問一次 Enka：對照表抓不到、換語言、移除後再查都用同一份回應', async () => {
  let n = 0;
  let down = true;
  let lang = 'zh-TW';
  const clock = { t: 1e12 };
  const s = createShowcase({ userData: ((d) => () => d)(tmp()), fetchImpl: async () => { n++; return reply(200, GI_JSON)(); }, fetchJson: (u) => (down ? Promise.reject(new Error('x')) : giFiles(u)), now: () => clock.t, lang: () => lang });
  await assert.rejects(s.query('GIMI', '100000001'), /對照表失敗/);
  await assert.rejects(s.query('GIMI', '100000001'), /對照表失敗/);
  down = false;
  await s.query('GIMI', '100000001');
  lang = 'en';
  assert.strictEqual((await s.query('GIMI', '100000001')).lang, 'en');
  s.forget('GIMI', '100000001');
  await s.query('GIMI', '100000001');
  assert.strictEqual(n, 1);
  clock.t += 121000;
  await s.query('GIMI', '100000001');
  assert.strictEqual(n, 2);
});

test('查詢途中移除紀錄：查完不會又冒出來', async () => {
  let go;
  const s = service(() => new Promise((r) => { go = () => r(reply(200, GI_JSON)()); }));
  const p = s.query('GIMI', '100000001');
  s.forget('GIMI', '100000001');
  while (!go) await new Promise((r) => setImmediate(r));
  go();
  assert.strictEqual((await p).uid, '100000001');
  assert.deepStrictEqual(s.recent('GIMI'), []);
});

test('UID 格式、錯誤訊息', async () => {
  const s = service(reply(200, {}));
  for (const bad of ['', '12345', '1234567890123', '12a456']) await assert.rejects(s.query('GIMI', bad), /UID 是 6～12 位數字/);
  await assert.rejects(s.query('WWMI', '100000001'), /沒有展示櫃查詢/);
  const cases = [
    [400, { code: 'wrong_uid' }, /格式不對/], [404, { code: 'not_found' }, /查不到這個 UID/], [404, { code: 'profile_unavailable' }, /展示櫃並公開/],
    [424, { code: 'maintenance' }, /維護/], [429, 'slow down', /太頻繁/], [500, {}, /暫時查不到/], [503, '<html>', /暫時查不到/], [504, {}, /沒有回應/], [200, '<html>', /不是資料/],
  ];
  for (const [status, body, re] of cases) await assert.rejects(service(reply(status, body)).query('GIMI', '100000001'), re);
  await assert.rejects(service(async () => { throw new TypeError('fetch failed'); }).query('GIMI', '100000001'), /連不上 Enka/);
});

// ---- 保存的玩家 ----
const avatar = (avatarId) => ({ ...GI_JSON.avatarInfoList[0], avatarId });
const withChars = (...ids) => ({ ...GI_JSON, avatarInfoList: ids.map(avatar) });
const ids = (r) => r.characters.map((c) => c.id);
const UID = '100000001';
const stored = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).GIMI;
function keeper(extra = {}) {
  const dir = tmp();
  const clock = { t: 1e12 };
  const state = { json: withChars(1, 2), calls: 0 };
  const s = createShowcase({ userData: () => dir, fetchImpl: async () => { state.calls++; return reply(200, state.json)(); }, fetchJson: giFiles, now: () => clock.t, lang: () => 'zh-TW', ...extra });
  const next = () => { clock.t += 200000; };
  return { dir, clock, state, next, ...s };
}

test('保存：搬到另一個檔案、換下的角色留著原本的時間、同一位換新、移出後再查才只留現在的', async () => {
  const s = keeper();
  const first = await s.query('GIMI', UID);
  assert.deepStrictEqual([first.kept, ...first.characters.map((c) => c.seenAt)], [false, first.fetchedAt, first.fetchedAt]);
  assert.deepStrictEqual(s.keep('GIMI', UID, true).map((x) => [x.uid, x.kept]), [[UID, true]]);
  assert.deepStrictEqual([stored(s.dir, 'showcase.json'), stored(s.dir, 'showcase-saved.json').length], [[], 1]);
  s.next();
  s.state.json = withChars(3, 2);
  const second = await s.query('GIMI', UID);
  assert.deepStrictEqual([second.kept, ids(second)], [true, ['3', '2', '1']]);
  assert.deepStrictEqual(second.characters.map((c) => c.seenAt), [second.fetchedAt, second.fetchedAt, first.fetchedAt]);
  assert.deepStrictEqual(ids(await s.query('GIMI', UID)), ['3', '2', '1']); // ttl 內回存下來的
  assert.strictEqual(s.state.calls, 2);
  assert.deepStrictEqual(ids(s.saved('GIMI', UID)), ['3', '2', '1']);
  assert.strictEqual(s.saved('GIMI', '999999999'), null);
  assert.strictEqual(s.state.calls, 2, '讀存下來的不連網');
  assert.deepStrictEqual(s.keep('GIMI', UID, false).map((x) => x.kept), [false]);
  assert.deepStrictEqual(ids(s.saved('GIMI', UID)), ['3', '2', '1'], '按兩次星號不會掉資料');
  assert.deepStrictEqual(ids((s.keep('GIMI', UID, true), s.saved('GIMI', UID))), ['3', '2', '1']);
  s.keep('GIMI', UID, false);
  s.next();
  s.state.json = withChars(4);
  assert.deepStrictEqual(ids(await s.query('GIMI', UID)), ['4'], '沒保存的只留現在展示的');
});

test('保存：最多 30 位、120 位角色，保存的排前面，移除兩邊都清掉', async () => {
  const s = keeper();
  for (let i = 0; i < 30; i++) { s.next(); await s.query('GIMI', String(200000000 + i)); s.keep('GIMI', String(200000000 + i), true); }
  s.next();
  await s.query('GIMI', UID);
  assert.throws(() => s.keep('GIMI', UID, true), /最多保存 30 位/);
  assert.throws(() => s.keep('GIMI', '999999999', true), /重新查詢/);
  const list = s.recent('GIMI');
  assert.deepStrictEqual([list.length, list[0].kept, list[30].uid, list[30].kept], [31, true, UID, false]);
  s.state.json = withChars(...Array.from({ length: 130 }, (_, i) => 500 + i).slice(0, 119));
  s.next();
  assert.strictEqual((await s.query('GIMI', '200000000')).characters.length, 120);
  assert.strictEqual(s.forget('GIMI', '200000000').length, 30);
  assert.strictEqual(s.saved('GIMI', '200000000'), null);
});

test('自己的 UID 第一次查就保存；移出後不再自動放回去；滿了就照一般的存', async () => {
  const s = keeper({ ownUid: () => UID });
  assert.strictEqual((await s.query('GIMI', UID)).kept, true);
  assert.strictEqual((await s.query('GIMI', '100000002')).kept, false);
  s.keep('GIMI', UID, false);
  s.next();
  assert.strictEqual((await s.query('GIMI', UID)).kept, false);
  // 1.1.8 查過自己的（沒有 seenAt）：再查一次也會保存，而且只留一份
  const old = keeper({ ownUid: () => UID });
  fs.writeFileSync(path.join(old.dir, 'showcase.json'), JSON.stringify({ GIMI: [{ uid: UID, name: 'x', fetchedAt: 1, nextAt: 2, characters: [{ id: '1' }] }] }));
  assert.strictEqual((await old.query('GIMI', UID)).kept, true);
  assert.strictEqual(old.recent('GIMI').length, 1);
  const full = keeper({ ownUid: () => UID });
  fs.writeFileSync(path.join(full.dir, 'showcase-saved.json'), JSON.stringify({ GIMI: Array.from({ length: 30 }, (_, i) => ({ uid: String(300000000 + i), name: 'x', fetchedAt: i, characters: [] })) }));
  assert.strictEqual((await full.query('GIMI', UID)).kept, false);
  assert.strictEqual(full.recent('GIMI').length, 31);
  assert.strictEqual((await keeper({ ownUid: () => { throw new Error('x'); } }).query('GIMI', UID)).kept, false);
});

test('1.1.8 存的資料沒有 seenAt、kept', () => {
  const s = keeper();
  fs.writeFileSync(path.join(s.dir, 'showcase.json'), JSON.stringify({ GIMI: [{ uid: UID, name: 'x', fetchedAt: 5, characters: [{ id: '1' }] }] }));
  assert.deepStrictEqual([s.saved('GIMI', UID).kept, s.saved('GIMI', UID).characters[0].seenAt], [false, 5]);
});

test('保存的檔案暫時讀不到：不覆蓋、也不寫到另一個檔案', async (t) => {
  const s = keeper();
  await s.query('GIMI', UID);
  s.keep('GIMI', UID, true);
  const before = fs.readFileSync(path.join(s.dir, 'showcase-saved.json'), 'utf8');
  const real = fs.readFileSync;
  const mock = t.mock.method(fs, 'readFileSync', (f, ...a) => {
    if (String(f).endsWith('showcase-saved.json')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real.call(fs, f, ...a);
  });
  t.mock.method(console, 'warn', () => {});
  s.next();
  assert.strictEqual((await s.query('GIMI', UID)).uid, UID);
  for (const f of [() => s.keep('GIMI', UID, false), () => s.forget('GIMI', UID)]) assert.throws(f, /暫時讀不到/);
  mock.mock.restore();
  assert.strictEqual(fs.readFileSync(path.join(s.dir, 'showcase-saved.json'), 'utf8'), before);
  assert.deepStrictEqual(stored(s.dir, 'showcase.json'), []);
});
