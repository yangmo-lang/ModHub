// eff-main.cjs 的 IPC 層：狀態、找不到遊戲時的錯誤（不連網）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const effMain = require('../electron/eff-main.cjs');

function setup(settings) {
  const handlers = {};
  const ctx = {
    getSettings: () => settings,
    userData: () => fs.mkdtempSync(path.join(os.tmpdir(), 'eff-main-')),
    emit: () => {},
    dialog: { showMessageBox: async () => { throw new Error('不該問'); } },
    BrowserWindow: { fromWebContents: () => null },
  };
  effMain.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, ctx);
  return { handlers, call: (ch, ...a) => handlers[ch]({ sender: {} }, ...a) };
}

test('狀態：沒檢查最新版時不連網，帶出官方頁面', async () => {
  const h = setup({ effGameDir: '/nope/Endfield' });
  const st = await h.call('eff:status');
  assert.equal(st.gameFound, false);
  assert.equal(st.latest, null);
  assert.ok(st.pages);
});

test('安裝：找不到遊戲資料夾時直接說明，不下載', async () => {
  const h = setup({ effGameDir: '/nope/Endfield' });
  await assert.rejects(h.call('eff:installFramework'), /找不到終末地的遊戲資料夾/);
});

test('最新版沒有 DLL 套件時要說明，不能只是按鈕灰掉', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async () => new Response(JSON.stringify({ tag_name: 'v9', assets: [] }), { status: 200 });
  const h = setup({ effGameDir: '/nope/Endfield' });
  const st = await h.call('eff:status', { checkLatest: true, force: true });
  assert.equal(st.latest, null);
  assert.match(st.latestError, /手動下載/);
});
