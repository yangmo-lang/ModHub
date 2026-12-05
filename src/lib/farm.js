/**
 * 養成計算「要刷幾天」：把缺的材料換算成體力與天數
 *
 * 每種來源：刷一次花 cost 體力，平均掉 E 個「base 星」的材料；高一星的材料用 3 個低一星合成，
 * 所以 r 星平均掉 E / 3^(r - base) 個（同一個秘境掉不同星級時，這樣分開算加起來剛好等於合成後的總次數）
 * base 是 null 的來源只掉一種星級，平均掉 E 個
 * 數字是滿級世界 / 均衡等級的社群統計平均，只是估算；每個材料的來源都可以改，也可以自訂
 */
export const STAMINA = {
  GIMI: { name: '原粹樹脂', perDay: 180 },
  SRMI: { name: '開拓力', perDay: 240 },
  ZZMI: { name: '電量', perDay: 240 },
};

export const SOURCES = {
  GIMI: {
    book: { label: '天賦秘境', cost: 20, base: 2, E: 10.2 },
    weapon: { label: '武器秘境', cost: 20, base: 2, E: 12 },
    gem: { label: '世界 BOSS（元素寶石）', cost: 40, base: 2, E: 10 },
    boss: { label: '世界 BOSS（突破材料）', cost: 40, base: null, E: 2.6 },
    weekly: { label: '週本', cost: 60, base: null, E: 0.9 },
    mora: { label: '地脈之花（摩拉）', cost: 20, base: null, E: 60000 },
  },
  SRMI: {
    calyx: { label: '擬造花萼（赤）', cost: 10, base: 2, E: 12 },
    shadow: { label: '凝滯虛影', cost: 30, base: null, E: 3.5 },
    echo: { label: '歷戰餘響', cost: 30, base: null, E: 1 },
  },
  ZZMI: {
    sim: { label: '實戰模擬室', cost: 20, base: 2, E: 10 },
    expert: { label: '專業挑戰室', cost: 40, base: null, E: 2 },
    notorious: { label: '惡名狩獵', cost: 60, base: null, E: 1 },
  },
};

/** 猜材料從哪裡來（用在哪裡 + 星級）；猜不到或不用體力的回 'none' */
export function guessSource(gameId, m) {
  const u = new Set(m.uses || []);
  const r = m.rarity || 1;
  const only = (...ks) => u.size > 0 && [...u].every((x) => ks.includes(x));
  if (gameId === 'GIMI') {
    if (u.has('gold')) return 'mora';
    if (only('skill')) return r >= 5 ? 'weekly' : r >= 2 ? 'book' : 'none';
    if (only('cstage')) {
      if (r === 4) return /塊$/.test(m.name || '') ? 'gem' : 'boss';
      return r >= 2 ? 'gem' : 'none';
    }
    if (only('wstage') && r >= 5) return 'weapon';
    return 'none';
  }
  if (gameId === 'SRMI') {
    if (only('skill', 'node', 'wstage') && r >= 2 && r <= 4) return 'calyx';
    if (only('skill', 'node') && r >= 5) return 'echo';
    if (only('cstage') && r >= 4) return 'shadow';
    return 'none';
  }
  if (gameId === 'ZZMI') {
    if (u.has('gold')) return 'none';
    if (r >= 2 && r <= 4 && !only('node')) return 'sim';
    return 'none';
  }
  return 'none';
}

/** 一個材料一次平均掉幾個 */
export function dropOf(src, rarity) {
  if (!src) return 0;
  if (src.base == null) return src.E;
  return src.E / 3 ** Math.max(0, (rarity || src.base) - src.base);
}

/**
 * materials: 養成計算結果的材料（有 short 的才算）
 * farm: { perDay, sources: { [id]: 'none' | 來源 key | { cost, drop } } }
 * 回傳 { rows: [{ id, name, short, source, runs, stamina }], stamina, days, perDay, unknown }
 */
export function estimate(gameId, materials, farm = {}) {
  const table = SOURCES[gameId] || {};
  const perDay = Number(farm.perDay) || STAMINA[gameId]?.perDay || 0;
  const rows = [];
  let total = 0;
  let unknown = 0;
  for (const m of materials || []) {
    if (!(m.short > 0)) continue;
    const pick = farm.sources?.[m.id] ?? guessSource(gameId, m);
    let cost = 0;
    let drop = 0;
    let label = '不用體力 / 未設定';
    if (pick && typeof pick === 'object') {
      cost = Number(pick.cost) || 0;
      drop = Number(pick.drop) || 0;
      label = '自訂';
    } else if (table[pick]) {
      cost = table[pick].cost;
      drop = dropOf(table[pick], m.rarity);
      label = table[pick].label;
    }
    if (cost > 0 && drop > 0) {
      const runs = m.short / drop;
      const stamina = Math.ceil(runs) * cost;
      total += runs * cost;
      rows.push({ id: m.id, name: m.name, icon: m.icon, rarity: m.rarity, short: m.short, source: pick, label, runs, stamina, guessed: farm.sources?.[m.id] == null });
    } else {
      if (pick === 'none' || pick == null) unknown++;
      rows.push({ id: m.id, name: m.name, icon: m.icon, rarity: m.rarity, short: m.short, source: pick || 'none', label, runs: 0, stamina: 0, guessed: farm.sources?.[m.id] == null });
    }
  }
  const stamina = Math.ceil(total);
  return { rows, stamina, days: perDay ? stamina / perDay : null, perDay, unknown };
}
