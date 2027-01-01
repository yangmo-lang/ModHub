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
