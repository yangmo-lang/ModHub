const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCache, withFallback } = require('../electron/offline-cache.cjs');

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ocache-')), 'c.json');
const netErr = () => Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' });

test('成功時存起來；斷線時回傳舊資料並標記 stale', async () => {
  const c = createCache(file());
  assert.deepEqual(await withFallback(c, 'k', async () => ({ list: [1] })), { list: [1] });
  const r = await withFallback(c, 'k', async () => { throw netErr(); });
  assert.deepEqual(r.list, [1]);
  assert.ok(r.stale.at > 0);
});

test('不是網路錯誤、或沒存過 → 照樣丟出', async () => {
  const c = createCache(file());
  await assert.rejects(withFallback(c, 'k', async () => { throw netErr(); }), /fetch failed/);
  await withFallback(c, 'k', async () => ({ ok: 1 }));
  await assert.rejects(withFallback(c, 'k', async () => { throw new Error('格式錯誤'); }), /格式錯誤/);
});

test('超過上限丟掉最舊的；壞檔不會讓程式出錯', () => {
  const f = file();
  const c = createCache(f, { max: 2 });
  c.put('a', 1, 1); c.put('b', 2, 2); c.put('c', 3, 3);
  assert.equal(c.get('a'), null);
  assert.equal(c.get('c').value, 3);
  fs.writeFileSync(f, '{broken');
  assert.equal(c.get('c'), null);
  c.put('d', 4);
  assert.equal(c.get('d').value, 4);
});
