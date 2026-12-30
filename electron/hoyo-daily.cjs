// HoYoLAB 每日：即時便籤（體力、委託、派遣）、網頁每日簽到、兌換碼（星鐵、絕區零、原神，國際服）
// 端點與欄位照 genshin.py 1.7.x（routes.py、daily.py、hoyolab.py、models/*/chronicle/notes.py），
// 這裡只放純邏輯：請求由呼叫端注入（fetchJson = 帶 HoYoLAB 登入 cookie 的請求）
const crypto = require('node:crypto');
const { apiLang } = require('./i18n/main.cjs');

const DS_SALT_OS = '6s25p5ox5y14umn1p61aqyyvbvvl3lrt';
function ds(now = Date.now(), rand = Math.random) {
  const t = Math.floor(now / 1000);
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let r = '';
  for (let i = 0; i < 6; i++) r += letters[Math.floor(rand() * letters.length)];
  return `${t},${r},${crypto.createHash('md5').update(`salt=${DS_SALT_OS}&t=${t}&r=${r}`).digest('hex')}`;
}
const recordHeaders = () => ({ ds: ds(), 'x-rpc-app_version': '1.5.0', 'x-rpc-client_type': '5', 'x-rpc-language': 'zh-tw', 'x-rpc-lang': 'zh-tw' });

const GAMES = {
  SRMI: {
    name: '星鐵', biz: 'hkrpg_global',
    note: 'https://bbs-api-os.hoyolab.com/game_record/hkrpg/api/note',
    sign: { base: 'https://sg-public-api.hoyolab.com/event/luna/hkrpg/os', act: 'e202303301540311', game: 'hkrpg' },
    code: { url: 'https://public-operation-hkrpg.hoyoverse.com/common/apicdkey/api/webExchangeCdkeyRisk', post: true, origin: 'https://hsr.hoyoverse.com' },
  },
  ZZMI: {
    name: '絕區零', biz: 'nap_global',
    note: 'https://sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz/note',
    sign: { base: 'https://sg-public-api.hoyolab.com/event/luna/zzz/os', act: 'e202406031448091', game: 'zzz' },
    code: { url: 'https://public-operation-nap.hoyoverse.com/common/apicdkey/api/webExchangeCdkeyRisk', post: true, origin: 'https://zenless.hoyoverse.com' },
  },
  GIMI: {
    name: '原神', biz: 'hk4e_global',
    note: 'https://sg-public-api.hoyolab.com/event/game_record/genshin/api/dailyNote',
    sign: { base: 'https://sg-hk4e-api.hoyolab.com/event/sol', act: 'e202102251931481', game: 'hk4e' },
    code: { url: 'https://public-operation-hk4e.hoyoverse.com/common/apicdkey/api/webExchangeCdkey', post: false, origin: 'https://genshin.hoyoverse.com' },
  },
};
const GAME_IDS = Object.keys(GAMES);

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** 「再過 sec 秒」→ 時間戳（0 或負數 = 已經滿了） */
const after = (sec, now) => (n(sec) > 0 ? now + n(sec) * 1000 : null);

function apiError(where, j) {
  const code = j?.retcode;
  if (code === -100 || code === 10001) return new Error(`${where}：HoYoLAB 登入已失效（${code}），請重新登入`);
  if (code === 10102) return new Error(`${where}：戰績沒有公開（10102），請到 HoYoLAB「戰績 → 設定」打開「在戰績上展示」與「即時便籤」`);
  if (code === 1034 || code === 10035 || code === 10041 || code === 5003) return new Error(`${where}：HoYoLAB 要求驗證（${code}），請先在瀏覽器打開 HoYoLAB 通過驗證`);
  return new Error(`${where}：${code ?? ''} ${j?.message || ''}`.trim());
}

/**
 * 即時便籤 → 統一格式
 * { stamina: { label, cur, max, fullAt }, reserve?, items: [{ label, value, done }], expeditions?: { done, total, nextAt } }
 */
function parseNote(gameId, d, now = Date.now()) {
  if (!d) return null;
  if (gameId === 'SRMI') {
    const ex = d.expeditions || [];
    const left = ex.map((e) => n(e.remaining_time)).filter((x) => x > 0);
    return {
      stamina: { label: '開拓力', cur: n(d.current_stamina), max: n(d.max_stamina), fullAt: after(d.stamina_recover_time, now) },
      reserve: d.current_reserve_stamina != null ? { label: '後備開拓力', cur: n(d.current_reserve_stamina), full: !!d.is_reserve_stamina_full } : null,
      items: [
        { label: '每日實訓', value: `${n(d.current_train_score)}/${n(d.max_train_score)}`, done: n(d.current_train_score) >= n(d.max_train_score) && n(d.max_train_score) > 0 },
        { label: '模擬宇宙積分', value: `${n(d.current_rogue_score)}/${n(d.max_rogue_score)}`, done: n(d.current_rogue_score) >= n(d.max_rogue_score) && n(d.max_rogue_score) > 0 },
        d.weekly_cocoon_limit != null && { label: '本週首領減半', value: `剩 ${n(d.weekly_cocoon_cnt)}/${n(d.weekly_cocoon_limit)}`, done: n(d.weekly_cocoon_cnt) === 0 },
      ].filter(Boolean),
      expeditions: { done: ex.filter((e) => e.status === 'Finished' || n(e.remaining_time) <= 0).length, total: n(d.total_expedition_num) || ex.length, nextAt: left.length ? now + Math.max(...left) * 1000 : null },
    };
  }
  if (gameId === 'ZZMI') {
    const e = d.energy || {};
    const p = e.progress || e;
    const v = d.vitality || {};
    const bounty = d.bounty_commission;
    const weekly = d.weekly_task;
    return {
      stamina: { label: '電量', cur: n(p.current), max: n(p.max), fullAt: after(e.restore, now) },
      items: [
        { label: '今日活躍度', value: `${n(v.current)}/${n(v.max)}`, done: n(v.current) >= n(v.max) && n(v.max) > 0 },
        { label: '刮刮卡', value: d.card_sign === 'CardSignDone' ? '已刮' : '未刮', done: d.card_sign === 'CardSignDone' },
        d.vhs_sale?.sale_state && { label: '錄像店', value: d.vhs_sale.sale_state === 'SaleStateDone' ? '可收營收' : d.vhs_sale.sale_state === 'SaleStateDoing' ? '營業中' : '未營業', done: d.vhs_sale.sale_state !== 'SaleStateDone' },
        bounty && { label: '懸賞委託', value: `${n(bounty.num)}/${n(bounty.total)}`, done: n(bounty.num) >= n(bounty.total) && n(bounty.total) > 0 },
        weekly && { label: '每週嗡嗡點', value: `${n(weekly.cur_point)}/${n(weekly.max_point)}`, done: n(weekly.cur_point) >= n(weekly.max_point) && n(weekly.max_point) > 0 },
      ].filter(Boolean),
      expeditions: null,
    };
  }
  // 原神
  const ex = d.expeditions || [];
  const left = ex.map((e) => n(e.remained_time)).filter((x) => x > 0);
  const tasks = d.daily_task || {};
  const t = d.transformer?.recovery_time;
  return {
    stamina: { label: '原粹樹脂', cur: n(d.current_resin), max: n(d.max_resin), fullAt: after(d.resin_recovery_time, now) },
    items: [
      { label: '每日委託', value: `${n(d.finished_task_num ?? tasks.finished_num)}/${n(d.total_task_num ?? tasks.total_num)}${(d.is_extra_task_reward_received ?? tasks.is_extra_task_reward_received) ? '（已領獎）' : ''}`, done: !!(d.is_extra_task_reward_received ?? tasks.is_extra_task_reward_received) },
      d.max_home_coin > 0 && { label: '洞天寶錢', value: `${n(d.current_home_coin)}/${n(d.max_home_coin)}`, done: n(d.current_home_coin) < n(d.max_home_coin) },
      d.resin_discount_num_limit != null && { label: '本週首領減半', value: `剩 ${n(d.remain_resin_discount_num)}/${n(d.resin_discount_num_limit)}`, done: n(d.remain_resin_discount_num) === 0 },
      t?.reached != null && { label: '參量質變儀', value: t.reached ? '可以使用' : `${n(t.Day) ? `${n(t.Day)} 天` : ''}${n(t.Hour) ? `${n(t.Hour)} 小時` : ''}${!n(t.Day) && !n(t.Hour) ? `${n(t.Minute)} 分` : ''}後`, done: !t.reached },
    ].filter(Boolean),
    expeditions: { done: ex.filter((e) => e.status === 'Finished' || n(e.remained_time) <= 0).length, total: n(d.max_expedition_num) || ex.length, nextAt: left.length ? now + Math.max(...left) * 1000 : null },
  };
}

async function fetchNote({ gameId, role, fetchJson, now = Date.now() }) {
  const g = GAMES[gameId];
  const q = new URLSearchParams({ server: role.region, role_id: role.uid });
  const j = await fetchJson(`${g.note}?${q}`, { headers: recordHeaders() });
  if (j?.retcode !== 0) throw apiError(`${g.name}即時便籤`, j);
  // 欄位改名時不要顯示「0/0 已滿」、還列進「今天還沒做」
  const max = { SRMI: j.data?.max_stamina, ZZMI: (j.data?.energy?.progress || j.data?.energy)?.max, GIMI: j.data?.max_resin }[gameId];
  if (!(n(max) > 0)) throw new Error(`${g.name}即時便籤：HoYoLAB 回應的格式和預期不同，讀不到體力（請更新 ModHub）`);
  return { gameId, uid: role.uid, name: role.name || '', at: now, ...parseNote(gameId, j.data, now) };
}

// ---------------- 每日簽到 ----------------
const signHeaders = (g) => ({ 'x-rpc-signgame': g.sign.game, Referer: 'https://act.hoyolab.com/', Origin: 'https://act.hoyolab.com', 'Content-Type': 'application/json;charset=UTF-8' });

/** 今天簽了沒、這個月簽了幾天、今天的獎勵 */
async function signInfo({ gameId, fetchJson }) {
  const g = GAMES[gameId];
  const q = `act_id=${g.sign.act}&lang=${apiLang()}`;
  const j = await fetchJson(`${g.sign.base}/info?${q}`, { headers: signHeaders(g) });
  if (j?.retcode !== 0) throw apiError(`${g.name}簽到狀態`, j);
  if (typeof j.data?.is_sign !== 'boolean') throw new Error(`${g.name}簽到狀態：HoYoLAB 回應的格式和預期不同（請更新 ModHub）`);
  let reward = null;
  try {
    const h = await fetchJson(`${g.sign.base}/home?${q}`, { headers: signHeaders(g) });
    const days = n(j.data?.total_sign_day);
    const idx = j.data?.is_sign ? days - 1 : days;
    const a = h?.data?.awards?.[idx];
    if (a) reward = { name: a.name, cnt: n(a.cnt), icon: a.icon || '' };
  } catch {}
  return { signed: !!j.data?.is_sign, days: n(j.data?.total_sign_day), today: j.data?.today || '', reward };
}

/**
 * 簽到：回傳 { ok, already, captcha, message, days, reward }
 * -5003 = 今天已經簽過；回應帶 gt_result.is_risk = 被要求人機驗證（要到官方網頁手動簽）
 */
async function signIn({ gameId, fetchJson }) {
  const g = GAMES[gameId];
  const j = await fetchJson(`${g.sign.base}/sign?lang=zh-tw`, { method: 'POST', headers: signHeaders(g), body: JSON.stringify({ act_id: g.sign.act, lang: 'zh-tw' }) });
  // genshin.py errors.check_for_geetest：risk_code ≠ 0 且有 gt、challenge、success ≠ 0
  const gt = j?.data?.gt_result || j?.data;
  const risk = !!(gt && n(gt.risk_code) !== 0 && gt.gt && gt.challenge && n(gt.success) !== 0);
  if (j?.retcode === -5003) return { ok: true, already: true, message: '今天已經簽到過' };
  if (j?.retcode === 0 && risk) return { ok: false, captcha: true, message: 'HoYoLAB 要求人機驗證，請到官方簽到頁手動簽到' };
  if (j?.retcode !== 0) throw apiError(`${g.name}簽到`, j);
  return { ok: true, already: false, message: '簽到成功' };
}

/** 官方簽到頁（要人機驗證時讓使用者自己去） */
const SIGN_PAGES = {
  SRMI: 'https://act.hoyolab.com/bbs/event/signin/hkrpg/e202303301540311.html',
  ZZMI: 'https://act.hoyolab.com/bbs/event/signin/zzz/e202406031448091.html',
  GIMI: 'https://act.hoyolab.com/ys/event/signin-sea-v3/index.html?act_id=e202102251931481',
};

// ---------------- 兌換碼 ----------------
/** 兌換碼：英數字 5~20 碼；支援直接貼官方兌換連結（?code=XXXX）或空白、逗號、換行分隔的多組碼 */
function parseCodes(text) {
  const seen = new Set();
  const out = [];
  const push = (raw) => {
    const c = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length >= 5 && c.length <= 20 && !seen.has(c)) { seen.add(c); out.push(c); }
  };
  const rest = String(text || '').replace(/https?:\/\/[^\s,，、;；|]+/gi, (url) => {
    try {
      const u = new URL(url);
      for (const k of ['code', 'cdkey', 'redeem', 'gift']) {
        for (const v of u.searchParams.getAll(k)) push(v);
      }
    } catch { /* ignore malformed URL */ }
    return ' ';
  });
  for (const raw of rest.toUpperCase().split(/[\s,，、;；|]+/)) push(raw);
  return out;
}

const CODE_ERRORS = {
  '-2001': '兌換碼已過期', '-2003': '兌換碼格式不對', '-2004': '兌換碼無效',
  '-2006': '兌換碼已達使用上限', '-2008': '這個兌換碼不能在此伺服器使用', '-2014': '兌換碼尚未啟用',
  '-2016': '兌換太頻繁，請稍後再試', '-2017': '這個兌換碼已經用過了', '-2018': '這個兌換碼已經用過了',
  '-2021': '遊戲等級不足', '-2011': '遊戲等級不足',
  '-1071': 'HoYoLAB 登入已失效，請重新登入', '-1073': '這個帳號沒有綁定遊戲角色',
};

/** 兌換一個碼：回傳 { code, ok, used, message } */
async function redeem({ gameId, role, code, fetchJson, now = Date.now(), uuid = crypto.randomUUID }) {
  const g = GAMES[gameId];
  const headers = { Origin: g.code.origin, Referer: `${g.code.origin}/` };
  let j;
  if (g.code.post) {
    j = await fetchJson(g.code.url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cdkey: code, device_uuid: uuid(), game_biz: g.biz, lang: 'zh-tw', platform: '4', region: role.region, t: Math.floor(now / 1000), uid: role.uid }),
    });
  } else {
    const q = new URLSearchParams({ uid: role.uid, region: role.region, lang: 'zh-tw', cdkey: code, game_biz: g.biz, sLangKey: 'zh-tw' });
    j = await fetchJson(`${g.code.url}?${q}`, { headers });
  }
  const rc = j?.retcode;
  if (rc === 0) return { code, ok: true, message: '兌換成功，獎勵會寄到遊戲內信箱' };
  const used = rc === -2017 || rc === -2018;
  return { code, ok: false, used, retcode: rc, message: CODE_ERRORS[String(rc)] || `${rc ?? ''} ${j?.message || '兌換失敗'}`.trim() };
}

// ---------------- 定時簽到 ----------------
const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function parseTime(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return { h: Number(m[1]), m: Number(m[2]) };
}
/**
 * 該不該自動簽到：開了定時、今天的時間已到、今天還沒自動簽過。
 * 和自動每日不同：簽到不會動到遊戲畫面，所以晚開 ModHub 也照樣補簽（每天最多一次）
 */
function signDue(now, { signScheduleEnabled, signScheduleTime, signLastDate }) {
  if (!signScheduleEnabled) return false;
  const t = parseTime(signScheduleTime);
  if (!t) return false;
  if (signLastDate === dateKey(now)) return false;
  return now.getHours() * 60 + now.getMinutes() >= t.h * 60 + t.m;
}

module.exports = { GAMES, GAME_IDS, SIGN_PAGES, parseNote, fetchNote, signInfo, signIn, parseCodes, redeem, signDue, parseTime, dateKey, recordHeaders };
