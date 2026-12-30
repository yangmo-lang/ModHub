// 登入視窗打不開官方頁：顯示原因和重試，不是一片空白
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const Module = require('node:module');

const wins = [];
class FakeWindow {
  constructor() {
    this.on_ = {};
    this.loaded = [];
    this.wc = {};
    this.webContents = { on: (e, f) => { this.wc[e] = f; }, setWindowOpenHandler() {}, executeJavaScript: async () => true };
    wins.push(this);
  }
  on(e, f) { this.on_[e] = f; }
  async loadURL(u) { this.loaded.push(u); if (u.startsWith('https:')) throw new Error('ERR_INTERNET_DISCONNECTED'); }
  isDestroyed() { return false; }
  close() { this.on_.closed(); }
}
const ses = { cookies: { get: async () => [], flushStore: async () => {} }, clearStorageData: async () => {}, fetch: async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); } };
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? { app: { getPath: () => os.tmpdir() }, session: { fromPartition: () => ses }, BrowserWindow: FakeWindow } : origLoad.call(this, req, ...rest); };
const login = require('../electron/gacha/login.cjs');
Module._load = origLoad;

test('登入頁載入失敗：換成說明頁，重試連回登入頁；換頁取消和頁面裡的失敗不算', async () => {
  const done = login.openLogin('hoyolab', null);
  await new Promise((r) => setImmediate(r));
  const w = wins.at(-1);
  const { loginUrl } = login.PROVIDERS.hoyolab;
  assert.deepEqual(w.loaded, [loginUrl]);
  w.wc['did-fail-load'](null, -3, 'ERR_ABORTED', loginUrl, true);
  w.wc['did-fail-load'](null, -106, 'x', 'https://ads.example/', false);
  assert.equal(w.loaded.length, 1);
  w.wc['did-fail-load'](null, -106, 'ERR_<b>', loginUrl, true);
  const html = decodeURIComponent(w.loaded[1].split(',').slice(1).join(','));
  assert.match(html, /請檢查網路連線/);
  assert.ok(html.includes(`href="${loginUrl}"`));
  assert.ok(!html.includes('<b>'), '原因要跳脫');
  w.close();
  assert.equal(await done, false);
});
