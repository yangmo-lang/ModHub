// 下載 / 解壓的結果要回報給主程序（主視窗看不到時跳系統匣通知），同一個工作同一狀態只報一次
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

test('解壓失敗時 onJobSettled 叫一次', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-job-'));
  const load = Module._load;
  Module._load = function fake(req, ...rest) {
    if (req === 'electron') return { app: { getPath: () => dir }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, dialog: {}, safeStorage: {} };
    return load.call(this, req, ...rest);
  };
  try {
    const online = require('../electron/online.cjs');
    const handlers = new Map();
    const seen = [];
    let done;
    const settled = new Promise((r) => { done = r; });
    online.register({ handle: (c, fn) => handlers.set(c, fn) }, {
      getSettings: () => ({}), saveSettings: () => {}, modsDirFor: () => dir, scanOptions: () => ({}), matcherFor: () => ({ c: null }),
      onJobSettled: (j) => { seen.push(j); done(); },
    });
    const bad = path.join(dir, '壞掉.zip');
    fs.writeFileSync(bad, '這不是壓縮檔');
    handlers.get('local:fromPaths')(null, 'SRMI', [bad]);
    await settled;
    assert.equal(seen.length, 1);
    assert.equal(seen[0].status, 'error');
    assert.equal(seen[0].title, '壞掉');
  } finally {
    Module._load = load;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
