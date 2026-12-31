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

test('清除暫存時要留下的：待安裝、暫停的；裝完與沒救的失敗不留；清單讀回來之前不知道', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-job-'));
  const load = Module._load;
  Module._load = function fake(req, ...rest) {
    if (req === 'electron') return { app: { getPath: () => dir }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, dialog: {}, safeStorage: {} };
    return load.call(this, req, ...rest);
  };
  delete require.cache[require.resolve('../electron/online.cjs')]; // 換成這次的假 electron
  try {
    const online = require('../electron/online.cjs');
    const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
    const now = Date.now();
    const job = (n, status, more) => ({ id: id(n), gameId: 'SRMI', source: 'gamebanana', modId: '1', fileId: String(n), title: `m${n}`, fileName: `${n}.zip`, status, updatedAt: now, ...more });
    fs.mkdirSync(path.join(dir, 'staging', id(7)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'staging', id(7), 'mod.ini'), '[TextureOverrideA]\nhash = 12345678\n');
    const size = require('../electron/installer.cjs').analyze(path.join(dir, 'staging', id(7)));
    fs.writeFileSync(path.join(dir, 'download-jobs.json'), JSON.stringify({ jobs: [
      job(1, 'ready', { stagingName: id(7), staged: `${size.fileCount}:${size.totalSize}` }), job(2, 'paused'), job(3, 'error', { resumable: true }), job(4, 'error'),
    ] }));
    const api = online.register({ handle: () => {} }, {
      deferRestore: true, getSettings: () => ({}), saveSettings: () => {}, modsDirFor: () => dir, scanOptions: () => ({}), matcherFor: () => ({ c: null }), onJobSettled: () => {},
    });
    assert.equal(api.tempInUse(), null);
    api.startRestore();
    const used = api.tempInUse();
    assert.deepEqual([...used.downloads].sort(), [id(1), id(2), id(3)]);
    assert.deepEqual([...used.staging], [id(7)]);
  } finally {
    Module._load = load;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
