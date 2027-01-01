// 手動、定時、匯入藍圖撞在一起：程序清單與時間都是假的
const { state, fakeApp, flush } = require('./support/fake-proc.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const queue = require('../electron/daily-queue.cjs');
const m7a = require('../electron/m7a.cjs');
const m7aMain = require('../electron/m7a-main.cjs');
const odMain = require('../electron/onedragon-main.cjs');
const meMain = require('../electron/maaend-main.cjs');

const dir = (files) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-overlap-'));
  for (const [rel, text] of Object.entries(files)) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof text === 'string' ? text : JSON.stringify(text)); }
  return root;
};
const begin = (t, h, m) => {
  queue._reset();
  state.running = [];
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 11, 26, h, m).getTime() });
  t.after(() => { queue._reset(); state.running = []; });
  return async (n) => { for (let i = 0; i < n; i++) { t.mock.timers.tick(30000); await flush(15); } };
};
const meRoot = () => dir({
  'MaaEnd.exe': '', 'resource/pipeline/nodes.json': '{}',
  'interface.json': { task: [], import: ['tasks/A.json', 'tasks/I.json'] },
  'tasks/A.json': { task: [{ name: 'Credit', label: '信用', option: [] }], option: {} },
  'tasks/I.json': { task: [{ name: 'ImportBluePrints', option: ['ImportBluePrints'] }], option: { ImportBluePrints: { type: 'input', inputs: [{ name: 'ImportBluePrintsText' }] } } },
  'config/mxu-MaaEnd.json': { settings: {}, instances: [{ id: 'i1', name: '日常', controllerName: 'Win32', tasks: [{ id: 't1', taskName: 'Credit', enabled: true, optionValues: {} }] }] },
});

test('手動的一條龍還在開遊戲時，三月七的定時先排隊，不會一起開', async (t) => {
  const step = begin(t, 12, 0);
  let od;
  const h = fakeApp({ odRoot: dir({ 'OneDragon-Launcher.exe': '' }), m7aRoot: dir({ [m7a.EXE]: '' }), m7aLaunchVia: 'm7a', m7aScheduleEnabled: true, m7aScheduleTime: '12:01' },
    { xxmiRoot: () => '', dailyOthers: async () => [], launchGame: () => new Promise(() => {}), preparing: (id) => (id !== 'od' && od?.chain.preparing() ? ['OneDragon 一條龍'] : []) });
  od = odMain.register(h.ipcMain, h.ctx);
  const m7 = m7aMain.register(h.ipcMain, h.ctx);
  t.after(() => { od.stop(); m7.stop(); });
  h.call('od:run').catch(() => {});
  await flush(30);
  await step(4);
  assert.equal(od.chain.preparing(), true);
  assert.deepEqual(h.elevated, []);
  assert.ok(h.events.some(([ch, p]) => ch === 'daily:waiting' && p.others.includes('OneDragon 一條龍')));
});

test('凌晨 4 點前手動開始、跑到定時過後 40 分鐘：結束後今天的定時照跑，不說錯過', async (t) => {
  const step = begin(t, 3, 50);
  const h = fakeApp({ m7aRoot: dir({ [m7a.EXE]: '' }), m7aLaunchVia: 'm7a', m7aScheduleEnabled: true, m7aScheduleTime: '04:30' }, { xxmiRoot: () => '' });
  const m7 = m7aMain.register(h.ipcMain, h.ctx);
  t.after(() => m7.stop());
  await h.call('m7a:run');
  state.running = [m7a.EXE];
  await step(160);
  assert.equal(h.elevated.length, 1);
  state.running = [];
  await step(20);
  assert.equal(h.elevated.length, 2);
  assert.ok(!h.notices.some((n) => /錯過/.test(n.body)));
});

test('匯入藍圖時 MaaEnd 的定時到了：等匯入跑完再跑，不作廢', async (t) => {
  const step = begin(t, 12, 0);
  const h = fakeApp({ meRoot: meRoot(), meLaunchVia: 'none', effGameDir: 'D:\\Epic Games\\Endfield', meScheduleEnabled: true, meScheduleTime: '12:01' },
    { modsDir: () => '', userDataDir: () => os.tmpdir(), runAsAdmin: async () => { state.running.push('MaaEnd.exe'); } });
  const me = meMain.register(h.ipcMain, h.ctx);
  t.after(() => me.stop());
  state.running = ['Endfield.exe'];
  await h.call('me:importBlueprints', 'EFO01abcDEF123456');
  await step(6);
  assert.deepEqual(h.elevated, []);
  assert.ok(!h.notices.some((n) => /定時沒有執行/.test(n.title)));
  state.running = ['Endfield.exe'];
  await step(20);
  assert.equal(h.elevated.length, 1);
});
