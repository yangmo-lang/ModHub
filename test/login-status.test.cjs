// 登入狀態：沒有登入 cookie 不發請求；問到的結果留 5 分鐘
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-login-'));
const jar = {}; // partition → cookies
const opened = [];
let reply = async () => ({ retcode: 0, data: { list: [{ game_uid: '1', nickname: '甲', region: 'r' }] } });
let calls = 0;
const fakeSession = (partition) => {
  opened.push(partition);
  return {
    cookies: { get: async () => jar[partition] || [], flushStore: async () => {} },
    clearStorageData: async () => { delete jar[partition]; },
    fetch: async () => { calls++; const j = await reply(); return { ok: true, status: 200, json: async () => j }; },
  };
};
const fakeElectron = { app: { getPath: () => userData }, session: { fromPartition: fakeSession }, BrowserWindow: class {} };
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fakeElectron : origLoad.call(this, req, ...rest); };
const login = require('../electron/gacha/login.cjs');
Module._load = origLoad;

const cookie = [{ name: 'cookie_token_v2', value: 'v', domain: '.hoyolab.com' }];
const folder = (p) => fs.mkdirSync(path.join(userData, 'Partitions', login.PROVIDERS[p].partition.slice(8)), { recursive: true });

test('沒用過的登入：不開分區、不發請求，是「沒登入」不是離線', async () => {
  for (const p of ['hoyolab-gi', 'gryphline']) assert.deepStrictEqual(await login.status(p), { loggedIn: false });
  await login.flushAll();
  assert.deepStrictEqual(opened, []);
  assert.equal(calls, 0);
});

test('官方暫時出錯：說讀不到，不說沒登入，也不會記住', async () => {
  folder('hoyolab');
  const part = login.PROVIDERS.hoyolab.partition;
  jar[part] = cookie;
  const ok = reply;
  reply = async () => ({ retcode: -1, message: 'system busy' });
  assert.match((await login.status('hoyolab')).error, /暫時讀不到/);
  reply = ok;
  assert.equal((await login.status('hoyolab')).loggedIn, true, '恢復後馬上就對');
  await login.logout('hoyolab');
  calls = 0;
});

test('有分區但沒有登入 cookie：不發請求', async () => {
  folder('hoyolab-sr'); folder('hypergryph');
  jar[login.PROVIDERS['hoyolab-sr'].partition] = [{ name: '_MHYUUID', value: 'x', domain: '.hoyolab.com' }];
  jar[login.PROVIDERS.hypergryph.partition] = [{ name: 'a', value: 'b', domain: '.example.com' }];
  for (const p of ['hoyolab-sr', 'hypergryph']) assert.deepStrictEqual(await login.status(p), { loggedIn: false });
  assert.equal(calls, 0);
});

test('成功的結果快取 5 分鐘、同時問只發一次；fresh、登出、發現失效後重問', async (t) => {
  folder('hoyolab');
  const part = login.PROVIDERS.hoyolab.partition;
  jar[part] = cookie;
  calls = 0;
  const [a, b] = await Promise.all([login.status('hoyolab'), login.status('hoyolab')]);
  assert.equal(a.loggedIn, true);
  assert.equal(b, a);
  assert.equal(await login.status('hoyolab'), a);
  assert.equal(calls, 1);
  await login.status('hoyolab', { fresh: true });
  assert.equal(calls, 2);

  const real = Date.now;
  const clock = t.mock.method(Date, 'now', () => real() + 5 * 60 * 1000 + 1);
  await login.status('hoyolab');
  assert.equal(calls, 3);
  clock.mock.restore();

  // 別的請求（養成同步）發現登入失效
  const ok = reply;
  reply = async () => ({ retcode: -100 });
  await login.hoyoFetchJson('https://x.hoyolab.com/a', {}, 'nap_global');
  calls = 0;
  assert.deepStrictEqual(await login.status('hoyolab'), { loggedIn: false });
  assert.equal(calls, 1);
  assert.deepStrictEqual(await login.status('hoyolab'), { loggedIn: false }, '沒登入不快取：下次再問');
  assert.equal(calls, 2);

  reply = ok;
  await login.logout('hoyolab');
  jar[part] = cookie;
  assert.equal((await login.status('hoyolab')).loggedIn, true);
});

test('連不上不快取', async (t) => {
  folder('hoyolab');
  jar[login.PROVIDERS.hoyolab.partition] = cookie;
  const ok = reply;
  const timer = t.mock.method(global, 'setTimeout', (fn) => { queueMicrotask(fn); return 0; }); // 重試不用真的等
  reply = async () => { throw new TypeError('fetch failed'); };
  assert.ok((await login.status('hoyolab', { fresh: true })).loggedIn === false);
  await login.logout('hoyolab');
  jar[login.PROVIDERS.hoyolab.partition] = cookie;
  assert.ok((await login.status('hoyolab')).error);
  reply = ok;
  timer.mock.restore();
  assert.equal((await login.status('hoyolab')).loggedIn, true);
});
