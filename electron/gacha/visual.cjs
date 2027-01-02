// 抽卡「圖像化總覽」資料（純函式）
//
// 產出：
// {
//   totals: { pulls, free, tops, topRate, upWin（不歪率）, upKnown（有機會歪的次數）, upSure（保底必中、不列入的）, source },
//   groups: [{ key, label, pityNow, pityMax, bigPity?, banners: [Banner] }],   // 依卡池類型分頁
// }
// Banner: { id, name, version?, start, end, current, pulls, free, upName, upIcon,
//           entries: [ {type:'top', name, icon, pity, isUp, free, time, nth} | {type:'free', count, time} | {type:'pad', count, time} ],  // 新到舊
//           tops: [{ name, icon, count, isUp }] }     // 速覽用（同名合併）
const { normalizeName, toTw } = require('../characters.cjs');
const { weaponPoolType } = require('./endfield.cjs');
const { pityCounter, pityOf } = require('./stats.cjs');

const iconOf = (icons, name) => (icons && name ? icons[normalizeName(name)] || null : null);

function summarizeTops(entries) {
  const m = new Map();
  for (const e of entries) {
    if (e.type !== 'top') continue;
    const k = `${e.name}|${e.isUp === false ? 'off' : 'on'}`;
    const cur = m.get(k) || { name: e.name, icon: e.icon, count: 0, isUp: e.isUp };
    cur.count++;
    m.set(k, cur);
  }
  return [...m.values()];
}

// ---------------- 終末地 ----------------
const EF_CHAR = {
  E_CharacterGachaPoolType_Special: { label: '特許尋訪', order: 1, limited: true, pityMax: 80, bigMax: 120 },
  E_CharacterGachaPoolType_Rerun: { label: '重構尋訪', order: 2, limited: true, pityMax: 80, bigMax: 120 },
  E_CharacterGachaPoolType_Joint: { label: '輝光慶典', order: 3, limited: true, pityMax: 80 },
  E_CharacterGachaPoolType_Standard: { label: '基礎尋訪', order: 5, pityMax: 80 },
  E_CharacterGachaPoolType_Beginner: { label: '啟程尋訪', order: 6, pityMax: 80 },
};

/**
 * @param records   已排序（舊→新）的紀錄
 * @param poolInfo  { [bannerId]: { up6, up6Avatar, name } }（官方 api/content）
 * @param icons     { normalizedName: url }
 */
function buildEndfield(records, poolInfo = {}, icons = {}) {
  // 常駐 6★ 名單：基礎 / 啟程尋訪出過的 6★ + 官方 standard 池內容
  const roster = new Set(records.filter((r) => /Standard|Beginner/.test(r.pool) && r.tier === 'top').map((r) => r.name));
  for (const n of poolInfo.standard?.all6 || []) roster.add(n);

  const groupsMap = new Map();
  for (const r of records) {
    const isWeapon = r.pool.startsWith('weapon:');
    const gkey = isWeapon ? 'weapon' : r.pool;
    if (!groupsMap.has(gkey)) groupsMap.set(gkey, []);
    groupsMap.get(gkey).push(r);
  }

  const groups = [];
  for (const [gkey, list] of groupsMap) {
    const isWeapon = gkey === 'weapon';
    const meta = isWeapon ? { label: '武器申領', order: 4, pityMax: 40, bigMax: 80, limited: true } : EF_CHAR[gkey.slice(5)] || { label: list[0].poolName, order: 9, pityMax: 80 };
    // 角色池：同類型共用保底；武器：每個池各自保底
    const pityKey = (r) => (isWeapon ? r.bannerId : 'all');
    const pity = new Map();
    const pityFor = (k) => { if (!pity.has(k)) pity.set(k, pityCounter(meta.pityMax)); return pity.get(k); };
    const banners = new Map();
    for (const r of list) {
      if (r.gift) continue;
      const bid = r.bannerId || gkey;
      if (!banners.has(bid)) banners.set(bid, { id: bid, name: r.bannerName || r.poolName, start: r.time, end: r.time, pulls: 0, free: 0, paid: 0, entries: [], gotUp: false, ...(isWeapon && { special: weaponPoolType(bid) === 'special' }) });
      const b = banners.get(bid);
      b.end = r.time;
      b.pulls++;
      const pk = pityKey(r);
      if (r.free) {
        b.free++;
        const last = b.entries[b.entries.length - 1];
        if (last && last.type === 'free' && r.time - last.time < 10 * 60 * 1000) { last.count++; last.time = r.time; } else b.entries.push({ type: 'free', count: 1, time: r.time });
      } else {
        b.paid++;
        pityFor(pk).add(r.time);
      }
      if (r.tier === 'top') {
        const info = poolInfo[bid];
        let isUp = null;
        if (meta.limited) {
          if (info?.up6) isUp = info.up6 === r.name;
          else if (!isWeapon) isUp = !roster.has(r.name);
        }
        if (isUp) b.gotUp = true;
        // 頭像一律用方形角色圖（官方 up6_avatar 是橫長的名牌圖，不能當頭像）
        b.entries.push({ type: 'top', name: r.name, icon: iconOf(icons, r.name), pity: r.free ? 0 : pityFor(pk).n, isUp, free: Boolean(r.free), time: r.time, nth: b.pulls, paidNth: b.paid, rarity: r.rarity });
        if (!r.free) pityFor(pk).reset();
      }
      b.pityAfter = pityFor(pk).n;
      b.padLost = pityFor(pk).lost;
    }
    const ordered = [...banners.values()].sort((a, b) => b.end - a.end);
    // 每期最後還沒出貨的抽數 =「已墊」（帶到下一期）
    for (const b of ordered) {
      b.pad = b.pityAfter || 0;
      const info = poolInfo[b.id];
      b.upName = info?.up6 || null;
      b.upIcon = iconOf(icons, info?.up6);
      if (info?.name) b.name = info.name;
      b.entries = b.entries.reverse();
      b.tops = summarizeTops(b.entries);
    }
    const latest = ordered[0];
    if (latest) latest.current = true;
    const pityNow = isWeapon ? (latest?.pityAfter || 0) : pityFor('all').n;
    // 80 抽保證只有限定武器池有（同 endfield.cjs 的 rulesFor）：常駐、重構申領不能照著寫
    const bigMax = isWeapon && latest && !latest.special ? 0 : meta.bigMax;
    groups.push({
      pityLost: isWeapon ? latest?.padLost || 0 : pityFor('all').lost,
      key: gkey,
      label: meta.label,
      order: meta.order,
      pityNow,
      pityMax: meta.pityMax,
      bigPity: bigMax && latest ? { paid: latest.paid, max: bigMax, remaining: Math.max(0, bigMax - latest.paid), gotUp: latest.gotUp, name: latest.name } : null,
      pulls: list.filter((r) => !r.gift).length,
      free: list.filter((r) => r.free && !r.gift).length,
      banners: ordered,
    });
  }
  groups.sort((a, b) => a.order - b.order);
  const pulls = records.filter((r) => !r.gift);
  const free = pulls.filter((r) => r.free).length;
  const tops = pulls.filter((r) => r.tier === 'top').length;
  return {
    totals: { pulls: pulls.length - free, free, tops, topRate: pulls.length ? tops / pulls.length : 0, ...winRate(groups), topLabel: '6★', source: 'records' },
    groups,
  };
}

const paidTops = (entries) => (entries || []).filter((e) => e.type === 'top' && !e.free);
const EF_CHAR_PITY = 80;

/**
 * 離愁軒的抽數多半只算「這一期抽了幾抽」，沒加上一期帶來的墊抽（截圖補的那幾期則已經含在內）。
 * 分辨方法：各 6★ 抽數＋已墊剛好等於合計 → 沒含；等於合計＋上期墊抽 → 已含
 * @param banners 同一種角色池的摘要（共用保底）
 * @returns Map(banner → { add：第一隻 6★ 要補的抽數, pad：這期結束時實際的已墊（不知道是 null） })
 */
function historyPity(banners) {
  const out = new Map();
  let carry = 0;
  for (const b of [...banners].sort((x, y) => x.end - y.end || x.start - y.start)) {
    const tops = paidTops(b.entries);
    const own = b.total != null && b.pad != null && tops.reduce((s, e) => s + (Number(e.pity) || 0), 0) + b.pad === b.total;
    // 補上去超過保底：中間缺了別期的紀錄，寧可照原本的顯示
    const add = own && carry && tops.length && Number(tops[0].pity) + carry <= EF_CHAR_PITY ? carry : 0;
    let pad = b.pad ?? null;
    if (own && !tops.length) pad = carry != null && carry + b.pad < EF_CHAR_PITY ? carry + b.pad : null;
    out.set(b, { add, pad });
    carry = pad;
  }
  return out;
}

const dayStart = (t) => new Date(new Date(t).toDateString()).getTime();

/**
 * 摘要和逐抽紀錄的接點：摘要最後還墊著的抽數，要算進逐抽紀錄的第一隻 6★（或目前已墊）
 * 摘要要比第一筆逐抽紀錄晚讀取，才能確定中間沒有漏掉的抽數
 * @returns { [gkey]: { carry, partial?: { banner, pulls, pad } } }；partial 是跨到逐抽紀錄期間的那一池，之前那段的抽數
 */
function historyLinks(history, records) {
  const out = {};
  // 讀取時間不等於上傳到離愁軒的時間：摘要沒有接到逐抽紀錄的開頭，中間就可能漏了抽數，不接
  const reach = Math.max(...Object.values(history?.groups || {}).flat().map((b) => b.end || 0), 0);
  if (!(reach >= dayStart(records.reduce((t, r) => Math.min(t, r.time), Infinity)))) return out;
  for (const [gkey, banners] of Object.entries(history?.groups || {})) {
    if (gkey === 'weapon') continue; // 武器每池各自保底，不會帶到下一期
    const recs = records.filter((r) => r.pool === gkey && !r.gift && !r.free);
    if (!recs.length || !banners.length) continue;
    const first = recs.reduce((t, r) => Math.min(t, r.time), Infinity);
    if (!(history.fetchedAt >= first)) continue;
    const cutoff = dayStart(first);
    const real = historyPity(banners);
    const before = banners.filter((b) => b.end < cutoff).sort((x, y) => x.end - y.end || x.start - y.start);
    let carry = before.length ? real.get(before[before.length - 1]).pad : 0;
    let partial = null;
    const span = banners.filter((b) => b.end >= cutoff && b.start < cutoff);
    if (span.length > 1) continue;
    if (span.length) {
      const b = span[0];
      const dayEnd = dayStart(b.end) + 86400000;
      const tops = paidTops(b.entries);
      const own = b.total != null && b.pad != null && tops.reduce((s, e) => s + (Number(e.pity) || 0), 0) + b.pad === b.total;
      // 摘要要在最後那天過完才讀的：同一天之後又抽的話，扣掉的抽數會算錯
      if (!own || !(history.fetchedAt >= dayEnd)) continue;
      const pulls = b.total - recs.filter((r) => r.bannerName === b.name && r.time < dayEnd).length;
      const old = tops.filter((e) => e.time < cutoff);
      const pad = pulls - old.reduce((s, e) => s + Number(e.pity), 0);
      if (pad < 0 || pad >= EF_CHAR_PITY) continue;
      partial = { banner: b, pulls, pad };
      carry = old.length ? pad : carry == null ? null : carry + pad;
    }
    // 接上去超過保底就是對不上，不要硬接
    const ordered = [...recs].sort((a, b) => a.time - b.time);
    const at = ordered.findIndex((r) => r.tier === 'top');
    const fits = carry != null && (at < 0 ? ordered.length + carry < EF_CHAR_PITY : at + 1 + carry <= EF_CHAR_PITY);
    out[gkey] = { carry: fits ? carry : 0, ...(partial && { partial }) };
  }
  return out;
}

/** 只要接點的抽數：{ [gkey]: 抽數 } */
const historyCarry = (history, records) => Object.fromEntries(Object.entries(historyLinks(history, records)).map(([k, v]) => [k, v.carry]));

/** 把摘要最後的墊抽接到逐抽紀錄算出來的分組 */
function applyCarry(g, carry) {
  for (const b of [...g.banners].sort((x, y) => x.start - y.start)) {
    const tops = paidTops(b.entries); // 新到舊
    if (tops.length) { tops[tops.length - 1].pity += carry; return; }
    b.pad += carry;
  }
  g.pityNow += carry;
}

const WEAPON_GONE = 90 * 86400000; // 武器池各自保底：這麼久沒抽，那一池早就結束了（和 src/lib/gachaStale.js 一樣）

/**
 * 把外部歷史摘要（離愁軒）補進終末地總覽：只補「比 ModHub 逐抽紀錄更早」的卡池。
 *   - 該類型完全沒有 ModHub 紀錄、或卡池結束日早於 ModHub 該類型第一筆紀錄 → 整期加入
 *   - 常駐 / 啟程這種跨很久的單一卡池：只把 ModHub 第一筆紀錄之前的 6★ 加成一期「（離愁軒，之前）」，
 *     抽數用合計扣掉逐抽紀錄已有的（historyLinks）；對不起來就當抽數不明
 */
function mergeHistory(vis, history, records, icons = {}) {
  if (!history?.groups) return vis;
  const DAY = 86400000;
  const firstOf = {};
  for (const r of records) {
    const g = r.pool.startsWith('weapon:') ? 'weapon' : r.pool;
    if (firstOf[g] == null || r.time < firstOf[g]) firstOf[g] = r.time;
  }
  const label = history.source === 'lcx' ? '離愁軒' : '匯入';
  const links = historyLinks(history, records);
  for (const g of vis.groups) if (links[g.key]?.carry) applyCarry(g, links[g.key].carry);
  let addPulls = 0, addFree = 0, addTops = 0;
  for (const [gkey, banners] of Object.entries(history.groups)) {
    const first = firstOf[gkey];
    // ModHub 第一筆紀錄的「當天」之前（摘要只有日期，同一天的算重複）
    const cutoff = first != null ? new Date(new Date(first).toDateString()).getTime() : Infinity;
    const out = [];
    const real = gkey === 'weapon' ? null : historyPity(banners);
    for (const b of banners) {
      const whole = b.end < cutoff;
      const link = links[gkey]?.partial;
      const partial = !whole && link?.banner === b ? link : null;
      const { add = 0, pad = b.pad } = real?.get(b) || {};
      // 這一池付費第幾抽出的（保證必得的那一隻不算「沒歪」）
      let paidNth = 0;
      const nthOf = new Map(paidTops(b.entries).map((e) => [e, paidNth += Number(e.pity)]));
      const firstTop = add ? paidTops(b.entries)[0] : null;
      const tops = b.entries.filter((e) => e.type === 'top' && e.time < cutoff);
      if (!whole && !tops.length) continue;
      const entries = (whole ? b.entries : tops).map((e) => (e.type === 'top' ? { ...e, ...(e === firstTop && { pity: Number(e.pity) + add }), ...(nthOf.get(e) > 0 && { paidNth: nthOf.get(e) }), icon: iconOf(icons, e.name), rarity: 6 } : e)).reverse();
      const t = entries.filter((e) => e.type === 'top');
      out.push({
        id: `hist|${gkey}|${b.name}|${b.start}`,
        pool: b.name, // 武器推斷 UP 時，跨在兩邊的同一池要合起來看
        name: whole ? b.name : `${b.name}（${label}，${fmtMd(cutoff - DAY)} 前）`,
        start: b.start,
        end: whole ? b.end : Math.min(b.end, cutoff - DAY),
        current: false,
        pulls: whole && b.total != null ? b.total + (b.free || 0) : partial ? partial.pulls : null,
        free: whole ? b.free || 0 : 0,
        pad: whole ? pad ?? (b.pad || 0) : partial?.pad || 0,
        upName: null,
        upIcon: null,
        entries,
        tops: summarizeTops(entries),
        history: b.source || label,
        note: b.note || null,
      });
      if (whole && b.total != null) { addPulls += b.total; addFree += b.free || 0; } else if (partial) addPulls += partial.pulls;
      addTops += t.length;
    }
    if (!out.length) continue;
    let g = vis.groups.find((x) => x.key === gkey);
    if (!g) {
      const meta = gkey === 'weapon' ? { label: '武器申領', order: 4, pityMax: 40 } : EF_CHAR[gkey.slice(5)] || { label: gkey, order: 9, pityMax: 80 };
      g = { key: gkey, label: meta.label, order: meta.order, pityNow: gkey === 'weapon' && Date.now() - Math.max(...out.map((b) => b.end)) > WEAPON_GONE ? 0 : out[out.length - 1].pad || 0, pityMax: meta.pityMax, bigPity: null, pulls: 0, free: 0, banners: [] };
      vis.groups.push(g);
    }
    g.banners = [...g.banners, ...out.sort((a, b) => b.end - a.end)];
    g.pulls += out.reduce((s, b) => s + (b.pulls != null ? b.pulls : 0), 0);
    g.free += out.reduce((s, b) => s + (b.pulls != null ? b.free : 0), 0);
    g.history = label;
  }
  vis.groups.sort((a, b) => a.order - b.order);
  const T = vis.totals;
  const pulls = T.pulls + addPulls;
  const tops = T.tops + addTops;
  vis.totals = { ...T, pulls, free: T.free + addFree, tops, topRate: pulls ? tops / (pulls + T.free + addFree) : 0, ...winRate(vis.groups), history: label };
  return vis;
}

// 終末地常駐 6★ 武器：限定申領歪的時候出的（官方卡池內容 api/content 列過的；新的由卡池內容補）
const EF_STANDARD_WEAPONS = ['昔日精品', '楔子', 'J.E.T.', '騎士精神', '破碎君王', '顯赫聲名', '熱熔切割器', '白夜新星', '驍勇', '遺忘', '同類相食', '典範', '扶搖', '爆破單元'];

/**
 * 常駐武器名單（推斷武器池 UP 與修正離愁軒摘要共用）：
 * 內建名單 + 各池官方內容扣掉該池 UP + 常駐申領出過的 + 離愁軒明確標「歪」的；當過 UP 的不算
 */
function standardWeapons(banners, poolInfo) {
  const std = new Set(EF_STANDARD_WEAPONS);
  const ups = new Set();
  for (const b of banners) {
    const info = poolInfo[b.id];
    if (info?.up6) { ups.add(info.up6); for (const n of info.all6 || []) if (n !== info.up6) std.add(n); continue; }
    for (const e of b.entries) if (e.type === 'top' && (b.noUp || (b.history && e.isUp === false))) std.add(e.name);
  }
  for (const n of ups) std.delete(n);
  return { std, ups };
}

/**
 * 終末地武器池：沒有官方 UP 資料時，池內唯一不屬於常駐的就是 UP；其他情況（兩把以上、同一把在別池也像 UP）標成不確定。
 * 離愁軒沒標「歪」不代表是 UP（標記常常缺），一樣用名單檢查
 */
function refineWeaponUps(g, poolInfo) {
  for (const b of g.banners) if (!b.history && weaponPoolType(b.id) === 'constant') b.noUp = true;
  const { std, ups } = standardWeapons(g.banners, poolInfo);
  const nameOf = (b) => b.pool || b.name;
  const official = new Map(g.banners.filter((b) => poolInfo[b.id]?.up6).map((b) => [nameOf(b), poolInfo[b.id].up6]));
  const cands = new Map(); // 卡池名稱 → 可能是 UP 的武器
  for (const b of g.banners) {
    if (b.noUp || poolInfo[b.id]?.up6) continue;
    if (!cands.has(nameOf(b))) cands.set(nameOf(b), new Set());
    for (const e of b.entries) if (e.type === 'top' && !std.has(e.name) && !(b.history && e.isUp === false)) cands.get(nameOf(b)).add(e.name);
  }
  const rerun = new Set(g.banners.filter((b) => !b.history && weaponPoolType(b.id) === 'rerun').map(nameOf));
  // 每把 UP 只有自己那一池（復刻除外）：在兩池都像 UP 的，多半是名單還沒收到的常駐武器
  const elsewhere = (pool, name) => !rerun.has(pool) && (ups.has(name) || [...cands].some(([p, s]) => p !== pool && !rerun.has(p) && s.has(name)));
  for (const b of g.banners) {
    if (poolInfo[b.id]?.up6) continue;
    const pool = nameOf(b);
    const list = [...(cands.get(pool) || [])];
    const up = official.get(pool) || (list.length === 1 && !elsewhere(pool, list[0]) ? list[0] : null);
    for (const e of b.entries) {
      if (e.type !== 'top') continue;
      if (b.noUp) e.isUp = null;
      else if (std.has(e.name) || (b.history && e.isUp === false)) e.isUp = false;
      else e.isUp = up ? e.name === up : null;
    }
    if (up) { b.upName = up; b.upInferred = true; }
    b.tops = summarizeTops(b.entries);
  }
}

/**
 * 終末地：沒有官方 UP 資料的限定卡池，推斷 UP 與「歪」（含歪出以前的限定角色）
 *   - 常駐 6★ → 歪；以前卡池的 UP 再次出現 → 歪；離愁軒已標「歪」的照舊
 *   - 其餘候選裡，實裝順序比之前所有 UP 都新的才可能是本期 UP，取最新的一個；其他 → 歪
 *   - 判斷不了（沒有實裝順序、又有多個候選）就標成未知
 * @param opts { standard: Iterable<name>（常駐 6★）, order: Map(normalizeName(name) → 實裝順序), poolInfo: 官方卡池內容（武器池用） }
 */
function refineEndfieldUps(vis, { standard = [], order = new Map(), poolInfo = {} } = {}) {
  const weapons = vis.groups.find((x) => x.key === 'weapon');
  if (weapons) {
    refineWeaponUps(weapons, poolInfo);
    // 推斷出 UP 之後，「還差幾抽保證」也要跟著算已經拿到了（抽卡規劃會用到之前的限定池，每一池都要標）
    for (const b of weapons.banners) if (b.entries.some((e) => e.type === 'top' && e.isUp)) b.gotUp = true;
    const latest = weapons.banners.find((b) => b.current && b.name === weapons.bigPity?.name);
    if (latest?.gotUp) weapons.bigPity.gotUp = true;
  }
  const std = new Set(standard);
  for (const g of vis.groups) {
    if (/Standard|Beginner/.test(g.key)) for (const b of g.banners) for (const e of b.entries) if (e.type === 'top') std.add(e.name);
  }
  const ord = (name) => (order.has(normalizeName(name)) ? order.get(normalizeName(name)) : null);
  const g = vis.groups.find((x) => x.key === 'char:E_CharacterGachaPoolType_Special');
  if (g) {
    const pastUps = new Set();
    let maxPast = -Infinity;
    const remember = (name) => { pastUps.add(name); const o = ord(name); if (o != null) maxPast = Math.max(maxPast, o); };
    for (const b of [...g.banners].sort((x, y) => x.end - y.end || x.start - y.start)) {
      const tops = b.entries.filter((e) => e.type === 'top');
      if (b.upName && !b.upInferred) { remember(b.upName); continue; } // 官方資料
      for (const e of tops) if (std.has(e.name) || pastUps.has(e.name)) e.isUp = false;
      const cands = [...new Set(tops.filter((e) => e.isUp !== false).map((e) => e.name))]
        .filter((n) => ord(n) == null || ord(n) > maxPast);
      let up = null;
      if (cands.length === 1) up = cands[0];
      else if (cands.length > 1) {
        const known = cands.filter((n) => ord(n) != null).sort((a, z) => ord(z) - ord(a));
        if (known.length === cands.length) up = known[0];
      }
      for (const e of tops) {
        if (e.isUp === false) continue;
        if (up) e.isUp = e.name === up;
        else if (cands.length > 1 && cands.includes(e.name)) e.isUp = null; // 判斷不了
        else if (!cands.includes(e.name)) e.isUp = false; // 比之前的 UP 還舊的限定角色
      }
      if (up) { b.upName = up; b.upInferred = true; remember(up); }
      b.tops = summarizeTops(b.entries);
      b.gotUp = tops.some((e) => e.isUp === true) || Boolean(b.gotUp && tops.some((e) => e.isUp == null)); // 前面先當成 UP 的，這裡可能改成歪；分不出來的照舊
      if (b.current && g.bigPity?.name === b.name) g.bigPity.gotUp = b.gotUp;
    }
  }
  vis.totals = { ...vis.totals, ...winRate(vis.groups) };
  return vis;
}

// 限定角色 / 限定武器（光錐、音擎）的群組
const CHAR_LIMITED = new Set(['char:E_CharacterGachaPoolType_Special', 'char:E_CharacterGachaPoolType_Rerun', 'GACHA_TYPE_CHARACTER_UP', 'GACHA_TYPE_CHARACTER_RETURN', 'zzz:2', 'hsr:11', 'hsr:21', 'gi:301']);
const WEAPON_LIMITED = new Set(['weapon', 'GACHA_TYPE_WEAPON_UP', 'GACHA_TYPE_WEAPON_RETURN', 'zzz:3', 'hsr:12', 'hsr:22', 'gi:302']);

/**
 * 平均幾抽出一個 UP ＝ 花掉的抽數 ÷ UP 數（免費抽出的不算）
 *   - 知道總抽數的卡池：付費抽數（含期末墊著、帶到下一期的抽數），整個群組最後扣掉目前已墊
 *   - 不知道總抽數的卡池（絕區零官方統計、離愁軒「之前」那段）：每一隻的出貨抽數加總
 *   - 有任何一隻判斷不了是不是 UP 的卡池整池不算：抽數算進去、UP 卻沒算到，平均會高得離譜
 */
function upAverage(groups) {
  let paid = 0;
  let ups = 0;
  const padOf = (b) => (b?.pad || 0) + (b?.padLost || 0); // 中間缺紀錄時，沒算進已墊的也還沒出貨
  for (const g of groups) {
    let gPaid = 0;
    let latestKnown = false;
    const newest = g.banners.reduce((a, b) => (!a || (b.end || 0) > (a.end || 0) ? b : a), null);
    const byTime = [...g.banners].sort((a, b) => (a.end || 0) - (b.end || 0));
    for (const b of g.banners) {
      const tops = b.entries.filter((e) => e.type === 'top' && !e.free);
      if (b.noUp || tops.some((e) => e.isUp == null)) {
        // 共用保底的池：這期開頭用掉的是上一期墊的、期末墊的留給下一期，扣的抽數要跟著換
        if (g.key !== 'weapon' && b.pulls != null) {
          gPaid += padOf(b) - padOf(byTime[byTime.indexOf(b) - 1]);
          if (b === newest) latestKnown = true;
        }
        continue;
      }
      if (b.pulls != null) {
        gPaid += b.pulls - (b.free || 0);
        if (b === newest) latestKnown = true;
      } else if (tops.every((e) => Number(e.pity) > 0)) {
        gPaid += tops.reduce((s, e) => s + Number(e.pity), 0);
      } else {
        continue; // 抽數完全不明的卡池不列入
      }
      ups += tops.filter((e) => e.isUp === true).length;
    }
    paid += Math.max(0, gPaid - (latestKnown ? (g.pityNow || 0) + (g.pityLost || 0) : 0));
  }
  return ups ? { avg: paid / ups, ups, pulls: paid } : null;
}

/** 每個群組與總覽加上「平均 UP 抽數」 */
function addUpAverages(vis) {
  if (!vis?.groups) return vis;
  for (const g of vis.groups) g.avgUp = upAverage([g]);
  vis.totals = {
    ...vis.totals,
    ...winRate(vis.groups), // UP 判定（推斷、猜測）都定案了才是最後的數字
    avgUpChar: upAverage(vis.groups.filter((g) => CHAR_LIMITED.has(g.key))),
    avgUpWeapon: upAverage(vis.groups.filter((g) => WEAPON_LIMITED.has(g.key))),
  };
  return vis;
}

// ---------------- bannerhistory：依時間對照當時的 UP ----------------
const DAY_MS = 86400000;
const normUp = (s) => normalizeName(toTw(String(s || '')));

// bannerhistory 裡不是「限定池 UP」的名單：贈送、自選常駐、自訂歪的候選，以及原神的集錄祈願、週年自選
const NOT_UP_KINDS = new Set(['giveaway', 'selector', 'custom', 'chronicled', 'anniversary']);
const isUpPool = (p) => !NOT_UP_KINDS.has(p.kind);
/** 卡池資料有沒有記種類；舊版快取沒有，分不出上面那些名單 */
const hasPoolKinds = (pools) => Array.isArray(pools) && pools.length > 0 && pools.every((p) => typeof p.kind === 'string');

/** 某個時間點開放中的卡池 UP（bannerhistory 的 { start, end, characters }；前後各放寬一天） */
function activeUps(bhPools, t) {
  const out = new Set();
  for (const p of bhPools || []) {
    if (!p.start || !isUpPool(p)) continue;
    const end = p.end || p.start + 42 * DAY_MS;
    if (t >= p.start - DAY_MS && t <= end + DAY_MS) for (const c of p.characters || []) { const n = normUp(c.name); if (n) out.add(n); }
  }
  return out;
}

/** 遊戲名稱是否就是某個 UP：完全相同，或遊戲名稱包含 UP 名稱（「星神★阿哈」對「阿哈」；「刃」不會對到「千冶•刃」） */
function matchesUp(name, ups) {
  const n = normUp(name);
  for (const u of ups) if (n === u || (u.length >= 2 && n.includes(u))) return true;
  return false;
}

/**
 * 同一個卡池（星鐵的 gacha_id）的 UP：先找出這期間開放中的所有 UP，
 * 這個卡池抽到的名字裡是 UP 的，出最多次的那個就是本池 UP（同時開好幾個池時，在別人池歪出的 UP 角色算歪）
 * @returns (name) => boolean；沒有對得上的卡池資料時回傳 null（沿用舊的判斷）
 */
function upJudgeForBanner(recs, bhPools) {
  if (!bhPools?.length || !recs.length) return null;
  const ups = new Set();
  const times = [recs[0].time, recs[recs.length - 1].time, ...recs.filter((r) => r.tier === 'top').map((r) => r.time)];
  for (const t of times) for (const u of activeUps(bhPools, t)) ups.add(u);
  if (!ups.size) return null;
  const hits = new Map();
  for (const r of recs) if (r.tier === 'top' && matchesUp(r.name, ups)) hits.set(r.name, (hits.get(r.name) || 0) + 1);
  let upNames = new Set(hits.keys());
  if (hits.size > 1) {
    const sorted = [...hits.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted[0][1] > sorted[1][1]) upNames = new Set([sorted[0][0]]);
  }
  return (name) => upNames.has(name);
}

/**
 * 不歪率 ＝ 有機會歪的那幾次裡，拿到 UP 的比例。必中的標上 sure、不列入，否則永遠比實際高：
 *   - 星鐵、原神、絕區零：上一個歪了，下一個就是大保底（跨期延續，同一種卡池共用）
 *   - 終末地：歪了不保證下一個；每期付費滿 120 抽（武器 80 抽，一次申領 10 抽）還沒拿到 UP 才必得
 * 上一個分不出有沒有歪時，這一個是不是大保底也不知道，同樣不列入；免費抽不算
 */
function winRate(groups) {
  let known = 0;
  let wins = 0;
  let sure = 0;
  for (const g of groups) {
    if (!CHAR_LIMITED.has(g.key) && !WEAPON_LIMITED.has(g.key) && !/Joint/.test(g.key)) continue;
    const ef = g.key === 'weapon' || g.key.startsWith('char:');
    const spark = g.key === 'weapon' ? [71, 80] : [EF_CHAR[g.key.slice(5)]?.bigMax, EF_CHAR[g.key.slice(5)]?.bigMax];
    // 各期由新到舊、期內也是：先全部反過來，同一秒的（十連）才會照抽到的順序
    const tops = [...g.banners].reverse().flatMap((b) => [...paidTops(b.entries)].reverse().map((e) => ({ e, b })))
      .sort((x, y) => (x.e.time || 0) - (y.e.time || 0));
    const got = new Set(); // 終末地：這一期已經拿過 UP
    let prev; // 上一個是不是 UP；undefined：這是第一個
    for (const { e, b } of tops) {
      delete e.sure;
      const must = ef ? !got.has(b) && e.paidNth >= spark[0] && e.paidNth <= spark[1] : prev === false;
      const unclear = e.isUp == null || (!ef && prev === null);
      if (must && e.isUp) { e.sure = true; sure++; } else if (!unclear) { known++; if (e.isUp) wins++; }
      if (e.isUp) got.add(b);
      prev = e.isUp ?? null;
    }
  }
  return { upWin: known ? wins / known : null, upKnown: known, upSure: sure };
}

// ---------------- 絕區零 ----------------
const ZZZ_TYPES = {
  GACHA_TYPE_CHARACTER_UP: { label: '獨家頻段', order: 1, pool: 'zzz:2', limited: true },
  GACHA_TYPE_CHARACTER_RETURN: { label: '獨家重映', order: 2, pool: 'zzz:102', limited: true },
  GACHA_TYPE_WEAPON_UP: { label: '音擎頻段', order: 3, pool: 'zzz:3', limited: true },
  GACHA_TYPE_WEAPON_RETURN: { label: '音擎回響', order: 4, pool: 'zzz:103', limited: true },
  GACHA_TYPE_PERMANENT: { label: '常駐頻段', order: 5, pool: 'zzz:1' },
  GACHA_TYPE_BANGBOO: { label: '邦布頻段', order: 6, pool: 'zzz:5' },
};
const ZZZ_FALLBACK = { 'zzz:2': '獨家頻段', 'zzz:102': '獨家重映', 'zzz:3': '音擎頻段', 'zzz:103': '音擎回響', 'zzz:1': '常駐頻段', 'zzz:5': '邦布頻段' };
const PITY_MAX = { 'zzz:2': 90, 'zzz:102': 90, 'zzz:1': 90, 'zzz:3': 80, 'zzz:103': 80, 'zzz:5': 80 };
const ZZZ_LIMITED = new Set(['zzz:2', 'zzz:102', 'zzz:3', 'zzz:103']);
// 復刻頻段沿用官方統計的分組名稱：有沒有官方統計，分頁與抽卡規劃都對到同一組
const ZZZ_GROUP_KEY = { 'zzz:102': 'GACHA_TYPE_CHARACTER_RETURN', 'zzz:103': 'GACHA_TYPE_WEAPON_RETURN' };
const verKey = (v) => String(v || '').split('.').map((x) => String(x).padStart(3, '0')).join('.');

/** 有 HoYoLAB 官方統計時用官方資料（含 is_up、全部版本）；沒有就用紀錄推算 */
function buildZzz(records, official, icons = {}, opts = {}) {
  if (!official?.types) return buildZzzFromRecords(records, icons, opts);
  const now = opts.now ?? Date.now();
  const groups = [];
  for (const [type, t] of Object.entries(official.types)) {
    const meta = ZZZ_TYPES[type] || { label: type, order: 9 };
    const st = t.stat || {};
    const toBanner = (p, open) => {
      // cur 裡也有剛結束的那期；而且官方統計可能是好幾週前抓的，結束時間要和現在比
      const over = /ENDED/.test(p.gacha_state || '') || (Number(p.end_ts) > 0 && Number(p.end_ts) * 1000 <= now);
      const current = open && !over;
      const recs = [...(p.cur_records || [])].sort((a, b) => Number(a.record_time) - Number(b.record_time));
      const entries = recs.map((x, i) => ({
        type: 'top', name: toTw(x.name), icon: x.icon || iconOf(icons, x.name), pity: Number(x.count) || 0,
        isUp: meta.limited ? Boolean(x.is_up) : null, free: false, time: Number(x.record_time) * 1000 || 0, nth: i + 1, rarity: 4,
      })).reverse();
      const ups = (p.cur_item_list || []).filter((x) => x.rarity === 'S' && x.name).map((x) => ({ ...x, name: toTw(x.name) }));
      const upNames = ups.length ? ups.map((x) => x.name) : [...new Set(recs.filter((x) => x.is_up && x.name).map((x) => toTw(x.name)))];
      return {
        id: `${type}|${p.version}|${p.start_ts || ''}|${upNames.join(',')}`,
        name: upNames.length && meta.limited ? upNames.join('、') : meta.label,
        version: p.version,
        start: Number(p.start_ts) * 1000 || entries[entries.length - 1]?.time || 0,
        end: Number(p.end_ts) * 1000 || entries[0]?.time || 0,
        current,
        ...(open && over && { over: true }), // 已結束，但保底仍帶到下一期，畫面要照樣顯示已墊
        pulls: null,
        free: 0,
        upName: upNames[0] || null,
        upIcon: ups[0]?.icon || iconOf(icons, upNames[0]),
        upList: ups.map((x) => ({ name: x.name, icon: x.icon })),
        entries,
        tops: summarizeTops(entries),
      };
    };
    const banners = [
      // 目前開放中的卡池；尚未開始的（前瞻）不列入
      ...(t.cur || []).filter((p) => !/NOT_START/.test(p.gacha_state || '')).map((p) => toBanner(p, true)),
      ...(t.hist || []).filter((p) => (p.cur_records || []).length).map((p) => toBanner(p, false)),
    ].sort((a, b) => verKey(b.version).localeCompare(verKey(a.version)) || (b.current - a.current) || (Boolean(b.over) - Boolean(a.over)) || b.end - a.end);
    groups.push({
      key: type,
      label: meta.label,
      order: meta.order,
      pool: meta.pool,
      pityNow: Number(st.next_s_cur_times) || 0,
      pityMax: PITY_MAX[meta.pool] || 90,
      worstPity: Number(st.new_s_max_times) || null, // 官方欄位：歷來最多幾抽才出 S
      pulls: Number(st.total_count) || 0,
      free: 0,
      sCount: Number(st.s_count) || 0,
      upCount: Number(st.up_count) || 0,
      avgUp: st.avr_up_count ? Number(st.avr_up_count) : null,
      banners,
    });
  }
  groups.sort((a, b) => a.order - b.order);
  let total = official.index?.total || groups.reduce((s, g) => s + g.pulls, 0);
  let s = official.index?.s || groups.reduce((x, g) => x + g.sCount, 0);
  // HoYoLAB 登入過期後仍能「從遊戲更新」：官方統計停在舊時間，之後的抽數要補進已墊和總抽數，否則墊抽會顯示錯的
  let newer = 0;
  if (official.fetchedAt) {
    const fresh = records.filter((r) => r.time > official.fetchedAt);
    for (const pool of new Set(fresh.map((r) => r.pool))) {
      const list = fresh.filter((r) => r.pool === pool);
      const tops = list.filter((r) => r.tier === 'top');
      newer += list.length;
      total += list.length;
      s += tops.length;
      const g = groups.find((x) => x.pool === pool); // 每個頻段（含復刻）各自獨立保底
      if (!g) {
        // 官方統計抓下來之後才第一次抽的頻段：用逐抽紀錄補一組，不然總數對得上、卻看不到它
        const own = buildZzzFromRecords(list, icons, opts).groups[0];
        if (own) groups.push({ ...own, order: Object.values(ZZZ_TYPES).find((x) => x.pool === pool)?.order ?? 9, sCount: tops.length });
        continue;
      }
      g.pulls += list.length;
      g.pityNow = tops.length ? list.length - 1 - list.lastIndexOf(tops[tops.length - 1]) : g.pityNow + list.length;
      // 抽卡規劃的大保底要看最近一隻 S，新的這隻不在官方出貨清單裡
      if (tops.length && ZZZ_LIMITED.has(pool)) g.lastUp = !ZZZ_STANDARD_S.includes(tops[tops.length - 1].name);
    }
  }
  groups.sort((a, b) => a.order - b.order);
  return {
    totals: { pulls: total, free: 0, tops: s, topRate: total ? s / total : 0, ...winRate(groups), topLabel: 'S', source: 'official', ...(newer ? { officialStale: { at: official.fetchedAt, newer } } : {}) },
    groups: groups.filter((g) => g.pulls || g.banners.length),
  };
}

// 常駐 S（拿來判斷「歪」）：常駐頻段出過的 + 已知常駐代理人
const ZZZ_STANDARD_S = ['貓又', '「11號」', '11號', '珂蕾妲', '萊卡恩', '格莉絲', '麗娜', '鋼鐵肉墊', '硫磺石', '啜泣搖籃', '燃獄齒輪', '拘縛者', '嵌合編譯器'];

/**
 * 沒有官方統計時，用逐抽紀錄推算「每期卡池」。
 * 逐抽紀錄沒有卡池 id（gacha_id 是空的），而且同一期常有兩個 UP 池共用保底，
 * 所以限定池依「抽卡時間」分期：相隔超過 PHASE_IDLE 沒抽、或一期超過 PHASE_SPAN，就算下一期；
 * 卡池名稱 = 該期出過的 UP（非常駐 S）。保底跨期累計，期末沒出的抽數 =「已墊」。常駐 / 邦布池不分期。
 */
const DAY = 86400000;
const PHASE_IDLE = 6 * DAY;
const PHASE_SPAN = 21 * DAY;

function zzzBannersFromRecords(pool, list, roster, icons, bhPools, now) {
  const limited = ZZZ_LIMITED.has(pool);
  const label = ZZZ_FALLBACK[pool];
  const phases = [];
  for (const r of list) {
    const ph = phases[phases.length - 1];
    if (limited && ph && (r.time - ph.last > PHASE_IDLE || r.time - ph.first > PHASE_SPAN)) phases.push({ first: r.time, last: r.time, recs: [r] });
    else if (ph) { ph.recs.push(r); ph.last = r.time; } else phases.push({ first: r.time, last: r.time, recs: [r] });
  }
  const pity = pityCounter(PITY_MAX[pool]);
  const banners = phases.map((ph) => {
    const entries = [];
    ph.recs.forEach((r, i) => {
      pity.add(r.time);
      if (r.tier === 'top') {
        // 角色池：有 bannerhistory 資料就看當時開放中的 UP（自選調頻的候選也算歪）；音擎沿用常駐名單
        const ups = (pool === 'zzz:2' || pool === 'zzz:102') && bhPools?.length ? activeUps(bhPools, r.time) : null;
        let isUp = !limited ? null : ups && ups.size ? matchesUp(r.name, ups) : !roster.has(r.name);
        // 卡池資料沒有單獨標出重映的 UP：對不到、又不是常駐的，分不出是 UP 還是歪
        if (pool === 'zzz:102' && ups?.size && !isUp && !roster.has(r.name)) isUp = null;
        entries.push({ type: 'top', name: r.name, icon: iconOf(icons, r.name), pity: pity.n, isUp, ...(limited && !ups?.size && { upGuess: true }), free: false, time: r.time, nth: i + 1, rarity: r.rarity });
        pity.reset();
      }
    });
    const ups = [...new Set(entries.filter((e) => e.isUp).map((e) => e.name))];
    const rev = entries.reverse();
    return {
      id: `${pool}|${ph.recs[0].id}`,
      name: limited && ups.length ? ups.join('、') : limited ? `${label}（${fmtMd(ph.first)}）` : label,
      current: false,
      pulls: ph.recs.length,
      free: 0,
      start: ph.first,
      end: ph.last,
      upName: ups[0] || null,
      upIcon: iconOf(icons, ups[0]),
      upList: ups.map((n) => ({ name: n, icon: iconOf(icons, n) })),
      entries: rev,
      tops: summarizeTops(rev),
      pad: pity.n,
      padLost: pity.lost,
    };
  });
  // 最後一期：近 3 週內還有抽才算「進行中」
  const lastB = banners[banners.length - 1];
  if (lastB && now - lastB.end < PHASE_SPAN) lastB.current = true;
  return banners.reverse();
}

const fmtMd = (t) => { const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };

function buildZzzFromRecords(records, icons, { bhPools, now = Date.now() } = {}) {
  const roster = new Set([...ZZZ_STANDARD_S, ...records.filter((r) => r.pool === 'zzz:1' && r.tier === 'top').map((r) => r.name)]);
  const groups = [];
  for (const pool of ['zzz:2', 'zzz:102', 'zzz:3', 'zzz:103', 'zzz:1', 'zzz:5']) {
    const list = records.filter((r) => r.pool === pool);
    if (!list.length) continue;
    const pity = pityOf(list, PITY_MAX[pool]);
    groups.push({
      key: ZZZ_GROUP_KEY[pool] || pool, label: ZZZ_FALLBACK[pool], pool, pityNow: pity.n, pityLost: pity.lost, pityMax: PITY_MAX[pool], pulls: list.length, free: 0,
      banners: zzzBannersFromRecords(pool, list, roster, icons, bhPools, now),
    });
  }
  const tops = records.filter((r) => r.tier === 'top');
  return {
    totals: { pulls: records.length, free: 0, tops: tops.length, topRate: records.length ? tops.length / records.length : 0, ...winRate(groups), topLabel: 'S', source: 'records' },
    groups,
  };
}

// ---------------- 崩壞：星穹鐵道 ----------------
const HSR_POOLS = [
  { key: 'hsr:11', label: '角色活動躍遷', pityMax: 90, limited: true, chars: true },
  { key: 'hsr:12', label: '光錐活動躍遷', pityMax: 80, limited: true },
  { key: 'hsr:21', label: '聯動角色躍遷', pityMax: 90, limited: true, chars: true },
  { key: 'hsr:22', label: '聯動光錐躍遷', pityMax: 80, limited: true },
  { key: 'hsr:1', label: '群星躍遷', pityMax: 90 },
  { key: 'hsr:2', label: '始發躍遷', pityMax: 50 },
];
// 常駐 5★（拿來判斷「歪」）：群星躍遷出過的 + 已知常駐角色 / 光錐（已為繁中字面，避免模組載入時觸發 OpenCC）
const HSR_STANDARD_5 = ['姬子', '瓦爾特', '布洛妮婭', '傑帕德', '克拉拉', '彥卿', '白露',
  '銀河鐵道之夜', '以世界之名', '但戰鬥還未結束', '制勝的瞬間', '如泥酣眠', '時節不居', '無可取代的東西'];

/**
 * 星鐵的逐抽紀錄每筆都有 gacha_id（卡池 id），所以限定池直接依 gacha_id 分期；
 * 同一類型的卡池共用保底（跨期累計），期末沒出的抽數 =「已墊」。卡池名稱 = 該期出過的 UP。
 */
/**
 * 從紀錄學習「後來加入常駐」的角色 / 光錐（例如刃）：星鐵歪的時候只會出常駐，
 * 所以同一個限定卡池（gacha_id）出了兩個以上非常駐的名字時，出最多次的是 UP，其他的就是常駐。
 * 回傳 Map(名字 → 第一次確定是常駐的時間)；在那之前（例如它自己的限定池）仍算 UP。
 */
function learnStandardSince(records, limitedPools, isBaseStd) {
  const byBanner = new Map();
  for (const r of records) {
    if (r.tier !== 'top' || !r.bannerId || !limitedPools.has(r.pool) || isBaseStd(r.name)) continue;
    const k = `${r.pool}|${r.bannerId}`;
    if (!byBanner.has(k)) byBanner.set(k, []);
    byBanner.get(k).push(r);
  }
  const since = new Map();
  for (const recs of byBanner.values()) {
    const count = new Map();
    for (const r of recs) count.set(r.name, (count.get(r.name) || 0) + 1);
    if (count.size < 2) continue;
    const sorted = [...count.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted[0][1] === sorted[1][1]) continue; // 次數一樣分不出誰是 UP
    for (const r of recs) {
      if (r.name === sorted[0][0]) continue;
      if (!since.has(r.name) || r.time < since.get(r.name)) since.set(r.name, r.time);
    }
  }
  return since;
}

/**
 * @param isStd(name, time) 是否為常駐（歪）
 * pool.upByTime：isStd 已經是依出貨時間對照卡池（原神的角色池）
 */
function hsrBanners(pool, list, isStd, icons, bhPools) {
  // 同一保底池的多期同期卡池（例如同期 UP 與復刻）共用保底：必須先照完整時間順序逐抽算保底，再分期顯示
  const pityAt = new Map();
  const pityAfter = new Map();
  const shared = pityCounter(pool.pityMax);
  for (const r of list) {
    shared.add(r.time);
    if (r.tier === 'top') {
      pityAt.set(r, shared.n);
      shared.reset();
    }
    pityAfter.set(r, { n: shared.n, lost: shared.lost });
  }
  const byId = new Map();
  for (const r of list) {
    const k = pool.limited ? r.bannerId || 'unknown' : pool.key;
    if (!byId.has(k)) byId.set(k, []);
    byId.get(k).push(r);
  }
  const banners = [...byId.entries()]
    .sort((a, b) => a[1].at(-1).time - b[1].at(-1).time || a[1][0].time - b[1][0].time) // 兩期交錯抽：最近抽的那期才是目前的保底
    .map(([gid, recs]) => {
      const entries = [];
      // 角色池：用 bannerhistory 對照這期的 UP（星緣相邀的角色也算歪）；沒有資料或光錐池沿用常駐判斷
      const judge = pool.limited && pool.chars ? upJudgeForBanner(recs, bhPools) : null;
      // 這一隻出的時候對不到開放中的卡池（沒有資料、或資料只到更早）：是照常駐名單猜的
      const guessed = (t) => pool.limited && !((judge || pool.upByTime) && activeUps(bhPools, t).size);
      recs.forEach((r, i) => {
        if (r.tier === 'top') {
          entries.push({ type: 'top', name: r.name, icon: iconOf(icons, r.name), pity: pityAt.get(r), isUp: pool.limited ? (judge ? judge(r.name) : !isStd(r.name, r.time)) : null, ...(guessed(r.time) && { upGuess: true }), free: false, time: r.time, nth: i + 1, rarity: r.rarity });
        }
      });
      const ups = [...new Set(entries.filter((e) => e.isUp).map((e) => e.name))];
      const rev = entries.reverse();
      return {
        id: `${pool.key}|${gid}`,
        bannerId: pool.limited ? gid : null,
        name: pool.limited && ups.length ? ups.join('、') : pool.limited ? `${pool.label}（${fmtMd(recs[0].time)}）` : pool.label,
        current: false,
        pulls: recs.length,
        free: 0,
        start: recs[0].time,
        end: recs[recs.length - 1].time,
        upName: ups[0] || null,
        upIcon: iconOf(icons, ups[0]),
        upList: ups.map((n) => ({ name: n, icon: iconOf(icons, n) })),
        entries: rev,
        tops: summarizeTops(rev),
        pad: pityAfter.get(recs[recs.length - 1])?.n || 0,
        padLost: pityAfter.get(recs[recs.length - 1])?.lost || 0,
      };
    });
  const lastB = banners.reduce((a, b) => (!a || b.end > a.end ? b : a), null);
  if (lastB && pool.limited && Date.now() - lastB.end < PHASE_SPAN) lastB.current = true;
  return banners.reverse();
}

function buildHsr(records, icons = {}, { bhPools } = {}) {
  const roster = new Set(HSR_STANDARD_5);
  const limitedPools = new Set(HSR_POOLS.filter((p) => p.limited).map((p) => p.key));
  const learned = learnStandardSince(records, limitedPools, (n) => roster.has(n));
  // 群星躍遷出過的也是常駐，但從它第一次在群星出現的時間起才算（之前可能還是限定）
  for (const r of records) {
    if (r.pool !== 'hsr:1' || r.tier !== 'top' || roster.has(r.name)) continue;
    if (!learned.has(r.name) || r.time < learned.get(r.name)) learned.set(r.name, r.time);
  }
  const isStd = (name, time) => roster.has(name) || (learned.has(name) && time >= learned.get(name));
  const groups = [];
  HSR_POOLS.forEach((pool, order) => {
    const list = records.filter((r) => r.pool === pool.key);
    if (!list.length) return;
    const pity = pityOf(list, pool.pityMax);
    groups.push({ key: pool.key, label: pool.label, order, pool: pool.key, pityNow: pity.n, pityLost: pity.lost, pityMax: pool.pityMax, pulls: list.length, free: 0, banners: hsrBanners(pool, list, isStd, icons, bhPools) });
  });
  const tops = records.filter((r) => r.tier === 'top');
  return {
    totals: { pulls: records.length, free: 0, tops: tops.length, topRate: records.length ? tops.length / records.length : 0, ...winRate(groups), topLabel: '5★', source: 'records' },
    groups,
  };
}

// ---------------- 原神 ----------------
const GI_POOLS = [
  { key: 'gi:301', label: '角色活動祈願', pityMax: 90, limited: true, chars: true },
  { key: 'gi:302', label: '武器活動祈願', pityMax: 80, limited: true },
  { key: 'gi:500', label: '集錄祈願', pityMax: 90 },
  { key: 'gi:200', label: '常駐祈願', pityMax: 90 },
  { key: 'gi:100', label: '新手祈願', pityMax: 90 },
];
// 常駐 5★（歪的時候會出的）
const GI_STANDARD_5 = ['迪盧克', '琴', '莫娜', '七七', '刻晴', '提納里', '迪希雅', '夢見月瑞希',
  '風鷹劍', '天空之刃', '天空之傲', '狼的末路', '天空之脊', '和璞鳶', '天空之卷', '四風原典', '天空之翼', '阿莫斯之弓'];

/**
 * 原神的紀錄沒有卡池 id：限定池依 BannerHistory 的分期（版本-上下半）分組，查不到就依月份；
 * 角色池的 UP 用當時開放中的 UP 名單判斷（兩個角色活動祈願共用保底，所以兩位 UP 都算 UP），
 * 沒有卡池資料或武器池則看是不是常駐 5★
 */
function buildGi(records, icons = {}, { bhPools } = {}) {
  const roster = new Set(GI_STANDARD_5.map(normUp));
  const rosterStd = (name) => roster.has(normUp(name));
  const phaseOf = (t) => {
    // 先找剛好在期間內的；兩期相接時放寬一天會兩期都符合，最後一天抽的就算到下一期
    const within = (slack) => (bhPools || []).find((x) => x.start && isUpPool(x) && t >= x.start - slack && t <= (x.end || x.start + 21 * DAY_MS) + slack);
    const p = within(0) || within(DAY_MS);
    if (p) return `${p.version || ''}-${p.phase || ''}-${p.start}`;
    const d = new Date(t + 8 * 3600000);
    return `m-${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
  };
  const groups = [];
  GI_POOLS.forEach((pool, order) => {
    const list = records.filter((r) => r.pool === pool.key).map((r) => (pool.limited ? { ...r, bannerId: phaseOf(r.time) } : r));
    if (!list.length) return;
    const isStd = pool.chars
      ? (name, time) => { const ups = activeUps(bhPools, time); return ups.size ? !matchesUp(name, ups) : rosterStd(name); }
      : (name) => rosterStd(name);
    const pity = pityOf(list, pool.pityMax);
    groups.push({ key: pool.key, label: pool.label, order, pool: pool.key, pityNow: pity.n, pityLost: pity.lost, pityMax: pool.pityMax, pulls: list.length, free: 0, banners: hsrBanners({ ...pool, chars: false, upByTime: pool.chars }, list, isStd, icons, bhPools) });
  });
  const tops = records.filter((r) => r.tier === 'top');
  return {
    totals: { pulls: records.length, free: 0, tops: tops.length, topRate: records.length ? tops.length / records.length : 0, ...winRate(groups), topLabel: '5★', source: 'records' },
    groups,
  };
}

/** 這個保底分組的上限（逐抽格子要和卡池頁算出一樣的抽數） */
const gridMax = (pool) => (pool.startsWith('weapon:') ? 40 : EF_CHAR[pool.slice(5)]?.pityMax || PITY_MAX[pool] || [...HSR_POOLS, ...GI_POOLS].find((p) => p.key === pool)?.pityMax || 0);

/** 逐抽格子：T 編號、名稱、圖示、稀有度、計數（最高稀有度=保底抽數，其他=距上次同稀有度） */
function pullGrid(records, icons = {}, { pool, bannerId, isWeaponGroup, carry = 0 } = {}) {
  const list = records.filter((r) => !r.gift && (isWeaponGroup ? r.pool.startsWith('weapon:') && (!bannerId || r.bannerId === bannerId) : r.pool === pool));
  const since = {};
  const count = pityCounter(list.length ? gridMax(list[0].pool) : 0);
  let extra = carry || 0; // 逐抽紀錄開始之前就墊著的（離愁軒摘要）
  const out = list.map((r, i) => {
    if (!r.free) count.add(r.time);
    for (const k of ['top', 'mid', 'low']) since[k] = (since[k] || 0) + 1;
    const n = r.tier === 'top' ? (r.free ? 0 : count.n + extra) : since[r.tier];
    since[r.tier] = 0;
    if (r.tier === 'top' && !r.free) { count.reset(); extra = 0; }
    return { t: i + 1, id: r.id, name: r.name, icon: iconOf(icons, r.name), tier: r.tier, rarity: r.rarity, rarityLabel: r.rarityLabel, n, time: r.time, free: Boolean(r.free), banner: r.bannerName || r.poolName, bannerId: r.bannerId };
  });
  const filtered = bannerId && !isWeaponGroup ? out.filter((x) => x.bannerId === bannerId) : out;
  return filtered.reverse();
}

/**
 * 標出哪些卡池的「是 UP」只是照常駐名單猜的（group.upGuess）。
 * 星鐵、絕區零的常駐可以自選，舊的限定角色也會歪出來：在名單裡一定是歪，不在名單裡卻不一定是 UP。
 * 官方統計、或對得到當期卡池的角色池才算確定；武器池的卡池資料沒有收，一律算猜的
 * 大保底看的是最近一隻，所以要看那一隻對不對得到（卡池資料可能只收到上個月），不是有沒有卡池資料
 * 舊版快取沒記種類（離線時沿用）：贈送、自選名單會混在 UP 裡，「是 UP」一律不確定
 */
function markUpGuess(v, bhPools) {
  const official = v.totals?.source === 'official';
  const unsorted = bhPools?.length > 0 && !hasPoolKinds(bhPools);
  for (const g of v.groups || []) {
    const weapon = unsorted || /^(?:hsr:[12]2|zzz:3|GACHA_TYPE_WEAPON_RETURN|gi:302)$/.test(g.key);
    let last = null;
    for (const b of g.banners || []) for (const e of b.entries || []) if (e.type === 'top' && !e.free && (!last || e.time > last.time)) last = e;
    g.upGuess = official ? g.lastUp === true : weapon || (last ? Boolean(last.upGuess) : !bhPools?.length);
  }
  return v;
}

module.exports = { historyCarry, hasPoolKinds, isUpPool, EF_STANDARD_WEAPONS, markUpGuess, activeUps, matchesUp, upJudgeForBanner, learnStandardSince, mergeHistory, refineEndfieldUps, addUpAverages, upAverage, buildEndfield, buildZzz, buildZzzFromRecords, buildHsr, buildGi, pullGrid, GI_STANDARD_5, ZZZ_TYPES, HSR_STANDARD_5 };
