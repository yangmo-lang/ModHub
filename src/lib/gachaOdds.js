/**
 * 抽卡規劃：存的抽數能不能抽到下一個 UP
 *
 * 每抽出最高星的機率 p(第 n 抽)：n < softStart 是 base；之後每抽加 step；hard 抽必出
 * 出最高星時是 UP 的機率 = win；歪了之後下一次必定 UP（guarantee: true 的卡池）
 * 終末地：沒有大保底，但同一期付費抽到 spark 抽還沒拿到 UP 時，第 spark 抽直接給 UP（每期一次、不帶到下一期）
 * 數字是官方公告的基礎機率加上社群統計的軟保底，實際會有些微差異
 */
export const MODELS = {
  hoyoChar: { label: '角色', base: 0.006, softStart: 74, step: 0.06, hard: 90, win: 0.5, guarantee: true },
  giWeapon: { label: '武器', base: 0.007, softStart: 63, step: 0.07, hard: 80, win: 0.375, carryWin: 0.5, guarantee: true, note: '有兩把 UP 武器；用「定軌」指定想要的那把，歪一次之後下一把必定是它' },
  hsrCone: { label: '光錐', base: 0.008, softStart: 66, step: 0.07, hard: 80, win: 0.75, guarantee: true },
  zzzEngine: { label: '音擎', base: 0.01, softStart: 65, step: 0.07, hard: 80, win: 0.75, guarantee: true },
  efChar: { label: '角色', base: 0.008, softStart: 66, step: 0.05, hard: 80, win: 0.5, guarantee: false, spark: 120 },
  efJoint: { label: '角色', base: 0.008, softStart: 66, step: 0.05, hard: 80, win: 0.5, guarantee: false },
  efWeapon: { label: '武器', base: 0.04, softStart: 41, step: 0, hard: 40, win: 0.25, guarantee: false, spark: 80 },
};

/** 抽卡紀錄的卡池分組 → 規劃用的模型；常駐、新手等不適用的回傳 null */
export function modelKeyFor(gameId, groupKey = '') {
  const k = String(groupKey);
  if (gameId === 'GIMI') return k === 'gi:301' ? 'hoyoChar' : k === 'gi:302' ? 'giWeapon' : null;
  if (gameId === 'SRMI') return k === 'hsr:11' || k === 'hsr:21' ? 'hoyoChar' : k === 'hsr:12' || k === 'hsr:22' ? 'hsrCone' : null;
  if (gameId === 'ZZMI') return k === 'zzz:2' || /CHARACTER_(UP|RETURN)/.test(k) ? 'hoyoChar' : k === 'zzz:3' || /WEAPON_(UP|RETURN)/.test(k) ? 'zzzEngine' : null;
  if (gameId === 'EFMI') {
    if (k === 'weapon') return 'efWeapon';
    if (/Special|Rerun/.test(k)) return 'efChar';
    if (/Joint/.test(k)) return 'efJoint';
  }
  return null;
}

/** 這一抽（目前已墊 pity 抽，這是第 pity+1 抽）出最高星的機率 */
export function topRate(m, pity) {
  const n = pity + 1;
  if (n >= m.hard) return 1;
  if (n < m.softStart) return m.base;
  return Math.min(1, m.base + m.step * (n - m.softStart + 1));
}

/**
 * 模擬抽 maxPulls 抽的機率分布
 * start: { pity, guaranteed, carried, bannerPaid, gotUp }（bannerPaid / gotUp 只有終末地的 spark 用得到）
 * carried（只有原神武器池）：上一期歪的。定軌在換期時清零，只剩「下一把必為 UP」，而 UP 有兩把，想要的那把是一半
 * 回傳 { atLeast(n)：抽 n 抽時拿到 ≥ copies 個 UP 的機率陣列 cdf[n]（n = 0..maxPulls） }
 */
export function simulate(m, { pity = 0, guaranteed = false, carried = false, bannerPaid = 0, gotUp = false } = {}, copies = 1, maxPulls = 1000) {
  const P = m.hard;
  const K = Math.max(1, copies);
  // dist[c][g][p]：已拿到 c 個 UP（c 到 K 就停在 K）、g 是 0 一般 / 1 大保底 / 2 上一期帶來的（carried）、已墊 p 抽
  const mk = () => Array.from({ length: K + 1 }, () => [new Float64Array(P), new Float64Array(P), new Float64Array(P)]);
  let dist = mk();
  dist[0][!m.guarantee ? 0 : guaranteed ? 1 : carried && m.carryWin ? 2 : 0][Math.min(pity, P - 1)] = 1;
  const cdf = new Float64Array(maxPulls + 1);
  for (let t = 1; t <= maxPulls; t++) {
    const next = mk();
    next[K] = dist[K]; // 已達成的直接留著
    const sparkNow = m.spark && !gotUp && bannerPaid + t >= m.spark;
    for (let c = 0; c < K; c++) {
      for (let g = 0; g < 3; g++) {
        const row = dist[c][g];
        for (let p = 0; p < P; p++) {
          const w = row[p];
          if (!w) continue;
          // spark：前面這期還沒拿到 UP（c === 0）才會觸發
          if (sparkNow && c === 0) { next[1][g][0] += w; continue; }
          const r = topRate(m, p);
          if (r < 1) next[c][g][p + 1] += w * (1 - r);
          const win = g === 1 ? 1 : g === 2 ? m.carryWin : m.win;
          next[Math.min(K, c + 1)][0][0] += w * r * win;
          if (win < 1) next[c][m.guarantee ? 1 : 0][0] += w * r * (1 - win);
        }
      }
    }
    dist = next;
    let s = 0;
    for (const row of dist[K]) for (const v of row) s += v;
    cdf[t] = s;
  }
  return cdf;
}

/** 最壞情況要幾抽才保證拿到 copies 個 UP；沒有大保底的卡池超過 spark 之後沒有上限 → null */
export function worstCase(m, { pity = 0, guaranteed = false, bannerPaid = 0, gotUp = false } = {}, copies = 1) {
  if (m.guarantee) {
    const first = (guaranteed ? 1 : 2) * m.hard - pity;
    return first + (copies - 1) * 2 * m.hard;
  }
  if (m.spark && !gotUp && copies === 1) return Math.max(1, m.spark - bannerPaid);
  return null;
}

/** 達到機率 prob 要幾抽（cdf 不夠長就回 null） */
export function pullsFor(cdf, prob) {
  for (let n = 0; n < cdf.length; n++) if (cdf[n] >= prob) return n;
  return null;
}

/** 一次算完畫面要的東西 */
export function plan(modelKey, start, { pulls = 0, copies = 1 } = {}) {
  const m = MODELS[modelKey];
  if (!m) return null;
  const worst = worstCase(m, start, copies);
  const max = Math.max(pulls, worst || 0, copies * m.hard * 3, 200);
  const cdf = simulate(m, start, copies, Math.min(max, 3000));
  return {
    model: m,
    chance: cdf[Math.min(pulls, cdf.length - 1)],
    p50: pullsFor(cdf, 0.5),
    p90: pullsFor(cdf, 0.9),
    worst,
    curve: [...cdf],
  };
}
