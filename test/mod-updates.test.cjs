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

test('檢查更新：整批連不上就報網路問題，不說成查不到', async () => {
  const { checkAll } = require('../electron/mod-updates.cjs');
  const mods = [1, 2].map((i) => ({ path: `p${i}`, name: `m${i}`, origin: { source: 'gamebanana', modId: i, updatedAt: 1 } }));
  await assert.rejects(checkAll(mods, async () => { throw new TypeError('fetch failed'); }), /連不上伺服器/);
});

test('檢查更新：只有一部分連不上時，沿用上次的「有更新」', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const u = require('../electron/mod-updates.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mu-'));
  const mods = [{ path: 'a', name: 'a', origin: { source: 'nexus', modId: '1', updatedAt: 1000 } }, { path: 'b', name: 'b', origin: { source: 'gamebanana', modId: '2', updatedAt: 1000 } }];
  u.saveResult(dir, 'SRMI', await u.checkAll(mods, async () => ({ updatedAt: 999999 })));
  u.saveResult(dir, 'SRMI', await u.checkAll(mods, async ({ source }) => { if (source === 'nexus') throw new TypeError('fetch failed'); return { updatedAt: 1000 }; }));
  const r = u.currentResult(dir, 'SRMI', mods).results;
  assert.strictEqual(r.a.hasUpdate, true);
  assert.strictEqual(r.b.hasUpdate, false);
});

test('結果檔被占用：不存、不洗掉其他遊戲的結果，這次查到的照樣回傳；略過會說沒存到', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mu-busy-'));
  const file = path.join(dir, 'mod-updates.json');
  u.saveResult(dir, 'ZZMI', { z: { source: 'nexus', modId: '9', hasUpdate: true, remoteUpdatedAt: 500_000 } });
  u.skipUpdate(dir, 'ZZMI', { source: 'nexus', modId: '9' });
  const before = fs.readFileSync(file, 'utf8');
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (p === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  t.mock.method(console, 'warn', () => {});
  const mods = [{ path: 'P', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000 } }];
  const saved = u.saveResult(dir, 'SRMI', { P: { source: 'gamebanana', modId: '1', hasUpdate: true, remoteUpdatedAt: 500_000 } });
  assert.equal(u.currentResult(dir, 'SRMI', mods, saved).results.P.hasUpdate, true);
  assert.throws(() => u.skipUpdate(dir, 'ZZMI', { source: 'nexus', modId: '9' }, false), /暫時讀不到/);
  assert.equal(real(file, 'utf8'), before);
});

test('檢查更新：全部回 429 / 503 是對方限流或忙線，不叫使用者檢查網路', async () => {
  const mods = [1, 2].map((i) => ({ path: `p${i}`, name: `m${i}`, origin: { source: 'nexus', modId: i, updatedAt: 1 } }));
  const run = (status, message = `HTTP ${status}`) => u.checkAll(mods, async () => { throw Object.assign(new Error(message), { status }); }).then(() => '', (e) => e.message);
  assert.match(await run(429), /^查詢太頻繁.*HTTP 429/);
  assert.match(await run(503), /^網站忙線中.*HTTP 503/);
  assert.equal(await run(429, 'GameBanana 暫時限制請求次數'), 'GameBanana 暫時限制請求次數');
});
