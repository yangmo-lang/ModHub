const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createReminders, nextAt } = require('../electron/reminders.cjs');
const { endfieldNote } = require('../electron/records/endfield.cjs');

const MIN = 60000;
const NOW = new Date(2027, 0, 2, 12, 0).getTime();
function setup(t, { notes = {}, daily = {}, on = true, ud } = {}) {
  const dir = ud || fs.mkdtempSync(path.join(os.tmpdir(), 'mh-remind-'));
  if (!ud) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = { ud: dir, notes, reads: 0, said: [], settings: { remindEnabled: on } };
  h.r = createReminders({
    userData: () => dir, getSettings: () => h.settings, t: (s) => s, dailyTime: (g) => daily[g] || '',
    readNotes: async () => { h.reads++; return typeof h.notes === 'function' ? h.notes() : h.notes; }, notify: (n) => h.said.push(`${n.title}：${n.body}`),
  });
  return h;
}
const hsr = (fullAt, more) => ({ loggedIn: true, stamina: { label: '開拓力', cur: 100, max: 300, fullAt }, ...more });

test('關著時不讀也不提醒', async (t) => {
  const h = setup(t, { on: false, notes: { SRMI: hsr(NOW) } });
  await h.r.tick(NOW);
  assert.deepEqual([h.reads, h.said], [0, []]);
});

test('快滿時提醒一次；重開不重複；用掉再滿才會再提醒', async (t) => {
  const h = setup(t, { notes: { SRMI: hsr(NOW + 150 * MIN) } });
  for (let m = 0; m < 90; m++) await h.r.tick(NOW + m * MIN);
  assert.deepEqual([h.reads, h.said], [1, []]);
  for (let m = 90; m < 200; m++) await h.r.tick(NOW + m * MIN);
  assert.deepEqual(h.said, ['星鐵提醒：開拓力快滿了（14:30 滿）']);
  const again = setup(t, { ud: h.ud, notes: { SRMI: hsr(NOW + 150 * MIN) } });
  await again.r.tick(NOW + 140 * MIN);
  assert.deepEqual(again.said, []);
  again.notes = { SRMI: hsr(NOW + 1000 * MIN) };
  await again.r.tick(NOW + 400 * MIN);
  again.notes = { SRMI: { ...hsr(null), stamina: { label: '開拓力', cur: 300, max: 300, fullAt: null } } };
  await again.r.tick(NOW + 1100 * MIN);
  assert.deepEqual(again.said, ['星鐵提醒：開拓力已經滿了']);
});

test('提醒前再讀一次：已經用掉就不提醒；讀不到也不猜', async (t) => {
  const h = setup(t, { notes: { SRMI: hsr(NOW + 90 * MIN) } });
  await h.r.tick(NOW);
  h.notes = { SRMI: hsr(NOW + 2000 * MIN) };
  await h.r.tick(NOW + 31 * MIN);
  assert.deepEqual([h.reads, h.said], [2, []]);
  const off = setup(t, { notes: { SRMI: { ...hsr(NOW), stale: { at: 1 } }, GIMI: { loggedIn: true, error: 'x' }, ZZMI: { loggedIn: false } } });
  for (let m = 0; m < 600; m++) await off.r.tick(NOW + m * MIN);
  assert.deepEqual(off.said, []);
  assert.ok(off.reads <= 9, `一直讀不到不能一直打：${off.reads}`);
});

test('滿之前定時自動每日會跑就不提醒體力；派遣照樣提醒', async (t) => {
  const note = hsr(NOW + 50 * MIN, { expeditions: { done: 4, total: 4, nextAt: null } });
  const h = setup(t, { notes: { SRMI: note, ZZMI: hsr(NOW + 50 * MIN) }, daily: { SRMI: '12:30', ZZMI: '04:30' } });
  await h.r.tick(NOW);
  assert.deepEqual(h.said, ['星鐵提醒：派遣已完成，可以領取了', '絕區零提醒：開拓力快滿了（12:50 滿）']);
  // 12:30 開跑，還在跑的時候不提醒；跑完一小時還是滿的才提醒
  for (let m = 1; m < 85; m++) await h.r.tick(NOW + m * MIN);
  assert.equal(h.said.filter((x) => x.includes('星鐵提醒：開拓力')).length, 0);
  for (let m = 85; m < 120; m++) await h.r.tick(NOW + m * MIN);
  assert.equal(h.said.filter((x) => x.includes('星鐵提醒：開拓力')).length, 1);
  assert.equal(nextAt('04:30', NOW), new Date(2027, 0, 3, 4, 30).getTime());
});

test('卡池剩不到一天：同時結束的一起講，只講一次', async (t) => {
  const h = setup(t);
  fs.mkdirSync(path.join(h.ud, 'codex'));
  const end = NOW + 20 * 60 * MIN;
  const pool = (name, e) => ({ type: '角色', name, start: 1, end: e, items: [{ name }] });
  fs.writeFileSync(path.join(h.ud, 'codex', 'GIMI.json'), JSON.stringify({ preview: { pools: [pool('胡桃', end), pool('夜蘭', end), pool('甘雨', end + 90 * 60 * MIN)] } }));
  for (let m = 0; m < 120; m++) await h.r.tick(NOW + m * MIN);
  assert.deepEqual(h.said, ['原神卡池快結束了：胡桃、夜蘭：剩 20 小時']);
});

test('一直縮在系統匣：看過圖鑑的遊戲每天更新一次卡池，失敗隔 6 小時再試', async (t) => {
  const h = setup(t);
  fs.mkdirSync(path.join(h.ud, 'codex'));
  fs.writeFileSync(path.join(h.ud, 'codex', 'GIMI.json'), JSON.stringify({ fetchedAt: NOW - 25 * 60 * MIN, preview: { pools: [] } }));
  const asked = [];
  const r = createReminders({ userData: () => h.ud, getSettings: () => ({ remindEnabled: true }), readNotes: async () => ({}), notify() {}, t: (s) => s, refreshPools: async (g) => { asked.push(g); throw new Error('offline'); } });
  for (let m = 0; m < 8 * 60; m += 5) await r.tick(NOW + m * MIN);
  assert.deepEqual(asked, ['GIMI', 'GIMI']);
});

test('終末地名片 → 理智便籤', () => {
  const d = { dungeon: { curStamina: '120', maxStamina: '240', maxTs: String(NOW / 1000 + 3600) }, dailyMission: { dailyActivation: 60, maxDailyActivation: 100 } };
  assert.deepEqual(endfieldNote(d, NOW), { gameId: 'EFMI', at: NOW, stamina: { label: '理智', cur: 120, max: 240, fullAt: NOW + 3600000 }, items: [{ label: '每日活躍', value: '60/100', done: false }], expeditions: null });
  assert.equal(endfieldNote({ dungeon: { curStamina: 240, maxStamina: 240, maxTs: 0 } }, NOW).stamina.fullAt, null);
  assert.deepEqual(endfieldNote({ dungeon: { curStamina: 200, maxStamina: 240, maxTs: NOW / 1000 - 5 } }, NOW).stamina, { label: '理智', cur: 240, max: 240, fullAt: null });
  assert.throws(() => endfieldNote({ dungeon: { curStamina: 200, maxStamina: 240 } }, NOW), /理智/, '沒說何時滿，不能當成已滿');
  assert.throws(() => endfieldNote({}), /理智/);
});
