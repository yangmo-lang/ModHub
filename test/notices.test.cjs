const test = require('node:test');
const assert = require('node:assert');
const { createNotices, someoneWatching } = require('../electron/notices.cjs');

function setup(opts = {}) {
  const balloons = [];
  let visible = false;
  const n = createNotices({ isVisible: () => visible, balloon: (...a) => balloons.push(a), now: () => 123, ...opts });
  return { n, balloons, show: (v) => { visible = v; } };
}

test('看不到主視窗時跳氣球並排隊；取出後清空', () => {
  const { n, balloons } = setup();
  n.notify({ title: '失敗', body: '原因', level: 'error' });
  assert.deepEqual(balloons, [['失敗', '原因', 'error']]);
  assert.deepEqual(n.take(), [{ title: '失敗', body: '原因', level: 'error', at: 123 }]);
  assert.deepEqual(n.take(), []);
});

test('主視窗看得到時不處理', () => {
  const { n, balloons, show } = setup();
  show(true);
  n.mark('od:error', { message: 'b' }); // 介面會依這個事件跳提示
  n.notify({ title: 'a', body: 'b' });
  assert.deepEqual(balloons, []);
  assert.deepEqual(n.take(), []);
});

test('最多保留 max 則（丟掉最舊的）；氣球失敗仍排隊', () => {
  const { n } = setup({ max: 2, balloon: () => { throw new Error('不支援'); } });
  for (const t of ['1', '2', '3']) n.notify({ title: t, body: '' });
  assert.deepEqual(n.take().map((x) => x.title), ['2', '3']);
});

test('replay: false 只跳氣球，不留著補看；gameId 會帶給畫面', () => {
  const { n, balloons } = setup();
  n.notify({ title: 'a', body: 'b', replay: false });
  n.notify({ title: 'c', body: 'd', gameId: 'SRMI' });
  assert.equal(balloons.length, 2);
  assert.deepEqual(n.take().map((x) => [x.title, x.gameId]), [['c', 'SRMI']]);
});

/** 視窗開著；seen = 焦點在 ModHub 而且有人在用 */
function opened(seen) {
  const h = { seen, pokes: 0, tick: null, balloons: [] };
  h.n = createNotices({ isVisible: () => true, isSeen: () => h.seen, balloon: (t) => h.balloons.push(t), poke: () => { h.pokes++; }, setIntervalImpl: (fn) => { h.tick = fn; return 1; }, clearIntervalImpl: () => { h.tick = null; } });
  return h;
}
const flush = () => new Promise((r) => setImmediate(r));

test('視窗開著但被遊戲蓋住：事件標 away（介面不跳），改用氣球並留著；人回來才請介面來拿', () => {
  const h = opened(false);
  assert.deepEqual(h.n.mark('daily:result', { fail: 1 }), { fail: 1, away: true });
  h.n.notify({ title: '1 項失敗', body: 'x' });
  assert.deepEqual(h.balloons, ['1 項失敗']);
  h.tick();
  assert.equal(h.pokes, 0, '還沒回來');
  h.seen = true; // 沒有 focus 事件也要發現
  h.tick();
  assert.equal(h.pokes, 1);
  assert.equal(h.n.take().length, 1);
  h.tick();
  assert.equal(h.tick, null, '拿走後就不再看');
});

test('人在看：有對應事件的只由介面提示；沒有的（這次跑完不關機）排進去馬上請介面來拿，不跳氣球', async () => {
  const h = opened(true);
  const p = { message: 'x' };
  assert.equal(h.n.mark('od:error', p), p);
  h.n.notify({ title: '沒有啟動', body: 'x' });
  assert.deepEqual([h.balloons, h.n.take(), h.pokes], [[], [], 0]);
  await flush();
  h.n.notify({ title: '這次跑完不關機', body: 'y' });
  assert.deepEqual([h.balloons, h.pokes, h.n.take().map((x) => x.title)], [[], 1, ['這次跑完不關機']]);
});

test('只送事件、沒有另外通知的手動失敗：人沒在看時補一則；有通知的不重複', async () => {
  const h = opened(false);
  h.n.mark('me:error', { message: 'MaaEnd 還開著', reason: 'manual' });
  await flush();
  h.n.mark('od:error', { message: 'x', reason: 'manual' });
  h.n.notify({ title: '自己通知的', body: 'x' });
  await flush();
  assert.deepEqual(h.balloons, ['終末地 MaaEnd：沒有啟動', '自己通知的']);
});

test('下載完成、失敗：視窗開著就不跳氣球，也不排進補看；依序執行途中的進度不算提示', () => {
  const h = opened(false);
  h.n.notify({ title: 'MOD 可以安裝了', body: '', hiddenOnly: true, replay: false });
  h.n.notify({ title: 'MOD 下載失敗', body: '', hiddenOnly: true });
  assert.deepEqual([h.balloons, h.n.take()], [[], []]);
  const going = { running: true };
  assert.equal(h.n.mark('daily:chain', going), going);
});

test('at：補說以前的事時用當時的時間', () => {
  const { n } = setup();
  n.notify({ title: 'a', body: 'b', at: 5 });
  assert.equal(n.take()[0].at, 5);
});

test('人在不在看：工具關掉遊戲後焦點自己落回來不算；動過滑鼠才算', () => {
  const at = 1e9;
  const o = (sinceFocus) => ({ focusedAt: at - sinceFocus * 1000, idleLimit: 180, now: at });
  assert.equal(someoneWatching({ locked: false, idleSeconds: 1 }, o(0.1)), false);
  assert.equal(someoneWatching({ locked: false, idleSeconds: 15 }, o(14)), false);
  assert.equal(someoneWatching({ locked: false, idleSeconds: 0 }, o(14)), true);
  assert.equal(someoneWatching({ locked: false, idleSeconds: 60 }, o(3600)), true);
  assert.equal(someoneWatching({ locked: false, idleSeconds: 200 }, o(3600)), false);
  assert.equal(someoneWatching({ locked: true, idleSeconds: 0 }, o(3600)), false);
  assert.equal(someoneWatching(null, o(0)), true);
});

test('隔天以後才講的氣球要寫日期', () => {
  const said = [];
  const now = new Date(2027, 0, 2, 9, 0).getTime();
  const n = createNotices({ isVisible: () => false, balloon: (_t, body) => said.push(body), now: () => now });
  n.notify({ title: 'a', body: '失敗', at: new Date(2026, 11, 30, 4, 52).getTime() });
  n.notify({ title: 'b', body: '失敗', at: new Date(2027, 0, 2, 4, 52).getTime() });
  assert.deepEqual(said, ['12/30 04:52 失敗', '失敗']);
});
