/**
 * 抽卡花費統計：每個月抽了幾抽（限定角色 / 限定武器 / 常駐 / 其他），換算成遊戲貨幣與台幣
 * 只算付費抽（終末地的加急尋訪、gift 獎勵不算）；終末地武器用武庫配額（從角色抽數來）、絕區零邦布用邦布券，不換算貨幣與台幣
 */
export const CURRENCY = {
  GIMI: { name: '原石', perPull: 160, twd: 81 },
  SRMI: { name: '星瓊', perPull: 160, twd: 81 },
  ZZMI: { name: '菲林', perPull: 160, twd: 81 },
  EFMI: { name: '嵌晶玉', perPull: 500, twd: 0 },
};
export const KIND_LABEL = { char: '限定角色', weapon: '限定武器', standard: '常駐', other: '其他' };

export function poolKind(gameId, pool = '') {
  const p = String(pool);
  if (gameId === 'GIMI') return { 'gi:301': 'char', 'gi:400': 'char', 'gi:302': 'weapon', 'gi:500': 'char', 'gi:200': 'standard' }[p] || 'other';
  if (gameId === 'SRMI') return { 'hsr:11': 'char', 'hsr:21': 'char', 'hsr:12': 'weapon', 'hsr:22': 'weapon', 'hsr:1': 'standard' }[p] || 'other';
  if (gameId === 'ZZMI') return { 'zzz:2': 'char', 'zzz:102': 'char', 'zzz:3': 'weapon', 'zzz:103': 'weapon', 'zzz:1': 'standard' }[p] || 'other';
  if (gameId === 'EFMI') {
    if (p.startsWith('weapon:')) return 'weapon';
    if (/Special|Rerun|Joint/.test(p)) return 'char';
    if (/Standard/.test(p)) return 'standard';
  }
  return 'other';
}

const ym = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const KINDS = Object.keys(KIND_LABEL);
// by：各類卡池的最高星數與用抽卡貨幣的抽數，只看一類時用（onlyKind）
const blankBy = () => Object.fromEntries(KINDS.map((k) => [k, { tops: 0, moneyPulls: 0 }]));
const blankMonth = (k) => ({ ym: k, total: 0, char: 0, weapon: 0, standard: 0, other: 0, tops: 0, moneyPulls: 0, by: blankBy() });
const topMonths = (months) => [...months].sort((a, b) => b.total - a.total).slice(0, 3).filter((m) => m.total > 0);

/** 只看一類卡池：月份照樣留著（沒抽的是 0），月均才和看全部時用同一個月數 */
export function onlyKind(s, kind) {
  const pick = (x) => ({ ...x, char: 0, weapon: 0, standard: 0, other: 0, [kind]: x[kind], tops: x.by[kind].tops, moneyPulls: x.by[kind].moneyPulls });
  const months = s.months.map((m) => ({ ...pick(m), total: m[kind] }));
  return { months, totals: { ...pick(s.totals), paid: s.totals[kind] }, top: topMonths(months) };
}

/** 依月份統計；月份照時間排（舊 → 新），中間沒抽的月份補 0 */
export function spendByMonth(records, gameId) {
  const map = new Map();
  const totals = { paid: 0, char: 0, weapon: 0, standard: 0, other: 0, tops: 0, moneyPulls: 0, by: blankBy() };
  for (const r of records || []) {
    if (r.gift || r.free || !r.time) continue;
    const k = ym(r.time);
    if (!map.has(k)) map.set(k, blankMonth(k));
    const m = map.get(k);
    const kind = poolKind(gameId, r.pool);
    m.total++; m[kind]++; totals.paid++; totals[kind]++;
    if (r.tier === 'top') for (const x of [m, totals]) { x.tops++; x.by[kind].tops++; }
    // 終末地武器池用武庫配額、絕區零邦布頻段用邦布券，都不是用抽卡貨幣換的
    if (!(gameId === 'EFMI' && kind === 'weapon') && r.pool !== 'zzz:5') for (const x of [m, totals]) { x.moneyPulls++; x.by[kind].moneyPulls++; }
  }
  const keys = [...map.keys()].sort();
  const months = [];
  if (keys.length) {
    let [y, mo] = keys[0].split('-').map(Number);
    const [ly, lm] = keys[keys.length - 1].split('-').map(Number);
    while (y < ly || (y === ly && mo <= lm)) {
      const k = `${y}-${String(mo).padStart(2, '0')}`;
      months.push(map.get(k) || blankMonth(k));
      mo++;
      if (mo > 12) { mo = 1; y++; }
    }
  }
  return { months, totals, top: topMonths(months) };
}
