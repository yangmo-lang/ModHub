// 讀森空島 wiki：整個過程只有一個時限，網頁載不完也要結束並關掉隱藏視窗
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let page; // { load(), read() }
const wins = [];
class FakeWindow {
  constructor() {
    this.dead = false;
    this.webContents = { mainFrame: { executeJavaScript: () => page.read() } };
    wins.push(this);
  }
  loadURL() { return page.load(); }
  isDestroyed() { return this.dead; }
  destroy() { this.dead = true; }
}
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? { BrowserWindow: FakeWindow } : origLoad.call(this, req, ...rest); };
const { loadWiki } = require('../electron/skland.cjs');
Module._load = origLoad;

const never = () => new Promise(() => {});
const DATA = { catalogs: [{ sub: '干员', items: [] }], tagTrees: {}, charPools: [], activities: [] };

test('頁面一直載不完：資料出現就好，不等 loadURL', async () => {
  page = { load: never, read: async () => DATA };
  assert.equal(await loadWiki({ timeoutMs: 2000, maxAgeMs: 0 }), DATA);
  assert.ok(wins.at(-1).dead);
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

test('連不上：馬上丟出原因，不等到時限', async () => {
  page = { load: async () => { throw Object.assign(new Error('ERR_INTERNET_DISCONNECTED (-106)'), { code: 'ERR_INTERNET_DISCONNECTED' }); }, read: async () => null };
  await assert.rejects(loadWiki({ timeoutMs: 20000, maxAgeMs: 0 }), /ERR_INTERNET_DISCONNECTED/);
  assert.ok(wins.at(-1).dead);
});
