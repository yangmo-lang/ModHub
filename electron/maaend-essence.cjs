// MaaEnd「基質刷取」任務的刷取目標：讀 / 寫要刷哪些武器（AutoEssenceMenu 的 Target 分支）
const { loadInterface, readDetail, defaultValue, initValues, applies, newId, mutate, cleanValue, readConfig } = require('./maaend-tasks.cjs');

const TASK = 'AutoEssence';
const REWARD = 'DailyRewards';
const MENU = 'AutoEssenceMenu';
const DISCARD = 'AutoEssenceDiscardOthers';
const CLAIM = 'AutoEssenceObtainModeClaimOnlyForcedFilter';
const CLAIM_OF = { Random: 'AutoEssenceObtainMode', Location: 'AutoEssenceObtainModeClaimOnly' };
const YES = ['Yes', 'yes', 'Y', 'y'];

/** Target 分支裡的「武器類型開關 → 武器清單」配對；不認固定名稱，MaaEnd 加新類型也會找到 */
function weaponGroups(def) {
  if (!def.tasks[TASK]?.option.includes(MENU)) return [];
  const target = def.options[MENU]?.cases?.find((c) => c.name === 'Target');
  const groups = [];
  for (const sw of target?.option || []) {
    const o = def.options[sw];
    if (o?.type !== 'switch') continue;
    const box = (o.cases || []).find((c) => YES.includes(c.name))?.option.find((k) => {
      const b = def.options[k];
      return b?.type === 'checkbox' && b.cases?.length && b.cases.every((c) => c.name.startsWith('wpn_'));
    });
    if (box) groups.push({ sw, box, names: def.options[box].cases.map((c) => c.name) });
  }
  return groups;
}

/** 目前生效的值：存的類型不對或沒存就是預設值（和 MaaEnd 一樣） */
function effective(def, task, key) {
  const o = def.options[key];
  if (!o) return null;
  const v = task?.optionValues?.[key];
  return v && v.type === o.type ? v : defaultValue(o);
}

const isOn = (inst, t) => {
  const by = inst.controllerName ? t.enabledByController?.[inst.controllerName] : undefined;
  return Boolean(by !== undefined ? by : t.enabled);
};

/** 有好幾個基質任務時管哪一個：指定武器的優先（取消勾選後也還是同一個），再來才是有勾選的 */
const choose = (list, isTarget, on) => list.find((t) => isTarget(t) && on(t)) || list.find(isTarget) || list.find(on) || list[0] || null;

const findTask = (inst, def) => choose((inst.tasks || []).filter((t) => t?.taskName === TASK), (t) => effective(def, t, MENU)?.caseName === 'Target', (t) => isOn(inst, t));

/** extra：清單以外的目標（maaend-extra.cjs） */
function readEssence(root, instanceId, extra = []) {
  const def = loadInterface(root);
  const groups = weaponGroups(def);
  const detail = readDetail(root, instanceId);
  const current = choose(detail.tasks.filter((t) => t.name === TASK), (t) => effective(def, { optionValues: t.values }, MENU)?.caseName === 'Target', (t) => t.enabled);
  const stored = current && { optionValues: current.values };
  const mode = effective(def, stored, MENU)?.caseName || '';
  const targeting = Boolean(current) && mode === 'Target';
  const selected = !targeting ? [] : groups.flatMap((g) => {
    if (!effective(def, stored, g.sw)?.value) return [];
    const picked = effective(def, stored, g.box)?.caseNames || [];
    return g.names.filter((n) => picked.includes(n));
  });
  const before = detail.tasks
    .slice(0, current ? detail.tasks.indexOf(current) : detail.tasks.length)
    .filter((t) => t.enabled && t.name !== TASK && def.tasks[t.name]?.group.includes('sanity_sink'))
    .map((t) => t.label);
  const names = groups.flatMap((g) => g.names);
  return {
    supported: groups.length > 0,
    taskId: current?.id ?? null,
    enabled: Boolean(current?.enabled),
    mode,
    selected: targeting ? [...selected, ...extra.filter((id) => !names.includes(id))] : [],
    available: names,
    discardOthers: targeting && Boolean(effective(def, stored, DISCARD)?.value),
    before,
  };
}

const setOn = (inst, t, on) => {
  t.enabled = on;
  if (inst.controllerName) t.enabledByController = { ...(t.enabledByController || {}), [inst.controllerName]: on };
};

/** 勾 / 取消基質任務；沒有這個任務時不能勾（新任務預設是隨機刷，要先挑武器） */
function setEssenceEnabled(root, instanceId, on, extra = []) {
  const cur = readEssence(root, instanceId, extra);
  if (on && (!cur.taskId || (cur.mode === 'Target' && !cur.selected.length))) throw new Error('請先挑要刷基質的武器');
  if (!cur.taskId) return cur;
  mutate(root, instanceId, (inst, def) => setOn(inst, findTask(inst, def), Boolean(on)));
  return readEssence(root, instanceId, extra);
}

/** 每種武器的開關和清單，設成剛好這些武器 */
function pickedValues(def, groups, want) {
  const values = {};
  for (const g of groups) {
    const picked = g.names.filter((n) => want.has(n));
    values[g.sw] = { type: 'switch', value: picked.length > 0 };
    values[g.box] = picked.length ? cleanValue(def.options[g.box], { type: 'checkbox', caseNames: picked }) : { type: 'checkbox', caseNames: [] };
  }
  return values;
}

/** 把刷取目標設成剛好這些武器（一次寫入）；空清單＝清掉目標並取消勾選任務，不是指定武器的刷法就只取消勾選 */
function setEssence(root, instanceId, ids, { enable = true, extra = [] } = {}) {
  const want = new Set((Array.isArray(ids) ? ids : []).map(String));
  if (!want.size && !extra.length) {
    const cur = readEssence(root, instanceId);
    if (!cur.taskId) return cur;
    mutate(root, instanceId, (inst, def) => {
      const t = findTask(inst, def);
      if (cur.mode === 'Target') t.optionValues = { ...(t.optionValues || {}), ...pickedValues(def, weaponGroups(def), want) };
      setOn(inst, t, false);
    });
    return readEssence(root, instanceId);
  }
  const groups = weaponGroups(loadInterface(root));
  if (!groups.length) throw new Error('這個版本的 MaaEnd 不能指定要刷的武器，請更新 MaaEnd');
  const known = new Set(groups.flatMap((g) => g.names));
  const unknown = [...want].filter((id) => !known.has(id));
  if (unknown.length) throw new Error(`MaaEnd 目前不能刷這些武器（請更新 MaaEnd）：${unknown.join('、')}`);

  mutate(root, instanceId, (inst, def) => {
    let t = findTask(inst, def);
    if (!t) {
      const td = def.tasks[TASK];
      if (!applies(td.controller, inst.controllerName) || !applies(td.resource, inst.resourceName)) throw new Error('這個任務不適用目前的控制器');
      t = { id: newId(new Set(inst.tasks.map((x) => String(x?.id)))), taskName: TASK, enabled: true, optionValues: initValues(td.option, def.options) };
      // 排在領日常獎勵之前：用掉理智的活躍度當天才領得到
      const reward = inst.tasks.findIndex((x) => x?.taskName === REWARD);
      inst.tasks.splice(reward < 0 ? inst.tasks.length : reward, 0, t);
    }
    const wasTarget = effective(def, t, MENU)?.caseName === 'Target';
    const values = { ...(t.optionValues || {}), [MENU]: cleanValue(def.options[MENU], { type: 'select', caseName: 'Target' }), ...pickedValues(def, groups, want) };
    // 領單倍還是雙倍，每種刷法各有一個選項：沿用原本刷法選的，不然會變回預設的雙倍
    const claim = !wasTarget && !values[CLAIM] && t.optionValues?.[CLAIM_OF[effective(def, t, MENU)?.caseName]]?.caseName;
    if (claim && def.options[CLAIM]?.cases?.some((c) => c.name === claim)) values[CLAIM] = { type: 'select', caseName: claim };
    // MaaEnd 預設會把其他基質標記為廢棄：第一次切到指定武器、或使用者沒設過時先關掉，之後照使用者的設定
    if (def.options[DISCARD] && (!wasTarget || !values[DISCARD])) values[DISCARD] = { type: 'switch', value: false };
    t.optionValues = values;
    if (enable) setOn(inst, t, true);
  });
  return readEssence(root, instanceId, extra);
}

/**
 * 加 / 移除幾把清單裡的武器。以設定檔現在的目標為準，畫面上的清單可能是舊的（剛在 MaaEnd 裡改過）
 * had / extra：清單以外的武器，原本有的 / 改完之後的
 */
function changeEssence(root, instanceId, { add = [], remove = [] } = {}, { had = [], extra = [], enable } = {}) {
  const cur = readEssence(root, instanceId, had);
  const listed = cur.selected.filter((id) => cur.available.includes(id));
  const next = [...new Set([...listed.filter((id) => !remove.includes(id)), ...add])];
  if (!add.length && next.length === listed.length && extra.join() === had.join()) return cur; // 要移除的早就不在了
  // 使用者關掉每日刷取之後，加減武器不能又把它打開；第一把才順便勾選
  return setEssence(root, instanceId, next, { enable: enable ?? !cur.selected.length, extra });
}

/** 把基質刷取移到所有排在它前面的「消耗理智」任務前面，讓每日理智優先刷基質 */
function prioritizeEssence(root, instanceId, extra = []) {
  const cur = readEssence(root, instanceId, extra);
  if (!cur.taskId || !cur.before.length) return cur;
  mutate(root, instanceId, (inst, def) => {
    const t = findTask(inst, def);
    if (!t) return;
    const from = inst.tasks.indexOf(t);
    const to = inst.tasks.findIndex((x, i) => i < from && x?.taskName !== TASK && isOn(inst, x) && def.tasks[x.taskName]?.group.includes('sanity_sink'));
    if (to < 0) return;
    inst.tasks.splice(from, 1);
    inst.tasks.splice(to, 0, t);
  });
  return readEssence(root, instanceId, extra);
}

/** 基質任務現在的樣子（復原用） */
function snapshot(root, instanceId) {
  const inst = (readConfig(root).instances || []).find((i) => String(i?.id) === String(instanceId));
  return (inst?.tasks || []).filter((t) => t?.taskName === TASK);
}
/** 換回 snapshot 記的樣子；當時還沒有的拿掉 */
function restore(root, instanceId, saved) {
  const was = new Map(saved.map((t) => [String(t.id), t]));
  mutate(root, instanceId, (inst) => {
    inst.tasks = inst.tasks.filter((t) => t?.taskName !== TASK || was.has(String(t.id))).map((t) => (t?.taskName === TASK ? was.get(String(t.id)) : t));
  });
}

/** 有沒有任何一個實例的基質刷取是「目標選擇」（清單以外的武器是全部實例共用的） */
function anyTargeting(root) {
  const def = loadInterface(root);
  return (readConfig(root).instances || []).some((i) => (i?.tasks || []).some((t) => t?.taskName === TASK && effective(def, t, MENU)?.caseName === 'Target'));
}

/** MaaEnd 清單裡的武器編號 */
const listed = (root) => weaponGroups(loadInterface(root)).flatMap((g) => g.names);

module.exports = { anyTargeting, listed, readEssence, setEssence, changeEssence, setEssenceEnabled, prioritizeEssence, snapshot, restore };
