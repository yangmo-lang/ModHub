const test = require('node:test');
const assert = require('node:assert');
const hs = require('../electron/planner/hoyosync.cjs');
const calc = require('../electron/planner/calc.cjs');

const hsrModel = {
  game: 'SRMI', kind: 'character', id: '1305', maxLevel: 80, currencyId: '2',
  levels: Array.from({ length: 79 }, (_, i) => ({ level: i + 1, exp: 1, pool: 'p', gold: 0 })),
  stages: [20, 30, 40, 50, 60, 70].map((lv, i) => ({ stage: i + 1, level: lv, materials: [] })),
  skills: [{ id: 'point01', minLevel: 1, maxLevel: 6, costs: {} }, { id: 'point02', minLevel: 1, maxLevel: 10, costs: {} }],
  nodes: [{ id: 'point07', stage: 2, materials: [] }, { id: 'point08', stage: 4, materials: [] }],
};

test('星鐵：detail → 目前進度（anchor 對應技能、已點亮的行跡）', () => {
  const detail = {
    avatar: { cur_level: 70 },
    skills: [{ anchor: 'Point01', cur_level: 2 }, { anchor: 'Point02', cur_level: 8 }],
    skills_other: [{ anchor: 'Point07', cur_level: 1, progress: 'Learned' }, { anchor: 'Point08', cur_level: 0, progress: 'CanLearnButStillNotLearn' }],
  };
  const p = hs.hsrCharacterProgress(hsrModel, detail);
  assert.deepEqual(p, { level: 70, stage: 5, skills: { point01: 2, point02: 8 }, nodes: ['point07'] });
});

test('套用進度：目標不低於目前，原本的目標保留', () => {
  const cfg = calc.defaultConfig(hsrModel, 'k');
  const out = hs.applyProgress(hsrModel, { ...cfg, tgt: { ...cfg.tgt, level: 60 } }, { level: 70, stage: 5, skills: { point01: 2 }, nodes: ['point07'] });
  assert.equal(out.cur.level, 70);
  assert.equal(out.tgt.level, 70, '目標 60 低於目前 70，拉高到 70');
  assert.equal(out.cur.skills.point01, 2);
  assert.equal(out.tgt.skills.point02, 10, '原本的目標保留');
  assert.ok(out.tgt.nodes.includes('point07'));
});

test('絕區零：skill_type 對應 ModHub 技能 id', () => {
  const model = { maxLevel: 60, stages: [10, 20, 30, 40, 50].map((lv, i) => ({ stage: i + 1, level: lv })), skills: ['basic', 'dodge', 'special', 'chain', 'assist'].map((id) => ({ id, minLevel: 1, maxLevel: 12 })).concat([{ id: 'core', minLevel: 1, maxLevel: 7 }]), nodes: [] };
  const info = { level: 50, skills: [{ skill_type: 0, level: 12 }, { skill_type: 1, level: 9 }, { skill_type: 2, level: 8 }, { skill_type: 3, level: 7 }, { skill_type: 5, level: 7 }, { skill_type: 6, level: 6 }] };
  assert.deepEqual(hs.zzzCharacterProgress(model, info), { level: 50, stage: 4, skills: { basic: 12, special: 9, dodge: 8, chain: 7, core: 7, assist: 6 }, nodes: [] });
});

test('星鐵：hsrSync 以數值 item_id 呼叫 calc/compute 並同步背包（含未擁有角色）', async () => {
  const bodies = [];
  const fetchJson = async (url, init) => {
    if (url.includes('/avatar/list')) return { retcode: 0, data: { avatars: [{ item_id: 1305, item_name: '真理醫生', is_own: false }] } };
    if (url.includes('/equipment/list')) return { retcode: 0, data: { list: [] } };
    if (url.includes('/calc/compute')) {
      bodies.push(JSON.parse(init.body));
      return { retcode: 0, data: { user_owns_materials: { 110111: 12, 2: 50000 } } };
    }
    throw new Error(`unexpected ${url}`);
  };
  const cfg = calc.defaultConfig(hsrModel, 'k1');
  const res = await hs.hsrSync({
    roles: [{ uid: '800000000', region: 'prod_official_asia', name: 'Test', server: 'Asia' }],
    fetchJson,
    entries: [cfg],
    modelOf: async () => hsrModel,
  });
  assert.equal(bodies.length, 1);
  assert.strictEqual(bodies[0].avatar.item_id, 1305);
  assert.strictEqual(bodies[0].uid, '800000000');
  assert.strictEqual(bodies[0].region, 'prod_official_asia');
  assert.deepEqual(res.inventory, { 110111: 12, 2: 50000 });
  assert.equal(res.inventoryError, '');
});

test('星鐵：calc/compute 失敗時回傳 inventoryError 不靜默吞錯', async () => {
  const fetchJson = async (url) => {
    if (url.includes('/avatar/list')) return { retcode: 0, data: { avatars: [{ item_id: 1305, item_name: '真理醫生', is_own: false }] } };
    if (url.includes('/equipment/list')) return { retcode: 0, data: { list: [] } };
    if (url.includes('/calc/compute')) return { retcode: -100, message: 'invalid request' };
    throw new Error(`unexpected ${url}`);
  };
  const cfg = calc.defaultConfig(hsrModel, 'k1');
  const res = await hs.hsrSync({
    roles: [{ uid: '800000000', region: 'prod_official_asia', name: 'Test', server: 'Asia' }],
    fetchJson,
    entries: [cfg],
    modelOf: async () => hsrModel,
  });
  assert.deepEqual(res.inventory, {});
  assert.match(res.inventoryError, /登入已失效（-100）.*重新登入/);
  assert.doesNotMatch(res.inventoryError, /cookies/);
});

const zzzModel = { maxLevel: 60, stages: [10, 20, 30, 40, 50].map((lv, i) => ({ stage: i + 1, level: lv })), skills: [{ id: 'basic', minLevel: 1, maxLevel: 12 }], nodes: [] };
const zzzRole = { uid: '1300000000', region: 'prod_gf_jp', name: 'Test', server: 'Asia' };
// 戰績：擁有 1041（代理人），身上裝 14104（音擎）
const zzzRecord = async (url) => {
  if (url.includes('/avatar/basic')) return { retcode: 0, data: { avatar_list: [{ id: 1041 }] } };
  if (url.includes('/avatar/info')) return { retcode: 0, data: { avatar_list: [{ id: 1041, level: 40, skills: [{ skill_type: 0, level: 5 }], weapon: { id: 14104, level: 30 } }] } };
  throw new Error(`unexpected ${url}`);
};

test('絕區零背包：avatar_calc 從 1 級算到滿；持有數取最大，用到但沒列出的是 0', () => {
  const body = hs.zzzCalcBody(1041, 14104);
  assert.deepEqual([body.avatar_id, body.avatar_level, body.avatar_current_level], ['1041', 60, 1]);
  assert.deepEqual(body.skills.find((s) => s.skill_type === 5), { skill_type: 5, level: 7, init_level: 1 });
  assert.deepEqual(body.weapon_info, { weapon_id: '14104', weapon_level: 60, weapon_promotes: 0, weapon_init_level: 0 });
  assert.equal(hs.zzzCalcBody(1041).weapon_info, undefined);
  const inv = {};
  hs.addZzzOwned(inv, { user_owns_materials: { 10: 500000, 300003: 20 }, avatar_consume: [{ id: 10 }, { id: 300003 }, { id: 10031 }], skill_consume: [{ id: 101 }] });
  hs.addZzzOwned(inv, { user_owns_materials: { 300003: 15, 101: 3 }, weapon_consume: [{ id: 301003 }] });
  assert.deepEqual(inv, { 10: 500000, 300003: 20, 10031: 0, 101: 3, 301003: 0 });
});

test('絕區零：zzzSync 先 badge 登入，再對每個目標算 avatar_calc；音擎和代理人配對', async () => {
  const calls = [];
  const cultFetchJson = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (url.includes('/badge/v1/login/account')) return { retcode: 0, data: {} };
    if (url.includes('/avatar_calc')) return { retcode: 0, data: { user_owns_materials: { 10: 1000 }, avatar_consume: [{ id: 10 }, { id: 10031 }] } };
    throw new Error(`unexpected ${url}`);
  };
  const entries = [
    { key: 'c1', kind: 'character', id: '1041', cur: { level: 1, skills: {} }, tgt: { level: 60, skills: {} } },
    { key: 'c2', kind: 'character', id: '1099', cur: { level: 1, skills: {} }, tgt: { level: 60, skills: {} } },
    { key: 'w1', kind: 'weapon', id: '14104', cur: { level: 1, skills: {} }, tgt: { level: 60, skills: {} } },
  ];
  const res = await hs.zzzSync({ roles: [zzzRole], fetchJson: zzzRecord, entries, modelOf: async () => zzzModel, cultFetchJson, sleep: async () => {} });
  assert.deepEqual(calls[0].body, { game_biz: 'nap_global', lang: 'zh-tw', region: 'prod_gf_jp', uid: '1300000000' });
  const calcs = calls.filter((c) => c.url.includes('/avatar_calc'));
  assert.equal(calcs.length, 2, '兩個代理人各一次；音擎併在第一次');
  assert.match(calcs[0].url, /uid=1300000000&region=prod_gf_jp/);
  assert.equal(calcs[0].body.avatar_id, '1041');
  assert.equal(calcs[0].body.weapon_info.weapon_id, '14104');
  assert.equal(calcs[1].body.avatar_id, '1099', '還沒擁有的代理人也算（預先刷素材）');
  assert.equal(calcs[1].body.weapon_info, undefined);
  assert.deepEqual(res.inventory, { 10: 1000, 10031: 0 });
  assert.equal(res.inventoryError, '');
  assert.equal(res.results.find((r) => r.key === 'c1').status, 'ok', '進度照常同步');
});

test('絕區零：只有音擎時掛在已擁有的代理人底下算；個別失敗繼續、登入失效回報', async () => {
  const bodies = [];
  let n = 0;
  const cultFetchJson = async (url, init) => {
    if (url.includes('/badge/')) return { retcode: 0 };
    bodies.push(JSON.parse(init.body));
    n++;
    return n <= 2 ? { retcode: -500, message: 'busy' } : { retcode: 0, data: { user_owns_materials: { 301003: 7 } } };
  };
  const entries = [
    { key: 'w1', kind: 'weapon', id: '14104', cur: { level: 1, skills: {} }, tgt: { level: 60, skills: {} } },
    { key: 'w2', kind: 'weapon', id: '14105', cur: { level: 1, skills: {} }, tgt: { level: 60, skills: {} } },
  ];
  const res = await hs.zzzSync({ roles: [zzzRole], fetchJson: zzzRecord, entries, modelOf: async () => zzzModel, cultFetchJson, sleep: async () => {} });
  assert.deepEqual(bodies.map((b) => [b.avatar_id, b.weapon_info.weapon_id]), [['1041', '14104'], ['1041', '14104'], ['1041', '14105']], '失敗重試一次後換下一個');
  assert.deepEqual(res.inventory, { 301003: 7 });
  assert.match(res.inventoryError, /-500 busy/);

  const expired = await hs.zzzSync({ roles: [zzzRole], fetchJson: zzzRecord, entries, modelOf: async () => zzzModel, sleep: async () => {},
    cultFetchJson: async (url) => (url.includes('/badge/') ? { retcode: -100 } : { retcode: 0 }) });
  assert.match(expired.inventoryError, /登入已失效（-100）/);
  assert.deepEqual(expired.results.map((r) => r.key), ['w1', 'w2'], '背包失敗不影響進度結果');

  const noPage = await hs.zzzSync({ roles: [zzzRole], fetchJson: zzzRecord, entries, modelOf: async () => zzzModel, pageError: '養成計算器頁面開不了：逾時' });
  assert.deepEqual(noPage.inventory, {});
  assert.equal(noPage.inventoryError, '養成計算器頁面開不了：逾時');
});
