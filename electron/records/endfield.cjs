// 終末地戰績與每日簽到（SKPORT 國際服 / 森空島國服）
const crypto = require('node:crypto');
const { isSignature } = require('../signature.cjs');
const { SK, SK_PLATFORM, SK_VNAME, fmtTime, stat, compact, byRarityLevel, badgeOf, activeSets } = require('./shared.cjs');

/** SKPORT / 森空島簽名：MD5( HEX( HMAC-SHA256( path + query或body + timestamp + headerJson, salt ) ) ) */
function skSign(path, queryOrBody, timestamp, salt, vName = SK_VNAME) {
  const headerJson = JSON.stringify({ platform: SK_PLATFORM, timestamp, dId: '', vName });
  const hmac = crypto.createHmac('sha256', salt).update(`${path}${queryOrBody || ''}${timestamp}${headerJson}`).digest('hex');
  return crypto.createHash('md5').update(hmac).digest('hex');
}

const efRarity = (r) => Number(String(r?.key ?? r ?? '').replace(/\D/g, '')) || 0;
const efText = (v) => (v == null ? '' : typeof v === 'object' ? v.value || v.name || '' : String(v));

const EF_SLOTS = ['bodyEquip', 'armEquip', 'firstAccessory', 'secondAccessory'];
/** 四個欄位都沒有才算讀不到；有欄位但是 null 只是沒穿 */
function efSets(c) {
  if (!EF_SLOTS.some((k) => k in c)) return undefined;
  return activeSets(EF_SLOTS.map((k) => c[k]?.equipData).map((d) => ({ key: d?.suit?.id, name: d?.suit?.name, icon: d?.iconUrl })), [3]);
}

function efCharacters(chars) {
  return (chars || []).map((c) => {
    const cd = c.charData || {};
    const w = c.weapon;
    const wd = w?.weaponData || {};
    const skills = Object.values(c.userSkills || {}).map((s) => Number(s?.level) || 0).filter(Boolean);
    const sets = efSets(c);
    return {
      ...(sets && { sets }),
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

/** SKPORT / 森空島登入：account token → OAuth code → cred → 簽名 token → 綁定角色 */
async function skSession({ provider, accountToken, http, onProgress, now = () => Date.now() }) {
  const cfg = SK[provider];
  if (!cfg) throw new Error('不支援的帳號類型');
  const base = { 'Content-Type': 'application/json', Accept: 'application/json', Origin: cfg.origin, Referer: `${cfg.origin}/` };
  onProgress?.('登入 SKPORT');
  const g = await http(cfg.grant, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: accountToken, appCode: cfg.appCode, type: 0 }) });
  if (g?.status !== 0 || !g?.data?.code) {
    const err = new Error(`鷹角帳號授權失敗（${g?.status ?? '?'} ${g?.msg || ''}），請到終末地的「抽卡紀錄 → 官方帳號」重新登入`.replace(/\s+）/, '）'));
    err.rejected = g?.status > 0; // 官方不收這個登入（改過密碼後舊 token 還留著），不是連不上
    throw err;
  }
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
async function fetchEndfield({ provider, accountToken, http, onProgress, roleId = '', now = () => Date.now(), keepRaw = false, keepNote = false, session = null }) {
  const { signed, roles, pickRole, roleHeader } = session || await skSession({ provider, accountToken, http, onProgress, now });
  const role = pickRole(roleId);
  onProgress?.('讀取名片');
  const q = new URLSearchParams({ roleId: role.roleId, serverId: role.serverId }).toString();
  const card = await signed('/api/v1/game/endfield/card/detail', q, roleHeader(role));
  const detail = card?.detail || card;
  const out = { ...normalizeEndfield({ role, detail }), roles: roles.map((x) => ({ uid: x.roleId, name: x.name, server: x.server })), warnings: [] };
  if (keepNote) out.liveNote = endfieldNote(detail, now());
  if (keepRaw) out.rawChars = detail?.chars || []; // 養成計算同步用（原始欄位：level、evolvePhase、userSkills、weapon）
  return out;
}

/** 名片 → 即時便籤（格式同 hoyo-daily.cjs 的 parseNote） */
function endfieldNote(detail, now = Date.now()) {
  const dg = detail?.dungeon || {};
  const dm = detail?.dailyMission || {};
  let cur = Number(dg.curStamina) || 0;
  const max = Number(dg.maxStamina) || 0;
  if (!max) throw new Error('官方沒有回傳理智');
  const full = (Number(dg.maxTs) || 0) * 1000;
  // 沒滿又沒說什麼時候滿：不能當成已經滿了；回滿時間已經過了才是滿了
  if (cur < max && !full) throw new Error('官方沒有回傳理智');
  if (full && full <= now) cur = Math.max(cur, max);
  const act = [Number(dm.dailyActivation) || 0, Number(dm.maxDailyActivation) || 0];
  return {
    gameId: 'EFMI', at: now,
    stamina: { label: '理智', cur, max, fullAt: cur < max && full > now ? full : null },
    items: act[1] ? [{ label: '每日活躍', value: `${act[0]}/${act[1]}`, done: act[0] >= act[1] }] : [],
    expeditions: null,
  };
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

module.exports = { skSign, endfieldNote, normalizeEndfield, skSession, fetchEndfield, efAttendanceInfo, endfieldAttendance };
