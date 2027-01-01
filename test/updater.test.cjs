const test = require('node:test');
const assert = require('node:assert');
const { newer } = require('../electron/updater.cjs');

test('版本比較：數字逐段比較，忽略 v 前綴', () => {
  assert.equal(newer('0.1.2', '0.1.1'), true);
  assert.equal(newer('v0.1.10', '0.1.9'), true);
  assert.equal(newer('0.2.0', '0.10.0'), false);
  assert.equal(newer('0.1.1', '0.1.1'), false);
  assert.equal(newer('1.0', '0.9.9'), true);
  assert.equal(newer('0.1.1', '0.1.2'), false);
});

test('重新檢查：沒檢查過或太舊才重查；檢查中、下載中、已下載不重查', () => {
  const { shouldRecheck, RECHECK_EVERY, SETTINGS_MAX_AGE } = require('../electron/updater.cjs');
  const now = 1_000_000_000;
  assert.equal(shouldRecheck({ status: 'idle' }, now, SETTINGS_MAX_AGE), true);
  assert.equal(shouldRecheck({ status: 'latest', checkedAt: now - 60_000 }, now, SETTINGS_MAX_AGE), false);
  assert.equal(shouldRecheck({ status: 'latest', checkedAt: now - SETTINGS_MAX_AGE }, now, SETTINGS_MAX_AGE), true);
  assert.equal(shouldRecheck({ status: 'error', checkedAt: now - RECHECK_EVERY - 1 }, now, RECHECK_EVERY), true);
  assert.equal(shouldRecheck({ status: 'available', checkedAt: now - RECHECK_EVERY }, now, RECHECK_EVERY), true);
  for (const status of ['dev', 'checking', 'downloading', 'downloaded']) {
    assert.equal(shouldRecheck({ status }, now, 0), false, status);
  }
});

function updaterCache(t, files) {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mh-upd-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pending = path.join(root, 'modhub-updater', 'pending');
  fs.mkdirSync(pending, { recursive: true });
  for (const f of ['installer.exe', 'current.blockmap']) fs.writeFileSync(path.join(root, 'modhub-updater', f), 'x');
  for (const f of files) fs.writeFileSync(path.join(pending, f), '1234');
  return { fs, path, root, pending, args: { localAppData: root, dirName: 'modhub-updater', version: '1.1.9' } };
}

test('清掉已經裝好的安裝檔；installer.exe、current.blockmap 留著', (t) => {
  const { cleanPendingUpdate } = require('../electron/updater.cjs');
  const c = updaterCache(t, ['ModHub-Setup-1.1.9.exe', 'ModHub-Setup-1.1.9.exe.blockmap', 'update-info.json', 'note.txt']);
  assert.equal(cleanPendingUpdate(c.args), 12);
  assert.deepEqual(c.fs.readdirSync(c.pending), ['note.txt']);
  assert.deepEqual(c.fs.readdirSync(c.path.dirname(c.pending)).sort(), ['current.blockmap', 'installer.exe', 'pending']);
});

test('有比較新的版本、看不出版本、資料夾名稱不對或是 junction：都不刪', (t) => {
  const { cleanPendingUpdate } = require('../electron/updater.cjs');
  for (const files of [['ModHub-Setup-1.2.0.exe', 'update-info.json'], ['ModHub-Setup-1.1.8.exe', 'other.exe'], ['update-info.json']]) {
    const c = updaterCache(t, files);
    assert.equal(cleanPendingUpdate(c.args), 0);
    assert.equal(c.fs.readdirSync(c.pending).length, files.length);
  }
  const c = updaterCache(t, ['ModHub-Setup-1.1.8.exe']);
  for (const dirName of ['', '..', 'a/b', 'a\\b', undefined]) assert.equal(cleanPendingUpdate({ ...c.args, dirName }), 0);
  assert.equal(cleanPendingUpdate({ ...c.args, localAppData: '' }), 0);
  c.fs.symlinkSync(c.path.join(c.root, 'modhub-updater'), c.path.join(c.root, 'linked'), 'junction');
  assert.equal(cleanPendingUpdate({ ...c.args, dirName: 'linked' }), 0);
  assert.equal(c.fs.readdirSync(c.pending).length, 1);
});

test('快取資料夾名稱讀自 app-update.yml', (t) => {
  const { updaterCacheDirName } = require('../electron/updater.cjs');
  const c = updaterCache(t, []);
  c.fs.writeFileSync(c.path.join(c.root, 'app-update.yml'), 'owner: a\r\nupdaterCacheDirName: modhub-updater\r\n');
  assert.equal(updaterCacheDirName(c.root), 'modhub-updater');
  assert.equal(updaterCacheDirName(c.pending), '');
});

test('沒查成（沒有網路）：下一輪就再試，不等 4 小時', () => {
  const { recheckAge, shouldRecheck } = require('../electron/updater.cjs');
  const after = (status) => { const s = { status, checkedAt: 1e12 }; return shouldRecheck(s, 1e12 + 30 * 60000, recheckAge(s)); };
  assert.deepEqual([after('error'), after('latest')], [true, false]);
});
