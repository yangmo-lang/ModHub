/**
 * 養成計算「要刷幾天」：把缺的材料換算成體力與天數
 *
 * 每種來源：刷一次花 cost 體力，平均掉 E 個「base 星」的材料；高一星的材料用 3 個低一星合成，
 * 所以 r 星平均掉 E / 3^(r - base) 個（同一個秘境掉不同星級時，這樣分開算加起來剛好等於合成後的總次數）
 * base 是 null 的來源只掉一種星級，平均掉 E 個
 * 數字是滿級世界 / 均衡等級的社群統計平均，只是估算；每個材料的來源都可以改，也可以自訂
 * perWeek：每週最多領幾次。預設同一種來源合計；weekGroup 'each' 是每種材料各算（原神每個週本各領一次，可以同時進行）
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
    weekly: { label: '週本', cost: 30, base: null, E: 0.9, perWeek: 1, weekGroup: 'each', cheap: 3 }, // 每週前 3 次半價，第 4 次起 60
    mora: { label: '地脈之花（摩拉）', cost: 20, base: null, E: 60000 },
  },
  SRMI: {
    calyx: { label: '擬造花萼（赤）', cost: 10, base: 2, E: 12 },
    shadow: { label: '凝滯虛影', cost: 30, base: null, E: 3.5 },
    echo: { label: '歷戰餘響', cost: 30, base: null, E: 3, perWeek: 3 }, // 每次 2～4 個
  },
  ZZMI: {
    sim: { label: '實戰模擬室', cost: 20, base: 2, E: 10 },
    expert: { label: '專業挑戰室', cost: 40, base: null, E: 2 },
    notorious: { label: '惡名狩獵', cost: 60, base: null, E: 1, perWeek: 3 },
  },
};

const BY_ID = {
  GIMI: [[/^202$/, 'mora'], [/^104319$/, 'none'], [/^114\d{3}$/, 'weapon']], // 摩拉、智識之冕、武器秘境材料（2～5★）；112 開頭是怪物掉落
  // 11[1-5] 開頭是怪物掉落：光錐突破同時用到它和花萼材料，用途分不出來
  SRMI: [[/^2$/, 'none'], [/^11[1-5]\d{3}$/, 'none'], [/^1105\d\d$/, 'echo'], [/^241$/, 'none']], // 信用點、歷戰餘響材料、命運的足跡
  ZZMI: [[/^10$/, 'none'], [/^100941$/, 'none'], [/^1105\d\d$/, 'expert'], [/^1100\d\d$/, 'notorious']], // 丁尼、專業挑戰室、惡名狩獵；100941「倉鼠籠」訪問器不用電量
};
/** 沒算進天數時要點名的貨幣：缺的量大，不講會以為天數已經包含 */
const CURRENCY_ID = { GIMI: '202', SRMI: '2', ZZMI: '10' };

/** 猜材料從哪裡來（用在哪裡 + 星級）；猜不到或不用體力的回 'none' */
export function guessSource(gameId, m) {
  const u = new Set(m.uses || []);
  const r = m.rarity || 1;
  const only = (...ks) => u.size > 0 && [...u].every((x) => ks.includes(x));
  const id = String(m.id ?? '');
  // 先看 id：貨幣和首領材料的用途、星級都和一般素材一樣，只看那些會猜到別的副本（丁尼會算成要刷三萬天）
  for (const [re, source] of BY_ID[gameId] || []) if (re.test(id)) return source;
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

/** 經驗本自訂時預帶的每次體力（遊戲內固定值）；每次拿多少經驗沒有可靠資料，留給使用者填 */
export const EXP_RUN_COST = { GIMI: 20, SRMI: 10, ZZMI: 20 };

/**
 * 還缺的經驗值當成一種「材料」併進天數計算：id 是 exp:<經驗池>，缺的量是經驗值。
 * 沒有內建掉落資料，預設不算；使用者選「自訂」填每次體力與每次拿到的經驗才算
 */
export function expMaterials(exp) {
  return (exp || []).filter((x) => x.shortExp > 0).map((x) => ({ id: `exp:${x.pool}`, name: `${x.label}（經驗道具）`, short: x.shortExp, rarity: 1, uses: [], isExp: true }));
}

/** 一個材料一次平均掉幾個 */
export function dropOf(src, rarity) {
  if (!src) return 0;
  if (src.base == null) return src.E;
  return src.E / 3 ** Math.max(0, (rarity || src.base) - src.base);
}

/** 週本每週次數有限：體力夠也要等。第一週當天就能打，所以最後一次落在第 (週數 - 1) * 7 + 1 天 */
function weeklyDays(rows, table) {
  const sums = new Map();
  for (const r of rows) {
    const s = typeof r.source === 'string' ? table[r.source] : null;
    if (!s?.perWeek || !r.runs) continue;
    const key = s.weekGroup === 'each' ? `${r.source}:${r.id}` : r.source;
    sums.set(key, { runs: (sums.get(key)?.runs || 0) + r.runs, perWeek: s.perWeek });
  }
  // 減一點點：18 / 0.9 這類除法的誤差不要多算一週
  return Math.max(0, ...[...sums.values()].map((x) => (Math.ceil(x.runs / x.perWeek - 1e-6) - 1) * 7 + 1));
}

/** 每週前 cheap 次半價：同一週要打的超過幾次，多的那幾次補到原價 */
function weeklyExtra(rows, table) {
  let extra = 0;
  for (const [key, s] of Object.entries(table)) {
    if (!s.cheap) continue;
    const runs = rows.filter((r) => r.source === key).map((r) => r.runs);
    for (let w = 0; w < Math.max(0, ...runs); w++) {
      extra += Math.max(0, runs.reduce((n, r) => n + Math.min(1, Math.max(0, r - w)), 0) - s.cheap) * s.cost;
    }
  }
  return extra;
}

/**
 * materials: 養成計算結果的材料（有 short 的才算）
 * farm: { perDay, sources: { [id]: 'none' | 來源 key | { cost, drop } } }
 * 回傳 { rows: [{ id, name, short, source, runs, stamina }], stamina, days, perDay, unknown, weekly, left }
 * weekly：天數是被每週次數卡住的；left：缺很多卻沒算進天數的（經驗、貨幣）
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
      rows.push({ id: m.id, name: m.name, icon: m.icon, rarity: m.rarity, week: m.week, isExp: m.isExp, short: m.short, source: pick, label, runs, stamina, guessed: farm.sources?.[m.id] == null });
    } else {
      if (pick === 'none' || pick == null) unknown++;
      rows.push({ id: m.id, name: m.name, icon: m.icon, rarity: m.rarity, week: m.week, isExp: m.isExp, short: m.short, source: pick || 'none', label, runs: 0, stamina: 0, guessed: farm.sources?.[m.id] == null });
    }
  }
  const stamina = Math.ceil(total + weeklyExtra(rows, table));
  const byStamina = perDay ? stamina / perDay : null;
  const byWeek = weeklyDays(rows, table);
  const weekly = byStamina != null && byWeek > Math.max(1, byStamina); // 一週內打得完就不算被卡住
  const skipped = rows.filter((r) => !r.stamina);
  const left = [
    ...(skipped.some((r) => r.isExp) ? ['經驗'] : []),
    ...skipped.filter((r) => String(r.id) === CURRENCY_ID[gameId]).map((r) => r.name),
  ];
  return { rows, stamina, days: weekly ? byWeek : byStamina, perDay, unknown, weekly, left };
}
