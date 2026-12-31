// 三月七小助手（March7thAssistant）的任務清單與細項設定（讀寫 userdata\config.yaml）
// 欄位名稱、預設值與選項值與安裝目錄的 assets\config\config.example.yaml / instance_names.json 一致，顯示名稱轉繁體中文。
const fs = require('node:fs');
const path = require('node:path');
const m7a = require('./m7a.cjs');
const { toTw } = require('./characters.cjs');

const INSTANCE_TYPE_ORDER = ['拟造花萼（金）', '拟造花萼（赤）', '凝滞虚影', '侵蚀隧洞', '饰品提取', '历战余响'];
const REGULAR_INSTANCE_TYPES = ['拟造花萼（金）', '拟造花萼（赤）', '凝滞虚影', '侵蚀隧洞', '饰品提取'];
const INSTANCE_TYPE_LABELS = {
  '拟造花萼（金）': '擬造花萼（金）',
  '拟造花萼（赤）': '擬造花萼（赤）',
  '凝滞虚影': '凝滯虛影',
  '侵蚀隧洞': '侵蝕隧洞',
  '饰品提取': '飾品提取',
};
const REGULAR_INSTANCE_OPTS = REGULAR_INSTANCE_TYPES.map((v) => ({ value: v, label: INSTANCE_TYPE_LABELS[v] || v }));

const WEEKDAYS = [
  { value: 1, label: '週一' },
  { value: 2, label: '週二' },
  { value: 3, label: '週三' },
  { value: 4, label: '週四' },
  { value: 5, label: '週五' },
  { value: 6, label: '週六' },
  { value: 7, label: '週日' },
];

const TEAM_NUMBERS = Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `編隊 ${i + 1}` }));

/** 讀取安裝目錄的 assets\config\instance_names.json（每個副本類型的可選副本與掉落／對應角色） */
function loadInstanceCatalog(root) {
  const file = root ? path.join(root, 'assets', 'config', 'instance_names.json') : '';
  let raw = {};
  if (file && fs.existsSync(file)) {
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  }
  const catalog = {};
  for (const type of INSTANCE_TYPE_ORDER) {
    const entries = raw[type] && typeof raw[type] === 'object' ? Object.entries(raw[type]) : [];
    catalog[type] = entries.map(([name, drop]) => ({
      value: name,
      label: drop && name !== '无' ? `${toTw(name)}（${toTw(drop)}）` : toTw(name),
    }));
  }
  return catalog;
}

/** instance_names.json 原文 { 類型: { 副本: 掉落／角色 } }；讀不到回傳 null */
function readInstanceNames(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'assets', 'config', 'instance_names.json'), 'utf8')); } catch { return null; }
}

const opt = (value, label) => ({ value, label });

/**
 * 每個任務的定義：
 *   id: 任務識別碼
 *   name: 繁中名稱
 *   enableKey: config.yaml 的總開關欄位
 *   fields: 點 ⚙ 展開的欄位（bool / select / int / instanceName / range / powerPlan）
 */
const TASK_DEFS = [
  {
    id: 'power',
    name: '清理開拓力（體力副本）',
    enableKey: 'power_enable',
    fields: [
      { key: 'power_plan', type: 'powerPlan', label: '體力計畫（優先依序刷取）' },
      { key: 'power_plan_keep', type: 'bool', label: '執行後保留整份體力計畫', desc: '關閉時依剩餘次數更新並移除已完成項目' },
      { key: 'power_plan_continue', type: 'bool', label: '計畫完成後繼續刷預設副本' },
      { key: 'instance_type', type: 'select', label: '預設副本類型', options: REGULAR_INSTANCE_OPTS },
      { key: 'instance_names.拟造花萼（金）', type: 'instanceName', instanceType: '拟造花萼（金）', label: '擬造花萼（金）目標', showIf: { key: 'instance_type', eq: '拟造花萼（金）' } },
      { key: 'calyx_golden_preference', type: 'select', label: '花萼（金）偏好地區', showIf: { key: 'instance_type', eq: '拟造花萼（金）' }, options: [opt('Jarilo-VI', '雅利洛-VI'), opt('XianzhouLuofu', '仙舟「羅浮」'), opt('Penacony', '匹諾康尼')] },
      { key: 'instance_names.拟造花萼（赤）', type: 'instanceName', instanceType: '拟造花萼（赤）', label: '擬造花萼（赤）目標', showIf: { key: 'instance_type', eq: '拟造花萼（赤）' } },
      { key: 'instance_names.凝滞虚影', type: 'instanceName', instanceType: '凝滞虚影', label: '凝滯虛影目標', showIf: { key: 'instance_type', eq: '凝滞虚影' } },
      { key: 'instance_names.侵蚀隧洞', type: 'instanceName', instanceType: '侵蚀隧洞', label: '侵蝕隧洞目標', showIf: { key: 'instance_type', eq: '侵蚀隧洞' } },
      { key: 'instance_names.饰品提取', type: 'instanceName', instanceType: '饰品提取', label: '飾品提取目標', showIf: { key: 'instance_type', eq: '饰品提取' } },
      { key: 'build_target_enable', type: 'bool', label: '啟用遊戲內「培養目標」自動刷取' },
      { key: 'build_target_scheme', type: 'select', label: '培養目標辨識方案', showIf: { key: 'build_target_enable', eq: true }, options: [opt('instance', '依副本名稱辨識'), opt('drop', '依掉落素材辨識')] },
      { key: 'build_target_ornament_weekly_count', type: 'int', label: '培養目標每週飾品提取次數', min: 0, max: 7, showIf: { key: 'build_target_enable', eq: true } },
      { key: 'build_target_use_user_instance_when_only_erosion_and_ornament', type: 'bool', label: '僅剩隧洞與飾品時改刷手動預設副本', showIf: { key: 'build_target_enable', eq: true } },
      { key: 'use_reserved_trailblaze_power', type: 'bool', label: '使用後備開拓力' },
      { key: 'use_fuel', type: 'bool', label: '使用燃料' },
      { key: 'prefer_fuel_tickets', type: 'bool', label: '優先使用助燃券快速刷取' },
      { key: 'instance_team_enable', type: 'bool', label: '打副本時自動切換編隊' },
      { key: 'instance_team_number', type: 'select', label: '預設編隊編號', showIf: { key: 'instance_team_enable', eq: true }, options: TEAM_NUMBERS },
      { key: 'borrow_enable', type: 'bool', label: '使用支援角色' },
      { key: 'borrow_character_enable', type: 'bool', label: '強制使用指定支援角色', showIf: { key: 'borrow_enable', eq: true } },
      { key: 'tp_before_instance', type: 'bool', label: '進副本前先傳送至錨點' },
    ],
  },
  {
    id: 'echo_of_war',
    name: '歷戰餘響（週本）',
    enableKey: 'echo_of_war_enable',
    fields: [
      { key: 'instance_names.历战余响', type: 'instanceName', instanceType: '历战余响', label: '歷戰餘響副本' },
      { key: 'echo_of_war_start_day_of_week', type: 'select', label: '每週開始執行的星期', options: WEEKDAYS, desc: '該日之前會跳過歷戰餘響' },
    ],
  },
  {
    id: 'daily',
    name: '每日實訓',
    enableKey: 'daily_enable',
    fields: [
      { key: 'daily_material_enable', type: 'bool', label: '透過「合成材料」完成每日任務' },
      { key: 'daily_memory_one_enable', type: 'bool', label: '透過「回憶一」完成每日任務' },
    ],
  },
  {
    id: 'reward',
    name: '領取獎勵',
    enableKey: 'reward_enable',
    fields: [
      { key: 'reward_dispatch_enable', type: 'bool', label: '領取委託派遣獎勵' },
      { key: 'reward_mail_enable', type: 'bool', label: '領取郵件獎勵' },
      { key: 'reward_assist_enable', type: 'bool', label: '領取支援獎勵' },
      { key: 'reward_quest_enable', type: 'bool', label: '領取每日實訓獎勵' },
      { key: 'reward_srpass_enable', type: 'bool', label: '領取無名勳禮獎勵' },
      { key: 'reward_redemption_code_enable', type: 'bool', label: '領取兌換碼獎勵' },
      { key: 'reward_achievement_enable', type: 'bool', label: '領取成就獎勵' },
      { key: 'reward_message_enable', type: 'bool', label: '領取簡訊獎勵' },
    ],
  },
  {
    id: 'activity',
    name: '活動與雙倍掉落',
    enableKey: 'activity_enable',
    fields: [
      { key: 'activity_dailycheckin_enable', type: 'bool', label: '每日簽到活動（巡星之禮等）' },
      { key: 'activity_gardenofplenty_enable', type: 'bool', label: '花藏繁生（花萼雙倍）' },
      { key: 'activity_gardenofplenty_instance_type', type: 'select', label: '花藏繁生副本類型', showIf: { key: 'activity_gardenofplenty_enable', eq: true }, options: [opt('拟造花萼（金）', '擬造花萼（金）'), opt('拟造花萼（赤）', '擬造花萼（赤）')] },
      { key: 'activity_realmofthestrange_enable', type: 'bool', label: '異器盈界（隧洞雙倍）' },
      { key: 'activity_planarfissure_enable', type: 'bool', label: '位面分裂（飾品雙倍）' },
    ],
  },
  {
    id: 'relic_cleanup',
    name: '遺器清理與分解',
    enableKey: 'break_down_level_four_relicset',
    fields: [
      { key: 'weekly_relic_cleanup_day_of_week', type: 'select', label: '每週清理星期', options: WEEKDAYS },
      { key: 'weekly_relic_smart_discard_enable', type: 'bool', label: '清理時先智能棄置五星遺器並一併分解' },
      { key: 'relic_bag_cleanup_enable', type: 'bool', label: '副本遇遺器滿包時自動分解低星遺器' },
    ],
  },
  {
    id: 'asset_manager',
    name: '資產管理（每月兌換／光錐疊加）',
    enableKey: 'asset_manager_enable',
    fields: [
      { key: 'asset_self_molding_resin_enable', type: 'bool', label: '每月自動合成自塑塵脂' },
      { key: 'asset_ember_special_pass_enable', type: 'bool', label: '每月餘燼兌換「星軌專票」' },
      { key: 'asset_ember_regular_pass_enable', type: 'bool', label: '每月餘燼兌換「星軌通票」' },
      { key: 'asset_ember_tracks_of_destiny_enable', type: 'bool', label: '每月餘燼兌換「命運的足跡」' },
      { key: 'asset_lc3_star_superimpose_enable', type: 'bool', label: '三星光錐自動疊加' },
    ],
  },
  {
    id: 'currencywars',
    name: '貨幣戰爭（每週積分）',
    enableKey: 'currencywars_enable',
    fields: [
      { key: 'currencywars_type', type: 'select', label: '模式', options: [opt('normal', '標準博弈'), opt('overclock', '超頻博弈')] },
      { key: 'currencywars_rank_difficulty', type: 'select', label: '職級難度', options: [opt('current', '當前難度'), opt('lowest', '最低難度'), opt('highest', '最高難度'), opt('promotion_cap', '晉升點封頂檔（A4-6）')] },
      { key: 'currencywars_strategy', type: 'select', label: '策略陣容', options: [opt('default', '預設（按費用與星級）'), opt('s2_anaxa_high', '連擊那刻夏'), opt('s2_anaxa_a820', '那刻夏（A820）')] },
      { key: 'currencywars_unfinished_match', type: 'select', label: '未完成對局處理', options: [opt('restart', '結算後重新開局'), opt('resume', '繼續目前進度')] },
      { key: 'currencywars_time_limit', type: 'int', label: '單次時間上限（分鐘，0 不限時）', min: 0, max: 1440 },
      { key: 'currencywars_inmatch_guide', type: 'bool', label: '啟用局內推薦攻略陣容' },
      { key: 'currencywars_fast_mode', type: 'bool', label: '速通模式' },
      { key: 'currencywars_bonus_enable', type: 'bool', label: '領獎後執行位面飾品提取' },
    ],
  },
  {
    id: 'weekly_divergent',
    name: '差分宇宙（每週積分）',
    enableKey: 'weekly_divergent_enable',
    fields: [
      { key: 'weekly_divergent_type', type: 'select', label: '模式', options: [opt('cycle', '週期演算'), opt('normal', '常規演算')] },
      { key: 'weekly_divergent_level', type: 'int', label: '難度等級（1–6）', min: 1, max: 6 },
      { key: 'weekly_divergent_bonus_enable', type: 'bool', label: '領獎後執行飾品提取消耗沉浸器' },
      { key: 'weekly_divergent_stable_mode', type: 'bool', label: '低效能相容模式' },
      { key: 'divergent_auto_save_enable', type: 'bool', label: '探索成功後自動保存存檔' },
    ],
  },
  {
    id: 'universe',
    name: '模擬／差分宇宙（固定次數）',
    enableKey: 'universe_enable',
    fields: [
      { key: 'universe_category', type: 'select', label: '類型', options: [opt('divergent', '差分宇宙'), opt('universe', '模擬宇宙')] },
      { key: 'universe_frequency', type: 'select', label: '執行頻率', options: [opt('weekly', '每週'), opt('daily', '每天')] },
      { key: 'universe_count', type: 'int', label: '執行次數', min: 1, max: 100 },
      { key: 'divergent_type', type: 'select', label: '差分宇宙模式', showIf: { key: 'universe_category', eq: 'divergent' }, options: [opt('normal', '常規演算'), opt('cycle', '週期演算')] },
      { key: 'divergent_team_type', type: 'select', label: '差分宇宙隊伍類型', showIf: { key: 'universe_category', eq: 'divergent' }, options: [opt('终结技', '終結技'), opt('追击', '追擊'), opt('dot', 'dot'), opt('击破', '擊破'), opt('盾反', '盾反')] },
      { key: 'universe_bonus_enable', type: 'bool', label: '自動領取沉浸獎勵' },
    ],
  },
  {
    id: 'fight',
    name: '鋤大地（大世界清怪）',
    enableKey: 'fight_enable',
    fields: [
      { key: 'fight_team_enable', type: 'bool', label: '鋤大地時自動切換編隊' },
      { key: 'fight_team_number', type: 'select', label: '鋤大地編隊編號', showIf: { key: 'fight_team_enable', eq: true }, options: TEAM_NUMBERS },
      { key: 'fight_main_map', type: 'select', label: '優先星球', options: [opt('0', '不配置'), opt('1', '太空站'), opt('2', '雅利洛-VI'), opt('3', '仙舟「羅浮」'), opt('4', '匹諾康尼'), opt('5', '翁法羅斯')] },
      { key: 'fight_map_version', type: 'select', label: '地圖版本', options: [opt('不配置', '不配置'), opt('default', '預設（疾跑）'), opt('HuangQuan', '黃泉專用'), opt('reward', '獲得特殊物品')] },
      { key: 'fight_reward_enable', type: 'bool', label: '啟用特殊物品領取' },
    ],
  },
  {
    id: 'forgottenhall',
    name: '忘卻之庭（混沌回憶）',
    enableKey: 'forgottenhall_enable',
    fields: [
      { key: 'forgottenhall_stellar_enable', type: 'bool', label: '星啟模式' },
      { key: 'forgottenhall_level', type: 'range', label: '挑戰關卡範圍（1–12）', min: 1, max: 12 },
    ],
  },
  {
    id: 'purefiction',
    name: '虛構敘事',
    enableKey: 'purefiction_enable',
    fields: [
      { key: 'purefiction_stellar_enable', type: 'bool', label: '星啟模式' },
      { key: 'purefiction_level', type: 'range', label: '挑戰關卡範圍（1–4）', min: 1, max: 4 },
    ],
  },
  {
    id: 'apocalyptic',
    name: '末日幻影',
    enableKey: 'apocalyptic_enable',
    fields: [
      { key: 'apocalyptic_stellar_enable', type: 'bool', label: '星啟模式' },
      { key: 'apocalyptic_level', type: 'range', label: '挑戰關卡範圍（1–4）', min: 1, max: 4 },
    ],
  },
];

// 全域執行設定欄位（顯示在任務清單上方）
const GLOBAL_FIELDS = [
  { key: 'after_finish', type: 'select', label: '完成後動作', options: m7a.AFTER_FINISH },
  { key: 'auto_battle_detect_enable', type: 'bool', label: '自動戰鬥與二倍速檢測' },
  { key: 'auto_set_resolution_enable', type: 'bool', label: '自動調整遊戲解析度' },
  { key: 'log_overlay_enable', type: 'bool', label: '遊戲內顯示即時日誌浮窗' },
  { key: 'pause_after_success', type: 'bool', label: '完成後暫停視窗' },
  { key: 'exit_after_failure', type: 'bool', label: '失敗後直接退出' },
];

const FIELD_MAP = new Map();
for (const f of GLOBAL_FIELDS) FIELD_MAP.set(f.key, f);
for (const t of TASK_DEFS) {
  FIELD_MAP.set(t.enableKey, { key: t.enableKey, type: 'bool', label: t.name });
  for (const f of t.fields) FIELD_MAP.set(f.key, f);
}

function getNested(doc, key) {
  if (!key.includes('.')) return doc[key];
  const [a, b] = key.split('.');
  return doc[a] && typeof doc[a] === 'object' ? doc[a][b] : undefined;
}

function setNested(doc, key, val) {
  if (!key.includes('.')) {
    doc[key] = val;
    return;
  }
  const [a, b] = key.split('.');
  if (!doc[a] || typeof doc[a] !== 'object') doc[a] = {};
  doc[a][b] = val;
}

function sanitizeValue(def, val, catalog) {
  if (def.type === 'bool') return Boolean(val);
  if (def.type === 'int') {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n)) throw new Error(`${def.label} 需要是數字`);
    return Math.max(def.min ?? 0, Math.min(def.max ?? 99999, n));
  }
  if (def.type === 'select') {
    const hit = def.options.find((o) => String(o.value) === String(val));
    if (!hit) throw new Error(`${def.label} 的選項無效`);
    return hit.value;
  }
  if (def.type === 'instanceName') {
    const list = catalog[def.instanceType] || [];
    const s = String(val || '');
    if (list.length && !list.some((o) => o.value === s)) throw new Error(`${def.label} 找不到副本「${s}」`);
    return s;
  }
  if (def.type === 'range') {
    if (!Array.isArray(val) || val.length !== 2) throw new Error(`${def.label} 格式不正確`);
    const a = Math.max(def.min, Math.min(def.max, Math.round(Number(val[0]) || def.min)));
    const b = Math.max(a, Math.min(def.max, Math.round(Number(val[1]) || def.max)));
    return [a, b];
  }
  if (def.type === 'powerPlan') {
    if (!Array.isArray(val)) throw new Error('體力計畫格式不正確');
    const out = [];
    for (const row of val.slice(0, 50)) {
      if (!Array.isArray(row) || row.length < 3) continue;
      const type = String(row[0] || '');
      const name = String(row[1] || '');
      const times = Math.max(1, Math.min(999, Math.round(Number(row[2]) || 1)));
      if (!REGULAR_INSTANCE_TYPES.includes(type)) continue;
      if (!name || name === '无') continue;
      out.push([type, name, times]);
    }
    return out;
  }
  return val;
}

/** 讀取全部任務、細項欄位定義、目前值與副本目錄 */
function readAll(root) {
  const r = m7a.readYamlDoc(root);
  const catalog = loadInstanceCatalog(root);
  if (!r.exists || !r.doc) {
    return { exists: r.exists, file: r.file, error: r.error || '', tasks: [], globalFields: GLOBAL_FIELDS, values: {}, catalog, gamePath: '' };
  }
  const values = {};
  for (const [k] of FIELD_MAP) values[k] = getNested(r.doc, k);
  const tasks = TASK_DEFS.map((t) => ({
    id: t.id,
    name: t.name,
    enableKey: t.enableKey,
    enabled: Boolean(r.doc[t.enableKey]),
    fields: t.fields.map((f) => (f.type === 'instanceName' ? { ...f, options: catalog[f.instanceType] || [] } : f)),
  }));
  return {
    exists: true,
    file: r.file,
    error: '',
    tasks,
    globalFields: GLOBAL_FIELDS,
    values,
    catalog,
    instanceTypes: REGULAR_INSTANCE_OPTS,
    gamePath: typeof r.doc.game_path === 'string' ? r.doc.game_path : '',
  };
}

/** 批次更新 config.yaml（只更新白名單內的欄位，首次寫入前備份 .modhub-bak） */
function patchSettings(root, patch) {
  const r = m7a.readYamlDoc(root);
  if (!r.exists || !r.doc) throw new Error(r.error || '找不到 config.yaml：請先開啟一次「March7th Launcher.exe」產生設定檔');
  const catalog = loadInstanceCatalog(root);
  let changed = false;
  for (const [k, rawVal] of Object.entries(patch || {})) {
    const def = FIELD_MAP.get(k);
    if (!def) continue;
    const next = sanitizeValue(def, rawVal, catalog);
    const prev = getNested(r.doc, k);
    if (JSON.stringify(prev) !== JSON.stringify(next)) {
      setNested(r.doc, k, next);
      changed = true;
    }
  }
  if (changed) m7a.writeYamlDoc(r.file, r.doc);
  return readAll(root);
}

module.exports = {
  TASK_DEFS,
  GLOBAL_FIELDS,
  REGULAR_INSTANCE_TYPES,
  loadInstanceCatalog,
  readInstanceNames,
  readAll,
  patchSettings,
};
