// 原神戰績（HoYoLAB）
const { isSignature } = require('../signature.cjs');
const { humanize } = require('../err-text.cjs');
const { GI_RECORD, fmtTime, fmtSecs, stat, compact, STARS, byRarityLevel, badgeOf, activeSets, partialOf, hoyoHeaders, hoyoError } = require('./shared.cjs');

const GI_ELEMENT = { Pyro: '火', Hydro: '水', Anemo: '風', Electro: '雷', Dendro: '草', Cryo: '冰', Geo: '岩', None: '' };
const giMember = (a) => ({
  id: String(a.avatar_id ?? a.id ?? ''), name: a.name || '', icon: a.icon || a.image || a.avatar_icon || '',
  level: Number(a.level) || 0, rank: a.rank != null || a.actived_constellation_num != null ? `${Number(a.actived_constellation_num ?? a.rank) || 0} 命` : '',
  rarity: Number(a.rarity) || 0, element: GI_ELEMENT[a.element] ?? a.element ?? '',
});

/** @param relics Map<角色 id, 聖遺物[]>；沒讀到是 undefined */
function giCharacters(list, relics) {
  return (list || []).map((a) => {
    const w = a.weapon;
    const weapon = w ? { id: String(w.id ?? ''), name: w.name || '', icon: w.icon || '', level: Number(w.level) || 0, refine: `精煉 ${Number(w.affix_level) || 1}`, refineNum: Number(w.affix_level) || 1, rarity: Number(w.rarity) || 0 } : null;
    const m = giMember(a);
    const worn = relics?.get(m.id);
    const sets = activeSets(Array.isArray(worn) ? worn.map((r) => ({ key: r?.set?.id, name: r?.set?.name, icon: r?.icon })) : undefined, [4, 2]);
    return { ...m, ...(sets && { sets }), weapon, badge: badgeOf(a.actived_constellation_num, weapon, isSignature('GIMI', m, weapon)), friendship: Number(a.fetter) || 0 };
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

function normalizeGi({ role, index, chars, relics, abyss, theater, stygian }) {
  const s = index?.stats || {};
  return {
    gameId: 'GIMI',
    role: { uid: role.uid, name: role.name || index?.role?.nickname || '', server: role.server || '', level: role.level || index?.role?.level || null },
    stats: compact([
      stat('活躍天數', s.active_day_number), stat('角色', s.avatar_number), stat('成就', s.achievement_number),
      stat('深境螺旋', s.spiral_abyss), stat('滿好感角色', s.full_fetter_avatar_num), stat('傳送點', s.way_point_number), stat('秘境', s.domain_number),
    ]),
    characters: giCharacters(chars?.list || index?.avatars, relics),
    challenges: compact([
      ...(abyss || []).map((d, i) => giAbyss(d, i ? '上期' : '本期')),
      ...((theater?.data || []).slice(0, 2).map((d, i) => giTheater(d, i ? '上期' : '本期'))),
      ...((stygian?.data || []).slice(0, 2).map((d, i) => giStygian(d, i ? '上期' : '本期'))),
    ]),
  };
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
  const lost = []; // 沒讀到的挑戰「種類:now / last（本期、上期）」
  const soft = async (p, where, opts, ...ids) => { try { return await call(p, where, opts); } catch (e) { warnings.push(humanize(e)); lost.push(...ids); return null; } };
  onProgress?.('讀取帳號概況');
  const index = await call('index', '戰績概況', { extra: { avatar_list_type: '1' } });
  onProgress?.('讀取角色');
  const chars = await soft('character/list', '角色清單', { method: 'POST' });
  onProgress?.('讀取深境螺旋');
  const abyss = [await soft('spiralAbyss', '深境螺旋', { extra: { schedule_type: '1' } }, 'abyss:now'), await soft('spiralAbyss', '深境螺旋（上期）', { extra: { schedule_type: '2' } }, 'abyss:last')];
  onProgress?.('讀取幻想真境劇詩');
  const theater = await soft('role_combat', '幻想真境劇詩', { extra: { need_detail: 'true' } }, 'theater:now', 'theater:last');
  onProgress?.('讀取幽境危戰');
  const stygian = await soft('hard_challenge', '幽境危戰', { extra: { need_detail: 'true' } }, 'stygian:now', 'stygian:last');
  // 角色清單沒有聖遺物，要另外查一次全部角色的詳情。只有配隊用得到：放在最後查，失敗也不算這次戰績沒讀到
  let relics;
  let setsError = '';
  const ids = (chars?.list || []).map((a) => Number(a.id)).filter(Boolean);
  if (ids.length) {
    onProgress?.('讀取聖遺物');
    try {
      const detail = await call('character/detail', '聖遺物', { method: 'POST', extra: { character_ids: ids } });
      if (detail?.list) relics = new Map(detail.list.filter(Boolean).map((x) => [String(x.base?.id ?? x.id), x.relics]));
    } catch (e) { setsError = humanize(e); }
  }
  const out = normalizeGi({ role, index, chars, relics, abyss, theater, stygian });
  return { ...out, warnings, ...partialOf(out, { roster: !chars?.list, lost }), ...(setsError && { setsError }) };
}

module.exports = { giAbyss, giTheater, giStygian, normalizeGi, fetchGi };
