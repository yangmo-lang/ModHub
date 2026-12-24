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
  assert.equal((await h.call('me:tasks', 'i1')).running, true);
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
