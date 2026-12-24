const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCache } = require('../electron/planner/cache.cjs');

const offline = async () => { throw new Error('fetch failed'); };
function setup(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pcache-'));
  const clock = { t: 1000 };
  return { dir, clock, cache: createCache(() => dir, { now: () => clock.t, freshMs: 100, maxStaleMs: 1000, ...opts }) };
}

test('期限內同版本直接用快取；版本更新重抓', async () => {
  const { cache } = setup();
  await cache.get('SRMI', 'k', '1.0', async () => 'a');
  assert.deepEqual(await cache.get('SRMI', 'k', '1.0', offline), { data: 'a' });
  assert.deepEqual(await cache.get('SRMI', 'k', '1.1', async () => 'b'), { data: 'b' });
});

test('離線時退回舊資料並標明時間，超過保留期限才丟錯', async () => {
  const { cache, clock } = setup();
  await cache.get('SRMI', 'k', '1.0', async () => 'a');
  clock.t = 1500;
  assert.deepEqual(await cache.get('SRMI', 'k', undefined, offline), { data: 'a', staleAt: 1000 });
  clock.t = 3000;
  await assert.rejects(cache.get('SRMI', 'k', '1.0', offline), /fetch failed/);
});

test('超過數量上限丟最舊的；手動重新整理後仍保留離線備援', async () => {
  const { cache, clock, dir } = setup({ maxEntries: 2 });
  for (const k of ['a', 'b', 'c']) { clock.t++; await cache.get('SRMI', k, '1', async () => k); }
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'SRMI.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved.entries).sort(), ['b', 'c']);
  cache.expire('SRMI');
  assert.equal((await cache.get('SRMI', 'c', '1', offline)).data, 'c');
  assert.equal((await cache.get('SRMI', 'c', '1', async () => 'new')).data, 'new');
});

test('超過大小上限不存太大的項目', async () => {
  const { cache } = setup({ maxBytes: 200 });
  await cache.get('SRMI', 'big', '1', async () => 'x'.repeat(500));
  await assert.rejects(cache.get('SRMI', 'big', '1', offline), /fetch failed/);
});

test('離線又沒有圖鑑時，算過的目標用磁碟快取照樣算得出來', async () => {
  const { register } = require('../electron/planner/index.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-pcalc-'));
  const model = {
    game: 'SRMI', kind: 'character', id: '1', name: '測試', currencyId: '2', maxLevel: 2,
    levels: [{ level: 1, exp: 1000, pool: 'hsrChar', gold: 0 }], stages: [], skills: [], nodes: [],
  };
  const cache = createCache(() => path.join(dir, 'planner', 'model-cache'));
  await cache.get('SRMI', 'character:1', '1.0', async () => model);
  await cache.get('SRMI', 'items', '1.0', async () => ({ 211: { name: '遊記', rarity: 3 } }));
  const handlers = {};
  register({ handle: (k, fn) => { handlers[k] = fn; } }, { userData: () => dir, getCodex: offline, loadWiki: offline, emit: () => {} });
  const cfg = { key: 'k', kind: 'character', id: '1', cur: { level: 1 }, tgt: { level: 2 } };
  const r = await handlers['planner:calc']({}, 'SRMI', { entries: [cfg], inventory: {} });
  assert.deepEqual(r.failed, []);
  assert.equal(r.exp[0].need, 1000);
  assert.equal(r.exp[0].buy[0].name, '遊記');
  assert.match(r.notes.join(), /下載的養成資料/);
});

test('離線時按 HoYoLAB 同步，不要叫人重新登入', async (t) => {
  const loginPath = require.resolve('../electron/gacha/login.cjs');
  const before = require.cache[loginPath];
  require.cache[loginPath] = { id: loginPath, filename: loginPath, loaded: true, exports: {
    hoyoRoles: async () => null,
    hoyoProviderFor: () => 'hoyolab',
    status: async () => ({ loggedIn: false, error: 'net::ERR_INTERNET_DISCONNECTED' }),
  } };
  t.after(() => { if (before) require.cache[loginPath] = before; else delete require.cache[loginPath]; });
  const { register } = require('../electron/planner/index.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-psync-'));
  const handlers = {};
  register({ handle: (k, fn) => { handlers[k] = fn; } }, { userData: () => dir, getCodex: offline, loadWiki: offline, emit: () => {} });
  await assert.rejects(handlers['planner:hoyoSync']({}, 'SRMI', { entries: [] }), /連不上/);
});
