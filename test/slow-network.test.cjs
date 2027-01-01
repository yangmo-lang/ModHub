// 網路慢、沒回應、斷線時：本機有的資料要馬上看得到；批次與縮圖不讓人等。資料全是編的
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

const electron = { dialog: {}, shell: {}, BrowserWindow: class {}, session: { fromPartition: () => ({ cookies: { get: async () => [], flushStore: async () => {} }, fetch: async () => ({ ok: false, status: 401 }) }) } };
const origLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : origLoad.call(this, request, ...rest); };

const gacha = require('../electron/gacha/index.cjs');
const ef = require('../electron/gacha/endfield.cjs');
const net = require('../electron/net.cjs');
const schedule = require('../electron/schedule.cjs');
const gb = require('../electron/sources/gamebanana.cjs');
const thumbs = require('../electron/thumbs.cjs');
const { createModsWatcher } = require('../electron/watcher.cjs');
const { createCache } = require('../electron/planner/cache.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-slow-'));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});
const down = () => Promise.reject(new TypeError('fetch failed'));

// ---------- 抽卡紀錄 ----------
function gachaApp({ getCodex = never } = {}) {
  const ud = tmp();
  const handlers = {};
  const sent = [];
  gacha.register({ handle: (k, f) => { handlers[k] = f; } }, { userData: () => ud, xxmiRoot: () => '', emit: (c, p) => sent.push([c, p]), getCodex });
  const write = (rel, data) => { const f = path.join(ud, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data)); return f; };
  const pools = () => JSON.parse(fs.readFileSync(path.join(ud, 'gacha/EFMI/_meta/pools.json'), 'utf8'));
  return { sent, write, pools, call: (c, ...a) => handlers[c]({}, ...a) };
}
const SP = 'char:E_CharacterGachaPoolType_Special';
const efAccount = (id, ...banners) => ({ account: { id, uid: id, provider: 'gryphline', serverId: '2' }, updatedAt: 1, records: banners.map((b, i) => ({ id: `${id}${i}`, pool: SP, poolName: '特許尋訪', bannerId: b, bannerName: b, name: '萊萬汀', rarity: 6, tier: 'top', kind: '角色', time: 1000 + i, seq: i })) });
const zAccount = { account: { id: '1', uid: '1' }, updatedAt: 1, records: [{ id: '1', pool: 'zzz:2', poolName: '獨家頻段', name: '甲', rarity: 4, tier: 'top', kind: '代理人', time: 1000 }] };

test('抽卡：網路完全沒回應、圖鑑也沒有，照樣馬上看得到本機紀錄', async (t) => {
  t.mock.method(ef, 'fetchPoolContent', never);
  t.mock.method(net, 'getText', never);
  const { call, write } = gachaApp();
  write('gacha/EFMI/1.json', efAccount('1', 'p1'));
  write('gacha/ZZMI/1.json', zAccount);
  for (const g of ['EFMI', 'ZZMI']) {
    const v = await Promise.race([call('gacha:visual', g, '1'), tick(1500)]);
    assert.ok(v?.groups.length, g);
  }
});

test('終末地卡池：背景查到才通知一次，重讀不會再查；兩個帳號接著查，不同時跑', async (t) => {
  let running = 0; let peak = 0;
  const asked = [];
  t.mock.method(ef, 'fetchPoolContent', async (_p, _s, id) => {
    asked.push(id); running++; peak = Math.max(peak, running); await tick(2); running--;
    return id === 'gone' ? null : { name: id, up6: '萊萬汀', all6: ['萊萬汀'], fetchedAt: Date.now() };
  });
  const { call, write, sent, pools } = gachaApp();
  write('gacha/EFMI/1.json', efAccount('1', 'p1', 'gone'));
  write('gacha/EFMI/2.json', efAccount('2', 'p2'));
  await call('gacha:visual', 'EFMI', '1');
  await call('gacha:visual', 'EFMI', '2');
  for (let i = 0; i < 400 && sent.length < 2; i++) await tick(); // 等到兩輪都做完：電腦忙的時候固定等幾十毫秒不夠
  assert.deepEqual(asked, ['standard', 'p1', 'gone', 'p2']);
  assert.equal(peak, 1);
  assert.equal(pools().gone.missing, true, '官方說沒有的才記成查無');
  assert.deepEqual(sent, [['gacha:refreshed', { gameId: 'EFMI' }], ['gacha:refreshed', { gameId: 'EFMI' }]]);
  await call('gacha:visual', 'EFMI', '1');
  await tick(30);
  assert.equal(asked.length, 4);
  assert.equal(sent.length, 2, '沒有新內容就不通知，畫面才不會一直重讀');
});

test('終末地卡池：連不上不記成查無、不一個一個等，冷卻時間內不再試', async (t) => {
  let asked = 0;
  t.mock.method(ef, 'fetchPoolContent', () => { asked++; return down(); });
  const { call, write, sent, pools } = gachaApp();
  write('gacha/EFMI/1.json', efAccount('1', 'p1', 'p2', 'p3'));
  for (let i = 0; i < 3; i++) { await call('gacha:visual', 'EFMI', '1'); await tick(10); }
  assert.equal(asked, 1);
  assert.throws(pools, /ENOENT/);
  assert.deepEqual(sent, []);
});

test('終末地卡池：官方只有一個卡池出錯時跳過它，後面的照查；全部出錯就停', async (t) => {
  let asked = [];
  let bad = (id) => id === 'p1';
  t.mock.method(ef, 'fetchPoolContent', async (_p, _s, id) => { asked.push(id); if (bad(id)) throw new Error('HTTP 500（/x）'); return { name: id, up6: '甲', all6: ['甲'], fetchedAt: Date.now() }; });
  const one = gachaApp();
  one.write('gacha/EFMI/1.json', efAccount('1', 'p1', 'p2'));
  await one.call('gacha:visual', 'EFMI', '1');
  for (let i = 0; i < 400 && !one.sent.length; i++) await tick();
  assert.deepEqual(asked, ['standard', 'p1', 'p2']);
  assert.deepEqual(Object.keys(one.pools()), ['standard', 'p2'], '出錯的不記成查無');
  asked = []; bad = () => true;
  const all = gachaApp();
  all.write('gacha/EFMI/1.json', efAccount('1', 'p1', 'p2', 'p3', 'p4'));
  await all.call('gacha:visual', 'EFMI', '1');
  await tick(40);
  assert.equal(asked.length, 3);
});

test('fetchPoolContent：連不上、回來的是網頁要丟錯', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (f) => { queueMicrotask(f); return 0; }); // 重試不等
  t.mock.method(globalThis, 'fetch', down);
  await assert.rejects(ef.fetchPoolContent('gryphline', '2', 'p1'), /fetch failed/);
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>'));
  await assert.rejects(ef.fetchPoolContent('gryphline', '2', 'p1'), (e) => e.name === 'SyntaxError');
});

test('絕區零卡池歷史：內容一樣不通知，有變才通知', async (t) => {
  let found = [{ start: 1, end: 2, version: '1', phase: 1, kind: '', characters: [{ name: '甲' }] }];
  t.mock.method(net, 'getText', async () => '');
  t.mock.method(schedule, 'parseBannerHistory', () => found);
  const { call, write, sent } = gachaApp();
  write('gacha/ZZMI/1.json', zAccount);
  const old = { fetchedAt: 1, pools: found.map((p) => ({ ...p })) };
  write('gacha/ZZMI/_meta/bannerhistory.json', old);
  await call('gacha:visual', 'ZZMI', '1');
  await tick(20);
  assert.deepEqual(sent, []);
  found = [{ ...found[0], characters: [{ name: '乙' }] }];
  write('gacha/ZZMI/_meta/bannerhistory.json', old);
  await call('gacha:visual', 'ZZMI', '1');
  await tick(20);
  assert.deepEqual(sent, [['gacha:refreshed', { gameId: 'ZZMI' }]]);
});

// ---------- 網路逾時 ----------
test('清單：沒回應只等一次、不重試逾時；馬上失敗的照常重試；預設仍會重試逾時', async () => {
  let n = 0;
  const hang = (_u, i) => { n++; return new Promise((_r, rej) => { i.signal.addEventListener('abort', () => rej(i.signal.reason)); setTimeout(() => {}, 200); }); };
  const sleep = async () => {};
  await assert.rejects(net.retryFetch('https://x.test/', {}, { ...net.INTERACTIVE, timeoutMs: 10, sleep, fetchImpl: hang }), (e) => e.timeout === true);
  assert.equal(n, 1);
  n = 0;
  await assert.rejects(net.retryFetch('https://x.test/', {}, { ...net.INTERACTIVE, sleep, fetchImpl: () => { n++; return down(); } }), /fetch failed/);
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(net.retryFetch('https://x.test/', {}, { timeoutMs: 10, sleep, fetchImpl: hang }), (e) => e.timeout === true);
  assert.equal(n, 3);
});

test('只有線上清單縮短逾時；下載與更新用的 MOD 詳情照舊 30 秒', async (t) => {
  const asked = [];
  const real = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms) => { asked.push(ms); return real.call(AbortSignal, ms); });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ _aRecords: [], _idRow: 1 })));
  await gb.list('SRMI');
  await gb.details('1');
  assert.deepEqual(asked, [10000, 30000]);
});

// ---------- 養成資料快取 ----------
test('養成：有舊資料時全部加起來只等一次，背景抓到後寫進快取並通知', async () => {
  const dir = tmp();
  const clock = { t: 1000 };
  const opts = { now: () => clock.t, freshMs: 10 };
  const seed = createCache(() => dir, opts);
  for (const k of ['a', 'b', 'c']) await seed.get('SRMI', k, '1', async () => `舊${k}`);
  clock.t = 5000;
  const cache = createCache(() => dir, { ...opts, now: () => clock.t + (Date.now() - t0), staleWaitMs: 40, freshMs: 2000 });
  const t0 = Date.now();
  const go = {};
  const fresh = [];
  const load = (k) => () => new Promise((r) => { go[k] = () => r(`新${k}`); });
  for (const k of ['a', 'b', 'c']) assert.deepEqual(await cache.get('SRMI', k, '2', load(k), { onFresh: () => fresh.push(k) }), { data: `舊${k}`, staleAt: 1000 });
  assert.ok(Date.now() - t0 < 110, `等了 ${Date.now() - t0} 毫秒`);
  await tick();
  for (const k of ['a', 'b', 'c']) go[k]();
  await tick();
  assert.deepEqual(fresh.sort(), ['a', 'b', 'c']);
  assert.deepEqual(await cache.get('SRMI', 'b', '2', never), { data: '新b' });
});

test('養成：沒有舊資料又沒回應，到時間就說逾時；晚到的仍寫進快取', async () => {
  const dir = tmp();
  const cache = createCache(() => dir, { waitMs: 20 });
  let done;
  await assert.rejects(cache.get('SRMI', 'a', '1', () => new Promise((r) => { done = r; })), (e) => e.timeout && /連線逾時/.test(e.message));
  done('晚到');
  await tick();
  assert.deepEqual(await cache.get('SRMI', 'a', '1', never), { data: '晚到' });
});

test('養成：沒有舊資料時逾時後重試，接上原本的下載', async () => {
  const dir = tmp();
  const cache = createCache(() => dir, { waitMs: 20 });
  let loads = 0; let done;
  const load = () => { loads++; return new Promise((r) => { done = r; }); };
  await assert.rejects(cache.get('SRMI', 'a', '1', load), (e) => e.timeout);
  const again = cache.get('SRMI', 'a', '1', load);
  done('到了');
  assert.deepEqual(await again, { data: '到了' });
  assert.equal(loads, 1);
});

test('養成：按重新整理後不接著等卡住的舊下載', async () => {
  const dir = tmp();
  const cache = createCache(() => dir, { staleWaitMs: 15 });
  await cache.get('SRMI', 'a', '1', async () => '舊');
  await cache.get('SRMI', 'a', '2', never);
  cache.expire('SRMI');
  assert.deepEqual(await cache.get('SRMI', 'a', '2', async () => '新'), { data: '新' });
});

// ---------- 縮圖排隊 ----------
test('縮圖：後來的一批先做，同一批照順序，捲回來的提前，舊的最後仍做完', async () => {
  let clock = 0;
  const limit = thumbs.limiter(1, { now: () => clock });
  const order = [];
  let open;
  const gate = limit(() => new Promise((r) => { open = r; }));
  const all = [gate];
  const ask = (...names) => { for (const n of names) all.push(limit(async () => { order.push(n); }, n)); clock += 1000; };
  await tick();
  ask('舊1', '舊2', '舊3');
  ask('中1', '中2');
  ask('新1', '新2');
  limit.touch('舊2');
  limit.touch('沒有這張');
  open();
  await Promise.all(all);
  assert.deepEqual(order, ['舊2', '新1', '新2', '中1', '中2', '舊1', '舊3']);
  assert.equal(limit.pending(), 0);
});

// ---------- 批次時暫停監看 ----------
function fakeWatch() {
  const opened = [];
  const watch = (dir, _o, cb) => { const e = new EventEmitter(); e.open = true; e.close = () => { e.open = false; }; e.fire = cb; opened.push(e); return e; };
  return { opened, watch, live: () => opened.filter((e) => e.open) };
}

test('監看暫停：恢復後通知其他視窗，只恢復一次；兩批重疊時等最後一批', async () => {
  const f = fakeWatch();
  const calls = [];
  const w = createModsWatcher({ onChange: (k, skip) => calls.push([k, skip]), debounceMs: 5, watch: f.watch });
  const dir = tmp();
  w.set('SRMI', dir);
  const a = w.pause(7);
  assert.equal(f.live().length, 0);
  const b = w.pause(8);
  assert.equal(w.set('SRMI', dir), true, '期間有人掃描也不重開');
  a(); a();
  assert.equal(f.live().length, 0);
  b();
  assert.equal(f.live().length, 1);
  await tick(40);
  assert.deepEqual(calls, [['SRMI', null]], '兩個視窗都動過：都要通知');
  f.live()[0].fire('rename', 'X');
  await tick(40);
  assert.equal(calls.length, 2, '恢復後外面的改動照樣收得到');
  w.pause(7)();
  await tick(40);
  assert.deepEqual(calls[2], ['SRMI', 7]);
  w.stop();
});

test('監看暫停：期間資料夾不見、換了資料夾、停止都不會出錯', async () => {
  const f = fakeWatch();
  const calls = [];
  const w = createModsWatcher({ onChange: (k, skip) => calls.push([k, skip]), debounceMs: 5, watch: f.watch });
  const dir = tmp();
  w.set('SRMI', dir);
  let resume = w.pause(7);
  fs.rmSync(dir, { recursive: true });
  resume();
  assert.deepEqual([calls, w.watching], [[['SRMI', null]], null]);
  w.set('SRMI', tmp());
  resume = w.pause(7);
  w.set('GIMI', tmp());
  resume();
  assert.equal(f.live().length, 1);
  assert.equal(w.watching.key, 'GIMI');
  resume = w.pause(7);
  w.stop();
  resume();
  assert.equal(f.live().length, 0);
});

test('監看暫停：真的資料夾，期間改名不逐一通知，之後的改動收得到', { skip: process.platform !== 'win32' }, async () => {
  const dir = tmp();
  for (let i = 0; i < 20; i++) fs.mkdirSync(path.join(dir, `m${i}`));
  const calls = [];
  const w = createModsWatcher({ onChange: (_k, skip) => calls.push(skip), debounceMs: 60 });
  w.set('SRMI', dir);
  try {
    const resume = w.pause(7);
    for (let i = 0; i < 20; i++) fs.renameSync(path.join(dir, `m${i}`), path.join(dir, `DISABLED_m${i}`));
    resume();
    await tick(300);
    assert.deepEqual(calls, [7]);
    fs.mkdirSync(path.join(dir, '外面加的'));
    for (let i = 0; i < 40 && calls.length < 2; i++) await tick(50);
    assert.deepEqual(calls, [7, null]);
  } finally { w.stop(); }
});
