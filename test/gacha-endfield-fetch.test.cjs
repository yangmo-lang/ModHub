// 終末地抽卡紀錄的讀取流程：分頁、遇到已知紀錄就停、過期連結、武器池、日誌網址。網路與日誌都是假的
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ef = require('../electron/gacha/endfield.cjs');

const AUTH = { provider: 'gryphline', token: 'tk', serverId: '2', lang: 'zh-tw' };
const SPECIAL = 'E_CharacterGachaPoolType_Special';
const row = (seq, extra = {}) => ({ seqId: String(seq), rarity: 4, gachaTs: '1700000000000', ...extra });
const ok = (list, hasMore = false) => ({ code: 0, data: { list, hasMore } });

/** route(pathname, params, url, init) → 回應內容；數字代表 HTTP 狀態碼。分頁之間與重試的等待改成立刻 */
function fakeNet(t, route) {
  const calls = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => { setImmediate(fn); return { unref() {} }; });
  t.mock.method(globalThis, 'fetch', async (u, init) => {
    const url = new URL(u);
    calls.push(url);
    const body = route(url.pathname, url.searchParams, url, init);
    return typeof body === 'number' ? new Response('{}', { status: body }) : new Response(JSON.stringify(body), { status: 200 });
  });
  return calls;
}
const basic = (over = {}) => (p, q) => {
  if (p in over) return over[p](q);
  if (p.endsWith('/char/meta')) return { code: 0, data: { tabs: [{ poolType: SPECIAL }] } };
  if (p.endsWith('/weapon/pool')) return { code: 0, data: [] };
  return ok([]);
};

test('分頁：用上一頁最後一筆往下翻，沒有下一頁就停', async (t) => {
  const calls = fakeNet(t, basic({
    '/api/record/char': (q) => (q.get('seq_id') ? ok([row(8)]) : ok([row(10), row(9)], true)),
  }));
  const progress = [];
  const r = await ef.fetchRecords(AUTH, new Set(), (p) => progress.push(p.count));
  assert.deepEqual(r.records.map((x) => x.id), ['c:10', 'c:9', 'c:8']);
  const pages = calls.filter((u) => u.pathname.endsWith('/char'));
  assert.deepEqual(pages.map((u) => u.searchParams.get('seq_id')), [null, '9']);
  assert.equal(pages[0].host, 'ef-webview.gryphline.com');
  assert.deepEqual([pages[0].searchParams.get('token'), pages[0].searchParams.get('server_id')], ['tk', '2']);
  assert.equal(progress.at(-1), 3);
  assert.equal(r.rules[`char:${SPECIAL}`].bannerPityMax, 120);
  assert.equal(r.warning, undefined);
});

test('遇到已經有的紀錄就停止翻頁，只回傳新的', async (t) => {
  const calls = fakeNet(t, basic({ '/api/record/char': () => ok([row(10), row(9)], true) }));
  const r = await ef.fetchRecords(AUTH, new Set(['c:9']));
  assert.deepEqual(r.records.map((x) => x.id), ['c:10']);
  assert.equal(calls.filter((u) => u.pathname.endsWith('/char')).length, 1);
});

test('連結過期：標記 expired 並說明要重開尋訪紀錄', async (t) => {
  let body = { code: 40100, msg: '' };
  fakeNet(t, basic({ '/api/record/char': () => body }));
  for (const b of [{ code: 40100 }, { code: 1, msg: 'token is invalid' }, { code: 2, msg: '登录已过期' }]) {
    body = b;
    await assert.rejects(ef.fetchRecords(AUTH), (e) => e.expired === true && /尋訪紀錄/.test(e.message));
  }
  body = { code: 500, msg: 'busy' };
  await assert.rejects(ef.fetchRecords(AUTH), (e) => !e.expired && /API 錯誤 500：busy/.test(e.message));
});

test('HTTP 錯誤：訊息只帶路徑，不把 token 寫進去', async (t) => {
  fakeNet(t, () => 403);
  await assert.rejects(ef.fetchRecords(AUTH), (e) => /HTTP 403（\/api\/record\/char）/.test(e.message) && !e.message.includes('tk'));
});

test('卡池清單問不到：用內建的五種角色池', async (t) => {
  const calls = fakeNet(t, basic({ '/api/record/char/meta': () => 404 }));
  const r = await ef.fetchRecords(AUTH);
  assert.deepEqual(calls.filter((u) => u.pathname === '/api/record/char').map((u) => u.searchParams.get('pool_type')), Object.keys(ef.CHAR_POOLS));
  assert.equal(Object.keys(r.rules).length, 5);
});

test('武器池：每池各自保底，限定池才有本期大保底', async (t) => {
  fakeNet(t, basic({
    '/api/record/weapon/pool': () => ({ code: 0, data: { list: [{ poolId: 'weapon_1', poolName: '火' }, { poolId: 'weaponbox_constant_2', poolName: '常' }, { poolName: '沒有代號' }] } }),
    '/api/record/weapon': (q) => ok([row(q.get('pool_id') === 'weapon_1' ? 1 : 2, { rarity: 6, weaponName: '剑' })]),
  }));
  const r = await ef.fetchRecords(AUTH);
  assert.deepEqual(r.records.map((x) => [x.id, x.pool, x.kind, x.tier]), [['w:1', 'weapon:weapon_1', 'weapon', 'top'], ['w:2', 'weapon:weaponbox_constant_2', 'weapon', 'top']]);
  assert.match(r.rules['weapon:weapon_1'].label, /限定申領/);
  assert.equal(r.rules['weapon:weapon_1'].bannerPityMax, 80);
  assert.match(r.rules['weapon:weaponbox_constant_2'].label, /常駐申領/);
  assert.equal(r.rules['weapon:weaponbox_constant_2'].bannerPityMax, undefined);
});

test('rulesFor：離線依紀錄重建和連網時一樣的保底規則', () => {
  const rules = ef.rulesFor([
    { pool: `char:${SPECIAL}` }, { pool: 'char:新池型', poolName: '新池' },
    { pool: 'weapon:rerun_weapon_1', bannerId: 'rerun_weapon_1', poolName: '舊' }, { pool: 'weapon:weapon_2', bannerId: 'weapon_2', poolName: '新' },
  ]);
  assert.equal(rules[`char:${SPECIAL}`].pityMax, 80);
  assert.deepEqual([rules['char:新池型'].label, rules['char:新池型'].order], ['新池', 9]);
  assert.deepEqual([rules['weapon:rerun_weapon_1'].label, rules['weapon:rerun_weapon_1'].bannerPityMax], ['舊（重構申領）', undefined]);
  assert.deepEqual([rules['weapon:weapon_2'].order, rules['weapon:weapon_2'].bannerPityMax], [21, 80]);
});

test('queryRole：挑同一個伺服器的角色；失敗回 null 不擋更新', async (t) => {
  let body = { data: { roles: [{ serverId: '1', roleId: 'a' }, { serverId: '2', roleId: 'b', nickName: '乙', serverName: '亞服' }] } };
  let sent;
  fakeNet(t, (p, q, url, init) => { sent = [url.host, init.method, JSON.parse(init.body)]; return body; });
  assert.deepEqual(await ef.queryRole(AUTH), { id: 'b', name: '乙', server: '亞服' });
  assert.deepEqual(sent, ['u8.gryphline.com', 'POST', { token: 'tk', serverId: '2' }]);
  body = { data: [] };
  assert.equal(await ef.queryRole(AUTH), null);
  body = 401;
  assert.equal(await ef.queryRole(AUTH), null);
});

test('卡池內容：轉繁體、列出六星；查不到或出錯回 null', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 5000 });
  let body = { code: 0, data: { pool: { pool_name: '热烈', up6_name: '莱万汀', up6_image: 'i.png', all: [{ rarity: 6, name: '莱万汀' }, { rarity: 5, name: 'x' }] } } };
  fakeNet(t, () => body);
  assert.deepEqual(await ef.fetchPoolContent('gryphline', '2', 'p1'), { name: '熱烈', up6: '萊萬汀', up6Avatar: 'i.png', all6: ['萊萬汀'], fetchedAt: 5000 });
  body = { code: 1 };
  assert.equal(await ef.fetchPoolContent('gryphline', '2', 'p1'), null);
  body = 404;
  assert.equal(await ef.fetchPoolContent('gryphline', '2', 'p1'), null);
});

test('從日誌找網址：取最後一個、兩個伺服器挑比較新的日誌', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-efhome-'));
  t.mock.method(os, 'homedir', () => home);
  assert.equal(ef.findFromLog(), null);
  const log = (prov, text, when) => {
    const f = path.join(home, 'AppData', 'LocalLow', prov, 'Endfield', 'sdklogs', 'HGWebview.log');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    fs.utimesSync(f, when, when);
  };
  const url = (host, token) => `open "https://ef-webview.${host}.com/page/gacha_char?u8_token=${token}&server=1" ok\n`;
  log('Gryphline', url('gryphline', 'old') + url('gryphline', 'new'), new Date(2026, 0, 2));
  log('Hypergryph', url('hypergryph', 'cn'), new Date(2026, 0, 1));
  assert.deepEqual([ef.findFromLog().token, ef.findFromLog().provider], ['new', 'gryphline']);
  log('Hypergryph', url('hypergryph', 'cn'), new Date(2026, 0, 3));
  assert.equal(ef.findFromLog().provider, 'hypergryph');
});

test('角色和武器的 seqId 一樣時，不會把武器當成已經有的', async (t) => {
  fakeNet(t, basic({
    '/api/record/weapon/pool': () => ({ code: 0, data: [{ poolId: 'w1', poolName: '武器池' }] }),
    '/api/record/weapon': () => ok([row(12), row(11)]),
  }));
  assert.deepEqual((await ef.fetchRecords(AUTH, new Set(['c:11', 'c:12']))).records.map((x) => x.id), ['w:12', 'w:11']);
  assert.deepEqual((await ef.fetchRecords(AUTH, new Set(['c:12', 'w:11']))).records.map((x) => x.id), ['w:12']);
});

test('同一次十連跨過 100：照號碼排，墊抽才對；其他遊戲的 id 排法不變', () => {
  const stats = require('../electron/gacha/stats.cjs');
  const recs = Array.from({ length: 110 }, (_, i) => ef.normChar(row(i + 1, { rarity: i === 99 ? 6 : 4, gachaTs: String(1.79e12 + Math.floor(i / 10) * 60000) }), SPECIAL));
  const list = stats.mergeRecords([], [...recs].reverse());
  assert.deepEqual(list.map((r) => r.id), recs.map((r) => r.id));
  const [pool] = stats.summary(list, ef.rulesFor(list)).pools;
  assert.deepEqual([pool.tops[0].pity, pool.pity], [100, 10]);
  assert.ok(stats.compareId('99', '100') < 0);
  assert.ok(stats.compareId('c:5', 'w:1') < 0);
  assert.equal(stats.compareId('c:7', 'c:7'), 0);
});
