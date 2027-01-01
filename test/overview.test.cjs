const test = require('node:test');
const assert = require('node:assert');
const { currentPools, gachaBrief, dailyBrief, challengeBrief } = require('../electron/overview.cjs');

// 戰績的時間字串是當地時間
const at = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const ch = (key, more) => ({ key, title: key, period: '本期', hasData: false, summary: [], floors: [], ...more });

test('challengeBrief：已打、沒打、已換期；只取本期', () => {
  const t = new Date(2026, 11, 5, 12).getTime();
  const r = challengeBrief({
    fetchedAt: 7, role: { uid: '800000001', name: '開拓者' },
    challenges: [
      ch('moc', { end: at(t + 5 * 86400000), hasData: true, summary: [{ label: '空', value: '' }, { label: '星數', value: '33' }] }),
      ch('moc', { period: '上期', end: at(t - 86400000), hasData: true }),
      ch('pf', { end: at(t + 3600000 * 30) }),
      ch('as', { end: at(t - 60000), hasData: true }),
    ],
  }, t);
  assert.equal(r.fetchedAt, 7);
  assert.deepEqual(r.items.map((x) => [x.key, x.state, x.daysLeft, x.highlight]), [
    ['moc', 'done', 5, '星數 33'], ['pf', 'todo', 2, ''], ['as', 'ended', 0, ''],
  ]);
  assert.equal(r.items[0].end, t + 5 * 86400000);
  assert.doesNotMatch(JSON.stringify(r), /800000001|開拓者/);
});

test('challengeBrief：剩餘時間邊界', () => {
  const t = new Date(2026, 11, 5, 12).getTime();
  const one = (ms) => challengeBrief({ challenges: [ch('a', { end: at(t + ms) })] }, t).items[0];
  assert.equal(one(86400000).daysLeft, 1);
  assert.equal(one(86400000).hoursLeft, undefined);
  assert.equal(one(86400000 - 60000).hoursLeft, 24);
  assert.equal(one(60000).hoursLeft, 1);
  assert.equal(one(86400000 + 60000).daysLeft, 2);
  assert.equal(one(0).state, 'ended');
});

test('challengeBrief：壞資料略過，沒有本期項目回 null', () => {
  assert.equal(challengeBrief(undefined), null);
  assert.equal(challengeBrief({ challenges: 'x' }), null);
  assert.equal(challengeBrief({ challenges: [] }), null);
  assert.equal(challengeBrief({ challenges: [null, ch('a', { end: '' }), ch('b', { end: '不知道' }), ch('c', { period: '上期', end: '2999/1/1' })] }), null);
  const r = challengeBrief({ challenges: [ch('a', { end: '2999-01-01', summary: null })] });
  assert.equal(r.items[0].highlight, '');
  assert.equal(r.fetchedAt, null);
});

const DAY = 86400000;
const now = Date.UTC(2026, 11, 5);

test('currentPools：進行中的依結束時間排，接著是即將開始的；過期與未公布的略過', () => {
  const preview = {
    pools: [
      { type: '角色卡池', name: 'B', start: now - DAY, end: now + 10 * DAY, items: [{ name: '流螢', up: true }] },
      { type: '角色卡池', name: 'A', start: now - DAY, end: now + 2.5 * DAY, items: [] },
      { type: '角色卡池', name: '舊', start: now - 30 * DAY, end: now - DAY },
      { type: '角色卡池', name: '下期', start: now + 11 * DAY, end: now + 30 * DAY },
      { type: '角色卡池', name: '未公布', start: now + 40 * DAY, end: now + 60 * DAY, unannounced: true },
    ],
  };
  const r = currentPools(preview, now);
  assert.deepEqual(r.map((p) => p.name), ['A', 'B', '下期']);
  assert.equal(r[0].daysLeft, 3);
  assert.equal(r[2].upcoming, true);
  assert.deepEqual(r[1].items, [{ name: '流螢', icon: null }]);
  assert.deepEqual(currentPools(null, now), []);
});

test('currentPools：最後一天給小時數', () => {
  const now = Date.now();
  const one = (left) => currentPools({ pools: [{ type: 'x', name: 'y', start: now - 1, end: now + left, items: [] }] }, now)[0];
  assert.equal(one(3600000).hoursLeft, 1);
  assert.equal(one(86400000).hoursLeft, undefined);
});

test('gachaBrief：只列有保底上限、抽過的卡池', () => {
  const b = gachaBrief({
    account: { uid: '800', name: '開拓者' }, updatedAt: 1,
    summary: { total: 120, pools: [
      { label: '角色活動躍遷', pity: 42, pityMax: 90, total: 100, banner: null },
      { label: '新手', pity: 0, pityMax: 50, total: 0 },
      { label: '其他', pity: 3, pityMax: null, total: 20 },
    ] },
  });
  assert.equal(b.uid, '800');
  assert.deepEqual(b.pools, [{ label: '角色活動躍遷', pity: 42, pityMax: 90, banner: null }]);
  assert.equal(gachaBrief(null), null);
});

test('dailyBrief：各遊戲的定時設定', () => {
  assert.deepEqual(dailyBrief('ZZMI', { odScheduleEnabled: true, odScheduleTime: '06:00', odLastScheduleKey: '2026-12-05 06:00' }),
    { tool: '一條龍', scheduled: true, time: '06:00', lastRunDate: '', lastKey: '2026-12-05 06:00' });
  assert.equal(dailyBrief('SRMI', {}).time, '05:30');
  assert.equal(dailyBrief('GIMI', {}), null);
});

test('dailyBrief：帶上這次執行的結果數字', () => {
  const r = dailyBrief('ZZMI', {}, { startedAt: 5, ok: 1, fail: 2, tasks: [{ status: 'ok' }, { status: 'fail' }, { status: 'fail' }, { status: 'notrun' }] }).result;
  assert.deepEqual(r, { startedAt: 5, ok: 1, fail: 2, notrun: 1, none: false, running: false });
  // 工具中途被關掉，紀錄停在「執行中」：沒在監看就算沒跑完，不能說今天完成了
  const stuck = { startedAt: 5, ok: 1, fail: 0, tasks: [{ status: 'ok' }, { status: 'running' }] };
  assert.equal(dailyBrief('ZZMI', {}, stuck).result.notrun, 1);
  assert.equal(dailyBrief('ZZMI', {}, { ...stuck, watching: true }).result.notrun, 0);
});

test('dailyBrief：被依序執行接手時用依序的時間與順位', () => {
  const b = dailyBrief('ZZMI', { odScheduleTime: '06:00', chainLastScheduleKey: 'k' }, null, false, { time: '04:30', position: 2 });
  assert.deepEqual([b.scheduled, b.time, b.lastKey, b.chain], [true, '04:30', 'k', 2]);
});
