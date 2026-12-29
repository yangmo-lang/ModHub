// 離愁軒（wiki.lcx.cab）終末地抽卡紀錄 → ModHub「歷史摘要」
//
// 離愁軒頁面只顯示每期卡池的摘要：卡池名稱、日期、合計抽數、已墊、每個 6★（名稱、日期、抽數、歪）與加急次數，
// 沒有逐抽紀錄。這裡把使用者登入後頁面上看到的內容（DOM 讀出來的資料）整理成 ModHub 的卡池格式，
// 用來補 ModHub 逐抽紀錄開始之前的卡池。不呼叫離愁軒的 API。
const { toTw } = require('../characters.cjs');
const { isObject } = require('../json-store.cjs');

const GROUP_KEY = {
  limited: 'char:E_CharacterGachaPoolType_Special',
  weapon: 'weapon',
  standard: 'char:E_CharacterGachaPoolType_Standard',
  newbie: 'char:E_CharacterGachaPoolType_Beginner',
  joint: 'char:E_CharacterGachaPoolType_Joint',
};

const DAY = 86400000;
const EARLY = 1.5 * DAY; // 離愁軒用中國時間，時差最多讓日期比這台電腦早一天

/** 頁面上的日期沒有年份：取不晚於 limit 的最近一次，當地中午的時間戳 */
function dayMs(month, day, limit) {
  const top = new Date(limit).getFullYear();
  for (let y = top; y > top - 9; y--) {
    const d = new Date(y, month - 1, day, 12, 0, 0);
    if (d.getMonth() === month - 1 && d.getTime() <= limit) return d.getTime();
  }
  return 0;
}

/** limit：這一池最晚到什麼時候 */
function parseHead(head, limit) {
  const h = String(head || '').replace(/\s+/g, ' ').trim();
  const m = /^(.*?)\s*(\d{1,2})月(\d{1,2})日\s*~\s*(\d{1,2})月(\d{1,2})日/.exec(h);
  const num = (re) => { const x = re.exec(h); return x ? Number(x[1]) : null; };
  return {
    name: toTw((m ? m[1] : h.split(' ')[0]).trim()),
    from: m ? [+m[2], +m[3]] : null,
    end: m ? dayMs(+m[4], +m[5], limit) : 0,
    total: num(/合计\s*(\d+)\s*抽/) ?? num(/合計\s*(\d+)\s*抽/),
    pad: num(/垫\s*(\d+)/) ?? num(/(?:大保底|保底)\s*(\d+)\s*\//),
  };
}

// 卡池新→舊排，前一張卡片的時間就是下一張的上限。同時開的池順序可能稍微前後，所以放寬一點
const OVERLAP = { weapon: 150 * DAY };
const overlapOf = (kind) => OVERLAP[kind] || 60 * DAY;

const LAUNCH = new Date(2026, 0, 20).getTime(); // 終末地 2026-01-22 開服

/** 頁面就是新→舊；照這個順序推會推到開服以前，才是反過來排（不能只看月日往前往後：隔半年以上沒抽就分不出來） */
function newestFirst(cards, latest, kind) {
  let limit = latest;
  for (const c of cards) {
    const { end } = parseHead(c.head, limit);
    if (end && end < LAUNCH) return false;
    if (end) limit = Math.min(latest, end + overlapOf(kind));
  }
  return true;
}

/**
 * @param scraped { limited|weapon|standard|newbie|joint: [{ head, items: [{ six, pull, date, stamps, fives }] }] }（每池新→舊）
 * @returns { source, fetchedAt, groups: { [groupKey]: [Banner(舊→新)] } }
 */
function parse(scraped, { now = Date.now() } = {}) {
  const groups = {};
  for (const [kind, cards] of Object.entries(scraped || {})) {
    const key = GROUP_KEY[kind];
    if (!key || !Array.isArray(cards)) continue;
    const banners = [];
    const latest = now + EARLY;
    let limit = latest;
    for (const card of newestFirst(cards, latest, kind) ? cards : [...cards].reverse()) {
      const { from, ...h } = parseHead(card.head, limit);
      if (h.end) limit = Math.min(latest, h.end + overlapOf(kind));
      // 同一張卡片的 6★ 也是新→舊，開始日期不會晚於最舊的那一隻
      let bound = h.end ? h.end + 7 * DAY : latest;
      const times = new Map();
      for (const it of card.items || []) {
        const dm = it.six && /^(\d{1,2})-(\d{1,2})$/.exec(it.date || '');
        if (!dm) continue;
        const t = dayMs(+dm[1], +dm[2], Math.min(bound, latest));
        if (t) { times.set(it, t); bound = t + 7 * DAY; }
      }
      h.start = from ? dayMs(from[0], from[1], Math.min(bound, h.end)) : 0;
      const items = [...(card.items || [])].reverse(); // 舊 → 新
      let nth = 0;
      let free = 0;
      const entries = [];
      for (const it of items) {
        const stamps = it.stamps || [];
        const count = Number(it.pull) || 0;
        if (it.six) {
          nth += count;
          entries.push({
            type: 'top',
            name: toTw(it.six),
            pity: count,
            isUp: kind === 'limited' || kind === 'weapon' || kind === 'joint' ? !stamps.includes('歪') : null,
            free: false,
            time: times.get(it) || h.end,
            nth,
            fives: (it.fives || []).map(toTw),
          });
        } else if (stamps.includes('免')) {
          free += count;
          nth += count;
          entries.push({ type: 'free', count, time: h.start });
        }
      }
      banners.push({ ...h, free, paid: h.total, entries, ...(card.source ? { source: card.source } : {}), ...(card.note ? { note: card.note } : {}) });
    }
    groups[key] = banners.sort((a, b) => a.end - b.end);
  }
  return { source: 'lcx', fetchedAt: now, groups };
}

const PERMANENT = new Set([GROUP_KEY.standard, GROUP_KEY.newbie]); // 一直開著的池，只有開始和早期的 6★ 會差到年份
const addYears = (t, n) => { const d = new Date(t); d.setFullYear(d.getFullYear() + n); return d.getTime(); };
const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };

/** 年份是推算的：以前存過同一池、日期也合理時，不要把它往後挪一年 */
function keepYear(key, b, old, latest) {
  if (!old?.start || !b.start || old.start > old.end || old.end > latest) return b; // 存的已經被挪到未來：用新的
  const entries = (b.entries || []).map((e) => {
    const o = (old.entries || []).find((x) => x.type === e.type && x.name === e.name && x.pity === e.pity && x.time < e.time && sameDay(x.time, e.time));
    return o ? { ...e, time: o.time } : e;
  });
  const years = Math.round((b.start - old.start) / (365.25 * DAY));
  // 抽數沒變就是同一份內容，結束日期也沒變
  const end = PERMANENT.has(key) && b.total === old.total && sameDay(b.end, old.end) ? Math.min(b.end, old.end) : b.end;
  if (years < 1 || Math.abs(addYears(b.start, -years) - old.start) > 45 * DAY) return { ...b, end, entries };
  const start = addYears(b.start, -years);
  if (PERMANENT.has(key)) return { ...b, start, end, entries };
  return { ...b, start, end: addYears(b.end, -years), entries: entries.map((e, i) => (e.time === b.entries[i].time ? { ...e, time: addYears(e.time, -years) } : e)) };
}

/** 把另一份摘要併進現有的 history：同類型同名的卡池以新的為準 */
function mergeInto(history, extra) {
  const out = { ...(history || { source: extra.source, groups: {} }), groups: { ...(history?.groups || {}) } };
  if (extra.fetchedAt) out.fetchedAt = extra.fetchedAt;
  const latest = (extra.fetchedAt || Date.now()) + EARLY;
  for (const [key, banners] of Object.entries(extra.groups || {})) {
    const stored = out.groups[key] || [];
    const only = (list, name) => { const hit = list.filter((b) => b.name === name); return hit.length === 1 ? hit[0] : null; };
    const names = new Set(banners.map((b) => b.name));
    const next = banners.map((b) => (only(banners, b.name) ? keepYear(key, b, only(stored, b.name), latest) : b));
    out.groups[key] = [...stored.filter((b) => !names.has(b.name)), ...next].sort((a, b) => a.end - b.end);
  }
  return out;
}

/** 匯入別份存檔的摘要：比較晚讀的為準；沒記時間就保留這台電腦的，只補上沒有的卡池 */
function mergeHistory(mine, other) {
  if (!isObject(other?.groups)) return mine;
  // 匯入檔可能被改過：格式不對的卡池不收
  const groups = Object.fromEntries(Object.entries(other.groups).filter(([, list]) => Array.isArray(list)).map(([k, list]) => [k, list.filter((b) => isObject(b) && Array.isArray(b.entries))]));
  other = { ...other, groups };
  if (!mine?.groups) return other;
  if (mine.fetchedAt && other.fetchedAt > mine.fetchedAt) return mergeInto(mine, other);
  const { fetchedAt, ...rest } = mergeInto(other, mine);
  return { ...rest, ...(mine.source && { source: mine.source }), ...(mine.fetchedAt && { fetchedAt: mine.fetchedAt }) };
}

module.exports = { parse, parseHead, mergeInto, mergeHistory, GROUP_KEY };
