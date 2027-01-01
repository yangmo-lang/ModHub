// 一鍵依序執行自動每日（electron/daily-chain.cjs）：順序、失敗與停止、佔住排隊。時間與程序清單都是假的
const test = require('node:test');
const assert = require('node:assert/strict');
const queue = require('../electron/daily-queue.cjs');
const { createChain } = require('../electron/daily-chain.cjs');

const tick = () => new Promise((r) => { setImmediate(r); });
async function until(check) {
  for (let i = 0; i < 2000; i += 1) { if (check()) return; await tick(); }
  assert.fail('等不到');
}
const summaryOf = (ok, fail = 0, notrun = 0) => ({ ok, fail, tasks: Array.from({ length: notrun }, () => ({ status: 'notrun' })) });

function setup({ power = {}, fail = {}, procs = () => [], onSleep, settings = {}, result = {}, unready = [], covers, onStart } = {}) {
  const h = { t: 0, runs: [], events: [], notices: [], sleeps: [] };
  const tool = (id, label) => ({
    id, label,
    preparing: () => false,
    ready: () => !unready.includes(id),
    result: () => result[id] || null,
    ...(covers && { covers: (r) => covers(id, r) }),
    powerAfter: () => power[id] || '',
    run: async (reason, opts) => {
      h.runs.push({ id, reason, opts, at: h.t });
      if (fail[id]) throw new Error(fail[id]);
    },
  });
  h.chain = createChain({
    getSettings: () => settings,
    onStart,
    tools: { m7a: tool('m7a', '三月七小助手'), od: tool('od', 'OneDragon 一條龍'), me: tool('me', 'MaaEnd') },
    emit: (ch, s) => h.events.push([ch, s]),
    notify: (n) => h.notices.push(n),
    list: async () => { const p = procs(h); return p && new Set(p); },
    now: () => h.t,
    sleep: (ms) => { h.sleeps.push(ms); h.t += ms; return onSleep ? onSleep(h, ms) : Promise.resolve(); },
  });
  /** 等第 n 套開始監看，再回報它的結果 */
  h.end = async (id, summary = summaryOf(1), reason = 'complete') => {
    await until(() => h.chain.status().current === id && h.runs.at(-1)?.id === id);
    await tick();
    h.chain.onRunEnd({ tool: id, summary, reason });
    await until(() => h.chain.status().current !== id);
  };
  h.finished = () => until(() => !h.chain.status().running);
  return h;
}

const free = () => queue.othersBusy('od', []).length === 0;
test.beforeEach(() => queue._reset());

test('順序固定 m7a → od → me，跟傳入順序無關；跑完的排最後', () => {
  const ids = (h) => h.chain.describe(['me', 'od', 'm7a']).order.map((x) => x.id);
  assert.deepEqual(ids(setup()), ['m7a', 'od', 'me']);
  assert.deepEqual(ids(setup({ power: { od: 'shutdown' } })), ['m7a', 'me', 'od']);
  assert.deepEqual(ids(setup({ power: { m7a: 'Logoff' } })), ['od', 'me', 'm7a']);
  assert.deepEqual(ids(setup({ power: { od: 'close', m7a: 'Exit' } })), ['m7a', 'od', 'me']);
  assert.deepEqual(setup({ power: { od: 'sleep' } }).chain.describe(['od', 'me']).power, { id: 'od', after: 'sleep', text: '睡眠', label: '絕區零' });
  assert.equal(setup({ power: { od: 'sleep' } }).chain.describe(['m7a', 'me']).power, null, '沒有要跑的工具不算');
});

test('兩個都會關機：m7a 最後，一條龍這次只關遊戲', async () => {
  const h = setup({ power: { od: 'hibernate', m7a: 'Shutdown' } });
  const p = h.chain.describe(['m7a', 'od', 'me']);
  assert.deepEqual(p.order.map((x) => x.id), ['od', 'me', 'm7a']);
  assert.equal(p.odClose, true);
  assert.equal(p.power.text, '關機');
  await h.chain.start(['m7a', 'od', 'me']);
  await h.end('od'); await h.end('me'); await h.end('m7a');
  await h.finished();
  assert.deepEqual(h.runs.map((r) => [r.id, r.reason, r.opts]), [['od', 'chain', { after: 'close' }], ['me', 'chain', {}], ['m7a', 'chain', {}]]);
});

test('啟動失敗、結果失敗、沒有紀錄都繼續下一套；總結訊息；holder 釋放', async () => {
  const h = setup({ fail: { me: 'MaaEnd 已經開著' } });
  await h.chain.start(['m7a', 'od', 'me']);
  assert.equal(free(), false, '整串期間佔住');
  await h.end('m7a', null, 'exited');
  await h.end('od', summaryOf(3, 2, 1));
  await h.finished();
  assert.deepEqual(h.chain.status().done.map((d) => [d.id, d.state, d.ok, d.fail, d.notrun]), [['m7a', 'norecord', 0, 0, 0], ['od', 'fail', 3, 2, 1], ['me', 'error', 0, 0, 0]]);
  assert.deepEqual(h.notices, [{ title: '自動每日跑完，有項目失敗', body: '星鐵沒有執行紀錄；絕區零成功 3 項、失敗 2 項、沒執行 1 項；終末地沒有啟動（MaaEnd 已經開著）', level: 'error' }]);
  assert.equal(free(), true);
  assert.equal(h.events.at(-1)[0], 'daily:chain');
  assert.equal(h.events.at(-1)[1].running, false);
});

test('全部成功：一般通知；兩套之間等 15 秒', async () => {
  const h = setup();
  await h.chain.start(['m7a', 'od']);
  await h.end('m7a', summaryOf(8)); await h.end('od', summaryOf(0));
  await h.finished();
  assert.deepEqual(h.notices, [{ title: '自動每日都跑完了', body: '星鐵成功 8 項；絕區零的項目先前都已完成', level: 'info' }]);
  assert.equal(h.runs[1].at - h.runs[0].at, 15000);
});

test('超過時間上限：停止整串', async () => {
  const h = setup();
  await h.chain.start(['m7a', 'od', 'me']);
  await h.end('m7a', summaryOf(0, 0, 1), 'timeout');
  await h.finished();
  assert.equal(h.runs.length, 1);
  assert.equal(h.notices[0].title, '自動每日停下來了');
  assert.match(h.notices[0].body, /絕區零、終末地沒有執行；三月七小助手超過時間上限/);
  assert.equal(h.notices[0].level, 'error');
  assert.equal(free(), true);
});

test('上一套結束得慢：不忙了才開下一套；一直在忙超過 20 分鐘就停', async () => {
  const slow = setup({ procs: (h) => (h.t < 60000 ? ['march7th assistant.exe'] : []) });
  slow.t = -1; // 開始前還沒有這個程序
  const c = setup({ procs: (h) => (h.runs.length === 1 && h.t < 60000 ? ['march7th assistant.exe'] : []) });
  await c.chain.start(['m7a', 'od']);
  await c.end('m7a'); await c.end('od'); await c.finished();
  assert.equal(c.runs[1].at, 75000, '60 秒後不忙，再緩 15 秒');

  queue._reset();
  const h = setup({ procs: (x) => (x.runs.length ? ['maaend.exe'] : []) });
  await h.chain.start(['me', 'od']);
  await h.end('od', summaryOf(1));
  await h.finished();
  assert.equal(h.runs.length, 1, '不硬開');
  assert.match(h.notices[0].body, /等了 20 分鐘，MaaEnd還沒結束/);
  assert.ok(h.t >= 20 * 60000 && h.t < 20 * 60000 + 20000, String(h.t));
  assert.equal(free(), true);
});

test('開始前有工具在跑、查不到程序、重複開始：丟錯且不佔住', async () => {
  const h = setup({ procs: () => ['maaend.exe'] });
  await assert.rejects(h.chain.start(['m7a']), /MaaEnd還在跑/);
  assert.equal(free(), true);
  assert.equal(h.chain.active(), false);
  const nul = createChain({ tools: { me: { preparing: () => false, powerAfter: () => '' } }, list: async () => null });
  await assert.rejects(nul.start(['me']), /查不到/);
  await assert.rejects(setup().chain.start(['x']), /沒有可以執行/);
  const two = setup();
  const first = two.chain.start(['m7a']);
  await assert.rejects(two.chain.start(['m7a']), /已經在依序執行/);
  await first;
  await two.end('m7a'); await two.finished();
});

test('執行中按停止：這套跑完就停', async () => {
  const h = setup();
  await h.chain.start(['m7a', 'od', 'me']);
  await until(() => h.runs.length === 1);
  assert.equal(h.chain.stop().stopping, true);
  assert.equal(h.chain.status().running, true, '目前這套還沒完');
  await h.end('m7a', summaryOf(2));
  await h.finished();
  assert.equal(h.runs.length, 1);
  assert.deepEqual(h.notices, [{ title: '自動每日已停止', body: '星鐵成功 2 項；絕區零、終末地沒有執行', level: 'info' }]);
  assert.equal(free(), true);
});

test('兩套之間的等待中按停止：立刻結束', async () => {
  // 緩衝的 sleep 永遠不會完成：只有停止能叫醒
  const h = setup({ onSleep: () => new Promise(() => {}) });
  await h.chain.start(['m7a', 'od']);
  await h.end('m7a');
  await until(() => h.sleeps.length === 1);
  h.chain.stop();
  await h.finished();
  assert.equal(h.runs.length, 1);
  assert.equal(free(), true);
});

test('程序清單查詢丟例外：holder 一定釋放', async () => {
  let calls = 0;
  const h = setup({ procs: () => { calls += 1; if (calls > 1) throw new Error('壞了'); return []; } });
  await h.chain.start(['m7a', 'od']);
  await h.end('m7a');
  await h.finished();
  assert.match(h.notices[0].body, /依序執行發生錯誤：壞了/);
  assert.equal(free(), true);
});

test('定時不會插隊：佔住期間等再久也不開，放開後才開；定時自己跑完不會清掉佔用', async () => {
  let t = 0;
  let runs = 0;
  const make = (run) => queue.createScheduler({ id: 'od', due: () => true, claim: () => {}, run, list: async () => new Set(), now: () => t, state: () => null, autoStart: false });
  queue.hold('chain');
  const s = make(async () => { runs += 1; });
  await s.tick();
  while (t <= queue.MAX_WAIT_MS) { t += 5 * 60000; await s.tick(); }
  assert.equal(runs, 0);
  queue.release('chain');
  await s.tick();
  assert.equal(runs, 1);
  queue._reset();
  const s2 = make(async () => { queue.hold('chain'); });
  await s2.tick();
  assert.deepEqual(queue.othersBusy('me', []), ['依序執行自動每日']);
});

test('依序執行中，三套各自的「執行」入口都擋下', async (t) => {
  for (const [name, ch] of [['m7a-main', 'm7a:run'], ['onedragon-main', 'od:run'], ['maaend-main', 'me:run']]) {
    const handlers = {};
    const api = require(`../electron/${name}.cjs`).register({ handle: (c, fn) => { handlers[c] = fn; } }, {
      getSettings: () => ({ m7aRoot: '/nope', odRoot: '/nope', meRoot: '/nope' }), saveSettings: () => {}, emit: () => {}, chainBusy: () => true,
    });
    t.after(() => api.stop());
    await assert.rejects(handlers[ch]({}), /正在依序執行/);
    assert.equal(api.chain.ready(), false);
  }
});

test('執行途中把一條龍改成跑完關機：後面還有別套就只關遊戲', async () => {
  const power = {};
  const h = setup({ power });
  await h.chain.start(['m7a', 'od', 'me']);
  await until(() => h.runs.length === 1);
  power.od = 'shutdown';
  await h.end('m7a'); await h.end('od'); await h.end('me'); await h.finished();
  assert.deepEqual(h.runs.map((r) => [r.id, r.opts]), [['m7a', {}], ['od', { after: 'close' }], ['me', {}]]);
});

test('執行途中把三月七改成跑完關機：移到最後', async () => {
  const c = setup({ power: { get m7a() { return c?.chain.active() ? 'Shutdown' : ''; } } });
  await c.chain.start(['m7a', 'od']);
  await c.end('od'); await c.end('m7a'); await c.finished();
  assert.deepEqual(c.runs.map((r) => r.id), ['od', 'm7a']);
});

test('查不到程序清單：說清楚原因，不是「某某還在跑」', async () => {
  const h = setup();
  const chain = createChain({ tools: { m7a: { id: 'm7a', label: 'x', run: async () => {} } }, list: async () => null });
  await assert.rejects(chain.start(['m7a']), /查不到電腦上有哪些程式/);
  assert.equal(h.chain.active(), false);
});

test('MaaEnd 清單會關機：排最後，一條龍這次只關遊戲', async () => {
  const h = setup({ power: { me: 'shutdown', od: 'shutdown' } });
  const p = h.chain.describe(['m7a', 'od', 'me']);
  assert.deepEqual([p.order.map((x) => x.id), p.odClose, p.power.label, p.power.text, p.skipped], [['m7a', 'od', 'me'], true, '終末地', '關機', []]);
  assert.deepEqual(setup({ power: { me: 'sleep' } }).chain.describe(['me', 'od']).order.map((x) => x.id), ['od', 'me']);
  await h.chain.start(['m7a', 'od', 'me']);
  await h.end('m7a'); await h.end('od'); await h.end('me'); await h.finished();
  assert.deepEqual(h.runs.map((r) => [r.id, r.opts]), [['m7a', {}], ['od', { after: 'close' }], ['me', {}]]);
});

test('三月七和 MaaEnd 都會關機：不排 MaaEnd，開始前就說明', async () => {
  const h = setup({ power: { m7a: 'Shutdown', od: 'shutdown', me: 'restart' } });
  const p = h.chain.describe(['m7a', 'od', 'me']);
  assert.deepEqual(p.order.map((x) => x.id), ['od', 'm7a']);
  assert.deepEqual(p.skipped.map((x) => [x.id, x.label]), [['me', '終末地']]);
  assert.match(p.power.text, /^關機。終末地這次不執行：.*重新啟動/);
  await h.chain.start(['m7a', 'od', 'me']);
  await h.end('od'); await h.end('m7a'); await h.finished();
  assert.deepEqual(h.runs.map((r) => [r.id, r.opts]), [['od', { after: 'close' }], ['m7a', {}]]);
  assert.match(h.notices[0].body, /終末地這次沒有執行/);
});

test('執行途中才都改成關機：後面還有別套時誰都不會先關機，也不會卡住', async () => {
  for (const [ids, first, runs] of [
    [['m7a', 'od', 'me'], 'm7a', ['m7a', 'od', 'me']],
    [['od', 'me'], 'od', ['od', 'me']],
  ]) {
    queue._reset();
    const power = {};
    const h = setup({ power });
    await h.chain.start(ids);
    await until(() => h.runs.length === 1);
    Object.assign(power, { m7a: 'Shutdown', od: 'shutdown', me: 'shutdown' });
    for (const id of runs) await h.end(id);
    await h.finished();
    assert.deepEqual(h.runs.map((r) => r.id), runs);
    assert.equal(h.runs[0].id, first);
    assert.deepEqual(h.runs.find((r) => r.id === 'od').opts, ids.length === 3 ? { after: 'close' } : {});
  }
  // 一條龍跑的時候，三月七（排最後）和 MaaEnd 都變成會關機
  queue._reset();
  const power = { m7a: 'Shutdown' };
  const h = setup({ power });
  await h.chain.start(['m7a', 'od', 'me']);
  await until(() => h.runs.length === 1);
  power.me = 'shutdown';
  await h.end('od'); await h.end('m7a'); await h.finished();
  assert.deepEqual(h.runs.map((r) => r.id), ['od', 'm7a']);
  assert.deepEqual(h.chain.status().done.map((d) => [d.id, d.state]), [['od', 'ok'], ['me', 'skip'], ['m7a', 'ok']]);
});

// ---------- 排序與定時 ----------
const chainMod = require('../electron/daily-chain.cjs');
const auto = require('../electron/automation.cjs');
const od = require('../electron/onedragon.cjs');

const noon = new Date(2026, 11, 25, 12, 0);
const fixDate = (t, now = noon) => t.mock.timers.enable({ apis: ['Date'], now });

test('順序與勾選的容錯：重複、不認得、缺少的 id 都整理成完整三個', () => {
  assert.deepEqual(chainMod.orderOf({ chainOrder: 'me,me,x, od' }), ['me', 'od', 'm7a']);
  assert.deepEqual(chainMod.orderOf({}), ['m7a', 'od', 'me']);
  assert.deepEqual(chainMod.orderOf({ chainOrder: 5 }), ['m7a', 'od', 'me']);
  assert.deepEqual(chainMod.skipOf({ chainSkip: 'od,zz,od,' }), ['od']);
  assert.equal(chainMod.takes({ chainScheduleEnabled: true, chainSkip: 'od' }, 'od'), false);
  assert.equal(chainMod.takes({ chainScheduleEnabled: true }, 'me'), true);
  assert.equal(chainMod.takes({ chainScheduleEnabled: true }, 'chain'), false);
  assert.equal(chainMod.takes({}, 'me'), false);
});

test('依序定時的時間：沒設定過用開著的定時裡最早的，都沒開 04:30', () => {
  assert.equal(chainMod.timeOf({}), '04:30');
  assert.equal(chainMod.timeOf({ m7aScheduleEnabled: true, m7aScheduleTime: '06:10', meScheduleEnabled: true, meScheduleTime: '05:20', odScheduleTime: '01:00' }), '05:20');
  assert.equal(chainMod.timeOf({ chainScheduleTime: '21:00', meScheduleEnabled: true, meScheduleTime: '05:20' }), '21:00');
  assert.equal(chainMod.timeOf({ chainScheduleTime: 'abc' }), '04:30');
});

test('使用者的順序用在手動與畫面；會關機的仍排最後', () => {
  const settings = { chainOrder: 'me,od,m7a' };
  const power = {};
  const h = setup({ power, settings });
  const ids = () => h.chain.describe(['m7a', 'od', 'me']).order.map((x) => x.id);
  assert.deepEqual(ids(), ['me', 'od', 'm7a']);
  power.me = 'shutdown';
  assert.deepEqual(ids(), ['od', 'm7a', 'me']);
  const c = h.chain.config();
  assert.deepEqual(c.tools.map((x) => [x.id, x.ready, x.power]), [['me', true, '關機'], ['od', true, ''], ['m7a', true, '']]);
  assert.deepEqual(c.run, ['od', 'm7a', 'me']);
});

test('執行途中改順序與勾選不影響這一次', async () => {
  const settings = {};
  const h = setup({ settings });
  await h.chain.start(['m7a', 'od', 'me']);
  Object.assign(settings, { chainOrder: 'me,od,m7a', chainSkip: 'od' });
  await h.end('m7a'); await h.end('od'); await h.end('me'); await h.finished();
  assert.deepEqual(h.runs.map((r) => r.id), ['m7a', 'od', 'me']);
});

test('今天已經全部成功的才算成功；遊戲日凌晨 4 點換日', () => {
  const now = new Date(2026, 11, 25, 4, 30).getTime();
  const r = (more) => ({ startedAt: new Date(2026, 11, 25, 4, 10).getTime(), ok: 3, fail: 0, tasks: [{ status: 'ok' }], ...more });
  assert.equal(chainMod.succeededToday(r(), now), true);
  assert.equal(chainMod.succeededToday(r({ startedAt: new Date(2026, 11, 25, 3, 0).getTime() }), now), false);
  for (const bad of [{ fail: 1 }, { none: true }, { watching: true }, { tasks: [{ status: 'notrun' }] }, { tasks: [{ status: 'running' }] }]) assert.equal(chainMod.succeededToday(r(bad), now), false);
  assert.equal(chainMod.succeededToday(null, now), false);
});

const doneNow = { startedAt: noon.getTime(), ok: 1, fail: 0, tasks: [] };

test('定時開跑：照順序、跳過今天已成功與沒勾的，找不到的在通知講明', async () => {
  const h = setup({ settings: { chainOrder: 'me,od,m7a' }, result: { od: doneNow }, unready: ['me'] });
  h.t = noon.getTime();
  await h.chain.startScheduled();
  await h.end('m7a'); await h.finished();
  assert.deepEqual(h.runs.map((r) => r.id), ['m7a']);
  assert.equal(h.notices[0].body, '終末地這次沒有執行（找不到工具或還沒設定好）；星鐵成功 1 項');
  assert.equal(h.notices[0].level, 'error');

  queue._reset();
  const s = setup({ settings: { chainSkip: 'm7a' } });
  await s.chain.startScheduled();
  await s.end('od'); await s.end('me'); await s.finished();
  assert.deepEqual(s.runs.map((r) => r.id), ['od', 'me']);
});

test('定時開跑：全部都成功就安靜結束；沒有一套能跑才丟錯', async () => {
  const h = setup({ result: { m7a: doneNow, od: doneNow, me: doneNow } });
  h.t = noon.getTime();
  await h.chain.startScheduled();
  assert.deepEqual([h.runs, h.notices, h.chain.active()], [[], [], false]);
  await assert.rejects(setup({ unready: ['m7a', 'od', 'me'] }).chain.startScheduled(), /找不到工具或還沒設定好/);
  await assert.rejects(setup({ settings: { chainSkip: 'm7a,od,me' } }).chain.startScheduled(), /沒有勾選/);
});

test('takeover：時間、第幾個、下次；沒勾的不接手', (t) => {
  fixDate(t);
  const settings = { chainScheduleEnabled: true, chainScheduleTime: '20:00', chainOrder: 'me,od,m7a', chainSkip: 'od' };
  const h = setup({ settings, unready: ['me'] });
  h.t = noon.getTime();
  assert.deepEqual(h.chain.takeover('m7a'), { time: '20:00', position: 1, next: { day: 'today', time: '20:00' } });
  assert.equal(h.chain.takeover('me').position, 1, '自己那一套即使還沒設定好也算得出順位');
  assert.equal(h.chain.takeover('od'), null);
  settings.chainScheduleEnabled = false;
  assert.equal(h.chain.takeover('m7a'), null);
});

test('改設定不會讓今天已過的時間立刻開跑', () => {
  const now = noon;
  const off = { chainScheduleTime: '04:30' };
  const on = { ...off, chainScheduleEnabled: true };
  assert.deepEqual(chainMod.holdPast(off, on, now), { chainLastScheduleKey: od.scheduleKey(now, '04:30') });
  assert.deepEqual(chainMod.holdPast(on, { ...on, chainScheduleTime: '11:00' }, now), { chainLastScheduleKey: od.scheduleKey(now, '11:00') });
  assert.deepEqual(chainMod.holdPast(on, { ...on, chainScheduleTime: '20:00' }, now), {});
  assert.deepEqual(chainMod.holdPast(on, { ...on, chainOrder: 'me,od,m7a' }, now), {});
  const own = { odScheduleEnabled: true, odScheduleTime: '05:00', meScheduleEnabled: true, meScheduleTime: '23:00', m7aScheduleTime: '05:00' };
  // 關掉依序定時：今天已過的 od 不補開，還沒到的 me 照常，本來沒開定時的 m7a 不動
  assert.deepEqual(chainMod.holdPast({ ...on, ...own }, { ...off, ...own }, now), { odLastScheduleKey: od.scheduleKey(now, '05:00') });
  assert.deepEqual(chainMod.holdPast({ ...on, ...own }, { ...on, ...own, chainSkip: 'od' }, now), { odLastScheduleKey: od.scheduleKey(now, '05:00') });
});

/** 假的設定與 createScheduler：拿到 startSchedule 組出來的參數 */
function scheduled(id, settings, options = require('../electron/onedragon.cjs').options) {
  const h = { settings, events: [], notices: [] };
  auto.startSchedule({
    ctx: { getSettings: () => h.settings, saveSettings: (p) => { h.settings = { ...h.settings, ...p }; }, emit: (...a) => h.events.push(a), notify: (n) => h.notices.push(n) },
    id, options, run: async () => {}, createScheduler: (p) => { h.p = p; return { stop() {} }; },
  });
  return h;
}

test('開著依序定時：有參加的工具定時暫停、排隊中的取消；關掉就恢復，原設定不動', (t) => {
  fixDate(t, new Date(2026, 11, 25, 5, 0));
  const h = scheduled('od', { odScheduleEnabled: true, odScheduleTime: '05:00' });
  assert.equal(h.p.due(), true);
  h.settings.chainScheduleEnabled = true;
  assert.equal(h.p.due(), false);
  assert.equal(h.p.cancelled(), true);
  h.settings.odPendingAt = Date.now();
  assert.equal(h.p.restore(), 0);
  assert.equal(h.settings.odPendingAt, 0);
  assert.equal(h.settings.odScheduleEnabled, true);
  assert.equal(h.settings.odScheduleTime, '05:00');
  h.settings.chainSkip = 'od';
  assert.equal(h.p.due(), true, '沒參加的照自己的定時');
});

test('依序定時本身：到時間、錯過、補跑、claim 寫自己的欄位、排隊中手動跑過就取消', (t) => {
  fixDate(t, new Date(2026, 11, 25, 4, 40));
  const h = scheduled('chain', { chainScheduleEnabled: true, chainScheduleTime: '04:30' }, chainMod.scheduleSettings);
  assert.equal(h.p.due(), true);
  h.p.claim();
  assert.equal(h.settings.chainLastScheduleKey, od.scheduleKey(new Date(), '04:30'));
  assert.equal(h.p.due(), false);
  assert.ok(h.p.restore() > 0);
  h.settings.chainLastRunAt = Date.now() + 1;
  assert.equal(h.p.cancelled(), true);
  h.p.onError(new Error('x'));
  assert.deepEqual(h.notices.at(-1), { title: '依序執行自動每日：定時沒有執行', body: 'x', level: 'error' });
  t.mock.timers.setTime(new Date(2026, 11, 26, 9, 0).getTime());
  assert.equal(h.p.due(), false);
  h.settings.dailyCatchUp = true;
  assert.equal(h.p.due(), true);
});

test('匯入設定後：依序定時今天已過就不馬上開', () => {
  assert.equal(auto.skipToday({ chainScheduleEnabled: true, chainScheduleTime: '04:30' }, noon).chainLastScheduleKey, od.scheduleKey(noon, '04:30'));
  assert.deepEqual(auto.skipToday({ chainScheduleEnabled: true, chainScheduleTime: '20:00' }, noon), {});
});

test('定時等滿上限還有工具在跑或在準備：放棄並通知，不硬開', async () => {
  for (const [procs, extra] of [[['maaend.exe'], []], [[], ['三月七小助手']]]) {
    let t = 0;
    let runs = 0;
    let settled = 0;
    const errors = [];
    const s = queue.createScheduler({ id: 'chain', due: () => true, claim: () => {}, run: async () => { runs += 1; }, list: async () => new Set(procs), extraBusy: () => extra, onError: (e) => errors.push(e.message), settle: () => { settled += 1; }, now: () => t, state: () => null, autoStart: false });
    await s.tick();
    assert.equal(s.pending(), true);
    t = queue.MAX_WAIT_MS;
    await s.tick();
    assert.deepEqual([runs, settled, s.pending()], [0, 1, false]);
    assert.match(errors[0], /等了 3 小時，.*還在執行.*沒有執行/);
  }
});

test('總結寫出哪些失敗、原因與做法、工具的提醒；只有跳過的不說成失敗', async () => {
  const h = setup();
  await h.chain.start(['od', 'me']);
  const failed = ['錄像店營業', '咖啡店', '每日簽到', '郵件'];
  await h.end('od', { ok: 0, fail: 4, failed, tasks: failed.map((name) => ({ name, status: 'fail' })), cause: { text: '遊戲更新了', todo: '重開遊戲' } });
  await h.end('me', { ok: 13, fail: 1, failed: ['協議空間'], tasks: [], streaks: { 協議空間: 3 }, warnings: ['活躍度不滿 100'] });
  await h.finished();
  assert.deepEqual(h.notices, [{
    title: '自動每日跑完，有項目失敗', level: 'error',
    body: '絕區零 4 項全部失敗（錄像店營業、咖啡店、每日簽到…等 4 項，遊戲更新了，重開遊戲）；終末地成功 13 項、失敗 1 項（協議空間（連續 3 天），活躍度不滿 100）',
  }]);
  assert.equal(h.chain.status().bad, true);
  queue._reset();
  const s = setup({ power: { m7a: 'Shutdown', me: 'restart' } });
  await s.chain.start(['m7a', 'me']);
  await s.end('m7a'); await s.finished();
  assert.equal(s.notices[0].title, '自動每日跑完，有的沒有執行');
});

test('跑完或按停止時也記下時間：執行期間到點、還在排隊的依序定時不會又自己開一輪', async () => {
  const at = [];
  const h = setup({ onStart: (t) => at.push(t) });
  h.t = 1000;
  await h.chain.start(['m7a', 'od']);
  await until(() => h.runs.length === 1);
  h.t = 9000; // 5000 時定時到了，在排隊
  h.chain.stop();
  await h.end('m7a');
  await h.finished();
  assert.equal(h.runs.length, 1);
  assert.deepEqual([at[0], at.at(-1) > 5000], [1000, true]);
});

test('定時當下查不到程序清單：多試一會兒；手動的馬上講，一直查不到才放棄', async () => {
  let miss = 3;
  const h = setup({ procs: () => (miss-- > 0 ? null : []) });
  await h.chain.startScheduled();
  await until(() => h.runs.length === 1);
  assert.equal(h.chain.status().running, true);
  queue._reset();
  const manual = setup({ procs: () => null });
  await assert.rejects(manual.chain.start(['od']), /查不到/);
  assert.equal(manual.sleeps.length, 0);
  await assert.rejects(manual.chain.startScheduled(), /查不到/);
  assert.equal(manual.runs.length, 0);
});

test('今天只跑了其中一項：定時照跑，不當成今天已完成；判斷不了也照跑', async () => {
  const result = { m7a: { startedAt: 6 * 3600000, ok: 1, fail: 0, tasks: [] }, me: { startedAt: 6 * 3600000, ok: 1, fail: 0, tasks: [] }, od: { startedAt: 6 * 3600000, ok: 1, fail: 0, tasks: [] } };
  const h = setup({ result, covers: (id) => { if (id === 'me') throw new Error('讀不到'); return id === 'od'; } });
  h.t = 7 * 3600000;
  await h.chain.startScheduled();
  assert.deepEqual([h.chain.status().current, ...h.chain.status().queue].filter(Boolean).sort(), ['m7a', 'me']);
});

test('各工具自己的定時：剛打開、改時間、勾錯過補跑，今天已過的時間都不會馬上開跑', () => {
  const od = require('../electron/onedragon.cjs');
  const now = new Date(2026, 11, 26, 19, 0);
  const off = { odScheduleEnabled: false, odScheduleTime: '04:30' };
  const on = { ...off, odScheduleEnabled: true };
  const key = (t) => ({ odLastScheduleKey: od.scheduleKey(now, t) });
  assert.deepEqual(chainMod.holdPast({ ...off, dailyCatchUp: true }, { ...on, dailyCatchUp: true }, now), key('04:30'));
  assert.deepEqual(chainMod.holdPast(on, { ...on, odScheduleTime: '18:45' }, now), key('18:45'));
  assert.deepEqual(chainMod.holdPast(on, { ...on, dailyCatchUp: true }, now), key('04:30'));
  assert.deepEqual(chainMod.holdPast(on, { ...on, odScheduleTime: '20:00' }, now), {}, '還沒到的照常');
  const midnight = new Date(2026, 11, 27, 0, 5);
  assert.deepEqual(chainMod.holdPast(off, { ...on, odScheduleTime: '23:50' }, midnight), { odLastScheduleKey: '2026-12-26 23:50' }, '剛過午夜：昨天深夜那次也不馬上開');
  assert.deepEqual(chainMod.holdPast(on, { ...on, theme: 'dark' }, now), {}, '沒動到定時就不管');
  const chain = { chainScheduleEnabled: true, chainScheduleTime: '04:30' };
  assert.deepEqual(chainMod.holdPast(chain, { ...chain, dailyCatchUp: true }, now), { chainLastScheduleKey: od.scheduleKey(now, '04:30') });
});

test('關機會不會影響後面的定時：3 小時內的、排隊中的才算；補跑看開始排隊的時間', () => {
  const s = { odScheduleEnabled: true, odScheduleTime: '23:30', meScheduleEnabled: true, meScheduleTime: '01:00', m7aScheduleEnabled: true, m7aScheduleTime: '05:30' };
  assert.deepEqual(chainMod.timersAfter(s, 'od', 23 * 60 + 30), ['終末地'], '跨過午夜');
  const now = new Date(2026, 11, 26, 12, 0);
  assert.deepEqual(chainMod.timersAfter({ ...s, m7aPendingAt: 5 }, 'od', 720, { live: true, now }), ['星鐵']);
  assert.deepEqual(chainMod.timersAfter(s, 'od', 720, { live: true, now }), []);
  assert.equal(chainMod.isLate({ odScheduleTime: '04:30' }, 'od', now), true);
  assert.equal(chainMod.isLate({ odScheduleTime: '23:50' }, 'od', new Date(2026, 11, 27, 0, 5)), false, '剛過午夜才開始的不算晚');
  assert.equal(chainMod.isLate({ odScheduleTime: '04:30', odPendingAt: new Date(2026, 11, 26, 4, 31).getTime() }, 'od', now), false, '準時但排隊排很久不算');
});

test('依序定時補跑：最後的一條龍只關遊戲；準時的照設定關機', async () => {
  for (const [time, opts] of [['04:30', { after: 'close' }], ['11:50', {}]]) {
    queue._reset();
    const h = setup({ power: { od: 'shutdown' }, unready: ['m7a', 'me'], settings: { chainScheduleEnabled: true, chainScheduleTime: time } });
    h.t = new Date(2026, 11, 26, 12, 0).getTime();
    await h.chain.startScheduled();
    await h.end('od'); await h.finished();
    assert.deepEqual(h.runs[0].opts, opts, time);
  }
});

test('依序定時準時跑，但還有別套自己的定時要跑：一條龍不關機並通知；手動按的照設定', async () => {
  const settings = { chainScheduleEnabled: true, chainScheduleTime: '04:30', chainSkip: 'me', meScheduleEnabled: true, meScheduleTime: '05:30' };
  for (const [manual, opts] of [[false, { after: 'close' }], [true, {}]]) {
    queue._reset();
    const h = setup({ power: { od: 'shutdown' }, unready: ['m7a', 'me'], settings });
    h.t = new Date(2026, 11, 26, 4, 31).getTime();
    await (manual ? h.chain.start(['od']) : h.chain.startScheduled());
    await h.end('od'); await h.finished();
    assert.deepEqual(h.runs[0].opts, opts);
    assert.equal(h.notices.some((n) => /後面還有終末地的定時/.test(n.body)), !manual);
  }
  const h = setup({ power: { m7a: 'Shutdown' }, unready: ['od', 'me'], settings: { ...settings, dailyCatchUp: true } });
  assert.deepEqual(h.chain.config().powerNote, { power: '關機', next: ['終末地'], catchUp: true });
});

test('依序定時排隊時電腦睡過：就算排隊的時間是準時的，最後的一條龍也只關遊戲', async () => {
  const h = setup({ power: { od: 'shutdown' }, unready: ['m7a', 'me'], settings: { chainScheduleEnabled: true, chainScheduleTime: '11:50' } });
  h.t = new Date(2026, 11, 26, 12, 0).getTime();
  await h.chain.startScheduled({ late: true });
  await h.end('od'); await h.finished();
  assert.deepEqual(h.runs[0].opts, { after: 'close' });
});

test('正在開遊戲、還沒交棒的那一套也算沒跑：這時關掉 ModHub 要能提醒', async () => {
  const left = [];
  let go;
  const gate = new Promise((r) => { go = r; });
  const one = { id: 'od', label: 'OneDragon 一條龍', preparing: () => false, ready: () => true, run: () => gate };
  const chain = createChain({ tools: { od: one }, emit: () => {}, list: async () => new Set(), sleep: async () => {}, remember: (x) => left.push(x) });
  await chain.start(['od']);
  await until(() => chain.status().current === 'od');
  assert.deepEqual(chain.left(), ['od']);
  assert.deepEqual(left.at(-1), ['od']);
  go();
  await until(() => !chain.left().length);
  assert.deepEqual(left.at(-1), []);
  await tick();
  chain.onRunEnd({ tool: 'od', summary: summaryOf(1), reason: 'complete' });
  await until(() => !chain.status().running);
});

test('三月七沒有開起來：算有問題，不能說都跑完了', async () => {
  const h = setup();
  h.chain.start(['m7a', 'od']);
  await h.end('m7a', null, 'nostart');
  await h.end('od');
  await until(() => !h.chain.status().running);
  assert.match(h.chain.status().summary, /沒有看到它啟動/);
  assert.equal(h.notices.at(-1).level, 'error');
});

test('結果存起來：跑完關機、重開後還看得到哪一套沒啟動；開始新的一輪就清掉；舊設定沒有這欄也能開', async () => {
  const saved = [];
  const tool = (id, run) => ({ id, label: id, preparing: () => false, powerAfter: () => '', run });
  const make = (last) => createChain({
    tools: { m7a: tool('m7a', async () => { throw new Error('權限詢問按了「否」'); }), od: tool('od', async () => {}) },
    emit: () => {}, list: async () => new Set(), sleep: async () => {}, last, saveLast: (v) => saved.push(v),
  });
  const a = make(undefined);
  assert.equal(a.status().summary, '');
  await a.start(['m7a', 'od']);
  await until(() => a.status().current === 'od');
  await tick();
  a.onRunEnd({ tool: 'od', summary: summaryOf(5), reason: 'complete' });
  await until(() => !a.status().running);
  assert.equal(saved[0], null);
  const last = JSON.parse(JSON.stringify(saved.at(-1)));
  assert.match(last.summary, /星鐵沒有啟動（權限詢問按了「否」）；絕區零成功 5 項/);
  const s = make(last).status();
  assert.deepEqual([s.running, s.attention, s.bad, s.at, s.summary], [false, true, true, last.at, last.summary]);
});

test('保底的逾時：睡眠不算，監看真的壞掉還是會停下來', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 0 });
  const chain = createChain({ tools: { od: { id: 'od', label: 'OneDragon', preparing: () => false, powerAfter: () => '', run: async () => {} } }, emit: () => {}, list: async () => new Set(), sleep: async () => {} });
  await chain.start(['od']);
  await until(() => chain.status().current === 'od');
  await tick();
  t.mock.timers.setTime(20 * 3600000);
  for (let i = 0; i < 60; i++) t.mock.timers.tick(60000);
  await tick();
  assert.equal(chain.status().running, true, '睡了 20 小時');
  for (let i = 0; i < 9 * 60; i++) t.mock.timers.tick(60000);
  await until(() => !chain.status().running);
  assert.match(chain.status().summary, /超過時間上限/);
});

test('換日前開始、換日後才結束：不算今天的，排隊中的定時照跑；按停止的還是算數', async () => {
  const day = (h, m) => new Date(2027, 0, 2, h, m).getTime();
  const round = async (stop) => {
    queue._reset();
    const at = [];
    const h = setup({ onStart: (t) => at.push(t) });
    h.t = day(3, 50);
    await h.chain.start(['m7a']);
    await until(() => h.runs.length === 1);
    h.t = day(4, 40);
    if (stop) h.chain.stop();
    await h.end('m7a');
    await h.finished();
    return at.at(-1);
  };
  const normal = await round(false);
  assert.ok(normal > day(3, 58) && normal < day(4, 0), '4 點前到點的算跑過了，4 點後的照跑');
  assert.ok(await round(true) >= day(4, 40));
});
