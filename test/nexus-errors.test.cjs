// Nexus 暫時連不上時要認得出來：更新檢查才不會說成「可能已下架」、也不會把上次查到的更新洗掉
const test = require('node:test');
const assert = require('node:assert/strict');
const nexus = require('../electron/sources/nexus.cjs');
const { isTransient } = require('../electron/net.cjs');

test('429、5xx 換成看得懂的話，但還認得出是暫時的；403 不是', async (t) => {
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, _ms, ...a) => real(fn, 0, ...a)); // 重試的等待
  for (const [status, text, temp] of [[429, /太頻繁/, true], [503, /暫時異常/, true], [403, /拒絕連線/, false]]) {
    t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status }));
    await assert.rejects(nexus.details('SRMI', '1'), (e) => { assert.match(e.message, text); assert.equal(e.status, status); assert.equal(isTransient(e), temp); return true; });
  }
});

test('整站擋下連線（403）或回網頁：列表用上次的，檢查更新保留「有更新」；下載連結的 403 不算暫時', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createCache, withFallback } = require('../electron/offline-cache.cjs');
  const updates = require('../electron/mod-updates.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-'));
  const mods = [{ path: 'C:/Mods/A', name: 'A', origin: { source: 'nexus', modId: '5', fileId: '8', updatedAt: 1000 } }, { path: 'C:/Mods/B', name: 'B', origin: { source: 'gamebanana', modId: '6', fileId: '9', updatedAt: 1000 } }];
  for (const [body, status] of [['<html>', 403], ['<html>', 200]]) {
    const cache = createCache(path.join(dir, `list-${status}.json`));
    cache.put('k', { items: [1] });
    t.mock.method(globalThis, 'fetch', async () => new Response(body, { status }));
    const list = await withFallback(cache, 'k', () => nexus.list('SRMI', {}));
    assert.deepEqual(list.items, [1]);
    assert.ok(list.stale);

    updates.saveResult(dir, 'SRMI', { 'C:/Mods/A': { source: 'nexus', modId: '5', fileId: '8', hasUpdate: true, state: 'new', remoteUpdatedAt: 900000 } });
    const ask = async ({ source, modId }) => (source === 'nexus' ? nexus.details('SRMI', modId) : { updatedAt: 1000 });
    updates.saveResult(dir, 'SRMI', await updates.checkAll(mods, ask));
    assert.equal(updates.currentResult(dir, 'SRMI', mods).results['C:/Mods/A'].hasUpdate, true);
    await assert.rejects(updates.checkAll(mods.slice(0, 1), ask), status === 403 ? /拒絕連線/ : /回傳的不是資料/);
  }
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 403 }));
  await assert.rejects(nexus.downloadLink('honkaistarrail', '5', '8', 'k'), (e) => e.status === 403 && !e.temporary && !isTransient(e));
});
