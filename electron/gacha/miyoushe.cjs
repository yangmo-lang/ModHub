// 米游社（中國大陸服）：把 HoYoLAB（國際服）的請求換成國服的網址、參數與簽名，
// 戰績、便籤、簽到、養成同步的查詢程式就能兩邊共用。這裡只放純邏輯，送出請求在 login.cjs。
// 網址、活動代碼與 DS 算法照 genshin.py（seriaati/genshin.py，MIT）的 routes.py、daily.py、utility/ds.py
const crypto = require('node:crypto');

const DS_SALT = 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs';
const DS_SALT_SIGN = 'LyD1rXqMv2GJhnwdvCBjFOKGiKuLY3aO';
const APP_VERSION = '2.11.1';
const SIGN_APP_VERSION = '2.70.1';

const PROVIDERS = {
  miyoushe: { label: '米游社（國服）', partition: 'persist:modhub-miyoushe', loginUrl: 'https://www.miyoushe.com/zzz/', gameBiz: 'nap_cn', cn: true },
  'miyoushe-sr': { label: '米游社（國服）', partition: 'persist:modhub-miyoushe-sr', loginUrl: 'https://www.miyoushe.com/sr/', gameBiz: 'hkrpg_cn', cn: true },
  'miyoushe-gi': { label: '米游社（國服）', partition: 'persist:modhub-miyoushe-gi', loginUrl: 'https://www.miyoushe.com/ys/', gameBiz: 'hk4e_cn', cn: true },
};
/** 國際服的 game_biz → 國服的登入分區 */
const PROVIDER_OF = { nap_global: 'miyoushe', hkrpg_global: 'miyoushe-sr', hk4e_global: 'miyoushe-gi' };

const RECORD = 'https://api-takumi-record.mihoyo.com';
const TAKUMI = 'https://api-takumi.mihoyo.com';
const ROLES_URL = (biz) => `${TAKUMI}/binding/api/getUserGameRolesByCookie?game_biz=${biz}`;

// 國際服網址開頭 → 國服（長的在前面）；sign：每日簽到，用另一組簽名
const ROUTES = [
  ['https://sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz', `${RECORD}/event/game_record_zzz/api/zzz`],
  ['https://bbs-api-os.hoyolab.com/game_record/hkrpg/api', `${RECORD}/game_record/app/hkrpg/api`],
  ['https://sg-public-api.hoyolab.com/event/game_record/genshin/api', `${RECORD}/game_record/app/genshin/api`],
  ['https://sg-public-api.hoyolab.com/event/luna/hkrpg/os', `${TAKUMI}/event/luna/hkrpg`, 'e202304121516551'],
  ['https://sg-public-api.hoyolab.com/event/luna/zzz/os', `${TAKUMI}/event/luna/zzz`, 'e202406242138391'],
  ['https://sg-hk4e-api.hoyolab.com/event/sol', `${TAKUMI}/event/luna/hk4e`, 'e202311201442471'],
  ['https://sg-act-public-api.hoyolab.com/event/rpgcultivate', `${TAKUMI}/event/rpgcultivate`],
  ['https://sg-public-api.hoyolab.com/event/rpgcultivate', `${TAKUMI}/event/rpgcultivate`],
  ['https://sg-act-public-api.hoyolab.com/event/nap_cultivate_tool', `${TAKUMI}/event/nap_cultivate_tool`],
  ['https://sg-act-public-api.hoyolab.com/common/badge/v1/login/account', `${TAKUMI}/common/badge/v1/login/account`],
  ['https://sg-public-api.hoyolab.com/event/e20200928calculate', `${TAKUMI}/event/e20200928calculate`],
];

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
/** 一般請求的 DS：網址參數依名稱排序後和內容一起簽 */
function ds(query, body, now, rand) {
  const t = Math.floor(now / 1000);
  const r = 100001 + Math.floor(rand() * 99999);
  return `${t},${r},${md5(`salt=${DS_SALT}&t=${t}&r=${r}&b=${body}&q=${query}`)}`;
}
/** 簽到的 DS：不含參數與內容 */
function signDs(now, rand) {
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const t = Math.floor(now / 1000);
  const r = Array.from({ length: 6 }, () => letters[Math.floor(rand() * letters.length)]).join('');
  return `${t},${r},${md5(`salt=${DS_SALT_SIGN}&t=${t}&r=${r}`)}`;
}

const localize = (s) => s.replace(/\b(nap|hkrpg|hk4e)_global\b/g, '$1_cn').replace(/\b(zh-tw|en-us)\b/g, 'zh-cn');
/** 網址參數：保留 id_list[] 這種寫法，不能被編碼（官方會說參數錯誤） */
const pairs = (query) => query.split('&').filter(Boolean).map((p) => {
  const at = p.indexOf('=');
  const dec = (x) => { try { return decodeURIComponent(x.replace(/\+/g, ' ')); } catch { return x; } };
  return at < 0 ? [dec(p), ''] : [dec(p.slice(0, at)), dec(p.slice(at + 1))];
});
const encodeKey = (k) => encodeURIComponent(k).replace(/%5B/g, '[').replace(/%5D/g, ']');

/**
 * 國際服的請求 → 國服的請求
 * @param role { uid, region }（簽到要帶角色）
 * @param device { id, fp }（米游社網頁自己產生的裝置識別，沒有就不帶）
 * @returns { url, init }；不認得的網址丟錯，不能把國服的登入送到國際服
 */
function translate(url, init = {}, { role = {}, device = {}, now = Date.now(), rand = Math.random } = {}) {
  const [base, query = ''] = String(url).split('?');
  const hit = ROUTES.find(([from]) => base === from || base.startsWith(`${from}/`));
  if (!hit) throw new Error('國服不支援這個查詢');
  const [from, to, act] = hit;
  let list = pairs(localize(query));
  let body = init.body == null ? '' : localize(String(init.body));
  if (act) {
    list = list.filter(([k]) => !['act_id', 'uid', 'region'].includes(k));
    list.push(['act_id', act], ['region', role.region || ''], ['uid', role.uid || '']);
    if (body) body = JSON.stringify({ ...JSON.parse(body), act_id: act, region: role.region || '', uid: role.uid || '' });
  }
  const sorted = [...list].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&');
  const headers = Object.fromEntries(Object.entries(init.headers || {}).filter(([k]) => !/^(ds|origin|referer|x-rpc-(app_version|client_type|lang|language|lrsag))$/i.test(k)));
  Object.assign(headers, {
    ds: act ? signDs(now, rand) : ds(sorted, body, now, rand),
    'x-rpc-app_version': act ? SIGN_APP_VERSION : APP_VERSION,
    'x-rpc-client_type': '5',
    Referer: act ? 'https://act.mihoyo.com/' : 'https://webstatic.mihoyo.com/',
    Origin: act ? 'https://act.mihoyo.com' : 'https://webstatic.mihoyo.com',
    ...(device.id && { 'x-rpc-device_id': device.id }),
    ...(device.fp && { 'x-rpc-device_fp': device.fp }),
  });
  return {
    url: `${to}${base.slice(from.length)}${list.length ? `?${list.map(([k, v]) => `${encodeKey(k)}=${encodeURIComponent(v)}`).join('&')}` : ''}`,
    init: { ...init, headers, ...(body && { body }) },
  };
}

/** 給使用者看的訊息：國服帳號的問題要去米游社處理，不是 HoYoLAB */
const text = (s) => String(s ?? '').replace(/ ?HoYoLAB ?/g, '米游社');
/** 執行 fn，錯誤訊息裡的 HoYoLAB 換成米游社（只有國服角色才換） */
async function asCn(role, fn) {
  if (!role?.cn) return fn();
  try { return await fn(); } catch (e) { e.message = text(e.message); throw e; }
}

/** 官方簽到頁：需要人機驗證時讓使用者自己去（米游社首頁的「签到福利」） */
const SIGN_PAGES = { SRMI: 'https://www.miyoushe.com/sr/', ZZMI: 'https://www.miyoushe.com/zzz/', GIMI: 'https://www.miyoushe.com/ys/' };

module.exports = { PROVIDERS, PROVIDER_OF, ROLES_URL, SIGN_PAGES, translate, text, asCn };
