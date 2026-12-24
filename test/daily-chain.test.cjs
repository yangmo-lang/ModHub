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

function setup({ power = {}, fail = {}, procs = () => [], onSleep } = {}) {
  const h = { t: 0, runs: [], events: [], notices: [], sleeps: [] };
  const tool = (id, label) => ({
    id, label,
    preparing: () => false,
    powerAfter: () => power[id] || '',
    run: async (reason, opts) => {
      h.runs.push({ id, reason, opts, at: h.t });
      if (fail[id]) throw new Error(fail[id]);
    },
  });
  h.chain = createChain({
    tools: { m7a: tool('m7a', '三月七小助手'), od: tool('od', 'OneDragon 一條龍'), me: tool('me', 'MaaEnd') },
    emit: (ch, s) => h.events.push([ch, s]),
    notify: (n) => h.notices.push(n),
    list: async () => new Set(procs(h)),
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
  assert.deepEqual(h.notices, [{ title: '自動每日都跑完了', body: '星鐵沒有執行紀錄；絕區零成功 3 項、失敗 2 項、沒執行 1 項；終末地沒有啟動（MaaEnd 已經開著）', level: 'error' }]);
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
  t = queue.MAX_WAIT_MS + 1;
  await s.tick();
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
  const power = { m7a: '' };
  const h = setup({ power, fail: {} });
  power.m7a = 'Logoff'; // 排好順序之後才改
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
