// 三月七跑完留著的視窗、從頭到尾沒開起來：程序清單與時間都是假的
const { state, fakeApp, flush } = require('./support/fake-proc.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const queue = require('../electron/daily-queue.cjs');
const m7a = require('../electron/m7a.cjs');
const m7aMain = require('../electron/m7a-main.cjs');

function setup(t) {
  queue._reset();
  state.running = [];
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 11, 26, 5).getTime() });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-m7a-'));
  fs.writeFileSync(path.join(root, m7a.EXE), '');
  const ended = [];
  const h = fakeApp({ m7aRoot: root, m7aLaunchVia: 'm7a' }, { xxmiRoot: () => '', onRunEnd: (r) => ended.push(r) });
  const api = m7aMain.register(h.ipcMain, h.ctx);
  t.after(() => { api.stop(); state.running = []; queue._reset(); });
  const step = async (n = 1) => { for (let i = 0; i < n; i++) { t.mock.timers.tick(30000); await flush(20); } };
  const finish = () => {
    const at = new Date(Date.now()).toISOString();
    fs.mkdirSync(path.join(root, 'logs', 'runs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'logs', 'runs', 'a.json'), JSON.stringify({ run_id: 'a', task: 'main', status: 'success', started_at: at, ended_at: at }));
  };
  const busy = () => queue.othersBusy('od', new Set(state.running.map((n) => n.toLowerCase())));
  return { ...h, api, ended, step, finish, busy };
}

test('跑完視窗留著：看過自動每日分頁也不會被當成還在忙；真的關了之後再打開的才算', async (t) => {
  const h = setup(t);
  await h.call('m7a:run');
  state.running = [m7a.EXE];
  await h.step();
  assert.equal(h.busy().length, 1);
  h.finish();
  await h.step();
  assert.equal(h.ended.at(-1).reason, 'complete');
  assert.deepEqual(h.busy(), []);
  await h.call('m7a:status');
  assert.deepEqual(h.busy(), [], '看分頁不能清掉');
  state.running = [];
  await h.call('m7a:status');
  state.running = [m7a.EXE]; // 使用者自己又打開
  assert.equal(h.busy().length, 1);
});

test('從頭到尾沒看到程序：通知沒有啟動；看過但沒紀錄的照舊不吵', async (t) => {
  const h = setup(t);
  await h.call('m7a:run');
  await h.step(30);
  assert.equal(h.ended.at(-1).reason, 'nostart');
  assert.match(h.notices.at(-1).title, /沒有啟動/);
  const n = h.notices.length;
  await h.call('m7a:run');
  state.running = [m7a.EXE];
  await h.step();
  state.running = [];
  await h.step(3);
  assert.equal(h.ended.at(-1).reason, 'exited');
  assert.equal(h.notices.length, n);
});
