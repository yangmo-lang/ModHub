const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const u = require('../electron/mod-updates.cjs');

test('isNewer：遠端晚 1 分鐘以上才算有更新', () => {
  assert.equal(u.isNewer(1000 + 60001, 1000), true);
  assert.equal(u.isNewer(1000 + 60000, 1000), false);
  assert.equal(u.isNewer(0, 1000), false);
  assert.equal(u.isNewer(5000, 0), false); // 沒記錄安裝時的版本時間，不亂報
});

test('checkAll：只查有線上來源的 MOD，個別失敗不影響其他', async () => {
  const installed = [
    { path: 'A', name: 'A', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000, version: '1.0' } },
    { path: 'B', name: 'B', origin: { source: 'nexus', modId: '2', updatedAt: 5_000_000 } },
    { path: 'C', name: 'C', origin: { source: 'gamebanana', modId: '3', updatedAt: 1000 } },
    { path: 'D', name: 'D', origin: { source: 'local' } },
    { path: 'E', name: 'E', origin: null },
  ];
  const calls = [];
  const r = await u.checkAll(installed, async ({ source, modId }) => {
    calls.push(`${source}:${modId}`);
    if (modId === '3') throw new Error('404');
    return modId === '1' ? { updatedAt: 999_999, version: '1.1' } : { updatedAt: 5_000_000 };
  }, { concurrency: 2 });
  assert.deepEqual(calls.sort(), ['gamebanana:1', 'gamebanana:3', 'nexus:2']);
  assert.equal(r.A.hasUpdate, true);
  assert.equal(r.A.remoteVersion, '1.1');
  assert.equal(r.A.localVersion, '1.0');
  assert.equal(r.B.hasUpdate, false);
  assert.equal(r.C.hasUpdate, false);
  assert.match(r.C.error, /404/);
  assert.equal(r.D, undefined);
});

test('pickUpdateFile：優先挑同名（去掉版本號）的最新檔案', () => {
  const files = [
    { id: '10', name: 'Firefly_v1.0.zip', date: 100 },
    { id: '11', name: 'Firefly_Alt_v1.0.zip', date: 300 },
    { id: '12', name: 'Firefly_v1.2.zip', date: 200 },
  ];
  assert.equal(u.pickUpdateFile(files, { fileName: 'Firefly_v1.0.zip', fileId: '10' }).id, '12');
  assert.equal(u.pickUpdateFile(files, {}).id, '11'); // 沒有記錄檔名 → 最新的
  assert.equal(u.pickUpdateFile([], {}), null);
  assert.equal(u.fileStem('Acheron-Swimsuit 2.3.1.7z'), 'acheronswimsuit');
});

test('saveResult / currentResult：改名後用來源找回，已更新的不再標示', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-upd-'));
  u.saveResult(dir, 'SRMI', {
    'old/A': { source: 'gamebanana', modId: '1', hasUpdate: true, remoteUpdatedAt: 500_000 },
    'old/B': { source: 'gamebanana', modId: '2', hasUpdate: true, remoteUpdatedAt: 500_000 },
    'gone': { source: 'gamebanana', modId: '9', hasUpdate: true, remoteUpdatedAt: 500_000 },
  });
  const r = u.currentResult(dir, 'SRMI', [
    { path: 'new/A', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000 } },
    { path: 'B', origin: { source: 'gamebanana', modId: '2', updatedAt: 500_000 } }, // 已經裝了新版
  ]);
  assert.ok(r.checkedAt > 0);
  assert.equal(r.results['new/A'].hasUpdate, true);
  assert.equal(r.results.B.hasUpdate, false);
  assert.equal(Object.keys(r.results).length, 2);
  assert.deepEqual(u.currentResult(dir, 'ZZMI', []), { checkedAt: 0, results: {} });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('略過這一版：重新檢查仍不提醒，作者再更新才提醒；可以取消', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-skip-'));
  const mods = [{ path: 'P', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000 } }];
  const found = (at) => u.saveResult(dir, 'SRMI', { P: { source: 'gamebanana', modId: '1', hasUpdate: true, remoteUpdatedAt: at } });
  const has = () => u.currentResult(dir, 'SRMI', mods).results.P.hasUpdate;
  found(500000);
  assert.equal(has(), true);
  u.skipUpdate(dir, 'SRMI', { source: 'gamebanana', modId: '1' });
  assert.equal(has(), false);
  found(500000);
  assert.equal(has(), false);
  found(900000);
  assert.equal(has(), true);
  u.skipUpdate(dir, 'SRMI', { source: 'gamebanana', modId: '1' });
  u.skipUpdate(dir, 'SRMI', { source: 'gamebanana', modId: '1' }, false);
  assert.equal(has(), true);
});
