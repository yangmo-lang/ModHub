const test = require('node:test');
const assert = require('node:assert');
const { createNotices } = require('../electron/notices.cjs');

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
