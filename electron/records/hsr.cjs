// 崩壞：星穹鐵道戰績（HoYoLAB）
const { isSignature } = require('../signature.cjs');
const { humanize } = require('../err-text.cjs');
const { HSR_RECORD, fmtTime, stat, compact, STARS, byRarityLevel, badgeOf, hoyoHeaders, hoyoError } = require('./shared.cjs');

// HoYoLAB 星鐵的屬性回的是英文小寫
const HSR_ELEMENT = { physical: '物理', fire: '火', ice: '冰', lightning: '雷', wind: '風', quantum: '量子', imaginary: '虛數' };
const hsrMember = (a) => ({ id: String(a.id), name: a.name || '', icon: a.icon || '', level: Number(a.level) || 0, rank: `${Number(a.rank) || 0} 魂`, rarity: Number(a.rarity) || 0, element: HSR_ELEMENT[a.element] || a.element || '' });

function hsrCharacters(list, sig) {
  return (list || []).map((a) => {
    const weapon = a.equip ? { id: String(a.equip.id ?? ''), name: a.equip.name || '', icon: a.equip.icon || '', level: Number(a.equip.level) || 0, refine: `疊影 ${Number(a.equip.rank) || 1}`, refineNum: Number(a.equip.rank) || 1, rarity: Number(a.equip.rarity) || 0 } : null;
    return { ...hsrMember(a), image: a.image || '', weapon, badge: badgeOf(a.rank, weapon, isSignature('SRMI', a, weapon, sig)) };
  }).sort(byRarityLevel);
}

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

/** @param signatures 選用：(5★ 角色 id[]) => Promise<{ 角色 id: 專武光錐 id }> */
async function fetchHsr({ role, fetchJson, onProgress, signatures }) {
  const warnings = [];
  const get = async (p, extra = {}, where = p) => {
    const q = new URLSearchParams({ server: role.region, role_id: role.uid, ...extra });
    const j = await fetchJson(`${HSR_RECORD}/${p}?${q}`, { headers: hoyoHeaders() });
    if (j?.retcode !== 0) throw hoyoError(where, j, '星鐵');
    return j.data;
  };
  const soft = async (p, extra, where) => { try { return await get(p, extra, where); } catch (e) { warnings.push(humanize(e)); return null; } };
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

module.exports = { hsrChallenge, hsrPeak, normalizeHsr, fetchHsr };
