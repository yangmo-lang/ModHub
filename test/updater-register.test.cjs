// updater.cjs 的 register：安裝版（electron-updater）、免安裝版（查 GitHub）與開發模式。electron、網路與時鐘都是假的
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

const app = { isPackaged: true, getVersion: () => '1.0.0' };
const opened = [];
const shell = { openExternal: (u) => opened.push(u) };
let autoUpdater;
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === 'electron') return { app, shell };
  if (request === 'electron-updater') return { autoUpdater };
  return realLoad.call(this, request, ...rest);
};
test.after(() => { Module._load = realLoad; });

const { register, RELEASES_PAGE, RECHECK_EVERY } = require('../electron/updater.cjs');

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => { setImmediate(r); }); };

function setup(t, { packaged = true, portable = false, beforeInstall } = {}) {
  const env = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portable) process.env.PORTABLE_EXECUTABLE_DIR = 'D:\\portable'; else delete process.env.PORTABLE_EXECUTABLE_DIR;
  t.after(() => { if (env === undefined) delete process.env.PORTABLE_EXECUTABLE_DIR; else process.env.PORTABLE_EXECUTABLE_DIR = env; });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  app.isPackaged = packaged;
  opened.length = 0;
  const calls = { check: 0, download: 0, quit: [] };
  autoUpdater = Object.assign(new EventEmitter(), {
    next: ['update-not-available', { version: '1.0.0' }],
    async checkForUpdates() { calls.check += 1; this.emit('checking-for-update'); this.emit(...this.next); },
    async downloadUpdate() { calls.download += 1; },
    quitAndInstall: (...a) => calls.quit.push(a),
  });
  const handlers = {};
  const events = [];
  register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { emit: (_ch, s) => events.push(s), beforeInstall });
  return { calls, events, updater: autoUpdater, call: async (ch) => handlers[`update:${ch}`](), advance: async (ms) => { t.mock.timers.tick(ms); await flush(); } };
}

test('開發模式：不檢查、不排時間', async (t) => {
  const h = setup(t, { packaged: false });
  await h.advance(RECHECK_EVERY * 2);
  assert.equal(h.calls.check, 0);
  assert.equal((await h.call('check')).status, 'dev');
  assert.equal((await h.call('checkIfStale')).status, 'dev');
  assert.equal(h.calls.check, 0);
});

test('安裝版：啟動 5 秒後檢查，之後每 4 小時重查；打開設定超過 30 分鐘才重查', async (t) => {
  const h = setup(t);
  await h.advance(4999);
  assert.equal(h.calls.check, 0);
  await h.advance(1);
  assert.equal(h.updater.autoDownload, false, '使用者同意才下載');
  assert.equal(h.calls.check, 1);
  assert.equal((await h.call('state')).status, 'latest');
  await h.call('checkIfStale');
  assert.equal(h.calls.check, 1);
  await h.advance(30 * 60 * 1000);
  await h.call('checkIfStale');
  assert.equal(h.calls.check, 2);
  for (let i = 0; i < 9; i++) await h.advance(30 * 60 * 1000);
  assert.equal(h.calls.check, 3);
});

test('下載與安裝：只有找到新版才下載、下載完才能安裝', async (t) => {
  let ok = false;
  const h = setup(t, { beforeInstall: () => ok });
  await h.call('download');
  assert.equal(await h.call('install'), false);
  assert.equal(h.calls.download, 0);
  h.updater.next = ['update-available', { version: '1.1.0', releaseNotes: '新功能' }];
  const found = await h.call('check');
  assert.deepEqual([found.status, found.latest, found.notes], ['available', '1.1.0', '新功能']);
  assert.equal((await h.call('download')).status, 'downloading');
  assert.equal(h.calls.download, 1);
  h.updater.emit('download-progress', { percent: 41.6 });
  assert.equal((await h.call('state')).percent, 42);
  await h.call('check');
  assert.equal(h.calls.check, 1, '下載中不重查');
  h.updater.emit('update-downloaded', { version: '1.1.0' });
  await h.call('check');
  assert.equal(h.calls.check, 1, '下載好了不重查');
  assert.equal(await h.call('install'), false, '依序執行還沒跑完');
  await flush();
  assert.equal(h.calls.quit.length, 0);
  ok = true;
  assert.equal(await h.call('install'), true);
  await flush();
  assert.deepEqual(h.calls.quit, [[true, true]]);
});

test('下載失敗：標記 downloadFailed，重新檢查後清掉', async (t) => {
  const h = setup(t);
  h.updater.next = ['update-available', { version: '1.1.0' }];
  await h.call('check');
  h.updater.downloadUpdate = async () => { throw new Error('磁碟空間不足\n  at x'); };
  const s = await h.call('download');
  assert.deepEqual([s.status, s.error, s.downloadFailed], ['error', '磁碟空間不足', true]);
  const again = await h.call('check');
  assert.deepEqual([again.status, again.downloadFailed, again.error], ['available', false, null]);
});

test('下載中收到錯誤事件算下載失敗；檢查丟錯只算檢查失敗', async (t) => {
  const h = setup(t);
  h.updater.checkForUpdates = async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); };
  const off = await h.call('check');
  assert.equal(off.status, 'error');
  assert.ok(!off.downloadFailed);
  assert.match(off.error, /^連不上 GitHub/);
  for (const e of [new Error('503 Service Unavailable\n"method: GET url: x"'), Object.assign(new Error('x'), { statusCode: 502 }), new Error('HttpError: 429 Too Many Requests')]) {
    h.updater.checkForUpdates = async () => { throw e; };
    assert.match((await h.call('check')).error, /^GitHub 暫時沒有回應，請稍後再試（(503|502|429)）$/);
  }
  h.updater.checkForUpdates = async () => h.updater.emit('update-available', { version: '2' });
  await h.call('check');
  await h.call('download');
  h.updater.emit('error', new Error('sha512 checksum mismatch'));
  assert.equal((await h.call('state')).downloadFailed, true);
  assert.equal((await h.call('state')).error, '下載的更新檔不完整，請重新下載');
});

test('免安裝版：查 GitHub 版號，下載只開發布頁，不能自己安裝', async (t) => {
  let tag = 'v1.2.0';
  let status = 200;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ tag_name: tag }), { status }));
  const h = setup(t, { portable: true });
  const s = await h.call('check');
  assert.deepEqual([s.mode, s.status, s.latest], ['portable', 'available', '1.2.0']);
  await h.call('download');
  await h.call('openReleases');
  assert.deepEqual(opened, [RELEASES_PAGE, RELEASES_PAGE]);
  assert.equal(await h.call('install'), false);
  tag = 'v1.0.0';
  assert.equal((await h.call('check')).status, 'latest');
  status = 404;
  const e = await h.call('check');
  assert.equal(e.status, 'error');
  assert.match(e.error, /HTTP 404/);
  assert.ok(e.checkedAt, '失敗也記時間，不會一直重查');
});

test('已經知道有新版：之後一次檢查沒連上不讓提示消失；安裝不起來的錯誤照樣要講', async (t) => {
  const h = setup(t);
  h.updater.next = ['update-available', { version: '1.1.0' }];
  await h.call('check');
  h.updater.next = ['error', new Error('net::ERR_INTERNET_DISCONNECTED')];
  h.updater.checkForUpdates = async function check() { this.emit('checking-for-update'); this.emit(...this.next); throw this.next[1]; };
  const s = await h.call('check');
  assert.deepEqual([s.status, s.latest], ['available', '1.1.0']);
  h.updater.emit('update-downloaded', { version: '1.1.0' });
  h.updater.emit('error', new Error('No update filepath provided'));
  const bad = await h.call('state');
  assert.deepEqual([bad.status, bad.error], ['error', 'No update filepath provided']);
});
