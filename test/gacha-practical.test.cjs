const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let openPath = '';
let offline = false;
const electron = {
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [openPath] }) },
  shell: {},
  BrowserWindow: class {},
  session: {
    fromPartition: () => ({
      cookies: { get: async () => [{ name: 'cookie_token', value: 'v', domain: '.gryphline.com' }], flushStore: async () => {} },
      fetch: async () => { if (offline) throw new TypeError('net::ERR_INTERNET_DISCONNECTED'); return { ok: false, status: 401 }; },
    }),
  },
};
const origLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : origLoad.call(this, request, ...rest); };

const gacha = require('../electron/gacha/index.cjs');
const zzz = require('../electron/gacha/zzz.cjs');
const visual = require('../electron/gacha/visual.cjs');
const login = require('../electron/gacha/login.cjs');
const { keepPrevious } = require('../electron/records-main.cjs');

function setup() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-gacha-'));
  const handlers = {};
  gacha.register({ handle: (c, fn) => { handlers[c] = fn; } }, { userData: () => userData, xxmiRoot: () => userData, emit: () => {} });
  const call = (c, ...args) => handlers[c]({}, ...args);
  const importFile = (gameId, body) => {
    openPath = path.join(userData, 'in.json');
    fs.writeFileSync(openPath, JSON.stringify(body));
    return call('gacha:import', gameId);
  };
  return { userData, call, importFile };
}

const rec = (id, time, extra = {}) => ({ id: String(id), pool: 'zzz:2', name: `x${id}`, tier: 'low', time, ...extra });

test('匯入舊紀錄：「上次更新」不會變成現在，離愁軒摘要一起帶回', async () => {
  const { call, importFile } = setup();
  const history = { source: 'lcx', groups: { weapon: [{ name: '舊池', end: 1, entries: [] }] } };
  const v = await importFile('ZZMI', { app: 'ModHub', game: 'ZZMI', account: { id: '100' }, records: [rec(1, 1000), rec(2, 5000)], history });
  assert.equal(v.updatedAt, 5000);
  const [acc] = await call('gacha:accounts', 'ZZMI');
  assert.equal(acc.updatedAt, 5000);
});

test('UIGF 匯入：整批缺必要欄位時說明原因，不建立空帳號', async () => {
  const { call, importFile } = setup();
  const body = { info: { version: 'v4.0' }, nap: [{ uid: '1000001', timezone: 8, lang: 'zh-tw', list: [{ id: '1', time: '2026-01-01 00:00:00', gacha_type: '2', item_id: '1' }] }] };
  await assert.rejects(() => importFile('ZZMI', body), /rank_type/);
  assert.deepEqual(await call('gacha:accounts', 'ZZMI'), []);
});

test('官方沒有任何紀錄（近 6 個月沒抽）：不另存空帳號', async () => {
  const { call } = setup();
  const orig = zzz.probeUid;
  zzz.probeUid = async () => '';
  try {
    await assert.rejects(() => call('gacha:update', 'ZZMI', { url: 'https://x.hoyoverse.com/getGachaLog?authkey=a&auth_appid=webview_gacha' }), /已經存下來的紀錄不受影響/);
    assert.deepEqual(await call('gacha:accounts', 'ZZMI'), []);
  } finally { zzz.probeUid = orig; }
});

test('絕區零：官方統計比逐抽紀錄舊時，之後的抽數補進已墊與總抽數', () => {
  const official = { fetchedAt: 1000, index: { total: 50, s: 1 }, types: { GACHA_TYPE_CHARACTER_UP: { stat: { total_count: 50, next_s_cur_times: 30, s_count: 1, up_count: 1 }, hist: [], cur: [] } } };
  const plain = visual.buildZzz([rec(1, 500)], official, {});
  assert.equal(plain.groups[0].pityNow, 30);
  assert.equal(plain.totals.officialStale, undefined);

  const more = visual.buildZzz([rec(1, 500), rec(2, 2000), rec(3, 2001)], official, {});
  assert.equal(more.groups[0].pityNow, 32);
  assert.equal(more.totals.pulls, 52);
  assert.deepEqual(more.totals.officialStale, { at: 1000, newer: 2 });

  const hit = visual.buildZzz([rec(2, 2000, { tier: 'top', name: '貓又' }), rec(3, 2001)], official, {});
  assert.equal(hit.groups[0].pityNow, 1);
  assert.equal(hit.groups[0].lastUp, false, '常駐代理人＝歪，下一隻大保底');
});

test('絕區零：別款遊戲的網址不接受', () => {
  assert.equal(zzz.parseAuthUrl('https://x.hoyoverse.com/getGachaLog?authkey=a&game_biz=hk4e_global'), null);
});

test('登入狀態：離線回報連線錯誤，官方回 401 才算沒登入', async () => {
  offline = false;
  assert.deepEqual(await login.status('gryphline'), { loggedIn: false });
  offline = true;
  const s = await login.status('gryphline', { fresh: true });
  assert.equal(s.loggedIn, false);
  assert.match(s.error, /DISCONNECTED/);
  const h = await login.status('hoyolab');
  assert.match(h.error, /DISCONNECTED/);
  assert.equal(await login.hoyoRoles('nap_global'), null, '其他模組仍拿到 null');
});

test('戰績部分讀取失敗：同一角色沿用上次的角色清單', () => {
  const prev = { role: { uid: '1' }, characters: [{ name: 'a' }], challenges: [] };
  const next = { role: { uid: '1' }, characters: [], challenges: [], warnings: ['角色清單：要求驗證'] };
  keepPrevious(prev, next);
  assert.equal(next.characters.length, 1);
  assert.equal(next.warnings.length, 2);
  const other = { role: { uid: '2' }, characters: [], warnings: ['x'] };
  keepPrevious(prev, other);
  assert.equal(other.characters.length, 0);
});

test('更新途中匯入的紀錄，不會被下載完的結果蓋掉', async (t) => {
  const { call, importFile } = setup();
  const pulled = (id, time) => ({ ...rec(id, time), uid: '10000001' });
  let release;
  const gate = new Promise((r) => { release = r; });
  let started;
  const fetching = new Promise((r) => { started = r; });
  t.mock.method(zzz, 'probeUid', async () => '10000001');
  t.mock.method(zzz, 'fetchRecords', async () => { started(); await gate; return { records: [pulled(20, 9000)] }; });
  const job = call('gacha:update', 'ZZMI', { url: 'https://public-operation-nap-sg.hoyoverse.com/getGachaLog?authkey=a&auth_appid=webview_gacha&game_biz=nap_global' });
  await fetching;
  await importFile('ZZMI', { app: 'ModHub', game: 'ZZMI', account: { id: '10000001' }, records: [rec(1, 1000), rec(2, 2000)] });
  release();
  const v = await job;
  assert.deepEqual(v.records.map((r) => r.id), ['1', '2', '20']);
});

test('終末地武器卡池清單讀不到：角色紀錄照回傳，並講明武器沒更新', async (t) => {
  const ef = require('../electron/gacha/endfield.cjs');
  t.mock.method(global, 'fetch', async (u) => {
    const { pathname } = new URL(u);
    const body = pathname.endsWith('/weapon/pool') ? { code: 500, msg: 'busy' } : { code: 0, data: { list: [], hasMore: false } };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const r = await ef.fetchRecords({ provider: 'gryphline', token: 't', serverId: '2', lang: 'zh-tw' });
  assert.match(r.warning, /只更新了角色紀錄/);
});

test('markUpGuess：只有官方統計或對得到當期卡池的角色池，「是 UP」才算確定', () => {
  const { markUpGuess } = require('../electron/gacha/visual.cjs');
  const run = (source, groups, bh) => markUpGuess({ totals: { source }, groups }, bh).groups.map((g) => g.upGuess);
  assert.deepEqual(run('official', [{ key: 'A' }, { key: 'B', lastUp: true }, { key: 'C', lastUp: false }], []), [false, true, false]);
  assert.deepEqual(run('records', [{ key: 'zzz:2' }, { key: 'zzz:3' }], [{ kind: '' }]), [false, true]);
  assert.deepEqual(run('records', [{ key: 'hsr:11' }], []), [true]);
});

test('抽卡紀錄檔損毀：用上一份備份還原再合併，沒有備份也保留壞檔，不會只剩新匯入的', async () => {
  const { userData, importFile } = setup();
  const old = { app: 'ModHub', game: 'ZZMI', account: { id: '1000009', uid: '1000009' }, updatedAt: 1, records: Array.from({ length: 30 }, (_, i) => rec(i + 1, 1000 + i)) };
  const dir = path.join(userData, 'gacha', 'ZZMI');
  const file = path.join(dir, '1000009.json');
  const one = { ...old, records: [rec(99, 9000)] };
  await importFile('ZZMI', old);
  await importFile('ZZMI', { ...old, records: [rec(31, 2000)] }); // 第二次存檔才有 .bak
  fs.writeFileSync(file, '{"account":');
  await importFile('ZZMI', one);
  const ids = JSON.parse(fs.readFileSync(file, 'utf8')).records.map((r) => r.id);
  assert.ok(ids.length >= 31 && ids.includes('99') && ids.includes('1'), String(ids.length));
  fs.rmSync(`${file}.bak`);
  fs.writeFileSync(file, '');
  await importFile('ZZMI', one);
  assert.ok(fs.readdirSync(dir).filter((n) => n.includes('.corrupt-')).length >= 2);
});

test('抽卡紀錄檔被占用：匯入失敗並說明，原本的紀錄不動', async (t) => {
  const { userData, importFile } = setup();
  const old = { app: 'ModHub', game: 'ZZMI', account: { id: '1000010', uid: '1000010' }, updatedAt: 1, records: [rec(1, 1000), rec(2, 1001)] };
  await importFile('ZZMI', old);
  const file = path.join(userData, 'gacha', 'ZZMI', '1000010.json');
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (p === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  await assert.rejects(importFile('ZZMI', { ...old, records: [rec(9, 9000)] }), /暫時讀不到/);
  assert.equal(JSON.parse(real(file, 'utf8')).records.length, 2);
});

test('upGuess：看最近那一隻對不對得到當期卡池，卡池資料只到上個月時仍算猜的（三款遊戲）', () => {
  const v = require('../electron/gacha/visual.cjs');
  const D = 86400000;
  const now = Date.now();
  const pools = (from, to) => [{ start: now - from * D, end: now - to * D, kind: '', characters: [{ name: '甲角色' }] }];
  const top = (pool) => [{ id: '1', name: '甲角色', time: now - 2 * D, pool, tier: 'top', rarity: 5, bannerId: '9' }];
  for (const [build, char, weapon] of [[v.buildHsr, 'hsr:11', 'hsr:12'], [v.buildZzzFromRecords, 'zzz:2', 'zzz:3'], [v.buildGi, 'gi:301', 'gi:302']]) {
    const guess = (pool, bh) => v.markUpGuess(build(top(pool), {}, { bhPools: bh }), bh).groups.find((g) => g.key === pool).upGuess;
    assert.equal(guess(char, pools(10, -10)), false, char);
    assert.equal(guess(char, pools(60, 40)), true, `${char} 舊資料`);
    assert.equal(guess(char, []), true);
    assert.equal(guess(weapon, pools(10, -10)), true, weapon);
  }
});
