// 自動每日的執行結果（daily-result.cjs）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const d = require('../electron/daily-result.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-result-'));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const at = (h, m = 0, day = 24) => new Date(2026, 11, day, h, m).getTime();

/** records: { appId: [status, 時間ms] | '壞掉的內容' | null }；清單上的任務都啟用，off 除外 */
function odRoot(records, { idx = [1], off = [] } = {}) {
  const root = tmp();
  write(path.join(root, 'config', 'one_dragon.yml'), `instance_list:\n${idx.map((i) => `- idx: ${i}\n  name: 帳號${i}\n  active: ${i === idx[0]}\n`).join('')}`);
  for (const i of idx) {
    const dir = path.join(root, 'config', String(i).padStart(2, '0'));
    write(path.join(dir, 'one_dragon', '_group.yml'), `app_list:\n${[...Object.keys(records), ...off].map((id) => `- app_id: ${id}\n  enabled: ${!off.includes(id)}\n`).join('')}`);
    for (const [id, r] of Object.entries(records)) {
      if (r == null) continue;
      write(path.join(dir, 'app_run_record', `${id}.yml`), typeof r === 'string' ? r : `run_status: ${r[0]}\nrun_time_float: ${r[1] / 1000}\n${r[2] ?? (id === 'intel_board' ? 'progress_complete: true\n' : '')}`);
    }
  }
  return root;
}
const statuses = (r) => Object.fromEntries(r.tasks.map((t) => [t.id, t.status]));

test('OneDragon：各種狀態、壞掉或不存在的紀錄、停用的任務不算', () => {
  const root = odRoot({
    email: [1, at(5, 1)], coffee: [2, at(5, 2)], charge_plan: [3, at(5, 3)], intel_board: [1, at(5, 0, 22)],
    city_fund: [2, at(5, 0, 23)], ridu_weekly: [0, at(5, 4)], random_play: 'run_status: [', daily_signin: null,
  }, { off: ['lost_void'] });
  const r = d.summarizeOd(root, { since: at(5) });
  assert.deepEqual(statuses(r), { email: 'ok', coffee: 'fail', charge_plan: 'running', intel_board: 'already', city_fund: 'notrun', ridu_weekly: 'notrun', random_play: 'notrun', daily_signin: 'notrun' });
  assert.deepEqual([r.tool, r.ok, r.fail, r.failed, r.finished], ['od', 1, 1, ['咖啡店'], false]);
});

test('OneDragon：since 的意義（0 = 最新紀錄那天零點；之後沒有紀錄 = none；完全沒紀錄 = null）', () => {
  const root = odRoot({ email: [2, at(5, 1)], intel_board: [1, at(5, 0, 22)] });
  const r = d.summarizeOd(root);
  assert.equal(r.startedAt, at(5, 1), '沒有開始時間就用第一筆紀錄的時間');
  assert.deepEqual(statuses(r), { email: 'fail', intel_board: 'already' });
  const none = d.summarizeOd(root, { since: at(6) });
  assert.deepEqual([none.none, none.tasks, none.startedAt], [true, [], at(6)]);
  assert.equal(d.summarizeOd(odRoot({ email: null })), null);
  assert.equal(d.summarizeOd(''), null);
  assert.equal(d.summarizeOd(path.join(tmp(), 'nope')), null);
});

test('OneDragon：之後直接從 OneDragon 跑過，看新的那一天；跨凌晨 4 點的同一次不受影響', () => {
  const own = odRoot({ email: [1, at(9, 0, 25)], coffee: [2, at(9, 30, 25)] });
  assert.equal(d.summarizeOd(own, { since: at(5) }).startedAt, at(5), '監看時照舊');
  const r = d.summarizeOd(own, { since: at(5), ownRuns: true });
  assert.deepEqual([r.startedAt, statuses(r).email, statuses(r).coffee], [at(9, 0, 25), 'ok', 'fail']);
  const cross = odRoot({ email: [1, at(3, 50)], coffee: [1, at(4, 20)] });
  assert.equal(d.summarizeOd(cross, { since: at(3, 40), ownRuns: true }).startedAt, at(3, 40));
});

test('OneDragon：指定多個帳號實例時名稱加上實例名稱', () => {
  const root = odRoot({ email: [1, at(5)] }, { idx: [1, 2] });
  assert.deepEqual(d.summarizeOd(root, { odInstance: '1,2' }).tasks.map((t) => t.name), ['帳號1：郵件', '帳號2：郵件']);
});

test('OneDragon：沒指定帳號實例時和一條龍一樣看全部；第二個還沒跑就不算跑完', () => {
  const root = odRoot({ email: [1, at(5)] }, { idx: [1, 2, 3] });
  const cfg = (extra) => write(path.join(root, 'config', 'one_dragon.yml'), `${extra}instance_list:\n- {idx: 1, name: 甲, active: true, active_in_od: true}\n- {idx: 2, name: 乙, active: false, active_in_od: true}\n- {idx: 3, name: 丙, active: false, active_in_od: false}\n`);
  cfg('');
  fs.rmSync(path.join(root, 'config', '02', 'app_run_record'), { recursive: true });
  const r = d.summarizeOd(root, { since: at(4, 59) });
  assert.deepEqual([r.tasks.map((t) => `${t.name} ${t.status}`), r.finished], [['甲：郵件 ok', '乙：郵件 notrun'], false]);
  cfg('instance_run: 仅运行当前\n');
  assert.deepEqual([d.summarizeOd(root, { since: at(4, 59) }).tasks.length, d.summarizeOd(root, { since: at(4, 59) }).finished], [1, true]);
});

test('OneDragon：昨天成功、今天沒輪到的每日任務是「沒執行」，不能當成已完成', () => {
  const r = d.summarizeOd(odRoot({ email: [1, at(5, 1)], coffee: [1, at(5, 0, 23)] }), { since: at(5) });
  assert.deepEqual(statuses(r), { email: 'ok', coffee: 'notrun' });
  assert.equal(d.odComplete(r), false);
  assert.match(d.noticeOf(r).title, /1 項沒有執行/);
});

test('OneDragon：遊戲日凌晨 4 點換日、每週任務週一換週', () => {
  // 24 日 01:00 跑過（還是 23 日的遊戲日），24 日 05:00 再跑 → 要重做
  assert.deepEqual(statuses(d.summarizeOd(odRoot({ email: [1, at(1)], coffee: [1, at(5, 1)] }), { since: at(5) })), { email: 'notrun', coffee: 'ok' });
  // 2026-12-21 是週一：20 日（上週日）完成的週常不算，21 日的算
  assert.equal(statuses(d.summarizeOd(odRoot({ intel_board: [1, at(12, 0, 20)], email: [1, at(5, 1)] }), { since: at(5) })).intel_board, 'notrun');
  assert.equal(statuses(d.summarizeOd(odRoot({ intel_board: [1, at(12, 0, 21)], email: [1, at(5, 1)] }), { since: at(5) })).intel_board, 'already');
});

test('OneDragon：同一天再跑一次、全部早就完成時不算「沒有紀錄」，也不發通知', () => {
  const r = d.summarizeOd(odRoot({ email: [1, at(5, 1)], intel_board: [1, at(5, 0, 22)] }), { since: at(8) });
  assert.equal(r.none, undefined);
  assert.deepEqual(statuses(r), { email: 'already', intel_board: 'already' });
  assert.equal(d.odComplete(r), true);
  assert.equal(d.noticeOf(r), null);
});

const iso = (ms) => new Date(ms).toISOString();
const log = (type, taskId, name) => ({ type, taskId, message: `任務: ${name}`, timestamp: iso(at(5, 1)) });
const run = (start, extra = {}) => ({ startedAt: iso(start), endedAt: iso(start + 60000), result: 'failed', logs: [log('info', 1, '🤝拜訪好友'), log('success', 1, '🤝拜訪好友')], ...extra });
function meRoot(runs) {
  const root = tmp();
  write(path.join(root, 'history', 'abc.json'), JSON.stringify(runs));
  return root;
}

test('MaaEnd：取最新一次、去掉表情符號、中斷與沒輪到的任務、忽略 focus / agent', () => {
  const latest = run(at(5), {
    endedAt: undefined,
    tasks: [{ maaTaskId: 1, name: '🤝拜訪好友' }, { maaTaskId: 2, name: '⚔️協議空間' }, { maaTaskId: 3, name: '🛍️信用點購物' }, { maaTaskId: 4, name: '❌關閉遊戲（PC）' }],
    logs: [log('info', 1, '🤝拜訪好友'), log('success', 1, '🤝拜訪好友'), log('info', 2, '⚔️協議空間'), log('error', 2, '⚔️協議空間'),
      log('info', 3, '🛍️信用點購物'), log('focus', 4, 'x'), log('agent', 4, 'y')],
  });
  const root = meRoot([latest, run(at(5, 0, 20))]);
  const r = d.summarizeMe(root);
  assert.deepEqual(r.tasks.map((t) => [t.name, t.status, Boolean(t.interrupted)]), [
    ['拜訪好友', 'ok', false], ['協議空間', 'fail', false], ['信用點購物', 'notrun', true], ['關閉遊戲（PC）', 'notrun', false]]);
  assert.deepEqual([r.ok, r.fail, r.failed, r.finished, r.startedAt], [1, 1, ['協議空間'], false, at(5)]);
});

test('MaaEnd：since 允許幾秒誤差；之後沒有執行 = none；沒有紀錄 = null；檔案更新後重讀', () => {
  const root = meRoot([run(at(5))]);
  assert.equal(d.summarizeMe(root, { since: at(5) + 3000 }).ok, 1);
  assert.equal(d.summarizeMe(root, { since: at(6) }).none, true);
  assert.equal(d.summarizeMe(tmp()), null);
  write(path.join(root, 'history', 'abc.json'), JSON.stringify([run(at(5)), run(at(6))]));
  assert.equal(d.summarizeMe(root, { since: at(6) }).startedAt, at(6));
  write(path.join(root, 'history', 'abc.json'), '{ 壞掉');
  assert.equal(d.summarizeMe(root), null);
});

/** 假的計時器與時鐘：step() 等於過了 30 秒 */
function harness({ summaries, checks = [], isComplete = (s) => Boolean(s?.finished) }) {
  let t = 0;
  const timers = new Map();
  let ids = 0;
  const ended = [];
  const w = d.createWatcher({
    read: () => (summaries.length > 1 ? summaries.shift() : summaries[0]),
    check: async () => (checks.length > 1 ? checks.shift() : checks[0] ?? null),
    isComplete,
    onEnd: (s, reason) => ended.push(reason),
    now: () => t,
    setIntervalImpl: (fn) => { timers.set(++ids, fn); return ids; },
    clearIntervalImpl: (id) => timers.delete(id),
  });
  const step = async (ms = d.POLL_MS) => {
    t += ms;
    for (const fn of [...timers.values()]) fn();
    await new Promise((r) => setImmediate(r));
  };
  return { w, step, ended, timers };
}

test('監看：紀錄完整就結束', async () => {
  const h = harness({ summaries: [{ finished: false }, { finished: true }] });
  h.w.start(0);
  await h.step();
  await h.step();
  assert.deepEqual(h.ended, ['complete']);
  assert.equal(h.timers.size, 0);
});

test('監看：程序出現過、連續兩次查不到才結束；tasklist 查詢失敗不算', async () => {
  const h = harness({ summaries: [{ finished: false }], checks: [false, false, true, false, null, false, false] });
  h.w.start(0);
  for (let i = 0; i < 6; i++) await h.step();
  assert.deepEqual(h.ended, [], '還沒出現過、中間查不到都不算結束');
  await h.step();
  assert.deepEqual(h.ended, ['exited']);
});

test('監看：超過 4 小時結束；重新開始取代舊的；stop 停止', async () => {
  const h = harness({ summaries: [{ finished: false }] });
  h.w.start(0);
  h.w.start(1);
  assert.equal(h.timers.size, 1);
  for (let i = 0; i < 4 * 3600000 / d.POLL_MS; i++) await h.step(); // 一次跳 4 小時會當成電腦睡著
  assert.deepEqual(h.ended, ['timeout']);
  h.w.start(2);
  h.w.stop();
  assert.equal(h.timers.size, 0);
  assert.equal(h.w.active(), false);
});

test('processCheck：查不到回傳 null', async () => {
  const check = (set) => d.processCheck((n) => n === 'maaend.exe', async () => set)();
  assert.equal(await check(null), null);
  assert.equal(await check(new Set(['maaend.exe'])), true);
  assert.equal(await check(new Set()), false);
});

test('通知：失敗、沒執行、沒紀錄；全部成功不通知', () => {
  const base = { tool: 'od', ok: 0, fail: 0, failed: [], tasks: [] };
  const failed = ['錄像店營業', '咖啡店', '每日簽到', '郵件'];
  assert.deepEqual(d.noticeOf({ ...base, fail: 4, failed, tasks: failed.map((name) => ({ name, status: 'fail' })) }),
    { title: '絕區零一條龍：4 項失敗', body: '錄像店營業、咖啡店、每日簽到…等 4 項', level: 'error' });
  assert.equal(d.noticeOf({ ...base, tasks: [{ name: '郵件', status: 'notrun' }] }).title, '絕區零一條龍：1 項沒有執行');
  assert.match(d.noticeOf({ ...base, tool: 'me', none: true }).title, /沒有執行紀錄/);
  assert.equal(d.noticeOf({ ...base, tasks: [{ name: '郵件', status: 'ok' }] }), null);
});

test('reporter 送出結果並通知', () => {
  const sent = [];
  const notices = [];
  const ctx = { emit: (c, p) => sent.push([c, p]), notify: (n) => notices.push(n) };
  d.reporter(ctx, 'me', () => 123)(null, 'timeout');
  assert.deepEqual([sent[0][0], sent[0][1].none, sent[0][1].startedAt, sent[0][1].reason], ['daily:result', true, 123, 'timeout']);
  assert.equal(notices.length, 1);
});

test('依序執行中：每一套只更新畫面，不各自通知', () => {
  const sent = [];
  const notices = [];
  d.reporter({ emit: (_c, p) => sent.push(p), notify: (n) => notices.push(n), chainBusy: () => true }, 'od', () => 5)(null, 'exited');
  assert.deepEqual([sent[0].chain, sent[0].none, notices.length], [true, true, 0]);
});

test('一條龍跑到一半：好幾項失敗、沒有任何成功才算卡住', () => {
  const s = (ok, fail, finished = false) => ({ ok, fail, finished });
  assert.equal(d.odStuck(s(0, 3)), true);
  assert.equal(d.odStuck(s(0, 2)), false);
  assert.equal(d.odStuck(s(1, 5)), false, '有成功的就不是整輪卡住');
  assert.equal(d.odStuck(s(0, 8, true)), false, '已經跑完改由結果通知');
  assert.equal(d.odStuck(null), false);
});

test('監看：還沒結束時每次把讀到的結果交給 onTick', async () => {
  const seen = [];
  let fire;
  const w = d.createWatcher({
    read: () => ({ finished: seen.length > 0 }), check: async () => null, isComplete: (s) => s.finished,
    onTick: (s) => seen.push(s), onEnd: () => seen.push('end'),
    setIntervalImpl: (fn) => { fire = fn; return {}; }, clearIntervalImpl: () => {},
  });
  w.start(1);
  await fire();
  await new Promise((r) => setImmediate(r));
  await fire();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, [{ finished: false }, 'end']);
});

test('三月七：讀 userdata\\logs\\runs 最新一筆，帶出失敗原因；子紀錄與壞檔略過', () => {
  const root = tmp();
  const rec = (id, hour, extra) => write(path.join(root, 'userdata', 'logs', 'runs', `${id}.json`), JSON.stringify({
    schema: 1, run_id: id, task: 'daily', started_at: iso(at(hour)), ended_at: iso(at(hour, 5)), status: 'success', ...extra,
  }));
  assert.equal(d.summarizeM7a(root), null);
  rec('20261224-050000-a', 5, {});
  rec('20261224-060000-b', 6, { status: 'failed', error: '啟動遊戲失敗' });
  rec('20261224-070000-c', 7, { parent_run_id: 'x' });
  write(path.join(root, 'userdata', 'logs', 'runs', '20261224-080000-d.json'), '{');
  const r = d.summarizeM7a(root);
  assert.equal(r.fail, 1);
  assert.equal(r.finished, true);
  assert.deepEqual(r.failed, ['每日實訓']);
  assert.equal(r.error, '啟動遊戲失敗');
  assert.match(d.noticeOf(r).body, /啟動遊戲失敗/);
  assert.equal(d.summarizeM7a(root, { since: at(9) }), null, '沒有紀錄不當成失敗');
  rec('20261224-090000-e', 9, { status: 'running', ended_at: null });
  assert.equal(d.summarizeM7a(root, { since: at(9) }).finished, false);
  rec('20261224-090000-e', 9, { status: 'stopped' });
  assert.equal(d.summarizeM7a(root).tasks[0].status, 'notrun');
});

test('一條龍：惡名狩獵還沒到設定的開始日是「今天不用跑」，不算沒執行', () => {
  const mk = (weekday) => {
    const root = odRoot({ email: [1, at(5, 1, 22)], notorious_hunt: [1, at(5, 0, 18)] });
    write(path.join(root, 'config', '01', 'one_dragon', 'notorious_hunt.yml'), `weekly_challenge_start_weekday: ${weekday}\n`);
    return root;
  };
  const file = require('../electron/onedragon-apps.cjs').appFile('R', 1, 'notorious_hunt');
  const root = mk(5);
  write(path.join(root, path.relative('R', file)), 'weekly_challenge_start_weekday: 5\n');
  // 2026-12-22 是週二，開始日設週五
  const r = d.summarizeOd(root, { since: at(5, 0, 22) });
  assert.equal(statuses(r).notorious_hunt, 'skip');
  assert.equal(d.odComplete(r), true);
  assert.equal(d.noticeOf(r), null);
  write(path.join(root, path.relative('R', file)), 'weekly_challenge_start_weekday: 2\n');
  assert.equal(statuses(d.summarizeOd(root, { since: at(5, 0, 22) })).notorious_hunt, 'notrun', '到了開始日就要跑');
});

test('監看：工具一開就關掉（從沒看到程序、也沒紀錄），過一段時間就回報，不會掛著「執行中」幾小時', async () => {
  const h = harness({ summaries: [{ none: true }], checks: [false] });
  h.w.start(1);
  await h.step(9 * 60000);
  assert.deepEqual(h.ended, []);
  await h.step(60000);
  await h.step();
  assert.deepEqual(h.ended, ['exited']);
});

test('監看：從沒看到程序但紀錄有在進展，不因此提早結束', async () => {
  const h = harness({ summaries: [{ finished: false, tasks: [] }], checks: [false] });
  h.w.start(1);
  await h.step(20 * 60000);
  await h.step();
  await h.step();
  assert.deepEqual(h.ended, []);
  h.w.stop();
});

test('MaaEnd：「匯入藍圖」的紀錄不算每日的結果和連續失敗；imports 只看匯入', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-meimp-'));
  fs.mkdirSync(path.join(root, 'history'));
  const at = new Date(2026, 11, 20, 12).getTime();
  const run = (offset, name, type, ended = true) => {
    const ts = new Date(at + offset).toISOString();
    return { startedAt: ts, ...(ended && { endedAt: ts }), logs: name ? [{ type: 'info', taskId: 1, message: `任務開始: ${name}`, timestamp: ts }, ...(type ? [{ type, taskId: 1, message: `任務: ${name}`, timestamp: ts }] : [])] : [] };
  };
  const write = (file, runs) => fs.writeFileSync(path.join(root, 'history', file), JSON.stringify(runs));
  write('i1.json', [run(0, '信用', 'success'), ...['导入蓝图', '匯入藍圖', 'Import Blueprints', '設計図を一括インポート', '청사진 일괄 가져오기', '📐一鍵導入藍圖'].map((n, i) => run(1000 * (i + 1), n, 'error'))]);
  assert.deepEqual(d.summarizeMe(root).tasks.map((x) => x.name), ['信用']);
  assert.equal(d.summarizeMe(root, { imports: true }).fail, 1);
  // 剛開始、還沒有任務：暫時實例的紀錄檔算匯入，其他檔照舊是進行中的每日
  write('modhubbp.json', [run(60000, '', '', false)]);
  assert.equal(d.summarizeMe(root).startedAt, at);
  assert.equal(d.summarizeMe(root, { imports: true }).finished, false);
  write('i2.json', [run(90000, '', '', false)]);
  assert.equal(d.summarizeMe(root).startedAt, at + 90000);
});

test('MaaEnd：任務開始前就失敗要算失敗並帶出原因；紀錄被截掉的任務看它自己存的結果', () => {
  const bad = d.parseMeRun(run(at(5), { result: 'failed', tasks: [], logs: [{ type: 'error', message: 'agent 啟動失敗', timestamp: new Date(at(5)).toISOString() }] }));
  assert.deepEqual(bad.tasks.map((t) => [t.name, t.status, t.lines]), [['啟動任務', 'fail', ['agent 啟動失敗']]]);
  const again = { tasks: [{ name: '甲', status: 'ok' }] };
  assert.equal(d.mergeMe(bad, again), again); // 重跑成功後不能還掛著失敗
  assert.deepEqual(d.parseMeRun(run(at(5), { result: 'succeeded', tasks: [], logs: [] })).tasks, []);
  const cut = d.parseMeRun(run(at(5), { result: 'succeeded', tasks: [{ maaTaskId: 1, name: '甲', status: 'succeeded' }, { maaTaskId: 2, name: '乙', status: 'pending' }], logs: [] }));
  assert.deepEqual(cut.tasks.map((t) => t.status), ['ok', 'notrun']);
  const part = d.parseMeRun(run(at(5), { tasks: [{ maaTaskId: 1, name: '甲', status: 'succeeded' }, { maaTaskId: 2, name: '乙', status: 'failed' }], logs: [log('error', 2, '乙')] }));
  assert.deepEqual(part.tasks.map((t) => [t.name, t.status]), [['甲', 'ok'], ['乙', 'fail']]); // 順序照 MaaEnd 排的
});

test('監看：電腦睡著的時間不算進逾時；醒著一直沒結束還是會逾時', async () => {
  const h = harness({ summaries: [{ finished: false }], checks: [true] });
  h.w.start(0);
  await h.step();
  await h.step(5 * 3600000); // 睡了 5 小時
  await h.step();
  assert.deepEqual(h.ended, []);
  for (let i = 0; i < d.MAX_MS / d.POLL_MS; i++) await h.step();
  assert.deepEqual(h.ended, ['timeout']);
});

test('awakeClock：睡眠與時間往回調都不算，其他照加', () => {
  let t = 0;
  const awake = d.awakeClock(() => t);
  t = 60000; assert.equal(awake(), 60000);
  t += 9 * 3600000; assert.equal(awake(), 60000);
  t -= 3600000; assert.equal(awake(), 60000);
  t += 30000; assert.equal(awake(), 90000);
});

test('OneDragon：這一週成功過但週目標還沒達成的，今天還會再跑，不能當成已完成', () => {
  const week = (id, extra, cfg) => {
    const root = odRoot({ email: [1, at(5, 1)], [id]: [1, at(12, 0, 22), extra] });
    if (cfg) write(path.join(root, 'config', '01', 'one_dragon', `${id}.yml`), cfg);
    const r = d.summarizeOd(root, { since: at(5) });
    return [statuses(r)[id], r.finished];
  };
  const no = ['notrun', false];
  const yes = ['already', true];
  assert.deepEqual(week('lost_void', ''), no);
  assert.deepEqual(week('lost_void', 'bounty_commission_complete: true\n'), yes);
  assert.deepEqual(week('lost_void', 'weekly_run_times: 2\n', 'extra_task: 完成周计划次数\n'), yes);
  assert.deepEqual(week('lost_void', 'bounty_commission_complete: true\n', 'extra_task: 刷满业绩点\n'), no);
  assert.deepEqual(week('withered_domain', 'period_reward_complete: true\n'), no, '次數還沒滿');
  assert.deepEqual(week('withered_domain', 'weekly_run_times: 2\nperiod_reward_complete: true\n'), yes);
  assert.deepEqual(week('withered_domain', 'weekly_run_times: 2\n', 'extra_task: 不进行\n'), yes);
  assert.deepEqual(week('intel_board', ''), no);
  assert.deepEqual(week('intel_board', 'base_exp: 4000\nnotorious_hunt_count: 1\nexpert_challenge_count: 2\n', 'exp_grind_mode: true\n'), yes);
  assert.deepEqual(week('notorious_hunt', 'left_times: 1\n'), no);
  assert.deepEqual(week('notorious_hunt', 'left_times: 0\n'), yes);
  // 空洞有每日次數：同一天做過就不會再跑
  const same = d.summarizeOd(odRoot({ email: [1, at(8, 1)], lost_void: [1, at(5), ''] }), { since: at(8) });
  assert.equal(statuses(same).lost_void, 'already');
});

test('領獎勵要排在「培養幹員」後面：它也會用理智', () => {
  const list = ['日常獎勵領取', '協議空間', '🌱培養幹員', '拜訪好友'].map((label, i) => ({ id: String(i), label, enabled: true }));
  assert.deepEqual(d.rewardAfterStamina(list).map((t) => t.id), ['1', '2', '0', '3']);
  assert.equal(d.rewardAfterStamina([list[0], { ...list[2], enabled: false }]), null);
});
