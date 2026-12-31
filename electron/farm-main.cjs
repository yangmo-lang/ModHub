// 養成計算 → 自動每日的主程序：預覽、套用、復原
// 寫檔一律用各工具模組原本的寫法（備份、原子寫入、工具開著就不寫）
const fs = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const link = require('./farm-link.cjs');
const meTasks = require('./maaend-tasks.cjs');
const m7a = require('./m7a.cjs');
const m7aSettings = require('./m7a-settings.cjs');
const odApps = require('./onedragon-apps.cjs');
const odTasks = require('./onedragon-tasks.cjs');

const missing = (text) => Object.assign(new Error(text), { missing: true }); // 沒裝工具：介面整個不顯示
const NOTHING = '沒有需要刷的材料';
const CHANGED = '工具的設定後來又改過了，沒有復原';
const textOf = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const timesOf = (rows) => Object.fromEntries(rows.map((r) => [r.key, r.times]));
/**
 * 和上次套用的是同一份：刷過、同步之後副本變少、次數變少都算；多了副本或次數就是計畫改過。
 * left：工具裡還沒刷完的（key）；已經不需要、工具卻還會刷的，也算改過
 */
const samePlan = (rec, rows, left) => rows.every((r) => rec.rows.includes(r.key) && !(r.times > (rec.times?.[r.key] ?? Infinity)))
  && left.every((k) => rows.some((r) => r.key === k));
const shown = (r) => ({ key: r.key, label: r.label, sub: r.sub, materials: r.materials, times: r.times, ...(r.limit !== undefined && { limit: r.limit }) });

// ---------- 終末地（MaaEnd） ----------
const TASK = 'ProtocolSpace';
const MODE = 'ProtocolSpaceMode';
const TARGET = 'TargetInventory';
const LIMITS = 'SupplyPlanLimits';
const BEFORE = ['AutoEssence', 'DailyRewards'];

function maaend(access, { pools }) {
  const effective = (def, task, key) => {
    const v = task?.optionValues?.[key];
    return v && v.type === def.options[key]?.type ? v : meTasks.defaultValue(def.options[key]);
  };
  const choose = (inst, def) => {
    const all = (inst.tasks || []).filter((t) => t?.taskName === TASK);
    const on = (t) => meTasks.isEnabled(inst, t);
    return all.find((t) => on(t) && effective(def, t, MODE).caseName === TARGET) || all.find(on) || all[0] || null;
  };
  const find = (inst, id) => inst.tasks.find((t) => t && String(t.id) === id);

  return {
    async load(payload) {
      const c = access.context();
      if (!c.found) throw missing('找不到 MaaEnd：請到「自動每日」指定資料夾，或先下載安裝');
      if (!c.id) throw new Error('還沒有 MaaEnd 實例：請先打開 MaaEnd 建立並設定任務');
      const def = meTasks.loadInterface(c.found);
      const input = def.options[LIMITS];
      const raw = meTasks.readOptionRaw(c.found, LIMITS);
      const inputs = link.efInputs(raw?.pipeline_override, input?.inputs);
      if (!def.tasks[TASK] || !def.options[MODE]?.cases?.some((x) => x.name === TARGET) || !inputs.some((i) => i.terms.length)) {
        throw new Error('這個版本的 MaaEnd 不能依目標庫存刷取，請更新 MaaEnd');
      }
      const plan = link.planEfmi(payload, { inputs, pools: await pools('EFMI') });
      const cfg = meTasks.readConfig(c.found);
      const inst = cfg.instances.find((i) => i && String(i.id) === c.id);
      if (!inst) throw new Error('找不到這個 MaaEnd 實例（可能已在 MaaEnd 裡刪除），請重新讀取');
      const t = choose(inst, def);
      let status = 'off';
      if (t && meTasks.isEnabled(inst, t) && effective(def, t, MODE).caseName === TARGET) {
        const cur = effective(def, t, LIMITS).values || {};
        const dflt = meTasks.defaultValue(input).values;
        status = Object.entries(plan.limits).every(([k, v]) => String(cur[k] ?? dflt[k]) === v) ? 'same' : 'changed';
      }
      return {
        instance: c.instance, rows: plan.rows, manual: plan.manual, status, kept: 0,
        apply() {
          if (!plan.rows.length) throw new Error(NOTHING);
          let undo;
          meTasks.mutate(c.found, c.id, (ins, d) => {
            let task = choose(ins, d);
            const before = clone(task);
            if (!task) {
              const td = d.tasks[TASK];
              if (!meTasks.applies(td.controller, ins.controllerName) || !meTasks.applies(td.resource, ins.resourceName)) throw new Error('這個任務不適用目前的控制器');
              task = { id: meTasks.newId(new Set(ins.tasks.map((x) => String(x?.id)))), taskName: TASK, enabled: true, optionValues: meTasks.initValues(td.option, d.options) };
              const at = ins.tasks.findIndex((x) => BEFORE.includes(x?.taskName));
              ins.tasks.splice(at < 0 ? ins.tasks.length : at, 0, task);
            }
            task.optionValues = {
              ...(task.optionValues || {}),
              [MODE]: meTasks.cleanValue(d.options[MODE], { type: 'select', caseName: TARGET }),
              [LIMITS]: meTasks.cleanValue(d.options[LIMITS], { type: 'input', values: plan.limits }),
            };
            meTasks.setEnabled(ins, task, true);
            undo = { root: c.found, instance: c.id, before, after: clone(task) };
          });
          return { undo };
        },
      };
    },
    undo(u) {
      meTasks.mutate(u.root, u.instance, (inst) => {
        const t = find(inst, String(u.after.id));
        if (!t || !isDeepStrictEqual(clone(t), u.after)) throw new Error(CHANGED);
        const at = inst.tasks.indexOf(t);
        if (u.before) inst.tasks[at] = u.before;
        else inst.tasks.splice(at, 1);
      });
    },
  };
}

// ---------- 星鐵（三月七小助手） ----------
const ECHO_KEY = '历战余响';
const rowKey = (r) => `${r?.[0]}|${r?.[1]}`;
const planRows = (doc) => (Array.isArray(doc.power_plan) ? doc.power_plan : []);
const countOf = (rows, key) => rows.filter((r) => rowKey(r) === key).length;

/**
 * 體力計畫分成「上次帶過去的」和使用者自己的。三月七的清單沒有編號，同一個副本使用者也可能自己排：
 * 比套用當時多出來的、而且次數沒有超過帶過去的，才是我們的
 */
function splitPlan(rows, rec) {
  const extra = new Map((rec?.rows || []).map((k) => [k, Math.min(1, countOf(rows, k) - (rec.own?.[k] || 0))]));
  const ours = [];
  const user = [];
  for (const row of rows) {
    const k = rowKey(row);
    if (extra.get(k) > 0 && Number(row[2]) <= rec.times[k]) { extra.set(k, 0); ours.push(row); } else user.push(row);
  }
  return { ours, user };
}

function march7th(access, { pools }) {
  const read = (root) => {
    const r = m7a.readYamlDoc(root);
    if (!r.exists || !r.doc) throw new Error(r.error || '找不到 config.yaml：請先開啟一次「March7th Launcher.exe」產生設定檔');
    return r;
  };
  const switches = (doc) => ({ power: Boolean(doc.power_enable ?? true), echoOn: Boolean(doc.echo_of_war_enable), echo: doc.instance_names?.[ECHO_KEY] });

  return {
    async load(payload, rec) {
      const { found } = access.context();
      if (!found) throw missing('找不到三月七小助手（March7th Assistant.exe）。請到「自動每日」指定資料夾，或先下載');
      const { doc } = read(found);
      const names = m7aSettings.readInstanceNames(found);
      if (!names) throw new Error('讀不到三月七小助手的副本清單（instance_names.json），請更新三月七小助手');
      const plan = link.planSrmi(payload, { names, pools: await pools('SRMI') });
      const cur = splitPlan(planRows(doc), rec);
      let status = 'off';
      if (rec?.rows && doc.power_enable) {
        const echoOk = !plan.echo || (doc.echo_of_war_enable && doc.instance_names?.[ECHO_KEY] === plan.echo.name);
        // 三月七刷完一項就刪一項，全部刪光就是刷完了
        status = !echoOk || !samePlan(rec, plan.rows, cur.ours.map(rowKey)) ? 'changed' : rec.rows.length && !cur.ours.length ? 'done' : 'same';
      }
      return {
        instance: '', rows: [...plan.rows, ...(plan.echo ? [plan.echo] : [])], manual: plan.manual, status, kept: cur.user.length,
        apply() {
          if (!plan.rows.length && !plan.echo) throw new Error(NOTHING);
          const r = read(found);
          const { ours, user } = splitPlan(planRows(r.doc), rec);
          const before = switches(r.doc);
          r.doc.power_plan = [...plan.rows.map((x) => [x.type, x.name, x.times]), ...user];
          r.doc.power_enable = true;
          if (plan.echo) {
            r.doc.instance_names = { ...(r.doc.instance_names || {}), [ECHO_KEY]: plan.echo.name };
            r.doc.echo_of_war_enable = true;
          }
          m7a.writeYamlDoc(r.file, r.doc);
          const record = { rows: plan.rows.map((x) => x.key), times: timesOf(plan.rows), own: Object.fromEntries(plan.rows.map((x) => [x.key, countOf(user, x.key)])) };
          return { undo: { root: found, ours, before, after: switches(r.doc), record }, record };
        },
      };
    },
    /** 只拿掉這次帶過去的、放回上一次帶過去的；使用者自己的計畫照現在的樣子 */
    undo(u) {
      const r = read(u.root);
      r.doc.power_plan = [...u.ours, ...splitPlan(planRows(r.doc), u.record).user];
      const now = switches(r.doc);
      // 開關後來又被改過的就不動；原本沒有的欄位寫回預設值（刪掉欄位會讓整份設定重寫，註解不見）
      if (now.power === u.after.power) r.doc.power_enable = u.before.power;
      if (u.after.echoOn && now.echoOn === u.after.echoOn && now.echo === u.after.echo) {
        r.doc.echo_of_war_enable = u.before.echoOn;
        if (u.before.echo !== undefined) r.doc.instance_names = { ...r.doc.instance_names, [ECHO_KEY]: u.before.echo };
      }
      m7a.writeYamlDoc(r.file, r.doc);
    },
  };
}

// ---------- 絕區零（OneDragon） ----------
const OD_APPS = ['charge_plan', 'notorious_hunt'];
const planKey = (p) => `${p?.category_name}|${p?.mission_type_name}|${p?.mission_name || ''}`;

function onedragon(access, { pools }) {
  const enabled = (root, idx, id) => Boolean(odTasks.readTasks(root, idx).tasks.find((t) => t.id === id)?.enabled);
  const setEnabled = (root, idx, id, on) => {
    const list = odTasks.readTasks(root, idx).tasks;
    const has = list.some((t) => t.id === id);
    odTasks.writeTasks(root, idx, has ? list.map((t) => (t.id === id ? { ...t, enabled: on } : t)) : [...list, { id, enabled: on }]);
  };

  return {
    async load(payload, rec) {
      const { found, idx } = access.context();
      if (!found) throw missing('找不到 OneDragon：請到「自動每日」指定資料夾，或先下載安裝');
      if (idx == null) throw new Error('還沒有帳號實例：請先打開 OneDragon 設定一次');
      const compendium = odApps.readCompendium(found);
      if (!compendium.length) throw new Error('讀不到 OneDragon 的副本清單，請更新 OneDragon');
      const plan = link.planZzmi(payload, { compendium, pools: await pools('ZZMI') });
      const mine = rec?.byInstance?.[idx] || null;
      const lists = Object.fromEntries(OD_APPS.map((app) => [app, odApps.readPlanList(found, idx, app)]));
      const isOurs = (app, p) => Boolean(p.plan_id) && Boolean(mine?.[app]?.includes(p.plan_id));
      const needed = (app) => plan.rows.filter((r) => r.app === app);
      let status = 'off';
      if (mine?.rows && OD_APPS.every((app) => !needed(app).length || enabled(found, idx, app))) {
        const ours = OD_APPS.flatMap((app) => lists[app].filter((p) => isOurs(app, p)));
        const finished = (p) => (Number(p.run_times) || 0) >= (Number(p.plan_times) || 1);
        const whole = ours.length === OD_APPS.reduce((n, app) => n + (mine[app]?.length || 0), 0); // 有被刪掉的就不是同一份了
        status = !whole || !samePlan(mine, plan.rows, ours.filter((p) => !finished(p)).map(planKey)) ? 'changed' : ours.every(finished) ? 'done' : 'same';
      }
      const kept = OD_APPS.reduce((n, app) => n + lists[app].filter((p) => !isOurs(app, p)).length, 0);
      return {
        instance: odTasks.readInstances(found).find((i) => i.idx === idx)?.name || String(idx).padStart(2, '0'),
        rows: plan.rows, manual: plan.manual, status, kept,
        apply() {
          if (!plan.rows.length) throw new Error(NOTHING);
          // 只動有新計畫、或要拿掉上次寫入的那幾個
          const touched = OD_APPS.filter((app) => needed(app).length || lists[app].some((p) => isOurs(app, p)));
          const next = Object.fromEntries(touched.map((app) => [app, [
            ...needed(app).map((r) => r.plan),
            ...lists[app].filter((p) => !isOurs(app, p)).map((p) => ({ ...p, plan_id: p.plan_id || null })),
          ]]));
          if (Object.values(next).some((l) => l.length > 50)) throw new Error('體力計畫超過 50 筆，請先在 OneDragon 裡刪掉一些');
          const undo = { root: found, idx, apps: [], group: textOf(odTasks.groupFile(found, idx)) };
          const record = { rows: plan.rows.map((r) => r.key), times: timesOf(plan.rows) };
          for (const app of touched) {
            const before = { app, existed: fs.existsSync(odApps.appFile(found, idx, app)), ours: lists[app].filter((p) => isOurs(app, p)) };
            const out = odApps.writeAppConfig(found, idx, app, { plan_list: next[app] });
            record[app] = out.plan_list.slice(0, needed(app).length).map((p) => p.plan_id);
            before.ids = record[app];
            undo.apps.push(before);
          }
          for (const a of undo.apps) {
            if (!needed(a.app).length) continue;
            a.wasOn = enabled(found, idx, a.app);
            if (!a.wasOn) setEnabled(found, idx, a.app, true);
          }
          undo.groupAfter = textOf(odTasks.groupFile(found, idx));
          return { undo, record: { byInstance: { ...rec?.byInstance, [idx]: record } } };
        },
      };
    },
    undo(u) {
      // 只拿掉這次帶過去的、放回上一次帶過去的；使用者自己的計畫（和刷過的次數）照現在的樣子
      for (const a of u.apps) {
        const rest = odApps.readPlanList(u.root, u.idx, a.app).filter((p) => !a.ids.includes(p.plan_id));
        odApps.writePlanList(u.root, u.idx, a.app, [...a.ours, ...rest], { existed: a.existed });
      }
      // 任務清單沒被改過就整份放回去；改過了只把開關關回去
      const group = odTasks.groupFile(u.root, u.idx);
      if (textOf(group) !== u.groupAfter) for (const a of u.apps) { if (a.wasOn === false) setEnabled(u.root, u.idx, a.app, false); }
      else if (u.group === null) fs.rmSync(group, { force: true });
      else if (u.group !== u.groupAfter) fs.writeFileSync(group, u.group, 'utf8');
    },
  };
}

const TOOLS = {
  EFMI: { name: 'MaaEnd', make: maaend },
  SRMI: { name: '三月七小助手', make: march7th },
  ZZMI: { name: '絕區零一條龍', make: onedragon },
};

/**
 * @param ctx { access: { EFMI, SRMI, ZZMI }（各工具模組的 { context(), assertClosed() }）, getSettings(), saveSettings(patch),
 *              pools(gameId) → Promise }
 */
function register(ipcMain, ctx) {
  const undos = new Map(); // gameId → { data, record, payload }
  const tools = new Map();
  const tool = (gameId) => {
    const t = TOOLS[gameId];
    if (!t) throw new Error('這個遊戲沒有可以連動的自動每日工具');
    if (!tools.has(gameId)) tools.set(gameId, t.make(ctx.access[gameId], ctx));
    return { name: t.name, ...tools.get(gameId) };
  };
  const records = () => ctx.getSettings().farmLink || {};
  const remember = (gameId, value) => {
    const all = { ...records() };
    if (value) all[gameId] = value;
    else delete all[gameId];
    ctx.saveSettings({ farmLink: all });
  };
  const load = (gameId, payload) => tool(gameId).load(link.cleanPayload(payload), records()[gameId]);

  async function preview(gameId, payload) {
    const state = { tool: TOOLS[gameId]?.name || '', ok: false, reason: '', instance: '', rows: [], manual: [], status: 'off', kept: 0, canUndo: undos.has(gameId), missing: false, scope: records()[gameId]?.scope || '' };
    try {
      const r = await load(gameId, payload);
      return { ...state, ok: true, instance: r.instance, rows: r.rows.map(shown), manual: r.manual, status: r.status, kept: r.kept };
    } catch (e) {
      return { ...state, reason: e.message, missing: Boolean(e.missing) };
    }
  }

  // 套用與復原一次只做一個
  let queue = Promise.resolve();
  const locked = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };

  ipcMain.handle('farm:preview', (_e, gameId, payload) => preview(gameId, payload));
  ipcMain.handle('farm:apply', (_e, gameId, payload) => locked(async () => {
    tool(gameId);
    const r = await load(gameId, payload);
    await ctx.access[gameId].assertClosed();
    const record = records()[gameId];
    const done = r.apply();
    undos.set(gameId, { data: done.undo, record, payload });
    remember(gameId, { ...done.record, scope: String(payload?.scope || 'all') });
    return preview(gameId, payload);
  }));
  ipcMain.handle('farm:undo', (_e, gameId) => locked(async () => {
    const t = tool(gameId);
    const u = undos.get(gameId);
    if (!u) throw new Error('沒有可以復原的變更');
    await ctx.access[gameId].assertClosed();
    t.undo(u.data);
    undos.delete(gameId);
    remember(gameId, u.record);
    return preview(gameId, u.payload);
  }));
}

module.exports = { register };
