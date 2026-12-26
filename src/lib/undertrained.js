// 戰績的挑戰隊伍裡，等級或武器還沒練滿的角色。只比等級：技能、遺器的上限和配法各遊戲不同，比了容易誤導
// 等級上限：原神 90 之後要靠很少的道具才能再升，不算沒練滿
export const LEVEL_CAP = { SRMI: 80, ZZMI: 60, GIMI: 90 };

/**
 * 本期與上期上場過、但等級或武器等級不到上限的角色，出場多的在前
 * @returns [{ c: 角色, times: 出現在幾隊, level: 角色差幾級, weapon: 武器差幾級 }]
 */
export function undertrained(gameId, data) {
  const cap = LEVEL_CAP[gameId];
  if (!cap) return [];
  const owned = new Map((data?.characters || []).map((c) => [String(c.id), c]));
  const times = new Map();
  for (const ch of data?.challenges || []) {
    if (!ch.hasData || !['本期', '上期'].includes(ch.period)) continue;
    for (const m of (ch.floors || []).flatMap((f) => f.teams || []).flatMap((t) => t.members || [])) {
      const c = owned.get(String(m.id));
      // 隊伍裡的等級比自己的高：是試用或借來的，不是自己的這一隻
      if (!c || Number(m.level) > Number(c.level)) continue;
      times.set(c, (times.get(c) || 0) + 1);
    }
  }
  const gap = (level) => (Number(level) > 0 ? Math.max(0, cap - Number(level)) : 0); // 沒有等級資料就不猜
  return [...times].map(([c, n]) => ({ c, times: n, level: gap(c.level), weapon: gap(c.weapon?.level) }))
    .filter((x) => x.level || x.weapon)
    .sort((a, b) => b.times - a.times || (b.level + b.weapon) - (a.level + a.weapon));
}
