// 從 HoYoLAB 同步養成進度與背包材料（星鐵、絕區零、原神）
//
// 星鐵：HoYoLAB「遊戲工具 → 素材計算」（/event/rpgcultivate）
//   avatar/list            擁有的角色與等級
//   calc/avatar/detail     技能等級、已點亮的行跡、裝備的光錐
//   calc/compute           素材計算；回應裡的 user_owns_materials 是相關素材的實際持有數量
// 絕區零：HoYoLAB「戰績」（/event/game_record_zzz）
//   avatar/basic           擁有的代理人與等級
//   avatar/info            技能等級（含核心技）、裝備的音擎
// 絕區零背包：HoYoLAB「養成計算器」（/event/nap_cultivate_tool，先 badge 登入取得 e_nap_token）
//   avatar_calc            養成計算；回應的 user_owns_materials 是相關素材的持有數量（只列持有 > 0 的）
// 原神：HoYoLAB「養成計算器」（/event/e20200928calculate，需在 HoYoLAB 開啟養成計算器的同步）
//   v1/sync/avatar/list    擁有的角色與等級
//   v1/sync/avatar/detail  天賦等級、裝備的武器
//   v1/avatar/skill_list   角色可升級的天賦（計算背包用）
//   v3/batch_compute       素材計算；overall_consume 的 num - lack_num = 持有數量（夠用時 lack_num = 0，記成「至少 num」）
// 都是用 ModHub 已登入的 HoYoLAB 分區呼叫，不另外保存任何憑證
const calc = require('./calc.cjs');

const HSR = 'https://sg-act-public-api.hoyolab.com/event/rpgcultivate';
const HSR_ALT = 'https://sg-public-api.hoyolab.com/event/rpgcultivate';
const ZZZ = 'https://sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz';
const ZZZ_CULT = 'https://sg-act-public-api.hoyolab.com/event/nap_cultivate_tool/user';
const ZZZ_BADGE_LOGIN = 'https://sg-act-public-api.hoyolab.com/common/badge/v1/login/account';
/** 養成計算器頁面（在隱藏視窗開這頁，請求才帶得到它的 Cookie） */
const ZZZ_CULT_PAGE = 'https://act.hoyolab.com/zzz/gt/character-builder-h/index.html';
const GI = 'https://sg-public-api.hoyolab.com/event/e20200928calculate';
/** 原神養成計算器頁面 */
const GI_CALC_PAGE = 'https://act.hoyolab.com/ys/event/calculator-sea/index.html';
// 一次 batch_compute 送幾個角色
const GI_BATCH = 8;

// 絕區零戰績的 skill_type → ModHub 技能 id
const ZZZ_SKILL = { 0: 'basic', 1: 'special', 2: 'dodge', 3: 'chain', 5: 'core', 6: 'assist' };
// 養成計算器的技能上限：一般技能 12、核心技（5）7
const ZZZ_CALC_SKILLS = [[0, 12], [1, 12], [2, 12], [3, 12], [5, 7], [6, 12]];
// 每次 avatar_calc 之間的間隔：官方對這個接口限流比星鐵嚴
const ZZZ_CALC_DELAY_MS = 900;

// ---------------- 純函式：把官方資料轉成 ModHub 的「目前進度」 ----------------

/** 星鐵角色：detail → { level, skills: {pointXX: lvl}, nodes: [pointXX] } */
function hsrCharacterProgress(model, detail) {
  const level = Number(detail.avatar?.cur_level) || 1;
  const all = [...(detail.skills || []), ...(detail.skills_other || []), ...(detail.skills_servant || []), ...(detail.skills_special || [])];
  const byAnchor = new Map(all.map((s) => [String(s.anchor || '').toLowerCase(), s]));
  const skills = {};
  for (const sk of model.skills) {
    const s = byAnchor.get(sk.id);
    if (s) skills[sk.id] = Math.max(sk.minLevel, Number(s.cur_level) || sk.minLevel);
  }
  const nodes = model.nodes.filter((n) => {
    const s = byAnchor.get(n.id);
    return s && (s.progress === 'Learned' || Number(s.cur_level) >= 1);
  }).map((n) => n.id);
  return { level, stage: calc.minStageForLevel(model, level), skills, nodes };
}

/** 絕區零代理人：info → { level, skills } */
function zzzCharacterProgress(model, info) {
  const level = Number(info.level) || 1;
  const skills = {};
  for (const s of info.skills || []) {
    const id = ZZZ_SKILL[s.skill_type];
    const sk = model.skills.find((x) => x.id === id);
    if (sk) skills[id] = Math.min(sk.maxLevel, Math.max(sk.minLevel, Number(s.level) || sk.minLevel));
  }
  return { level, stage: calc.minStageForLevel(model, level), skills, nodes: [] };
}

/** 武器 / 光錐 / 音擎：只有等級 */
function weaponProgress(model, level) {
  const lv = Math.max(1, Math.min(model.maxLevel, Number(level) || 1));
  return { level: lv, stage: calc.minStageForLevel(model, lv), skills: {}, nodes: [] };
}

/** 絕區零 avatar_calc 的請求：代理人（與音擎）從 1 級養到滿，涵蓋它會用到的全部素材 */
function zzzCalcBody(avatarId, weaponId) {
  const body = {
    avatar_id: String(avatarId),
    avatar_level: 60,
    avatar_current_level: 1,
    avatar_current_promotes: 0,
    skills: ZZZ_CALC_SKILLS.map(([skill_type, level]) => ({ skill_type, level, init_level: 1 })),
  };
  if (weaponId) body.weapon_info = { weapon_id: String(weaponId), weapon_level: 60, weapon_promotes: 0, weapon_init_level: 0 };
  return body;
}

/**
 * 把一次 avatar_calc 的結果併進背包：有列出的取持有數（多次計算取最大）；
 * 計算用到、但 user_owns_materials 沒列出的素材就是持有 0（官方只列持有 > 0 的）
 */
function addZzzOwned(inventory, data) {
  const owns = data?.user_owns_materials;
  const entries = Array.isArray(owns)
    ? owns.map((x) => [x?.id ?? x?.item_id, x?.num ?? x?.cnt ?? x?.count])
    : Object.entries(owns || {});
  for (const [id, n] of entries) {
    if (id == null) continue;
    inventory[String(id)] = Math.max(inventory[String(id)] || 0, Number(n) || 0);
  }
  for (const key of ['avatar_consume', 'skill_consume', 'weapon_consume']) {
    for (const m of data?.[key] || []) {
      const id = m?.id ?? m?.item_id;
      if (id != null && inventory[String(id)] === undefined) inventory[String(id)] = 0;
    }
  }
}

/** 養成計算器的登入：用登入中的帳號換這個角色的票（放在 cookie 裡） */
const badgeLogin = (role, gameBiz, fetchJson) => fetchJson(ZZZ_BADGE_LOGIN, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ game_biz: gameBiz, lang: 'zh-tw', region: role.region, uid: role.uid }),
});

/**
 * 絕區零背包：badge 登入後，對每個養成目標呼叫一次 avatar_calc，合併各次回傳的持有數量
 * 音擎需要掛在某個代理人底下計算：依序和養成目標的代理人配對，代理人不夠時用 fallbackAvatarId
 * @returns { inventory, error }（個別計算失敗時繼續，error 是第一個錯誤）
 */
async function zzzInventory({ role, cultFetchJson, charIds, weaponIds, fallbackAvatarId, onProgress, sleep }) {
  const headers = { 'Content-Type': 'application/json', 'x-rpc-cultivate_source': 'pc', 'x-rpc-is_teaser': '1' };
  const login = await badgeLogin(role, 'nap_global', cultFetchJson);
  if (login.retcode !== 0) throw apiError('養成計算器登入', login, '絕區零');
  const q = new URLSearchParams({ uid: role.uid, region: role.region });
  const inventory = {};
  const errors = [];
  const total = Math.max(charIds.length, weaponIds.length);
  for (let i = 0; i < total; i++) {
    const avatarId = charIds[i] || fallbackAvatarId;
    if (!avatarId) { errors.push('沒有可以用來計算音擎的代理人'); break; }
    if (i) await sleep(ZZZ_CALC_DELAY_MS);
    onProgress?.(`讀取背包 ${i + 1}/${total}`);
    const req = { method: 'POST', headers, body: JSON.stringify(zzzCalcBody(avatarId, weaponIds[i])) };
    let j;
    try {
      j = await cultFetchJson(`${ZZZ_CULT}/avatar_calc?${q}`, req);
      // 被限流等暫時錯誤：等一下再試一次（登入失效不重試）
      if (j.retcode !== 0 && j.retcode !== -100) { await sleep(ZZZ_CALC_DELAY_MS * 2); j = await cultFetchJson(`${ZZZ_CULT}/avatar_calc?${q}`, req); }
    } catch (e) { errors.push(e.message); continue; }
    if (j.retcode !== 0) {
      errors.push(apiError('養成計算器', j, '絕區零').message);
      if (j.retcode === -100) break;
      continue;
    }
    addZzzOwned(inventory, j.data);
  }
  return { inventory, error: errors[0] || '' };
}

/**
 * 套用同步結果：目前進度換成官方資料；目標若比目前低就跟著拉高（normalizeConfig 會處理）
 */
function applyProgress(model, cfg, cur, { exactStage = false } = {}) {
  // HoYoLAB 只給等級，剛好在突破前上限（例如 70 級）時分不出突破了沒：等級沒變就留著使用者自己調過的
  if (!exactStage && Number(cfg.cur?.level) === cur.level) cur = { ...cur, stage: Math.max(cur.stage, Number(cfg.cur.stage) || 0) };
  return calc.normalizeConfig(model, { ...cfg, cur: { ...cfg.cur, ...cur, skills: { ...cfg.cur.skills, ...cur.skills } }, tgt: cfg.tgt });
}

// ---------------- 呼叫官方 API ----------------

/** 官方 API 的錯誤訊息；-100 = 登入失效，直接告訴使用者去哪裡重新登入 */
function apiError(where, j, game, hint = '') {
  const loginAt = game === '原神' ? '「養成計算」左上' : '「抽卡紀錄 → 官方帳號」';
  if (j?.retcode === -100) return new Error(`HoYoLAB ${where}：登入已失效（-100），請到${game}的${loginAt}登出，再重新登入`);
  if (j?.retcode === -502002) return new Error(`HoYoLAB ${where}：還沒開啟養成計算器的同步（-502002），請先在 HoYoLAB「養成計算器」開啟一次同步`);
  return new Error(`HoYoLAB ${where}：${j?.retcode} ${j?.message || ''}${hint}`);
}

async function hsrSync({ roles, fetchJson, entries, modelOf, onProgress }) {
  const role = roles[0];
  const q = new URLSearchParams({ game: 'hkrpg', game_biz: 'hkrpg_global', badge_region: role.region, badge_uid: role.uid });
  const get = async (p, extra = {}) => {
    const j = await fetchJson(`${HSR}${p}?${new URLSearchParams({ ...Object.fromEntries(q), ...extra })}`);
    if (j.retcode !== 0) throw apiError(p, j, '星鐵');
    return j.data;
  };
  const post = async (p, body) => {
    const pq = new URLSearchParams({ ...Object.fromEntries(q), t: String(Date.now()) });
    const reqInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-rpc-lang': 'zh-tw',
        'x-rpc-lrsag': '',
        Origin: 'https://act.hoyolab.com',
        Referer: 'https://act.hoyolab.com/',
      },
      body: JSON.stringify({ ...body, uid: role.uid, region: role.region, game: 'hkrpg' }),
    };
    let j = await fetchJson(`${HSR}${p}?${pq}`, reqInit);
    if (j.retcode === -100) j = await fetchJson(`${HSR_ALT}${p}?${pq}`, reqInit);
    if (j.retcode !== 0) throw apiError(p, j, '星鐵');
    return j.data;
  };

  const avatars = new Map(((await get('/avatar/list')).avatars || []).map((a) => [String(a.item_id), a]));
  const lcs = new Map(((await get('/equipment/list').catch(() => ({ list: [] }))).list || []).map((e) => [String(e.item_id), e]));
  const out = [];
  const inventory = {};
  const computeErrors = [];
  const equipped = new Map(); // 光錐 id → 最高等級（從角色身上裝備的光錐）
  const addOwned = (map) => {
    if (!map) return;
    if (Array.isArray(map)) {
      for (const x of map) {
        const id = x?.item_id ?? x?.id;
        if (id != null) inventory[String(id)] = Math.max(inventory[String(id)] || 0, Number(x.num ?? x.count ?? x.cnt) || 0);
      }
      return;
    }
    for (const [id, n] of Object.entries(map)) inventory[id] = Math.max(inventory[id] || 0, Number(n) || 0);
  };

  for (const e of entries.filter((x) => x.kind === 'character')) {
    const itemId = Number(e.id) || e.id;
    const a = avatars.get(String(e.id));
    if (!a?.is_own) {
      out.push({ key: e.key, status: 'not-owned' });
      // 未擁有（例如預先刷素材）：只要 HoYoLAB 已有該角色，仍嘗試呼叫 calc/compute 取得背包持有量
      if (a) {
        try {
          const curLv = Number(e.cur?.level) || 1;
          const tgtLv = Math.max(curLv, Number(e.tgt?.level) || 80);
          const c = await post('/calc/compute', { avatar: { item_id: itemId, cur_level: curLv, target_level: tgtLv }, skill_list: [] });
          addOwned(c?.user_owns_materials);
        } catch (err) { computeErrors.push(err.message); }
      }
      continue;
    }
    onProgress?.(`讀取 ${a.item_name}`);
    const model = await modelOf(e);
    const d = await get('/calc/avatar/detail', { item_id: e.id, change_target_level: 0 });
    const cur = hsrCharacterProgress(model, d);
    const cfg = applyProgress(model, e, cur);
    out.push({ key: e.key, status: 'ok', cfg });
    if (d.equipment?.item_id) equipped.set(String(d.equipment.item_id), Math.max(equipped.get(String(d.equipment.item_id)) || 0, Number(d.equipment.cur_level) || 1));
    // 背包：用目前 → 目標算一次，官方會回傳相關素材的持有數量
    const all = [...(d.skills || []), ...(d.skills_other || []), ...(d.skills_servant || []), ...(d.skills_special || [])];
    const skillList = all.map((s) => {
      const key = String(s.anchor || '').toLowerCase();
      const tgt = cfg.tgt.skills[key] ?? (cfg.tgt.nodes.includes(key) ? 1 : Number(s.cur_level) || 0);
      return { item_id: Number(s.point_id) || s.point_id, cur_level: Number(s.cur_level) || 0, target_level: Math.max(Number(s.cur_level) || 0, Number(tgt) || 0) };
    }).filter((s) => s.target_level > s.cur_level);
    try {
      const c = await post('/calc/compute', { avatar: { item_id: itemId, cur_level: cfg.cur.level, target_level: Math.max(cfg.cur.level, cfg.tgt.level) }, skill_list: skillList });
      addOwned(c?.user_owns_materials);
    } catch (err) { computeErrors.push(err.message); }
  }

  for (const e of entries.filter((x) => x.kind === 'weapon')) {
    const itemId = Number(e.id) || e.id;
    const model = await modelOf(e);
    const lv = equipped.get(String(e.id)) || Number(lcs.get(String(e.id))?.cur_level) || null;
    if (lv && lv > 1) out.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, weaponProgress(model, lv)) });
    else out.push({ key: e.key, status: 'unknown' });
    try {
      const c = await post('/calc/compute', { equipment: { item_id: itemId, cur_level: lv || 1, target_level: model.maxLevel } });
      addOwned(c?.user_owns_materials);
    } catch (err) { computeErrors.push(err.message); }
  }
  return { results: out, inventory, inventoryError: computeErrors[0] || '', role: { uid: role.uid, name: role.name, server: role.server } };
}

/**
 * cultFetchJson：在養成計算器頁面裡發請求（有它才同步背包）；pageError：頁面開不了的原因（只影響背包）
 */
async function zzzSync({ roles, fetchJson, entries, modelOf, onProgress, cultFetchJson, pageError = '', sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const role = roles[0];
  const q = (extra = {}) => new URLSearchParams({ server: role.region, role_id: role.uid, ...extra });
  const basic = await fetchJson(`${ZZZ}/avatar/basic?${q()}`);
  if (basic.retcode !== 0) throw apiError('戰績', basic, '絕區零', '（請確認 HoYoLAB 戰績設為公開或已綁定角色）');
  const owned = new Map((basic.data?.avatar_list || []).map((a) => [String(a.id), a]));
  const charEntries = entries.filter((x) => x.kind === 'character');
  const ids = charEntries.map((e) => String(e.id)).filter((id) => owned.has(id));
  const infos = new Map();
  for (let i = 0; i < ids.length; i += 8) {
    onProgress?.(`讀取代理人 ${i + 1}–${Math.min(ids.length, i + 8)}`);
    // id_list[] 的中括號要保留原樣（編碼成 %5B%5D 官方會回 -400005 參數錯誤）
    const p = `${q({ need_wiki: 'false' })}&${ids.slice(i, i + 8).map((id) => `id_list[]=${encodeURIComponent(id)}`).join('&')}`;
    const j = await fetchJson(`${ZZZ}/avatar/info?${p}`);
    if (j.retcode !== 0) throw apiError('戰績', j, '絕區零');
    for (const a of j.data?.avatar_list || []) infos.set(String(a.id), a);
  }
  const out = [];
  const weapons = new Map(); // 音擎 id → 最高等級
  for (const e of charEntries) {
    const info = infos.get(String(e.id));
    if (!info) { out.push({ key: e.key, status: owned.has(String(e.id)) ? 'unknown' : 'not-owned' }); continue; }
    const model = await modelOf(e);
    out.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, zzzCharacterProgress(model, info)) });
    if (info.weapon?.id) weapons.set(String(info.weapon.id), Math.max(weapons.get(String(info.weapon.id)) || 0, Number(info.weapon.level) || 1));
  }
  for (const e of entries.filter((x) => x.kind === 'weapon')) {
    const lv = weapons.get(String(e.id));
    if (!lv) { out.push({ key: e.key, status: 'unknown' }); continue; }
    const model = await modelOf(e);
    out.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, weaponProgress(model, lv)) });
  }

  // 背包：養成目標的代理人（含還沒擁有的）與音擎各算一次
  let inventory = {};
  let inventoryError = pageError;
  if (cultFetchJson) {
    const uniq = (kind) => [...new Set(entries.filter((x) => x.kind === kind).map((x) => String(x.id)))];
    try {
      const r = await zzzInventory({ role, cultFetchJson, charIds: uniq('character'), weaponIds: uniq('weapon'), fallbackAvatarId: [...owned.keys()][0], onProgress, sleep });
      inventory = r.inventory;
      inventoryError = r.error;
    } catch (e) {
      inventoryError = e.message;
    }
  }
  return { results: out, inventory, inventoryError, role: { uid: role.uid, name: role.name, server: role.server }, ownedIds: [...owned.keys()] };
}

// ---------------- 原神 ----------------

/** HoYoLAB 的角色 id：旅行者在 nanoka 是 10000005-2 這種「id-元素」，HoYoLAB 只用前半 */
const giAvatarId = (id) => String(id).split('-')[0];
const isGiTraveler = (id) => /^1000000[57](-|$)/.test(String(id));

/** 可升級的天賦（排除固有天賦與衝刺：max_level 1） */
const giLevelable = (list) => (list || []).filter((s) => Number(s.max_level) > 1);

/** 原神角色：sync/avatar/detail → { level, skills } */
function giCharacterProgress(model, level, detail, { idOnly = false } = {}) {
  const lv = Number(level) || 1;
  const talents = giLevelable(detail?.skill_list);
  const skills = {};
  model.skills.forEach((sk, i) => {
    // 先用技能 id 對，對不到就依順序（普攻、元素戰技、元素爆發）
    // 旅行者每個元素各有一套天賦，官方只回目前元素的：不能依順序套到別的元素
    const t = talents.find((x) => String(x.id) === sk.id) || (idOnly ? null : talents[i]);
    if (t) skills[sk.id] = Math.min(sk.maxLevel, Math.max(sk.minLevel, Number(t.level_current) || sk.minLevel));
  });
  return { level: lv, stage: calc.minStageForLevel(model, lv), skills, nodes: [] };
}

/**
 * 把一次 batch_compute 的結果併進背包：缺的素材 持有 = num - lack_num；
 * 不缺的（lack_num 0）只知道持有 ≥ num，記成 num（計算時用的是全滿需求，所以夠用的判斷不會錯）
 * 多次計算取最大
 * atLeast：只知道下限的 id（之後某次計算缺料、得到確切數量就移除）
 */
function addGiOwned(inventory, data, atLeast = new Set(), exact = new Set()) {
  for (const m of data?.overall_consume || []) {
    const id = m?.id;
    if (id == null) continue;
    const num = Number(m.num) || 0;
    const lack = Number(m.lack_num) || 0;
    const owned = Math.max(0, num - lack);
    if (lack > 0) { exact.add(String(id)); atLeast.delete(String(id)); }
    else if (!exact.has(String(id))) atLeast.add(String(id));
    inventory[String(id)] = Math.max(inventory[String(id)] || 0, owned);
  }
}

/** batch_compute 的單一項目：角色從 1 級養到 90、天賦 1→10；可以順便帶一把武器（1 級 → 滿級） */
function giCalcItem({ avatarId, curLevel = 1, tgtLevel = 90, talents = [], weapon = null }) {
  const item = {
    avatar_id: Number(avatarId),
    avatar_level_current: curLevel,
    avatar_level_target: tgtLevel,
    skill_list: talents.map((t) => ({ id: Number(t.group_id || t.id), level_current: 1, level_target: Number(t.max_level) || 10 })),
  };
  if (weapon) item.weapon = { id: Number(weapon.id), level_current: 1, level_target: weapon.maxLevel || 90 };
  return item;
}

async function giSync({ roles, fetchJson, entries, modelOf, onProgress }) {
  const role = roles[0];
  const base = { uid: role.uid, region: role.region, lang: 'zh-tw' };
  const headers = { 'Content-Type': 'application/json', 'x-rpc-lang': 'zh-tw' };
  const post = async (p, body, where) => {
    const j = await fetchJson(`${GI}${p}`, { method: 'POST', headers, body: JSON.stringify({ ...body, ...base }) });
    if (j.retcode !== 0) throw apiError(where, j, '原神');
    return j.data;
  };
  const get = async (p, params, where) => {
    const j = await fetchJson(`${GI}${p}?${new URLSearchParams({ ...params, ...base })}`);
    if (j.retcode !== 0) throw apiError(where, j, '原神');
    return j.data;
  };

  // 擁有的角色
  onProgress?.('讀取角色清單');
  const owned = new Map();
  for (let page = 1; page <= 10; page++) {
    const d = await post('/v1/sync/avatar/list', { element_attr_ids: [], weapon_cat_ids: [], page, size: 100 }, '養成計算器');
    const list = d?.list || [];
    for (const a of list) owned.set(String(a.id), a);
    if (list.length < 100) break;
  }

  const out = [];
  const weapons = new Map(); // 武器 id → 最高等級（角色身上裝備的）
  const charEntries = entries.filter((x) => x.kind === 'character');
  const detailCache = new Map();
  for (const e of charEntries) {
    const aid = giAvatarId(e.id);
    const a = owned.get(aid);
    if (!a) { out.push({ key: e.key, status: 'not-owned' }); continue; }
    onProgress?.(`讀取 ${a.name || e.id}`);
    let d = detailCache.get(aid);
    if (!d) { d = await get('/v1/sync/avatar/detail', { avatar_id: aid }, '角色詳情'); detailCache.set(aid, d); }
    const model = await modelOf(e);
    out.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, giCharacterProgress(model, a.level_current, d, { idOnly: isGiTraveler(aid) })) });
    if (d?.weapon?.id) weapons.set(String(d.weapon.id), Math.max(weapons.get(String(d.weapon.id)) || 0, Number(d.weapon.level_current) || 1));
  }
  const weaponEntries = entries.filter((x) => x.kind === 'weapon');
  for (const e of weaponEntries) {
    const lv = weapons.get(String(e.id));
    if (!lv) { out.push({ key: e.key, status: 'unknown' }); continue; }
    const model = await modelOf(e);
    out.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, weaponProgress(model, lv)) });
  }

  // 背包：養成目標的角色（含還沒擁有的；旅行者略過）與武器，算全滿需求，從缺少數量推回持有數
  const inventory = {};
  const atLeast = new Set();
  const exact = new Set();
  const errors = [];
  try {
    const ids = [...new Set(charEntries.map((e) => giAvatarId(e.id)).filter((id) => !isGiTraveler(id)))];
    const weaponList = [];
    for (const e of weaponEntries) {
      if (weaponList.some((w) => w.id === String(e.id))) continue;
      const model = await modelOf(e).catch(() => null);
      weaponList.push({ id: String(e.id), maxLevel: model?.maxLevel || 90 });
    }
    const items = [];
    for (const id of ids) {
      let talents = [];
      try { talents = giLevelable((await get('/v1/avatar/skill_list', { avatar_id: id }, '天賦清單'))?.list); } catch (err) { errors.push(err.message); }
      items.push(giCalcItem({ avatarId: id, talents, weapon: weaponList[items.length] || null }));
    }
    // 武器比角色多：掛在已擁有的角色上（角色本身不升級）
    const fallback = [...owned.values()][0];
    for (let i = items.length; i < weaponList.length; i++) {
      if (!fallback) { errors.push('沒有可以用來計算武器的角色'); break; }
      const lv = Number(fallback.level_current) || 1;
      items.push(giCalcItem({ avatarId: fallback.id, curLevel: lv, tgtLevel: lv, weapon: weaponList[i] }));
    }
    for (let i = 0; i < items.length; i += GI_BATCH) {
      onProgress?.(`讀取背包 ${Math.min(items.length, i + GI_BATCH)}/${items.length}`);
      try {
        const d = await post('/v3/batch_compute', { items: items.slice(i, i + GI_BATCH) }, '素材計算');
        if (d && d.has_user_info === false) { errors.push('HoYoLAB 沒有回傳背包資料（請確認養成計算器已開啟同步）'); continue; }
        addGiOwned(inventory, d, atLeast, exact);
      } catch (err) { errors.push(err.message); }
    }
  } catch (err) {
    errors.push(err.message);
  }
  return { results: out, inventory, atLeast: [...atLeast], inventoryError: errors[0] || '', role: { uid: role.uid, name: role.name, server: role.server } };
}

module.exports = { badgeLogin, giSync, giCharacterProgress, addGiOwned, giCalcItem, giAvatarId, GI_CALC_PAGE, hsrSync, zzzSync, zzzInventory, zzzCalcBody, addZzzOwned, hsrCharacterProgress, zzzCharacterProgress, weaponProgress, applyProgress, ZZZ_SKILL, ZZZ_CULT_PAGE };
