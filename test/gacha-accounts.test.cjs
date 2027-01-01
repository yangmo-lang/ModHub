// 一個官方帳號有多個角色時的更新、預設帳號與離愁軒摘要；太久沒更新時的已墊
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let picked = '';
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === 'electron'
    ? { dialog: { showOpenDialog: async () => ({ filePaths: [picked] }) }, shell: {}, BrowserWindow: class {}, session: {} }
    : load.call(this, name, ...rest);
};
const login = require('../electron/gacha/login.cjs');
const gi = require('../electron/gacha/gi.cjs');
const ef = require('../electron/gacha/endfield.cjs');
const stats = require('../electron/gacha/stats.cjs');
const visual = require('../electron/gacha/visual.cjs');
const gacha = require('../electron/gacha/index.cjs');

const DAY = 86400000;
const MAIN = '800000001';
const ALT = '900000002';

function setup(t, fetchRecords) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-gacha-acc-'));
  const saved = [login.hoyoRoles, login.hoyoAuthKey, gi.fetchRecords];
  t.after(() => { [login.hoyoRoles, login.hoyoAuthKey, gi.fetchRecords] = saved; fs.rmSync(dir, { recursive: true, force: true }); });
  login.hoyoRoles = async () => [{ uid: MAIN, name: '主號', region: 'os_asia' }, { uid: ALT, name: '小號', region: 'os_cht' }];
  login.hoyoAuthKey = async (r) => ({ authkey: r.uid });
  gi.fetchRecords = fetchRecords;
  const h = {};
  gacha.register({ handle: (c, f) => { h[c] = f; } }, { userData: () => dir, xxmiRoot: () => dir, emit() {}, getCodex: async () => ({ sections: [] }) });
  return { dir, call: (c, ...a) => h[c]({}, ...a) };
}
const pulls = (auth, n) => Array.from({ length: n }, (_, i) => gi.norm({ id: `${auth.authkey}${1000 + i}`, gacha_type: '301', rank_type: '3', time: '2026-12-20 10:00:00', name: 'x' }, gi.POOLS[0], 'os_asia'));

test('沒抽過卡的小號不建帳號，首頁看主號', async (t) => {
  const { call } = setup(t, async (a) => ({ records: a.authkey === MAIN ? pulls(a, 50) : [] }));
  await call('gacha:update', 'GIMI', { mode: 'account' });
  assert.deepStrictEqual((await call('gacha:accounts', 'GIMI')).map((a) => a.id), [MAIN]);
  assert.strictEqual((await call('gacha:overview')).GIMI.account.id, MAIN);
});

test('兩個角色都有紀錄：預設抽得多的；正在看小號時更新完還是小號', async (t) => {
  const { call } = setup(t, async (a) => { await new Promise((r) => setTimeout(r, 5)); return { records: pulls(a, a.authkey === MAIN ? 50 : 3) }; });
  assert.strictEqual((await call('gacha:update', 'GIMI', { mode: 'account' })).account.id, MAIN);
  assert.deepStrictEqual((await call('gacha:accounts', 'GIMI')).map((a) => a.id), [MAIN, ALT]);
  assert.strictEqual((await call('gacha:update', 'GIMI', { mode: 'account', accountId: ALT })).account.id, ALT);
});

test('一個角色失敗：其他角色照樣更新並說明；全部失敗才報錯', async (t) => {
  let bad = [MAIN];
  const { call } = setup(t, async (a) => { if (bad.includes(a.authkey)) throw new Error('請求太頻繁'); return { records: pulls(a, 5) }; });
  const r = await call('gacha:update', 'GIMI', { mode: 'account' });
  assert.strictEqual(r.account.id, ALT);
  assert.match(r.warning, /主號更新失敗：.*請求太頻繁/);
  bad = [MAIN, ALT];
  await assert.rejects(call('gacha:update', 'GIMI', { mode: 'account' }), /請求太頻繁/);
});

test('全部角色都沒有紀錄：說明原因，不存空帳號', async (t) => {
  const { call } = setup(t, async () => ({ records: [] }));
  await assert.rejects(call('gacha:update', 'GIMI', { mode: 'account' }), /沒有任何/);
  assert.deepStrictEqual(await call('gacha:accounts', 'GIMI'), []);
});

test('超過官方保留期限才更新：講明中間可能有缺', async (t) => {
  const { dir, call } = setup(t, async (a) => ({ records: a.authkey === MAIN ? pulls(a, 5) : [] }));
  const f = path.join(dir, 'gacha', 'GIMI', `${MAIN}.json`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ account: { id: MAIN, uid: MAIN }, updatedAt: Date.now() - 200 * DAY, records: [{ id: '1', pool: 'gi:301', name: 'y', tier: 'low', time: 1 }] }));
  assert.match((await call('gacha:update', 'GIMI', { mode: 'account' })).warning, /可能有紀錄查不到/);
  assert.ok(!(await call('gacha:update', 'GIMI', { mode: 'account' })).warning);
});

test('離愁軒摘要補到畫面上選的帳號', async (t) => {
  const { dir, call } = setup(t, async () => ({ records: [] }));
  const d = path.join(dir, 'gacha', 'EFMI');
  fs.mkdirSync(d, { recursive: true });
  for (const [id, at] of [['gryphline-1111111', 1000], ['gryphline-2222222', 2000]]) fs.writeFileSync(path.join(d, `${id}.json`), JSON.stringify({ account: { id }, updatedAt: at, records: [] }));
  picked = path.join(dir, 'x.json');
  fs.writeFileSync(picked, JSON.stringify({ limited: [{ head: '舊池 5月1日 ~ 5月20日 合计 30 抽 垫 30', items: [] }] }));
  assert.strictEqual((await call('gacha:import', 'EFMI', 'gryphline-1111111')).account.id, 'gryphline-1111111');
  assert.strictEqual((await call('gacha:import', 'EFMI')).account.id, 'gryphline-2222222');
});

test('已墊不會超過保底：從空白最久的地方斷開；沒有明顯空白就照實累計', () => {
  const c = stats.pityCounter(80);
  for (let i = 0; i < 60; i++) c.add(i * 1000);
  for (let i = 0; i < 20; i++) c.add(150 * DAY + i * 1000);
  assert.strictEqual(c.n, 80); // 剛好到上限：分不出有沒有缺，不動
  c.add(150 * DAY + 50000);
  assert.strictEqual(c.n, 21);
  const same = stats.pityCounter(80);
  for (let i = 0; i < 85; i++) same.add(i * 1000);
  assert.strictEqual(same.n, 85);
});

const efChar = (id, time, tier = 'low') => ef.normChar({ seqId: id, poolId: 's1', poolName: 'p', charName: tier === 'top' ? '甲' : '乙', rarity: tier === 'top' ? 6 : 4, gachaTs: time }, 'E_CharacterGachaPoolType_Special');

test('缺一段之後：抽卡頁、統計與逐抽格子的抽數一致', () => {
  const T = Date.UTC(2026, 7, 1);
  const recs = [];
  for (let i = 1; i <= 60; i++) recs.push(efChar(i, T + i * 1000));
  for (let i = 201; i <= 250; i++) recs.push(efChar(i, T + 150 * DAY + i * 1000));
  assert.strictEqual(visual.buildEndfield(recs).groups[0].pityNow, 50);
  assert.strictEqual(stats.summary(recs, ef.rulesFor(recs)).pools[0].pity, 50);
  recs.push(efChar(251, T + 150 * DAY + 251000, 'top'));
  assert.strictEqual(visual.buildEndfield(recs).groups[0].banners[0].entries[0].pity, 51);
  assert.strictEqual(visual.pullGrid(recs, {}, { pool: 'char:E_CharacterGachaPoolType_Special' })[0].n, 51);
});

test('終末地武器：最近抽的是常駐申領時沒有 80 抽保證', () => {
  const w = (id, pool, time) => ef.normWeapon({ seqId: id, weaponName: 'w', rarity: 4, gachaTs: time }, { poolId: pool, poolName: pool });
  const recs = [];
  for (let i = 1; i <= 30; i++) recs.push(w(i, 'special_a', DAY + i));
  for (let i = 31; i <= 40; i++) recs.push(w(i, 'weaponbox_constant_2', 2 * DAY + i));
  const g = visual.refineEndfieldUps(visual.buildEndfield(recs)).groups[0];
  assert.strictEqual(g.bigPity, null);
  assert.deepStrictEqual(g.banners.map((b) => [b.special, b.pad, b.paid]), [[false, 10, 10], [true, 30, 30]]);
});

test('缺一段時，沒算進已墊的抽數不會灌進平均 UP 抽數', () => {
  const avg = (gap) => {
    const T = Date.UTC(2026, 0, 1); // 太小的數字會被當成秒
    const recs = [];
    for (let i = 1; i <= 50; i++) recs.push(efChar(i, T + i * 1000, i === 50 ? 'top' : 'low'));
    for (let i = 51; i <= 120; i++) recs.push(efChar(i, T + i * 1000));
    for (let i = 121; i <= 140; i++) recs.push(efChar(i, T + DAY * gap + i * 1000));
    const g = visual.addUpAverages(visual.buildEndfield(recs)).groups[0];
    return [g.pityNow, g.avgUp.avg];
  };
  assert.deepStrictEqual(avg(10), [90, 50]);
  assert.deepStrictEqual(avg(120), [20, 50]);
});

test('絕區零官方統計讀不到、又沒有逐抽紀錄：說讀取失敗，不說沒有紀錄', async (t) => {
  const zzz = require('../electron/gacha/zzz.cjs');
  const { call } = setup(t, async () => ({ records: [] }));
  const saved = [zzz.fetchRecords, login.hoyoOfficial];
  t.after(() => { [zzz.fetchRecords, login.hoyoOfficial] = saved; });
  zzz.fetchRecords = async () => ({ records: [], warning: '重映讀取失敗' });
  login.hoyoOfficial = async () => { throw new Error('HTTP 503'); };
  await assert.rejects(call('gacha:update', 'ZZMI', { mode: 'account' }), /沒有讀到任何紀錄：.*重映讀取失敗/);
});
