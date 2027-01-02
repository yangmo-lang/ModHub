// 桌面提醒（設定 remindEnabled，總覽「每日簽到」那一列開關）：體力快滿、派遣完成、卡池剩一天
//
// - 平常每 2 小時讀一次即時便籤，之間照回滿時間推算；要提醒前再讀一次確認，已經用掉的不會誤報
// - 同一件事只提醒一次（<userData>\reminders.json），重開 ModHub 也不重複
// - 定時的自動每日會在滿之前幫忙用掉的，不提醒
const path = require('node:path');
const { readJson, writeJsonQuiet, isObject } = require('./json-store.cjs');
const { currentPools, readCodexCache } = require('./overview.cjs');

const MIN = 60000;
const SOON_MS = 60 * MIN; // 體力剩多久滿就提醒
const READ_MS = 120 * MIN;
const RETRY_MS = 20 * MIN; // 讀不到，或剛讀過還沒到時間
const FRESH_MS = 5 * MIN;
const RUN_MS = 60 * MIN; // 自動每日大約要跑這麼久
const NAMES = { SRMI: '星鐵', WWMI: '鳴潮', ZZMI: '絕區零', EFMI: '終末地', GIMI: '原神' };

const usable = (n) => Boolean(n?.loggedIn && !n.error && !n.stale);
const clock = (at) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** 下一次 HH:MM 是什麼時候 */
function nextAt(time, now) {
  const [h, m] = String(time).split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m || 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * 便籤 → 每件事什麼時候該提醒；at 是 null 表示沒有這件事
 * @param daily 這個遊戲定時自動每日的時間 'HH:MM'（沒有就空的）
 */
function noteEvents(n, now, daily) {
  const s = n.stamina;
  const ex = n.expeditions;
  const full = s?.max > 0 ? s.fullAt || (s.cur >= s.max ? now : null) : null;
  // 滿之前定時的自動每日就會跑，或這一小時內剛開始跑：會幫忙用掉
  const handled = full && daily && nextAt(daily, now - RUN_MS) <= Math.max(full, now);
  return {
    stamina: full && !handled ? full - SOON_MS : null,
    expedition: ex?.total > 0 ? (ex.done >= ex.total ? now : ex.nextAt || null) : null,
  };
}

/** @param ctx { userData(), getSettings(), readNotes(), notify({ title, body, level }), dailyTime?(gameId), refreshPools?(gameId), games?, t? } */
function createReminders({ userData, getSettings, readNotes, notify, dailyTime = () => '', refreshPools = null, games = Object.keys(NAMES), t = require('./i18n/main.cjs').t }) {
  const file = () => path.join(userData(), 'reminders.json');
  const read = () => readJson(file(), () => ({}), { validate: isObject, soft: true });
  let notes = {};
  let readAt = 0;
  let nextRead = 0;
  let nextPools = 0;
  const poolsTried = {}; // 遊戲 → 上次更新卡池資料的時間
  let fails = 0;
  let busy = false;

  /** 該提醒的便籤事項；順便把已經過去的（體力用掉了、派遣重派了）清掉，下次滿了才會再提醒 */
  function dueNotes(now, told) {
    const due = [];
    let next = Infinity;
    for (const [g, n] of Object.entries(notes)) {
      if (!usable(n)) continue;
      for (const [kind, at] of Object.entries(noteEvents(n, now, dailyTime(g)))) {
        const key = `${g}:${kind}`;
        if (at && at <= now) { if (!told[key]) due.push({ key, g, kind, n }); } else { delete told[key]; if (at) next = Math.min(next, at); }
      }
    }
    return { due, next };
  }
  function textOf({ kind, n }, now) {
    if (kind === 'expedition') return '派遣已完成，可以領取了';
    const { label, fullAt } = n.stamina;
    return fullAt && fullAt > now ? `${label}快滿了（${clock(fullAt)} 滿）` : `${label}已經滿了`;
  }

  async function refresh(now) {
    try { notes = (await readNotes()) || {}; } catch { notes = {}; }
    readAt = now;
    // 讀不到先早點再試；一直讀不到（例如官方要求驗證）就照平常的間隔，不要一直打
    fails = Object.values(notes).some((n) => n?.loggedIn && !usable(n)) ? fails + 1 : 0;
    nextRead = now + (fails && fails <= 3 ? RETRY_MS : READ_MS);
  }

  async function checkNotes(now, told) {
    if (now >= nextRead) await refresh(now);
    let r = dueNotes(now, told);
    // 推算的：真的要提醒前再讀一次，可能已經在遊戲裡用掉了
    if (r.due.length && now - readAt > FRESH_MS) { await refresh(now); r = dueNotes(now, told); }
    nextRead = Math.min(nextRead, Math.max(r.next, now + RETRY_MS));
    for (const g of new Set(r.due.map((d) => d.g))) {
      const mine = r.due.filter((d) => d.g === g);
      notify({ title: `${NAMES[g] || g}提醒`, body: mine.map((d) => t(textOf(d, now))).join('；'), level: 'info' });
      for (const d of mine) told[d.key] = now;
    }
  }

  function checkPools(now, told) {
    if (now < nextPools) return;
    nextPools = now + 30 * MIN;
    keepPools(now);
    for (const key of Object.keys(told)) if (key.startsWith('pool:') && told[key] < now) delete told[key];
    for (const g of games) {
      const ending = currentPools(readCodexCache(userData(), g)?.preview, now, 50).filter((p) => !p.upcoming && p.hoursLeft && !told[`pool:${g}:${p.end}`]);
      if (!ending.length) continue;
      const end = ending[0].end; // 同一個時間結束的一起講
      const same = ending.filter((p) => p.end === end);
      const names = [...new Set(same.flatMap((p) => (p.items.length ? p.items.map((x) => x.name) : [p.name || p.type])))];
      notify({ title: `${NAMES[g] || g}卡池快結束了`, body: `${names.slice(0, 4).join('、')}：剩 ${same[0].hoursLeft} 小時`, level: 'info' });
      told[`pool:${g}:${end}`] = end;
    }
  }

  /** 卡池資料平常是打開圖鑑才更新：一直縮在系統匣的話會過期，之後的卡池就提醒不到。看過圖鑑的遊戲每天更新一次，一次一個 */
  function keepPools(now) {
    if (!refreshPools) return;
    const g = games.find((x) => {
      const at = readCodexCache(userData(), x)?.fetchedAt;
      return at && now - at > 24 * 60 * MIN && now - (poolsTried[x] || 0) > 6 * 60 * MIN;
    });
    if (!g) return;
    poolsTried[g] = now;
    Promise.resolve().then(() => refreshPools(g)).catch((e) => console.warn(`${g} 卡池更新失敗：`, e));
  }

  async function tick(now = Date.now()) {
    if (busy) return;
    if (!getSettings().remindEnabled) { nextRead = 0; nextPools = 0; return; }
    busy = true;
    try {
      const told = read();
      const before = JSON.stringify(told);
      checkPools(now, told);
      await checkNotes(now, told);
      if (JSON.stringify(told) !== before) writeJsonQuiet(file(), told);
    } catch (e) { console.warn('桌面提醒檢查失敗：', e); } finally { busy = false; }
  }
  let timer = null;
  return {
    tick,
    start() { timer = setInterval(() => tick(), MIN); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}

module.exports = { createReminders, noteEvents, nextAt };
