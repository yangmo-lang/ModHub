// 養成計算 → 自動每日：換算（farm-link.cjs）與套用 / 復原（farm-main.cjs）。資料都是自己編的
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const link = require('../electron/farm-link.cjs');
const farm = require('../electron/farm-main.cjs');
const odApps = require('../electron/onedragon-apps.cjs');
const odTasks = require('../electron/onedragon-tasks.cjs');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `modhub-farm-${name}-`));
const put = (root, rel, data) => {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data));
  return f;
};
const readYaml = (f) => yaml.load(fs.readFileSync(f, 'utf8'));
const mat = (id, short, runs = 0, need = short) => ({ id, name: `料${id}`, need, short, runs });

const POOLS = {
  EFMI: { efExp1: { label: '作戰紀錄', items: [{ id: 'exp_big', exp: 10000 }, { id: 'exp_small', exp: 1000 }] }, efExp2: { label: '認知載體', items: [{ id: 'exp_top', exp: 10000 }] } },
  SRMI: { hsrChar: { label: '角色經驗', items: [] } },
  ZZMI: { zzzChar: { label: '代理人經驗', items: [] } },
};

function setup(access, settings = {}) {
  const handlers = {};
  farm.register({ handle: (c, fn) => { handlers[c] = fn; } }, {
    access,
    getSettings: () => settings,
    saveSettings: (p) => Object.assign(settings, p),
    pools: async (g) => POOLS[g],
  });
  const call = (c) => (...args) => handlers[`farm:${c}`](null, ...args);
  return { preview: call('preview'), apply: call('apply'), undo: call('undo'), settings };
}
const access = (context, running = { on: false }) => ({ context: () => context, assertClosed: async () => { if (running.on) throw new Error('工具開著'); } });

// ---------- 終末地 ----------
const VERIFY = '^(0|[1-9][0-9]{0,8}|[12][0-9]{9}|3000000000)$';
function maaend(tasks) {
  const root = tmp('me');
  const input = (n) => ({ name: `SupplyPlanLimit_${n}`, label: `上限${n}`, default: '100', pipeline_type: 'int', verify: VERIFY });
  const over = (n, left) => ({ [`SupplyPlanInsufficient_${n}`]: { recognition: { param: { custom_recognition_param: { expression: `${left}<{SupplyPlanLimit_${n}}&&{x}>0` } } } } });
  put(root, 'interface.json', { import: ['tasks/p.json'] });
  put(root, 'tasks/p.json', {
    task: [{ name: 'ProtocolSpace', option: ['ProtocolSpaceMode'] }, { name: 'AutoEssence' }, { name: 'DailyRewards' }],
    option: {
      ProtocolSpaceMode: { type: 'select', cases: [{ name: 'Normal' }, { name: 'TargetInventory', option: ['SupplyPlanLimits'] }] },
      SupplyPlanLimits: {
        type: 'input', inputs: ['GOLD', 'RECORD', 'CARRIER', 'SKILL'].map(input),
        pipeline_override: { ...over('GOLD', '{gold}'), ...over('RECORD', '({exp_big}*10000+{exp_small}*1000)'), ...over('CARRIER', '({exp_top}*100)'), ...over('SKILL', '{skill}') },
      },
    },
  });
  const file = put(root, 'config/mxu-MaaEnd.json', { other: 1, instances: [{ id: 'a', name: '甲', controllerName: 'Win32-Front', tasks }] });
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8')).instances[0].tasks;
  return { root, file, read };
}
const EF = {
  materials: [mat('gold', 0, 0, 5000), mat('skill', 3000000000, 0, 9999999999), mat('item_plant_x', 4), mat('mystery', 2)],
  exp: [{ pool: 'efExp1', need: 1234567, shortExp: 100 }, { pool: 'efExp2', need: 50000, shortExp: 0 }],
};

test('終末地：依運算式對欄位、經驗單位換算、超過上限夾住、刷不到的列出；任務插在基質前', async () => {
  const me = maaend([{ id: 'x', taskName: 'DailyRewards', enabled: true }, { id: 'e', taskName: 'AutoEssence', enabled: true }]);
  const f = setup({ EFMI: access({ found: me.root, id: 'a', instance: '甲' }) });
  const before = fs.readFileSync(me.file, 'utf8');
  const p = await f.preview('EFMI', EF);
  assert.equal(p.ok, true, p.reason);
  assert.equal(p.status, 'off');
  assert.deepEqual(p.manual.map((m) => [m.id, m.why]), [['item_plant_x', '要在野外採集'], ['mystery', 'MaaEnd 刷不到']]);
  assert.equal(fs.readFileSync(me.file, 'utf8'), before, '預覽不寫檔');

  const s = await f.apply('EFMI', EF);
  assert.equal(s.status, 'same');
  assert.equal(s.canUndo, true);
  assert.deepEqual(me.read().map((t) => t.taskName), ['ProtocolSpace', 'DailyRewards', 'AutoEssence']);
  const t = me.read()[0];
  assert.equal(t.enabledByController['Win32-Front'], true);
  assert.equal(t.optionValues.ProtocolSpaceMode.caseName, 'TargetInventory');
  // CARRIER 的權重是 100、經驗道具值 10000，所以要除以 100
  assert.deepEqual(t.optionValues.SupplyPlanLimits.values, { SupplyPlanLimit_GOLD: '5000', SupplyPlanLimit_RECORD: '1234567', SupplyPlanLimit_CARRIER: '500', SupplyPlanLimit_SKILL: '3000000000' });
  assert.equal((await f.preview('EFMI', { materials: [mat('gold', 1)] })).status, 'changed');

  const u = await f.undo('EFMI');
  assert.equal(u.canUndo, false);
  assert.equal(u.status, 'off');
  assert.deepEqual(me.read().map((t2) => t2.taskName), ['DailyRewards', 'AutoEssence']);
});

test('終末地：多個任務挑勾選中的目標庫存那個；其他值保留；改過就不復原；沒東西可刷拒絕', async () => {
  const task = (id, enabled, mode) => ({ id, taskName: 'ProtocolSpace', enabled, optionValues: { ProtocolSpaceMode: { type: 'select', caseName: mode }, Keep: { type: 'switch', value: true } } });
  const me = maaend([task('1', true, 'Normal'), task('2', false, 'TargetInventory'), task('3', true, 'TargetInventory')]);
  const running = { on: true };
  const f = setup({ EFMI: access({ found: me.root, id: 'a', instance: '甲' }, running) });
  await assert.rejects(f.apply('EFMI', EF), /工具開著/);
  running.on = false;
  await assert.rejects(f.apply('EFMI', { materials: [mat('mystery', 1)] }), /沒有需要刷的材料/);
  await f.apply('EFMI', EF);
  const tasks = me.read();
  assert.equal(tasks[2].optionValues.SupplyPlanLimits.values.SupplyPlanLimit_GOLD, '5000');
  assert.equal(tasks[2].optionValues.Keep.value, true);
  assert.equal(tasks[0].optionValues.SupplyPlanLimits, undefined);
  const cfg = JSON.parse(fs.readFileSync(me.file, 'utf8'));
  cfg.instances[0].tasks[2].optionValues.Keep.value = false;
  fs.writeFileSync(me.file, JSON.stringify(cfg));
  await assert.rejects(f.undo('EFMI'), /後來又改過了/);
});

test('工具沒安裝：預覽不丟錯，套用說明原因', async () => {
  const f = setup({ EFMI: access({ found: '' }), SRMI: access({ found: '' }), ZZMI: access({ found: '', idx: null }) });
  for (const g of ['EFMI', 'SRMI', 'ZZMI']) {
    const p = await f.preview(g, {});
    assert.equal(p.ok, false);
    assert.match(p.reason, /找不到/);
    await assert.rejects(f.apply(g, {}), /找不到/);
  }
  assert.equal((await f.preview('GIMI', {})).ok, false);
});

// ---------- 星鐵 ----------
const NAMES = {
  '拟造花萼（金）': { 无: '跳过', 回忆之蕾: '角色经验' },
  '拟造花萼（赤）': { 无: '跳过', 收容舱段: '毁灭之蕾', 铆钉镇: '智识之蕾' },
  凝滞虚影: { 无: '跳过', 锋芒之形: '姬子·启行 / 某人', 炎华之形: '另一人' },
  历战余响: { 无: '跳过', 毁灭的开端: '末日兽', 寒潮的落幕: '可可利亚' },
};
function m7a(doc) {
  const root = tmp('m7a');
  put(root, 'assets/config/instance_names.json', NAMES);
  const file = put(root, 'userdata/config.yaml', `# 註解\n${yaml.dump(doc)}`);
  return { root, file };
}
const SR = {
  materials: [mat('110111', 5, 2.5), mat('110112', 3, 1.2), mat('110131', 1, 2000), mat('110401', 4, 3.1), mat('110499', 1, 1), mat('110501', 3), mat('110502', 3), mat('110121', 1, 1), mat('110201', 1, 0), mat('110113', 2), mat('2', 100), mat('110211', 0, 9)],
  exp: [{ pool: 'hsrChar', need: 10, shortExp: 10 }],
  entries: [{ kind: 'character', id: 1, name: '姬子・啟行' }, { kind: 'character', id: 2, name: '某人' }, { kind: 'character', id: 3, name: '沒有的人' }],
};
const doc0 = () => ({ power_enable: false, echo_of_war_enable: false, instance_names: { 历战余响: '寒潮的落幕', 凝滞虚影: '炎华之形' }, power_plan: [['凝滞虚影', '炎华之形', 7]] });

test('星鐵：材料對副本、次數進位夾住、自己的計畫排後面、重套只換自己的、倒數後仍可比對與復原', async () => {
  const tool = m7a(doc0());
  const running = { on: false };
  const f = setup({ SRMI: access({ found: tool.root }, running) });
  const p = await f.preview('SRMI', SR);
  assert.equal(p.ok, true, p.reason);
  assert.equal(p.status, 'off');
  assert.equal(p.kept, 1);
  assert.deepEqual(p.rows.map((r) => [r.key, r.times]), [['拟造花萼（赤）|收容舱段', 4], ['拟造花萼（赤）|铆钉镇', 999], ['凝滞虚影|锋芒之形', 4], ['历战余响|毁灭的开端', null]]);
  assert.deepEqual(p.manual.map((m) => [m.id, m.why]), [
    ['110499', '找不到對應的副本'], ['110502', '一次只能指定一個歷戰餘響'], ['110121', '找不到對應的副本'], ['110201', '找不到對應的副本'], ['110113', '沒有掉落估算，可以在「天數」自訂'], ['2', '找不到對應的副本'], ['hsrChar', '沒有掉落估算，可以在「天數」自訂']]);

  let s = await f.apply('SRMI', SR);
  assert.equal(s.status, 'same');
  let doc = readYaml(tool.file);
  assert.equal(doc.power_enable, true);
  assert.equal(doc.echo_of_war_enable, true);
  assert.equal(doc.instance_names.历战余响, '毁灭的开端');
  assert.equal(doc.instance_names.凝滞虚影, '炎华之形');
  assert.deepEqual(doc.power_plan, [['拟造花萼（赤）', '收容舱段', 4], ['拟造花萼（赤）', '铆钉镇', 999], ['凝滞虚影', '锋芒之形', 4], ['凝滞虚影', '炎华之形', 7]]);
  assert.ok(fs.readFileSync(tool.file, 'utf8').startsWith('# 註解'));

  // 重套：上次寫的換掉，不會重複
  const less = { materials: [mat('110111', 5, 2)] };
  assert.equal((await f.preview('SRMI', less)).status, 'changed');
  await f.apply('SRMI', less);
  assert.deepEqual(readYaml(tool.file).power_plan, [['拟造花萼（赤）', '收容舱段', 2], ['凝滞虚影', '炎华之形', 7]]);

  // 三月七刷了之後次數變少：仍算同一份，也能復原
  doc = readYaml(tool.file);
  doc.power_plan[0][2] = 1;
  fs.writeFileSync(tool.file, yaml.dump(doc));
  s = await f.preview('SRMI', less);
  assert.equal(s.status, 'same');
  // 目標拉高、要刷的變多：要提醒更新；全部刷完被三月七刪掉：說刷完了
  assert.equal((await f.preview('SRMI', { materials: [mat('110111', 9, 5)] })).status, 'changed');
  const row = doc.power_plan.shift();
  fs.writeFileSync(tool.file, yaml.dump(doc));
  assert.equal((await f.preview('SRMI', less)).status, 'done');
  doc.power_plan.unshift(row);
  fs.writeFileSync(tool.file, yaml.dump(doc));
  running.on = true;
  await assert.rejects(f.undo('SRMI'), /工具開著/);
  running.on = false;
  await f.undo('SRMI');
  assert.deepEqual(readYaml(tool.file).power_plan.map((r) => r[1]), ['收容舱段', '铆钉镇', '锋芒之形', '炎华之形']);
  assert.deepEqual(f.settings.farmLink.SRMI.rows, ['拟造花萼（赤）|收容舱段', '拟造花萼（赤）|铆钉镇', '凝滞虚影|锋芒之形']);
});

test('星鐵：復原只拿掉帶過去的，使用者後來改的自己那些照留；沒有需要的拒絕', async () => {
  const tool = m7a(doc0());
  const f = setup({ SRMI: access({ found: tool.root }) });
  await assert.rejects(f.apply('SRMI', { materials: [mat('110111', 0, 1)] }), /沒有需要刷的材料/);
  await f.apply('SRMI', SR);
  const doc = readYaml(tool.file);
  doc.power_plan.shift(); // 刷完一項
  doc.power_plan.at(-1)[2] = 99; // 自己的改成 99 次
  fs.writeFileSync(tool.file, yaml.dump(doc));
  await f.undo('SRMI');
  const back = readYaml(tool.file);
  assert.deepEqual(back.power_plan, [['凝滞虚影', '炎华之形', 99]]);
  assert.deepEqual([back.power_enable, back.echo_of_war_enable, back.instance_names.历战余响], [false, false, '寒潮的落幕']);
});

test('星鐵：使用者自己排了同一個副本，不會被當成我們的刪掉', async () => {
  const mine = ['拟造花萼（赤）', '收容舱段', 50];
  const tool = m7a({ ...doc0(), power_plan: [mine] });
  const f = setup({ SRMI: access({ found: tool.root }) });
  const two = { materials: [mat('110111', 5, 2), mat('110131', 5, 1)] };
  await f.apply('SRMI', two);
  const write = (rows) => fs.writeFileSync(tool.file, yaml.dump({ ...readYaml(tool.file), power_plan: rows }));
  assert.equal((await f.preview('SRMI', two)).kept, 1);
  // 我們的收容艙段刷完被刪掉：剩下的是使用者的
  write([['拟造花萼（赤）', '铆钉镇', 1], mine]);
  let p = await f.preview('SRMI', two);
  assert.deepEqual([p.status, p.kept], ['same', 1]);
  // 使用者把自己的移到最上面：我們的還在，不能說刷完了
  write([mine, ['拟造花萼（赤）', '铆钉镇', 1]]);
  assert.equal((await f.preview('SRMI', two)).status, 'same');
  // 同步後收容艙段不缺了：照樣是同一份；工具還在刷已經不缺的才算改過
  assert.equal((await f.preview('SRMI', { materials: [mat('110131', 5, 1)] })).status, 'same');
  assert.equal((await f.preview('SRMI', { materials: [mat('110111', 5, 2)] })).status, 'changed');
  await f.apply('SRMI', two);
  assert.deepEqual(readYaml(tool.file).power_plan, [['拟造花萼（赤）', '收容舱段', 2], ['拟造花萼（赤）', '铆钉镇', 1], mine]);
  // 都刷完後，使用者自己又排了同一個副本
  write([['拟造花萼（赤）', '铆钉镇', 30], mine]);
  p = await f.preview('SRMI', two);
  assert.deepEqual([p.status, p.kept], ['done', 2]);
});

test('星鐵：原本沒有的欄位，復原後註解還在', async () => {
  const tool = m7a({ power_plan: [], instance_names: { 历战余响: '无' } });
  fs.appendFileSync(tool.file, 'other: 1 # 尾巴的註解\n');
  const f = setup({ SRMI: access({ found: tool.root }) });
  await f.apply('SRMI', { materials: [mat('110111', 5, 2), mat('110501', 3)] });
  await f.undo('SRMI');
  const text = fs.readFileSync(tool.file, 'utf8');
  assert.match(text, /^# 註解/);
  assert.match(text, /# 尾巴的註解/);
  const d = readYaml(tool.file);
  assert.deepEqual([d.power_plan, d.echo_of_war_enable, d.instance_names.历战余响], [[], false, '无']);
});

test('自訂的「一次」不是一場時用體力換算', () => {
  const sr = link.planSrmi(link.cleanPayload({ materials: [{ ...mat('110111', 5, 3), cost: 20 }] }), { names: NAMES, pools: POOLS.SRMI });
  assert.equal(sr.rows[0].times, 6); // 一次 20 開拓力 = 花萼 2 次
  const compendium = [{ category: '实战模拟室', types: [{ name: '代理人技能', missions: ['刚性测试'], drops: {} }] }];
  const zz = link.planZzmi(link.cleanPayload({ materials: [{ ...mat('100110', 90, 3), cost: 100 }] }), { compendium, pools: POOLS.ZZMI });
  assert.deepEqual([zz.rows[0].times, zz.rows[0].plan.card_num], [3, '5']);
});

test('星鐵：使用者自訂了經驗的掉落就排進體力計畫', () => {
  const r = link.planSrmi(link.cleanPayload({ exp: [{ pool: 'hsrChar', need: 9, shortExp: 9, runs: 2.1 }] }), { names: NAMES, pools: POOLS.SRMI });
  assert.deepEqual(r.rows.map((x) => [x.key, x.times, x.materials[0].name]), [['拟造花萼（金）|回忆之蕾', 3, '角色經驗']]);
  assert.deepEqual(r.manual, []);
});

test('套用的範圍記得住；沒裝工具有標記', async () => {
  const tool = m7a(doc0());
  const f = setup({ SRMI: access({ found: tool.root }) });
  assert.equal((await f.preview('SRMI', SR)).scope, '');
  await f.apply('SRMI', { ...SR, scope: 'k1' });
  const again = setup({ SRMI: access({ found: tool.root }) }, f.settings); // 重開程式
  const p = await again.preview('SRMI', SR);
  assert.deepEqual([p.scope, p.status, p.canUndo, p.missing], ['k1', 'same', false, false]);
  assert.equal((await setup({ SRMI: access({ found: '' }) }).preview('SRMI', {})).missing, true);
});

// ---------- 絕區零 ----------
function onedragon() {
  const root = tmp('od');
  const boss = (names) => names.map((n) => ({ mission_type_name: n }));
  put(root, 'assets/game_data/compendium_data.yml', yaml.dump([{ tab_name: '训练', category_list: [
    { category_name: '实战模拟室', mission_type_list: [{ mission_type_name: '代理人技能', mission_list: [{ mission_name: '刚性测试' }, { mission_name: '升温测试' }] }] },
    { category_name: '专业挑战室', mission_type_list: boss(['恶名·杜拉罕', '提丰·重击者型']) },
    { category_name: '恶名狩猎', mission_type_list: boss(['冥宁芙·双子']) },
  ] }]));
  put(root, 'config/01/one_dragon/_group.yml', yaml.dump({ app_list: [{ app_id: 'email', enabled: true }, { app_id: 'charge_plan', enabled: false }] }));
  const mine = { category_name: '恶名狩猎', mission_type_name: '冥宁芙·双子', mission_name: null, plan_times: 2, run_times: 1, plan_id: 'me', extra: 'keep' };
  const user = { category_name: '实战模拟室', mission_type_name: '代理人技能', mission_name: '升温测试', plan_times: 9, run_times: 0, plan_id: 'u' };
  const charge = put(root, 'config/01/one_dragon/charge_plan.yml', yaml.dump({ loop: false, plan_list: [user] }));
  const hunt = put(root, 'config/01/one_dragon/notorious_hunt.yml', yaml.dump({ plan_list: [mine] }));
  return { root, charge, hunt };
}
const ZZ = {
  materials: [mat('100110', 3, 1.5), mat('100120', 3, 2), mat('100111', 9, 22.5), mat('110501', 3, 1.2), mat('110505', 5), mat('110003', 9), mat('110502', 1, 1), mat('10', 5)],
  exp: [{ pool: 'zzzChar', need: 5, shortExp: 5 }],
};

test('絕區零：卡片數與場數、首領對照與估算、寫入兩個任務、打開開關、保留自己的計畫、復原', async () => {
  const od = onedragon();
  const running = { on: false };
  const f = setup({ ZZMI: access({ found: od.root, idx: 1 }, running) });
  const before = [od.charge, od.hunt, odTasks.groupFile(od.root, 1)].map(readYaml);
  const p = await f.preview('ZZMI', ZZ);
  assert.equal(p.ok, true, p.reason);
  assert.deepEqual(p.rows.map((r) => [r.key, r.times]), [['实战模拟室|代理人技能|刚性测试', 1], ['实战模拟室|代理人技能|升温测试', 5], ['专业挑战室|恶名·杜拉罕|', 2], ['专业挑战室|提丰·重击者型|', 3], ['恶名狩猎|冥宁芙·双子|', 3]]);
  assert.deepEqual(p.manual.map((m) => m.id), ['110502', '10', 'zzzChar']);
  assert.equal(p.kept, 2);
  assert.equal(p.status, 'off');

  running.on = true;
  await assert.rejects(f.apply('ZZMI', ZZ), /工具開著/);
  running.on = false;
  const s = await f.apply('ZZMI', ZZ);
  assert.equal(s.status, 'same');
  const charge = readYaml(od.charge);
  assert.equal(charge.loop, false);
  assert.deepEqual(charge.plan_list.map((x) => [x.mission_name || x.mission_type_name, x.plan_times, x.card_num, x.run_times]), [
    ['刚性测试', 1, '4', 0], ['升温测试', 5, '5', 0], ['恶名·杜拉罕', 2, '默认数量', 0], ['提丰·重击者型', 3, '默认数量', 0], ['升温测试', 9, undefined, 0]]);
  assert.equal(readYaml(od.hunt).plan_list[1].extra, 'keep');
  assert.ok(odTasks.readTasks(od.root, 1).tasks.find((t) => t.id === 'charge_plan').enabled);
  assert.ok(odTasks.readTasks(od.root, 1).tasks.find((t) => t.id === 'notorious_hunt').enabled);
  assert.equal(f.settings.farmLink.ZZMI.byInstance[1].charge_plan.length, 4);

  // 重套只換自己的
  await f.apply('ZZMI', { materials: [mat('100110', 1, 1)] });
  assert.deepEqual(odApps.readPlanList(od.root, 1, 'charge_plan').map((x) => x.mission_name), ['刚性测试', '升温测试']);
  assert.deepEqual(odApps.readPlanList(od.root, 1, 'notorious_hunt').map((x) => x.plan_id), ['me']);

  // 一條龍跑過（run_times 增加）仍能復原到上一次套用
  const doc = readYaml(od.charge);
  doc.plan_list[0].run_times = 1;
  fs.writeFileSync(od.charge, yaml.dump(doc));
  await f.undo('ZZMI');
  assert.equal(odApps.readPlanList(od.root, 1, 'charge_plan').length, 5);
  assert.equal(odApps.readPlanList(od.root, 1, 'notorious_hunt').length, 2);
  await assert.rejects(f.undo('ZZMI'), /沒有可以復原/);
  assert.equal(before.length, 3);
});

test('絕區零：第一次套用的復原回到原樣；改過就拒絕', async () => {
  const od = onedragon();
  const f = setup({ ZZMI: access({ found: od.root, idx: 1 }) });
  const files = [od.charge, od.hunt, odTasks.groupFile(od.root, 1)];
  const before = files.map(readYaml);
  await f.apply('ZZMI', ZZ);
  await f.undo('ZZMI');
  assert.deepEqual(files.map(readYaml), before);
  assert.deepEqual(f.settings.farmLink, {});
  await f.apply('ZZMI', ZZ);
  // 使用者後來改自己的計畫、一條龍也刷過：復原只拿掉我們的
  const doc = readYaml(od.charge);
  Object.assign(doc.plan_list.find((x) => x.plan_id === 'u'), { plan_times: 20, run_times: 4 });
  fs.writeFileSync(od.charge, yaml.dump(doc));
  await f.undo('ZZMI');
  assert.deepEqual(readYaml(od.charge).plan_list.map((x) => [x.plan_id, x.plan_times, x.run_times]), [['u', 20, 4]]);
});

test('絕區零：刷完、部分刷完、被刪掉的狀態；兩個帳號各記各的', async () => {
  const od = onedragon();
  put(od.root, 'config/02/one_dragon/_group.yml', yaml.dump({ app_list: [{ app_id: 'charge_plan', enabled: true }] }));
  const where = { found: od.root, idx: 1 };
  const f = setup({ ZZMI: access(where) });
  const two = { materials: [mat('100110', 3, 1), mat('110501', 3, 1)] };
  await f.apply('ZZMI', two);
  const edit = (fn) => { const d = readYaml(od.charge); fn(d.plan_list); fs.writeFileSync(od.charge, yaml.dump(d)); };
  edit((l) => { l[0].run_times = 1; });
  assert.equal((await f.preview('ZZMI', two)).status, 'same');
  assert.equal((await f.preview('ZZMI', { materials: [mat('110501', 3, 1)] })).status, 'same'); // 刷完的那種同步後不缺了
  edit((l) => { l[1].run_times = 1; });
  assert.equal((await f.preview('ZZMI', two)).status, 'done');
  where.idx = 2;
  assert.equal((await f.preview('ZZMI', two)).status, 'off');
  await f.apply('ZZMI', two);
  where.idx = 1;
  await f.apply('ZZMI', two);
  assert.deepEqual(odApps.readPlanList(od.root, 1, 'charge_plan').map((x) => x.mission_name || x.mission_type_name), ['刚性测试', '恶名·杜拉罕', '升温测试']);
  edit((l) => { l.shift(); });
  assert.equal((await f.preview('ZZMI', two)).status, 'changed');
});
