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
