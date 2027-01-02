const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const auto = require('../electron/automation.cjs');

function fakeCtx(extra = {}) {
  const events = [];
  const saved = [];
  return {
    events, saved,
    emit: (ch, p) => events.push([ch, p]),
    launchGame: async () => { events.push(['launch']); },
    saveSettings: (p) => saved.push(p),
    ...extra,
  };
}

test('launchGameAndWait：遊戲已開著就不再開', async () => {
  const ctx = fakeCtx();
  const r = await auto.launchGameAndWait({ ctx, prefix: 'me', gameExe: 'Endfield.exe', titles: ['Endfield*'], gameName: '終末地', toolName: 'MaaEnd', deps: { processRunning: async () => true } });
  assert.equal(r, false);
  assert.deepEqual(ctx.events, []);
});

test('launchGameAndWait：開遊戲 → 等視窗 → 等載入，階段事件帶工具前綴', async () => {
  const ctx = fakeCtx();
  let slept = 0;
  const r = await auto.launchGameAndWait({
    ctx, prefix: 'm7a', gameExe: 'StarRail.exe', titles: ['崩坏：星穹铁道'], gameName: '星穹鐵道', toolName: '三月七小助手',
    deps: { processRunning: async () => false, waitFor: async (check) => check(), gameWindowShown: async () => true, sleep: async (ms) => { slept = ms; } },
  });
  assert.equal(r, true);
  assert.deepEqual(ctx.events.map((e) => e[0] === 'launch' ? 'launch' : `${e[0]}:${e[1].stage}`), ['m7a:stage:launching', 'launch', 'm7a:stage:waiting']);
  assert.equal(slept, auto.GAME_SETTLE_MS);
});

test('launchGameAndWait：等不到視窗就丟出含遊戲與工具名稱的錯誤', async () => {
  const ctx = fakeCtx();
  await assert.rejects(
    auto.launchGameAndWait({ ctx, prefix: 'od', gameExe: 'ZenlessZoneZero.exe', titles: ['x'], gameName: '絕區零', toolName: 'OneDragon', deps: { processRunning: async () => false, waitFor: async () => false } }),
    /4 分鐘內沒看到絕區零的遊戲視窗.*OneDragon/,
  );
});

function dlCtx(dir, response = 0) {
  const ctx = fakeCtx({
    downloadsDir: () => dir,
    BrowserWindow: { fromWebContents: () => null },
    dialog: { showMessageBox: async (w, opts) => { ctx.dialogOpts = opts || w; return { response }; } },
    shell: { showItemInFolder: (p) => { ctx.shown = p; } },
  });
  return ctx;
}
const REL = { name: 'Tool v1.zip', version: '1.0', size: 3 * 1048576, url: 'https://example.invalid/t.zip', page: 'https://github.com/x/y/releases/v1', sha256: 'abc' };

test('downloadRelease：確認後下載、比對 SHA-256、在檔案總管顯示', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-dl-'));
  const ctx = dlCtx(dir);
  const r = await auto.downloadRelease({
    ctx, sender: {}, prefix: 'me', repo: 'x/y', pick: (j) => j.rel, title: '下載 Tool', notFound: '找不到', howTo: '自己解壓', license: 'GPL',
    deps: { fetchJson: async () => ({ rel: REL }), download: async (_u, dest, o) => { o.onProgress({ percent: 50 }); fs.writeFileSync(dest, 'x'); }, sha256File: async () => 'abc' },
  });
  assert.equal(r.version, '1.0');
  assert.equal(ctx.shown, r.path);
  assert.match(ctx.dialogOpts.message, /3 MB/);
  assert.match(ctx.dialogOpts.detail, /自己解壓\nGPL$/);
  assert.deepEqual(ctx.events.map((e) => e[0]), ['me:progress', 'me:progress']);
});

test('downloadRelease：取消、找不到、SHA 不符', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-dl-'));
  const base = { sender: {}, prefix: 'od', repo: 'x/y', pick: (j) => j.rel, title: 't', notFound: '最新版裡找不到', howTo: '', license: '' };
  assert.deepEqual(await auto.downloadRelease({ ...base, ctx: dlCtx(dir, 1), deps: { fetchJson: async () => ({ rel: REL }) } }), { cancelled: true });
  await assert.rejects(auto.downloadRelease({ ...base, ctx: dlCtx(dir), deps: { fetchJson: async () => ({}) } }), /最新版裡找不到/);
  await assert.rejects(auto.downloadRelease({
    ...base, ctx: dlCtx(dir),
    deps: { fetchJson: async () => ({ rel: REL }), download: async (_u, dest) => fs.writeFileSync(dest, 'x'), sha256File: async () => 'bad' },
  }), /SHA-256/);
  assert.equal(fs.existsSync(path.join(dir, 'Tool v1.zip')), false);
});

test('scheduleOf / startSchedule：各工具的欄位名稱對應到 od*，claim 寫回自己的欄位', () => {
  assert.deepEqual(auto.scheduleOf({ meScheduleEnabled: true, meScheduleTime: '04:30', meLastScheduleKey: 'k' }, 'me'),
    { odScheduleEnabled: true, odScheduleTime: '04:30', odLastScheduleKey: 'k' });
  let params;
  const ctx = fakeCtx({ getSettings: () => ({ m7aScheduleEnabled: true, m7aScheduleTime: '05:00' }) });
  auto.startSchedule({ ctx, id: 'm7a', options: (s) => s, run: async () => {}, createScheduler: (p) => { params = p; return { stop() {} }; } });
  assert.equal(params.id, 'm7a');
  params.claim();
  assert.ok(Object.keys(ctx.saved[0]).includes('m7aLastScheduleKey'));
  assert.match(ctx.saved[0].m7aLastScheduleKey, /05:00/);
  params.onError(new Error('x'));
  assert.deepEqual(ctx.events.at(-1), ['m7a:error', { message: 'x', reason: 'schedule' }]);
});

test('startSchedule：dailyCatchUp 開著時錯過時間也會觸發', () => {
  let settings = { m7aScheduleEnabled: true, m7aScheduleTime: '00:00' };
  let params;
  const ctx = fakeCtx({ getSettings: () => settings });
  auto.startSchedule({ ctx, id: 'm7a', options: (s) => s, run: async () => {}, createScheduler: (p) => { params = p; return { stop() {} }; } });
  const late = new Date().getHours() * 60 + new Date().getMinutes() > 30;
  if (late) assert.equal(params.due(), false, '預設只在 30 分鐘內');
  settings = { ...settings, dailyCatchUp: true };
  assert.equal(params.due(), true);
});

/** 假時間的 startSchedule：go(日, 時, 分) 走到那時候並檢查一次 */
function clocked(t, settings) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 24, 20, 0) });
  const h = { s: { odScheduleEnabled: true, odScheduleTime: '04:30', ...settings }, notices: [], runs: 0 };
  let p;
  const ctx = fakeCtx({ getSettings: () => h.s, saveSettings: (x) => { h.s = { ...h.s, ...x }; }, notify: (n) => h.notices.push(n.body) });
  auto.startSchedule({ ctx, id: 'od', options: (s) => s, run: async () => {}, createScheduler: (x) => { p = x; return { stop() {} }; } });
  h.go = (d, hh, m) => {
    t.mock.timers.setTime(new Date(2026, 11, d, hh, m).getTime());
    if (p.due()) { p.claim(); p.settle(); h.runs += 1; } else p.missed();
  };
  return h;
}

test('錯過的定時：電腦睡過頭說一次；準時跑的、之後手動跑過的、開著補跑的都不說', (t) => {
  const h = clocked(t);
  h.go(24, 20, 1); // 剛更新到這一版：從現在開始算
  assert.deepEqual(h.notices, []);
  h.go(25, 9, 0);
  h.go(25, 9, 1);
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0], /^今天 04:30 的定時錯過了/);
  h.go(26, 4, 31);
  h.go(26, 9, 0);
  assert.deepEqual([h.runs, h.notices.length], [1, 1], '準時跑了');
  h.go(28, 1, 0);
  assert.match(h.notices[1], /^昨天 04:30/);
  h.s.odLastRunAt = new Date(2026, 11, 28, 8, 0).getTime();
  h.go(28, 9, 0);
  assert.equal(h.notices.length, 2, '已經自己按過執行');
  h.s.dailyCatchUp = true;
  h.go(29, 9, 0);
  assert.deepEqual([h.runs, h.notices.length], [2, 2], '補跑了');
});

test('錯過的定時：剛打開、剛改時間、關著的都不說', (t) => {
  const h = clocked(t, { odScheduleEnabled: false });
  h.go(25, 9, 0);
  h.s.odScheduleEnabled = true;
  h.go(25, 9, 1);
  h.s.odScheduleTime = '08:00';
  h.go(25, 9, 2);
  h.go(25, 9, 3);
  assert.deepEqual(h.notices, []);
  h.go(26, 9, 0);
  assert.equal(h.notices.length, 1);
});

test('深夜的定時：過了午夜 30 分鐘內照跑，只跑一次，當天深夜那次不受影響', (t) => {
  const h = clocked(t, { odScheduleTime: '23:50' });
  h.go(25, 0, 5);
  h.go(25, 0, 6);
  assert.deepEqual([h.runs, h.s.odLastScheduleKey], [1, '2026-12-24 23:50']);
  h.go(25, 23, 50);
  h.go(26, 0, 5);
  assert.deepEqual([h.runs, h.s.odLastScheduleKey], [2, '2026-12-25 23:50']);
  h.s.dailyCatchUp = true;
  h.s.odLastScheduleKey = '';
  h.go(27, 0, 40);
  assert.equal(h.runs, 2, '開著補跑也不會在隔天補昨天的');
});

test('processRunning 可以用函式比對', async () => {
  const fake = (_c, _a, _o, cb) => cb(null, '"OneDragon-Launcher.exe","1","Console","1","1 K"\r\n');
  assert.equal(await auto.processRunning((n) => n.startsWith('onedragon'), fake), true);
  assert.equal(await auto.processRunning('maaend.exe', fake), false);
});

test('startSchedule：啟動失敗或等太久放棄都會發系統通知（視窗縮在系統匣時看得到）', () => {
  let params;
  const notices = [];
  const ctx = fakeCtx({ getSettings: () => ({}), notify: (n) => notices.push(n) });
  auto.startSchedule({ ctx, id: 'od', options: (s) => s, run: async () => {}, createScheduler: (p) => { params = p; return { stop() {} }; } });
  params.onError(new Error('找不到'));
  assert.deepEqual(notices, [{ title: '絕區零一條龍：定時沒有執行', body: '找不到', level: 'error', gameId: 'ZZMI' }]);
});

test('startSchedule：排隊時間寫進設定，重開 ModHub 讀得回來；太久以前的不補', () => {
  let settings = { m7aScheduleEnabled: true, m7aScheduleTime: '05:00' };
  let params;
  const ctx = fakeCtx({ getSettings: () => settings, saveSettings: (p) => { settings = { ...settings, ...p }; } });
  auto.startSchedule({ ctx, id: 'm7a', options: (s) => s, run: async () => {}, createScheduler: (p) => { params = p; return { stop() {} }; } });
  assert.equal(params.restore(), 0);
  params.claim();
  assert.ok(params.restore() > 0);
  assert.equal(params.cancelled(), false);
  params.settle();
  assert.equal(params.restore(), 0);
  settings.m7aPendingAt = Date.now() - 4 * 3600000;
  assert.equal(params.restore(), 0);
});

test('resumeWatch：ModHub 重開時工具還在跑就接回監看；跑完了、沒在執行、太久以前的不接', async () => {
  const started = [];
  const base = { since: 1000, maxMs: 5000, match: 'maaend.exe', read: () => ({ finished: false }), watching: () => false, start: (s) => started.push(s), processRunningImpl: async () => true, now: () => 2000 };
  assert.equal(await auto.resumeWatch(base), true);
  assert.deepEqual(started, [1000]);
  for (const patch of [{ since: 0 }, { now: () => 9000 }, { read: () => ({ finished: true }) }, { processRunningImpl: async () => false }, { watching: () => true }, { reported: 1000 }]) {
    assert.equal(await auto.resumeWatch({ ...base, ...patch }), false);
  }
  assert.equal(started.length, 1);
});

test('排隊期間已經手動跑過：重開或繼續排隊都不再跑一次；隔太久才重開會清掉', () => {
  let settings = { odScheduleEnabled: true, odScheduleTime: '05:00', odPendingAt: Date.now() - 60000, odLastRunAt: Date.now() - 1000 };
  let params;
  const ctx = fakeCtx({ getSettings: () => settings, saveSettings: (p) => { settings = { ...settings, ...p }; } });
  auto.startSchedule({ ctx, id: 'od', options: (s) => s, run: async () => {}, createScheduler: (p) => { params = p; return { stop() {} }; } });
  assert.equal(params.cancelled(), true);
  assert.equal(params.restore(), 0);
  assert.equal(settings.odPendingAt, 0);
  settings = { ...settings, odPendingAt: Date.now() - 86400000, odLastRunAt: 0 };
  assert.equal(params.restore(), 0);
  assert.equal(settings.odPendingAt, 0);
});

test('withRunning：自己開工具跑到一半算執行中，沒開著就照原樣', async () => {
  const st = () => ({ lastResult: { watching: false, tasks: [{ status: 'running' }] } });
  assert.equal((await auto.withRunning(st(), 'x', async () => true)).lastResult.watching, true);
  assert.equal((await auto.withRunning(st(), 'x', async () => false)).lastResult.watching, false);
  assert.deepEqual(await auto.withRunning({ lastResult: null }, 'x', async () => true), { lastResult: null });
});

test('skipToday：匯入設定後，今天已過的定時不會馬上啟動，還沒到的照常', () => {
  const odm = require('../electron/onedragon.cjs');
  const now = new Date(2026, 11, 24, 12, 0);
  const s = { odScheduleEnabled: true, odScheduleTime: '04:30', meScheduleEnabled: true, meScheduleTime: '20:00', m7aScheduleEnabled: false, m7aScheduleTime: '05:00', dailyCatchUp: true };
  const patch = auto.skipToday(s, now);
  assert.deepEqual(Object.keys(patch), ['odLastScheduleKey']);
  const due = (x, d) => odm.dueNow(d, auto.scheduleOf(x, 'od'), odm.windowFor(x));
  assert.equal(due(s, now), true);
  assert.equal(due({ ...s, ...patch }, now), false);
  assert.equal(due({ ...s, ...patch }, new Date(2026, 11, 25, 4, 31)), true);
});

test('換日前開始的手動還在跑：不算今天的，定時等它結束', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 4, 30) });
  let settings = { odScheduleEnabled: true, odScheduleTime: '04:30', odLastRunAt: new Date(2026, 11, 25, 3, 50).getTime() };
  let p;
  const ctx = fakeCtx({ getSettings: () => settings });
  auto.startSchedule({ ctx, id: 'od', options: (s) => s, run: async () => {}, ownActive: () => 'watching', createScheduler: (x) => { p = x; return { stop() {} }; } });
  assert.equal(p.ownActive(), 'other');
  settings = { ...settings, odLastRunAt: new Date(2026, 11, 25, 4, 10).getTime() };
  assert.equal(p.ownActive(), 'watching');
});

test('錯過的定時：開著補跑也不會補昨天的，要說一聲；不再叫人去打開補跑', (t) => {
  const h = clocked(t, { odScheduleTime: '22:00', dailyCatchUp: true });
  h.go(24, 21, 0);
  h.go(25, 9, 0);
  h.go(25, 9, 1);
  assert.deepEqual([h.runs, h.notices.length], [0, 1]);
  assert.match(h.notices[0], /^昨天 22:00 的定時錯過了.*請按一次執行$/);
  h.go(25, 23, 0);
  h.go(26, 9, 0);
  assert.deepEqual([h.runs, h.notices.length], [1, 1], '當天補跑了就不說');
});

test('系統時間曾經調快：留下的未來紀錄不會讓定時每天無聲取消；錯過的照樣會說', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 1, 4, 30) });
  let s = { odScheduleEnabled: true, odScheduleTime: '04:30', odLastRunAt: new Date(2027, 1, 1).getTime(), odPendingAt: Date.now() - 1000 };
  let p;
  const ctx = fakeCtx({ getSettings: () => s, saveSettings: (x) => { s = { ...s, ...x }; } });
  auto.startSchedule({ ctx, id: 'od', options: (x) => x, run: async () => {}, createScheduler: (x) => { p = x; return { stop() {} }; } });
  assert.equal(p.cancelled(), false);
  s.odLastRunAt = Date.now();
  assert.equal(p.cancelled(), true, '排隊期間真的跑過的照樣取消');
  s = { ...s, odLastScheduleKey: '2027-01-01 04:30', odScheduleSince: { time: '04:30', at: new Date(2027, 1, 1).getTime() } };
  p.missed();
  assert.equal(s.odScheduleSince.at, Date.now());
});
