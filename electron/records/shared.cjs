// 戰績共用常數與工具（時間、排名、稀有度排序、專武角標、HoYoLAB DS 簽名與錯誤處理）
const crypto = require('node:crypto');
const { apiLang } = require('../i18n/main.cjs');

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
const STARS = (n, max = 3) => '★'.repeat(Math.max(0, Math.min(max, n))) + '☆'.repeat(Math.max(0, max - Math.max(0, n)));

/** 依稀有度、等級排序 */
const RARITY_RANK = { S: 5, A: 4, B: 3 };
const rarityNum = (r) => (typeof r === 'number' ? r : RARITY_RANK[r] || Number(String(r || '').replace(/\D/g, '')) || 0);
const byRarityLevel = (a, b) => rarityNum(b.rarity) - rarityNum(a.rarity) || (b.level || 0) - (a.level || 0) || String(a.name).localeCompare(String(b.name));

/**
 * 身上生效中的套裝。pieces = [{ key, name, icon }]，key 相同算同一套（icon 取第一件的）
 * tiers 是件數門檻（大的在前），n 記最高達到的那一級。讀不到裝備（pieces 是 undefined）回 undefined，跟「沒有生效的套裝」分開
 */
function activeSets(pieces, tiers) {
  if (!pieces) return undefined;
  const sets = new Map();
  for (const p of pieces) {
    if (!p?.key) continue;
    const s = sets.get(String(p.key)) || { name: p.name || '', icon: p.icon || '', count: 0 };
    s.count++;
    sets.set(String(p.key), s);
  }
  return [...sets.values()].map(({ name, icon, count }) => ({ name, icon, n: tiers.find((x) => count >= x) })).filter((s) => s.n).sort((a, b) => b.n - a.n);
}

/**
 * 頭像右上角的「幾+幾」：命座／星魂／影畫／潛能，穿專武時再加上精煉／疊影（專武的判定見 signature.cjs）
 * 例：6 命 + 精煉 1 的專武 → '6+1'；沒穿專武 → '6'
 */
function badgeOf(cons, weapon, sig) {
  const c = Number(cons) || 0;
  if (sig && weapon && weapon.refineNum != null) return `${c}+${weapon.refineNum}`;
  return String(c);
}

/**
 * 這次哪些沒讀到，存檔時拿上次的補（records-main.cjs keepPrevious）；都讀到了就不帶這個欄位
 * roster：角色清單沒讀到，characters 只是概況附的前幾位；unread：清單有、裝備沒讀到的角色 id；lost：沒讀到的挑戰
 */
function partialOf(out, { roster = false, unread = [], lost = [] }) {
  const short = roster && out.characters.length > 0;
  return short || unread.length || lost.length ? { partial: { roster: short, unread, lost } } : {};
}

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
    'x-rpc-language': apiLang(),
    'x-rpc-lang': apiLang(),
  };
}

function hoyoError(where, j, game) {
  const code = j?.retcode;
  if (code === -100 || code === 10001) return new Error(`${where}：HoYoLAB 登入已失效（${code}），請在上方「官方帳號」登出，再重新登入`);
  if (code === 10102) return new Error(`${where}：戰績沒有公開（10102），請到 HoYoLAB「戰績 → 設定」打開「在戰績上展示」與「角色詳情」`);
  if (code === 1034 || code === 10035 || code === 10041 || code === 5003) return new Error(`${where}：HoYoLAB 要求驗證（${code}），請先在瀏覽器打開 HoYoLAB 戰績頁通過驗證後再查詢`);
  if (code === 10104) return new Error(`${where}：這個帳號沒有綁定${game}角色（10104）`);
  return new Error(`${where}：${code} ${j?.message || ''}`.trim());
}

module.exports = {
  RECORD_GAMES, HSR_RECORD, ZZZ_RECORD, GI_RECORD, DS_SALT_OS, SK, SK_PLATFORM, SK_VNAME,
  fmtTime, fmtSecs, fmtPercent, stat, compact, STARS, byRarityLevel, badgeOf, activeSets, partialOf,
  hoyoDs, hoyoHeaders, hoyoError,
};
