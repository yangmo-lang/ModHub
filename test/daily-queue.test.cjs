const test = require('node:test');
const assert = require('node:assert');
const queue = require('../electron/daily-queue.cjs');

// 可控制的時鐘與程序清單
function harness({ id = 'm7a', procs = [], due = true } = {}) {
  const h = { t: 0, procs: new Set(procs), due, claims: 0, runs: 0, errors: [], waiting: [], resumed: [] };
  h.s = queue.createScheduler({
    id,
    due: () => h.due,
    claim: () => { h.claims += 1; h.due = false; },
    run: async () => { h.runs += 1; if (h.runFn) await h.runFn(); },
    onError: (e) => h.errors.push(e.message),
    onWaiting: (p) => h.waiting.push(p),
    onResume: (p) => h.resumed.push(p),
    list: async () => h.procs,
    now: () => h.t,
    autoStart: false,
  });
  return h;
}

test.beforeEach(() => queue._reset());

test('定時排隊：沒有其他工具在跑就直接執行，只觸發一次', async () => {
  const h = harness({ procs: ['explorer.exe', 'march7th launcher.exe'] });
  await h.s.tick();
  await h.s.tick();
  assert.equal(h.claims, 1);
  assert.equal(h.runs, 1);
  assert.deepEqual(h.waiting, []);
  assert.deepEqual(h.resumed, []);
});

test('定時排隊：其他工具執行中先等，結束後才執行，等待只提示一次', async () => {
  const h = harness({ id: 'm7a', procs: ['onedragon-launcher.exe', 'maaend.exe'] });
  await h.s.tick();
  assert.equal(h.claims, 1, '觸發時就記下，ModHub 重開不會再觸發');
  assert.equal(h.runs, 0);
  assert.deepEqual(h.waiting, [{ tool: '三月七小助手', others: ['OneDragon 一條龍', 'MaaEnd'] }]);
  h.t = 10 * 60000;
  await h.s.tick();
  assert.equal(h.runs, 0);
  assert.equal(h.waiting.length, 1);
  h.procs = new Set(['explorer.exe']);
  h.t = 50 * 60000;
  await h.s.tick();
  assert.equal(h.runs, 1);
  assert.equal(h.resumed.length, 1);
  assert.equal(h.resumed[0].timedOut, false);
  assert.equal(h.resumed[0].waitedMs, 50 * 60000);
  assert.equal(h.s.pending(), false);
});

test('定時排隊：自己的程序不算「其他工具」', async () => {
  const h = harness({ id: 'od', procs: ['onedragon-launcher.exe'] });
  await h.s.tick();
  assert.equal(h.runs, 1, '交給 run() 自己判斷「已經在執行」');
});

test('定時排隊：超過最長等待就照常執行並提示', async () => {
  const h = harness({ id: 'me', procs: ['march7th assistant.exe'] });
  await h.s.tick();
  h.t = queue.MAX_WAIT_MS;
  await h.s.tick();
  assert.equal(h.runs, 1);
  assert.equal(h.resumed[0].timedOut, true);
  assert.deepEqual(h.resumed[0].others, ['三月七小助手']);
});

test('定時排隊：另一個工具正在由 ModHub 準備（開遊戲中）時也要等', async () => {
  let release;
  const a = harness({ id: 'od' });
  a.runFn = () => new Promise((r) => { release = r; });
  const b = harness({ id: 'm7a' });
  const pa = a.s.tick();
  await new Promise((r) => setImmediate(r));
  await b.s.tick();
  assert.equal(a.runs, 1);
  assert.equal(b.runs, 0);
  assert.deepEqual(b.waiting[0].others, ['OneDragon 一條龍']);
  release();
  await pa;
  await b.s.tick();
  assert.equal(b.runs, 1);
});

test('定時排隊：執行失敗回報錯誤，不重試', async () => {
  const h = harness();
  h.runFn = async () => { throw new Error('UAC 被取消'); };
  await h.s.tick();
  await h.s.tick();
  assert.deepEqual(h.errors, ['UAC 被取消']);
  assert.equal(h.runs, 1);
});

test('定時排隊：查不到程序清單時只看 ModHub 自己的準備狀態', () => {
  assert.deepEqual(queue.othersBusy('od', null), []);
  assert.deepEqual(queue.othersBusy('od', new Set(['maaend.exe', 'onedragon.exe'])), ['MaaEnd']);
});
