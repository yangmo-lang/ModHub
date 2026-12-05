const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('../electron/net.cjs');
const { createCache, withFallback } = require('../electron/offline-cache.cjs');

const noSleep = async () => {};
const res = (status, body = '{}', headers = {}) => new Response(status === 204 ? null : body, { status, headers });

test('isTransient：斷線、逾時、5xx、429 算；4xx 和使用者取消不算', () => {
  assert.ok(net.isTransient(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } })));
  assert.ok(net.isTransient(new Error('連線逾時（a.com 超過 15 秒沒有回應）')));
  assert.ok(net.isTransient(Object.assign(new Error('x'), { status: 503 })));
  assert.ok(net.isTransient(new Error('HTTP 429')));
  assert.ok(!net.isTransient(Object.assign(new Error('x'), { status: 404 })));
  assert.ok(!net.isTransient(Object.assign(new Error('aborted'), { name: 'AbortError' })));
});

test('retryFetch：503 之後成功就回傳成功的結果；POST 預設不重試', async () => {
  let n = 0;
  const fetchImpl = async () => (++n < 3 ? res(503) : res(200, '{"ok":1}'));
  const r = await net.retryFetch('https://x/', {}, { sleep: noSleep, fetchImpl });
  assert.equal(r.status, 200);
  assert.equal(n, 3);
  n = 0;
  const p = await net.retryFetch('https://x/', { method: 'POST' }, { sleep: noSleep, fetchImpl });
  assert.equal(p.status, 503);
  assert.equal(n, 1);
});

test('retryFetch：一直 500 時回傳最後的回應而不是丟錯', async () => {
  let n = 0;
  const r = await net.retryFetch('https://x/', {}, { sleep: noSleep, fetchImpl: async () => { n++; return res(500); } });
  assert.equal(r.status, 500);
  assert.equal(n, 3);
});

test('withRetry：非暫時性錯誤不重試', async () => {
  let n = 0;
  await assert.rejects(net.withRetry(async () => { n++; throw Object.assign(new Error('nope'), { status: 400 }); }, { sleep: noSleep }), /nope/);
  assert.equal(n, 1);
});

function streamOf(chunks, failAfter) {
  let i = 0;
  return new ReadableStream({
    pull(c) {
      if (failAfter != null && i === failAfter) { c.error(Object.assign(new Error('terminated'), { cause: { code: 'ECONNRESET' } })); return; }
      if (i < chunks.length) c.enqueue(Buffer.from(chunks[i++])); else c.close();
    },
  });
}

test('download：中途斷線會用 Range 續傳，結果完整', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const dest = path.join(dir, 'a.bin');
  const calls = [];
  const fetchImpl = async (_u, init) => {
    calls.push(init.headers.Range || null);
    if (!init.headers.Range) return new Response(streamOf(['hello ', 'wor'], 2), { status: 200, headers: { 'content-length': '11' } });
    assert.equal(init.headers.Range, 'bytes=9-');
    return new Response(streamOf(['ld']), { status: 206, headers: { 'content-length': '2', 'content-range': 'bytes 9-10/11' } });
  };
  const out = await net.download('https://x/a', dest, { fetchImpl, sleep: noSleep });
  assert.equal(fs.readFileSync(out, 'utf8'), 'hello world');
  assert.deepEqual(calls, [null, 'bytes=9-']);
  assert.ok(!fs.existsSync(`${dest}.part`));
});

test('download：伺服器不支援 Range（回 200）就重頭寫', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const dest = path.join(dir, 'a.bin');
  fs.writeFileSync(`${dest}.part`, 'garbage');
  const out = await net.download('https://x/a', dest, { fetchImpl: async () => new Response(streamOf(['fresh']), { status: 200, headers: { 'content-length': '5' } }), sleep: noSleep });
  assert.equal(fs.readFileSync(out, 'utf8'), 'fresh');
});

test('download：keepPartial 時中止會保留 .part，下次接著下載', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const dest = path.join(dir, 'a.bin');
  const ac = new AbortController();
  const fetchImpl = async () => new Response(new ReadableStream({
    start(c) { c.enqueue(Buffer.from('abc')); },
    pull(c) { ac.abort(); c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })); },
  }), { status: 200, headers: { 'content-length': '6' } });
  await assert.rejects(net.download('https://x/a', dest, { fetchImpl, signal: ac.signal, keepPartial: true, sleep: noSleep }));
  assert.equal(fs.readFileSync(`${dest}.part`, 'utf8'), 'abc');
  const out = await net.download('https://x/a', dest, {
    fetchImpl: async (_u, init) => {
      assert.equal(init.headers.Range, 'bytes=3-');
      return new Response(streamOf(['def']), { status: 206, headers: { 'content-range': 'bytes 3-5/6', 'content-length': '3' } });
    },
    sleep: noSleep,
  });
  assert.equal(fs.readFileSync(out, 'utf8'), 'abcdef');
});

test('withFallback：網路失敗時回傳上次存的資料並標記時間；其他錯誤照丟', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-'));
  const cache = createCache(path.join(dir, 'c.json'), { max: 2 });
  const v = await withFallback(cache, 'k', async () => ({ items: [1] }));
  assert.deepEqual(v, { items: [1] });
  const stale = await withFallback(cache, 'k', async () => { throw new Error('fetch failed'); });
  assert.deepEqual(stale.items, [1]);
  assert.ok(stale.stale.at > 0);
  await assert.rejects(withFallback(cache, 'k', async () => { throw Object.assign(new Error('bad'), { status: 400 }); }), /bad/);
  await assert.rejects(withFallback(cache, 'none', async () => { throw new Error('fetch failed'); }), /fetch failed/);
  cache.put('a', 1, 1); cache.put('b', 2, 2); cache.put('c', 3, 3);
  assert.equal(cache.get('a'), null);
});
