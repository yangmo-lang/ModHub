// 抽卡統計（純函式）
//
// 統一的紀錄格式（各遊戲轉接器產生）：
// { id, pool, poolName, bannerId?, bannerName?, name, itemId, kind, rarity, tier: 'top'|'mid'|'low', time, free?, gift? }
//   pool   = 保底計算的分組（同一組共用保底）
//   tier   = top 為最高稀有度（終末地 6★、絕區零 S）
//   gift   = 獎勵贈送，不算抽數也不影響保底
//   free   = 免費抽：算抽數，但依遊戲規則可能不累計保底（由 pityCountsFree 決定）

/** 依 id 合併新舊紀錄（同 id 以新資料為準），由舊到新排序 */
function mergeRecords(oldList, newList) {
  const map = new Map();
  for (const r of oldList || []) map.set(String(r.id), r);
  for (const r of newList || []) map.set(String(r.id), r);
  return [...map.values()].sort(compareRecord);
}

/** 由舊到新：先比時間，再比 id（id 可能是大整數字串） */
function compareRecord(a, b) {
  if (a.time !== b.time) return a.time - b.time;
  return compareId(a.id, b.id);
}

function compareId(a, b) {
  let x = String(a);
  let y = String(b);
  // 終末地的 id 有前綴（c:99、c:100）：同一種的比後面的數字
  if (/^[cw]:/.test(x) && x.slice(0, 2) === y.slice(0, 2)) { x = x.slice(2); y = y.slice(2); }
  if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
    if (x.length !== y.length) return x.length - y.length;
  }
  return x < y ? -1 : x > y ? 1 : 0;
}

const GAP_MIN = 30 * 86400000;
/**
 * 已墊計數器。抽數超過保底上限是不可能的：代表中間有紀錄沒抓到（太久沒更新，官方已經查不到），
 * 這時從相隔最久的地方斷開，只算之後的。沒超過上限時分不出有沒有漏，照實累計
 */
function pityCounter(max) {
  let times = [];
  let raw = 0;
  return {
    get n() { return times.length; },
    /** 斷開時沒算進已墊的抽數：真的有抽，算平均花費時要一起扣掉 */
    get lost() { return raw - times.length; },
    add(time) {
      raw++;
      times.push(time);
      while (max && times.length > max) {
        let at = 0;
        let widest = 0;
        for (let i = 1; i < times.length; i++) if (times[i] - times[i - 1] > widest) { widest = times[i] - times[i - 1]; at = i; }
        if (widest < GAP_MIN) break; // 沒有明顯的空白：不知道從哪裡斷，照實顯示
        times = times.slice(at);
      }
      return times.length;
    },
    reset() { times = []; raw = 0; },
  };
}

/** 一串紀錄跑完之後的計數器（n：已墊） */
function pityOf(list, max) {
  const c = pityCounter(max);
  for (const r of list) { if (r.tier === 'top') c.reset(); else c.add(r.time); }
  return c;
}

/**
 * 每個保底分組的統計
 * @param rules { [pool]: { label, pityMax, order, pityCountsFree?: boolean } }
 */
function poolStats(records, rules = {}) {
  const groups = new Map();
  for (const r of records) {
    if (!groups.has(r.pool)) groups.set(r.pool, []);
    groups.get(r.pool).push(r);
  }
  const out = [];
  for (const [pool, list] of groups) {
    const rule = rules[pool] || {};
    const pulls = list.filter((r) => !r.gift);
    const pity = pityCounter(rule.pityMax);
    let midPity = 0;
    const tops = [];
    const counts = { top: 0, mid: 0, low: 0 };
    for (const r of pulls) {
      // 免費抽（例如終末地的加急招募）預設不累計保底，抽到最高稀有度也不重置保底
      const counts4Pity = !r.free || rule.pityCountsFree === true;
      if (counts4Pity) { pity.add(r.time); midPity++; }
      counts[r.tier] = (counts[r.tier] || 0) + 1;
      if (r.tier === 'top') {
        tops.push({ name: r.name, itemId: r.itemId, pity: counts4Pity ? pity.n : 0, time: r.time, bannerName: r.bannerName || r.poolName, free: Boolean(r.free), id: r.id });
        if (counts4Pity) { pity.reset(); midPity = 0; }
      } else if (r.tier === 'mid' && counts4Pity) {
        midPity = 0;
      }
    }
    // 限定池的「本期大保底」：最新一期卡池裡的付費抽數
    let banner = null;
    if (rule.bannerPityMax) {
      const lastBanner = pulls.length ? pulls[pulls.length - 1].bannerId : null;
      if (lastBanner) {
        const inBanner = pulls.filter((r) => r.bannerId === lastBanner && !r.free);
        banner = { id: lastBanner, name: pulls[pulls.length - 1].bannerName, paid: inBanner.length, max: rule.bannerPityMax };
      }
    }
    const paid = tops.filter((t) => t.pity > 0);
    out.push({
      pool,
      label: rule.label || list[0]?.poolName || pool,
      order: rule.order ?? 99,
      pityMax: rule.pityMax || null,
      banner,
      total: pulls.length,
      free: pulls.filter((r) => r.free).length,
      gifts: list.length - pulls.length,
      pity: pity.n,
      midPity,
      counts,
      tops: tops.reverse(), // 新的在前
      avgTopPity: paid.length ? Math.round((paid.reduce((s, t) => s + t.pity, 0) / paid.length) * 10) / 10 : null,
      first: list[0]?.time || null,
      last: list[list.length - 1]?.time || null,
    });
  }
  return out.sort((a, b) => a.order - b.order || b.total - a.total);
}

function summary(records, rules) {
  const pools = poolStats(records, rules);
  const pulls = records.filter((r) => !r.gift);
  return {
    pools,
    total: pulls.length,
    tops: pulls.filter((r) => r.tier === 'top').length,
    first: records[0]?.time || null,
    last: records[records.length - 1]?.time || null,
  };
}

module.exports = { pityCounter, pityOf, mergeRecords, compareRecord, compareId, poolStats, summary };
