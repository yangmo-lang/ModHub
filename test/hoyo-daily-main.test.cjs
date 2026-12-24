// hoyo-daily-main.cjs 的 IPC 層：假的 HoYoLAB 登入模組 + 假 ipcMain
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

// login.cjs 會用到 electron：換成假的（hoyo-daily-main 是用到時才 require）
const loginId = require.resolve('../electron/gacha/login.cjs');
const fakeLogin = { roles: [], calls: [] };
fakeLogin.hoyoRoles = async () => fakeLogin.roles;
fakeLogin.hoyoFetchJson = async () => ({ retcode: 0, data: {} });
fakeLogin.hoyoCookieFetchJson = async (url) => { fakeLogin.calls.push(url); return { retcode: 0 }; };
fakeLogin.hgAccountToken = async () => null;
const m = new Module(loginId);
m.exports = fakeLogin;
m.loaded = true;
require.cache[loginId] = m;

const hoyoMain = require('../electron/hoyo-daily-main.cjs');

function setup(settings = {}) {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'hoyo-main-'));
  const handlers = {};
  const events = [];
  let s = { ...settings };
  const ctx = {
    userData: () => ud,
    getSettings: () => s,
    saveSettings: (p) => { s = { ...s, ...p }; },
    emit: (ch, p) => events.push([ch, p]),
    shell: { openExternal: () => {} },
  };
  const api = hoyoMain.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, ctx);
  const call = (ch, ...a) => handlers[ch]({}, ...a);
  return { ud, handlers, events, api, call, settings: () => s };
}

test('沒登入時便籤回 loggedIn: false，不丟錯', async (t) => {
  fakeLogin.roles = [];
  const h = setup();
  t.after(() => h.api.stop());
  const r = await h.call('hoyo:notes');
  for (const g of Object.keys(r)) assert.equal(r[g].loggedIn, false);
  assert.ok(Object.keys(r).length >= 3);
});

test('簽到：沒登入的遊戲標示出來，結果存檔並通知畫面', async (t) => {
  fakeLogin.roles = [];
  const h = setup();
  t.after(() => h.api.stop());
  const r = await h.api.signAll(['SRMI'], 'manual');
  assert.equal(r.SRMI.loggedIn, false);
  assert.equal(h.events.at(-1)[0], 'hoyo:signed');
  const st = JSON.parse(fs.readFileSync(path.join(h.ud, 'hoyo-daily.json'), 'utf8'));
  assert.equal(st.lastSign.reason, 'manual');
});

test('定時簽到：時間到才簽，先記下今天避免重試', async (t) => {
  fakeLogin.roles = [];
  const h = setup({ signScheduleEnabled: true, signScheduleTime: '00:00' });
  t.after(() => h.api.stop());
  await h.api.tick(new Date(2026, 11, 15, 9, 0));
  assert.equal(h.settings().signLastDate, '2026-12-15');
  const n = h.events.length;
  await h.api.tick(new Date(2026, 11, 15, 10, 0));
  assert.equal(h.events.length, n, '同一天不再簽');
});

test('兌換碼：沒找到碼、沒登入時給清楚的錯誤', async (t) => {
  const h = setup();
  t.after(() => h.api.stop());
  await assert.rejects(h.call('hoyo:redeem', 'SRMI', '1', '!!'), /沒有找到兌換碼/);
  fakeLogin.roles = [];
  await assert.rejects(h.call('hoyo:redeem', 'SRMI', '1', 'ABCDE12345'), /還沒登入/);
  await assert.rejects(h.call('hoyo:redeem', 'WWMI', '1', 'ABCDE12345'), /不支援/);
});

test('兌換碼：成功的記下來，下次同一個碼略過', async (t) => {
  fakeLogin.roles = [{ uid: '800', region: 'prod_official_asia', name: 'me' }];
  fakeLogin.calls = [];
  const h = setup();
  t.after(() => h.api.stop());
  const r1 = await h.call('hoyo:redeem', 'SRMI', '800', 'GIFTCODE1');
  assert.equal(r1.results[0].ok, true);
  assert.equal(fakeLogin.calls.length, 1);
  assert.ok((await h.call('hoyo:codesUsed', 'SRMI', '800')).GIFTCODE1.ok);
  const r2 = await h.call('hoyo:redeem', 'SRMI', '800', 'giftcode1');
  assert.equal(r2.results[0].skipped, true);
  assert.equal(fakeLogin.calls.length, 1, '略過的不會再送出');
  assert.equal(h.events.filter(([c]) => c === 'hoyo:redeemProgress').length, 2);
});

test('登入過期：以前讀得到帳號、現在讀不到，定時簽到要講清楚（只提醒一次）', async (t) => {
  fakeLogin.roles = [{ uid: '1', region: 'r' }];
  const h = setup();
  t.after(() => h.api.stop());
  await h.api.signAll(['SRMI'], 'manual');
  fakeLogin.roles = [];
  const first = (await h.api.signAll(['SRMI'], 'schedule')).SRMI;
  assert.equal(first.loggedIn, true);
  assert.equal(first.ok, false);
  assert.match(first.message, /重新登入/);
  assert.equal((await h.api.signAll(['SRMI'], 'schedule')).SRMI.loggedIn, false, '之後不每天重複提醒');
  assert.match((await h.api.signAll(['SRMI'], 'manual')).SRMI.message, /重新登入/);
  const status = await h.call('hoyo:signStatus');
  assert.match(status.games.SRMI.error, /重新登入/);
  assert.equal(status.games.ZZMI.loggedIn, false, '從沒登入過的遊戲維持原樣');
});
