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

test('定時簽到：連不上只重試連線失敗的遊戲，間隔拉長，恢復後只回報一次', async (t) => {
  fakeLogin.roles = [{ uid: '1', region: 'r' }];
  const h = setup({ signScheduleEnabled: true, signScheduleTime: '00:00' });
  const orig = fakeLogin.hoyoFetchJson;
  t.after(() => { h.api.stop(); fakeLogin.hoyoFetchJson = orig; delete fakeLogin.status; });
  await h.api.signAll(['SRMI', 'ZZMI', 'GIMI'], 'manual');
  h.events.length = 0;
  let online = false;
  fakeLogin.roles = [];
  fakeLogin.status = async () => (online ? { loggedIn: true } : { loggedIn: false, error: 'net::ERR_NAME_NOT_RESOLVED' });
  const at = (m) => new Date(2026, 11, 15, 9, m);
  await h.api.tick(at(0));
  assert.equal(h.events.at(-1)[1].reason, 'retry', '還會再試的不回報失敗');
  const state = () => JSON.parse(fs.readFileSync(path.join(h.ud, 'hoyo-daily.json'), 'utf8'));
  assert.equal(state().retry.attempt, 1);
  assert.equal(state().login.SRMI, 'ok', '網路問題不當成登入過期');
  assert.match(state().lastSign.results.SRMI.message, /稍後自動再試/);
  await h.api.tick(at(1));
  assert.equal(h.events.length, 1, '還沒到重試時間');
  await h.api.tick(at(2));
  assert.equal(state().retry.attempt, 2);
  assert.equal(state().retry.nextAt, at(7).getTime(), '第二次隔 5 分鐘');
  online = true;
  fakeLogin.roles = [{ uid: '1', region: 'r' }];
  await h.api.tick(at(7));
  const [, p] = h.events.at(-1);
  assert.equal(p.reason, 'schedule');
  assert.ok(p.results.SRMI.ok);
  assert.equal(state().retry, null);
  const n = h.events.length;
  await h.api.tick(at(40));
  assert.equal(h.events.length, n);
});

test('定時簽到：重試用完就回報一次；登入過期不重試', async (t) => {
  fakeLogin.roles = [{ uid: '1', region: 'r' }];
  const h = setup({ signScheduleEnabled: true, signScheduleTime: '00:00' });
  t.after(() => { h.api.stop(); delete fakeLogin.status; });
  await h.api.signAll(['SRMI'], 'manual');
  fakeLogin.roles = [];
  fakeLogin.status = async () => ({ loggedIn: false, error: 'fetch failed' });
  h.events.length = 0;
  const day = (min) => new Date(2026, 11, 15, 9, min);
  for (let m = 0; m <= 180; m++) await h.api.tick(day(m));
  const told = h.events.filter(([, p]) => p.reason === 'schedule' && p.results.SRMI);
  assert.equal(told.length, 1);
  assert.equal(h.events.length, 6, '第一次加上 5 次重試');
  assert.match(told[0][1].results.SRMI.message, /請檢查網路/);

  fakeLogin.status = async () => ({ loggedIn: false });
  h.events.length = 0;
  for (let m = 0; m <= 60; m += 5) await h.api.tick(new Date(2026, 11, 16, 9, m));
  assert.equal(h.events.length, 1, '沒登入 / 過期不重試');
});

test('使用者自己登出後不當成登入過期；其他帳號的紀錄不動', async (t) => {
  const listeners = [];
  fakeLogin.onLogout = (fn) => listeners.push(fn);
  fakeLogin.hoyoProviderFor = (biz) => (/^nap/.test(biz) ? 'hoyolab' : 'hoyolab-other');
  t.after(() => { delete fakeLogin.onLogout; delete fakeLogin.hoyoProviderFor; fakeLogin.roles = []; });
  const h = setup();
  t.after(() => h.api.stop());
  const file = path.join(h.ud, 'hoyo-daily.json');
  fs.writeFileSync(file, JSON.stringify({ login: { ZZMI: 'ok', SRMI: 'ok', EFMI: 'ok' } }));
  listeners.at(-1)('hoyolab');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).login, { SRMI: 'ok', EFMI: 'ok' });
  fakeLogin.roles = null;
  const r = await h.api.signAll(['ZZMI'], 'manual');
  assert.equal(r.ZZMI.loggedIn, false, '回到「還沒登入」，不報失敗');
  listeners.at(-1)('gryphline');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).login.EFMI, undefined);
});

test('定時簽到：讀角色時斷線、緊接著網路恢復，不能當成登入過期，要排重試', async (t) => {
  fakeLogin.roles = null;
  fakeLogin.hoyoProviderFor = () => 'hoyolab';
  fakeLogin.status = async () => ({ loggedIn: true, roles: [{ uid: '1' }] });
  t.after(() => { delete fakeLogin.status; delete fakeLogin.hoyoProviderFor; fakeLogin.roles = []; });
  const h = setup({ signScheduleEnabled: true, signScheduleTime: '00:00' });
  t.after(() => h.api.stop());
  const file = path.join(h.ud, 'hoyo-daily.json');
  fs.writeFileSync(file, JSON.stringify({ login: { SRMI: 'ok' } }));
  await h.api.tick(new Date(2026, 11, 24, 9, 0));
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(st.login.SRMI, 'ok', '不能標成過期');
  assert.ok(st.retry.games.includes('SRMI'));
  assert.equal((await h.call('hoyo:notes')).SRMI.loggedIn, true, '便籤也不能說沒登入');
});

test('以前登入過、現在斷線：簽到區講「連不上」，不說登入過期', async (t) => {
  fakeLogin.roles = [{ uid: '800', region: 'x' }];
  fakeLogin.hoyoFetchJson = async () => ({ retcode: 0, data: { is_sign: true, total_sign_day: 1 } });
  const h = setup();
  t.after(() => { h.api.stop(); delete fakeLogin.status; delete fakeLogin.hoyoProviderFor; fakeLogin.hoyoFetchJson = async () => ({ retcode: 0, data: {} }); });
  await h.call('hoyo:signStatus');
  fakeLogin.roles = null;
  fakeLogin.hoyoProviderFor = () => 'hoyolab';
  fakeLogin.status = async () => ({ loggedIn: false, error: 'net::ERR_INTERNET_DISCONNECTED' });
  const r = await h.call('hoyo:signStatus');
  assert.match(r.games.SRMI.error, /連不上 HoYoLAB/);
});

test('兌換碼：分兩批貼也隔開約 5 秒；登入失效後其餘的不再送出', async (t) => {
  const h = setup();
  t.after(() => { h.api.stop(); fakeLogin.hoyoCookieFetchJson = orig; fakeLogin.roles = []; });
  const orig = fakeLogin.hoyoCookieFetchJson;
  const sent = [];
  let retcode = 0;
  fakeLogin.roles = [{ uid: '800', region: 'prod_asia' }];
  fakeLogin.hoyoCookieFetchJson = async () => { sent.push(Date.now()); return { retcode }; };
  await h.call('hoyo:redeem', 'SRMI', '800', 'GAPCODE01');
  retcode = -1071;
  const r = await h.call('hoyo:redeem', 'SRMI', '800', 'GAPCODE02 GAPCODE03 GAPCODE04');
  assert.ok(sent[1] - sent[0] >= 5000, `兩批之間只隔了 ${sent[1] - sent[0]} ms`);
  assert.equal(sent.length, 2, '登入失效後不再送出');
  assert.deepEqual(r.results.map((x) => !!x.skipped), [false, true, true]);
});

test('終末地：國際服、國服各自簽到；只有一服有角色時不算失敗', async (t) => {
  const records = require('../electron/records.cjs');
  const orig = [records.endfieldAttendance, fakeLogin.hgAccountToken];
  t.after(() => { [records.endfieldAttendance, fakeLogin.hgAccountToken] = orig; });
  const signed = [];
  let noRole = '';
  let tokens = ['gryphline', 'hypergryph'];
  fakeLogin.hgAccountToken = async (p) => (tokens.includes(p) ? p : null);
  records.endfieldAttendance = async ({ provider, claim }) => {
    if (provider === noRole) throw new Error('這個帳號沒有綁定終末地角色');
    if (claim) signed.push(provider);
    return { signed: true, days: 1, reward: null, role: { uid: provider }, ...(claim && { ok: true, already: false, message: '簽到成功' }) };
  };
  const h = setup();
  t.after(() => h.api.stop());
  let r = (await h.api.signAll(['EFMI'], 'manual')).EFMI;
  assert.deepEqual(signed, ['gryphline', 'hypergryph']);
  assert.equal(r.ok, true);
  assert.equal(r.message, '國際服：簽到成功；國服：簽到成功');
  noRole = 'gryphline';
  r = (await h.api.signAll(['EFMI'], 'manual')).EFMI;
  assert.equal(r.ok, true);
  assert.equal(r.message, '簽到成功');
  assert.equal((await h.call('hoyo:signStatus')).games.EFMI.signed, true);
  // 國際服的登入被官方拒絕：定時只在第一次附帶說一聲，國服照常
  noRole = '';
  const fine = records.endfieldAttendance;
  records.endfieldAttendance = async (p) => { if (p.provider === 'gryphline') throw Object.assign(new Error('鷹角帳號授權失敗'), { rejected: true }); return fine(p); };
  r = (await h.api.signAll(['EFMI'], 'schedule')).EFMI;
  assert.equal(r.ok, true);
  assert.match(r.message, /國際服的登入可能已過期/);
  r = (await h.api.signAll(['EFMI'], 'schedule')).EFMI;
  assert.equal(r.message, '簽到成功');
  assert.equal((await h.call('hoyo:signStatus')).games.EFMI.signed, true);
  records.endfieldAttendance = fine;
  // 舊版只登入國服的人：兩服共用一個狀態，升級後不能說國際服過期
  const file = path.join(h.ud, 'hoyo-daily.json');
  noRole = ''; tokens = ['hypergryph'];
  fs.writeFileSync(file, JSON.stringify({ login: { EFMI: 'ok' } }));
  r = (await h.api.signAll(['EFMI'], 'manual')).EFMI;
  assert.equal(r.message, '簽到成功');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).login, { 'EFMI|cn': 'ok' });
});

test('便籤用戰績目前看的那個帳號，兩服都登入時標明是哪一服；只有國服時兌換碼講明', async (t) => {
  const orig = { hoyoProvidersFor: fakeLogin.hoyoProvidersFor, rolesOf: fakeLogin.rolesOf };
  t.after(() => { for (const [k, v] of Object.entries(orig)) { if (v) fakeLogin[k] = v; else delete fakeLogin[k]; } fakeLogin.roles = []; });
  const asked = [];
  fakeLogin.hoyoProvidersFor = () => ['hoyolab', 'miyoushe'];
  fakeLogin.rolesOf = async (p) => { asked.push(p); return p === 'miyoushe' ? [{ uid: 'C1', cn: true, region: 'r' }] : [{ uid: 'G1', region: 'r' }]; };
  const h = setup();
  t.after(() => h.api.stop());
  await h.call('hoyo:notes');
  assert.ok(!asked.includes('miyoushe'), '沒看過戰績：國際服優先');
  fs.writeFileSync(path.join(h.ud, 'records.json'), JSON.stringify({ SRMI: { cn: true, role: { uid: 'C1' } } }));
  asked.length = 0;
  await h.call('hoyo:notes');
  assert.equal(asked.filter((p) => p === 'miyoushe').length, 1);
  fakeLogin.roles = [{ uid: 'C1', cn: true }];
  assert.equal(await h.call('hoyo:roles', 'SRMI'), 'cn');
});

test('兌換碼：選的角色不在現在登入的帳號裡就不送，不能改送到別的角色', async (t) => {
  const h = setup();
  t.after(() => h.api.stop());
  fakeLogin.roles = [{ uid: '111', region: 'os', gameBiz: 'hkrpg_global' }];
  fakeLogin.calls = [];
  await assert.rejects(h.call('hoyo:redeem', 'SRMI', '222', 'ABCDE12345'), /沒有送出/);
  assert.deepEqual(fakeLogin.calls, []);
  assert.deepEqual(await h.call('hoyo:codesUsed', 'SRMI', '111'), {});
  assert.equal((await h.call('hoyo:redeem', 'SRMI', '111', 'ABCDE12345')).uid, '111');
});

test('自動尋碼：連不上的遊戲 15 分鐘後只重試那幾款；沒登入的照常 6 小時', async (t) => {
  const roles = fakeLogin.hoyoRoles;
  t.after(() => { fakeLogin.hoyoRoles = roles; delete fakeLogin.status; });
  const now = Date.now();
  const h = setup({ autoRedeemCodes: true });
  t.after(() => h.api.stop());
  const last = () => JSON.parse(fs.readFileSync(path.join(h.ud, 'hoyo-daily.json'), 'utf8')).lastAutoRedeem;
  const asked = [];
  let bad = ['ZZMI'];
  fakeLogin.hoyoRoles = async (biz) => { asked.push(biz); return null; };
  const hd = require('../electron/hoyo-daily.cjs');
  const bizOf = (g) => hd.GAMES[g].biz;
  fakeLogin.status = async () => (bad.some((g) => bizOf(g) === asked.at(-1)) ? { error: 'fetch failed' } : { loggedIn: false });
  const tick = async (min) => {
    asked.length = 0;
    await h.api.tick(new Date(now + min * 60000));
    for (let i = 0; i < 50; i++) await new Promise((r) => { setImmediate(r); });
    return [...asked];
  };
  assert.equal((await tick(0)).length, 3);
  assert.match(last().games.ZZMI.error, /連不上/);
  assert.deepEqual(last().retry, { games: ['ZZMI'], at: now + 15 * 60000 });
  assert.deepEqual(await tick(14), []);
  assert.deepEqual(await tick(15), [bizOf('ZZMI')]); // 只試連不上的那款
  assert.equal(last().at, now); // 其他遊戲的 6 小時不受影響
  bad = [];
  assert.deepEqual(await tick(30), [bizOf('ZZMI')]);
  assert.equal(last().retry, null);
  assert.deepEqual(await tick(359), []);
  assert.equal((await tick(360)).length, 3);
});

test('簽到重試跨過午夜：回報昨天沒簽到、不再寫稍後再試', async (t) => {
  fakeLogin.roles = [];
  const h = setup({ signScheduleEnabled: true, signScheduleTime: '23:50', signLastDate: '2026-12-15' });
  t.after(() => h.api.stop());
  const file = path.join(h.ud, 'hoyo-daily.json');
  fs.writeFileSync(file, JSON.stringify({ retry: { date: '2026-12-15', games: ['SRMI'], attempt: 1, nextAt: 0 }, lastSign: { at: 1, reason: 'schedule', results: { SRMI: { gameId: 'SRMI', loggedIn: true, ok: false, network: true, message: '連不上 HoYoLAB，稍後自動再試' }, ZZMI: { ok: true } } } }));
  await h.api.tick(new Date(2026, 11, 16, 0, 12));
  const [ch, p] = h.events.at(-1);
  assert.deepEqual([ch, p.reason, p.results.SRMI.message], ['hoyo:signed', 'schedule', '昨天沒有簽到成功：連不上 HoYoLAB']);
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(st.retry, null);
  assert.equal(st.lastSign.results.ZZMI.ok, true);
});

test('自動兌換：登入過期說一次，不會每 6 小時重複；好了之後再過期會再說', async (t) => {
  const keep = fakeLogin.hoyoRoles;
  t.after(() => { fakeLogin.hoyoRoles = keep; delete fakeLogin.status; });
  const h = setup({ autoRedeemCodes: true });
  t.after(() => h.api.stop());
  const file = path.join(h.ud, 'hoyo-daily.json');
  fakeLogin.status = async () => ({ loggedIn: false });
  fakeLogin.hoyoRoles = async () => null;
  const run = async () => (await h.api.runAutoRedeem({ games: ['SRMI'] })).problems;
  assert.deepEqual(await run(), {}); // 從沒登入過：不打擾
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...st, login: { SRMI: 'ok' } }));
  // 手動按的不能用掉自動那一次提醒
  assert.ok((await h.api.runAutoRedeem({ games: ['SRMI'], reason: 'manual', force: true })).games.SRMI.expired);
  assert.match((await run()).SRMI, /過期/);
  assert.deepEqual(await run(), {});
});

test('自動兌換：上次的時間在未來（系統時間曾經調快）也照常巡檢，不會停到那一天', async (t) => {
  const keep = fakeLogin.hoyoRoles;
  t.after(() => { fakeLogin.hoyoRoles = keep; delete fakeLogin.status; });
  fakeLogin.status = async () => ({ loggedIn: false });
  fakeLogin.hoyoRoles = async () => null;
  const h = setup({ autoRedeemCodes: true });
  t.after(() => h.api.stop());
  const now = new Date(2027, 0, 1, 12, 0);
  fs.writeFileSync(path.join(h.ud, 'hoyo-daily.json'), JSON.stringify({ lastAutoRedeem: { at: new Date(2027, 1, 1).getTime() } }));
  const count = () => h.events.filter(([ch]) => ch === 'hoyo:autoRedeemed').length;
  await h.api.tick(now);
  for (let i = 0; i < 50 && !count(); i++) await new Promise((r) => setImmediate(r));
  assert.equal(count(), 1);
  await h.api.tick(new Date(now.getTime() + 60000));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(count(), 1, '之後照常 6 小時一次');
});

test('兌換碼的角色清單：登入過但連不上要講連不上，不能說成沒登入', async (t) => {
  const h = setup();
  const keep = fakeLogin.hoyoRoles;
  t.after(() => { h.api.stop(); fakeLogin.hoyoRoles = keep; delete fakeLogin.status; });
  fakeLogin.hoyoRoles = async () => null;
  fakeLogin.status = async () => ({ loggedIn: true, error: 'fetch failed' });
  await assert.rejects(h.call('hoyo:roles', 'SRMI'), /fetch failed/);
  fakeLogin.status = async () => ({ loggedIn: false });
  assert.equal(await h.call('hoyo:roles', 'SRMI'), null);
});
