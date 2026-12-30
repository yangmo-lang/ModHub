// 讀森空島 wiki：整個過程只有一個時限，網頁載不完也要結束並關掉隱藏視窗
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let page; // { load(), read() }
const wins = [];
class FakeWindow {
  constructor() {
    this.dead = false;
    this.webContents = { mainFrame: { executeJavaScript: () => page.read(this.url, this.lang) }, getUserAgent: () => 'UA', debugger: { attach() {}, sendCommand: async (_c, p) => { await page.speak?.(p.acceptLanguage); this.lang = p.acceptLanguage; this.langs.push(p.acceptLanguage); } } };
    this.langs = [];
    wins.push(this);
  }
  loadURL(url) { if (url === 'about:blank') return Promise.resolve(); this.url = url; return page.load(url); }
  isDestroyed() { return this.dead; }
  destroy() { this.dead = true; }
}
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? { BrowserWindow: FakeWindow } : origLoad.call(this, req, ...rest); };
const { loadWiki, loadEndfield } = require('../electron/skland.cjs');
Module._load = origLoad;

const never = () => new Promise(() => {});
const DATA = { catalogs: [{ mainId: '1', subId: '1', sub: '干员', items: [] }], tagTrees: {}, charPools: [], activities: [] };
// SKPORT 的頁面照瀏覽器語言顯示；lang 是頁面標的語言
const intl = (lang) => ({ ...DATA, lang: lang === 'zh-TW' ? 'zh-Hant' : 'en', catalogs: [{ mainId: '1', subId: '1', sub: lang === 'zh-TW' ? '幹員' : 'Operators', items: [{ id: '20', name: lang === 'zh-TW' ? '洛西' : 'Rossi' }] }] });
const read = async (u, lang) => (u.includes('skport') ? intl(lang) : DATA);

test('頁面一直載不完：資料出現就好，不等 loadURL', async () => {
  page = { load: never, read };
  const [a, b] = await Promise.all([loadWiki({ timeoutMs: 2000, maxAgeMs: 0 }), loadWiki({ timeoutMs: 2000, maxAgeMs: 0 })]);
  assert.deepEqual(a, { ...DATA, skport: { ...intl('zh-TW'), names: { 'en-US': { '1:20': 'Rossi' } } } });
  assert.equal(a, b);
  assert.equal(wins.length, 2); // 同時要兩次也只開兩個視窗（一站一個）
  assert.ok(wins.every((w) => w.dead));
  assert.deepEqual(wins.map((w) => [new URL(w.url).hostname, w.langs]), [['wiki.skland.com', []], ['wiki.skport.com', ['zh-TW', 'en-US']]]);
});

test('只有一站讀得到：用讀得到的那站，並且下次會再試', async () => {
  const bad = (host) => ({ load: async (u) => { if (u.includes(host)) throw Object.assign(new Error('ERR_FAILED'), { code: 'ERR_FAILED' }); return never(); }, read: async (u, lang) => (u.includes(host) ? null : read(u, lang)) });
  page = bad('skport');
  assert.equal((await loadWiki({ timeoutMs: 2000, maxAgeMs: 0 })).skport, null);
  page = bad('skland');
  const r = await loadWiki({ timeoutMs: 2000, maxAgeMs: 0 });
  assert.deepEqual([r.missing, r.catalogs, r.skport.catalogs[0].sub], ['ERR_FAILED', [], '幹員']);
  // 網頁語言不對（舊頁面還在、或站方改了）：不能把別種語言的名字當繁中用
  page = { load: never, read: async (u) => (u.includes('skport') ? intl('en-US') : DATA) };
  assert.equal((await loadWiki({ timeoutMs: 600, maxAgeMs: 0 })).skport, null);
});

test('一直沒有資料、連執行都卡住：到時限就丟錯並關掉視窗', async () => {
  for (const read of [async () => null, never]) {
    page = { load: never, read };
    const t0 = Date.now();
    await assert.rejects(loadWiki({ timeoutMs: 200, maxAgeMs: 0 }), /逾時/);
    assert.ok(Date.now() - t0 < 1500);
    assert.ok(wins.at(-1).dead);
  }
});

const pools = (n) => ({ charPools: Array(n).fill({}), weaponPools: Array(n).fill({}) });
test('卡池先是空的、晚一點才進來：要等到；活動空的不用等', async () => {
  let n = 0;
  page = { load: never, read: async (u, lang) => (u.includes('skport') ? { ...intl(lang), ...pools(++n > 2 ? 1 : 0) } : { ...DATA, ...pools(1), activities: [{}] }) };
  const t0 = Date.now();
  const r = await loadWiki({ timeoutMs: 20000, maxAgeMs: 0 });
  assert.equal(r.skport.weaponPools.length, 1);
  assert.ok(Date.now() - t0 < 5000);
});

test('指令沒有回應也會結束並關掉視窗；英文名讀不到不影響繁中', async () => {
  page = { load: never, read, speak: never };
  assert.equal((await loadWiki({ timeoutMs: 300, maxAgeMs: 0 })).skport, null);
  assert.ok(wins.every((w) => w.dead));
  page = { load: never, read, speak: (lang) => (lang === 'en-US' ? never() : null) };
  const r = await loadWiki({ timeoutMs: 1500, maxAgeMs: 0 });
  assert.deepEqual([r.skport.catalogs[0].sub, r.skport.names], ['幹員', {}]);
});

test('角色分類只等森空島', async () => {
  page = { load: async () => { throw Object.assign(new Error('x'), { code: 'ERR_FAILED' }); }, read: async () => null };
  await assert.rejects(loadWiki({ timeoutMs: 300, maxAgeMs: 0 }));
  page = { load: never, read: async (u, lang) => (u.includes('skport') ? never() : read(u, lang)) };
  const slow = loadWiki({ timeoutMs: 6000, maxAgeMs: 0 });
  const t0 = Date.now();
  await loadEndfield();
  assert.ok(Date.now() - t0 < 4000);
  assert.equal((await slow).skport, null);
  const n = wins.length;
  await loadWiki(); // 只讀到一站的也留一下子，不要每次都重等
  assert.equal(wins.length, n);
});

test('連不上：馬上丟出原因，不等到時限', async () => {
  page = { load: async () => { throw Object.assign(new Error('ERR_INTERNET_DISCONNECTED (-106)'), { code: 'ERR_INTERNET_DISCONNECTED' }); }, read: async () => null };
  await assert.rejects(loadWiki({ timeoutMs: 20000, maxAgeMs: 0 }), /ERR_INTERNET_DISCONNECTED/);
  assert.ok(wins.at(-1).dead);
});
