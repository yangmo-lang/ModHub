// 戰績：角色狀況與深淵類挑戰紀錄
//
// 星鐵：HoYoLAB 戰績（bbs-api-os.hoyolab.com/game_record/hkrpg/api）
//   index              帳號概況（活躍天數、角色數、成就…）
//   avatar/info        擁有的角色（等級、星魂、光錐）
//   challenge          忘卻之庭      schedule_type 1 本期 / 2 上期
//   challenge_story    虛構敘事
//   challenge_boss     末日幻影
//   challenge_peak     異相仲裁      schedule_type 3：最近三期
// 絕區零：HoYoLAB 戰績（sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz）
//   index / avatar/basic / avatar/info（音擎、技能）
//   hadal_info_v2        式輿防衛戰    schedule_type 1 本期 / 2 上期
//   hadal_mem_detail_v2  危局強襲戰    （這支用 uid / region 參數）
// 原神：HoYoLAB 戰績（sg-public-api.hoyolab.com/event/game_record/genshin/api）
//   index / character/list（POST）
//   spiralAbyss          深境螺旋      schedule_type 1 本期 / 2 上期
//   role_combat          幻想真境劇詩  need_detail=true（回傳最近幾期）
//   hard_challenge       幽境危戰
// 終末地：SKPORT（國際服 zonai.skport.com）／森空島（國服 zonai.skland.com）
//   api/v1/game/player/binding        綁定的角色
//   api/v1/game/endfield/card/detail  名片：幹員、理智、通行證、地區發展…（目前沒有深淵類挑戰資料）
//
// 星鐵、絕區零用 ModHub 已登入的 HoYoLAB 分區（抽卡紀錄的「官方帳號」）；
// 終末地用鷹角通行證的 account token 換 SKPORT 的 cred（不另外保存憑證，每次查詢重新換）。
// API 來源：genshin.py（seriaati/genshin.py）、skport-api-docs（AixLnyt/skport-api-docs）
const crypto = require('node:crypto');
const { isSignature } = require('./signature.cjs');

const HSR_RECORD = 'https://bbs-api-os.hoyolab.com/game_record/hkrpg/api';
const ZZZ_RECORD = 'https://sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz';
const GI_RECORD = 'https://sg-public-api.hoyolab.com/event/game_record/genshin/api';
/** HoYoLAB 國際服 DS 鹽（genshin.py constants.DS_SALT[OVERSEAS]） */
const DS_SALT_OS = '6s25p5ox5y14umn1p61aqyyvbvvl3lrt';

const SK = {
  gryphline: {
    api: 'https://zonai.skport.com',
    grant: 'https://as.gryphline.com/user/oauth2/v2/grant',
    appCode: '6eb76d4e13aa36e6',
    origin: 'https://game.skport.com',
    lang: 'zh_Hant',
  },
  hypergryph: {
    api: 'https://zonai.skland.com',
    grant: 'https://as.hypergryph.com/user/oauth2/v2/grant',
    appCode: '4ca99fa6b56cc2ba',
    origin: 'https://www.skland.com',
    lang: 'zh_Hans',
  },
};
const SK_PLATFORM = '3';
const SK_VNAME = '1.0.0';

const RECORD_GAMES = ['SRMI', 'ZZMI', 'EFMI', 'GIMI'];

// ---------------- 小工具 ----------------

const pad2 = (n) => String(n).padStart(2, '0');

/** 官方各種時間格式 → 'YYYY/MM/DD HH:mm'（物件 {year,month,day,hour,minute}、unix 秒、毫秒、字串） */
function fmtTime(t) {
  if (t == null || t === '' || t === 0 || t === '0') return '';
  if (typeof t === 'object') {
    if (!Number(t.year)) return '';
    return `${t.year}/${pad2(t.month)}/${pad2(t.day)}${t.hour != null ? ` ${pad2(t.hour)}:${pad2(t.minute || 0)}` : ''}`;
  }
  const n = Number(t);
  if (Number.isFinite(n) && n > 0) {
    const d = new Date(n < 1e12 ? n * 1000 : n);
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  return String(t);
}

/** 秒數 → 'm 分 s 秒' */
function fmtSecs(s) {
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return '';
  const m = Math.floor(n / 60);
  return m ? `${m} 分 ${n % 60} 秒` : `${n} 秒`;
}

/** 排名百分比：官方給整數（1234 = 12.34%） */
const fmtPercent = (v) => (v == null || v === '' ? '' : typeof v === 'string' && v.includes('%') ? v : `${(Number(v) / 100).toFixed(2).replace(/\.?0+$/, '')}%`);

const stat = (label, value) => (value == null || value === '' ? null : { label, value: String(value) });
const compact = (a) => a.filter(Boolean);

/** 依稀有度、等級排序 */
const RARITY_RANK = { S: 5, A: 4, B: 3 };
const rarityNum = (r) => (typeof r === 'number' ? r : RARITY_RANK[r] || Number(String(r || '').replace(/\D/g, '')) || 0);
const byRarityLevel = (a, b) => rarityNum(b.rarity) - rarityNum(a.rarity) || (b.level || 0) - (a.level || 0) || String(a.name).localeCompare(String(b.name));

/**
 * 頭像右上角的「幾+幾」：命座／星魂／影畫／潛能，穿專武時再加上精煉／疊影（專武的判定見 signature.cjs）
 * 例：6 命 + 精煉 1 的專武 → '6+1'；沒穿專武 → '6'
 */
function badgeOf(cons, weapon, sig) {
  const c = Number(cons) || 0;
  if (sig && weapon && weapon.refineNum != null) return `${c}+${weapon.refineNum}`;
  return String(c);
}

// ---------------- HoYoLAB：DS 與錯誤 ----------------

function hoyoDs(salt = DS_SALT_OS, now = Date.now(), rand = Math.random) {
  const t = Math.floor(now / 1000);
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let r = '';
  for (let i = 0; i < 6; i++) r += letters[Math.floor(rand() * letters.length)];
  const h = crypto.createHash('md5').update(`salt=${salt}&t=${t}&r=${r}`).digest('hex');
  return `${t},${r},${h}`;
}

function hoyoHeaders() {
  return {
    ds: hoyoDs(),
    'x-rpc-app_version': '1.5.0',
    'x-rpc-client_type': '5',
    'x-rpc-language': 'zh-tw',
    'x-rpc-lang': 'zh-tw',
  };
}

function hoyoError(where, j, game) {
  const code = j?.retcode;
  const loginAt = `${game}的「抽卡紀錄 → 官方帳號」`;
  if (code === -100 || code === 10001) return new Error(`${where}：HoYoLAB 登入已失效（${code}），請到${loginAt}重新登入`);
  if (code === 10102) return new Error(`${where}：戰績沒有公開（10102），請到 HoYoLAB「戰績 → 設定」打開「在戰績上展示」與「角色詳情」`);
  if (code === 1034 || code === 10035 || code === 10041 || code === 5003) return new Error(`${where}：HoYoLAB 要求驗證（${code}），請先在瀏覽器打開 HoYoLAB 戰績頁通過驗證後再查詢`);
  if (code === 10104) return new Error(`${where}：這個帳號沒有綁定${game}角色（10104）`);
  return new Error(`${where}：${code} ${j?.message || ''}`.trim());
}

// ---------------- 星鐵 ----------------

const hsrMember = (a) => ({ id: String(a.id), name: a.name || '', icon: a.icon || '', level: Number(a.level) || 0, rank: `${Number(a.rank) || 0} 魂`, rarity: Number(a.rarity) || 0, element: a.element || '' });

function hsrCharacters(list, sig) {
  return (list || []).map((a) => {
    const weapon = a.equip ? { id: String(a.equip.id ?? ''), name: a.equip.name || '', icon: a.equip.icon || '', level: Number(a.equip.level) || 0, refine: `疊影 ${Number(a.equip.rank) || 1}`, refineNum: Number(a.equip.rank) || 1, rarity: Number(a.equip.rarity) || 0 } : null;
    return { ...hsrMember(a), image: a.image || '', weapon, badge: badgeOf(a.rank, weapon, isSignature('SRMI', a, weapon, sig)) };
  }).sort(byRarityLevel);
}

const STARS = (n, max = 3) => '★'.repeat(Math.max(0, Math.min(max, n))) + '☆'.repeat(Math.max(0, max - Math.max(0, n)));

/** 忘卻之庭 / 虛構敘事 / 末日幻影 → 共用挑戰格式 */
function hsrChallenge(key, title, d, period) {
  if (!d) return null;
  // groups 同時列出本期與上期（新的在前）：忘卻之庭有 schedule_id 可以對；虛構敘事、末日幻影沒有，依期別取第幾筆
  const groups = d.groups || [];
  const group = (d.schedule_id != null && groups.find((g) => g.schedule_id === d.schedule_id)) || groups[period === '上期' ? 1 : 0] || groups[0] || {};
  const floors = (d.all_floor_detail || []).map((f) => {
    const nodes = [f.node_1, f.node_2].filter(Boolean);
    const scores = nodes.map((n) => Number(n.score) || 0);
    const total = scores.reduce((s, x) => s + x, 0);
    const time = fmtTime(nodes.find((n) => n.challenge_time)?.challenge_time || f.last_update_time);
    return {
      name: f.name || '',
      result: STARS(Number(f.star_num) || 0),
      detail: compact([
        key === 'moc' && f.round_num != null ? `${f.round_num} 輪` : null,
        key !== 'moc' && total ? `${total} 分` : null,
        f.is_fast ? '快速通關' : null,
      ]).join(' · '),
      time,
      teams: nodes.map((n, i) => ({
        label: `${i ? '下半' : '上半'}${key !== 'moc' && n.score != null ? ` · ${n.score} 分` : ''}${n.boss_defeated ? ' · 擊破' : ''}`,
        members: (n.avatars || []).map(hsrMember),
      })).filter((t) => t.members.length),
    };
  });
  return {
    key, title, period,
    name: group.name_mi18n || d.name || '',
    begin: fmtTime(group.begin_time), end: fmtTime(group.end_time),
    hasData: !!d.has_data && floors.length > 0,
    summary: compact([
      stat('星數', d.star_num != null ? `${d.star_num}${d.extra_star_num ? ` +${d.extra_star_num}` : ''}` : null),
      stat('最深', d.max_floor),
      stat('戰鬥次數', d.battle_num),
    ]),
    floors,
  };
}

/** 異相仲裁：一期 = 首領 + 數個小首領 */
function hsrPeak(rec, period) {
  if (!rec) return null;
  const mobName = new Map((rec.mob_infos || []).map((m) => [String(m.maze_id), m.monster_name || m.name || '']));
  const floors = [];
  for (const m of rec.mob_records || []) {
    if (!m.has_challenge_record) continue;
    floors.push({ name: mobName.get(String(m.maze_id)) || '騎士', result: STARS(Number(m.star_num) || 0), detail: compact([m.round_num != null ? `${m.round_num} 輪` : null, m.is_fast ? '快速通關' : null]).join(' · '), time: fmtTime(m.challenge_time), teams: [{ label: '', members: (m.avatars || []).map(hsrMember) }] });
  }
  const b = rec.boss_record;
  if (b && b.has_challenge_record) {
    floors.push({ name: `${rec.boss_info?.name_mi18n || '首領'}${b.hard_mode ? `（${rec.boss_info?.hard_mode_name_mi18n || '困難'}）` : ''}`, result: STARS(Number(b.star_num) || 0), detail: compact([b.round_num != null ? `${b.round_num} 輪` : null]).join(' · '), time: fmtTime(b.challenge_time), teams: [{ label: '', members: (b.avatars || []).map(hsrMember) }] });
  }
  return {
    key: 'peak', title: '異相仲裁', period,
    name: rec.group?.name_mi18n || '',
    begin: fmtTime(rec.group?.begin_time), end: fmtTime(rec.group?.end_time),
    hasData: !!rec.has_challenge_record && floors.length > 0,
    summary: compact([stat('騎士星數', rec.mob_stars), stat('首領星數', rec.boss_stars), stat('戰鬥次數', rec.battle_num)]),
    floors,
  };
}

function normalizeHsr({ role, index, avatars, moc, pf, as, peak, sig }) {
  const s = index?.stats || {};
  return {
    gameId: 'SRMI',
    role: { uid: role.uid, name: role.name || index?.info?.nickname || '', server: role.server || '', level: role.level || index?.info?.level || null },
    stats: compact([
      stat('活躍天數', s.active_days), stat('解鎖角色', s.avatar_num), stat('達成成就', s.achievement_num),
      stat('戰利品開啟', s.chest_num), stat('忘卻之庭', s.abyss_process), stat('夢境護照貼紙', s.dream_paster_num),
    ]),
    characters: hsrCharacters(avatars?.avatar_list || index?.avatar_list, sig),
    challenges: compact([
      ...(moc || []).map((d, i) => hsrChallenge('moc', '忘卻之庭', d, i ? '上期' : '本期')),
      ...(pf || []).map((d, i) => hsrChallenge('pf', '虛構敘事', d, i ? '上期' : '本期')),
      ...(as || []).map((d, i) => hsrChallenge('as', '末日幻影', d, i ? '上期' : '本期')),
      ...((peak?.challenge_peak_records || []).slice(0, 2).map((r, i) => hsrPeak(r, i ? '上期' : '本期'))),
    ]),
  };
}

// ---------------- 絕區零 ----------------

const ZZZ_ELEMENT = { 200: '物理', 201: '火', 202: '冰', 203: '電', 204: '風', 205: '以太', 300: '玄墨' };

const zzzMember = (a) => ({ id: String(a.id), name: a.name_mi18n || a.name || '', icon: a.role_square_url || a.icon || '', level: Number(a.level) || 0, rank: `影畫 ${Number(a.rank) || 0}`, rarity: a.rarity || '', element: ZZZ_ELEMENT[a.element_type] || '' });

function zzzCharacters(basic, infos) {
  return (basic || []).map((a) => {
    const info = infos?.get(String(a.id));
    const w = info?.weapon;
    const skills = (info?.skills || []).map((s) => Number(s.level) || 0).filter(Boolean);
    const weapon = w ? { id: String(w.id ?? ''), name: w.name || '', icon: w.icon || '', level: Number(w.level) || 0, refine: `精煉 ${Number(w.star) || 1}`, refineNum: Number(w.star) || 1, rarity: w.rarity || '' } : null;
    return {
      ...zzzMember(a),
      image: info?.role_vertical_painting_url || '',
      weapon,
      badge: badgeOf(a.rank, weapon, isSignature('ZZMI', a, weapon)),
      skills: skills.length ? skills.join('/') : '',
    };
  }).sort(byRarityLevel);
}

const zzzTeam = (label, avatars, buddy) => ({ label: `${label}${buddy?.name ? ` · 邦布 ${buddy.name}` : ''}`, members: (avatars || []).map(zzzMember) });

/** 式輿防衛戰（hadal_info_v2 回傳的 v1 或 v2 格式） */
function zzzShiyu(raw, period) {
  if (!raw) return null;
  const ver = raw.hadal_ver;
  const d = raw[`hadal_info_${ver}`] || raw.hadal_info_v2 || raw.hadal_info_v1 || raw;
  if (ver === 'v1' || d.all_floor_detail) {
    const floors = (d.all_floor_detail || []).map((f) => ({
      name: f.zone_name || `第 ${f.layer_index} 防線`,
      result: f.rating || '',
      detail: '',
      time: fmtTime(f.floor_challenge_time),
      teams: compact([f.node_1 && zzzTeam('上半', f.node_1.avatars, f.node_1.buddy), f.node_2 && zzzTeam('下半', f.node_2.avatars, f.node_2.buddy)]).filter((t) => t.members.length),
    }));
    return {
      key: 'shiyu', title: '式輿防衛戰', period, name: '',
      begin: fmtTime(d.hadal_begin_time), end: fmtTime(d.hadal_end_time),
      hasData: !!d.has_data && floors.length > 0,
      summary: compact([
        stat('評級', (d.rating_list || []).map((r) => `${r.rating}×${r.times}`).join(' ')),
        stat('最深防線', d.max_layer), stat('最快通關', fmtSecs(d.fast_layer_time)),
      ]),
      floors,
    };
  }
  const floors = [];
  for (const l of d.fitfh_layer_detail?.layer_challenge_info_list || d.fifth_layer_detail?.layer_challenge_info_list || []) {
    floors.push({
      name: `第五防線 · 關卡 ${floors.length + 1}`, result: l.rating || '', icon: l.monster_pic || '',
      detail: compact([l.score != null ? `${l.score}${l.max_score ? `/${l.max_score}` : ''} 分` : null, fmtSecs(l.battle_time)]).join(' · '),
      time: '', teams: [zzzTeam('', l.avatar_list, l.buddy)],
    });
  }
  const f4 = d.fourth_layer_detail;
  if (f4) {
    (f4.layer_challenge_info_list || []).forEach((l, i) => {
      floors.push({ name: `第四防線 · ${i ? '下半' : '上半'}`, result: i ? '' : f4.rating || '', detail: fmtSecs(l.battle_time), time: i ? '' : fmtTime(f4.challenge_time), teams: [zzzTeam('', l.avatar_list, l.buddy)] });
    });
  }
  const b = d.brief || {};
  return {
    key: 'shiyu', title: '式輿防衛戰', period, name: '',
    begin: fmtTime(d.hadal_begin_time), end: fmtTime(d.hadal_end_time),
    hasData: floors.length > 0,
    summary: compact([
      stat('評級', b.rating), stat('分數', b.score != null ? `${b.score}${b.max_score ? `/${b.max_score}` : ''}` : null),
      stat('排名', b.rank_percent ? `前 ${fmtPercent(b.rank_percent)}` : null), stat('總時間', fmtSecs(b.battle_time)),
      d.pass_fifth_floor ? stat('第五防線', '已通過') : null,
    ]),
    floors: floors.map((f) => ({ ...f, teams: f.teams.filter((t) => t.members.length) })),
  };
}

/** 危局強襲戰 */
function zzzAssault(d, period) {
  if (!d) return null;
  const mapList = (list, hard) => (list || []).map((c) => {
    const boss = (c.boss || [])[0] || {};
    return {
      name: `${hard ? '［困難］' : ''}${boss.name || '首領'}`, icon: boss.icon || '',
      result: STARS(Number(c.star) || 0, Number(c.total_star) || 3),
      detail: compact([c.score != null ? `${c.score} 分` : null, (c.buffer || []).map((x) => x.name).filter(Boolean).join('、')]).join(' · '),
      time: fmtTime(c.challenge_time),
      teams: [zzzTeam('', c.avatar_list, c.buddy)].filter((t) => t.members.length),
    };
  });
  const floors = [...mapList(d.list, false), ...mapList(d.hard_list, true)];
  return {
    key: 'assault', title: '危局強襲戰', period, name: '',
    begin: fmtTime(d.start_time), end: fmtTime(d.end_time),
    hasData: !!d.has_data && floors.length > 0,
    summary: compact([
      stat('總分', d.total_score), stat('星數', d.total_star),
      stat('排名', d.rank_percent ? `前 ${fmtPercent(d.rank_percent)}` : null),
    ]),
    floors,
  };
}

function normalizeZzz({ role, index, basic, infos, shiyu, assault }) {
  const s = index?.stats || {};
  return {
    gameId: 'ZZMI',
    role: { uid: role.uid, name: role.name || '', server: role.server || '', level: role.level || null },
    stats: compact([
      stat('活躍天數', s.active_days), stat('代理人', s.avatar_num), stat('繩網聲望', s.world_level_name),
      stat('式輿防衛戰', s.cur_period_zone_layer_count != null ? `${s.cur_period_zone_layer_count} 防線` : null),
      stat('邦布', s.buddy_num), stat('成就', s.achievement_count),
    ]),
    characters: zzzCharacters(basic?.avatar_list || index?.avatar_list, infos),
    challenges: compact([
      ...(shiyu || []).map((d, i) => zzzShiyu(d, i ? '上期' : '本期')),
      ...(assault || []).map((d, i) => zzzAssault(d, i ? '上期' : '本期')),
    ]),
  };
}

// ---------------- 原神 ----------------

const GI_ELEMENT = { Pyro: '火', Hydro: '水', Anemo: '風', Electro: '雷', Dendro: '草', Cryo: '冰', Geo: '岩', None: '' };
const giMember = (a) => ({
  id: String(a.avatar_id ?? a.id ?? ''), name: a.name || '', icon: a.icon || a.image || a.avatar_icon || '',
  level: Number(a.level) || 0, rank: a.rank != null || a.actived_constellation_num != null ? `${Number(a.actived_constellation_num ?? a.rank) || 0} 命` : '',
  rarity: Number(a.rarity) || 0, element: GI_ELEMENT[a.element] ?? a.element ?? '',
});

function giCharacters(list) {
  return (list || []).map((a) => {
    const w = a.weapon;
    const weapon = w ? { id: String(w.id ?? ''), name: w.name || '', icon: w.icon || '', level: Number(w.level) || 0, refine: `精煉 ${Number(w.affix_level) || 1}`, refineNum: Number(w.affix_level) || 1, rarity: Number(w.rarity) || 0 } : null;
    const m = giMember(a);
    return { ...m, weapon, badge: badgeOf(a.actived_constellation_num, weapon, isSignature('GIMI', m, weapon)), friendship: Number(a.fetter) || 0 };
  }).sort(byRarityLevel);
}

/** 深境螺旋：每一間一列，上下半各一隊 */
function giAbyss(d, period) {
  if (!d) return null;
  const floors = [];
  for (const f of [...(d.floors || [])].sort((a, b) => b.index - a.index)) {
    for (const lv of f.levels || []) {
      const battles = lv.battles || [];
      floors.push({
        name: `第 ${f.index} 層 · 第 ${lv.index} 間`,
        result: STARS(Number(lv.star) || 0, Number(lv.max_star) || 3),
        detail: '',
        time: fmtTime(battles[0]?.timestamp),
        teams: battles.map((b) => ({ label: Number(b.index) === 2 ? '下半' : '上半', members: (b.avatars || []).map(giMember) })).filter((t) => t.members.length),
      });
    }
  }
  return {
    key: 'abyss', title: '深境螺旋', period, name: '',
    begin: fmtTime(d.start_time), end: fmtTime(d.end_time),
    hasData: floors.length > 0,
    summary: compact([stat('星數', d.total_star), stat('最深', d.max_floor), stat('戰鬥次數', d.total_battle_times), stat('勝利次數', d.total_win_times)]),
    floors,
  };
}

const THEATER_DIFF = { 1: '簡單', 2: '普通', 3: '困難', 4: '卓越', 5: '月諭' };

/** 幻想真境劇詩：每一幕一列 */
function giTheater(d, period) {
  if (!d) return null;
  const st = d.stat || {};
  const sc = d.schedule || {};
  const rounds = d.detail?.rounds_data || [];
  const floors = rounds.map((r) => ({
    name: `第 ${r.round_id} 幕`,
    result: r.is_get_medal ? '★' : '',
    detail: '',
    time: fmtTime(r.finish_date_time || r.finish_time),
    teams: [{ label: '', members: (r.avatars || []).map(giMember) }].filter((t) => t.members.length),
  }));
  return {
    key: 'theater', title: '幻想真境劇詩', period, name: '',
    begin: fmtTime(sc.start_date_time || sc.start_time), end: fmtTime(sc.end_date_time || sc.end_time),
    hasData: !!d.has_data && floors.length > 0,
    summary: compact([
      stat('難度', THEATER_DIFF[st.difficulty_id] || st.difficulty_id), stat('最佳紀錄', st.max_round_id != null ? `第 ${st.max_round_id} 幕` : null),
      stat('星章', st.medal_num), stat('幻戲花', st.coin_num), stat('借用角色', st.rent_cnt),
    ]),
    floors,
  };
}

/** 幽境危戰（單人） */
function giStygian(d, period) {
  if (!d) return null;
  const sc = d.schedule || {};
  const single = d.single || {};
  const floors = (single.challenge || []).map((c) => ({
    name: c.monster?.name || c.name || '',
    icon: c.monster?.icon || '',
    result: '',
    detail: fmtSecs(c.second),
    time: '',
    teams: [{ label: '', members: (c.teams || []).map(giMember) }].filter((t) => t.members.length),
  }));
  return {
    key: 'stygian', title: '幽境危戰', period, name: sc.name || '',
    begin: fmtTime(sc.start_time), end: fmtTime(sc.end_time),
    hasData: !!single.has_data && floors.length > 0,
    summary: compact([stat('最高難度', single.best?.difficulty), stat('最快通關', fmtSecs(single.best?.second))]),
    floors,
  };
}

function normalizeGi({ role, index, chars, abyss, theater, stygian }) {
  const s = index?.stats || {};
  return {
    gameId: 'GIMI',
    role: { uid: role.uid, name: role.name || index?.role?.nickname || '', server: role.server || '', level: role.level || index?.role?.level || null },
    stats: compact([
      stat('活躍天數', s.active_day_number), stat('角色', s.avatar_number), stat('成就', s.achievement_number),
      stat('深境螺旋', s.spiral_abyss), stat('滿好感角色', s.full_fetter_avatar_num), stat('傳送點', s.way_point_number), stat('秘境', s.domain_number),
    ]),
    characters: giCharacters(chars?.list || index?.avatars),
    challenges: compact([
      ...(abyss || []).map((d, i) => giAbyss(d, i ? '上期' : '本期')),
      ...((theater?.data || []).slice(0, 2).map((d, i) => giTheater(d, i ? '上期' : '本期'))),
      ...((stygian?.data || []).slice(0, 2).map((d, i) => giStygian(d, i ? '上期' : '本期'))),
    ]),
  };
}

// ---------------- 終末地 ----------------

/** SKPORT / 森空島簽名：MD5( HEX( HMAC-SHA256( path + query或body + timestamp + headerJson, salt ) ) ) */
function skSign(path, queryOrBody, timestamp, salt, vName = SK_VNAME) {
  const headerJson = JSON.stringify({ platform: SK_PLATFORM, timestamp, dId: '', vName });
  const hmac = crypto.createHmac('sha256', salt).update(`${path}${queryOrBody || ''}${timestamp}${headerJson}`).digest('hex');
  return crypto.createHash('md5').update(hmac).digest('hex');
}

const efRarity = (r) => Number(String(r?.key ?? r ?? '').replace(/\D/g, '')) || 0;
const efText = (v) => (v == null ? '' : typeof v === 'object' ? v.value || v.name || '' : String(v));

function efCharacters(chars) {
  return (chars || []).map((c) => {
    const cd = c.charData || {};
    const w = c.weapon;
    const wd = w?.weaponData || {};
    const skills = Object.values(c.userSkills || {}).map((s) => Number(s?.level) || 0).filter(Boolean);
    return {
      id: String(cd.id || c.id || ''),
      name: cd.name || '',
      icon: cd.avatarSqUrl || cd.avatarRtUrl || '',
      image: cd.illustrationUrl || '',
      level: Number(c.level) || 0,
      rank: `潛能 ${Number(c.potentialLevel) || 0}`,
      stage: `突破 ${Number(c.evolvePhase) || 0}`,
      rarity: efRarity(cd.rarity),
      element: efText(cd.property),
      profession: efText(cd.profession),
      weapon: w && wd.name ? { name: wd.name, icon: wd.iconUrl || '', level: Number(w.level) || 0, refine: `潛能 ${Number(w.refineLevel) || 0}`, refineNum: Number(w.refineLevel) || 0, rarity: efRarity(wd.rarity) } : null,
      skills: skills.length ? skills.join('/') : '',
    };
  // 角標的武器數字從 1 起算（一把 = 1，滿潛能 = 6），所以滿配是「5+6」；角色潛能照遊戲（0–5）
  }).map((c) => ({ ...c, badge: badgeOf(c.rank.replace(/\D/g, ''), c.weapon && { refineNum: c.weapon.refineNum + 1 }, isSignature('EFMI', c, c.weapon)) })).sort(byRarityLevel);
}

function normalizeEndfield({ role, detail }) {
  const d = detail || {};
  const b = d.base || {};
  const dg = d.dungeon || {};
  const bp = d.bpSystem || {};
  const dm = d.dailyMission || {};
  const domains = (d.domain || []).map((x) => ({
    name: x.name || '', level: x.level,
    settlements: (x.settlements || []).map((s) => `${s.name} Lv.${s.level}`),
    collections: (x.collections || []).reduce((acc, c) => {
      for (const [k, label] of [['puzzleCount', '謎題'], ['trchestCount', '寶箱'], ['pieceCount', '修復靈感點'], ['blackboxCount', '黑盒']]) {
        if (c[k] != null) acc[label] = (acc[label] || 0) + Number(c[k] || 0);
      }
      return acc;
    }, {}),
  }));
  return {
    gameId: 'EFMI',
    role: { uid: String(b.roleId || role.roleId || ''), name: b.name || role.name || '', server: b.serverName || role.server || '', level: b.level || role.level || null },
    stats: compact([
      stat('權限等級', b.level), stat('探索等級', b.worldLevel),
      stat('理智', dg.maxStamina ? `${dg.curStamina ?? 0}/${dg.maxStamina}` : null),
      stat('理智回滿', dg.maxTs && Number(dg.maxTs) * 1000 > Date.now() ? fmtTime(dg.maxTs) : null),
      stat('每日活躍', dm.maxDailyActivation ? `${dm.dailyActivation ?? 0}/${dm.maxDailyActivation}` : null),
      stat('通行證', bp.maxLevel ? `${bp.curLevel ?? 0}/${bp.maxLevel}` : null),
      stat('幹員', b.charNum), stat('武器', b.weaponNum), stat('文件', b.docNum), stat('光榮之路', d.achieve?.count),
      stat('甦醒日', fmtTime(b.createTime).slice(0, 10)),
    ]),
    characters: efCharacters(d.chars),
    domains,
    challenges: [],
    note: '終末地的 SKPORT 戰績目前沒有公開深淵類挑戰紀錄，這裡顯示幹員狀況與帳號概況。',
  };
}

// ---------------- 呼叫官方 API ----------------

/**
 * 星鐵 / 絕區零：fetchJson 是帶 HoYoLAB 登入的請求函式；role 來自 login.hoyoRoles
 * 個別挑戰讀不到時繼續，錯誤列在 warnings
 */
/** @param signatures 選用：(5★ 角色 id[]) => Promise<{ 角色 id: 專武光錐 id }> */
async function fetchHsr({ role, fetchJson, onProgress, signatures }) {
  const warnings = [];
  const get = async (p, extra = {}, where = p) => {
    const q = new URLSearchParams({ server: role.region, role_id: role.uid, ...extra });
    const j = await fetchJson(`${HSR_RECORD}/${p}?${q}`, { headers: hoyoHeaders() });
    if (j?.retcode !== 0) throw hoyoError(where, j, '星鐵');
    return j.data;
  };
  const soft = async (p, extra, where) => { try { return await get(p, extra, where); } catch (e) { warnings.push(e.message); return null; } };
  onProgress?.('讀取帳號概況');
  const index = await get('index', {}, '戰績概況');
  onProgress?.('讀取角色');
  const avatars = await soft('avatar/info', { need_wiki: 'false' }, '角色清單');
  onProgress?.('讀取忘卻之庭');
  const moc = [await soft('challenge', { schedule_type: '1', need_all: 'true' }, '忘卻之庭'), await soft('challenge', { schedule_type: '2', need_all: 'true' }, '忘卻之庭（上期）')];
  onProgress?.('讀取虛構敘事');
  const pf = [await soft('challenge_story', { schedule_type: '1', need_all: 'true' }, '虛構敘事'), await soft('challenge_story', { schedule_type: '2', need_all: 'true' }, '虛構敘事（上期）')];
  onProgress?.('讀取末日幻影');
  const as = [await soft('challenge_boss', { schedule_type: '1', need_all: 'true' }, '末日幻影'), await soft('challenge_boss', { schedule_type: '2', need_all: 'true' }, '末日幻影（上期）')];
  onProgress?.('讀取異相仲裁');
  const peak = await soft('challenge_peak', { schedule_type: '3' }, '異相仲裁');
  let sig = {};
  const fives = (avatars?.avatar_list || []).filter((a) => Number(a.rarity) >= 5 && a.equip).map((a) => a.id);
  if (signatures && fives.length) {
    onProgress?.('對照專武');
    try { sig = await signatures(fives); } catch { /* 查不到就用內建的常駐對照 */ }
  }
  return { ...normalizeHsr({ role, index, avatars, moc, pf, as, peak, sig }), warnings };
}

async function fetchZzz({ role, fetchJson, onProgress }) {
  const warnings = [];
  const get = async (p, params, where) => {
    const j = await fetchJson(`${ZZZ_RECORD}/${p}?${params}`, { headers: hoyoHeaders() });
    if (j?.retcode !== 0) throw hoyoError(where, j, '絕區零');
    return j.data;
  };
  const rq = (extra = {}) => new URLSearchParams({ server: role.region, role_id: role.uid, ...extra });
  const uq = (extra = {}) => new URLSearchParams({ uid: role.uid, region: role.region, ...extra });
  const soft = async (p, params, where) => { try { return await get(p, params, where); } catch (e) { warnings.push(e.message); return null; } };
  onProgress?.('讀取帳號概況');
  const index = await get('index', rq(), '戰績概況');
  onProgress?.('讀取代理人');
  const basic = await soft('avatar/basic', rq(), '代理人清單');
  const ids = (basic?.avatar_list || []).map((a) => String(a.id));
  const infos = new Map();
  // id_list[] 的中括號不能被編碼成 %5B%5D（官方會回 -400005 參數錯誤）；整批失敗時改成一個一個查
  const infoQuery = (list) => `${rq()}&${list.map((id) => `id_list[]=${encodeURIComponent(id)}`).join('&')}`;
  let infoError = '';
  for (let i = 0; i < ids.length; i += 8) {
    onProgress?.(`讀取代理人詳情 ${i + 1}–${Math.min(ids.length, i + 8)}`);
    const batch = ids.slice(i, i + 8);
    let d = null;
    try { d = await get('avatar/info', infoQuery(batch), '代理人詳情'); } catch (e) { infoError = e.message; }
    if (d) { for (const a of d.avatar_list || []) infos.set(String(a.id), a); continue; }
    for (const id of batch) {
      try {
        const one = await get('avatar/info', infoQuery([id]), '代理人詳情');
        for (const a of one?.avatar_list || []) infos.set(String(a.id), a);
      } catch (e) { infoError = e.message; }
    }
  }
  if (ids.length && infos.size < ids.length && infoError) warnings.push(`${infoError}（${ids.length - infos.size} 位代理人沒有音擎與技能資料）`);
  onProgress?.('讀取式輿防衛戰');
  const shiyu = [await soft('hadal_info_v2', rq({ schedule_type: '1' }), '式輿防衛戰'), await soft('hadal_info_v2', rq({ schedule_type: '2' }), '式輿防衛戰（上期）')];
  onProgress?.('讀取危局強襲戰');
  const assault = [await soft('hadal_mem_detail_v2', uq({ schedule_type: '1' }), '危局強襲戰'), await soft('hadal_mem_detail_v2', uq({ schedule_type: '2' }), '危局強襲戰（上期）')];
  return { ...normalizeZzz({ role, index, basic, infos, shiyu, assault }), warnings };
}

async function fetchGi({ role, fetchJson, onProgress }) {
  const warnings = [];
  const base = { role_id: role.uid, server: role.region };
  const call = async (p, where, { method = 'GET', extra = {} } = {}) => {
    const init = method === 'POST'
      ? { method, headers: { ...hoyoHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...base, ...extra }) }
      : { headers: hoyoHeaders() };
    const url = method === 'POST' ? `${GI_RECORD}/${p}` : `${GI_RECORD}/${p}?${new URLSearchParams({ ...base, ...extra })}`;
    const j = await fetchJson(url, init);
    if (j?.retcode !== 0) throw hoyoError(where, j, '原神');
    return j.data;
  };
  const soft = async (...a) => { try { return await call(...a); } catch (e) { warnings.push(e.message); return null; } };
  onProgress?.('讀取帳號概況');
  const index = await call('index', '戰績概況', { extra: { avatar_list_type: '1' } });
  onProgress?.('讀取角色');
  const chars = await soft('character/list', '角色清單', { method: 'POST' });
  onProgress?.('讀取深境螺旋');
  const abyss = [await soft('spiralAbyss', '深境螺旋', { extra: { schedule_type: '1' } }), await soft('spiralAbyss', '深境螺旋（上期）', { extra: { schedule_type: '2' } })];
  onProgress?.('讀取幻想真境劇詩');
  const theater = await soft('role_combat', '幻想真境劇詩', { extra: { need_detail: 'true' } });
  onProgress?.('讀取幽境危戰');
  const stygian = await soft('hard_challenge', '幽境危戰', { extra: { need_detail: 'true' } });
  return { ...normalizeGi({ role, index, chars, abyss, theater, stygian }), warnings };
}

/** SKPORT / 森空島登入：account token → OAuth code → cred → 簽名 token → 綁定角色 */
async function skSession({ provider, accountToken, http, onProgress, now = () => Date.now() }) {
  const cfg = SK[provider];
  if (!cfg) throw new Error('不支援的帳號類型');
  const base = { 'Content-Type': 'application/json', Accept: 'application/json', Origin: cfg.origin, Referer: `${cfg.origin}/` };
  onProgress?.('登入 SKPORT');
  const g = await http(cfg.grant, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: accountToken, appCode: cfg.appCode, type: 0 }) });
  if (g?.status !== 0 || !g?.data?.code) throw new Error(`鷹角帳號授權失敗（${g?.status ?? '?'} ${g?.msg || ''}），請到終末地的「抽卡紀錄 → 官方帳號」重新登入`.replace(/\s+）/, '）'));
  const c = await http(`${cfg.api}/web/v1/user/auth/generate_cred_by_code`, { method: 'POST', headers: { ...base, platform: SK_PLATFORM }, body: JSON.stringify({ kind: 1, code: g.data.code }) });
  if (c?.code !== 0 || !c?.data?.cred) throw new Error(`換取 SKPORT 憑證失敗（${c?.code ?? '?'} ${c?.message || ''}）`);
  const cred = c.data.cred;
  const ts = () => String(Math.floor(now() / 1000));
  const r = await http(`${cfg.api}/web/v1/auth/refresh`, { headers: { ...base, cred, platform: SK_PLATFORM, vName: SK_VNAME, timestamp: ts(), 'sk-language': cfg.lang } });
  if (r?.code !== 0 || !r?.data?.token) throw new Error(`取得 SKPORT 簽名失敗（${r?.code ?? '?'} ${r?.message || ''}）`);
  const salt = r.data.token;
  /** 帶簽名的請求；POST 的簽名內容是 body（沒有 body 就是空字串） */
  const signed = async (path, query = '', extra = {}, { method = 'GET', body } = {}) => {
    const t = ts();
    const j = await http(`${cfg.api}${path}${query ? `?${query}` : ''}`, {
      method,
      headers: { ...base, cred, platform: SK_PLATFORM, vName: SK_VNAME, timestamp: t, dId: '', sign: skSign(path, method === 'GET' ? query : body || '', t, salt), 'sk-language': cfg.lang, ...extra },
      ...(body != null ? { body } : {}),
      ...(method !== 'GET' ? { once: true } : {}), // 簽到這類動作不自動重送
    });
    if (j?.code !== 0) throw new Error(`SKPORT ${path}：${j?.code ?? '?'} ${j?.message || ''}`.trim());
    return j.data;
  };
  onProgress?.('讀取綁定角色');
  const binding = await signed('/api/v1/game/player/binding');
  const app = (binding?.list || []).find((x) => x.appCode === 'endfield');
  const roles = [];
  for (const bl of app?.bindingList || []) {
    const list = bl.roles?.length ? bl.roles : bl.defaultRole ? [bl.defaultRole] : [];
    for (const ro of list) roles.push({ roleId: String(ro.roleId), serverId: String(ro.serverId), name: ro.nickname || ro.nickName || '', server: ro.serverName || '', level: ro.level || null, isDefault: bl.defaultRole?.roleId === ro.roleId });
  }
  if (!roles.length) throw new Error('這個帳號沒有綁定終末地角色');
  const pickRole = (roleId) => roles.find((x) => roleId && x.roleId === String(roleId)) || roles.find((x) => x.isDefault) || roles[0];
  const roleHeader = (role) => ({ 'sk-game-role': `3_${role.roleId}_${role.serverId}` });
  return { cfg, signed, roles, pickRole, roleHeader };
}

/**
 * 終末地：account token → OAuth code → cred → 簽名 token → 綁定角色 → 名片
 * http(url, init) 回傳 JSON（可替換成測試用）
 */
async function fetchEndfield({ provider, accountToken, http, onProgress, roleId = '', now = () => Date.now(), keepRaw = false }) {
  const { signed, roles, pickRole, roleHeader } = await skSession({ provider, accountToken, http, onProgress, now });
  const role = pickRole(roleId);
  onProgress?.('讀取名片');
  const q = new URLSearchParams({ roleId: role.roleId, serverId: role.serverId }).toString();
  const card = await signed('/api/v1/game/endfield/card/detail', q, roleHeader(role));
  const detail = card?.detail || card;
  const out = { ...normalizeEndfield({ role, detail }), roles: roles.map((x) => ({ uid: x.roleId, name: x.name, server: x.server })), warnings: [] };
  if (keepRaw) out.rawChars = detail?.chars || []; // 養成計算同步用（原始欄位：level、evolvePhase、userSkills、weapon）
  return out;
}

const EF_ATTENDANCE = '/web/v1/game/endfield/attendance';

/** 簽到日曆 → { signed, days, reward }；reward 是今天領了（已簽）或今天可以領（還沒簽）的獎勵 */
function efAttendanceInfo(d) {
  const cal = d?.calendar || [];
  const done = cal.filter((c) => c.done);
  const award = d?.hasToday ? done[done.length - 1] : cal.find((c) => !c.done && c.available !== false) || cal.find((c) => !c.done);
  const res = award && d?.resourceInfoMap?.[award.awardId];
  return { signed: !!d?.hasToday, days: done.length, reward: res ? { name: res.name, cnt: Number(res.count) || 0, icon: res.icon || '' } : null };
}

/**
 * 終末地每日簽到（SKPORT / 森空島）：claim = false 只讀今天簽了沒；true 就簽到
 * 回傳 { ...info, ok, already, message, role }
 */
async function endfieldAttendance({ provider, accountToken, http, claim = false, roleId = '', now = () => Date.now() }) {
  const { signed, pickRole, roleHeader } = await skSession({ provider, accountToken, http, now });
  const role = pickRole(roleId);
  const h = roleHeader(role);
  const info = efAttendanceInfo(await signed(EF_ATTENDANCE, '', h));
  const who = { role: { uid: role.roleId, name: role.name, server: role.server } };
  if (!claim) return { ...info, ...who };
  if (info.signed) return { ...info, ...who, ok: true, already: true, message: '今天已經簽到過' };
  const r = await signed(EF_ATTENDANCE, '', h, { method: 'POST' });
  const got = (r?.awardIds || []).map((a) => r?.resourceInfoMap?.[a.id]).filter(Boolean);
  const reward = got[0] ? { name: got[0].name, cnt: Number(got[0].count) || 0, icon: got[0].icon || '' } : info.reward;
  return { signed: true, days: info.days + 1, reward, ...who, ok: true, already: false, message: '簽到成功' };
}

module.exports = {
  RECORD_GAMES, HSR_RECORD, ZZZ_RECORD, GI_RECORD, SK, badgeOf,
  fmtTime, fmtSecs, fmtPercent, hoyoDs, hoyoError, skSign,
  normalizeHsr, normalizeZzz, normalizeEndfield, normalizeGi, giAbyss, giTheater, giStygian, hsrChallenge, hsrPeak, zzzShiyu, zzzAssault,
  fetchHsr, fetchZzz, fetchGi, fetchEndfield, skSession, endfieldAttendance, efAttendanceInfo,
};
