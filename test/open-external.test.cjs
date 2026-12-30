// 外部連結打不開：preload 統一通知主視窗跳提示，呼叫的地方不用各自處理
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

test('打不開時送出 app:warn（去掉 IPC 前綴），錯誤照樣丟給呼叫的地方；打得開就不吵', async () => {
  let api;
  let fail = true;
  const ipcRenderer = Object.assign(new EventEmitter(), {
    sendSync: () => 'zh-TW',
    invoke: async () => { if (fail) throw new Error("Error invoking remote method 'shell:openExternal': Error: 不允許開啟這個網址"); },
  });
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? { ipcRenderer, contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, webUtils: {}, webFrame: {} } : origLoad.call(this, req, ...rest); };
  try { require('../electron/preload.cjs'); } finally { Module._load = origLoad; }
  const warned = [];
  api.onAppWarn((p) => warned.push(p.message));
  await assert.rejects(api.openExternal('https://x/'), /不允許/);
  assert.deepEqual(warned, ['不允許開啟這個網址']);
  fail = false;
  await api.openExternal('https://github.com/');
  assert.equal(warned.length, 1);
});
