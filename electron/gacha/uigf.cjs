// UIGF 標準格式（https://uigf.org）：星鐵 hkrpg、絕區零 nap、原神 hk4e
//   匯出：UIGF v4.0
//   匯入：UIGF v4.x，以及舊的 SRGF v1（星鐵）、UIGF v2／v3（原神）
// 終末地不在 UIGF 範圍內，仍用 ModHub 自己的 JSON。
const { toTw } = require('../characters.cjs');
const hsr = require('./hsr.cjs');
const zzz = require('./zzz.cjs');
const gi = require('./gi.cjs');

const GAMES = {
  SRMI: { key: 'hkrpg', mod: hsr, poolType: (p) => p.gacha, tz: { prod_official_usa: -5, prod_official_eur: 1 } },
  ZZMI: { key: 'nap', mod: zzz, poolType: (p) => p.real, tz: { prod_gf_us: -5, prod_gf_eu: 1 } },
  // 原神：gacha_type 保留原始值（角色活動祈願-2 是 400），uigf_gacha_type 是共用保底的分組（400 → 301）
  GIMI: { key: 'hk4e', mod: gi, poolType: (p) => p.gacha, poolFor: (t) => gi.poolOfType(t), rawType: (r) => r.gachaType, uigfType: true, tz: { os_usa: -5, os_euro: 1 } },
};
const GAME_NAMES = '星鐵、絕區零與原神';

const pad = (n) => String(n).padStart(2, '0');
const tzText = (h) => `${h < 0 ? '-' : '+'}${pad(Math.abs(Math.trunc(h)))}:${pad(Math.round((Math.abs(h) % 1) * 60))}`;

/** 毫秒時間 → 伺服器當地時間字串（紀錄沒有原始時間字串時才用） */
function localText(ms, tz) {
  const d = new Date(ms + tz * 3600e3);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function timezoneOf(gameId, account) {
  const g = GAMES[gameId];
  const region = account?.region || account?.server || '';
  // 從檔案匯入的帳號不知道伺服器：用檔案裡寫的時區
  return g.tz[region] ?? account?.timezone ?? 8;
}

/**
 * 匯出 UIGF v4.0
 * @param {string} gameId SRMI | ZZMI
 * @param {Array<{account, records}>} list
 */
function toUIGF(gameId, list, appVersion = '') {
  const g = GAMES[gameId];
  if (!g) throw new Error(`UIGF 只支援${GAME_NAMES}`);
  const typeOf = Object.fromEntries(g.mod.POOLS.map((p) => [p.key, String(g.poolType(p))]));
  return {
    info: { export_timestamp: Math.floor(Date.now() / 1000), export_app: 'ModHub', export_app_version: appVersion, version: 'v4.0' },
    [g.key]: list.map(({ account, records }) => {
      const tz = timezoneOf(gameId, account);
      return {
        uid: String(account.uid || account.id),
        timezone: tz,
        lang: 'zh-tw',
        list: records.filter((r) => typeOf[r.pool]).map((r) => ({
          gacha_id: r.bannerId || '',
          gacha_type: (g.rawType && g.rawType(r)) || typeOf[r.pool],
          ...(g.uigfType ? { uigf_gacha_type: typeOf[r.pool] } : {}),
          item_id: r.itemId || '',
          count: '1',
          time: r.timeText || localText(r.time, tz),
          name: r.name || '',
          item_type: r.kind || '',
          rank_type: String(r.rarity || ''),
          id: String(r.id),
        })),
      };
    }),
  };
}

const isOldUigf = (j) => /^v?[23]\b/i.test(String(j?.info?.uigf_version || '')) && Array.isArray(j.list);
const isUIGF = (j) => Boolean(j && typeof j === 'object' && j.info && (j.info.srgf_version || isOldUigf(j) || /^v4/i.test(String(j.info.version || ''))));
/** UIGF v2 沒寫時區：原神 9 位數 UID 的第一碼是伺服器（6 美服、7 歐服） */
const giZone = (uid) => (/^[67]\d{8}$/.test(String(uid)) ? { 6: -5, 7: 1 }[String(uid)[0]] : 8);

/**
 * 解析 UIGF v2～v4 / SRGF v1 → [{ uid, timezone, records, skipped }]
 * records 是 ModHub 內部格式（與從遊戲更新的一樣）
 */
function fromUIGF(gameId, j) {
  const g = GAMES[gameId];
  if (!g) throw new Error(`UIGF 只支援${GAME_NAMES}`);
  let blocks;
  if (j?.info?.srgf_version) {
    if (gameId !== 'SRMI') throw new Error('SRGF 是星鐵的紀錄格式');
    blocks = [{ uid: j.info.uid, timezone: j.info.region_time_zone, list: j.list }];
  } else if (isOldUigf(j)) {
    if (gameId !== 'GIMI') throw new Error('UIGF v2／v3 是原神的紀錄格式');
    blocks = [{ uid: j.info.uid, timezone: j.info.region_time_zone ?? giZone(j.info.uid), list: j.list }];
  } else {
    blocks = Array.isArray(j?.[g.key]) ? j[g.key] : [];
  }
  const byType = new Map(g.mod.POOLS.map((p) => [String(g.poolType(p)), p]));
  const out = [];
  for (const b of blocks) {
    const uid = String(b?.uid || '').trim();
    if (!/^\d{4,12}$/.test(uid) || !Array.isArray(b.list)) continue;
    const tz = b.timezone != null && b.timezone !== '' && Number.isFinite(Number(b.timezone)) ? Number(b.timezone) : 8;
    const records = [];
    let skipped = 0;
    for (const x of b.list) {
      const pool = g.poolFor ? g.poolFor(x?.uigf_gacha_type || x?.gacha_type) : byType.get(String(x?.gacha_type));
      if (!pool || !x.id || !x.time || !x.rank_type) { skipped++; continue; }
      const r = g.mod.norm({ ...x, uid }, pool, '');
      r.name = toTw(x.name || '');
      r.time = Date.parse(String(x.time).replace(' ', 'T') + tzText(tz)) || 0;
      records.push(r);
    }
    out.push({ uid, timezone: tz, records, skipped });
  }
  if (!out.length) throw new Error(`檔案裡沒有${{ SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神' }[gameId]}的紀錄`);
  return out;
}

module.exports = { toUIGF, fromUIGF, isUIGF, timezoneOf, GAMES };
