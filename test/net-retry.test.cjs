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

test('retryFetch：伺服器不回應時逾時並重試，最後丟出「連線逾時」', async () => {
  let n = 0;
  // AbortSignal.timeout 的計時器不會讓程序保持執行，測試裡另外放一個計時器撐著
  const hang = (_u, init) => new Promise((_r, rej) => { n++; const keep = setInterval(() => {}, 1000); init.signal.addEventListener('abort', () => { clearInterval(keep); rej(init.signal.reason); }); });
  await assert.rejects(net.retryFetch('https://slow.example/x', {}, { sleep: noSleep, timeoutMs: 30, fetchImpl: hang }), /連線逾時（slow\.example 超過 0 秒/);
  assert.equal(n, 3, '逾時算暫時性錯誤，會重試');
});

test('fetchWithTimeout：使用者自己取消不當成逾時', async () => {
  const ac = new AbortController();
  const hang = (_u, init) => new Promise((_r, rej) => { init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); });
  const p = net.fetchWithTimeout('https://x/', { signal: ac.signal }, { timeoutMs: 5000, fetchImpl: hang });
  ac.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError' && !e.timeout);
});

test('getText：HTTP 錯誤帶主機名稱，as=json 解析 JSON', async () => {
  await assert.rejects(net.getText('https://a.example/x', { fetchImpl: async () => res(404) }), /HTTP 404（a\.example）/);
  assert.deepEqual(await net.getText('https://a.example/x', { as: 'json', fetchImpl: async () => res(200, '{"a":1}') }), { a: 1 });
});

test('download：遲遲拿不到回應標頭時逾時', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-to-'));
  const orig = setTimeout;
  // 把 30 秒的計時器縮短，免得測試真的等 30 秒
  global.setTimeout = (fn, ms, ...a) => orig(fn, ms >= net.DEFAULT_TIMEOUT_MS ? 20 : ms, ...a);
  try {
    const hang = (_u, init) => new Promise((_r, rej) => { init.signal.addEventListener('abort', () => rej(new Error('aborted'))); });
    await assert.rejects(net.download('https://slow.example/f.zip', path.join(dir, 'f.zip'), { retries: 0, fetchImpl: hang }), /連線逾時/);
  } finally {
    global.setTimeout = orig;
  }
});

test('寫入檔案失敗（磁碟滿、被鎖住）：回報錯誤，不會卡住或讓主程序當掉', { timeout: 10000 }, async () => {
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'modhub-wr-'));
  const dest = require('node:path').join(dir, 'a.zip');
  fs.mkdirSync(`${dest}.part`); // 讓寫入串流一開就失敗
  const fetchImpl = async () => new Response(Buffer.alloc(256 * 1024), { headers: { 'content-length': String(256 * 1024) } });
  await assert.rejects(require('../electron/net.cjs').download('https://example.invalid/a.zip', dest, { fetchImpl, keepPartial: true }), /EISDIR|EPERM|EACCES/);
});

/** 本機小伺服器：serve(req, res) */
async function localServer(serve) {
  const s = require('node:http').createServer(serve);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}/f`, close: () => { s.closeAllConnections(); s.close(); } };
}

test('download：連線沒斷但一直沒有資料，超過 idleMs 就斷掉重連續傳', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { download } = require('../electron/net.cjs');
  const data = Buffer.from('0123456789');
  const ranges = [];
  const srv = await localServer((q, res) => {
    ranges.push(q.headers.range || '');
    if (!q.headers.range) { res.writeHead(200, { 'content-length': 10 }); res.write(data.subarray(0, 4)); return; } // 之後就不理人
    res.writeHead(206, { 'content-length': 6, 'content-range': 'bytes 4-9/10' });
    res.end(data.subarray(4));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-stall-'));
  try {
    const out = await download(srv.url, path.join(dir, 'f'), { idleMs: 200, sleep: async () => {} });
    assert.equal(fs.readFileSync(out, 'utf8'), '0123456789');
    assert.deepEqual(ranges, ['', 'bytes=4-']);
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('download：斷很多次但每次都有往前，不會因為累計次數用完而失敗', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { download } = require('../electron/net.cjs');
  const step = 1.5 * 1024 * 1024;
  const data = Buffer.alloc(step * 4, 7);
  let requests = 0;
  const srv = await localServer((q, res) => {
    requests++;
    const start = Number(/bytes=(\d+)-/.exec(q.headers.range || '')?.[1] || 0);
    res.writeHead(q.headers.range ? 206 : 200, { 'content-length': data.length - start, 'content-range': `bytes ${start}-${data.length - 1}/${data.length}` });
    if (data.length - start <= step) return res.end(data.subarray(start));
    res.write(data.subarray(start, start + step), () => setTimeout(() => res.destroy(), 250));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-drop-'));
  try {
    const out = await download(srv.url, path.join(dir, 'f'), { retries: 2, sleep: async () => {} });
    assert.equal(fs.statSync(out).size, data.length);
    // 不寫死次數：電腦忙的時候斷線前收到的比較少，會多連幾次。重點是超過重試上限（1 + 2 次）仍然下載完
    assert.ok(requests > 3, `只連了 ${requests} 次`);
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('回來的是網頁不是 JSON：講清楚，不顯示英文原文', async () => {
  const { getText } = require('../electron/net.cjs');
  await assert.rejects(getText('https://example.com/a', { as: 'json', fetchImpl: async () => new Response('<html>') }), (e) => /example\.com 回傳的不是資料/.test(e.message) && e.name === 'SyntaxError');
});

test('download：伺服器說續傳卻從頭送：重頭寫，不會接在後面壞檔', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { download } = require('../electron/net.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-range-'));
  const get = (name, headers, body = '0123456789') => {
    fs.writeFileSync(path.join(dir, `${name}.part`), 'xxxx');
    return download('https://x.test/f', path.join(dir, name), { retries: 1, sleep: async () => {}, fetchImpl: async (_u, i) => (i.headers.Range ? new Response(body, { status: 206, headers }) : new Response('0123456789', { headers: { 'content-length': '10' } })) });
  };
  assert.equal(fs.readFileSync(await get('a', { 'content-range': 'bytes 0-9/10' }), 'utf8'), '0123456789');
  assert.equal(fs.readFileSync(await get('b', { 'content-range': 'bytes 2-9/10' }), 'utf8'), '0123456789');
  await assert.rejects(get('c', { 'content-range': 'bytes 4-9/10' }), /比檔案還大/);
  assert.ok(!fs.existsSync(path.join(dir, 'c.part')));
  fs.rmSync(dir, { recursive: true, force: true });
});
