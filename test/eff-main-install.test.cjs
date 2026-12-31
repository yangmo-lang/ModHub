// eff-main.cjs 的一鍵安裝 / 更新：確認、遊戲執行中、SHA-256、備份與暫存清理。下載、解壓與程序清單都是假的
const { state, fakeApp } = require('./support/fake-proc.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const installer = require('../electron/installer.cjs');
const effMain = require('../electron/eff-main.cjs');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `modhub-effmain-${name}-`));
const ZIP = Buffer.from('fake zip bytes');
const SHA = crypto.createHash('sha256').update(ZIP).digest('hex');
const PACKAGE = { 'd3dcompiler_47.dll': 'new-d3d', 'vulkan-1.dll': 'new-vk', 'plugin/eff.dll': 'new-eff', 'plugin/eff.ini': 'default-ini' };

function write(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
}
const read = (root, rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');

function setup(t, { files = {}, digest = SHA, extract, release } = {}) {
  state.running = [];
  const game = tmp('game');
  const userData = tmp('ud');
  write(game, { 'Endfield.exe': '', ...files });
  const app = fakeApp({ effGameDir: game }, { userData: () => userData });
  app.ctx.dialog.answer = 0;
  const net = { api: 0, zip: 0, fail: false };
  t.mock.method(globalThis, 'fetch', async (u) => {
    if (String(u).startsWith('https://api.github.com/')) {
      net.api += 1;
      if (net.fail) return new Response('{}', { status: 403 });
      return new Response(JSON.stringify(release || { tag_name: 'v2.0', assets: [{ name: 'EFF_v2.0_dll.zip', size: ZIP.length, digest: `sha256:${digest}`, browser_download_url: 'https://example.invalid/eff.zip' }] }), { status: 200 });
    }
    net.zip += 1;
    return new Response(ZIP, { status: 200, headers: { 'content-length': String(ZIP.length) } });
  });
  t.mock.method(installer, 'extractArchive', extract || (async (_zip, out) => write(out, PACKAGE)));
  const api = effMain.register(app.ipcMain, app.ctx);
  const staging = () => { try { return fs.readdirSync(path.join(userData, 'staging')); } catch { return []; } };
  return { ...app, api, game, userData, net, staging, install: () => app.call('eff:installFramework') };
}

test('第一次安裝：放好檔案、沒有備份可留、暫存清掉、進度收尾', async (t) => {
  const h = setup(t);
  const r = await h.install();
  assert.equal(r.installedVersion, '2.0');
  assert.equal(r.installed, true);
  assert.deepEqual([r.backedUp, r.backupDir], [0, '']);
  assert.equal(read(h.game, 'plugin/eff.dll'), 'new-eff');
  assert.equal(read(h.game, 'plugin/eff.ini'), 'default-ini');
  assert.deepEqual(h.staging(), []);
  assert.match(h.dialogs[0].message, /安裝 EFF v2\.0/);
  assert.deepEqual(h.events.map((e) => e[1]?.step ?? null).filter((s, i, a) => s !== a[i - 1]), ['downloading', 'verifying', 'extracting', 'installing', null]);
});

test('安裝途中回報正在安裝（清除暫存要避開），裝完或失敗就結束', async (t) => {
  let h;
  const seen = [];
  h = setup(t, { extract: async (_zip, out) => { seen.push(h.api.installing()); write(out, PACKAGE); } });
  assert.equal(h.api.installing(), false);
  await h.install();
  assert.deepEqual([seen, h.api.installing()], [[true], false]);
  const bad = setup(t, { extract: async () => { throw new Error('壞了'); } });
  await assert.rejects(bad.install());
  assert.equal(bad.api.installing(), false);
});

test('更新：舊檔先備份，eff.ini 與 MOD 不動', async (t) => {
  const h = setup(t, { files: { 'plugin/eff.dll': 'old-eff', 'vulkan-1.dll': 'old-vk', 'plugin/eff.ini': 'my-setting', 'plugin/mods/a/mod.ini': 'mine' } });
  const r = await h.install();
  assert.equal(r.backedUp, 2);
  assert.equal(read(r.backupDir, 'plugin/eff.dll'), 'old-eff');
  assert.equal(read(r.backupDir, 'vulkan-1.dll'), 'old-vk');
  assert.equal(read(h.game, 'plugin/eff.ini'), 'my-setting');
  assert.equal(read(h.game, 'plugin/mods/a/mod.ini'), 'mine');
  assert.match(h.dialogs[0].message, /更新 EFF/);
});

test('確認視窗按取消：不下載也不寫任何檔案', async (t) => {
  const h = setup(t);
  h.ctx.dialog.answer = 1;
  assert.deepEqual(await h.install(), { cancelled: true });
  assert.equal(h.net.zip, 0);
  assert.equal(fs.existsSync(path.join(h.game, 'plugin')), false);
});

test('遊戲執行中：問之前就擋下；下載途中才開遊戲也不安裝', async (t) => {
  const h = setup(t, { files: { 'plugin/eff.dll': 'old-eff' }, extract: async (_zip, out) => { write(out, PACKAGE); state.running = ['Endfield.exe']; } });
  state.running = ['Endfield.exe'];
  await assert.rejects(h.install(), /終末地正在執行中/);
  assert.equal(h.dialogs.length, 0);
  state.running = [];
  await assert.rejects(h.install(), /終末地正在執行中/);
  assert.equal(read(h.game, 'plugin/eff.dll'), 'old-eff');
  assert.deepEqual(h.staging(), []);
});

test('SHA-256 不符：停止安裝', async (t) => {
  const h = setup(t, { digest: '0'.repeat(64) });
  await assert.rejects(h.install(), /SHA-256 與 GitHub 不符/);
  assert.equal(fs.existsSync(path.join(h.game, 'plugin')), false);
  assert.deepEqual(h.staging(), []);
  assert.equal(h.events.at(-1)[1], null);
});

test('防毒擋住暫存檔：換成看得懂的說明，可以開 Windows 安全性', async (t) => {
  const h = setup(t, { extract: async (zip) => { throw Object.assign(new Error('UNKNOWN: unknown error, open'), { code: 'UNKNOWN', path: zip }); } });
  await assert.rejects(h.install(), /防毒.*隔離或擋住/);
  assert.equal(h.dialogs.length, 2);
  assert.deepEqual(h.shellCalls, [['external', 'windowsdefender://threat/']]);
  assert.deepEqual(h.staging(), []);
});

const OLD = { 'd3dcompiler_47.dll': 'old-d3d', 'vulkan-1.dll': 'old-vk', 'plugin/eff.dll': 'old-eff' };
const now = (game) => Object.fromEntries(Object.keys(PACKAGE).map((k) => [k, fs.existsSync(path.join(game, k)) ? read(game, k) : null]));

test('更新到一半有檔案寫不進去：全部改回舊版，不怪防毒', async (t) => {
  const h = setup(t, { files: OLD });
  const locked = path.join(h.game, 'vulkan-1.dll');
  fs.chmodSync(locked, 0o444);
  await assert.rejects(h.install(), (e) => /寫不進遊戲資料夾裡的 vulkan-1\.dll/.test(e.message) && /已經改回原本的樣子/.test(e.message) && !/防毒/.test(e.message));
  fs.chmodSync(locked, 0o666);
  assert.deepEqual(now(h.game), { ...OLD, 'plugin/eff.ini': null });
  assert.equal(h.dialogs.length, 1, '不跳 Windows 安全性的視窗');
});

test('連還原都失敗：說出哪些檔案、備份在哪裡', async (t) => {
  const h = setup(t, { files: OLD });
  const copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (from, to, ...a) => {
    const intoGame = String(to).startsWith(h.game);
    if (intoGame && (path.basename(to) === 'vulkan-1.dll' || String(from).includes(`${path.sep}backups${path.sep}`))) throw Object.assign(new Error('EPERM: operation not permitted, copyfile'), { code: 'EPERM', path: from, dest: to });
    return copy(from, to, ...a);
  });
  let msg = '';
  await assert.rejects(h.install(), (e) => { msg = e.message; return true; });
  assert.match(msg, /沒有還原（.*d3dcompiler_47\.dll/);
  assert.doesNotMatch(msg, /還原（[^）]*vulkan/, '內容沒變的不算');
  const dir = /備份資料夾：(.+)$/.exec(msg)[1];
  assert.equal(read(dir, 'd3dcompiler_47.dll'), 'old-d3d');
});

test('裝好了只是暫存刪不掉：照樣算成功', async (t) => {
  const h = setup(t);
  const real = installer.removeTree;
  t.mock.method(installer, 'removeTree', (p) => { if (!p.includes('staging')) return real(p); throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); });
  t.mock.method(console, 'warn', () => {});
  assert.equal((await h.install()).installedVersion, '2.0');
  assert.equal(read(h.game, 'plugin/eff.dll'), 'new-eff');
});

test('最新版快取：一小時內不重查，強制檢查失敗時保留上次的版本', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const h = setup(t);
  const check = (force) => h.call('eff:status', { checkLatest: true, force });
  assert.equal((await check()).latest.version, '2.0');
  await check();
  assert.equal(h.net.api, 1);
  t.mock.timers.setTime(1_000_000 + 60 * 60 * 1000);
  await check();
  assert.equal(h.net.api, 2);
  h.net.fail = true;
  const st = await check(true);
  assert.equal(st.latest.version, '2.0');
  assert.match(st.latestError, /HTTP 403/);
});

test('最新版讀取失敗只記一分鐘：網路恢復後切回來就會重查', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const h = setup(t);
  const check = () => h.call('eff:status', { checkLatest: true });
  h.net.fail = true;
  assert.ok((await check()).latestError);
  h.net.fail = false;
  t.mock.timers.setTime(1_000_000 + 30 * 1000);
  assert.equal((await check()).latest, null);
  t.mock.timers.setTime(1_000_000 + 61 * 1000);
  assert.equal((await check()).latest.version, '2.0');
});

test('讀不到最新版就不安裝，並帶出原因', async (t) => {
  const h = setup(t);
  h.net.fail = true;
  await assert.rejects(h.install(), /讀不到 EFF 的最新版本：伺服器拒絕.*HTTP 403/);
  assert.equal(h.dialogs.length, 0);
});
