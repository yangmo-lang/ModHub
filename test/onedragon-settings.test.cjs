const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const s = require('../electron/onedragon-settings.cjs');
const a = require('../electron/onedragon-apps.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-odset-'));
  const w = (rel, text) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  w('src/zzz_od/game_data/agent.py', "class AgentEnum(Enum):\n    ANBY = Agent('anby', '安比', RareTypeEnum.A)\n    ELLEN = Agent('ellen', '艾莲', RareTypeEnum.S)\n");
  w('src/zzz_od/application/random_play/random_play_config.py', "    POINT_1 = TransportPoint('录像店', '柜台')\n");
  w('config/auto_battle/全配队通用.sample.yml', 'x: 1');
  w('config/auto_battle/全配队通用.merged.yml', 'x: 1');
  w('config/auto_battle/专属配队-艾莲.yml', 'x: 1');
  w('config/lost_void_challenge/默认-成就模式.sample.yml', 'x: 1');
  w('config/lost_void_challenge/parameter_template.sample.yml', 'x: 1');
  w('config/world_patrol_route_list/a.sample.yml', 'name: 中央制造区\n');
  w('config/01/team.yml', yaml.dump({ team_list: [{ name: '主 力' }, { name: '副队' }] }));
  w('assets/game_data/compendium_data.yml', yaml.dump([
    { tab_name: '作战', category_list: [{ category_name: '零号空洞', mission_type_list: [
      { mission_type_name: '旧都列车', mission_list: [{ mission_name: '旧都列车-内部' }] },
      { mission_type_name: '迷失之地', mission_list: [{ mission_name: 'm1', mission_name_display: '战线肃清' }] },
    ] }] },
    { tab_name: '训练', category_list: [
      { category_name: '实战模拟室', mission_type_list: [{ mission_type_name: '基础材料', mission_list: [{ mission_name: '调查专项' }] }] },
      { category_name: '恶名狩猎', mission_type_list: [{ mission_type_name: '冥宁芙·双子' }] },
    ] },
  ]));
  fs.mkdirSync(path.join(root, 'config', '01', 'one_dragon'), { recursive: true });
  w('config/redemption_codes.sample.yml', yaml.dump({ codes: { OFFICIAL1: 20991231 } }));
  return root;
}

const appYaml = (root, app) => yaml.load(fs.readFileSync(a.appFile(root, 1, app), 'utf8'));

test('選項來源：代理人、預備編隊（補到 20 個、去空白）、自動戰鬥（去重、去掉 .sample/.merged）、挑戰配置（略過範本）、副本、路線', () => {
  const src = s.readSources(fixture(), 1);
  assert.deepEqual(src.agents, [{ value: 'anby', label: '安比' }, { value: 'ellen', label: '艾莲' }]);
  assert.equal(src.teams.length, 20);
  assert.deepEqual(src.teams.slice(0, 3), [{ value: 0, label: '主力' }, { value: 1, label: '副队' }, { value: 2, label: '编队3' }]);
  assert.deepEqual(src.autoBattle, ['专属配队-艾莲', '全配队通用']);
  assert.deepEqual(src.lostVoidChallenge, ['默认-成就模式']);
  assert.deepEqual(src.hollowMissions, ['旧都列车-内部']);
  assert.deepEqual(src.lostVoidMissions, ['战线肃清']);
  assert.deepEqual(src.routeLists, ['中央制造区']);
});

test('讀設定：沒存過用 OneDragon 的預設值；選項名稱轉繁體、值維持原文', () => {
  const root = fixture();
  const r = s.readSettings(root, 1, 'intel_board');
  assert.deepEqual(r.values, { predefined_team_idx: -1, auto_battle_config: '全配队通用', exp_grind_mode: false });
  const team = r.fields.find((f) => f.key === 'predefined_team_idx');
  assert.deepEqual(team.options.slice(0, 2), [{ value: -1, label: '遊戲內配隊' }, { value: 0, label: '主力' }]);
  const ab = r.fields.find((f) => f.key === 'auto_battle_config');
  assert.ok(ab.options.some((o) => o.value === '全配队通用' && o.label === '全配隊通用'));
  // 傳送地點：預設用第一個選項
  assert.equal(s.readSettings(root, 1, 'random_play').values.transport_point, '录像店 - 柜台');
  assert.throws(() => s.readSettings(root, 1, 'email'), /沒有可以/);
});

test('寫設定：只改指定欄位、保留其他內容；驗證類型與選項；第一次備份', () => {
  const root = fixture();
  fs.writeFileSync(a.appFile(root, 1, 'suibian_temple'), yaml.dump({ other: 'keep', craft_drag_times: 3 }));
  let r = s.writeSettings(root, 1, 'suibian_temple', { yum_cha_sin: 0, craft_drag_times: 500, adventure_mission_1: 'CRAFT_2_3' });
  assert.equal(r.values.yum_cha_sin, false);
  assert.equal(r.values.craft_drag_times, 99, '超過上限就取上限');
  const doc = appYaml(root, 'suibian_temple');
  assert.equal(doc.other, 'keep');
  assert.equal(doc.adventure_mission_1, 'CRAFT_2_3');
  assert.ok(fs.existsSync(`${a.appFile(root, 1, 'suibian_temple')}.modhub-bak`));
  assert.throws(() => s.writeSettings(root, 1, 'suibian_temple', { adventure_mission_1: 'MARS' }), /不認得/);
  assert.throws(() => s.writeSettings(root, 1, 'suibian_temple', { nope: 1 }), /沒有這個設定/);
  assert.throws(() => s.writeSettings(root, 1, 'life_on_line', { daily_plan_times: 'abc' }), /數字/);
  // 排序：去掉不認得的、補上漏掉的
  r = s.writeSettings(root, 1, 'suibian_temple', { pawnshop_crest_priority: ['DENNY', 'X'] });
  assert.deepEqual(r.values.pawnshop_crest_priority, ['DENNY', 'BANGBOO_SYSTEM_WIDGET']);
  // 數字型選項（週期開始日、預備編隊）
  assert.equal(s.writeSettings(root, 1, 'notorious_hunt', { weekly_challenge_start_weekday: '3' }).values.weekly_challenge_start_weekday, 3);
  assert.equal(s.writeSettings(root, 1, 'intel_board', { predefined_team_idx: 1 }).values.predefined_team_idx, 1);
});

test('代理人欄位（零號業績速刷）：三個位置，類型或代理人 id，空的存 null', () => {
  const root = fixture();
  const r = s.writeSettings(root, 1, 'hollow_eval_speed', { target_agents: ['强攻', 'ellen'] });
  assert.deepEqual(r.values.target_agents, ['强攻', 'ellen', null]);
  assert.throws(() => s.writeSettings(root, 1, 'hollow_eval_speed', { target_agents: ['nobody'] }), /不認得/);
});

test('式輿防衛戰配隊：預備編隊、弱點屬性、參與劇變節點', () => {
  const root = fixture();
  const r = s.writeSettings(root, 1, 'shiyu_defense', { team_list: [{ team_idx: 1, weakness_list: ['FIRE', 'FIRE', 'BAD'], for_critical: 1 }] });
  assert.deepEqual(r.values.team_list, [{ team_idx: 1, for_critical: true, weakness_list: ['FIRE'] }]);
  assert.throws(() => s.writeSettings(root, 1, 'shiyu_defense', { team_list: [{ team_idx: 99 }] }), /預備編隊/);
});

test('兌換碼：內建的唯讀，自己加的整份取代；格式檢查', () => {
  const root = fixture();
  let r = s.readSettings(root, 1, 'redemption_code');
  assert.deepEqual(r.sample, { OFFICIAL1: 20991231 });
  r = s.writeSettings(root, 1, 'redemption_code', { user: { abcd1234: 20261231 } });
  assert.deepEqual(r.user, { ABCD1234: 20261231 });
  assert.deepEqual(yaml.load(fs.readFileSync(path.join(root, 'config', 'redemption_codes.yml'), 'utf8')), { codes: { ABCD1234: 20261231 } });
  assert.throws(() => s.writeSettings(root, 1, 'redemption_code', { user: { 'A B': 20261231 } }), /格式/);
  assert.throws(() => s.writeSettings(root, 1, 'redemption_code', { user: { ABCD: 2026 } }), /8 位數字/);
});

test('計畫細項：卡片數、Buff、等級、預備編隊、自動戰鬥、已完成次數；惡名狩獵只用惡名狩獵分類', () => {
  const root = fixture();
  let r = a.writeAppConfig(root, 1, 'charge_plan', { plan_list: [{ category_name: '实战模拟室', mission_type_name: '基础材料', mission_name: '调查专项', plan_times: 3, card_num: '2', predefined_team_idx: 0, run_times: 9 }] }, { autoBattle: ['全配队通用'] });
  const p = r.plan_list[0];
  assert.equal(p.card_num, '2');
  assert.equal(p.predefined_team_idx, 0);
  assert.equal(p.run_times, 3, '已完成次數不超過計畫次數');
  const saved = appYaml(root, 'charge_plan').plan_list[0];
  assert.equal(saved.tab_name, '训练');
  assert.equal(saved.auto_battle_config, '全配队通用');
  assert.throws(() => a.writeAppConfig(root, 1, 'charge_plan', { plan_list: [{ ...p, card_num: '9' }] }), /不認得/);
  assert.throws(() => a.writeAppConfig(root, 1, 'charge_plan', { plan_list: [{ ...p, auto_battle_config: '不存在' }] }, { autoBattle: ['全配队通用'] }), /自動戰鬥/);
  // 惡名狩獵
  assert.deepEqual(a.readAppConfig(root, 1, 'notorious_hunt').compendium.map((c) => c.category), ['恶名狩猎']);
  r = a.writeAppConfig(root, 1, 'notorious_hunt', { plan_list: [{ category_name: '恶名狩猎', mission_type_name: '冥宁芙·双子', mission_name: null, plan_times: 1, level: '等级Lv.65', notorious_hunt_buff_num: '2' }] });
  assert.equal(r.plan_list[0].level, '等级Lv.65');
  assert.equal(r.plan_list[0].notorious_hunt_buff_num, 2);
  assert.throws(() => a.writeAppConfig(root, 1, 'notorious_hunt', { plan_list: [{ category_name: '实战模拟室', mission_type_name: '基础材料', mission_name: '调查专项', plan_times: 1 }] }), /不認得這個副本/);
});

test('設定檔讀不懂時停下來說明，不會當成空的整份蓋掉', () => {
  const root = fixture();
  const file = a.appFile(root, 1, 'suibian_temple');
  const broken = 'a: 1\na: 2\nplan_list:\n  - x\n';
  fs.writeFileSync(file, broken);
  assert.throws(() => s.readSettings(root, 1, 'suibian_temple'));
  assert.throws(() => s.writeSettings(root, 1, 'suibian_temple', { yum_cha_sin: 0 }));
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
  const codes = path.join(root, 'config', 'redemption_codes.yml');
  fs.writeFileSync(codes, 'codes:\n  AAAA: 1\n  AAAA: 2\n');
  assert.throws(() => s.writeSettings(root, 1, 'redemption_code', { user: { BBBB: 20261231 } }));
  assert.match(fs.readFileSync(codes, 'utf8'), /AAAA/);
});
