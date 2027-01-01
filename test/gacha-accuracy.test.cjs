// 抽卡數字的正確性：復刻頻段下載、常駐武器與 UP 推斷、卡池種類、離愁軒墊抽接續。資料全是編的，時間固定
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const electron = { dialog: {}, shell: {}, BrowserWindow: class {}, session: { fromPartition: () => ({ cookies: { get: async () => [], flushStore: async () => {} }, fetch: async () => ({ ok: false, status: 401 }) }) } };
const origLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : origLoad.call(this, request, ...rest); };

const gacha = require('../electron/gacha/index.cjs');
const zzz = require('../electron/gacha/zzz.cjs');
const visual = require('../electron/gacha/visual.cjs');
const uigf = require('../electron/gacha/uigf.cjs');
const stats = require('../electron/gacha/stats.cjs');
const net = require('../electron/net.cjs');
const schedule = require('../electron/schedule.cjs');

const NOW = new Date(2026, 5, 20, 12).getTime();
const at = (m, d, h = 12) => new Date(2026, m - 1, d, h).getTime();
const AUTH = { authkey: 'k', authkey_ver: '1', sign_type: '2', game_biz: 'nap_global', region: '', lang: 'zh-tw', host: 'example.invalid' };
const URL_IN = 'https://public-operation-nap-sg.hoyoverse.com/getGachaLog?authkey=a&auth_appid=webview_gacha&game_biz=nap_global';

/** 假的 getGachaLog：data[real_gacha_type] = 紀錄（新到舊）或錯誤 { retcode, message }；每頁 2 筆 */
function fakeApi(t, data) {
  const calls = [];
  zzz.RATE.gap = 0;
  zzz.RATE.backoff = 0;
  t.mock.method(globalThis, 'fetch', async (u) => {
    const q = new URL(u).searchParams;
    const type = q.get('real_gacha_type');
    calls.push([type, q.get('end_id')]);
    const src = typeof data[type] === 'function' ? data[type](q.get('end_id')) : data[type] || [];
    if (!Array.isArray(src)) return new Response(JSON.stringify(src), { status: 200 });
    const from = q.get('end_id') === '0' ? 0 : src.findIndex((x) => x.id === q.get('end_id')) + 1;
    return new Response(JSON.stringify({ retcode: 0, data: { list: src.slice(from, from + 2) } }), { status: 200 });
  });
  return calls;
}
const row = (id, type, extra = {}) => ({ id: String(id), uid: '10000001', gacha_type: String(type), name: `x${id}`, rank_type: '2', time: '2026-06-01 10:00:00', ...extra });
const byPool = (records) => records.reduce((o, r) => ({ ...o, [r.pool]: [...(o[r.pool] || []), r.id] }), {});

function setup() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-gacha-'));
  const handlers = {};
  gacha.register({ handle: (c, fn) => { handlers[c] = fn; } }, { userData: () => userData, xxmiRoot: () => userData, emit: () => {} });
  const write = (rel, body) => { const f = path.join(userData, 'gacha', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(body)); return f; };
  return { userData, write, call: (c, ...args) => handlers[c]({}, ...args) };
}

// ---------- 復刻頻段 ----------

test('絕區零：獨家重映與音擎回響第一次抓到底，本機已有別池紀錄也不會提早停；之後遇到已有的就停', async (t) => {
  const data = { 2: [row(9, 2), row(8, 2), row(7, 2)], 102: [row(25, 102), row(24, 102), row(23, 102), row(22, 102), row(21, 102)], 103: [row(31, 103)] };
  let calls = fakeApi(t, data);
  // 24 已經在本機（例如以前歸在別池）：第一次抓時不能把它當成停止點
  const r = await zzz.fetchRecords(AUTH, new Set(['8', '7', '24']), null, { knownPools: new Set(['zzz:2']) });
  assert.deepEqual(byPool(r.records), { 'zzz:2': ['9'], 'zzz:102': ['25', '23', '22', '21'], 'zzz:103': ['31'] });
  assert.equal(r.warning, undefined);
  assert.equal(calls.filter(([type]) => type === '2').length, 1, '已有紀錄的池照舊遇到就停');

  calls = fakeApi(t, data);
  const again = await zzz.fetchRecords(AUTH, new Set(['25', '24', '23', '22', '21', '31', '9', '8', '7']), null, { knownPools: new Set(['zzz:2', 'zzz:102', 'zzz:103']) });
  assert.equal(again.records.length, 0);
  assert.equal(calls.filter(([type]) => type === '102').length, 1);
});

test('絕區零：復刻頻段查詢失敗時其他池照存，並講出是哪一池；抓到一半的不留', async (t) => {
  fakeApi(t, {
    2: [row(9, 2), row(8, 2)], 5: [row(5, 5)],
    102: (endId) => (endId === '0' ? [row(25, 102), row(24, 102), row(23, 102)] : { retcode: -500, message: 'boom' }),
    103: [row(31, 103)],
  });
  const r = await zzz.fetchRecords(AUTH, new Set(), null, { knownPools: new Set() });
  assert.deepEqual(byPool(r.records), { 'zzz:2': ['9', '8'], 'zzz:5': ['5'], 'zzz:103': ['31'] }, '102 只留前半的話，下次會停在這裡、更早的永遠漏掉');
  assert.match(r.warning, /獨家重映讀取失敗/);
  assert.doesNotMatch(r.warning, /音擎回響/);
});

test('絕區零：官方不認得類型而回傳別池的紀錄時，不會把那些紀錄改歸到復刻頻段', async (t) => {
  const main = [row(9, 2), row(8, 2)];
  fakeApi(t, { 2: main, 102: main, 103: main.map((x) => ({ ...x, gacha_type: undefined })) });
  const r = await zzz.fetchRecords(AUTH, new Set(), null, { knownPools: new Set() });
  assert.deepEqual(byPool(r.records), { 'zzz:2': ['9', '8'] });
  assert.match(r.warning, /獨家重映.*其他類型/);
});

test('絕區零：一般頻段失敗仍算整次失敗；查 uid 時復刻頻段出錯不擋', async (t) => {
  fakeApi(t, { 2: { retcode: -500, message: 'boom' } });
  await assert.rejects(zzz.fetchRecords(AUTH), /boom/);
  fakeApi(t, { 102: { retcode: -500, message: 'boom' }, 103: [row(31, 103)] });
  assert.equal(await zzz.probeUid(AUTH), '10000001');
});

test('絕區零更新：復刻頻段失敗，其他紀錄存檔、舊紀錄不動，警告帶到畫面', async (t) => {
  const { call, write } = setup();
  const f = write('ZZMI/10000001.json', { account: { id: '10000001', uid: '10000001' }, updatedAt: 1, records: [{ id: '7', pool: 'zzz:2', name: 'x7', tier: 'low', time: 1 }] });
  fakeApi(t, { 2: [row(9, 2), row(7, 2)], 102: { retcode: -1, message: 'bad type' }, 103: [row(31, 103)] });
  const v = await call('gacha:update', 'ZZMI', { url: URL_IN });
  assert.match(v.warning, /獨家重映讀取失敗/);
  assert.equal(v.added, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).records.map((r) => [r.id, r.pool]), [['7', 'zzz:2'], ['9', 'zzz:2'], ['31', 'zzz:103']]);
});

test('絕區零復刻頻段：統計、圖像化總覽、官方統計對照、UIGF 都各自獨立', () => {
  const rec = (id, pool, extra = {}) => ({ id: String(id), pool, name: `x${id}`, tier: 'low', rarity: 2, time: at(6, 1) + id, timeText: '2026-06-01 12:00:00', ...extra });
  const records = [rec(1, 'zzz:2'), rec(2, 'zzz:102'), rec(3, 'zzz:102', { tier: 'top', rarity: 4, name: '甲' }), rec(4, 'zzz:102'), rec(5, 'zzz:103'), rec(6, 'zzz:103')];
  const s = stats.summary(records, zzz.rulesFor());
  assert.deepEqual(s.pools.map((p) => [p.label, p.pity, p.pityMax]), [['獨家頻段', 1, 90], ['獨家重映', 1, 90], ['音擎回響', 2, 80]]);

  const v = visual.addUpAverages(visual.buildZzzFromRecords(records, {}, { now: NOW }));
  assert.deepEqual(v.groups.map((g) => [g.key, g.pool, g.pityNow]), [['zzz:2', 'zzz:2', 1], ['GACHA_TYPE_CHARACTER_RETURN', 'zzz:102', 1], ['GACHA_TYPE_WEAPON_RETURN', 'zzz:103', 2]]);
  assert.equal(v.totals.avgUpChar.pulls, 2, '復刻的抽數也算進平均');

  const type = (n) => ({ stat: { total_count: 10, next_s_cur_times: n }, hist: [], cur: [] });
  const official = { fetchedAt: at(5, 1), index: { total: 20, s: 0 }, types: { GACHA_TYPE_CHARACTER_UP: type(4), GACHA_TYPE_CHARACTER_RETURN: type(4) } };
  const o = visual.buildZzz(records.slice(0, 2), official, {}, { now: NOW });
  assert.deepEqual(o.groups.map((g) => g.pityNow), [5, 5], '已墊剛好相同時也不能互相加');

  const back = uigf.fromUIGF('ZZMI', JSON.parse(JSON.stringify(uigf.toUIGF('ZZMI', [{ account: { id: '10000001', uid: '10000001' }, records }]))));
  assert.deepEqual(back[0].records.map((r) => r.pool), records.map((r) => r.pool));
  assert.equal(back[0].skipped, 0);
});

// ---------- 卡池種類 ----------

const pool = (kind, names) => ({ start: at(6, 1), end: at(6, 20), version: '9.9', phase: 1, ...(kind === undefined ? {} : { kind }), characters: names.map((name) => ({ name })) });
const zTop = (id, name, extra = {}) => ({ id: String(id), pool: 'zzz:2', name, tier: 'top', rarity: 4, time: at(6, 5) + id, ...extra });

test('卡池資料：贈送、自選、自訂名單不算 UP；原神集錄與週年自選也不算', () => {
  const bh = [pool('', ['甲角色']), pool('giveaway', ['乙角色']), pool('selector', ['丙角色']), pool('custom', ['丁角色']), pool('chronicled', ['戊角色']), pool('anniversary', ['己角色'])];
  assert.deepEqual([...visual.activeUps(bh, at(6, 5))].length, 1);
  const v = visual.markUpGuess(visual.buildZzzFromRecords([zTop(1, '甲角色'), zTop(2, '丁角色')], {}, { bhPools: bh, now: NOW }), bh);
  assert.deepEqual(v.groups[0].banners[0].entries.map((e) => [e.name, e.isUp]), [['丁角色', false], ['甲角色', true]]);
  assert.equal(v.totals.upWin, 0.5);
  const gi = visual.buildGi([{ id: '1', pool: 'gi:301', name: '戊角色', tier: 'top', rarity: 5, time: at(6, 5) }], {}, { bhPools: [pool('chronicled', ['戊角色']), pool('character', ['甲角色'])] });
  assert.equal(gi.groups[0].banners[0].entries[0].isUp, false);
});

test('獨家重映：對不到 UP 又不是常駐的標成不確定', () => {
  const bh = [pool('', ['甲角色'])];
  const v = visual.buildZzzFromRecords([zTop(1, '甲角色', { pool: 'zzz:102' }), zTop(2, '貓又', { pool: 'zzz:102' }), zTop(3, '乙角色', { pool: 'zzz:102' })], {}, { bhPools: bh, now: NOW });
  assert.deepEqual(v.groups[0].banners[0].entries.map((e) => e.isUp), [null, false, true]);
});

test('卡池歷史快取：舊的沒有種類就重抓並存種類；離線時沿用舊的，但「是 UP」不算確定', async (t) => {
  t.mock.method(Date, 'now', () => NOW);
  const { call, write } = setup();
  write('ZZMI/10000001.json', { account: { id: '10000001' }, updatedAt: 1, records: [zTop(1, '甲角色')] });
  const old = { fetchedAt: NOW - 60000, pools: [pool(undefined, ['甲角色'])] };
  const cacheFile = write('ZZMI/_meta/bannerhistory.json', old);
  let online = false;
  let asked = 0;
  t.mock.method(net, 'getText', async () => { asked++; if (!online) throw new Error('fetch failed'); return ''; });
  t.mock.method(schedule, 'parseBannerHistory', () => [{ ...pool('', ['甲角色']), id: 'a' }]);
  let v = await call('gacha:visual', 'ZZMI', '10000001');
  assert.equal(asked, 1, '一分鐘前才抓的，沒有種類也要重抓');
  assert.equal(v.groups[0].upGuess, true);
  assert.equal(v.groups[0].banners[0].entries[0].isUp, true, '仍沿用舊資料');
  assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile, 'utf8')), old, '抓不到時不動舊快取');

  online = true;
  const fresh = setup();
  fresh.write('ZZMI/10000001.json', { account: { id: '10000001' }, updatedAt: 1, records: [zTop(1, '甲角色')] });
  const file2 = fresh.write('ZZMI/_meta/bannerhistory.json', old);
  v = await fresh.call('gacha:visual', 'ZZMI', '10000001');
  assert.equal(v.groups[0].upGuess, false);
  assert.equal(JSON.parse(fs.readFileSync(file2, 'utf8')).pools[0].kind, '');
  asked = 0;
  await fresh.call('gacha:visual', 'ZZMI', '10000001');
  assert.equal(asked, 0, '有種類的新快取照用');
});

// ---------- 官方統計的「進行中」 ----------

test('絕區零官方統計：狀態已結束、或結束時間早於現在的不標進行中，已墊照樣給', () => {
  const p = (state, end, name) => ({ version: '9.9', gacha_state: state, start_ts: at(5, 1) / 1000, end_ts: end / 1000, cur_item_list: [{ rarity: 'S', name }], cur_records: [] });
  const cur = [p('GACHA_STATE_IN_PROGRESS', at(6, 19), '甲'), p('GACHA_STATE_ENDED', at(6, 30), '乙'), p('GACHA_STATE_IN_PROGRESS', at(6, 25), '丙')];
  const v = visual.buildZzz([], { types: { GACHA_TYPE_CHARACTER_UP: { stat: { total_count: 9, next_s_cur_times: 3 }, hist: [], cur } } }, {}, { now: NOW });
  assert.deepEqual(v.groups[0].banners.map((b) => [b.name, b.current, Boolean(b.over)]), [['丙', true, false], ['乙', false, true], ['甲', false, true]]);
  assert.equal(v.groups[0].pityNow, 3);
});

// ---------- 終末地武器 ----------

let seq = 0;
const weapon = (bannerId, names, day, extra = {}) => names.flatMap((name, i) => Array.from({ length: 10 }, (_, k) => ({
  id: `w:${++seq}`, pool: `weapon:${bannerId}`, poolName: bannerId, bannerId, bannerName: bannerId, kind: 'weapon', time: at(5, day) + i * 1000 + k,
  ...(k === 9 && name ? { name, rarity: 6, tier: 'top' } : { name: '低', rarity: 4, tier: 'low' }), ...extra,
})));
const build = (records, poolInfo = {}, history = null) => visual.addUpAverages(visual.refineEndfieldUps(visual.mergeHistory(visual.buildEndfield(records, poolInfo), history, records), { poolInfo }));
const weaponUps = (v) => Object.fromEntries(v.groups.find((g) => g.key === 'weapon').banners.map((b) => [b.pool || b.name, b.entries.filter((e) => e.type === 'top').map((e) => [e.name, e.isUp]).reverse()]));

test('終末地武器：沒有官方資料時，池內唯一不是常駐的就是 UP', () => {
  const v = build(weapon('weaponbox_a', ['驍勇', '甲武器', '楔子', '甲武器'], 1));
  assert.deepEqual(weaponUps(v).weaponbox_a, [['驍勇', false], ['甲武器', true], ['楔子', false], ['甲武器', true]]);
  assert.deepEqual(v.totals.avgUpWeapon, { avg: 20, ups: 2, pulls: 40 });
  assert.equal(v.totals.upWin, 0.5);
});

test('終末地武器：分不出 UP 的池標成不確定，抽數也不算進平均', () => {
  const info = { weaponbox_b: { up6: '乙武器', all6: ['乙武器', '新常駐'] } };
  const v = build([
    ...weapon('weaponbox_a', ['甲武器', '丙武器'], 1), // 兩把都不在名單
    ...weapon('weaponbox_c', ['新常駐', '丁武器'], 2), // 常駐名單可以從別池的官方內容補
    ...weapon('weaponbox_d', ['乙武器'], 3), // 別池的官方 UP
    ...weapon('weaponbox_b', ['乙武器'], 4),
  ], info);
  const ups = weaponUps(v);
  assert.deepEqual(ups.weaponbox_a.map((x) => x[1]), [null, null]);
  assert.deepEqual(ups.weaponbox_c, [['新常駐', false], ['丁武器', true]]);
  assert.deepEqual(ups.weaponbox_d, [['乙武器', null]]);
  assert.deepEqual(v.totals.avgUpWeapon, { avg: 15, ups: 2, pulls: 30 });
  const same = build([...weapon('weaponbox_a', ['甲武器'], 1), ...weapon('weaponbox_b', ['甲武器'], 2)]);
  assert.deepEqual(Object.values(weaponUps(same)).flat().map((x) => x[1]), [null, null], '同一把在兩池都像 UP，多半是沒收到的常駐');
  assert.equal(same.totals.avgUpWeapon, null);
});

test('終末地武器：常駐申領沒有 UP，不列入平均與不歪率', () => {
  const v = build([...weapon('weaponbox_constant_1', ['己武器'], 1), ...weapon('weaponbox_a', ['己武器', '甲武器'], 2)]);
  assert.deepEqual(weaponUps(v), { weaponbox_constant_1: [['己武器', null]], weaponbox_a: [['己武器', false], ['甲武器', true]] });
  assert.deepEqual(v.totals.avgUpWeapon, { avg: 20, ups: 1, pulls: 20 });
});

const hTop = (name, pity, time, isUp = true) => ({ type: 'top', name, pity, isUp, free: false, time });
const hist = (groups, fetchedAt = at(6, 1)) => ({ source: 'lcx', fetchedAt, groups });

test('離愁軒武器：沒標「歪」的常駐武器也算歪，明確標歪的照舊', () => {
  const history = hist({ weapon: [
    { name: '甲池', start: at(3, 1), end: at(3, 9), total: 30, pad: 0, entries: [hTop('破碎君王', 10, at(3, 2)), hTop('甲武器', 10, at(3, 3)), hTop('甲武器', 10, at(3, 4))] },
    { name: '乙池', start: at(4, 1), end: at(4, 9), total: 20, pad: 0, entries: [hTop('怪武器', 10, at(4, 2), false), hTop('乙武器', 10, at(4, 3))] },
  ] });
  const v = build(weapon('weaponbox_c', ['丙武器'], 9), {}, history);
  assert.deepEqual(weaponUps(v), { weaponbox_c: [['丙武器', true]], 乙池: [['怪武器', false], ['乙武器', true]], 甲池: [['破碎君王', false], ['甲武器', true], ['甲武器', true]] });
  assert.equal(v.totals.upWin, 4 / 6);
});

// ---------- 離愁軒墊抽 ----------

const SPECIAL = 'char:E_CharacterGachaPoolType_Special';
const STANDARD = 'char:E_CharacterGachaPoolType_Standard';
const chars = (poolKey, bannerName, n, start, topAt = []) => Array.from({ length: n }, (_, i) => ({
  id: `c:${++seq}`, pool: poolKey, poolName: bannerName, bannerId: bannerName, bannerName, kind: 'character', time: start + i * 60000,
  ...(topAt.includes(i + 1) ? { name: `角色${i + 1}`, rarity: 6, tier: 'top' } : { name: '低', rarity: 4, tier: 'low' }),
}));
const pities = (v, key) => Object.fromEntries(v.groups.find((g) => g.key === key).banners.map((b) => [b.name, b.entries.filter((e) => e.type === 'top').map((e) => e.pity).reverse()]));

const REACH = [{ name: '武', start: at(5, 8), end: at(5, 9), total: 10, pad: 10, entries: [] }]; // 摘要一直到逐抽紀錄開始那天都有

test('離愁軒：只算當期的抽數補上前一期的墊抽，已含的不重複加，也接到逐抽紀錄', () => {
  const history = hist({ [SPECIAL]: [
    { name: '一', start: at(1, 1), end: at(1, 9), total: 50, pad: 20, entries: [hTop('A', 30, at(1, 2))] },
    { name: '二', start: at(2, 1), end: at(2, 9), total: 10, pad: 10, entries: [] },
    { name: '三', start: at(3, 1), end: at(3, 9), total: 45, pad: 5, entries: [hTop('B', 25, at(3, 2)), hTop('C', 15, at(3, 3))] },
    { name: '四', start: at(4, 1), end: at(4, 9), total: 40, pad: 7, entries: [hTop('D', 38, at(4, 2))] }, // 38 + 7 = 40 + 5：已含
  ], weapon: REACH });
  const records = chars(SPECIAL, '五', 40, at(5, 9), [30]);
  const v = build(records, {}, history);
  assert.deepEqual(pities(v, SPECIAL), { 一: [30], 二: [], 三: [55, 15], 四: [38], 五: [37] });
  assert.equal(v.groups[0].banners.find((b) => b.name === '二').pad, 30);
  assert.equal(v.groups[0].pityNow, 10, '出過 6★ 之後的已墊不受影響');
  const carry = visual.historyCarry(history, records)[SPECIAL];
  assert.equal(carry, 7);
  const grid = visual.pullGrid(records, {}, { pool: SPECIAL, carry });
  assert.equal(grid.find((x) => x.tier === 'top').n, 37);
});

test('離愁軒：補上去會超過保底、或摘要比逐抽紀錄舊時不硬接', () => {
  const groups = { [SPECIAL]: [
    { name: '一', start: at(1, 1), end: at(1, 9), total: 60, pad: 60, entries: [] },
    { name: '二', start: at(2, 1), end: at(2, 9), total: 40, pad: 7, entries: [hTop('B', 33, at(2, 2))] },
  ], weapon: REACH };
  const records = chars(SPECIAL, '五', 10, at(5, 9));
  assert.deepEqual(pities(build(records, {}, hist(groups)), SPECIAL).二, [33]);
  assert.equal(build(records, {}, hist(groups)).groups[0].pityNow, 17);
  assert.equal(build(records, {}, hist(groups, at(3, 1))).groups[0].pityNow, 10, '3 月讀的摘要，之後抽了什麼不知道');
  assert.equal(build(chars(SPECIAL, '五', 78, at(5, 9)), {}, hist(groups)).groups[0].pityNow, 78);
  assert.equal(build(records, {}, hist({ [SPECIAL]: groups[SPECIAL] })).groups[0].pityNow, 10, '摘要沒接到逐抽紀錄的開頭：上傳得太早，中間可能漏了');
});

test('離愁軒：跨到逐抽紀錄期間的常駐池，算出之前的抽數與墊抽；總覽的已墊一致', async () => {
  const b = { name: '基礎尋訪', start: at(1, 1), end: at(5, 10), total: 70, pad: 20, entries: [hTop('A', 50, at(2, 1), null)] };
  const records = chars(STANDARD, '基礎尋訪', 12, at(5, 9)); // 摘要的 20 墊抽裡有 12 抽在逐抽紀錄
  records.push(...chars(STANDARD, '基礎尋訪', 3, at(5, 20)));
  const history = hist({ [STANDARD]: [b] });
  const v = build(records, {}, history);
  const g = v.groups.find((x) => x.key === STANDARD);
  assert.equal(g.pityNow, 23);
  assert.deepEqual(g.banners.map((x) => [x.pulls, x.pad]), [[15, 23], [58, 8]]);
  assert.equal(v.totals.pulls, 73);
  assert.equal(v.totals.topRate, 1 / 73);
  assert.equal(build(records, {}, hist({ [STANDARD]: [b] }, at(5, 10, 13))).groups[0].pityNow, 15, '當天讀的摘要可能漏掉之後抽的，不硬算');

  const { call, write } = setup();
  write('EFMI/gryphline-1.json', { account: { id: 'gryphline-1', provider: 'gryphline' }, updatedAt: 1, records, history });
  const o = await call('gacha:overview');
  assert.equal(o.EFMI.summary.pools[0].pity, 23);
});

test('平均 UP：角色池有判斷不了的一期時整期不算，墊抽的歸屬跟著換', () => {
  const top = (isUp, pity) => ({ type: 'top', isUp, pity });
  const g = { key: SPECIAL, pityNow: 5, banners: [
    { end: 3, pulls: 45, free: 0, pad: 5, entries: [top(true, 60)] }, // 20 墊 + 40
    { end: 2, pulls: 50, free: 0, pad: 20, entries: [top(null, 40)] }, // 10 墊 + 30
    { end: 1, pulls: 40, free: 0, pad: 10, entries: [top(true, 30)] },
  ] };
  assert.deepEqual(visual.upAverage([g]), { avg: 45, ups: 2, pulls: 90 });
});

test('終末地武器：推斷出 UP 之後，「幾抽內保證」也算已經拿到', () => {
  const v = build(weapon('weaponbox_a', ['甲武器'], 1));
  const g = v.groups.find((x) => x.key === 'weapon');
  assert.equal(g.banners[0].entries.some((e) => e.type === 'top' && e.isUp), true);
  assert.equal(g.bigPity.gotUp, true);
  const std = build(weapon('weaponbox_a', ['破碎君王'], 1)).groups.find((x) => x.key === 'weapon');
  assert.equal(std.bigPity.gotUp, false);
});

// ---------- 不歪率 ----------

const hsrTops = (ups, pool = 'hsr:11') => ups.map((up, i) => ({ id: String(i + 1), pool, bannerId: 'A', name: up ? '希兒' : '姬子', tier: 'top', rarity: 5, time: at(6, 1) + i * 1000 }));
const rate = (v) => [v.totals.upWin, v.totals.upKnown, v.totals.upSure];

test('不歪率：每次都歪再大保底是 0%，不是 50%；沒歪過是 100%', () => {
  assert.deepEqual(rate(visual.addUpAverages(visual.buildHsr(hsrTops([0, 1, 0, 1])))), [0, 2, 2]);
  assert.deepEqual(rate(visual.addUpAverages(visual.buildHsr(hsrTops([1, 1, 1])))), [1, 3, 0]);
  assert.deepEqual(rate(visual.addUpAverages(visual.buildHsr(hsrTops([1, 0, 1, 1, 0])))), [0.5, 4, 1]);
  assert.deepEqual(rate(visual.addUpAverages(visual.buildHsr([]))), [null, 0, 0]);
});

test('不歪率：大保底跨期延續，角色和光錐各算各的；同一秒的十連照抽到的順序', () => {
  const recs = hsrTops([0, 1]);
  recs[1].bannerId = 'B';
  assert.deepEqual(rate(visual.addUpAverages(visual.buildHsr(recs))), [0, 1, 1]);
  const cone = { ...hsrTops([1], 'hsr:12')[0], id: '9', name: '某光錐', time: at(6, 2) };
  assert.deepEqual(rate(visual.addUpAverages(visual.buildHsr([...hsrTops([0]), cone]))), [0.5, 2, 0]);
  assert.deepEqual(rate(visual.addUpAverages(visual.buildHsr(hsrTops([1, 0, 1]).map((r) => ({ ...r, time: at(6, 1) }))))), [0.5, 2, 1]);
});

test('不歪率：上一個分不出有沒有歪時，這一個是不是大保底也不知道，不列入', () => {
  const top = (isUp, time) => ({ type: 'top', name: 'x', isUp, free: false, time });
  const v = visual.addUpAverages({ totals: {}, groups: [{ key: 'GACHA_TYPE_CHARACTER_RETURN', banners: [{ entries: [top(false, 4), top(true, 3), top(true, 2), top(null, 1)] }] }] });
  assert.deepEqual(rate(v), [0.5, 2, 0]);
});

test('不歪率：終末地歪了不保證下一個；付費滿 120 抽（武器 80 抽）必得的才不列入', () => {
  const SP = 'E_CharacterGachaPoolType_Special';
  const char = (tops) => Array.from({ length: 130 }, (_, i) => ({ id: `c:${i + 1}`, pool: `char:${SP}`, bannerId: 'A', name: tops[i + 1] || '低', tier: tops[i + 1] ? 'top' : 'low', rarity: tops[i + 1] ? 6 : 4, time: at(6, 1) + i }));
  const run = (tops) => rate(visual.addUpAverages(visual.buildEndfield(char(tops), { A: { up6: '甲' } })));
  assert.deepEqual(run({ 50: '乙', 100: '甲' }), [0.5, 2, 0]);
  assert.deepEqual(run({ 50: '乙', 120: '甲' }), [0, 1, 1]);
  assert.deepEqual(run({ 50: '甲', 120: '甲' }), [1, 2, 0], '已經拿過 UP，第 120 抽就不是保證');
  assert.deepEqual(rate(build(weapon('weaponbox_a', ['驍勇', '', '', '驍勇', '', '', '', '甲武器'], 1))), [0, 2, 1]);
});
