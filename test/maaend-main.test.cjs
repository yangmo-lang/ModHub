// maaend-main.cjs 的 IPC 層：啟動、取消 UAC、MaaEnd 開著時不改它的設定、繞過檢查。程序清單與啟動都是假的
const { state, fakeApp, flush } = require('./support/fake-proc.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const meMain = require('../electron/maaend-main.cjs');
const me = require('../electron/maaend.cjs');
const queue = require('../electron/daily-queue.cjs');
const ocrfix = require('../electron/maaend-ocrfix.cjs');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `modhub-memain-${name}-`));
const LOCKED = /MaaEnd 正在執行/;
const NODES = '{\n    "EmptyNode": {},\n    "__SceneImageCheckMod": {\n        "next": [\n            "__SceneImageCheckModSuccess",\n            "__SceneImageCheckModFailedFinish"\n        ]\n    }\n}\n';

function fixture() {
  const root = tmp('root');
  const w = (rel, text) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  w('MaaEnd.exe', '');
  w('interface.json', JSON.stringify({ task: [], import: ['tasks/A.json'] }));
  w('tasks/A.json', JSON.stringify({
    task: [{ name: 'Credit', label: '信用', option: ['Keep'] }, { name: 'Visit', label: '拜訪', option: [] }],
    option: {
      LaunchGamePCRegion: { type: 'select', cases: [{ name: 'CN' }, { name: 'Global' }, { name: 'Epic' }] },
      Keep: { type: 'switch', cases: [{ name: 'Yes' }, { name: 'No' }], default_case: 'No' },
    },
  }));
  w('config/mxu-MaaEnd.json', JSON.stringify({
    settings: { secret: 'keep-me' },
    instances: [{ id: 'i1', name: '日常', controllerName: 'Win32', tasks: [{ id: 't1', taskName: 'Credit', enabled: false, optionValues: {}, extra: 'x' }] }],
  }));
  w('resource/pipeline/nodes.json', NODES);
  const read = (rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
  const config = () => JSON.parse(read('config/mxu-MaaEnd.json'));
  return { root, w, read, config };
}

function setup(t, { settings = {}, ctx = {} } = {}) {
  state.running = [];
  state.spawned = [];
  queue._reset();
  const fx = fixture();
  const app = fakeApp({ meRoot: fx.root, meLaunchVia: 'none', effGameDir: 'D:\\Epic Games\\Endfield', ...settings }, { modsDir: () => '', ...ctx });
  const api = meMain.register(app.ipcMain, app.ctx);
  t.after(() => api.stop());
  return { ...app, ...fx, api };
}

test('找不到 MaaEnd：各操作都說明，狀態標示資料夾不見了', async (t) => {
  const h = setup(t, { settings: { meRoot: path.join(os.tmpdir(), 'modhub-nope') } });
  const st = await h.call('me:status');
  assert.equal(st.found, '');
  assert.equal(st.configuredButMissing, true);
  assert.equal(st.bypassState, 'missing');
  await assert.rejects(h.call('me:run'), /找不到 MaaEnd/);
  assert.equal(h.events.at(-1)[0], 'me:error');
  assert.equal(h.notices.length, 1);
  for (const ch of ['me:tasks', 'me:setTasks', 'me:openConfigDir']) await assert.rejects(h.call(ch, 'i1', []), /找不到 MaaEnd/, ch);
  assert.equal(h.api.taskEntry(), null);
});

test('狀態：帶出實例、伺服器推測與繞過狀態', async (t) => {
  const h = setup(t);
  const st = await h.call('me:status');
  assert.equal(st.instance, '日常');
  assert.equal(st.launch.region, 'Epic');
  assert.equal(st.bypassState, 'original');
  assert.deepEqual(h.api.taskEntry().args, ['--autostart', '-i', '日常', '-q']);
});

test('執行：交給 startElevated 並記下時間；MaaEnd 開著時拒絕', async (t) => {
  const h = setup(t);
  state.running = ['MaaEnd.exe'];
  await assert.rejects(h.api.run('manual'), /MaaEnd 已經開著/);
  assert.equal(h.elevated.length, 0);
  state.running = [];
  const before = h.read('config/mxu-MaaEnd.json');
  await h.api.run('manual');
  assert.deepEqual(h.elevated.map((e) => [e.name, e.exe, e.dir]), [['MaaEnd', path.join(h.root, 'MaaEnd.exe'), h.root]]);
  assert.ok(h.settings().meLastRunAt > 0);
  assert.equal(h.events.at(-1)[0], 'me:started');
  assert.equal(h.read('config/mxu-MaaEnd.json'), before, '不是交給 MaaEnd 開遊戲時不改它的設定');
  assert.equal(h.read('resource/pipeline/nodes.json'), NODES, '沒開繞過就不改資源檔');
});

test('UAC 按「否」：上次執行時間改回原值', async (t) => {
  const h = setup(t, { settings: { meLastRunAt: 99 }, ctx: { startElevated: async () => { throw new Error('按了「否」'); } } });
  await assert.rejects(h.api.run('manual'), /按了「否」/);
  assert.equal(h.settings().meLastRunAt, 99);
  assert.equal(h.settings().meLastRunDate, undefined);
  assert.deepEqual(h.events.at(-1), ['me:stage', null]);
  assert.equal(h.api.chain.preparing(), false);
});

test('交給 MaaEnd 開遊戲：只加上啟動前置任務與伺服器，其他設定原樣', async (t) => {
  const h = setup(t, { settings: { meLaunchVia: 'maaend' } });
  const original = h.config();
  await h.api.run('manual');
  const next = h.config();
  assert.deepEqual(next.settings, original.settings);
  const [pre, ...rest] = next.instances[0].tasks;
  assert.equal(pre.taskName, '__MXU_PRETASK__LaunchGamePC');
  assert.equal(pre.enabled, true);
  assert.equal(pre.optionValues.LaunchGamePCRegion.caseName, 'Epic');
  assert.deepEqual(rest, original.instances[0].tasks);
});

test('任務清單：MaaEnd 開著時四種修改都拒絕，檔案不動', async (t) => {
  const h = setup(t);
  state.running = ['MaaEnd.exe'];
  const before = h.read('config/mxu-MaaEnd.json');
  await assert.rejects(h.call('me:setTasks', 'i1', []), LOCKED);
  await assert.rejects(h.call('me:setOption', 'i1', 't1', 'Keep', { type: 'switch', value: true }), LOCKED);
  await assert.rejects(h.call('me:addTask', 'i1', 'Visit'), LOCKED);
  await assert.rejects(h.call('me:removeTask', 'i1', 't1'), LOCKED);
  assert.equal(h.read('config/mxu-MaaEnd.json'), before);
  assert.equal(await h.call('me:running'), true);
  assert.ok((await h.call('me:tasks', 'i1')).tasks.length, '開著時清單照樣看得到');
});

test('任務清單：關著時修改，其他欄位保留並留下第一次的備份', async (t) => {
  const h = setup(t);
  const original = h.read('config/mxu-MaaEnd.json');
  await h.call('me:setTasks', 'i1', [{ id: 't1', enabled: true }]);
  await h.call('me:setOption', 'i1', 't1', 'Keep', { type: 'switch', value: true });
  const added = await h.call('me:addTask', 'i1', 'Visit');
  assert.equal(added.running, false);
  const cfg = h.config();
  assert.equal(cfg.settings.secret, 'keep-me');
  assert.equal(cfg.instances[0].tasks[0].extra, 'x');
  assert.equal(cfg.instances[0].tasks[0].optionValues.Keep.value, true);
  await h.call('me:removeTask', 'i1', cfg.instances[0].tasks[1].id);
  assert.deepEqual(h.config().instances[0].tasks.map((x) => x.id), ['t1']);
  assert.equal(h.read('config/mxu-MaaEnd.json.modhub-bak'), original);
});

test('繞過 UID MOD 檢查：開關會套用與還原，執行前重新套用', async (t) => {
  const h = setup(t);
  assert.equal((await h.call('me:setBypassModCheck', true)).bypassState, 'bypassed');
  assert.equal(h.settings().meBypassModCheck, true);
  h.w('resource/pipeline/nodes.json', NODES); // MaaEnd 更新資源蓋掉
  await h.api.run('manual');
  assert.match(h.read('resource/pipeline/nodes.json'), /"EmptyNode"\n/);
  assert.equal((await h.call('me:setBypassModCheck', false)).bypassState, 'original');
  assert.equal(h.read('resource/pipeline/nodes.json'), NODES);
});

test('繁體中文外掛：預設就裝，執行前自動補；移除後還原而且不再補，再按安裝才補', async (t) => {
  const h = setup(t);
  const src = '{\n    "InClues": {\n        "expected": [\n            "收集线索"\n        ]\n    }\n}\n';
  h.w('resource/pipeline/nodes.json', src);
  assert.deepEqual((await h.call('me:status')).zhtw, { enabled: true, installed: false });
  await h.api.run('manual');
  assert.match(h.read('resource/pipeline/nodes.json'), /收集\(\?:/);
  assert.deepEqual((await h.call('me:status')).zhtw, { enabled: true, installed: true });
  assert.deepEqual((await h.call('me:setZhtw', false)).zhtw, { enabled: false, installed: false });
  assert.equal(h.read('resource/pipeline/nodes.json'), src);
  await h.api.run('manual');
  assert.equal(h.read('resource/pipeline/nodes.json'), src, '移除後執行也不補');
  assert.equal((await h.call('me:setZhtw', true)).zhtw.installed, true);
});

test('繁體中文外掛：檔案正在使用、沒改完時說明，設定不會變成已移除', async (t) => {
  const h = setup(t);
  t.mock.method(console, 'warn', () => {});
  h.w('tasks/A.json', '{\n  "InClues": {\n    "expected": [\n      "收集线索"\n    ]\n  }\n}\n');
  await h.call('me:setZhtw', true);
  const real = fs.renameSync;
  const lock = t.mock.method(fs, 'renameSync', (a, b) => { if (/A\.json$/.test(String(b))) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(a, b); });
  await assert.rejects(h.call('me:setZhtw', false), /沒有改完/);
  assert.notEqual(h.settings().meZhtw, false);
  lock.mock.restore();
  assert.equal((await h.call('me:setZhtw', false)).zhtw.enabled, false);
  assert.doesNotMatch(h.read('tasks/A.json'), /\(\?:/);
});

test('MaaEnd 的檢查格式變了：關得掉，開不了時設定不會變成已開', async (t) => {
  const h = setup(t);
  await h.call('me:setBypassModCheck', true);
  const changed = '{\n    "__SceneImageCheckMod": {\n        "next": [ "__SceneImageCheckModSuccess", "Other" ]\n    }\n}\n';
  h.w('resource/pipeline/nodes.json', changed);
  const st = await h.call('me:setBypassModCheck', false);
  assert.deepEqual([st.bypassState, h.settings().meBypassModCheck], ['unknown', false]);
  await assert.rejects(async () => h.call('me:setBypassModCheck', true), /格式和預期不同/);
  assert.equal(h.settings().meBypassModCheck, false);
  assert.equal(h.read('resource/pipeline/nodes.json'), changed);
});

test('開啟設定資料夾：有設定檔就選取它，沒有就開資料夾', async (t) => {
  const h = setup(t);
  await h.call('me:openConfigDir');
  fs.rmSync(me.configFile(h.root));
  await h.call('me:openConfigDir');
  assert.deepEqual(h.shellCalls, [['show', me.configFile(h.root)], ['open', h.root]]);
  await assert.rejects(h.api.run('manual'), /還沒有 MaaEnd 設定/);
});

test('下載壓縮檔：取消就不下載', async (t) => {
  const h = setup(t, { ctx: { downloadsDir: () => os.tmpdir() } });
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return new Response(JSON.stringify({ tag_name: 'v3', assets: [{ name: `MaaEnd-win-${arch}-v3.zip`, size: 1, browser_download_url: 'https://example.invalid/m.zip' }] }), { status: 200 });
  });
  assert.deepEqual(await h.call('me:downloadPackage'), { cancelled: true });
  assert.equal(calls, 1);
});

test('監看：程序不見兩次就回報「中途結束」', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 11, 20, 12).getTime() });
  const h = setup(t);
  await h.api.run('manual');
  h.w('history/i1.json', JSON.stringify([{ startedAt: new Date().toISOString(), tasks: [{ maaTaskId: 1, name: '信用' }], logs: [] }]));
  const step = async () => { t.mock.timers.tick(30000); await flush(); };
  state.running = ['MaaEnd.exe'];
  await step();
  assert.equal((await h.call('me:status')).lastResult.watching, true);
  state.running = [];
  await step();
  await step();
  const result = h.events.find((e) => e[0] === 'daily:result')[1];
  assert.equal(result.reason, 'exited');
  assert.equal(h.settings().meReportedAt, h.settings().meLastRunAt);
  assert.equal(h.notices.at(-1).gameId, 'EFMI');
});

test('清單裡的「電腦操作」任務：啟用中而且會關機的才回報；沒存選項就是預設的關機', (t) => {
  const h = setup(t);
  const after = (tasks) => {
    h.w('config/mxu-MaaEnd.json', JSON.stringify({ instances: [{ id: 'i1', name: '日常', controllerName: 'Win32', tasks }] }));
    return h.api.chain.powerAfter();
  };
  const power = (caseName, over) => ({ id: 'p', taskName: '__MXU_POWER__', enabled: true, optionValues: caseName ? { __MXU_POWER_OPTION__: { type: 'select', caseName } } : {}, ...over });
  assert.equal(after([]), '');
  for (const a of ['shutdown', 'restart', 'sleep', 'hibernate']) assert.equal(after([power(a)]), a);
  for (const a of ['screenoff', 'mute', 'unmute']) assert.equal(after([power(a)]), '', a);
  assert.equal(after([power('')]), 'shutdown');
  assert.equal(after([power('mute'), power('sleep'), power('shutdown')]), 'shutdown', '好幾個時看最嚴重的');
  assert.equal(after([power('shutdown', { enabled: false })]), '');
  assert.equal(after([power('shutdown', { enabledByController: { Win32: false } })]), '');
  assert.equal(after([power('shutdown', { enabled: false, enabledByController: { Win32: true } })]), 'shutdown');
});

// ---- MaaEnd 有更新時 ----
const ZIP = 'cache/MaaEnd-win-x86_64-v3.7.0.zip';
const NODE_CN = '{\n    "A": {\n        "expected": [\n            "行动手册",\n            "行動手冊",\n            "x"\n        ]\n    }\n}\n';
function updateSetup(t, { settings = {}, ctx = {} } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 11, 26, 5).getTime() });
  const ended = [];
  const h = setup(t, { settings, ctx: { onRunEnd: (r) => ended.push(r), retryDeps: { sleep: async (ms) => { t.mock.timers.setTime(Date.now() + ms); }, state: () => null }, ...ctx } });
  const iface = (v) => { h.w('interface.json', JSON.stringify({ version: `v${v}`, task: [{ name: 'Visit', label: '拜訪好友' }, { name: 'Space', label: '⚔️協議空間' }, { name: 'CloseGamePC', label: '關閉遊戲（PC）' }] })); fs.utimesSync(path.join(h.root, 'interface.json'), Date.now() / 1000, Date.now() / 1000); };
  iface('3.6.0');
  h.w('resource/pipeline/nodes.json', NODE_CN);
  h.w('config/mxu-MaaEnd.json', JSON.stringify({ settings: { secret: 'keep-me' }, instances: [{ id: 'i1', name: '日常', controllerName: 'Win32', tasks: [
    { id: 'a', taskName: 'Visit', enabled: true, enabledByController: { Adb: false }, extra: 1 },
    { id: 'b', taskName: 'Space', enabled: true },
    { id: 'x', taskName: 'Visit', enabled: false },
    { id: 'c', taskName: 'CloseGamePC', enabled: true },
  ] }] }));
  const runs = [];
  const step = async () => { t.mock.timers.tick(30000); await flush(60); };
  /** 這一輪的紀錄：[[名稱, 'success' | 'error']] */
  const finish = async (list, ms = 60000) => {
    const start = Date.now();
    runs.push({ startedAt: new Date(start).toISOString(), endedAt: new Date(start + ms).toISOString(), tasks: [], logs: list.flatMap(([name, type], i) => [
      { taskId: 200000001 + i, type: 'info', message: `任務開始: ${name}`, timestamp: new Date(start + i * 1000).toISOString() },
      { taskId: 200000001 + i, type, message: `任務結束: ${name}`, timestamp: new Date(start + i * 1000 + 500).toISOString() },
    ]) });
    h.w('history/i1.json', JSON.stringify(runs));
    t.mock.timers.setTime(start + ms);
    await step();
  };
  /** MaaEnd 啟動後自己裝更新：檔案全部換新，補丁不見 */
  const selfUpdate = () => { iface('3.7.0'); h.w('resource/pipeline/nodes.json', NODE_CN); t.mock.timers.setTime(Date.now() + 10000); };
  const enabled = () => h.config().instances[0].tasks.map((x) => `${x.id}:${x.enabled}`).join();
  return { ...h, ended, step, finish, selfUpdate, enabled };
}
const FIRST = [['🤝拜訪好友', 'success'], ['⚔️協議空間', 'error'], ['關閉遊戲（PC）', 'success']];

test('手動執行前有還沒裝的更新：先問；可以打開 MaaEnd、照樣執行或取消', async (t) => {
  const h = setup(t);
  h.w('interface.json', JSON.stringify({ version: 'v3.6.0', task: [], import: ['tasks/A.json'] }));
  h.w('cache/MaaEnd-win-x86_64-v3.6.0.zip', 'x');
  assert.equal(me.pendingUpdate(h.root), '', '同一版不算');
  await h.call('me:run');
  assert.deepEqual([h.dialogs.length, h.elevated.length], [0, 1]);
  h.w(ZIP, 'x');
  assert.equal((await h.call('me:status')).pendingUpdate, '3.7.0');
  h.ctx.dialog.answer = 2;
  assert.deepEqual(await h.call('me:run'), { cancelled: true });
  h.ctx.dialog.answer = 0;
  await h.call('me:run');
  assert.deepEqual(h.shellCalls, [['open', path.join(h.root, 'MaaEnd.exe')]]);
  assert.equal(h.elevated.length, 1);
  h.ctx.dialog.answer = 1;
  await h.call('me:run');
  assert.equal(h.elevated.length, 2);
  await h.api.run('schedule');
  assert.equal(h.dialogs.length, 3, '定時沒有人看，不問');
});

test('定時：MaaEnd 剛更新而有項目失敗 → 補丁重新套好，只重跑沒完成的，跑完勾選還原', async (t) => {
  const h = updateSetup(t);
  const before = h.config().instances;
  await h.api.run('schedule');
  assert.match(h.read('resource/pipeline/nodes.json'), /行動手册/);
  h.selfUpdate();
  await h.finish(FIRST);
  assert.equal(h.elevated.length, 2);
  assert.equal(h.ended.length, 0, '重跑完才算結束');
  assert.match(h.read('resource/pipeline/nodes.json'), /行動手册/, '補丁重新套上');
  assert.equal(h.enabled(), 'a:false,b:true,x:false,c:true', '做完的先不勾，關遊戲照留');
  state.running = ['MaaEnd.exe'];
  await h.finish([['⚔️協議空間', 'success'], ['關閉遊戲（PC）', 'success']]);
  assert.deepEqual([h.ended.length, h.ended[0].summary.ok, h.ended[0].summary.fail, h.ended[0].summary.retried], [1, 3, 0, 'MaaEnd 剛更新']);
  assert.equal(h.notices.at(-1).title, '終末地 MaaEnd：自動重跑後完成了');
  await h.step();
  assert.equal(h.enabled(), 'a:false,b:true,x:false,c:true', 'MaaEnd 還開著時不寫它的設定');
  state.running = [];
  await h.step();
  assert.deepEqual(h.config().instances, before);
  assert.equal(h.config().settings.secret, 'keep-me');
  assert.equal(h.settings().mePaused, null);
});

test('定時：每一項都失敗 → 關掉遊戲重開再跑一次；拖很久才失敗的不重跑', async (t) => {
  const bad = [['🤝拜訪好友', 'error'], ['⚔️協議空間', 'error'], ['🎁基建任務', 'error'], ['關閉遊戲（PC）', 'success']];
  for (const slow of [false, true]) {
    await t.test(slow ? '很慢' : '很快', async (tt) => {
      const h = updateSetup(tt);
      await h.api.run('schedule');
      state.running = ['Endfield.exe'];
      state.killed = [];
      if (slow) await h.finish(bad, 90 * 60000); else await h.finish(bad);
      assert.equal(h.elevated.length, slow ? 1 : 2);
      assert.equal(state.killed.length, slow ? 0 : 1);
      if (slow) { assert.equal(h.ended.length, 1); return; }
      await h.finish([['🤝拜訪好友', 'success'], ['⚔️協議空間', 'success'], ['🎁基建任務', 'success'], ['關閉遊戲（PC）', 'success']]);
      assert.deepEqual([h.ended.length, h.ended[0].summary.fail, h.ended[0].summary.retried], [1, 0, '每一項都失敗']);
    });
  }
});

test('重跑途中 ModHub 被關掉：下次開啟時把勾選還原', async (t) => {
  const h = updateSetup(t);
  const before = h.config().instances;
  await h.api.run('schedule');
  h.selfUpdate();
  await h.finish(FIRST);
  h.api.stop();
  assert.ok(h.settings().mePaused.tasks.length);
  const app = fakeApp(h.settings(), { modsDir: () => '' });
  const api = meMain.register(app.ipcMain, app.ctx);
  t.after(() => api.stop());
  await h.step();
  assert.deepEqual(h.config().instances, before);
});

test('不該自動重跑的：手動、沒有更新、跑完不關 MaaEnd、清單對不起來；設定都不動', async (t) => {
  for (const [name, reason, o, update, list, note] of [
    ['手動', 'manual', {}, true, FIRST],
    ['沒有更新', 'schedule', {}, false, FIRST],
    ['不關 MaaEnd', 'schedule', { settings: { meQuit: false } }, true, FIRST],
    ['對不起來', 'schedule', {}, true, [['別的任務', 'success'], ['⚔️協議空間', 'error'], ['關閉遊戲（PC）', 'success']], /對不起來/],
  ]) {
    await t.test(name, async (tt) => {
      const h = updateSetup(tt, o);
      const before = h.read('config/mxu-MaaEnd.json');
      await h.api.run(reason);
      if (update) h.selfUpdate();
      await h.finish(list);
      assert.deepEqual([h.elevated.length, h.ended.length], [1, 1]);
      assert.equal(h.read('config/mxu-MaaEnd.json'), before);
      assert.equal(h.ended[0].summary.cause?.id, update ? 'toolUpdated' : undefined);
      if (note) assert.match(h.ended[0].summary.retryNote, note);
    });
  }
});

test('手動「重跑沒完成的項目」：沒啟動成功就馬上還原；連按兩次結果一路合起來', async (t) => {
  const h = updateSetup(t);
  const before = h.config().instances;
  await assert.rejects(h.call('me:rerun'), /沒有需要重跑/);
  await h.api.run('manual');
  await h.finish(FIRST);
  const start = h.ctx.startElevated;
  h.ctx.startElevated = async () => { throw new Error('按了「否」'); };
  await assert.rejects(h.call('me:rerun'), /按了「否」/);
  assert.deepEqual(h.config().instances, before);
  h.ctx.startElevated = start;
  await h.call('me:rerun');
  await h.finish([['⚔️協議空間', 'error'], ['關閉遊戲（PC）', 'success']]);
  assert.deepEqual(h.api.lastResult().tasks.map((x) => x.status), ['ok', 'fail', 'ok']);
  await h.call('me:rerun');
  assert.equal(h.enabled(), 'a:false,b:true,x:false,c:true');
  await h.finish([['⚔️協議空間', 'success'], ['關閉遊戲（PC）', 'success']]);
  const r = h.api.lastResult();
  assert.deepEqual(r.tasks.map((x) => x.status), ['ok', 'ok', 'ok']);
});

test('MaaEnd 在開跑前裝完更新：ModHub 馬上補回繁中寫法，不用等下一次執行；跑過才會動它', async (t) => {
  const h = updateSetup(t);
  const missing = () => ocrfix.status(h.root).pending;
  t.mock.timers.tick(5000);
  assert.ok(missing() > 0, '還沒用 ModHub 跑過，不改 MaaEnd 的檔案');
  await h.api.run('schedule');
  assert.equal(missing(), 0);
  t.mock.timers.tick(61000);
  h.selfUpdate();
  assert.ok(missing() > 0);
  t.mock.timers.tick(3000);
  assert.equal(missing(), 0);
});

test('手動重跑時有下載好還沒裝的更新：先問，選打開 MaaEnd 就不跑', async (t) => {
  const h = updateSetup(t);
  await h.api.run('manual');
  await h.finish(FIRST);
  h.w('cache/MaaEnd-win-x86_64-v99.0.0.zip', '');
  h.ctx.dialog.answer = 0;
  const n = h.elevated.length;
  assert.deepEqual(await h.call('me:rerun'), { cancelled: true });
  assert.equal(h.elevated.length, n);
  assert.match(h.shellCalls.at(-1)[1], /MaaEnd\.exe$/);
  h.ctx.dialog.answer = 1;
  await h.call('me:rerun');
  assert.equal(h.elevated.length, n + 1);
});

test('上次跑完的視窗還開著：定時會先正常關掉再跑；手動、上次沒跑完、關不掉都照舊拒絕', async (t) => {
  const cp = require('node:child_process');
  const closes = [];
  let stuck = false;
  const deps = { sleep: async (ms) => { t.mock.timers.setTime(Date.now() + ms); }, state: () => null, execFile: (...a) => { closes.push(a[1].join(' ')); if (!stuck) state.running = []; a.at(-1)(); }, runningSet: async () => new Set(state.running.map((x) => x.toLowerCase())) };
  assert.ok(cp);
  const h = updateSetup(t, { ctx: { retryDeps: deps } });
  await h.api.run('schedule');
  await h.finish([['🤝拜訪好友', 'success'], ['⚔️協議空間', 'success'], ['關閉遊戲（PC）', 'success']]);
  state.running = ['MaaEnd.exe'];
  await assert.rejects(h.api.run('manual'), /已經開著/);
  assert.equal(closes.length, 0, '手動不關使用者的視窗');
  stuck = true;
  await assert.rejects(h.api.run('schedule'), /已經開著/);
  stuck = false;
  const n = h.elevated.length;
  await h.api.run('schedule');
  assert.equal(h.elevated.length, n + 1);
  assert.ok(closes.every((x) => x === '/im MaaEnd.exe'), '不加 /F');
  await h.finish([['🤝拜訪好友', 'success']]);
});

test('活躍度不滿：重跑沒完成的項目時一併再領獎勵；一鍵把領獎勵排到理智任務後面', async (t) => {
  const h = updateSetup(t);
  const cfg = h.config();
  h.w('interface.json', JSON.stringify({ version: 'v3.6.0', task: [{ name: 'Reward', label: '🏅日常獎勵領取' }, { name: 'Space', label: '⚔️協議空間' }, { name: 'CloseGamePC', label: '關閉遊戲（PC）' }] }));
  cfg.instances[0].tasks = [{ id: 'r', taskName: 'Reward', enabled: true }, { id: 'b', taskName: 'Space', enabled: true }, { id: 'c', taskName: 'CloseGamePC', enabled: true }];
  h.w('config/mxu-MaaEnd.json', JSON.stringify(cfg));
  await h.api.run('manual');
  await h.finish([['🏅日常獎勵領取', 'success'], ['⚔️協議空間', 'error'], ['關閉遊戲（PC）', 'success']]);
  const file = path.join(h.root, 'history', 'i1.json');
  const runs = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(runs) ? runs : runs.runs;
  list.at(-1).logs.push({ type: 'focus', taskId: 200000001, message: '今日活躍度不滿100，請留意', timestamp: list.at(-1).startedAt });
  fs.writeFileSync(file, JSON.stringify(runs));
  fs.utimesSync(file, Date.now() / 1000 + 60, Date.now() / 1000 + 60);
  assert.equal(h.api.lastResult().reorder, true);
  await h.call('me:rerun');
  assert.equal(h.enabled(), 'r:true,b:true,c:true', '獎勵不取消勾選');
  await h.finish([['🏅日常獎勵領取', 'success'], ['⚔️協議空間', 'success'], ['關閉遊戲（PC）', 'success']]);
  await h.call('me:rewardLast');
  assert.equal(h.enabled(), 'b:true,r:true,c:true');
  await assert.rejects(h.call('me:rewardLast'), /已經排好/);
});

test('看失敗畫面：打開對應的截圖；沒有就說沒有', async (t) => {
  const h = setup(t);
  const at = new Date(2026, 11, 24, 5, 51, 35).getTime();
  h.w('debug/on_error/2026.12.24-05.51.35.620_ProtocolSpaceOpen.png', 'x');
  assert.deepEqual(await h.call('me:failShot', at - 20000, at), { found: true });
  assert.match(h.shellCalls[0][1], /ProtocolSpaceOpen\.png$/);
  assert.deepEqual(await h.call('me:failShot', at + 60000, at + 90000), { found: false });
  assert.equal(h.shellCalls.length, 1);
});

test('判斷要不要重跑時檔案讀不到：仍然回報結束，依序執行不會卡住', async (t) => {
  const h = updateSetup(t);
  await h.api.run('chain');
  h.selfUpdate();
  const f = path.join(h.root, 'resource', 'pipeline', 'nodes.json');
  fs.rmSync(f);
  fs.mkdirSync(f); // 讀取會丟錯，等同被占用
  await h.finish(FIRST);
  await h.step();
  assert.equal(h.ended.length, 1);
  assert.equal(h.api.chain.preparing(), false);
});

test('重跑沒啟動成功、期間使用者自己開了 MaaEnd：等它關掉才還原勾選，不會被它蓋回去', async (t) => {
  const h = updateSetup(t);
  await h.api.run('manual');
  await h.finish(FIRST);
  const before = h.enabled();
  let memory;
  h.ctx.startElevated = async () => { state.running = ['MaaEnd.exe']; memory = h.read('config/mxu-MaaEnd.json'); throw new Error('沒看到遊戲視窗'); };
  await assert.rejects(async () => h.call('me:rerun'), /沒看到遊戲視窗/);
  assert.ok(h.settings().mePaused);
  h.w('config/mxu-MaaEnd.json', memory); // 它關閉時用記憶體裡的設定寫回
  state.running = [];
  await h.step();
  await h.step();
  assert.equal(h.enabled(), before);
  assert.equal(h.settings().mePaused, null);
});

test('covers：現在勾選的每一項都成功才算今天做完', async (t) => {
  const h = updateSetup(t);
  const r = (list) => ({ tasks: list.map(([name, status]) => ({ name, status })) });
  assert.equal(h.api.chain.covers(r([['拜訪好友', 'ok']])), false);
  assert.equal(h.api.chain.covers(r([['拜訪好友', 'ok'], ['協議空間', 'ok'], ['別的', 'ok']])), true);
  assert.equal(h.api.chain.covers(r([['拜訪好友', 'ok'], ['協議空間', 'fail']])), false);
});

// ---- 匯入藍圖 ----
const CODE = 'EFO01abcDEF123456';
function importSetup(t, opts = {}) {
  const admin = [];
  const h = setup(t, { ...opts, ctx: { runAsAdmin: async (exe, args, dir) => { admin.push({ exe, args, dir }); }, ...opts.ctx } });
  h.w('interface.json', JSON.stringify({ task: [], import: ['tasks/A.json', 'tasks/I.json'] }));
  h.w('tasks/I.json', JSON.stringify({ task: [{ name: 'ImportBluePrints', option: ['ImportBluePrints'] }], option: { ImportBluePrints: { type: 'input', inputs: [{ name: 'ImportBluePrintsText' }] } } }));
  state.running = ['Endfield.exe'];
  return { ...h, admin };
}

test('匯入藍圖：遊戲沒開、MaaEnd 開著、碼的伺服器不對都拒絕，設定不動', async (t) => {
  const h = importSetup(t);
  const before = h.read('config/mxu-MaaEnd.json');
  state.running = [];
  await assert.rejects(h.call('me:importBlueprints', CODE), /請先開啟終末地/);
  state.running = ['Endfield.exe', 'MaaEnd.exe'];
  await assert.rejects(h.call('me:importBlueprints', CODE), /MaaEnd 已經開著/);
  state.running = ['Endfield.exe'];
  await assert.rejects(h.call('me:importBlueprints', 'EF013Eo0Oo42ua450579'), /國服的藍圖碼/);
  assert.equal(h.admin.length, 0);
  assert.equal(h.read('config/mxu-MaaEnd.json'), before);
  assert.equal(h.api.chain.preparing(), false);
});

test('匯入藍圖：用系統管理員啟動暫時實例，不算每日；跑完等 MaaEnd 關掉再拿掉', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 11, 20, 12).getTime() });
  const h = importSetup(t, { settings: { meLastRunAt: 99 } });
  assert.deepEqual(await h.call('me:importBlueprints', `看這個 ${CODE}`), { count: 1 });
  assert.deepEqual(h.admin[0].args, ['--autostart', '-i', 'ModHub 匯入藍圖', '-q']);
  assert.equal(h.elevated.length, 0);
  assert.equal(h.settings().meLastRunAt, 99);
  assert.equal(h.settings().meLastRunDate, undefined);
  assert.equal(h.events.some((e) => e[0] === 'me:started'), false);
  assert.equal(h.config().instances.length, 2);
  assert.equal(h.api.chain.preparing(), true);
  assert.equal((await h.call('me:importState')).running, true);
  await assert.rejects(h.api.run('manual'), /正在匯入藍圖/);
  await assert.rejects(h.call('me:rerun'), /正在匯入藍圖/);
  await assert.rejects(h.call('me:importBlueprints', CODE), /正在匯入藍圖/);

  h.w('history/modhubbp.json', JSON.stringify([{ startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), logs: [{ type: 'success', taskId: 1, message: '任務完成: 📐一鍵導入藍圖', timestamp: new Date().toISOString() }] }]));
  t.mock.timers.tick(30000);
  await flush(20);
  assert.deepEqual(h.events.find((e) => e[0] === 'me:import')[1], { state: 'done', count: 1 });
  assert.deepEqual(h.config().instances.map((i) => i.id), ['i1']);
  assert.equal(h.api.chain.preparing(), false);
  assert.deepEqual(h.notices.map((n) => n.title), ['終末地 MaaEnd：藍圖匯入跑完了'], '匯入時不能動滑鼠，跑完要說一聲');
  assert.equal(h.events.some((e) => e[0] === 'daily:result'), false);
});

test('匯入藍圖：UAC 按「否」就拿掉暫時實例', async (t) => {
  const h = importSetup(t, { settings: { meLastRunAt: 99 }, ctx: { runAsAdmin: async () => { throw new Error('按了「否」'); } } });
  await assert.rejects(h.call('me:importBlueprints', CODE), /按了「否」/);
  assert.deepEqual(h.config().instances.map((i) => i.id), ['i1']);
  assert.equal(h.settings().meLastRunAt, 99);
  assert.equal(h.api.chain.preparing(), false);
});

test('上次留下的暫時實例：下次執行每日前清掉', async (t) => {
  const h = importSetup(t);
  require('../electron/maaend-import.cjs').addInstance(h.root, 'i1', [CODE]);
  state.running = [];
  await h.api.run('manual');
  assert.deepEqual(h.config().instances.map((i) => i.id), ['i1']);
});

test('查不到 MaaEnd 是不是開著（電腦很忙）：不寫設定，說明原因', async (t) => {
  const h = setup(t);
  const before = h.read('config/mxu-MaaEnd.json');
  state.fail = true;
  t.after(() => { state.fail = false; });
  await assert.rejects(h.call('me:setTasks', 'i1', [{ id: 't1', enabled: true }]), /查不到 MaaEnd 是不是開著/);
  assert.equal(h.read('config/mxu-MaaEnd.json'), before);
});

test('只重跑沒完成的：「等到指定時間」先取消勾選（時間過了會等到明天），關機照舊；之後勾回來', async (t) => {
  const h = updateSetup(t);
  const cfg = h.config();
  const extra = (id, taskName) => ({ id, taskName, enabled: true, optionValues: {} });
  cfg.instances[0].tasks.unshift(extra('w0', '__MXU_WAITUNTIL__'));
  cfg.instances[0].tasks.push(extra('n0', '__MXU_NOTIFY__'));
  h.w('config/mxu-MaaEnd.json', JSON.stringify(cfg));
  const before = h.enabled();
  await h.call('me:run');
  await h.finish([['等到 05:00', 'success'], ...FIRST]);
  state.running = [];
  await h.step();
  await h.call('me:rerun');
  assert.match(h.enabled(), /w0:false/);
  assert.match(h.enabled(), /n0:true/);
  await h.finish([['⚔️協議空間', 'success'], ['關閉遊戲（PC）', 'success']]);
  state.running = [];
  await h.step();
  assert.equal(h.enabled(), before);
});
