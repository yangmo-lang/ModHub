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
    dialog: { showMessageBox: async (_w, opts) => { ctx.dialogOpts = opts; return { response }; } },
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
  assert.deepEqual(notices, [{ title: '絕區零一條龍：定時沒有執行', body: '找不到', level: 'error' }]);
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
  for (const patch of [{ since: 0 }, { now: () => 9000 }, { read: () => ({ finished: true }) }, { processRunningImpl: async () => false }, { watching: () => true }]) {
    assert.equal(await auto.resumeWatch({ ...base, ...patch }), false);
  }
  assert.equal(started.length, 1);
});
