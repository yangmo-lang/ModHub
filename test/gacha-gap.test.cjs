const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const origLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? { dialog: {}, shell: {}, BrowserWindow: class {}, session: { fromPartition: () => ({}) } } : origLoad.call(this, request, ...rest); };
const { poolGap } = require('../electron/gacha/gap.cjs');

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 20);
const updatedAt = NOW - 20 * DAY;
const pool = (type, start, ...items) => ({ type, start, end: start + 21 * DAY, items: items.map(([id, name]) => ({ id, name })) });
const char = (id, name, rarity = 'S') => ({ id, name, rarity });
const A = ['1', '新角色'];
const B = ['2', '復刻角色'];
const G = ['3', '贈送角色'];
const history = [
  { start: NOW - 400 * DAY, end: NOW - 380 * DAY, kind: 'main', characters: [{ name: '復刻角色' }] },
  { start: NOW - 10 * DAY, end: NOW + 10 * DAY, kind: 'main', characters: [{ name: '新角色' }, { name: '復刻角色' }] },
];
const base = {
  updatedAt, uid: '100', now: NOW, banners: history,
  codex: { preview: { pools: [pool('角色卡池', NOW - 10 * DAY, A, B, G), pool('贈送', NOW - 10 * DAY, G)] } },
  record: { role: { uid: '100' }, characters: [char(...A), char(...B), char(...G)] },
};
const run = (more) => poolGap({ ...base, ...more });

test('戰績有紀錄更新後才首次開池的 UP：確定漏了；復刻、贈送的不算', () => {
  assert.deepStrictEqual(run(), { newest: NOW - 10 * DAY, owned: ['新角色'] });
});

test('卡池歷史是舊版快取（沒有種類）：贈送仍照圖鑑快取排除', () => {
  assert.deepStrictEqual(run({ banners: history.map(({ kind, ...p }) => p) }).owned, ['新角色']);
});

test('沒有新卡池、還沒開、只有贈送或武器池：不提醒', () => {
  assert.strictEqual(run({ updatedAt: NOW - 5 * DAY }), null);
  assert.strictEqual(run({ updatedAt: 0 }), null);
  const only = (...pools) => run({ banners: [], codex: { preview: { pools } } });
  assert.strictEqual(only(pool('角色卡池', NOW + DAY, A)), null);
  assert.strictEqual(only(pool('贈送', NOW - DAY, G), pool('武器卡池', NOW - DAY, ['9', '劍'])), null);
  assert.strictEqual(only({ ...pool('角色卡池', NOW - DAY, A), unannounced: true }), null);
  assert.strictEqual(run({ banners: [], codex: null }), null);
});

test('自選名單在圖鑑快取裡會寫成角色卡池：以卡池歷史的種類為準', () => {
  const start = NOW - 10 * DAY;
  const r = run({ banners: [{ start, end: NOW, kind: 'selector', characters: [{ name: '新角色' }] }], codex: { preview: { pools: [pool('角色卡池', start, A)] } } });
  assert.strictEqual(r, null);
});

test('戰績是別的帳號、沒有戰績、4 星：只說可能，不說你已經有', () => {
  assert.deepStrictEqual(run({ record: { ...base.record, role: { uid: '200' } } }).owned, []);
  assert.deepStrictEqual(run({ uid: undefined }).owned, []);
  assert.deepStrictEqual(run({ record: undefined }).owned, []);
  assert.deepStrictEqual(run({ record: { ...base.record, characters: [char('1', '新角色', 'A')] } }).owned, []);
});

test('沒有卡池歷史時看圖鑑的實裝時間；也沒有就不斷定', () => {
  const codex = (release) => ({ ...base.codex, sections: [{ kind: 'character', items: [{ id: '1', name: '新角色', release }, { id: '2', name: '復刻角色', release: NOW - 400 * DAY }] }] });
  assert.deepStrictEqual(run({ banners: [], codex: codex(NOW - 11 * DAY) }).owned, ['新角色']);
  assert.deepStrictEqual(run({ banners: [], codex: codex(undefined) }).owned, []);
});

test('總覽與抽卡頁都帶上提醒；快取壞掉不影響讀紀錄，也不會把快取改名', async () => {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-gap-'));
  const w = (f, d) => { fs.mkdirSync(path.dirname(path.join(ud, f)), { recursive: true }); fs.writeFileSync(path.join(ud, f), typeof d === 'string' ? d : JSON.stringify(d)); };
  const now = Date.now();
  const shift = (p) => ({ ...p, start: p.start - NOW + now, end: p.end - NOW + now });
  w('gacha/ZZMI/100.json', { account: { id: '100', uid: '100', name: 'x' }, updatedAt: now - 20 * DAY, records: [] });
  w('codex/ZZMI.json', { preview: { pools: base.codex.preview.pools.map(shift) } });
  w('gacha/ZZMI/_meta/bannerhistory.json', { fetchedAt: now, pools: history.map(shift) });
  w('records.json', { ZZMI: base.record });
  const h = {};
  require('../electron/gacha/index.cjs').register({ handle: (c, fn) => { h[c] = fn; } }, { userData: () => ud, xxmiRoot: () => ud, emit: () => {} });
  assert.deepStrictEqual((await h['gacha:overview']()).ZZMI.gap.owned, ['新角色']);
  assert.deepStrictEqual((await h['gacha:visual']({}, 'ZZMI', '100')).gap.owned, ['新角色']);
  w('gacha/ZZMI/_meta/bannerhistory.json', '{壞掉');
  w('codex/ZZMI.json', '{壞掉');
  assert.strictEqual((await h['gacha:overview']()).ZZMI.gap, null);
  assert.deepStrictEqual(fs.readdirSync(path.join(ud, 'gacha/ZZMI/_meta')), ['bannerhistory.json']);
});
