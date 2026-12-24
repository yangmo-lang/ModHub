// onedragon-main.cjs 的 IPC 層：啟動、取消 UAC、OneDragon 開著時不改它的設定、監看結果。程序清單與啟動都是假的
const { state, fakeApp, flush } = require('./support/fake-proc.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const odMain = require('../electron/onedragon-main.cjs');
const queue = require('../electron/daily-queue.cjs');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `modhub-odmain-${name}-`));
// findGameExe 會退回讀使用者的 Player.log：指到空的暫存資料夾
process.env.USERPROFILE = process.env.HOME = tmp('home');

const ACCOUNT = "account: someone\r\npassword: 'do-not-touch'\r\n";

function fixture() {
  const root = tmp('root');
  const w = (rel, text) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  w('OneDragon-Launcher.exe', '');
  w('config/one_dragon.yml', yaml.dump({ instance_list: [{ idx: 1, name: '01', active: true, active_in_od: true }] }));
  for (const [id, name] of [['random_play', '录像店营业'], ['coffee', '咖啡店']]) w(`src/zzz_od/application/${id}/${id}_const.py`, `APP_ID = "${id}"\nAPP_NAME = "${name}"\nDEFAULT_GROUP = True\n`);
  w('src/zzz_od/application/random_play/random_play_config.py', "    POINT_1 = TransportPoint('录像店', '柜台')\n");
  w('config/01/one_dragon/_group.yml', yaml.dump({ app_list: [{ app_id: 'random_play', enabled: true }, { app_id: 'coffee', enabled: false }] }));
  w('config/01/game_account.yml', ACCOUNT);
  const xxmi = tmp('xxmi');
  const game = tmp('game');
  fs.writeFileSync(path.join(game, 'ZenlessZoneZero.exe'), '');
  fs.writeFileSync(path.join(game, 'config.ini'), 'uapc={"nap_global":{}}\n');
  fs.writeFileSync(path.join(xxmi, 'XXMI Launcher Config.json'), JSON.stringify({ Importers: { ZZMI: { Importer: { game_folder: game } } } }));
  const read = (rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
  return { root, xxmi, game, w, read };
}

function setup(t, { settings = {}, ctx = {} } = {}) {
  state.running = [];
  state.spawned = [];
  state.exitCode = 0;
  queue._reset();
  const fx = fixture();
  const app = fakeApp({ odRoot: fx.root, odLaunchVia: 'onedragon', ...settings }, { xxmiRoot: () => fx.xxmi, zzzUids: () => ['1300000000'], ...ctx });
  const api = odMain.register(app.ipcMain, app.ctx);
  t.after(() => api.stop());
  return { ...app, ...fx, api };
}

test('找不到 OneDragon：狀態標示設定的資料夾不見了，執行時說明並發通知', async (t) => {
  const h = setup(t, { settings: { odRoot: path.join(os.tmpdir(), 'modhub-nope') } });
  const st = await h.call('od:status');
  assert.equal(st.found, '');
  assert.equal(st.configuredButMissing, true);
  await assert.rejects(h.call('od:run'), /找不到 OneDragon/);
  assert.equal(h.events.at(-1)[0], 'od:error');
  assert.equal(h.notices.at(-1).level, 'error');
  assert.equal(h.api.taskEntry(), null);
  assert.equal(h.api.chain.ready(), false);
  assert.deepEqual(await h.call('od:tasks'), { found: false, instances: [], idx: null, tasks: [] });
  for (const [ch, ...a] of [['od:setTasks', 1, []], ['od:settings', 1, 'intel_board'], ['od:setSettings', 1, 'intel_board', {}], ['od:appConfig', 1, 'coffee'], ['od:setAppConfig', 1, 'coffee', {}], ['od:zhtwInstall']]) {
    await assert.rejects(h.call(ch, ...a), /找不到 OneDragon/, ch);
  }
});

test('執行成功：只補遊戲路徑與區服（帳密原樣保留），記下時間並回報開始', async (t) => {
  const h = setup(t);
  const r = await h.api.run('manual');
  assert.deepEqual(r.args, ['-o', '-c']);
  assert.equal(state.spawned.length, 0, '有 startElevated 就不走 Shell');
  assert.deepEqual(h.elevated.map((e) => [e.name, e.args, e.dir]), [['OneDragon', ['-o', '-c'], h.root]]);
  const account = h.read('config/01/game_account.yml');
  assert.ok(account.startsWith(ACCOUNT), account);
  assert.match(account, /game_path: .*ZenlessZoneZero\.exe/);
  assert.match(account, /game_region: asia/);
  assert.ok(h.settings().odLastRunAt > 0);
  assert.match(h.settings().odLastRunDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(h.events.find((e) => e[0] === 'od:gamePathFilled')[1].region, 'asia');
  assert.equal(h.events.at(-1)[0], 'od:started');
});

test('OneDragon 已經開著：執行時不寫它的帳號檔', async (t) => {
  const h = setup(t);
  state.running = ['OneDragon-Launcher.exe'];
  await h.api.run('manual');
  assert.equal(h.read('config/01/game_account.yml'), ACCOUNT);
});

test('UAC 按「否」：上次執行時間改回原值、階段清掉，之後還能再執行', async (t) => {
  const h = setup(t, { settings: { odLastRunAt: 12345, odLastRunDate: '2026-01-01' }, ctx: { startElevated: undefined } });
  state.exitCode = 1;
  await assert.rejects(h.api.run('manual'), /按了「否」/);
  assert.equal(h.settings().odLastRunAt, 12345);
  assert.equal(h.settings().odLastRunDate, '2026-01-01');
  assert.deepEqual(h.events.at(-1), ['od:stage', null]);
  assert.equal(h.api.chain.preparing(), false);
  state.exitCode = 0;
  await h.api.run('manual');
  assert.match(state.spawned.at(-1), /OneDragon-Launcher\.exe" -o -c/);
});

test('這一次覆寫跑完動作：不走固定參數的工作排程，也不改存檔設定', async (t) => {
  const h = setup(t, { settings: { odAfter: 'shutdown' } });
  assert.equal(h.api.chain.powerAfter(), 'shutdown');
  const r = await h.api.run('chain', { after: 'close' });
  assert.deepEqual(r.args, ['-o', '-c']);
  assert.equal(h.elevated.length, 0);
  assert.equal(state.spawned.length, 1);
  assert.equal(h.settings().odAfter, 'shutdown');
});

test('上一次的還在跑：拒絕再開一個；依序執行中手動執行也拒絕', async (t) => {
  const h = setup(t);
  await h.api.run('manual');
  state.running = ['OneDragon-Launcher.exe'];
  await assert.rejects(h.api.run('manual'), /上一次的一條龍還在執行/);
  assert.equal(h.elevated.length, 1);
  h.ctx.chainBusy = () => true;
  await assert.rejects(h.call('od:run'), /依序執行/);
});

test('透過 XXMI 開遊戲失敗：不啟動 OneDragon，階段清掉、時間不動', async (t) => {
  const h = setup(t, { settings: { odLaunchVia: 'xxmi', odLastRunAt: 7 }, ctx: { launchGame: async () => { throw new Error('XXMI 開不了'); } } });
  await assert.rejects(h.api.run('manual'), /XXMI 開不了/);
  assert.equal(h.elevated.length, 0);
  assert.equal(h.settings().odLastRunAt, 7);
  assert.deepEqual(h.events.at(-1), ['od:stage', null]);
  state.running = ['ZenlessZoneZero.exe']; // 遊戲已經開著就直接交棒
  await h.api.run('manual');
  assert.equal(h.elevated.length, 1);
});

test('任務與設定：OneDragon 開著時一律不寫檔', async (t) => {
  const h = setup(t);
  state.running = ['OneDragon-RuntimeLauncher.exe'];
  const before = h.read('config/01/one_dragon/_group.yml');
  await assert.rejects(h.call('od:setTasks', 1, [{ id: 'coffee', enabled: true }]), /請先關閉 OneDragon/);
  await assert.rejects(h.call('od:setSettings', 1, 'intel_board', { exp_grind_mode: true }), /請先關閉 OneDragon/);
  await assert.rejects(h.call('od:setAppConfig', 1, 'random_play', { transport_point: '录像店 - 柜台' }), /請先關閉 OneDragon/);
  assert.equal(h.read('config/01/one_dragon/_group.yml'), before);
  assert.equal(fs.existsSync(path.join(h.root, 'config', '01', 'random_play.yml')), false);
});

test('任務與設定：關著時寫得進去，沒動到的欄位保留', async (t) => {
  const h = setup(t);
  const list = await h.call('od:tasks');
  assert.equal(list.idx, 1);
  assert.deepEqual(list.tasks.map((x) => `${x.id}:${x.enabled}`), ['random_play:true', 'coffee:false']);
  const saved = await h.call('od:setTasks', 1, [{ id: 'coffee', enabled: true }, { id: 'random_play', enabled: false }]);
  assert.deepEqual(saved.tasks.map((x) => `${x.id}:${x.enabled}`), ['coffee:true', 'random_play:false']);
  const appFile = require('../electron/onedragon-apps.cjs').appFile(h.root, 1, 'random_play');
  fs.mkdirSync(path.dirname(appFile), { recursive: true });
  fs.writeFileSync(appFile, yaml.dump({ keep_me: 1 }));
  const cfg = await h.call('od:setAppConfig', 1, 'random_play', { transport_point: '录像店 - 柜台' });
  assert.equal(cfg.transport_point, '录像店 - 柜台');
  assert.ok(Array.isArray(cfg.teams));
  assert.deepEqual(yaml.load(fs.readFileSync(appFile, 'utf8')), { keep_me: 1, transport_point: '录像店 - 柜台' });
  assert.equal((await h.call('od:appConfig', 1, 'random_play')).transport_point, '录像店 - 柜台');
  assert.equal((await h.call('od:setSettings', 1, 'intel_board', { exp_grind_mode: true })).values.exp_grind_mode, true);
  assert.equal((await h.call('od:settings', 1, 'intel_board')).values.exp_grind_mode, true);
  await assert.rejects(h.call('od:appConfig', 1, 'email'), /請在 OneDragon 裡調整/);
  await assert.rejects(h.call('od:setAppConfig', 1, 'email', {}), /請在 OneDragon 裡調整/);
});

test('繁中外掛移除：丟到資源回收筒，沒裝就什麼都不做', async (t) => {
  const h = setup(t);
  await h.call('od:zhtwRemove');
  assert.equal(h.shellCalls.length, 0);
  fs.mkdirSync(path.join(h.root, 'plugins'));
  assert.equal((await h.call('od:zhtwInstall')).zhtw.installed, true);
  await h.call('od:zhtwRemove');
  assert.equal(h.shellCalls[0][0], 'trash');
  assert.ok(h.shellCalls[0][1].startsWith(path.join(h.root, 'plugins')));
});

test('下載安裝程式：確認視窗按取消就不下載', async (t) => {
  const h = setup(t, { ctx: { downloadsDir: () => os.tmpdir() } });
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (u) => {
    urls.push(String(u));
    return new Response(JSON.stringify({ tag_name: 'v2', assets: [{ name: 'OneDragon-Installer.exe', size: 1048576, browser_download_url: 'https://example.invalid/i.exe' }] }), { status: 200 });
  });
  assert.deepEqual(await h.call('od:downloadInstaller'), { cancelled: true });
  assert.equal(urls.length, 1, '只查了最新版');
  assert.match(h.dialogs[0].message, /OneDragon-Installer\.exe/);
});

test('監看：連續失敗只提早通知一次，跑完回報結果並記下已回報', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 11, 20, 12).getTime() });
  const ended = [];
  const h = setup(t, { ctx: { onRunEnd: (r) => ended.push(r.reason) } });
  for (const id of ['charge_plan', 'daily_signin']) h.w(`src/zzz_od/application/${id}/${id}_const.py`, `APP_ID = "${id}"\nAPP_NAME = "${id}"\nDEFAULT_GROUP = True\n`);
  const ids = ['random_play', 'coffee', 'charge_plan', 'daily_signin'];
  h.w('config/01/one_dragon/_group.yml', yaml.dump({ app_list: ids.map((app_id) => ({ app_id, enabled: true })) }));
  await h.api.run('manual');
  state.running = ['OneDragon-Launcher.exe'];
  const record = (id, status) => h.w(`config/01/app_run_record/${id}.yml`, yaml.dump({ run_status: status, run_time_float: Date.now() / 1000 + 1 }));
  const step = async () => { t.mock.timers.tick(30000); await flush(); };
  for (const id of ids.slice(0, 3)) record(id, 2);
  await step();
  await step();
  assert.equal(h.events.filter((e) => e[0] === 'od:error' && e[1].reason === 'early').length, 1);
  assert.equal(h.settings().odWarnedAt, h.settings().odLastRunAt);
  assert.equal((await h.call('od:status')).lastResult.watching, true);
  record('daily_signin', 1);
  await step();
  const result = h.events.find((e) => e[0] === 'daily:result')[1];
  assert.deepEqual([result.reason, result.ok, result.fail], ['complete', 1, 3]);
  assert.equal(h.settings().odReportedAt, h.settings().odLastRunAt);
  assert.deepEqual(ended, ['complete']);
  assert.equal(h.api.lastResult().watching, false);
});
