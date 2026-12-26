const test = require('node:test');
const assert = require('node:assert');
const h = require('../electron/records-history.cjs');

const ch = (begin, stars, extra = {}) => ({ key: 'moc', title: '忘卻之庭', period: '本期', name: `第${begin}期`, begin, end: '', hasData: true, summary: [{ label: '星數', value: String(stars) }, { label: '戰鬥次數', value: '12' }], floors: [], ...extra });

test('merge：只存有紀錄的期，同一期以新的為準，不存「本期／上期」', () => {
  let hist = h.merge({}, 'SRMI', '1', [ch('2026/11/01', 30), ch('2026/11/15', 33), { ...ch('2026/12/01', 0), hasData: false }], 1);
  hist = h.merge(hist, 'SRMI', '1', [ch('2026/11/15', 36)], 2);
  const e = Object.values(hist.SRMI['1']);
  assert.equal(e.length, 2);
  assert.equal(hist.SRMI['1']['moc|2026/11/15'].summary[0].value, '36');
  assert.equal(e[0].period, undefined);
});

test('list：新的在前，附上和前一期的差異', () => {
  const hist = h.merge({}, 'SRMI', '1', [ch('2026/11/01', 30), ch('2026/11/15', 36), ch('2026/12/01', 33)]);
  const [g] = h.list(hist, 'SRMI', '1');
  assert.deepEqual(g.entries.map((e) => e.begin), ['2026/12/01', '2026/11/15', '2026/11/01']);
  assert.deepEqual(g.entries[0].diff, { 星數: -3 });
  assert.deepEqual(g.entries[1].diff, { 星數: 6 });
  assert.equal(g.entries[2].diff, null);
});

test('每種挑戰最多留 MAX_PER_KEY 期；不同 UID 分開', () => {
  const many = Array.from({ length: h.MAX_PER_KEY + 5 }, (_, i) => ch(`2025/${String(i + 1).padStart(2, '0')}`, i));
  const hist = h.merge({}, 'SRMI', '1', many);
  assert.equal(Object.keys(hist.SRMI['1']).length, h.MAX_PER_KEY);
  assert.deepEqual(h.list(hist, 'SRMI', '2'), []);
});

test('num：取得第一個數字', () => {
  assert.equal(h.num('12 / 12'), 12);
  assert.equal(h.num('1,234'), 1234);
  assert.equal(h.num('S'), null);
});

test('時間換成秒再比：3 分 50 秒 → 4 分 10 秒是多 20 秒，不是多 1', () => {
  const { num } = require('../electron/records-history.cjs');
  assert.equal(num('4 分 10 秒') - num('3 分 50 秒'), 20);
  assert.equal(num('45 秒'), 45);
  assert.equal(num('前 9.18%'), 9.18);
  assert.equal(num('12 / 12'), 12);
});
