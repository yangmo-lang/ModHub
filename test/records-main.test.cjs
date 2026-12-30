// 戰績 IPC：查詢後存檔、同時只查一次、歷史補登、沒登入的錯誤（登入與官方 API 都用假的）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// gacha/login.cjs 會載入 electron，先放一個假的進 require 快取
const loginPath = require.resolve('../electron/gacha/login.cjs');
const fakeLogin = { roles: null, hoyoRoles: async () => fakeLogin.roles, hoyoFetchJson: async () => ({}), hgAccountToken: async () => null };
require.cache[loginPath] = { id: loginPath, filename: loginPath, loaded: true, exports: fakeLogin };

const records = require('../electron/records.cjs');
const recordsMain = require('../electron/records-main.cjs');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
  const handlers = {};
  const events = [];
  recordsMain.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => dir, emit: (ch, p) => events.push([ch, p]) });
  const call = (ch, ...a) => handlers[ch]({}, ...a);
  return { dir, call, events };
}

const challenge = (begin) => ({ key: 'moc', title: '忘卻之庭', hasData: true, begin, end: begin, summary: { 星數: '36' } });

test('沒登入、沒綁角色、不支援的遊戲都有清楚的錯誤', async () => {
  const { call } = setup();
  fakeLogin.roles = null;
  await assert.rejects(call('records:refresh', 'SRMI'), /還沒登入官方帳號/);
  fakeLogin.roles = [];
  await assert.rejects(call('records:refresh', 'SRMI'), /沒有綁定遊戲角色/);
  await assert.rejects(call('records:refresh', 'WWMI'), /沒有戰績查詢/);
  await assert.rejects(call('records:refresh', 'EFMI'), /還沒登入鷹角通行證/);
});

test('查詢：選指定 UID、存到 records.json、寫入歷史，同一遊戲同時只查一次', async () => {
  const { dir, call, events } = setup();
  fakeLogin.roles = [{ uid: '1', name: 'A', server: 'asia' }, { uid: '2', name: 'B', server: 'asia' }];
  let calls = 0;
  const orig = records.fetchHsr;
  records.fetchHsr = async ({ role, onProgress }) => {
    calls++;
    onProgress('stage-1');
    await new Promise((r) => setTimeout(r, 10));
    return { role: { uid: role.uid, name: role.name }, challenges: [challenge('2026-12-01')], characters: [] };
  };
  try {
    const [a, b] = await Promise.all([call('records:refresh', 'SRMI', { uid: '2' }), call('records:refresh', 'SRMI', { uid: '2' })]);
    assert.strictEqual(calls, 1);
    assert.strictEqual(a, b);
    assert.strictEqual(a.role.uid, '2');
    assert.deepStrictEqual(a.roles.map((r) => r.uid), ['1', '2']);
    assert.ok(a.fetchedAt > 0);
    assert.deepStrictEqual(events[0], ['records:progress', { gameId: 'SRMI', stage: 'stage-1' }]);
    assert.strictEqual((await call('records:get', 'SRMI')).role.uid, '2');
    assert.strictEqual(await call('records:get', 'ZZMI'), null);
    const hist = await call('records:history', 'SRMI');
    assert.strictEqual(hist.length, 1);
    assert.ok(fs.existsSync(path.join(dir, 'records-history.json')));
  } finally {
    records.fetchHsr = orig;
  }
});

test('歷史：舊版只存了最後一次結果時，第一次打開會補登', async () => {
  const { dir, call } = setup();
  fs.writeFileSync(path.join(dir, 'records.json'), JSON.stringify({ ZZMI: { role: { uid: '9' }, challenges: [challenge('2026-11-01')], fetchedAt: 1 } }));
  assert.deepStrictEqual(await call('records:history', 'GIMI'), []);
  const hist = await call('records:history', 'ZZMI');
  assert.strictEqual(hist.length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'records-history.json')));
});

test('角色圖：還沒查詢時不能產生或儲存', async () => {
  const { call } = setup();
  await assert.rejects(call('records:renderBanner', 'SRMI'), /還沒有角色資料/);
  await assert.rejects(call('records:saveBanner'), /請先產生角色圖/);
  await assert.rejects(call('records:copyBanner'), /請先產生角色圖/);
});

test('查到一半斷線：錯誤訊息講連不上，不是 TypeError', async () => {
  const { call } = setup();
  fakeLogin.roles = [{ uid: '1', name: 'A', server: 'asia' }];
  const orig = records.fetchHsr;
  records.fetchHsr = async () => { throw new TypeError('fetch failed'); };
  try { await assert.rejects(call('records:refresh', 'SRMI'), /連不上伺服器，請檢查網路/); } finally { records.fetchHsr = orig; }
});

test('離線訊息不要重複包兩層', async () => {
  const { call } = setup();
  fakeLogin.roles = null;
  fakeLogin.hoyoProviderFor = () => 'hoyolab';
  fakeLogin.status = async () => ({ loggedIn: false, error: 'net::ERR_INTERNET_DISCONNECTED' });
  try {
    await assert.rejects(call('records:refresh', 'SRMI'), (e) => {
      assert.strictEqual(e.message.match(/連不上/g).length, 1, e.message);
      return true;
    });
  } finally { delete fakeLogin.status; delete fakeLogin.hoyoProviderFor; }
});

test('records.json 被占用：不洗掉其他遊戲的戰績，查到的結果照樣回給畫面並註明沒存到', async (t) => {
  const { dir, call } = setup();
  const file = path.join(dir, 'records.json');
  const before = JSON.stringify({ GIMI: { role: { uid: '9' } } });
  fs.writeFileSync(file, before);
  fakeLogin.roles = [{ uid: '1', name: 'A', server: 'asia' }];
  t.mock.method(records, 'fetchHsr', async ({ role }) => ({ role: { uid: role.uid }, challenges: [], characters: [] }));
  t.mock.method(console, 'warn', () => {});
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (p === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  const r = await call('records:refresh', 'SRMI');
  assert.strictEqual(r.role.uid, '1');
  assert.match(r.warnings.at(-1), /沒有存到/);
  assert.strictEqual(real(file, 'utf8'), before);
});

test('終末地兩服都登入：查指定的那一服；那一服連不上不拿另一服頂替', async () => {
  const { call } = setup();
  const orig = [records.skSession, records.fetchEndfield, fakeLogin.hgAccountToken];
  let down = '';
  fakeLogin.hgAccountToken = async (p) => `T-${p}`;
  records.skSession = async ({ provider }) => {
    if (provider === down) throw new Error('fetch failed');
    const id = provider === 'gryphline' ? 'OS1' : 'CN1';
    return { id, roles: [{ roleId: id, name: id, server: provider }] };
  };
  records.fetchEndfield = async ({ session }) => ({ role: { uid: session.id }, characters: [], roles: [] });
  try {
    assert.strictEqual((await call('records:refresh', 'EFMI')).role.uid, 'OS1', '沒看過的先用國際服');
    const r = await call('records:refresh', 'EFMI', { uid: 'CN1' });
    assert.strictEqual(r.role.uid, 'CN1');
    assert.strictEqual(r.provider, 'hypergryph');
    assert.deepStrictEqual(r.roles.map((x) => x.uid), ['OS1', 'CN1'], '兩服的角色都選得到');
    assert.strictEqual((await call('records:refresh', 'EFMI')).role.uid, 'CN1', '沒指定就沿用上次看的');
    down = 'hypergryph';
    await assert.rejects(call('records:refresh', 'EFMI', { uid: 'CN1' }), /連不上/);
    assert.strictEqual((await call('records:get', 'EFMI')).role.uid, 'CN1', '上次的結果還在');
    assert.strictEqual((await call('records:refresh', 'EFMI', { uid: 'OS1' })).role.uid, 'OS1');
    // 國際服的登入被官方拒絕（改過密碼）：不能卡死，改查國服並講明
    down = '';
    const ok = records.skSession;
    records.skSession = async (p) => { if (p.provider === 'gryphline') throw Object.assign(new Error('鷹角帳號授權失敗'), { rejected: true }); return ok(p); };
    const other = await call('records:refresh', 'EFMI', { uid: 'OS1' });
    assert.strictEqual(other.role.uid, 'CN1');
    assert.match(other.warnings[0], /國際服的登入已失效/);
    // 讀 token 那一刻斷線、馬上又恢復：請再試一次，不換另一服
    records.skSession = ok;
    fakeLogin.hgAccountToken = async (p) => (p === 'hypergryph' ? null : 'T');
    fakeLogin.status = async () => ({ loggedIn: true, roles: [] });
    await assert.rejects(call('records:refresh', 'EFMI', { uid: 'CN1' }), /請再試一次/);
    delete fakeLogin.status;
  } finally { [records.skSession, records.fetchEndfield, fakeLogin.hgAccountToken] = orig; }
});

// ---------- 部分讀取失敗：拿上次的補，不要用不完整的蓋掉 ----------

const HSR_ROLE = { uid: '1', name: 'A', server: 'asia', region: 'prod_official_asia' };
const hsrChar = (id, more) => ({ id, name: `c${id}`, rarity: 5, level: 70, rank: 1, icon: 'i', equip: { id: 9, name: '光錐', level: 80, rank: 1, rarity: 5 }, ...more });
/** 假的星鐵戰績；state.list 是 null 就要求驗證，state.fail 是要失敗的「接口:期別」 */
const hsrApi = (state) => async (url) => {
  const u = new URL(url);
  const p = u.pathname.split('/api/')[1];
  if (p === 'index') return { retcode: 0, data: { stats: {}, avatar_list: state.short } };
  if (p === 'avatar/info') return state.list ? { retcode: 0, data: { avatar_list: state.list } } : { retcode: 1034, message: '' };
  if (p === 'challenge_peak') return { retcode: 0, data: {} };
  const n = Number(u.searchParams.get('schedule_type')) - 1;
  if (state.fail?.includes(`${p}:${n}`)) return { retcode: -1, message: 'busy' };
  const day = state.days[n];
  return { retcode: 0, data: { has_data: true, star_num: 36, groups: [{ name_mi18n: '', begin_time: { year: 2026, month: 12, day }, end_time: { year: 2026, month: 12, day: day + 1 } }].flatMap((g) => [g, g]), all_floor_detail: [{ name: 'f', star_num: 3 }] } };
};
const withHsr = (state) => {
  const s = setup();
  fakeLogin.roles = [HSR_ROLE];
  fakeLogin.hoyoFetchJson = hsrApi(state);
  return s;
};

test('角色清單要求驗證：概況附的前幾位只更新等級和命座，其他角色和武器都留著；完整清單變少時照新的', async (t) => {
  t.after(() => { fakeLogin.hoyoFetchJson = async () => ({}); });
  const state = { days: [20, 6], list: [hsrChar(1), hsrChar(2), hsrChar(3)], short: [] };
  const { dir, call } = withHsr(state);
  t.mock.method(records, 'fetchHsr', ((orig) => (a) => orig({ ...a, signatures: undefined, relicSets: undefined }))(records.fetchHsr));
  await call('records:refresh', 'SRMI');
  state.list = null;
  state.short = [hsrChar(2, { level: 80, rank: 2, equip: undefined }), hsrChar(4, { level: 60, equip: undefined })];
  const r = await call('records:refresh', 'SRMI');
  assert.deepStrictEqual(r.characters.map((c) => [c.id, c.level, c.rank, c.weapon?.name]), [['2', 80, '2 魂', '光錐'], ['1', 70, '1 魂', '光錐'], ['3', 70, '1 魂', '光錐'], ['4', 60, '1 魂', undefined]]);
  assert.ok(r.warnings.some((w) => /角色清單沿用上次查到的資料/.test(w)));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'records.json'), 'utf8')).SRMI;
  assert.strictEqual(saved.characters.length, 4);
  assert.strictEqual(saved.partial, undefined);
  state.list = [hsrChar(1)];
  assert.strictEqual((await call('records:refresh', 'SRMI')).characters.length, 1);
});

test('某一種挑戰沒讀到：那一種用上次的；換過期時上次的本期變上期，沿用的不算進歷史', async (t) => {
  t.after(() => { fakeLogin.hoyoFetchJson = async () => ({}); });
  const state = { days: [6, 1], list: [hsrChar(1, { rarity: 4 })], short: [] };
  const { dir, call } = withHsr(state);
  t.mock.method(records, 'fetchHsr', ((orig) => (a) => orig({ ...a, signatures: undefined, relicSets: undefined }))(records.fetchHsr));
  await call('records:refresh', 'SRMI');
  const hist = () => JSON.parse(fs.readFileSync(path.join(dir, 'records-history.json'), 'utf8')).SRMI[1];
  const before = hist();
  state.fail = ['challenge_story:0', 'challenge_story:1'];
  const list = (r) => r.challenges.map((c) => `${c.key}:${c.period}:${c.begin.slice(8, 10)}`);
  const a = await call('records:refresh', 'SRMI');
  assert.deepStrictEqual(list(a), ['moc:本期:06', 'moc:上期:01', 'pf:本期:06', 'pf:上期:01', 'as:本期:06', 'as:上期:01']);
  assert.ok(a.warnings.some((w) => /挑戰紀錄沿用上次查到的資料/.test(w)));
  assert.strictEqual(hist()['pf|2026/12/06'].savedAt, before['pf|2026/12/06'].savedAt);
  state.days = [20, 6];
  state.fail = ['challenge_story:1', 'challenge_boss:0'];
  assert.deepStrictEqual(list(await call('records:refresh', 'SRMI')), ['moc:本期:20', 'moc:上期:06', 'pf:本期:20', 'pf:上期:06', 'as:上期:06']);
});

test('絕區零：清單讀得到、詳情讀不到的代理人，音擎和套裝留著上次的', () => {
  const prev = { role: { uid: '1' }, characters: [{ id: '1', name: 'a', rarity: 'S', level: 50, rank: '影畫 0', badge: '0+1', weapon: { name: '音擎' }, sets: [{ n: 4 }] }, { id: '2', name: 'b', rarity: 'A', level: 60, rank: '影畫 0', weapon: { name: '舊' } }] };
  const next = { role: { uid: '1' }, warnings: ['x'], partial: { roster: false, unread: ['1'], lost: [] }, characters: [{ id: '1', name: 'a', rarity: 'S', level: 60, rank: '影畫 1', badge: '1', weapon: null }, { id: '2', name: 'b', rarity: 'A', level: 60, rank: '影畫 0', weapon: null }] };
  recordsMain.keepPrevious(prev, next);
  assert.deepStrictEqual(next.characters.map((c) => [c.id, c.level, c.badge, c.weapon?.name]), [['1', 60, '1+1', '音擎'], ['2', 60, undefined, undefined]]);
});

test('角色清單只讀到前幾個、又沒有完整的舊資料：記下來，不能拿來判斷未擁有', () => {
  const rec = (n, patch) => ({ role: { uid: '1' }, characters: Array.from({ length: n }, (_, i) => ({ id: String(i), name: `n${i}`, rarity: 5, level: 1 })), ...patch });
  const run = (prev) => { const next = rec(2, { warnings: ['x'], partial: { roster: true, unread: [], lost: [] } }); recordsMain.keepPrevious(prev, next); return [next.characters.length, Boolean(next.rosterPartial)]; };
  assert.deepStrictEqual(run(null), [2, true]);
  assert.deepStrictEqual(run(rec(5, { role: { uid: '2' } })), [2, true]);
  assert.deepStrictEqual(run(rec(3, { rosterPartial: true })), [3, true]);
  assert.deepStrictEqual(run(rec(5)), [5, false]);
});
