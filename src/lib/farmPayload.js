/**
 * 養成計算 → 自動每日：把畫面上的彙總整理成主程序要的內容
 * view 是彙總（全部或只看一個目標）；result.perEntry / expItemIds 決定哪些目標、哪些材料算進去
 */
import { estimate, expMaterials } from './farm.js';

export const FARM_GAMES = new Set(['EFMI', 'SRMI', 'ZZMI']);

export function farmPayload({ gameId, scope = 'all', view, result, farm, nameOf }) {
  if (!view || !result) return null;
  const skip = new Set(result.expItemIds || []);
  const materials = (view.materials || []).filter((m) => !skip.has(m.id));
  const runs = new Map(estimate(gameId, [...materials, ...expMaterials(view.exp)], farm || {}).rows.map((r) => [r.id, { runs: r.runs, cost: r.runs > 0 ? r.stamina / Math.ceil(r.runs) : 0, ...(r.source === 'none' && !r.guessed && { none: true }) }]));
  const runOf = (id) => runs.get(id) || { runs: 0, cost: 0 };
  return {
    scope,
    materials: materials.map((m) => ({ id: m.id, name: m.name, need: m.need, short: m.short || 0, ...runOf(m.id) })),
    exp: (view.exp || []).map((x) => ({ pool: x.pool, need: x.need, shortExp: x.shortExp || 0, ...runOf(`exp:${x.pool}`) })),
    entries: (result.perEntry || [])
      .filter((e) => !e.off && (scope === 'all' || e.key === scope))
      .map((e) => ({ kind: e.cfg.kind, id: e.cfg.id, name: nameOf(e.cfg) })),
  };
}
