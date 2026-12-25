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
  assert.equal(h.resumed[0].waitedMs, 50 * 60000);
  assert.equal(h.s.pending(), false);
});

test('定時排隊：自己的程序不算「其他工具」', async () => {
  const h = harness({ id: 'od', procs: ['onedragon-launcher.exe'] });
  await h.s.tick();
  assert.equal(h.runs, 1, '交給 run() 自己判斷「已經在執行」');
});

test('定時排隊：等滿 3 小時另一套還在跑就放棄並說明，不硬開', async () => {
  const h = harness({ id: 'me', procs: ['march7th assistant.exe'] });
  await h.s.tick();
  h.t = queue.MAX_WAIT_MS;
  await h.s.tick();
  assert.equal(h.runs, 0);
  assert.match(h.errors[0], /等了 3 小時，三月七小助手還在執行；.*這次沒有執行/);
  assert.equal(h.s.pending(), false);
  h.procs = new Set();
  await h.s.tick();
  assert.equal(h.runs, 0, '放棄了就不會晚點突然開');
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

test('定時排隊：另一套等著自動重跑時，程序不在了也算在忙', async () => {
  let active = true;
  queue.setActiveCheck('od', () => active);
  const h = harness({ id: 'me' });
  await h.s.tick();
  assert.deepEqual([h.runs, h.waiting[0].others], [0, ['OneDragon 一條龍']]);
  assert.deepEqual(queue.othersBusy('od', []), [], '自己不算');
  active = false;
  await h.s.tick();
  assert.equal(h.runs, 1);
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

function playing({ idle, procs = ['zenlesszonezero.exe'], locked = false }) {
  const h = { t: 0, idle, runs: 0, errors: [], waiting: [], lockedCalls: 0 };
  h.s = queue.createScheduler({
    id: 'od', due: () => !h.claimed, claim: () => { h.claimed = true; }, run: async () => { h.runs += 1; },
    onError: (e) => h.errors.push(e.message), onWaiting: (p) => h.waiting.push(p), onLocked: () => { h.lockedCalls += 1; },
    state: () => ({ idleSeconds: h.idle, locked }), list: async () => new Set(procs), now: () => h.t, autoStart: false,
  });
  return h;
}

test('定時排隊：正在玩遊戲時先等，停手後才開始', async () => {
  const h = playing({ idle: 5 });
  await h.s.tick();
  await h.s.tick();
  assert.equal(h.runs, 0);
  assert.equal(h.waiting.length, 1);
  assert.equal(h.waiting[0].playing, true);
  h.idle = queue.PLAYING_IDLE_S;
  await h.s.tick();
  assert.equal(h.runs, 1);
});

test('定時排隊：一直在玩超過最長等待就放棄並說明，不搶操作', async () => {
  const h = playing({ idle: 5 });
  await h.s.tick();
  h.t = queue.MAX_WAIT_MS;
  await h.s.tick();
  assert.equal(h.runs, 0);
  assert.equal(h.s.pending(), false);
  assert.match(h.errors[0], /沒有執行/);
});

test('定時排隊：掛著遊戲沒人操作照常執行；只是在用電腦、沒開遊戲也照常', async () => {
  const idle = playing({ idle: 9999 });
  await idle.s.tick();
  assert.equal(idle.runs, 1);
  queue._reset();
  const browsing = playing({ idle: 1, procs: ['chrome.exe'] });
  await browsing.s.tick();
  assert.equal(browsing.runs, 1);
});

test('定時排隊：鎖定畫面照常執行但提醒', async () => {
  const h = playing({ idle: 1, locked: true });
  await h.s.tick();
  assert.equal(h.runs, 1);
  assert.equal(h.lockedCalls, 1);
});

test('定時排隊：任務已跑完、只是視窗還開著的工具不用等', async () => {
  queue.setFinishedCheck('me', () => true);
  assert.deepEqual(queue.othersBusy('od', new Set(['maaend.exe'])), []);
  queue.setFinishedCheck('me', () => { throw new Error('讀不到'); });
  assert.deepEqual(queue.othersBusy('od', new Set(['maaend.exe'])), ['MaaEnd']);
});

/** 使用者在玩：遊戲開著、剛剛還有輸入 */
function withPlayer(h, id = 'me') {
  h.sys = { idleSeconds: 0, locked: false };
  h.s = queue.createScheduler({
    id, due: () => h.due, claim: () => { h.claims += 1; h.due = false; }, run: async () => { h.runs += 1; },
    onError: (e) => h.errors.push(e.message), onWaiting: (p) => h.waiting.push(p), onResume: (p) => h.resumed.push(p),
    state: () => h.sys, list: async () => h.procs, now: () => h.t, autoStart: false,
  });
  return h;
}
const HOUR = 3600000;

test('其他工具跑超過 3 小時：放棄的原因是工具還在跑，不會誤說你在玩遊戲', async () => {
  const h = withPlayer(harness({ procs: ['march7th assistant.exe', 'starrail.exe'] }));
  await h.s.tick();
  h.t = 3 * HOUR;
  await h.s.tick();
  assert.equal(h.runs, 0);
  assert.match(h.errors[0], /三月七小助手還在執行/);
});

test('等使用者玩完的 3 小時從開始玩算起，不含等其他工具的時間；連續玩滿才放棄', async () => {
  const h = withPlayer(harness({ procs: ['march7th assistant.exe', 'starrail.exe'] }));
  await h.s.tick();
  h.t = 2.9 * HOUR;
  await h.s.tick();
  h.procs = new Set(['starrail.exe']);
  h.t = 3.1 * HOUR;
  await h.s.tick();
  assert.deepEqual([h.runs, h.errors.length, h.waiting.at(-1).playing], [0, 0, true], '才剛開始玩，先等');
  h.t = 6.2 * HOUR;
  await h.s.tick();
  assert.equal(h.errors.length, 1);
  assert.equal(h.runs, 0);
});

test('其他工具剛跑完、遊戲還開著：不誤說「你正在玩遊戲」，閒置後就開始', async () => {
  const h = withPlayer(harness({ procs: ['march7th assistant.exe', 'starrail.exe'] }));
  await h.s.tick();
  h.procs = new Set(['starrail.exe']);
  h.t = 30000;
  await h.s.tick();
  assert.equal(h.waiting.filter((w) => w.playing).length, 0);
  h.sys = { idleSeconds: 200, locked: false };
  h.t = 230000;
  await h.s.tick();
  assert.equal(h.runs, 1);
});

test('定時排隊：查程序清單時別的工具剛交棒完，舊清單不能拿來判斷（兩個同時間的定時不能一起開）', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  let runs = 0;
  const make = (id, list) => queue.createScheduler({ id, due: () => true, claim: () => {}, run: async () => { runs += 1; }, list, autoStart: false });
  const me = make('me', async () => { await slow; return new Set(); }); // 清單是在三月七啟動前取得的
  const m7a = make('m7a', async () => new Set());
  const waiting = me.tick();
  await m7a.tick();
  release();
  await waiting;
  assert.equal(runs, 1);
  assert.equal(me.pending(), true, '下一輪用新的清單再看');
});

test('定時排隊：排隊中重開 ModHub 接著排，跑完才清掉；排隊中關掉定時就取消', async () => {
  let settled = 0;
  let runs = 0;
  let procs = new Set(['maaend.exe']);
  let off = false;
  const base = { id: 'm7a', due: () => false, claim: () => {}, run: async () => { runs += 1; }, settle: () => { settled += 1; }, cancelled: () => off, list: async () => procs, now: () => 1000, autoStart: false };
  const s = queue.createScheduler({ ...base, restore: () => 500 });
  await s.tick();
  assert.deepEqual([runs, settled, s.pending()], [0, 0, true]);
  procs = new Set();
  await s.tick();
  assert.deepEqual([runs, settled, s.pending()], [1, 1, false]);

  procs = new Set(['maaend.exe']);
  const s2 = queue.createScheduler({ ...base, restore: () => 500 });
  await s2.tick();
  off = true;
  procs = new Set();
  await s2.tick();
  assert.deepEqual([runs, settled, s2.pending()], [1, 2, false]);
});
