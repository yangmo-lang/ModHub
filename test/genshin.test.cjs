// 原神（GIMI）：圖鑑、角色清單、養成計算轉接器與分頁開放設定
const test = require('node:test');
const assert = require('node:assert');
const chars = require('../electron/characters.cjs');
const nk = require('../electron/planner/nanoka.cjs');
const calc = require('../electron/planner/calc.cjs');
const config = require('../electron/config.cjs');
const launcher = require('../electron/launcher.cjs');

// nanoka gi/<ver>/character.json 的格式（節錄）
const RAW = {
  10000002: { release: '2021-07-21 00:00:00', icon: 'UI_AvatarIcon_Ayaka', rank: 'QUALITY_ORANGE', weapon: 'WEAPON_SWORD_ONE_HAND', element: 'Cryo', en: 'Kamisato Ayaka', zh: '神里绫华' },
  10000052: { release: '2021-09-01 00:00:00', icon: 'UI_AvatarIcon_Shougun', rank: 'QUALITY_ORANGE', weapon: 'WEAPON_POLE', element: 'Electro', en: 'Raiden Shogun', zh: '雷电将军' },
  10000147: { release: '1970-01-01 00:00:00', icon: 'UI_AvatarIcon_Danika', rank: 'QUALITY_PURPLE', weapon: 'WEAPON_BOW', element: 'Hydro', en: 'Danika', zh: '达妮卡' },
  10000134: { release: '1970-01-01 00:00:00', icon: 'UI_AvatarIcon_PlayerBoy', rank: 'QUALITY_ORANGE', weapon: 'WEAPON_CROSSBOW', element: 'None', en: 'Traveler', zh: '旅行者' },
  '10000005-2': { release: '1970-01-01 00:00:00', icon: 'UI_AvatarIcon_PlayerBoy', rank: 'QUALITY_ORANGE', weapon: 'WEAPON_SWORD_ONE_HAND', element: 'Pyro', en: 'Traveler', zh: '旅行者' },
  '10000005-3': { release: '1970-01-01 00:00:00', icon: 'UI_AvatarIcon_PlayerBoy', rank: 'QUALITY_ORANGE', weapon: 'WEAPON_SWORD_ONE_HAND', element: 'Anemo', en: 'Traveler', zh: '旅行者' },
  '10000007-2': { release: '1970-01-01 00:00:00', icon: 'UI_AvatarIcon_PlayerGirl', rank: 'QUALITY_ORANGE', weapon: 'WEAPON_SWORD_ONE_HAND', element: 'Pyro', en: 'Traveler', zh: '旅行者' },
};

test('原神：角色清單（主角合併、屬性、前瞻、頭像）', () => {
  const list = chars.buildCharacterList('gi', RAW);
  const by = Object.fromEntries(list.map((c) => [c.name, c]));
  assert.deepEqual(Object.keys(by).sort(), ['女主', '男主', '神里绫华', '达妮卡', '雷电将军'].sort());
  assert.equal(by['男主'].meta.element, '多屬性');
  assert.equal(by['男主'].meta.role, '單手劍', '沒有元素的佔位旅行者要略過');
  assert.equal(by['女主'].meta.element, '火');
  assert.equal(by['神里绫华'].nameTw, '神里綾華');
  assert.equal(by['神里绫华'].meta.rarity, 5);
  assert.equal(by['神里绫华'].meta.role, '單手劍');
  assert.equal(by['神里绫华'].meta.preview, false);
  assert.equal(by['神里绫华'].avatarUrl, 'https://static.nanoka.cc/assets/gi/UI_AvatarIcon_Ayaka.webp');
  assert.equal(by['达妮卡'].meta.preview, true, '沒有實裝日期的新角色算前瞻');
  assert.equal(by['达妮卡'].meta.rarity, 4);

  const idx = chars.buildIndex(list);
  assert.equal(chars.matchCharacter(idx, 'RaidenShogun').name, '雷电将军');
  assert.equal(chars.matchCharacter(idx, '雷神').name, '雷电将军');
  assert.equal(chars.matchCharacter(idx, '神里綾華').name, '神里绫华');
  assert.equal(chars.matchCharacter(idx, 'Aether').name, '男主');
  assert.equal(chars.matchCharacter(idx, 'Lumine').name, '女主');
});

test('原神：日期換算（UTC+8，1970 表示沒有日期）', () => {
  assert.equal(chars.giDate('2021-07-21 00:00:00'), Date.UTC(2021, 6, 20, 16));
  assert.equal(chars.giDate('1970-01-01 00:00:00'), null);
  assert.equal(chars.giDate(''), null);
});

// nanoka gi/<ver>/zh/character/<id>.json（節錄）
const CHAR = {
  name: '神里绫华', rarity: 'QUALITY_ORANGE',
  level_exp: Array.from({ length: 90 }, (_, i) => (i + 1) * 100),
  skills: [{ id: 10024, name: '神里流·倾' }, { id: 10018, name: '神里流·冰华' }, { id: 10013, name: '神里流·霰步' }, { id: 10019, name: '神里流·霜灭' }],
  materials: {
    ascensions: Array.from({ length: 6 }, (_, i) => ({ mats: [{ name: '哀叙冰玉', id: 104161 + i, count: i + 1, rank: 2 }], cost: (i + 1) * 20000 })),
    talents: [
      Array.from({ length: 9 }, (_, n) => ({ mats: [{ id: 104323, count: n + 1 }], cost: 12500 })),
      Array.from({ length: 9 }, (_, n) => ({ mats: [{ id: 104323, count: n + 1 }], cost: 12500 })),
      [],
      Array.from({ length: 9 }, (_, n) => ({ mats: [{ id: 104323, count: n + 1 }], cost: 12500 })),
    ],
  },
};

test('原神：角色養成模型', () => {
  const m = nk.giCharacter('10000002', CHAR, { name: '神里綾華', icon: 'x' });
  assert.equal(m.game, 'GIMI');
  assert.equal(m.maxLevel, 90);
  assert.equal(m.levels.length, 89);
  assert.equal(m.levels[0].exp, 100);
  assert.deepEqual(m.stages.map((s) => s.level), [20, 40, 50, 60, 70, 80]);
  assert.deepEqual(m.stages[0].materials, [{ id: '104161', count: 1 }, { id: '202', count: 20000 }]);
  assert.equal(m.skills.length, 3, '衝刺技能沒有花費，不列入');
  assert.equal(m.skills[0].name, '神里流·傾');
  assert.equal(m.skills[0].maxLevel, 10);
  assert.deepEqual(m.skills[0].costs[2], [{ id: '104323', count: 1 }, { id: '202', count: 12500 }]);

  // 從 1 級到 90 級、天賦全滿：經驗書與摩拉（使用經驗書時每 5 點經驗 1 摩拉）
  const cfg = calc.defaultConfig(m, 'k');
  const r = calc.summarize([{ model: m, cfg }], nk.expPools('GIMI'), {});
  const need = CHAR.level_exp.slice(0, 89).reduce((a, b) => a + b, 0);
  assert.equal(r.exp[0].need, need);
  const mora = r.materials.find((x) => x.id === '202').need;
  assert.equal(mora, 21 * 20000 + 3 * 9 * 12500 + Math.ceil(need / 5));
});

test('原神：武器養成模型（1–2 星上限 70 級）', () => {
  const xp = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [String(i + 1), 600 + i]));
  const mats = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { mats: [{ id: 114025, count: 5 }], cost: 10000 * (i + 1) }]));
  const w5 = nk.giWeapon('11509', { name: '雾切之回光', rarity: 5, xp_requirements: xp, materials: mats(6) }, {});
  assert.equal(w5.maxLevel, 90);
  assert.equal(w5.levels.length, 89);
  assert.equal(w5.levels[0].exp, 600);
  assert.equal(w5.levels[0].pool, 'giWeapon');
  assert.equal(w5.stages.length, 6);
  const w1 = nk.giWeapon('11101', { name: '无锋剑', rarity: 1, xp_requirements: xp, materials: mats(4) }, {});
  assert.equal(w1.maxLevel, 70);
  assert.deepEqual(w1.stages.map((s) => s.level), [20, 40, 50, 60]);
  assert.equal(calc.stageCap(w1, 4), 70);
});

test('原神：只開放本機 MOD、線上下載、圖鑑 / 前瞻、養成計算', () => {
  for (const f of ['local', 'online', 'codex', 'planner']) assert.equal(config.hasFeature('GIMI', f), true, f);
  for (const f of ['gacha', 'daily', 'blueprint', 'map']) assert.equal(config.hasFeature('GIMI', f), false, f);
  assert.equal(config.hasFeature('SRMI', 'gacha'), true);
  assert.deepEqual(launcher.launchArgs('GIMI'), ['--nogui', '--xxmi', 'GIMI']);
});
