const test = require('node:test');
const assert = require('node:assert');
const { currentPools, gachaBrief, dailyBrief } = require('../electron/overview.cjs');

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
