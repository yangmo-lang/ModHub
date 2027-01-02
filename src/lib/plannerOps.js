/** 養成計算的純函式：單一目標檢視、「養好了」扣背包、復原 */

const canon = (side) => JSON.stringify([
  side?.level, side?.stage,
  Object.entries(side?.skills || {}).sort(([a], [b]) => a.localeCompare(b)),
  [...(side?.nodes || [])].sort(),
]);

/** 兩份進度是否一樣（節點與技能的排列順序不算差異，不然會跳出「什麼都沒改」的復原） */
export const sameSide = (a, b) => canon(a) === canon(b);

/**
 * 這個目標用經驗道具要花的貨幣。perEntry.materials 不含這筆，但缺口（short）有算進去。
 * 按清單順序累計後取差額，和後端分配的算法一致，各目標加總才會等於總額。
 */
export function currencyShare(result, key) {
  let share = 0;
  for (const pool of result?.exp || []) {
    const top = [...(pool.items || [])].sort((a, b) => b.exp - a.exp)[0];
    if (!top?.cost) continue;
    const ratio = top.cost / top.exp;
    let before = 0;
    for (const e of result.perEntry) {
      const n = e.exp?.[pool.pool] || 0;
      if (e.key === key) {
        share += Math.ceil((before + n) * ratio) - Math.ceil(before * ratio);
        break;
      }
      if (!e.off) before += n;
    }
  }
  return share;
}

/** 這個目標要花掉的材料 { id: 數量 }（含使用經驗道具的貨幣，不含經驗道具本身） */
export function targetCosts(result, key, currencyId) {
  const costs = {};
  for (const m of result?.perEntry.find((e) => e.key === key)?.materials || []) costs[m.id] = (costs[m.id] || 0) + m.count;
  const share = currencyId ? currencyShare(result, key) : 0;
  if (share) costs[currencyId] = (costs[currencyId] || 0) + share;
  return costs;
}

/** 「這個目標需要」要列的材料：把使用經驗道具的貨幣加進去，需要量才不會比缺口少。只給畫面用，扣背包走 targetCosts */
export function entryMaterials(result, key, currencyId) {
  const list = result?.perEntry.find((e) => e.key === key)?.materials || [];
  const costs = targetCosts(result, key, currencyId);
  const extra = currencyId && costs[currencyId] && !list.some((m) => String(m.id) === String(currencyId))
    ? (result.materials || []).filter((m) => String(m.id) === String(currencyId)) : [];
  return [...list, ...extra].map((m) => ({ ...m, count: costs[m.id] }));
}

/** 補足經驗要幾個道具：和後端同一套（高級的先填，餘數用最低級補滿） */
function buyList(items, need) {
  const sorted = [...(items || [])].sort((a, b) => b.exp - a.exp);
  if (!(need > 0) || !sorted.length) return [];
  const top = sorted[0];
  const small = sorted[sorted.length - 1];
  const n = Math.floor(need / top.exp);
  const rest = need - n * top.exp;
  const n2 = rest > 0 ? Math.ceil(rest / small.exp) : 0;
  if (top === small) return [{ ...top, count: n + n2 }];
  return [...(n ? [{ ...top, count: n }] : []), ...(n2 ? [{ ...small, count: n2 }] : [])];
}

/** 把彙總結果換成單一目標的數字；缺口沿用後端分配好的（已扣掉排前面的目標用掉的） */
export function singleView(result, key, currencyId) {
  const pe = result?.perEntry.find((e) => e.key === key);
  if (!pe || pe.off) return null;
  const costs = targetCosts(result, key, currencyId);
  const share = currencyId ? currencyShare(result, key) : 0;
  const materials = result.materials
    .filter((m) => costs[m.id])
    .map((m) => ({
      ...m,
      need: costs[m.id],
      short: pe.short?.[m.id] || 0,
      usedBy: [
        ...(m.usedBy || []).filter((u) => u.key === key),
        ...(share && String(m.id) === String(currencyId) ? [{ key: `exp:${key}`, name: '使用經驗道具', count: share }] : []),
      ],
    }))
    .sort((a, b) => (b.short > 0) - (a.short > 0) || (b.rarity || 0) - (a.rarity || 0) || b.need - a.need);
  const exp = result.exp
    .filter((x) => pe.exp?.[x.pool])
    .map((x) => {
      const shortExp = pe.shortExp?.[x.pool] || 0;
      return { ...x, need: pe.exp[x.pool], shortExp, buy: buyList(x.items, shortExp) };
    });
  return { materials, exp };
}

/** 「養好了」：目前進度改成目標，背包扣掉材料（最低到 0，沒填持有數的不動）。refund 是實際扣掉的量，復原用 */
export function completeEntry(plan, key, tgt, costs) {
  const inventory = { ...plan.inventory };
  const refund = {};
  for (const [id, n] of Object.entries(costs)) {
    const have = Number(inventory[id]) || 0;
    const used = Math.min(have, n);
    if (!used) continue;
    inventory[id] = have - used;
    refund[id] = used;
  }
  const entries = plan.entries.map((e) => (e.key === key ? { ...e, cur: structuredClone(tgt), tgt: structuredClone(tgt) } : e));
  return { plan: { ...plan, entries, inventory }, refund };
}

/**
 * 復原單一目標：只動這個目標，之後改的其他東西保留。
 * 目標已被移除就插回原位置；背包是把扣掉的量加回去，不整份蓋回舊的。
 */
export function restoreEntry(plan, { entry, index, restore, refund }) {
  const found = plan.entries.some((e) => e.key === entry.key);
  let entries;
  if (found) entries = plan.entries.map((e) => (e.key === entry.key && restore ? restore(e, entry) : e));
  else {
    entries = [...plan.entries];
    entries.splice(Math.min(index, entries.length), 0, entry);
  }
  const inventory = { ...plan.inventory };
  for (const [id, n] of Object.entries(refund || {})) inventory[id] = (Number(inventory[id]) || 0) + n;
  return { ...plan, entries, inventory };
}

/** 這次同步的背包是另一個帳號的（沒抓到背包就不算：舊的先留著） */
export const otherAccount = (plan, r) => Boolean(r.role?.uid && plan.syncUid && String(plan.syncUid) !== String(r.role.uid) && Object.keys(r.inventory).length);

/** 舊版沒記背包是哪個帳號的：手上的數量可能是手填的，不能自己清掉，交給使用者決定 */
export const unsureAccount = (plan, r) => Boolean(r.role?.uid && !plan.syncUid && Object.keys(r.inventory).length && Object.entries(plan.inventory || {}).some(([id, n]) => Number(n) > 0 && (!(id in r.inventory) || ((r.atLeast || []).includes(id) && Number(n) > r.inventory[id]))));

/**
 * 套用官方同步結果。只換「目前進度」：目標是使用者自己設的，同步要很久，途中改的目標不能被舊值蓋回去（比目前低的目標重算時會拉高）
 * r.atLeast：官方只回「至少有這麼多」的材料，不要蓋掉手動填的較大數字
 */
export function applySync(plan, r) {
  const byKey = new Map(r.results.filter((x) => x.status === 'ok').map((x) => [x.key, x.cfg]));
  const atLeast = new Set(r.atLeast || []);
  const base = otherAccount(plan, r) ? {} : plan.inventory || {}; // 上一個帳號的背包不能混在一起算
  const got = Object.entries(r.inventory);
  // 換了帳號：這個帳號沒有、或查不到的（沒裝備的武器）不能留著上一個帳號的進度
  const gone = new Set(otherAccount(plan, r) ? r.results.filter((x) => x.status !== 'ok').map((x) => x.key) : []);
  return {
    ...plan,
    ...(got.length > 0 && r.role?.uid && { syncUid: String(r.role.uid) }),
    entries: plan.entries.map((e) => (byKey.has(e.key) ? { ...e, cur: byKey.get(e.key).cur } : gone.has(e.key) ? { ...e, cur: { level: 1, stage: 0, skills: {}, nodes: [] } } : e)),
    inventory: { ...base, ...Object.fromEntries(got.map(([id, n]) => [id, atLeast.has(id) ? Math.max(n, Number(base[id]) || 0) : n])) },
  };
}
