// 養成計算 → 自動每日：把缺的材料換算成各工具要刷的東西（純資料，不讀寫檔案）
const { toTw } = require('./characters.cjs');
const { ZZZ_BOSS, ZZZ_DROP, ZZZ_SIM, HSR_CALYX, HSR_ECHO, HSR_SHADOW, GOLDEN, HSR_GOLDEN, HSR_COST, ZZZ_BASIC, ZZZ_COST, CALYX, SHADOW, ECHO } = require('./farm-stages.cjs');

const USER_NONE = '你設定不用體力';
const NO_ESTIMATE = '沒有掉落估算，可以在「天數」自訂';
const MAX_TIMES = 999;
const MAX_LIMIT = 3000000000;

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** 介面傳來的資料整理成固定格式 */
function cleanPayload(p) {
  return {
    materials: list(p?.materials).map((m) => ({ id: String(m.id), name: String(m.name || m.id), need: num(m.need), short: num(m.short), runs: num(m.runs), cost: num(m.cost), ...(m.none === true && { none: true }) }))
      .filter((m) => !m.id.startsWith('exp:')), // 經驗另外放在 exp
    exp: list(p?.exp).map((x) => ({ pool: String(x.pool), need: num(x.need), shortExp: num(x.shortExp), runs: num(x.runs), cost: num(x.cost), ...(x.none === true && { none: true }) })),
    entries: list(p?.entries).map((e) => ({ kind: String(e.kind || ''), id: String(e.id), name: String(e.name || '') })),
  };
}

const manualOf = (m, why, amount = m.short) => ({ id: m.id, name: m.name, amount, why });
const expManual = (x, pools, why) => ({ id: x.pool, name: pools?.[x.pool]?.label || x.pool, amount: x.shortExp, why });

// ---------- 終末地 ----------
/**
 * 每個庫存上限欄位收哪些材料：看 pipeline_override 的 SupplyPlanInsufficient_X 運算式左邊
 * `({id}*權重+…)<{SupplyPlanLimit_X}` 或 `{id}<{SupplyPlanLimit_X}`
 */
function efInputs(override, inputs) {
  return (inputs || []).map((input) => {
    const suffix = input.name.replace(/^SupplyPlanLimit_/, '');
    const expr = String(override?.[`SupplyPlanInsufficient_${suffix}`]?.recognition?.param?.custom_recognition_param?.expression || '');
    const left = new RegExp(`^\\s*(\\([^()]*\\)|\\{\\w+\\})\\s*<\\s*\\{${input.name}\\}`).exec(expr)?.[1] || '';
    const terms = [...left.matchAll(/\{(\w+)\}(?:\s*\*\s*(\d+))?/g)].map((m) => ({ id: m[1], weight: Number(m[2]) || 1 }));
    return { name: input.name, label: input.label || suffix, verify: input.verify || '', terms };
  });
}

function clampLimit(n, verify) {
  let re = null;
  try { re = verify ? new RegExp(verify) : null; } catch {}
  const v = Math.max(0, Math.ceil(n - 1e-6));
  const fit = [v, MAX_LIMIT, 999999999].find((x) => x <= v && (!re || re.test(String(x))));
  return fit ?? 0;
}

/** @returns { limits: { 欄位: 字串 }, rows, manual } */
function planEfmi(payload, { inputs, pools }) {
  const need = new Map(payload.materials.filter((m) => !m.none).map((m) => [m.id, m]));
  const limits = {};
  const rows = [];
  const usedIds = new Set();
  const usedPools = new Set();
  for (const input of inputs) {
    let total = 0;
    let materials = [];
    const x = payload.exp.find((e) => {
      if (e.none) return false;
      const items = new Set((pools?.[e.pool]?.items || []).map((i) => i.id));
      return input.terms.length > 0 && input.terms.every((t) => items.has(t.id));
    });
    if (x) {
      usedPools.add(x.pool);
      const t = input.terms[0];
      const exp = pools[x.pool].items.find((i) => i.id === t.id).exp;
      total = x.need * (t.weight / exp);
    } else {
      for (const t of input.terms) {
        const m = need.get(t.id);
        if (!m) continue;
        total += m.need * t.weight;
      }
    }
    for (const t of input.terms) usedIds.add(t.id);
    const limit = clampLimit(total, input.verify);
    limits[input.name] = String(limit);
    if (!limit) continue;
    materials = x
      ? [{ id: x.pool, name: pools[x.pool].label || x.pool, amount: limit }]
      : input.terms.map((t) => need.get(t.id)).filter((m) => m?.need).map((m) => ({ id: m.id, name: m.name, amount: m.need }));
    rows.push({ key: input.name, label: input.label, sub: '目標庫存', materials, times: null, limit });
  }
  const manual = payload.materials.filter((m) => m.short && (m.none || !usedIds.has(m.id)))
    .map((m) => manualOf(m, m.none ? USER_NONE : m.id.startsWith('item_plant_') ? '要在野外採集' : 'MaaEnd 刷不到'));
  manual.push(...payload.exp.filter((x) => x.shortExp && !usedPools.has(x.pool)).map((x) => expManual(x, pools, x.none ? USER_NONE : 'MaaEnd 刷不到')));
  return { limits, rows, manual };
}

/** 經驗當成一種材料一起排（id 是經驗池） */
const expMaterials = (payload, pools) => payload.exp.map((x) => ({ id: x.pool, name: pools?.[x.pool]?.label || x.pool, need: x.need, short: x.shortExp, runs: x.runs, cost: x.cost, none: x.none }));
/** 使用者自訂的「一次」可能不是遊戲裡的一次（例如一次刷 100 電量）：用體力換算成這種副本的次數 */
const runsAt = (m, unit) => m.runs * ((m.cost || unit) / unit);

// ---------- 星鐵 ----------
/**
 * @param names instance_names.json 原文 { 類型: { 副本: 掉落／角色 } }
 * @returns { rows（含 type、name）, echo: 副本名稱或 '', manual }
 */
function planSrmi(payload, { names, pools }) {
  const manual = [];
  const stages = new Map();
  let echo = null;
  const has = (type, name) => Boolean(names?.[type]) && Object.hasOwn(names[type], name);
  const add = (type, name, m) => {
    const key = `${type}|${name}`;
    if (!stages.has(key)) stages.set(key, { key, type, name, label: toTw(name), sub: toTw(type), materials: [], runs: 0 });
    const row = stages.get(key);
    row.materials.push({ id: m.id, name: m.name, amount: m.short });
    row.runs += runsAt(m, HSR_COST[type]);
  };
  const stageOf = (id) => {
    if (HSR_SHADOW[id]) return [SHADOW, HSR_SHADOW[id]];
    if (HSR_GOLDEN[id]) return [GOLDEN, HSR_GOLDEN[id]];
    const calyx = /^\d{6}$/.test(id) && HSR_CALYX[id.slice(0, -1)];
    return calyx ? [CALYX, calyx] : null;
  };
  for (const m of [...payload.materials, ...expMaterials(payload, pools)]) {
    if (!m.short) continue;
    if (m.none) { manual.push(manualOf(m, USER_NONE)); continue; }
    const stage = stageOf(m.id);
    if (stage || /^110[1-4]\d\d$/.test(m.id)) {
      const [type, name] = stage || [];
      if (!stage || !has(type, name)) manual.push(manualOf(m, '找不到對應的副本'));
      else if (!m.runs) manual.push(manualOf(m, NO_ESTIMATE));
      else add(type, name, m);
    } else if (HSR_ECHO[m.id]) {
      const name = HSR_ECHO[m.id];
      if (!has(ECHO, name)) manual.push(manualOf(m, '找不到對應的副本'));
      else if (!echo) echo = { key: `${ECHO}|${name}`, name, label: toTw(name), sub: '歷戰餘響，每週 3 次', materials: [{ id: m.id, name: m.name, amount: m.short }], times: null };
      else if (echo.name === name) echo.materials.push({ id: m.id, name: m.name, amount: m.short });
      else manual.push(manualOf(m, '一次只能指定一個歷戰餘響'));
    } else manual.push(manualOf(m, '三月七小助手刷不到'));
  }
  const rows = [...stages.values()].map((r) => ({ ...r, times: Math.min(MAX_TIMES, Math.max(1, Math.ceil(r.runs - 1e-6))) }));
  return { rows, echo, manual };
}

// ---------- 絕區零 ----------
const zzzName = (s) => String(s || '').replace(/[「」『』・·•‧\s]/g, '');

/** @returns { rows（app: 'charge_plan' | 'notorious_hunt'，plan: 要寫入的計畫）, manual } */
function planZzmi(payload, { compendium, pools }) {
  const manual = [];
  const stages = new Map();
  for (const m of [...payload.materials, ...expMaterials(payload, pools)]) {
    if (!m.short) continue;
    if (m.none) { manual.push(manualOf(m, USER_NONE)); continue; }
    let category = '';
    let type = '';
    let mission = null;
    for (const s of ZZZ_SIM) {
      const digit = s.re.exec(m.id)?.[1];
      if (digit === undefined || !s.missions[digit]) continue;
      [category, type, mission] = ['实战模拟室', s.type, s.missions[digit]];
    }
    if (ZZZ_BASIC[m.id]) [category, type, mission] = ['实战模拟室', '基础材料', ZZZ_BASIC[m.id]];
    const b = ZZZ_BOSS[m.id];
    if (b) ({ category, type } = b);
    if (!category) { manual.push(manualOf(m, '一條龍刷不到')); continue; }
    const types = compendium.find((c) => c.category === category)?.types || [];
    const hit = types.find((t) => zzzName(t.name) === zzzName(type));
    if (!hit || (mission && !hit.missions.includes(mission))) { manual.push(manualOf(m, '一條龍的副本清單裡沒有')); continue; }
    const runs = runsAt(m, ZZZ_COST[category]) || (b ? m.short / ZZZ_DROP[category] : 0);
    if (!runs) { manual.push(manualOf(m, NO_ESTIMATE)); continue; }
    const app = category === '恶名狩猎' ? 'notorious_hunt' : 'charge_plan';
    const key = `${category}|${hit.name}|${mission || ''}`;
    if (!stages.has(key)) {
      stages.set(key, {
        key, app, category, type: hit.name, mission, materials: [], runs: 0,
        label: toTw(mission || hit.name), sub: mission ? `${toTw(category)}・${toTw(hit.name)}` : toTw(category),
      });
    }
    const row = stages.get(key);
    row.materials.push({ id: m.id, name: m.name, amount: m.short });
    row.runs += runs;
  }
  const rows = [...stages.values()].map((r) => {
    const n = Math.max(1, Math.ceil(r.runs - 1e-6));
    const plan = { category_name: r.category, mission_type_name: r.type, mission_name: r.mission };
    let times = Math.min(MAX_TIMES, n);
    if (r.category === '实战模拟室') {
      // 一場最多 5 張卡片
      times = n <= 5 ? 1 : Math.min(MAX_TIMES, Math.ceil(n / 5));
      plan.card_num = String(Math.min(n, 5));
    } else if (r.category === '恶名狩猎') times = Math.min(3, n);
    return { ...r, times, plan: { ...plan, plan_times: times, run_times: 0 } };
  });
  return { rows, manual };
}

module.exports = { ZZZ_BOSS, cleanPayload, efInputs, clampLimit, planEfmi, planSrmi, planZzmi };
