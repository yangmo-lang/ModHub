// 絕區零一條龍：各任務的細項設定（依定義表讀寫 OneDragon 的 config\<實例>\one_dragon\<任務>.yml）
//
// 欄位、預設值與選項值都和 OneDragon 自己的設定類別（src\zzz_od\application\**\*_config.py）一致，名稱改寫成繁體中文。
// 選項清單盡量從使用者安裝的 OneDragon 讀（代理人、預備編隊、自動戰鬥設定、挑戰配置、副本、鋤大地路線、傳送地點、簽到地點），
// 只以文字讀取，不執行 OneDragon 的程式，也不含它的程式碼。
// 寫入只改定義表裡列出的欄位（其他欄位與計畫清單原樣保留），第一次覆寫前備份成 .modhub-bak。
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('./yaml.cjs');
const { toTw } = require('./characters.cjs');
const apps = require('./onedragon-apps.cjs');

// ---------- 選項來源（從安裝目錄讀） ----------

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
// 唯讀的參考資料用這個；要改寫的設定檔用 apps.readYaml：讀不到時要停下來，不能當成空的再整份蓋掉
const readYaml = (f) => { try { return yaml.load(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const listYmlNames = (dir) => {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const set = new Set();
  for (const n of names) {
    if (/\.(sample|merged)\.yml$/i.test(n)) set.add(n.replace(/\.(sample|merged)\.yml$/i, ''));
    else if (/\.yml$/i.test(n)) set.add(n.replace(/\.yml$/i, ''));
  }
  return [...set].filter((n) => n && n !== 'parameter_template').sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
};

/** 代理人 [{ value: id, label: 名稱 }]（zzz_od\game_data\agent.py 的 Agent('id', '名稱', …)） */
function readAgents(root) {
  const text = readText(path.join(root, 'src', 'zzz_od', 'game_data', 'agent.py'));
  return [...text.matchAll(/=\s*Agent\(\s*['"]([a-z0-9_]+)['"]\s*,\s*['"]([^'"]+)['"]/g)].map((m) => ({ value: m[1], label: m[2] }));
}

/** 預備編隊：config\<實例>\team.yml 的 team_list，不足 20 個時補「编队N」（和 OneDragon 相同） */
function readTeams(root, idx) {
  const doc = readYaml(path.join(root, 'config', String(idx).padStart(2, '0'), 'team.yml')) || {};
  const list = Array.isArray(doc.team_list) ? doc.team_list : [];
  const out = [];
  for (let i = 0; i < 20; i++) out.push({ value: i, label: String(list[i]?.name || `编队${i + 1}`).replace(/\s+/g, '') });
  return out;
}

/** compendium_data.yml 裡 作战 → 零号空洞 的副本 */
function readHollowMissions(root) {
  const doc = readYaml(path.join(root, 'assets', 'game_data', 'compendium_data.yml'));
  const tab = (Array.isArray(doc) ? doc : []).find((t) => t?.tab_name === '作战');
  const cat = (tab?.category_list || []).find((c) => c?.category_name === '零号空洞');
  const types = cat?.mission_type_list || [];
  return {
    hollow: types.filter((t) => t?.mission_type_name !== '迷失之地').flatMap((t) => (t.mission_list || []).map((m) => m?.mission_name)).filter(Boolean),
    lostVoid: (types.find((t) => t?.mission_type_name === '迷失之地')?.mission_list || []).map((m) => m?.mission_name_display || m?.mission_name).filter(Boolean),
  };
}

/** 鋤大地路線名單（config\world_patrol_route_list\*.yml 的 name） */
function readRouteLists(root) {
  const dir = path.join(root, 'config', 'world_patrol_route_list');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /\.yml$/i.test(n)); } catch { return []; }
  return [...new Set(names.map((n) => String(readYaml(path.join(dir, n))?.name || '')).filter(Boolean))];
}

function readSources(root, idx) {
  const missions = readHollowMissions(root);
  return {
    agents: readAgents(root),
    teams: readTeams(root, idx),
    autoBattle: listYmlNames(path.join(root, 'config', 'auto_battle')),
    lostVoidChallenge: listYmlNames(path.join(root, 'config', 'lost_void_challenge')),
    hollowChallenge: listYmlNames(path.join(root, 'config', 'hollow_zero_challenge')),
    lostVoidMissions: missions.lostVoid,
    hollowMissions: missions.hollow,
    routeLists: readRouteLists(root),
    transport_random_play: apps.readTransportPoints(root, 'random_play'),
    transport_coffee: apps.readTransportPoints(root, 'coffee'),
    sign: apps.readSignOptions(root),
  };
}

// ---------- 定義表 ----------
// type：bool / select / int / agents（三個代理人或類型）/ order（排序）/ teamList（式輿防衛戰配隊）
// options：[[值, 顯示]]；source：從 readSources 取；showIf：{ key, eq } 符合才顯示

const opts = (list) => list.map((x) => (Array.isArray(x) ? x : [x, x]));
const RESTORE_CHARGE = opts([['不使用', '不使用'], ['使用储蓄电量', '使用儲蓄電量'], ['使用以太电池', '使用以太電池'], ['同时使用储蓄电量和以太电池', '同時使用儲蓄電量和以太電池']]);
const AGENT_TYPES = ['强攻', '击破', '支援', '防护', '异常', '命破', '锋御'];
const DMG_TYPES = [['ELECTRIC', '電屬性'], ['ETHER', '以太屬性'], ['PHYSICAL', '物理屬性'], ['FIRE', '火屬性'], ['ICE', '冰屬性'], ['WIND', '風屬性'], ['LUMIFLUX', '流明屬性']];
const SB_DURATION = [['MIN_3', '3 分鐘'], ['MIN_15', '15 分鐘'], ['HOUR_1', '1 小時'], ['HOUR_2', '2 小時'], ['HOUR_6', '6 小時'], ['HOUR_12', '12 小時'], ['HOUR_20', '20 小時']];
const SB_MISSIONS = [];
for (const [k, n] of [['CRAFT', '製造區'], ['COMMUNITY', '社區舊址'], ['RESEARCH', '科研院舊址']]) for (let a = 1; a <= 3; a++) for (let b = 1; b <= 4; b++) SB_MISSIONS.push([`${k}_${a}_${b}`, `${n}${a}-${b}`]);
const SB_PRICE = [['S1', '40000'], ['S2', '35000'], ['S3', '30000'], ['S4', '25000'], ['NONE', '不購買']];
const SB_OMNICOIN = [['HIFI_MASTER_COPY', '高保真母盤'], ['SENIOR_INVESTIGATOR_LOG', '資深調查員紀錄'], ['W_ENGINE_ENERGY_MODULE', '音擎能源模組'], ['ETHER_PLATING_AGENT', '以太鍍劑'], ['PREPAID_POWER_CARD', '儲值電卡']];
const SB_CREST = [['BANGBOO_SYSTEM_WIDGET', '邦布系統控件'], ['DENNY', '丁尼']];
const WEEKDAYS = [[1, '週一'], [2, '週二'], [3, '週三'], [4, '週四'], [5, '週五'], [6, '週六'], [7, '週日']];

const SCHEMA = {
  random_play: [
    { key: 'transport_point', type: 'select', label: '傳送地點', source: 'transport_random_play' },
    { key: 'agent_name_1', type: 'select', label: '錄像店代理人 1', source: 'agentNames', default: '随机' },
    { key: 'agent_name_2', type: 'select', label: '錄像店代理人 2', source: 'agentNames', default: '随机' },
  ],
  coffee: [
    { key: 'transport_point', type: 'select', label: '傳送地點', desc: '選擇前往的咖啡店', source: 'transport_coffee' },
    { key: 'run_charge_plan_afterwards', type: 'bool', label: '結束後執行體力計畫', desc: '咖啡店排在體力計畫後面時可開啟', default: false },
  ],
  daily_signin: [
    { key: 'selected_sign', type: 'select', label: '簽到地點', source: 'sign' },
  ],
  charge_plan: [
    { key: 'loop', type: 'bool', label: '循環執行', desc: '除了本次已跳過的計畫，其餘計畫都完成後從頭再來一輪', default: true },
    { key: 'skip_plan', type: 'bool', label: '跳過計畫', desc: '某項計畫電量不足且無法恢復時跳過，繼續下一項', default: false },
    { key: 'daily_reset_plan_times', type: 'bool', label: '每日重置', desc: '每天第一次執行時把各計畫的已完成次數歸零', default: false },
    { key: 'restore_charge', type: 'select', label: '恢復電量', desc: '電量不足時用所選方式補充', options: RESTORE_CHARGE, default: '不使用' },
    { key: 'double_reward', type: 'bool', label: '啟用多倍活動', desc: '自動識別並執行實戰模擬室、區域巡防的多倍活動（活動的副本設定請在 OneDragon 裡調整）', default: false },
  ],
  notorious_hunt: [
    { key: 'weekly_challenge_start_weekday', type: 'select', label: '惡名狩獵（週期挑戰）開始日', options: WEEKDAYS, default: 1 },
    { key: 'loop', type: 'bool', label: '循環執行', default: true },
  ],
  drive_disc_dismantle: [
    { key: 'dismantle_level', type: 'select', label: '拆解等級', options: opts([['B', 'B'], ['A及以下', 'A 及以下'], ['S及以下', 'S 及以下']]), default: 'A及以下' },
    { key: 'dismantle_abandon', type: 'bool', label: '全部已棄置', desc: '拆解所有標記為棄置的驅動盤', default: false },
  ],
  intel_board: [
    { key: 'predefined_team_idx', type: 'select', label: '預備編隊', source: 'teamsWithGame', default: -1 },
    { key: 'auto_battle_config', type: 'select', label: '自動戰鬥', source: 'autoBattle', default: '全配队通用', showIf: { key: 'predefined_team_idx', eq: -1 } },
    { key: 'exp_grind_mode', type: 'bool', label: '刷滿經驗', default: false },
  ],
  life_on_line: [
    { key: 'daily_plan_times', type: 'int', label: '每日次數', min: 0, max: 999, default: 20 },
    { key: 'predefined_team_idx', type: 'select', label: '預備編隊', source: 'teamsWithGame', default: -1 },
  ],
  hollow_eval_speed: [
    { key: 'target_agents', type: 'agents', label: '目標配隊', desc: '依自動戰鬥設定選擇角色位置（可選類型或指定代理人）。注意：用這個方法刷業績會讓週期丁尼的總量變少', default: [null, null, null] },
    { key: 'auto_battle', type: 'select', label: '自動戰鬥', source: 'autoBattle', default: '全配队通用' },
    { key: 'daily_plan_times', type: 'int', label: '每天進入次數', min: 0, max: 999, default: 99 },
  ],
  lost_void: [
    { key: 'mission_name', type: 'select', label: '挑戰副本', source: 'lostVoidMissions', default: '战线肃清' },
    { key: 'extra_task', type: 'select', label: '刷取目標', options: opts([['完成悬赏委托', '完成懸賞委託（每週 8000 積分獎勵）'], ['刷满业绩点', '刷滿業績點'], ['刷满周期奖励', '刷滿週期獎勵（每週丁尼）'], ['完成周计划次数', '完成每週計畫次數']]), default: '完成悬赏委托' },
    { key: 'weekly_plan_times', type: 'int', label: '每週進入次數', min: 0, max: 999, default: 2 },
    { key: 'daily_plan_times', type: 'int', label: '每天進入次數', min: 0, max: 999, default: 5 },
    { key: 'challenge_config', type: 'select', label: '挑戰配置', desc: '角色、鳴徽與事件的選擇（在 OneDragon 裡編輯）', source: 'lostVoidChallenge', default: '默认-成就模式' },
  ],
  withered_domain: [
    { key: 'mission_name', type: 'select', label: '挑戰副本', source: 'hollowMissions', default: '旧都列车-内部' },
    { key: 'weekly_plan_times', type: 'int', label: '每週基礎次數', min: 0, max: 999, default: 2 },
    { key: 'daily_plan_times', type: 'int', label: '每天進入次數', min: 0, max: 999, default: 99 },
    { key: 'extra_task', type: 'select', label: '額外刷取', options: opts([['不进行', '不進行'], ['刷满业绩点', '刷滿業績點'], ['刷满周期奖励', '刷滿週期獎勵']]), default: '刷满周期奖励' },
    { key: 'extra_exit', type: 'select', label: '額外刷取方式', options: opts([['通关', '通關'], ['2层业绩后退出', '2 層業績後退出'], ['3层业绩后退出', '3 層業績後退出']]), default: '通关' },
    { key: 'challenge_config', type: 'select', label: '挑戰配置', desc: '角色、鳴徽與事件的選擇（在 OneDragon 裡編輯）', source: 'hollowChallenge', default: '默认-专属空洞-艾莲' },
  ],
  suibian_temple: [
    { key: 'auto_manage_enabled', type: 'bool', label: '自動託管', default: true },
    { key: 'yum_cha_sin', type: 'bool', label: '飲茶仙', default: true },
    { key: 'yum_cha_sin_period_refresh', type: 'bool', label: '飲茶仙 - 委託刷新', default: true },
    { key: 'adventure_duration', type: 'select', label: '派遣 - 時長', options: SB_DURATION, default: 'HOUR_20' },
    { key: 'adventure_mission_1', type: 'select', label: '派遣 - 副本優先 1', options: SB_MISSIONS, default: 'RESEARCH_3_4' },
    { key: 'adventure_mission_2', type: 'select', label: '派遣 - 副本優先 2', options: SB_MISSIONS, default: 'RESEARCH_2_4' },
    { key: 'adventure_mission_3', type: 'select', label: '派遣 - 副本優先 3', options: SB_MISSIONS, default: 'RESEARCH_1_4' },
    { key: 'adventure_mission_4', type: 'select', label: '派遣 - 副本優先 4', options: SB_MISSIONS, default: 'COMMUNITY_3_4' },
    { key: 'craft_drag_times', type: 'int', label: '製造坊 - 最大下拉次數', desc: '跳過底部的低級商品', min: 0, max: 99, default: 10 },
    { key: 'good_goods_purchase_enabled', type: 'bool', label: '好物鋪購買', desc: '自動購買好物鋪裡的指定商品', default: false },
    { key: 'boo_box_purchase_enabled', type: 'bool', label: '邦巢 - 購買', desc: '自動刷新購買 S 級邦布（隨便觀 25 級後可用）', default: false },
    { key: 'boo_box_adventure_price', type: 'select', label: '邦巢 - 最低購買價格（遊歷）', options: SB_PRICE, default: 'S4', showIf: { key: 'boo_box_purchase_enabled', eq: true } },
    { key: 'boo_box_craft_price', type: 'select', label: '邦巢 - 最低購買價格（製造）', options: SB_PRICE, default: 'S4', showIf: { key: 'boo_box_purchase_enabled', eq: true } },
    { key: 'boo_box_sell_price', type: 'select', label: '邦巢 - 最低購買價格（售賣）', options: SB_PRICE, default: 'S4', showIf: { key: 'boo_box_purchase_enabled', eq: true } },
    { key: 'pawnshop_omnicoin_enabled', type: 'bool', label: '德豐大押 - 百寶通', default: true },
    { key: 'pawnshop_omnicoin_priority', type: 'order', label: '德豐大押 - 百寶通優先順序', options: SB_OMNICOIN, default: SB_OMNICOIN.map((x) => x[0]), showIf: { key: 'pawnshop_omnicoin_enabled', eq: true } },
    { key: 'pawnshop_crest_enabled', type: 'bool', label: '德豐大押 - 雲紋徽', default: true },
    { key: 'pawnshop_crest_priority', type: 'order', label: '德豐大押 - 雲紋徽優先順序', options: SB_CREST, default: SB_CREST.map((x) => x[0]), showIf: { key: 'pawnshop_crest_enabled', eq: true } },
    { key: 'pawnshop_crest_unlimited_denny_enabled', type: 'bool', label: '德豐大押 - 雲紋徽不限購丁尼', default: false, showIf: { key: 'pawnshop_crest_enabled', eq: true } },
  ],
  world_patrol: [
    { key: 'auto_battle', type: 'select', label: '自動戰鬥', source: 'autoBattle', default: '全配队通用' },
    { key: 'route_list', type: 'select', label: '路線名單', source: 'routeListsWithAll', default: '' },
    { key: 'ui_disappear_action', type: 'select', label: '界面消失處理方式', options: [['silent_fail', '靜默失敗'], ['restart_and_skip', '重開遊戲並跳過路線'], ['restart_and_retry', '重開遊戲並重試路線']], default: 'silent_fail' },
    { key: 'ui_disappear_seconds', type: 'int', label: '界面消失預警時間（秒）', min: 1, max: 999, default: 10 },
    { key: 'route_retry_times', type: 'int', label: '單條路線重試上限', min: 0, max: 99, default: 1 },
    { key: 'route_retry_action', type: 'select', label: '路線重試處理方式', options: [['skip_on_stuck_again', '若再次卡住則跳過脫困'], ['retry_on_stuck_again', '若再次卡住仍嘗試脫困']], default: 'skip_on_stuck_again' },
    { key: 'daily_loop_count', type: 'int', label: '鋤地每日循環次數', min: 1, max: 99, default: 1 },
    { key: 'loop_interval_seconds', type: 'int', label: '每輪最少佔用時長（秒，敵人刷新時間）', min: 0, max: 86400, default: 1800 },
  ],
  shiyu_defense: [
    { key: 'team_list', type: 'teamList', label: '配隊', desc: '每個預備編隊負責的弱點屬性，以及是否參與劇變節點', default: [] },
    { key: 'critical_max_node_idx', type: 'int', label: '劇變節點最多挑戰到第幾個', min: 1, max: 7, default: 7 },
  ],
};

// redemption_code 是全域設定（config\redemption_codes.yml），另外處理
const REDEMPTION = 'redemption_code';

/** 解析某個欄位的選項 [{ value, label }]（label 已轉繁體） */
function optionsFor(field, src) {
  const tw = (list) => list.map(([v, l]) => ({ value: v, label: toTw(String(l)) }));
  if (field.options) return tw(field.options);
  switch (field.source) {
    case 'teamsWithGame': return [{ value: -1, label: '遊戲內配隊' }, ...src.teams.map((t) => ({ value: t.value, label: toTw(t.label) }))];
    case 'teams': return src.teams.map((t) => ({ value: t.value, label: toTw(t.label) }));
    case 'agentNames': return [{ value: '随机', label: '隨機' }, ...src.agents.map((a) => ({ value: a.label, label: toTw(a.label) }))];
    case 'autoBattle': case 'lostVoidChallenge': case 'hollowChallenge': case 'lostVoidMissions': case 'hollowMissions':
      return src[field.source].map((v) => ({ value: v, label: toTw(v) }));
    case 'routeListsWithAll': return [{ value: '', label: '全部' }, ...src.routeLists.map((v) => ({ value: v, label: toTw(v) }))];
    case 'transport_random_play': case 'transport_coffee': return src[field.source].map((v) => ({ value: v, label: toTw(v) }));
    case 'sign': return src.sign.map((o) => ({ value: o.value, label: toTw(o.label) }));
    default: return [];
  }
}

const settingsFile = (root, idx, appId) => apps.appFile(root, idx, appId);
const redemptionFile = (root, sample = false) => path.join(root, 'config', `redemption_codes${sample ? '.sample' : ''}.yml`);

function hasSettings(appId) {
  return Boolean(SCHEMA[appId]) || appId === REDEMPTION;
}

/** 讀設定：{ fields: [{ ...定義, options }], values, agentChoices?, dmgTypes?, teams? } */
function readSettings(root, idx, appId) {
  if (appId === REDEMPTION) return readRedemption(root);
  const schema = SCHEMA[appId];
  if (!schema) throw new Error(`這個任務沒有可以在 ModHub 調整的設定：${appId}`);
  const src = readSources(root, idx);
  const doc = apps.readYaml(settingsFile(root, idx, appId)) || {};
  const fields = schema.map((f) => ({ ...f, options: optionsFor(f, src), default: defaultOf(f, src) }));
  const values = Object.fromEntries(fields.map((f) => [f.key, doc[f.key] !== undefined ? doc[f.key] : f.default]));
  const out = { appId, fields, values };
  if (schema.some((f) => f.type === 'agents')) {
    out.agentChoices = [...AGENT_TYPES.map((t) => ({ value: t, label: `（類型）${toTw(t)}` })), ...src.agents.map((a) => ({ value: a.value, label: toTw(a.label) }))];
  }
  if (schema.some((f) => f.type === 'teamList')) {
    out.dmgTypes = DMG_TYPES.map(([value, label]) => ({ value, label }));
    out.teams = src.teams.map((t) => ({ value: t.value, label: toTw(t.label) }));
  }
  return out;
}

/** 選項型欄位的預設值：定義的預設值在選項裡就用它，否則用第一個選項（例如傳送地點） */
function defaultOf(f, src) {
  if (f.type !== 'select') return f.default;
  const list = optionsFor(f, src);
  if (f.default !== undefined && (list.some((o) => o.value === f.default) || !list.length)) return f.default;
  return list[0]?.value ?? f.default ?? '';
}

/** 驗證一個欄位的值，回傳要寫入的值 */
function cleanValue(f, v, ctx) {
  switch (f.type) {
    case 'bool': return Boolean(v);
    case 'int': {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n)) throw new Error(`${f.label}要填數字`);
      return Math.max(f.min ?? 0, Math.min(f.max ?? 999999, n));
    }
    case 'select': {
      const hit = ctx.options.find((o) => o.value === v || String(o.value) === String(v));
      if (!hit) throw new Error(`${f.label}：不認得這個選項`);
      return hit.value;
    }
    case 'order': {
      const all = ctx.options.map((o) => o.value);
      const list = (Array.isArray(v) ? v : []).filter((x, i, a) => all.includes(x) && a.indexOf(x) === i);
      return [...list, ...all.filter((x) => !list.includes(x))];
    }
    case 'agents': {
      const allowed = new Set(ctx.agentChoices.map((o) => o.value));
      const list = (Array.isArray(v) ? v : []).slice(0, 3).map((x) => (x == null || x === '' ? null : String(x)));
      while (list.length < 3) list.push(null);
      for (const x of list) if (x != null && !allowed.has(x)) throw new Error(`${f.label}：不認得 ${x}`);
      return list;
    }
    case 'teamList': {
      const teamIdx = new Set(ctx.teams.map((t) => t.value));
      const dmg = new Set(DMG_TYPES.map((d) => d[0]));
      return (Array.isArray(v) ? v : []).slice(0, 20).map((t) => {
        const team_idx = Number(t?.team_idx);
        if (!teamIdx.has(team_idx)) throw new Error('配隊：不認得這個預備編隊');
        return { team_idx, for_critical: Boolean(t?.for_critical), weakness_list: [...new Set((Array.isArray(t?.weakness_list) ? t.weakness_list : []).filter((x) => dmg.has(x)))] };
      });
    }
    default: throw new Error(`不支援的欄位：${f.key}`);
  }
}

function saveYaml(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bak = `${file}.modhub-bak`;
  if (fs.existsSync(file) && !fs.existsSync(bak)) fs.copyFileSync(file, bak);
  fs.writeFileSync(`${file}.tmp`, yaml.dump(doc, { lineWidth: -1 }), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}

/** 寫設定：patch = { 欄位: 值 }，只接受定義表裡的欄位 */
function writeSettings(root, idx, appId, patch) {
  if (appId === REDEMPTION) return writeRedemption(root, patch);
  const cur = readSettings(root, idx, appId);
  const file = settingsFile(root, idx, appId);
  if (!fs.existsSync(path.dirname(path.dirname(file)))) throw new Error(`找不到帳號實例 ${String(idx).padStart(2, '0')} 的設定資料夾`);
  const doc = apps.readYaml(file) || {};
  for (const [key, v] of Object.entries(patch || {})) {
    const f = cur.fields.find((x) => x.key === key);
    if (!f) throw new Error(`這個任務沒有這個設定：${key}`);
    doc[key] = cleanValue(f, v, { options: f.options, agentChoices: cur.agentChoices || [], teams: cur.teams || [] });
  }
  saveYaml(file, doc);
  return readSettings(root, idx, appId);
}

// ---------- 兌換碼（全域：config\redemption_codes.yml 的 codes: { 兌換碼: 到期日 YYYYMMDD }） ----------

function codesOf(file, read = readYaml) {
  const c = read(file)?.codes;
  return c && typeof c === 'object' && !Array.isArray(c) ? Object.fromEntries(Object.entries(c).map(([k, v]) => [String(k), Number(v) || 0])) : {};
}

function readRedemption(root) {
  return { appId: REDEMPTION, sample: codesOf(redemptionFile(root, true)), user: codesOf(redemptionFile(root), apps.readYaml) };
}

/** patch = { user: { 兌換碼: YYYYMMDD } }：整份取代使用者自己的兌換碼 */
function writeRedemption(root, patch) {
  const user = {};
  for (const [code, dt] of Object.entries(patch?.user || {})) {
    const c = String(code).trim().toUpperCase();
    if (!/^[A-Z0-9]{4,32}$/.test(c)) throw new Error(`兌換碼格式不對：${code}`);
    const d = Number(dt);
    if (!/^\d{8}$/.test(String(d))) throw new Error(`到期日要填 8 位數字（例如 20261231）：${code}`);
    user[c] = d;
  }
  const file = redemptionFile(root);
  const doc = apps.readYaml(file) || {};
  doc.codes = user;
  saveYaml(file, doc);
  return readRedemption(root);
}

module.exports = { SCHEMA, REDEMPTION, hasSettings, readSources, readAgents, readTeams, readHollowMissions, readRouteLists, optionsFor, readSettings, writeSettings, cleanValue };
