// 絕區零戰績（HoYoLAB）
const { isSignature } = require('../signature.cjs');
const { humanize } = require('../err-text.cjs');
const { ZZZ_RECORD, fmtTime, fmtSecs, fmtPercent, stat, compact, STARS, byRarityLevel, badgeOf, activeSets, partialOf, hoyoHeaders, hoyoError } = require('./shared.cjs');

// 玄墨、烈霜、燎源是特殊屬性，element_type 仍是以太 / 冰 / 火（儀玄 205、雅 202、挽晝 201）；300 是流明（蕾米埃爾）
const ZZZ_ELEMENT = { 200: '物理', 201: '火', 202: '冰', 203: '電', 204: '風', 205: '以太', 300: '流明' };

const zzzMember = (a) => ({ id: String(a.id), name: a.name_mi18n || a.name || '', icon: a.role_square_url || a.icon || '', level: Number(a.level) || 0, rank: `影畫 ${Number(a.rank) || 0}`, rarity: a.rarity || '', element: ZZZ_ELEMENT[a.element_type] || '' });

function zzzCharacters(basic, infos) {
  return (basic || []).map((a) => {
    const info = infos?.get(String(a.id));
    const w = info?.weapon;
    const skills = (info?.skills || []).map((s) => Number(s.level) || 0).filter(Boolean);
    const weapon = w ? { id: String(w.id ?? ''), name: w.name || '', icon: w.icon || '', level: Number(w.level) || 0, refine: `精煉 ${Number(w.star) || 1}`, refineNum: Number(w.star) || 1, rarity: w.rarity || '' } : null;
    const sets = activeSets(info?.equip?.map((e) => ({ key: e?.equip_suit?.suit_id, name: e?.equip_suit?.name, icon: e?.icon })), [4, 2]);
    return {
      ...zzzMember(a),
      ...(sets && { sets }),
      image: info?.role_vertical_painting_url || '',
      weapon,
      badge: badgeOf(a.rank, weapon, isSignature('ZZMI', a, weapon)),
      skills: skills.length ? skills.join('/') : '',
    };
  }).sort(byRarityLevel);
}

const zzzTeam = (label, avatars, buddy) => ({ label: [label, buddy?.name && `邦布 ${buddy.name}`].filter(Boolean).join(' · '), members: (avatars || []).map(zzzMember) });

const shiyuInfo = (raw) => raw[`hadal_info_${raw.hadal_ver}`] || raw.hadal_info_v2 || raw.hadal_info_v1 || raw;

/**
 * 概況的「式輿防衛戰 N 防線」。改版後官方的概況一直回 0，但挑戰資料裡明明有打：由本期的各層推算，推不出來就不顯示
 * @param count 概況給的數字
 * @param raw 本期的 hadal_info_v2
 */
function shiyuLayers(count, raw) {
  if (count == null) return null;
  if (Number(count) > 0 || !zzzShiyu(raw, '')?.hasData) return `${count} 防線`;
  const d = shiyuInfo(raw);
  const n = Number(d.max_layer) || (d.pass_fifth_floor ? 5 : d.fourth_layer_detail?.rating ? 4 : 0);
  return n ? `${n} 防線` : null;
}

/** 式輿防衛戰（hadal_info_v2 回傳的 v1 或 v2 格式） */
function zzzShiyu(raw, period) {
  if (!raw) return null;
  const ver = raw.hadal_ver;
  const d = shiyuInfo(raw);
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
      stat('式輿防衛戰', shiyuLayers(s.cur_period_zone_layer_count, shiyu?.[0])),
      stat('邦布', s.buddy_num), stat('成就', s.achievement_count),
    ]),
    characters: zzzCharacters(basic?.avatar_list || index?.avatar_list, infos),
    challenges: compact([
      ...(shiyu || []).map((d, i) => zzzShiyu(d, i ? '上期' : '本期')),
      ...(assault || []).map((d, i) => zzzAssault(d, i ? '上期' : '本期')),
    ]),
  };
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
  const lost = []; // 沒讀到的挑戰「種類:now / last（本期、上期）」
  const soft = async (p, params, where, ...ids) => { try { return await get(p, params, where); } catch (e) { warnings.push(humanize(e)); lost.push(...ids); return null; } };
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
    try { d = await get('avatar/info', infoQuery(batch), '代理人詳情'); } catch (e) { infoError = humanize(e); }
    if (d) { for (const a of d.avatar_list || []) infos.set(String(a.id), a); continue; }
    for (const id of batch) {
      try {
        const one = await get('avatar/info', infoQuery([id]), '代理人詳情');
        for (const a of one?.avatar_list || []) infos.set(String(a.id), a);
      } catch (e) { infoError = humanize(e); }
    }
  }
  if (ids.length && infos.size < ids.length && infoError) warnings.push(`${infoError}（${ids.length - infos.size} 位代理人沒有音擎與技能資料）`);
  onProgress?.('讀取式輿防衛戰');
  const shiyu = [await soft('hadal_info_v2', rq({ schedule_type: '1' }), '式輿防衛戰', 'shiyu:now'), await soft('hadal_info_v2', rq({ schedule_type: '2' }), '式輿防衛戰（上期）', 'shiyu:last')];
  onProgress?.('讀取危局強襲戰');
  const assault = [await soft('hadal_mem_detail_v2', uq({ schedule_type: '1' }), '危局強襲戰', 'assault:now'), await soft('hadal_mem_detail_v2', uq({ schedule_type: '2' }), '危局強襲戰（上期）', 'assault:last')];
  const out = normalizeZzz({ role, index, basic, infos, shiyu, assault });
  return { ...out, warnings, ...partialOf(out, { roster: !basic?.avatar_list, lost, unread: infoError ? ids.filter((id) => !infos.has(id)) : [] }) };
}

module.exports = { zzzShiyu, zzzAssault, normalizeZzz, fetchZzz };
